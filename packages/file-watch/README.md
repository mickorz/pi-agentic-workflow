# @pi-agentic-workflow/file-watch

pi-agentic-workflow 的目录文件变更监控：事件驱动 + 快照兜底双层、安静期/冷却期防抖、
状态外置 checkpoint（宿主持久化，重启恢复）、已分类故障码。复刻自 PiBot
`packages/scheduler/src/folders`（Apache-2.0）的语义，按本仓约定重写。

## 双层设计（为什么不是裸 chokidar）

chokidar 只当**信号源**（任何事件 → generation++），真实判断靠全量快照 diff——
原生 watch 丢事件/ENOSPC/句柄耗尽都不影响正确性；1s tick 兜底扫描保证事件全丢也能触发。
监控根的安全边界：realpath 防 symlink 逃逸、目录身份（bigint inode）校验防扫描途中被替换、
排除宿主自身 dataDir 防回环、扫描预算（10000 条/15s）防资源耗尽。

## 用法

```ts
import { watchFolder, type FolderTriggerState } from "@pi-agentic-workflow/file-watch";

const handle = await watchFolder({
  trigger: {
    config: {
      path: "D:/drops",            // 监控根
      events: "new",               // new | new_and_changed
      pattern: "*.md",             // 文件名通配（* 任意串、? 单字符）
      recursive: true,
      cooldownMin: 5,              // 触发冷却
    },
    state: {} as FolderTriggerState, // 宿主持久化的状态（重启恢复）
  },
  dataDir,                          // 宿主数据目录（监控根不得位于其中）
  signal,                           // 生命周期
  async checkpoint(expected, next, paths, total) {
    await saveToDisk(next);         // 宿主确认落盘后返回新状态
    return next;
    // 返回 false = 暂缓提交：保留旧基线，未消费事实不丢（挂起/延后语义）
  },
  async error(reason) { /* reason ∈ watch_ENOSPC / watch_scan_budget / ... */ },
});
await handle.stop();
```

触发语义：`checkpoint` 收到 `paths`（绝对路径，≤50）与 `total`（含上次未消费的 pending）；
冷却期内不触发且保留旧基线；安静期（默认 10s）内最后变更刚发生则不触发（等写入完成）。

## 验证

```bash
npx tsx --test tests/unit/file-watch.test.ts
```

## Windows 实测坑（复刻时踩的，PiBot 原版在 mac 未暴露）

1. **8.3 短路径三连**：`os.tmpdir()` 返回 `ZHANGQ~1` 形短路径；`realpathSync` 不解析它而
   async `realpath` 解析——字符串相等检查必炸；短路径做 watch 根还会触发 libuv 断言崩溃
   （`fs-event.c !_wcsnicmp` 前缀不匹配，进程直接死）。
   处置：watch 根一律先 `await fs.promises.realpath()`；包内身份检查改为
   lstat 显式拒 symlink 根 + realpath 归一 dataDir（短名/大小写别名放行）。
2. **glob 编译别把通配符自己也转义**：分段（split 星号）+ 段内转义 + `?` 单独转 `[^/]`，
   一次转义类扫描若包含通配标记会自我打架。
