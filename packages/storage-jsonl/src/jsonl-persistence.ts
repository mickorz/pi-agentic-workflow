/**
 * JsonlPersistence —— WorkflowPersistence 的 JSONL/JSON 文件实现（v3 9.2，Batch 0-B）
 *
 * 第一个 Adapter：原 engine.ts 直调的文件函数整体包装，落盘格式与字节级行为不变。
 *
 * CAS 语义落地：
 *  - transitionRun：expectedStatus 不匹配抛 PersistenceConflictError（显式拒绝，取代静默丢弃）；
 *    终态不可逆守卫仍由 updateManifest 内部执行（迟到写入静默丢 status，与原行为一致）。
 *  - claimRun：JSONL 单机无真正的 Worker 租约，用 "pid 存活即不可认领" 表达存活 owner
 *    （与原 engine.resume 的 isPidAlive 校验等价）；认领成功写入 ownerInstanceId / leaseUntil。
 *  - appendEvents：expectedLastSequence 不匹配抛 SEQUENCE conflict。
 *
 * 依赖方向：本文件属实现层（可 import 现有文件函数）；core/engine 只认 persistence-contract。
 */

import fs from "node:fs";
import path from "node:path";
import {
  createManifest,
  isPidAlive,
  updateManifestLocked,
  withManifestLock,
  listRuns as listRunsFiles,
  readManifest,
  runDir,
  TERMINAL_STATUSES,
  updateManifest,
  writeResult,
  type RunListItem,
  type RunManifestOnDisk,
} from "@pi-agentic-workflow/core";
import { appendJournalEntry, loadJournal } from "./journal.js";
import { appendEvent, lastEventSequence, readEvents } from "./jsonl-sink.js";
import {
  PersistenceConflictError,
  type AppendEventsInput,
  type ClaimRunInput,
  type SaveDecisionInput,
  type TransitionRunInput,
  type WorkflowPersistence,
} from "@pi-agentic-workflow/core";
import type { JournalEntry } from "@pi-agentic-workflow/core";
import type { WorkflowEvent } from "@pi-agentic-workflow/core";

/**
 * ownerInstanceId 是否指向存活执行实例："engine-<pid>" 格式解析 pid 检查；
 * 其他格式（宿主自定义 owner）保守返回 true（不参与死亡接管，行为同修复前）。
 */
function ownerInstanceIdAlive(ownerInstanceId: string | undefined): boolean {
  if (!ownerInstanceId) return false;
  const match = /^engine-(\d+)$/.exec(ownerInstanceId);
  if (!match) return true;
  return isPidAlive(Number.parseInt(match[1]!, 10));
}

export interface JsonlPersistenceOptions {
  baseDir: string;
}

export class JsonlPersistence implements WorkflowPersistence {
  private readonly baseDir: string;

  constructor(options: JsonlPersistenceOptions) {
    this.baseDir = options.baseDir;
  }

  createRun(manifest: RunManifestOnDisk): Promise<void> {
    createManifest(this.baseDir, manifest);
    return Promise.resolve();
  }

  getRun(runId: string): Promise<RunManifestOnDisk | null> {
    return Promise.resolve(readManifest(this.baseDir, runId));
  }

  transitionRun(input: TransitionRunInput): Promise<RunManifestOnDisk> {
    // async 包装：CAS 冲突必须以 rejected Promise 暴露（同步 throw 会绕过调用方的 await/assert.rejects）；
    // 读-判-写整体进跨进程锁——CAS 判定与写入之间无窗口（与 claimRun 同款原子性）
    return Promise.resolve().then(() => withManifestLock(runDir(this.baseDir, input.runId), () => this.transitionRunSync(input)));
  }

  private transitionRunSync(input: TransitionRunInput): RunManifestOnDisk {
    const current = readManifest(this.baseDir, input.runId);
    if (!current) throw new Error(`manifest 不存在：${input.runId}`);
    if (input.expectedStatus !== undefined && current.status !== input.expectedStatus) {
      throw new PersistenceConflictError(
        "STATUS",
        `run ${input.runId} 状态冲突：期望 ${input.expectedStatus}，实际 ${current.status}`,
      );
    }
    if (input.expectedNotTerminal && TERMINAL_STATUSES.has(current.status)) {
      throw new PersistenceConflictError(
        "STATUS",
        `run ${input.runId} 已是终态 ${current.status}，拒绝再次迁移（终态不可逆）`,
      );
    }
    return updateManifestLocked(this.baseDir, input.runId, input.patch, input.force ? { force: true } : undefined);
  }

  claimRun(input: ClaimRunInput): Promise<boolean> {
    // 不存在的 run：查询性质返回 false（不进锁——withManifestLock 对不存在目录会 ENOENT，Batch 0-C 修死循环时的定案）
    if (!readManifest(this.baseDir, input.runId)) return Promise.resolve(false);
    // 读-判-写整体进跨进程锁（withManifestLock）：并发 Worker 竞争同一 run 时只有先获锁者成功
    // （契约测试"claimRun 互斥"抓出的 TOCTOU：锁外判定时两个 Worker 都读到可认领）
    return Promise.resolve().then(() =>
      withManifestLock(runDir(this.baseDir, input.runId), () => {
        const current = readManifest(this.baseDir, input.runId);
        if (!current) return false;
        // 占用判定三条件（任一命中即不可认领）：
        //  ① status=running 且进程存活（与原 engine.resume 的 active 校验同一条件）；
        //    不能只看 pid：in-process 引擎下 pid 就是本进程，waiting_checkpoint/interrupted 时进程存活不代表被占用
        //  ② 已有 owner 且租约未过期（同进程顺序竞争 / 跨进程认领的互斥标记；上批删 leaseActive 是误删，
        //    契约测试 claimRun 互斥场景抓出：认领不改 status，无此判定则第二个认领者总成功）
        //  ③ 不存在（createRun 缺失由 !current 兜底）
        // owner 存活判定（2026-12-11 租约假锁修复）：ownerInstanceId 形如 "engine-<pid>" 时解析 pid 检查存活，
        // 死亡 owner 的残留租约不阻塞接管——engine.resume 写 24h 租约后进程崩溃，租约期内任何 resume
        // 都被拒（POC B-plain 复现："仍被存活 owner 持有"）。非该格式的 owner（宿主自定义）保守视为存活，
        // 行为与修复前一致。PID 重用风险：isPidAlive 无法区分同 pid 新进程，误判方向是"多拒绝"（保守），
        // 租约过期仍是限时的接管通道，不会永久锁死。
        const leaseOwned = current.ownerInstanceId !== undefined && current.leaseUntil !== undefined && Date.parse(current.leaseUntil) > Date.now();
        const ownerAlive = leaseOwned && ownerInstanceIdAlive(current.ownerInstanceId);
        if ((current.status === "running" && isPidAlive(current.pid)) || ownerAlive) return false;
        // 锁内必须用无锁内核：updateManifest 自身会再拿同锁 → Atomics.wait 自等待死锁
        updateManifestLocked(this.baseDir, input.runId, {
          ownerInstanceId: input.ownerInstanceId,
          leaseUntil: input.leaseUntil,
        });
        return true;
      }),
    );
  }

  appendJournal(runId: string, entry: JournalEntry & { key: string }): Promise<void> {
    appendJournalEntry(runDir(this.baseDir, runId), entry);
    return Promise.resolve();
  }

  loadJournal(runId: string): Promise<Map<string, JournalEntry & { key: string }>> {
    return Promise.resolve(loadJournal(runDir(this.baseDir, runId)).journal);
  }

  appendEvents(input: AppendEventsInput): Promise<WorkflowEvent[]> {
    return Promise.resolve().then(() => this.appendEventsSync(input));
  }

  private appendEventsSync(input: AppendEventsInput): WorkflowEvent[] {
    const dir = runDir(this.baseDir, input.runId);
    if (input.expectedLastSequence !== undefined) {
      const actual = lastEventSequence(dir);
      if (actual !== input.expectedLastSequence) {
        throw new PersistenceConflictError(
          "SEQUENCE",
          `run ${input.runId} 事件序号冲突：期望末序号 ${input.expectedLastSequence}，实际 ${actual}`,
        );
      }
    }
    for (const event of input.events) appendEvent(dir, event);
    return input.events;
  }

  readEvents(runId: string, afterSequence = 0): Promise<WorkflowEvent[]> {
    return Promise.resolve(readEvents(runDir(this.baseDir, runId), afterSequence).events);
  }

  lastEventSequence(runId: string): Promise<number> {
    return Promise.resolve(lastEventSequence(runDir(this.baseDir, runId)));
  }

  saveResult(runId: string, result: unknown): Promise<void> {
    writeResult(this.baseDir, runId, result);
    return Promise.resolve();
  }

  listRuns(): Promise<RunListItem[]> {
    return Promise.resolve(listRunsFiles(this.baseDir));
  }

  readResult(runId: string): Promise<unknown | null> {
    const file = path.join(runDir(this.baseDir, runId), "result.json");
    if (!fs.existsSync(file)) return Promise.resolve(null);
    return Promise.resolve(JSON.parse(fs.readFileSync(file, "utf-8")) as unknown);
  }

  saveDecision(input: SaveDecisionInput): Promise<void> {
    // 与 CheckpointService 的 decision 行同文件同格式（checkpoints.jsonl，事件流驱动 + 单写者串行一致）
    const file = path.join(runDir(this.baseDir, input.runId), "checkpoints.jsonl");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(input.record)}\n`, "utf-8");
    return Promise.resolve();
  }
}
