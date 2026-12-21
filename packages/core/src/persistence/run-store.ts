/**
 * Run Store —— manifest 与运行目录管理（P2）
 *
 * 数据布局（V1 执行文档 §7）：
 *  .pi-workflows/runs/<runId>/
 *    manifest.json   # scriptHash/argsHash/status/pid/...（原子写）
 *    journal.jsonl   # append-only（journal.ts 管理）
 *    result.json     # 终态摘要（原子写）
 *
 * 状态模型（§4.4）：created → running → completed | failed | cancelled | waiting_checkpoint | interrupted
 *  - waiting_checkpoint 为持久化非终态
 *  - crash 检测：status=running 且 pid 已死 → interrupted（不假设任意 running 记录仍有活动进程）
 */

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export type RunStatus =
  | "created"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "waiting_checkpoint"
  | "interrupted"
  /** P5.4-B 状态迁移表：running + 用户请求取消 → cancelling（底层任务停止中） */
  | "cancelling"
  /** P5.4-B 状态迁移表：取消停止确认失败（等待协调处理；协调成功 → cancelled） */
  | "stop_failed";

/** 宿主执行元数据（v3 9.3 拆分）：core 关心任务执行状态，宿主关心任务跑在哪个进程/Worker */
export interface HostExecutionMetadata {
  /** 启动进程 pid（stop / 死进程检测；V2：Worker 子进程 pid，Server 预写时为占位 server pid） */
  pid?: number;
  /** V2-P1 写入所有权：启动服务实例标识，PID 复用误杀防护 */
  ownerInstanceId?: string;
  /** V2-P1：Worker 启动时间（与 ownerInstanceId 共同校验身份） */
  startedAt?: string;
  /** v3 9.2：Worker 租约截止（claimRun 写入；过期后可被再认领） */
  leaseUntil?: string;
  /** 执行位置描述（宿主自定义，如 "worker-process" / "in-process"） */
  executionLocation?: string;
}

/** 磁盘形态：引擎域 + 宿主元数据平铺（既有 manifest.json 全平铺，读写兼容保留）。
 *  v3 9.3：core 只认 RunManifest；宿主域字段经本扩展类型存在磁盘（新代码语义上属 host 域） */
export interface RunManifestOnDisk extends RunManifest, HostExecutionMetadata {
  /** v3 9.2：CAS 锚点——每次写递增（JSONL 实现） */
  version?: number;
}

export interface RunManifest {
  runId: string;
  /** 脚本绝对路径 */
  scriptPath: string;
  /** 脚本内容 sha256（resume 校验：变化即拒绝） */
  scriptHash: string;
  /** args JSON sha256（null 表示无 args） */
  argsHash: string | null;
  /** args 原值（可序列化） */
  args?: unknown;
  cwd: string;
  status: RunStatus;
  meta: { name: string; description?: string };
  createdAt: string;
  updatedAt: string;
  error?: string;
  /** P5.3-D2 取消意图与确认状态（requested/stopping/confirmed/stop_failed）；cancelled 终态时为 confirmed */
  cancellation?: { status: "requested" | "stopping" | "confirmed" | "stop_failed"; at?: string; pending?: number };
  /** 运行级配置（resume 重建时使用） */
  options?: {
    model?: string;
    concurrency?: number;
    timeoutMs?: number | null;
    retries?: number;
    /** P5.3-C3 重试预算策略（manifest 持久化，跨进程恢复不重置已消耗预算） */
    retryPolicy?: {
      initialDelayMs?: number;
      maxDelayMs?: number;
      backoffMultiplier?: number;
      jitter?: boolean;
      retryableCodes?: string[];
    };
    maxAgents?: number;
    continueOnFailure?: boolean;
    /** P1a Phase W（方案 §3）：运行级授权信号（服务端传入，非 args；resume 重建写能力门） */
    authorized?: boolean;
  };
}

export function runsRoot(baseDir: string): string {
  return path.join(baseDir, ".pi-workflows", "runs");
}

export function runDir(baseDir: string, runId: string): string {
  return path.join(runsRoot(baseDir), runId);
}

export function hashContent(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

export function hashArgs(args: unknown): string | null {
  if (args === undefined) return null;
  return createHash("sha256").update(JSON.stringify(args)).digest("hex");
}

/** 原子写：tmp + rename（manifest/result 共用）。Windows 下 rename 可能耗尽重试 EPERM/EBUSY（AV 扫描/并发读者短暂占用目标）——短退避重试 */
export function atomicWriteJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf-8");
  let lastErr: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (attempt + 1)); // 20/40/60/80ms
    }
  }
  throw lastErr;
}

export function createManifest(baseDir: string, manifest: RunManifestOnDisk): void {
  atomicWriteJson(path.join(runDir(baseDir, manifest.runId), "manifest.json"), manifest);
}

/** 终态集合：completed/failed/cancelled/interrupted——一经写入即事实，除显式恢复（force）外不可迁出 */
export const TERMINAL_STATUSES: ReadonlySet<string> = new Set(["completed", "failed", "cancelled", "interrupted"]);

/**
 * manifest 读-合-写的跨进程互斥：Server（checkpoint 回翻/pid 回填）与 Worker（终态写入）
 * 是两个进程写同一 manifest.json，无锁的 read-merge-write 会在交错窗口互相覆盖
 * （实踩：Worker 已写 completed，Server 迟到的 waiting→running 回翻把它改回 running→
 * effectiveStatus=interrupted）。锁文件 + 陈锁自愈（持锁者崩溃后 4s 强制重置）；
 * 持锁等待用 Atomics.wait（Node 允许主线程），避免忙转烧 CPU。
 */
/** v3 9.2（Batch 0-C）：读-判-写原子性所需——JsonlPersistence.claimRun 复用同一把跨进程锁 */
export function withManifestLock<T>(dir: string, fn: () => T): T {
  const lockPath = path.join(dir, "manifest.lock");
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.closeSync(fd);
      break; // 获锁
    } catch (err) {
      // 目录不存在（ENOENT）：锁只能建在已存在的 run 目录上，等待无意义——直接抛给调用方
      // （契约测试 claimRun("nope") 抓出的死循环：旧代码 statSync 双抛 → continue 无限重试）
      if ((err as NodeJS.ErrnoException).code === "ENOENT") throw err;
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > 4000) {
          fs.rmSync(lockPath, { force: true }); // 陈锁自愈：持锁者已崩溃
          continue;
        }
      } catch {
        continue; // 锁刚被释放，重试
      }
      Atomics.wait(sleeper, 0, 0, 15);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lockPath, { force: true });
  }
}

/**
 * 锁内内核（v3 9.2 Batch 0-C）：已持有 manifest 锁的调用方（JsonlPersistence.claimRun 等）用它完成
 * 读-合-写，避免锁内再拿同锁死锁（Atomics.wait 自等待）。终态守卫与外层 updateManifest 一致。
 */
export function updateManifestLocked(
  baseDir: string,
  runId: string,
  patch: Partial<RunManifestOnDisk>,
  opts?: { force?: boolean },
): RunManifest {
  const dir = runDir(baseDir, runId);
  const current = readManifest(baseDir, runId);
  if (!current) throw new Error(`manifest 不存在：${runId}`);
  // 终态不可逆守卫：终态后被迟到写入回翻是双写竞态，静默丢弃 status（其余字段照常合并）。
  // 显式恢复（engine/CLI resume）传 opts.force。
  let effectivePatch = patch;
  if (
    patch.status !== undefined &&
    patch.status !== current.status &&
    TERMINAL_STATUSES.has(current.status) &&
    !opts?.force
  ) {
    const { status: _dropped, ...rest } = patch;
    effectivePatch = rest as Partial<RunManifest>;
  }
  const next: RunManifestOnDisk = { ...current, ...effectivePatch, updatedAt: new Date().toISOString() };
  atomicWriteJson(path.join(dir, "manifest.json"), next);
  return next;
}

export function updateManifest(
  baseDir: string,
  runId: string,
  patch: Partial<RunManifestOnDisk>,
  opts?: { force?: boolean },
): RunManifest {
  return withManifestLock(runDir(baseDir, runId), () => updateManifestLocked(baseDir, runId, patch, opts));
}

export function readManifest(baseDir: string, runId: string): RunManifestOnDisk | null {
  const file = path.join(runDir(baseDir, runId), "manifest.json");
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as RunManifestOnDisk;
  } catch {
    return null;
  }
}

/** pid 是否存活；pid 缺省（宿主非进程模型，如 worker 线程/容器）→ 视为不存活（effectiveStatus 补偿态由宿主另定） */
export function isPidAlive(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export interface RunListItem {
  runId: string;
  status: RunStatus;
  /** 死进程补偿态：manifest=running 但 pid 已死 → interrupted（列表显示用） */
  effectiveStatus: RunStatus;
  name: string;
  createdAt: string;
  updatedAt: string;
}

/** 列出全部 run（按创建时间倒序） */
export function listRuns(baseDir: string): RunListItem[] {
  const root = runsRoot(baseDir);
  if (!fs.existsSync(root)) return [];
  const items: RunListItem[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = readManifest(baseDir, entry.name);
    if (!manifest) continue;
    const effectiveStatus =
      manifest.status === "running" && !isPidAlive(manifest.pid) ? "interrupted" : manifest.status;
    items.push({
      runId: manifest.runId,
      status: manifest.status,
      effectiveStatus,
      name: manifest.meta.name,
      createdAt: manifest.createdAt,
      updatedAt: manifest.updatedAt,
    });
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 写终态结果摘要 */
export function writeResult(baseDir: string, runId: string, result: unknown): void {
  atomicWriteJson(path.join(runDir(baseDir, runId), "result.json"), result);
}
