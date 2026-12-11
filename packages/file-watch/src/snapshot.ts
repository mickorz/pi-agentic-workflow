import { lstat, opendir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { setImmediate } from "node:timers/promises";

/** 目录触发配置：监控 path 下匹配 pattern 的新增（new）或新增+变更（new_and_changed）文件。 */
export interface FolderTriggerConfig {
  path: string;
  events: "new" | "new_and_changed";
  /** 文件名通配：`*` 任意串、`?` 单字符，仅匹配文件名不跨目录。 */
  pattern: string;
  recursive: boolean;
  /** 触发冷却分钟数：冷却期内不重复触发，且保留旧基线防止重复编辑虚增计数。 */
  cooldownMin: number;
}

export interface FolderSnapshot {
  entries: Array<{ relativePath: string; size: number; mtimeMs: number }>;
  at: string;
  complete: boolean;
}

/** 触发状态由宿主持有并持久化（checkpoint 确认后落盘），watcher 本体无状态、可重启恢复。 */
export interface FolderTriggerState {
  snapshot?: FolderSnapshot;
  lastTriggeredAt?: string | null;
  pendingPaths?: string[];
  pendingCount?: number;
  [key: string]: unknown;
}

export function inside(root: string, value: string) {
  const rel = relative(root, value);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
}

/** 临时文件/隐藏文件一律忽略：Office 锁文件、浏览器下载半成品、点开头目录。 */
function ignored(name: string) {
  return (
    name.startsWith(".") || name.startsWith("~$") || /(?:\.tmp|\.crdownload|\.part|~)$/i.test(name)
  );
}

/**
 * 文件名通配编译：仅 `*`（任意串）与 `?`（单字符）有语义，其余字符全部转义——
 * 转义后的正则无嵌套量词，线性匹配无 ReDoS 风险。
 */
export function compileFilenamePattern(pattern: string) {
  // 按 * 分段：段内转义正则元字符（? 不在转义类，单独转语义），段间接 [^/]*
  const escaped = pattern
    .split(/\*+/)
    .map((seg) => seg.replace(/[.*+^${}()|[\]\\]/g, "\\$&").replace(/\?/g, "[^/]"))
    .join("[^/]*");
  const re = new RegExp(`^${escaped}$`, "i");
  return (name: string) => {
    if (name.length > 1024) throw new Error("watch_match_budget");
    return re.test(name);
  };
}

export interface ScanBudget {
  /** 单次扫描最多访问的条目数。 */
  maxEntries?: number;
  /** 单次扫描墙钟预算毫秒。 */
  deadlineMs?: number;
}

/**
 * 全量快照：目录树扫描（受预算约束），返回排序后的 entries。
 * 安全边界：realpath 解析根（symlink 根拒绝）、目录身份校验防扫描途中被替换、
 * 排除 excluded（自身数据目录，防止监控自己产生的文件造成回环）。
 */
export async function scanFolder(
  config: FolderTriggerConfig,
  excluded: string,
  signal: AbortSignal,
  now = Date.now(),
  budget: ScanBudget = {},
): Promise<FolderSnapshot> {
  const maxEntries = budget.maxEntries ?? 10000;
  const deadline = performance.now() + (budget.deadlineMs ?? 15000);
  const matches = compileFilenamePattern(config.pattern);
  signal.throwIfAborted();
  // Windows 上 8.3 短名（ZHANGQ~1）与注册表大小写会让 realpath 结果与字面路径不一致，
  // 字符串相等比较必然误报——改为显式拒绝 symlink 根（realpath 已穿透别名），短名/大小写别名放行
  if ((await lstat(config.path)).isSymbolicLink()) throw new Error("invalid_watch_root");
  const root = await realpath(config.path);
  // dataDir 同样 realpath 归一（短名/大小写差异），再算包含关系
  const excludedReal = await realpath(excluded).catch(() => excluded);
  if (inside(excludedReal, root)) throw new Error("invalid_watch_root");
  const entries: Array<{ relativePath: string; size: number; mtimeMs: number }> = [];
  let visited = 0;
  async function visit(directory: string, depth: number): Promise<void> {
    signal.throwIfAborted();
    const before = await lstat(directory, { bigint: true });
    if (!before.isDirectory() || before.isSymbolicLink()) throw new Error("watch_root_changed");
    if ((await realpath(directory)) !== directory) throw new Error("watch_root_changed");
    const dir = await opendir(directory);
    for await (const item of dir) {
      signal.throwIfAborted();
      if (++visited > maxEntries || depth > 32 || performance.now() > deadline)
        throw new Error("watch_scan_budget");
      if (visited % 32 === 0) await setImmediate(undefined, { signal });
      if (ignored(item.name)) continue;
      const full = join(directory, item.name);
      if (inside(excludedReal, full)) continue;
      const stat = await lstat(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (config.recursive) await visit(full, depth + 1);
      } else if (stat.isFile() && matches(item.name)) {
        entries.push({
          relativePath: relative(root, full),
          size: stat.size,
          mtimeMs: stat.mtimeMs,
        });
      }
    }
    // 扫描后再查一次身份：期间目录被换掉则本次快照不可信
    const after = await lstat(directory, { bigint: true });
    if (after.dev !== before.dev || after.ino !== before.ino) throw new Error("watch_root_changed");
  }
  await visit(root, 0);
  signal.throwIfAborted();
  return {
    entries: entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath)),
    at: new Date(now).toISOString(),
    complete: true,
  };
}

/** 快照 diff：previous 与 next 逐条比较，new 模式只报新增，new_and_changed 连同 size/mtime 变更一起报。 */
export function snapshotChanges(
  previous: FolderSnapshot | undefined,
  next: FolderSnapshot,
  changed: boolean,
): string[] {
  if (!previous?.complete) return [];
  const old = new Map(previous.entries.map((e) => [e.relativePath, e]));
  const out: string[] = [];
  for (const entry of next.entries) {
    const before = old.get(entry.relativePath);
    if (!before) out.push(entry.relativePath);
    else if (
      changed &&
      (before.size !== entry.size || before.mtimeMs !== entry.mtimeMs)
    )
      out.push(entry.relativePath);
  }
  return out;
}
