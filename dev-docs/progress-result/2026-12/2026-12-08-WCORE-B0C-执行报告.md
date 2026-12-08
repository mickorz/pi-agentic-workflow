# WCORE-B0C 执行报告 —— Batch 0-C：契约测试收口

> 日期：2026-12-08
> 依据：`dev-docs/research/2026-12-08-工作流执行架构与移植性评估.md` v3 第九章（Batch 0-C）
> 目标：抽可复用契约 suite + 补多写者场景 + 修 worker 冷启动临界。至此 **Batch 0 全部收口**。

## 一、交付清单

### 新文件（2）

| 文件 | 内容 |
|---|---|
| `tests/helpers/persistence-contract-suite.ts` | `runPersistenceContractSuite({ name, make })` 工厂：11 条契约断言参数化（面向契约而非实现）。未来 SQLite Adapter 在自己测试里一行实例化即可验证语义一致 |
| （重写）`tests/unit/persistence-contract.test.ts` | JSONL 实现的 suite 实例化（断言本体只在 suite 一处维护） |

### 修改（2）

| 文件 | 改动 |
|---|---|
| `src/persistence/jsonl-persistence.ts` | claimRun：恢复 owner/lease 占用判定（B0-B 误删，契约测试互斥场景抓出）；读-判-写进跨进程锁（TOCTOU：锁外判定双 Worker 都读到可认领）；不存在的 run 返回 false 不进锁 |
| `src/persistence/run-store.ts` | `withManifestLock` 导出 + ENOENT 直接抛（死循环修复，见下）；新增 `updateManifestLocked` 无锁内核（锁内调用方防自锁死锁） |

## 二、契约测试当场抓出的 4 个实现缺陷（全部修复）

按排查顺序（每个都是"测试先红、根因在后"）：

| # | 缺陷 | 现象 | 修复 |
|---|---|---|---|
| 1 | claimRun 双认领（TOCTOU） | `Promise.all` 两 Worker 竞争同一 run 都成功——读-判-写三步在锁外执行 | 判定+写入整体进 `withManifestLock` |
| 2 | 锁内自锁死锁 | 修复 1 后套件 88s 挂死：claimRun 锁内调 `updateManifest`（自身再拿同锁）→ `Atomics.wait` 自等待 | run-store 新增 `updateManifestLocked` 无锁内核，锁内只用内核 |
| 3 | **`withManifestLock` 死循环**（既有缺陷，首次被触发） | 仍挂死且 TAP 零输出；`--test-name-pattern` 二分锁定唯一挂点 = claimRun("nope")——run 目录不存在时 `openSync` ENOENT → `statSync` 也抛 → `continue` **无限循环**。原代码从不会对不存在目录加锁，契约测试首次踩中 | ENOENT 直接抛给调用方；claimRun 对不存在 run 先返回 false 不进锁 |
| 4 | lease 占用判定误删（B0-B 回归） | 互斥场景下第二个认领者总成功——认领不改 status，ownerInstanceId+租约是唯一互斥标记，B0-B 以"单机没有跨进程 Worker"为由删除是误判 | 恢复三条件判定（status+pid 存活 / owner+未过期租约） |

**排查方法论沉淀**（详见 experience 文档）：挂死且零输出时用 `--test-name-pattern` 二分锁点；"组成部分单独全过、组合必挂"时对组合结构做减法（单 test 多场景 vs 多 test 注册）；TAP 流式输出 + timeout 外层杀进程看断点位置。

## 三、Worker 冷启动临界修复（上两批遗留）

- 根因（B0-B 实证）：Worker tsx 冷启动 5.1–5.3s，测试 `waitFor("Worker ready")` 预算 5000ms 与之重合。
- 修复：两处 ready 预算 5s → 30s（等待的是进程启动不是逻辑延迟，放宽不掩盖回归）。
- 结果：**worker-supervisor 7/7 全绿**（两轮悬而未决的失败彻底消除），且单跑耗时从 23s 降到 ~13s（此前连"过"的运行都在临界边缘反复重试）。

## 四、验收结果

| 验收项 | 结果 |
|---|---|
| typecheck / build | PASS |
| 契约套件（JSONL） | **11/11 PASS**（8 条既有参数化 + 3 条新多写者：双 writer SEQUENCE、终态不可逆回翻拒绝、claimRun 互斥） |
| worker-supervisor | 7/7 PASS（临界修复后首次全绿） |
| 全量回归 | 525 测试 / 480 过 / 22 失败——失败集与 B0-B 基线逐条同名（python3 占位符 / registry 漂移 / 活服务锁等既有环境项），**本批 0 新失败** |

## 五、Batch 0 收口声明与下一步

Batch 0-A（Agent/Command 边界）、0-B（Persistence 契约）、0-C（契约测试 + 多写者）全部交付。架构边界冻结完成：

- core（engine + runtime）零 Pi 依赖、零命令执行默认、零持久化实现；
- 三个注入缝（AgentSessionRunner / CommandExecutor / WorkflowPersistence）齐备且语义经契约测试锁定；
- 未来 SQLite Adapter = 实现 12 个契约方法 + 跑同一个 suite。

下一步 **Batch 1**：抽取 `packages/core`（runtime / DSL / 调度 / agent 缝 / checkpoint / 事件 / persistence 契约入包；obsidian 三件经能力注册缝出包）+ RunManifest 拆分（WorkflowRunRecord / HostExecutionMetadata）。
