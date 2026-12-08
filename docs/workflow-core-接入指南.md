# workflow-core 第三方接入指南（@pi-agentic-workflow/core）

> 读者向文档：面向要在自己项目里使用工作流执行内核的开发者。
> 来源：pi-agentic-workflow v3 拆包（Batch 0-4），第二宿主（pi-code-mode）已实证。

## 一、core 是什么 / 不是什么

**是**：独立 TypeScript 工作流执行内核——JS DSL 声明任务、跨隔离子 Agent 分发、确定性重放、人工审批、中断恢复。宿主无关：不绑定 Agent SDK、存储介质、命令执行环境。

**不是**：开箱即用的产品。core 遵循"**零默认实现**"——三个注入缝（Agent / 命令执行 / 持久化）都由宿主提供，缺注入显式报错而非静默降级。这是有意设计：命令执行缺注入若静默退回宿主权限执行，沙盒承诺即失效。

## 二、三注入缝

### AgentSessionRunner（必注入）

```ts
const agent: AgentSessionRunner = {
  async run(prompt, options) {
    // options: { label?, agentType?, model?, schema?, signal?, onUsage?, onSessionCreated? }
    return { type: "text" | "structured", value, sessionId }
  },
}
```

- `schema` 存在时要求结构化输出（返回 JSON 对象，core 侧校验）
- `signal` 中止时抛含 "abort" 的错误（映射 WORKFLOW_ABORTED，可恢复）

### WorkflowPersistence（必注入）

12 个契约方法：`createRun / getRun / transitionRun / claimRun / appendJournal / loadJournal / appendEvents / readEvents / lastEventSequence / saveResult / listRuns / readResult / saveDecision`。

语义硬要求（**请用官方契约测试套件验证你的实现**，见第四节）：

| 方法 | 硬要求 |
|---|---|
| `transitionRun` | `expectedStatus` / `expectedNotTerminal` 不满足时抛 `PersistenceConflictError`（终态不可逆）；`force` 仅 resume 路径 |
| `claimRun` | 互斥：并发认领同一 run 只有一个成功（占用 = status running+进程存活，或 owner+未过期租约） |
| `appendEvents` | `expectedLastSequence` 不匹配抛 SEQUENCE conflict（防事件流分叉） |
| `appendJournal` | journal key 唯一；**await 落盘确认后才返回**（core 在节点成功后 await 此方法才继续） |

### CommandExecutor（用 command() 时必注入）

`execute({ executable, args, timeoutMs, cwd }, { signal, baseCwd })` → `{ exitCode, stdout, stderr, truncated, durationMs }`。缺注入时脚本调 `command()` 显式报错。**安全要求**：不可信 workflow 来源请注入沙盒/容器实现——VM 只做确定性控制，不是安全沙箱。

### 领域能力（可选）

`WorkflowCapabilityRegistry`：把领域原语（笔记库读写、内部 API 调用等）注册给脚本。写面能力（`write: true`）额外要求 run 经审批链授权；未注册原语在脚本中引用即 ReferenceError。

## 三、副作用与恢复的正确认知

- journal 回放保证"已记账节点不重复消耗 token/计算"；
- **不保证外部副作用 exactly-once**：副作用已发生、journal 未落盘的窗口崩溃，恢复会重放该节点；
- 现有缓解：interrupted run 恢复需显式 `acknowledgeSideEffects`（风险告知，不是阻止重放）；
- 发布/支付/部署类节点：走 `checkpoint` 人工审批或幂等键，不要裸跑后靠 resume 兜底。

## 四、实现验证：契约测试套件

任何 `WorkflowPersistence` 实现请跑同一套断言（11 条，含多写者场景）：

```
pi-agentic-workflow 仓库 tests/helpers/persistence-contract-suite.ts
用法：runPersistenceContractSuite({ name: "MySqlitePersistence", make: () => ({ p, cleanup }) })
```

已在两个实现上验证：JSONL（pi-agentic-workflow）、pi-code-mode 文件桥接（`packages/workflow-core-bridge/`）。第二宿主完整集成实例（Agent 透传 / 沙盒命令适配 / 双宿主一致性对比）见 pi-code-mode 仓库 `packages/workflow-core-bridge/` 与 `tests/workflow-core-bridge/parity.test.ts`。

## 五、双宿主实证

| 宿主 | 组合 | 状态 |
|---|---|---|
| pi-agentic-workflow（CLI/Web/微信 Gateway） | Pi Agent + JSONL + Node spawn | 生产使用 |
| pi-code-mode | 自研 Agent（同形透传）+ 受控沙盒执行 + 文件持久化桥接 | 2026-12-08 集成验证：同一 Workflow JS 两宿主执行结果逐字段一致（fixture 锁定），契约 suite 11/11 |

## 六、引用

- 调研与架构：pi-agentic-workflow `dev-docs/research/2026-12-08/2026-12-08-工作流执行架构与移植性评估.md`（v3）
- 集成方案与报告：pi-code-mode `dev-docs/planning/2026-12-08/2026-12-08-workflow-core-batch3-integration-plan.md`、`dev-docs/progress-result/2026-12-08-workflow-core-Batch3-集成验证报告.md`
- DSL 原语参考：pi-agentic-workflow `docs/DSL.md`
