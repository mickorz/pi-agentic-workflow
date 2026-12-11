# packages/durable-bridge 拆包方案（Batch3 设计）

> 日期：2026-12-11
> 依据：POC B/D（2011497）+ A/C/E Batch1（085cec4）+ Core 租约修复（fb4fe15）
> 状态：设计定案待实施（Batch4）
> 定位：pi-durable 与 Workflow Core 之间的唯一集成面；不绑定微信/公众号等任何业务

## 一、包面（最小集，POC 已验证形态直接命名）

```
packages/durable-bridge/
├── src/
│   ├── index.ts                     # 公开导出面（唯一）
│   ├── manager.ts                   # DurableTaskManager：宿主生命周期门面
│   ├── adapter.ts                   # WorkflowTaskAdapter：run 级 phase 工厂
│   ├── request-id.ts                # createOrReuseTask（requestId 去重契约）
│   ├── lease-compat.ts              # LeaseCompensatingPersistence（兼容适配器，可退役）
│   └── internal/
│       ├── spawn-executor.ts        # NodeSpawnCommandExecutor（与根层共用实现，导出复用）
│       └── probe.ts                 # readOnly 探针（Dashboard 类只读访问）
├── package.json                     # deps: pi-durable@1.9.1(锁精确版本) + peer core/storage-jsonl
└── tsconfig.json
```

### DurableTaskManager（manager.ts）

宿主持有的门面，收敛 POC host.ts 的全部生命周期逻辑：

```ts
class DurableTaskManager {
  static open(opts: {
    storagePath: string;            // 一 task 一 SQLite 由调用方传路径（第一版单文件）
    registry: { tasks: AnyTask[] }; // Bridge 负责装进 defineExtension + registry.install
    onReport?: (r: Report) => void;
    readOnly?: boolean;             // Dashboard 模式
  }): Promise<DurableTaskManager>;

  submitOrReuse<I extends BridgeTaskInput>(kindName: string, input: I): Promise<TaskId>;
  resume(): void;
  waitAll(opts?: { exitOnSleeping?: boolean; pollMs?: number }): Promise<TaskOutcome[]>;
  deliverSignal(taskId, token, key, value): Promise<SignalResult>;  // 单写者内投递
  close(): Promise<void>;
}
```

- 承接：轮询循环、exit-on-sleeping 的 sleepStreak 防唤醒竞态、终态退出码映射（faulted→1）。
- 不承接：审批决策文件轮询（领域层逻辑，宿主组合用 deliverSignal 自行实现——POC D 场景保持 host 侧）。

### WorkflowTaskAdapter（adapter.ts）

run 级 phase 工厂（S1 包装策略的形式化）：

```ts
interface RunPhaseSpec {
  scriptPath: string;             // 与 task kind 绑定校验（E1 教训：script/kind 不匹配静默假成功）
  runsDir: string;
  runKey: string;                 // 确定性 runId 派生源（每 phase 独立 runId，防 completed 幂等跳过）
}
function defineWorkflowRunPhase(spec, engine): PhaseHandler;      // 查状态→start/resume 三分支，绝不 claimRun
function defineSleepPhase(spec, sleepMs): ...                     // C 场景形态
function defineJoinChildren(...)                                  // A 场景形态（createTask+waiting 同 commit）
```

### request-id.ts

`createOrReuseTask`（POC bridge.ts 原样，Batch1 已验证：并发去重 + 重启去重 + 无孤立 task）。

### lease-compat.ts

`LeaseCompensatingPersistence` 保留：对未升级的旧 JsonlPersistence（外部宿主引用旧 core 版本）仍有效；core ≥ 修复版本的实现下补偿分支不触发、行为等价纯透传。文档标注"core 修复版本起可退役"。

## 二、依赖边界

| 方向 | 规则 |
|------|------|
| durable-bridge → pi-durable | 锁 `1.9.1` 精确版本（Experimental，升级=显式动作+全量 runner 回归） |
| durable-bridge → @pi-agentic-workflow/core | peerDependency（engine/persistence 契约；core 零感知 bridge） |
| durable-bridge → storage-jsonl | peerDependency（JsonlPersistence 注入示例） |
| core → durable-bridge | **禁止**（单向依赖，红线） |
| durable-bridge → 业务包（wx-article 等） | **禁止**（POC 已遵守，包面零业务概念） |

pi-durable 类型只允许出现在 durable-bridge 内部与宿主的 task 定义文件；core/packages 其余包零 pi-durable import（CI 可加 lint 规则）。

## 三、生命周期与错误模型

- **生命周期**：open（storage+Harness+registry）→ submitOrReuse/resume → waitAll 轮询 → close。进程模型延续 POC：Harness 与 engine 同进程（单写者），workflow 子命令由 engine spawn（树可整体击杀）。
- **错误模型**（对齐 POC 实测语义）：
  - task 级：pi-durable outcome（completed/failed/aborted/**faulted**——phase 抛错为 faulted，Manager 的 waitAll 映射为非零退出与结构化错误）；
  - run 级：WorkflowError code 透传（RESUME_MISMATCH 不可恢复 / COMMAND_* 可恢复语义不变）；
  - 接缝错误：resume 被拒（活 owner 持有）抛带 owner/lease 上下文的错误——core 修复后仅剩真实并发冲突场景。
- **恢复语义承诺**（写进包 README，不做 Exactly Once 宣传）：已提交节点不重复执行；进行中节点可能重新执行；外部副作用需调用方幂等保护（effect+idempotencyKey 属 Workflow Core 另立能力，不进 Bridge）。

## 四、Batch4 迁移清单

1. 新建 packages/durable-bridge（POC src 按上面包面拆分迁移；host.ts 不迁——宿主组装代码留 sandbox 作参考示例）；
2. runner.py 升级为包验收套件（manual-test 化或留 sandbox 均可，断言集不变）；
3. pi-workflow 根 CLI 增加 `durable-host` 子命令（--task/--request-id/--exit-on-sleeping/--compensated 参数面沿用 POC host）；
4. docs/ 读者向接入指南（含恢复语义承诺与单写者约束）；
5. 版本 0.1.0，与 core 等包一并 npm publish（待 npm login）。

## 五、验收标准（Batch4 出口）

- 全量 runner（9 场景 54 断言）对 packages/durable-bridge 全 PASS；
- core/packages 546 单测 0 新失败；
- Bridge 包独立 tsc 编译通过；pi-durable 类型不出现在 core/storage-jsonl/pi-adapter/web-server 的 dist；
- 同一 Workflow JS 双宿主回归（POC host + 根 CLI durable-host）结果一致。
