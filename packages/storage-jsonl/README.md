# @pi-agentic-workflow/storage-jsonl

`@pi-agentic-workflow/core` 持久化契约（`WorkflowPersistence`）的 **JSONL / JSON 文件实现**：run 目录结构、manifest CAS 状态迁移、claimRun 租约、事件 SEQUENCE 前置条件、journal 回放与 events sink 的完整落地。

定位是**介质参考实现**：core 只含契约不含介质；本包是第一个 Adapter（原 engine 直调文件函数的整体包装，落盘格式与字节级行为不变）。换介质（SQLite / Postgres / 云存储）= 实现 12 个契约方法 + 跑同一套契约测试，宿主代码零改动。

## 内容

- `JsonlPersistence` —— `WorkflowPersistence` 12 方法：
  - `transitionRun`：`expectedStatus` 不匹配抛 `PersistenceConflictError`（显式拒绝，不静默丢弃）；终态不可逆守卫
  - `claimRun`：JSONL 单机无真正租约，用 **"pid 存活即不可认领"** 表达存活 owner（等价原 `engine.resume` 的 isPidAlive 校验）；认领成功写入 `ownerInstanceId` / `leaseUntil`
  - `appendEvents`：`expectedLastSequence` 不匹配抛 SEQUENCE conflict（事件流单调铁证）
- journal 读写 —— append-only JSONL，损坏行跳过不致命（`loadJournal` / `appendJournalEntry` / `journalPath`）
- events sink —— `appendEvent` / `readEvents`（`after` 游标增量读）/ `validateEventSequence` / `lastEventSequence`

## 安装

```bash
npm install @pi-agentic-workflow/storage-jsonl
```

要求 Node >= 22。零第三方依赖（只依赖 core 契约类型与文件系统）。

## 最小接入

```ts
import { createWorkflowEngine } from "@pi-agentic-workflow/core"
import { JsonlPersistence } from "@pi-agentic-workflow/storage-jsonl"

const baseDir = process.cwd() // .pi-workflows/runs/<runId>/{manifest.json,result.json,events.jsonl,journal.jsonl} 的根
const persistence = new JsonlPersistence({ baseDir })

const engine = createWorkflowEngine({
  baseDir,
  persistence, // core 无持久化默认——缺注入显式报错
  // runner / runnerFactory / commandExecutor 由宿主注入（见 core README）
})
```

## 落盘布局

```
<baseDir>/.pi-workflows/runs/<runId>/
├── manifest.json     # run 状态机（CAS 迁移；终态不可逆）
├── result.json       # 脚本 return 值（completed 时写入）
├── events.jsonl      # run.* / node.* 事件流（sequence 单调）
└── journal.jsonl     # agent/command 节点回放缓存（哈希命中不重跑、不重复消耗 token）
```

## 换介质参考

任何新介质实现跑同一套契约套件验证语义一致：`pi-agentic-workflow` 仓库
`tests/helpers/persistence-contract-suite.ts`（**11 条断言，含多写者场景**——
claimRun TOCTOU / 锁死循环 / 自锁死锁 / lease 误删均有覆盖，历史坑见
`dev-docs/experience/withManifestLock两类锁缺陷与契约测试排查法.md`）。

## 边界与注意事项

- 多实例并发写同一 run 目录依赖 `withManifestLock` 文件锁（跨进程互斥）；**跨机部署不适用**——claimRun 的存活判定只看本机 pid
- journal 损坏行跳过：恢复时回放缓存缺一条只会重跑该节点（幂等安全），不会整 run 拒绝
- 事件与 manifest 出现说法不一致时的排查思路见 `dev-docs/experience/engine异步化落盘竞态与worker冷启动临界.md`（矛盾证据法）

## License

MIT
