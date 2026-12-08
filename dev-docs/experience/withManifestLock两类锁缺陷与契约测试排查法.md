# withManifestLock 两类锁缺陷与契约测试排查法

## 背景

Batch 0-C 抽取持久化契约 suite 时，11 条测试中唯一稳定挂死的是 `claimRun("nope")`（不存在的 run）。排查牵出 `withManifestLock`（run-store.ts 的跨进程 manifest 锁）的 4 个叠加缺陷——全部是"原代码从未被这样调用过"所以潜伏至今。

## 缺陷清单

### 1. ENOENT 死循环（挂死真凶）

`withManifestLock` 获锁循环：`openSync(lockPath, "wx")` 失败 → `statSync(lockPath)` 也失败 → `continue` 无限重试。当 run 目录本身不存在时两个调用都抛 ENOENT，循环永不退出。原代码只对已存在的 run 目录加锁，从未触发；契约测试的 `claimRun("nope")` 是第一个这样调用的。

**修复**：openSync 的 ENOENT 直接抛给调用方（锁只能建在已存在的目录上，等待无意义）；查询性质的 claimRun 对不存在 run 在进锁前返回 false。

### 2. 锁内自锁死锁

修复 claimRun 的 TOCTOU（读-判-写进锁）后，锁内调用 `updateManifest`——它自身又拿同一把锁 → `Atomics.wait` 等自己释放 → 永久阻塞。

**修复**：run-store 拆出无锁内核 `updateManifestLocked`；外层 `updateManifest = withManifestLock + 内核`；锁内调用方只用内核。

### 3. TOCTOU 双认领

claimRun 的"读状态 → 判定 → 写 owner"三步在锁外执行，`Promise.all` 并发认领时两个 Worker 都读到可认领 → 都成功。

**修复**：三步整体进锁（配合缺陷 2 的内核）。

### 4. 互斥标记缺失（前一批引入）

认领成功只写 ownerInstanceId/leaseUntil、不改 status——这两个字段就是"已被认领"的唯一标记。B0-B 曾以"单机没有跨进程 Worker"为由删除 lease 占用判定，导致同进程顺序竞争时第二个认领者总成功。**"现在没有并发竞争者"不等于"互斥语义可以省略"**——判定删不删要看语义完备性，不看当前部署形态。

## 排查方法论：挂死测试的定位套路

挂死最麻烦的是没有任何错误输出。本次实证有效的组合拳：

1. **`--test-reporter=tap` 强制流式输出**：默认 reporter 在套件结束才汇总，挂死时什么都看不到；TAP 逐条流式，挂点前后可分辨。
2. **`--test-name-pattern` 二分**：对 suite 逐条过滤执行，快速锁定唯一挂点（本次 9 条全过、1 条挂，一眼定位）。
3. **假实现对照**：用零 IO 的 fake persistence 跑同一 suite——Fake 版正常完成证明工厂结构无辜，问题在真实现与 node:test 的组合。
4. **`[probe]` 日志插桩**：在 make()/cleanup() 打 console.error（stderr 不缓冲），看执行走到哪一步断流。
5. **timeout 外层杀进程**：`timeout 90 npx tsx --test ...`，避免挂死测试拖死会话；Windows 下定点杀用 PowerShell `Get-CimInstance` 按 CommandLine 过滤，绝不全量杀 node.exe（本机有 pm2 常驻服务）。

## 注意事项

- `Atomics.wait` 阻塞整个主线程：在 node:test 测试回调里使用要意识到它会冻结 runner 调度（本例锁等待最长 4s 陈锁超时 + 15ms 步进）。
- Windows 下删被占目录/文件可能 EPERM：cleanup 的 `rmSync` 用 `force: true`，且在锁释放后执行。
- 契约测试的价值在本批充分兑现：4 个缺陷全部是"测试先红 → 根因在后"，其中 3 个（死循环/死锁/TOCTOU）纯靠人工 review 很难一次抓全。
