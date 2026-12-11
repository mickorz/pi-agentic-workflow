import { watch, type FSWatcher } from "chokidar";
import { join, relative } from "node:path";
import {
  type FolderTriggerConfig,
  type FolderTriggerState,
  inside,
  scanFolder,
  snapshotChanges,
  type ScanBudget,
} from "./snapshot.js";

/** 触发批次交付给宿主；宿主确认落盘后返回新状态，返回 false 表示暂缓提交（保留基线，事实不丢）。 */
export interface WatchFolderOptions {
  trigger: { config: FolderTriggerConfig; state: FolderTriggerState };
  /** 宿主自身数据目录：监控根不得位于其中，其中的文件一律排除（防回环）。 */
  dataDir: string;
  signal: AbortSignal;
  now?(): number;
  scanBudget?: ScanBudget;
  /** 安静期毫秒：最后一次变更后静默多久才允许触发（等写入完成），默认 10s。 */
  quietMs?: number;
  /** 事件兜底扫描间隔毫秒，默认 1s。 */
  tickMs?: number;
  checkpoint(
    expected: FolderTriggerState,
    next: FolderTriggerState,
    paths: string[],
    total: number,
  ): Promise<FolderTriggerState | false>;
  error(reason: string): Promise<void>;
}

/** 已分类故障码（宿主可按码决策重试/放弃）；未知 IO 统一 watch_io_error。 */
export const FAULT_CODES = [
  "watch_capacity",
  "watch_start_timeout",
  "watch_ENOENT",
  "watch_ENOSPC",
  "watch_EMFILE",
  "watch_EACCES",
  "watch_EPERM",
  "watch_EIO",
  "watch_scan_budget",
  "watch_match_budget",
  "watch_root_changed",
  "invalid_watch_root",
  "watch_io_error",
] as const;

const FAULT_SET = new Set<string>(FAULT_CODES);

/**
 * 目录文件监控（PiBot scheduler/folders 复刻）：事件驱动 + 快照兜底双层。
 *
 * watchFolder(trigger, ...)
 *   ├─ 预检快照 scanFolder()          首次基线（无快照状态先 checkpoint 落盘，防吞新文件）
 *   ├─ chokidar watch(all)            只当信号源：任何事件 generation++ / lastChange=now
 *   │    └─ ignored()                 排除 dataDir/隐藏/临时文件/symlink，seen 容量 10000 上限
 *   ├─ setInterval(tick, tickMs)      兜底扫描：静默期未到/generation 未变则跳过
 *   │    └─ scanFolder → snapshotChanges
 *   │         ├─ 冷却期（cooldownMin）→ 不触发，保留旧基线（重复编辑不虚增 total）
 *   │         └─ 触发 → checkpoint(expected, next, paths, total)
 *   │              ├─ 返回新状态 → 基线前移
 *   │              └─ 返回 false  → 保留基线（宿主挂起/延后，事实保留待下次）
 *   ├─ error(fault)                   故障：停 watcher 上抛已分类故障码
 *   └─ stop()                         生命周期：abort/清理/等待在途扫描
 */
export async function watchFolder(opts: WatchFolderOptions): Promise<{ stop(): Promise<void> }> {
  const config = opts.trigger.config;
  const now = opts.now ?? Date.now;
  const quietMs = opts.quietMs ?? 10000;
  const tickMs = opts.tickMs ?? 1000;
  const lifetime = new AbortController();
  const signal = AbortSignal.any([opts.signal, lifetime.signal]);
  // 预检：chokidar 分配原生 watcher 之前先扫一遍，根非法/symlink 根在此就失败
  const initial = await scanFolder(config, opts.dataDir, signal, now(), opts.scanBudget);
  let state = opts.trigger.state;
  if (!state.snapshot?.complete) {
    const baseline = { ...state, snapshot: initial };
    const committed = await opts.checkpoint(state, baseline, [], 0);
    if (committed === false) throw new Error("watch_checkpoint_deferred");
    state = committed;
  }
  let ready = false,
    closed = false,
    generation = 1,
    scanned = 0;
  let lastChange = 0,
    nextScan = 0,
    fault: string | undefined,
    running = false;
  let pending: Promise<void> = Promise.resolve(),
    failure: unknown;
  const seen = new Set<string>(),
    started = now();
  const watcher: FSWatcher = watch(config.path, {
    followSymlinks: false,
    ignoreInitial: true,
    alwaysStat: true,
    ignorePermissionErrors: false,
    depth: config.recursive ? 32 : 0,
    atomic: 100,
    awaitWriteFinish: false,
    usePolling: false,
    ignored: (file, stat) => {
      const rel = relative(config.path, file);
      if (
        rel &&
        (inside(opts.dataDir, file) ||
          rel
            .split(/[\\/]/)
            .some(
              (p) =>
                p.startsWith(".") ||
                p.startsWith("~$") ||
                /(?:\.tmp|\.crdownload|\.part|~)$/i.test(p),
            ))
      )
        return true;
      if (stat?.isSymbolicLink()) return true;
      if (!seen.has(file)) {
        // 容量上限只约束当前存活的路径，unlink 时归还额度
        if (seen.size >= 10000) {
          fault = "watch_capacity";
          return true;
        }
        seen.add(file);
      }
      return false;
    },
  });
  watcher.on("all", (event, path) => {
    if (event === "unlink" || event === "unlinkDir") seen.delete(path);
    generation++;
    lastChange = now();
  });
  watcher.on("ready", () => {
    ready = true;
  });
  watcher.on("error", (error: unknown) => {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    fault = FAULT_SET.has(`watch_${code}`) ? `watch_${code}` : "watch_io_error";
  });
  if (watcher.options.usePolling) {
    // 本包承诺事件驱动；环境变量强启 polling 破坏语义，直接拒绝
    await watcher.close();
    throw new Error("watch_env_override");
  }
  const tick = async (): Promise<void> => {
    if (closed || signal.aborted) return;
    const t = now();
    if (fault) throw new Error(fault);
    if (!ready && t - started > 30000) throw new Error("watch_start_timeout");
    if (
      !ready ||
      (generation === scanned && t < nextScan) ||
      (lastChange !== 0 && t - lastChange < quietMs)
    )
      return;
    const scanGeneration = generation;
    const snapshot = await scanFolder(config, opts.dataDir, signal, t, opts.scanBudget);
    const changes = snapshotChanges(state.snapshot, snapshot, config.events === "new_and_changed");
    if (changes.length && !lastChange) {
      // ignoreInitial 可能吞掉启动期事件；有 diff 但无事件说明还在写入，先记安静期起点
      lastChange = t;
      return;
    }
    const pendingPaths = new Set([
      ...(state.pendingPaths ?? []),
      ...changes.slice(0, 50).map((p) => join(config.path, p)),
    ]);
    const total = Math.max(state.pendingCount ?? 0, changes.length);
    const cooling =
      !!state.lastTriggeredAt && t - Date.parse(state.lastTriggeredAt) < config.cooldownMin * 60000;
    const fire = total > 0 && !cooling;
    const next: FolderTriggerState = {
      ...state,
      // 冷却期保留旧基线：同一批文件的反复编辑不虚增 total
      snapshot: cooling && state.snapshot ? state.snapshot : snapshot,
      pendingPaths: fire ? [] : [...pendingPaths].slice(0, 50),
      pendingCount: fire ? 0 : total,
      ...(fire ? { lastTriggeredAt: new Date(t).toISOString() } : {}),
    };
    signal.throwIfAborted();
    const accepted = await opts.checkpoint(
      state,
      next,
      fire ? [...pendingPaths].slice(0, 50) : [],
      fire ? total : 0,
    );
    if (accepted === false) return; // 宿主暂缓提交：保留基线，未消费事实不丢
    state = accepted;
    scanned = scanGeneration;
    nextScan = cooling
      ? Math.min(
          t + 60000,
          Date.parse(state.lastTriggeredAt as string) + config.cooldownMin * 60000,
        )
      : t + 60000;
  };
  const timer = setInterval(() => {
    if (closed || running) return;
    running = true;
    pending = tick()
      .catch(async (error: unknown) => {
        if (!signal.aborted) {
          closed = true;
          clearInterval(timer);
          await watcher.close();
          const code = error instanceof Error ? error.message : "";
          await opts.error(FAULT_SET.has(code) ? code : "watch_io_error");
        }
      })
      .catch((e: unknown) => {
        failure = e;
      })
      .finally(() => {
        running = false;
      });
  }, tickMs);
  let stopping: Promise<void> | undefined;
  const stop = (): Promise<void> =>
    (stopping ??= (async () => {
      closed = true;
      signal.removeEventListener("abort", aborted);
      lifetime.abort();
      clearInterval(timer);
      await watcher.close();
      await pending;
      seen.clear();
      if (failure) throw failure;
    })());
  const aborted = () => {
    void stop().catch((e: unknown) => {
      failure = e;
    });
  };
  signal.addEventListener("abort", aborted, { once: true });
  if (signal.aborted) await stop();
  return { stop };
}
