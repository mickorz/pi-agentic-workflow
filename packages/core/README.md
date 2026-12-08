# @pi-agentic-workflow/core

独立 TypeScript 工作流执行内核：把一个任务声明变成跨隔离子 Agent 分发、确定性门禁、AI 对抗审查、人工审批、可中断恢复的编排执行。**宿主无关**——不绑定任何 Agent SDK / LLM 网关 / 存储介质 / 命令执行环境。

从 `pi-agentic-workflow`（Pi Agent 工作流编排 CLI Runtime）提炼，已在两个宿主验证：本仓 CLI/Web/微信 Gateway 与 pi-code-mode（代码式工作流编排插件）。

## 特性

- **JS DSL**：`agent` / `parallel` / `sequence` / `fallback` / `race` / `workflow()`（子流程）/ `check` / `verify`（AI 对抗审查）/ `checkpoint`（人工审批挂起）/ `command` / `phase` / `log` / `setConcurrency` / `retry` / `scriptDir`（脚本自身目录）
- **确定性重放**：脚本在受控 VM 执行，`Date.now()` / `Math.random()` 被中和；每次 agent/command 调用按哈希写 journal，恢复时哈希命中直接回放（不重复消耗 token），脚本内容变更即拒绝复用
- **失败语义**：可恢复失败有界重试；耗尽后登记"阶段失败闸门"，下个 phase 边界终止并报告——**绝不静默成功**
- **事件同源**：`run.*` / `node.*` 事件 sequence 单调，CLI / JSONL / SSE 消费同一份流
- **三注入缝（core 零默认实现，宿主必注入）**：
  - `AgentSessionRunner` —— Agent 执行（Pi / OpenAI / 自研均可）
  - `CommandExecutor` —— 系统命令执行（Node spawn / Windows 沙盒 / Docker / 远程执行均可；缺注入显式报错，杜绝静默退回宿主权限）
  - `WorkflowPersistence` —— 运行持久化（JSONL / SQLite / 任意介质；CAS 状态迁移 + Worker 租约 + 事件序列前置条件 + checkpoint 决策事务边界）
- **领域能力注册缝**：`WorkflowCapabilityRegistry`——宿主把领域原语（如 Obsidian 读写）注册进来，按脚本 `meta.capabilities` 声明 + 写面授权门注入 VM

## 安装

```bash
npm install @pi-agentic-workflow/core
```

要求 Node >= 22。唯一运行时依赖：acorn（DSL 解析）。

## 最小接入（四步）

```ts
import {
  runWorkflow,
  type AgentSessionRunner,
  type WorkflowPersistence,
} from "@pi-agentic-workflow/core"

// 1) Agent 注入：实现 AgentSessionRunner（示例：任意 LLM 网关）
const agent: AgentSessionRunner = {
  async run(prompt, options) {
    const reply = await myLlm.complete({ prompt, schema: options?.schema, signal: options?.signal })
    return { type: "text", value: reply, sessionId: crypto.randomUUID() }
  },
}

// 2) Persistence 注入：实现 WorkflowPersistence 契约 12 方法（CAS / 租约 / 序列前置）
//    参考实现包：@pi-agentic-workflow/storage-jsonl（JSONL 文件介质，独立可装）
//    或直接接你自己的 DB / SQLite；契约测试套件见下方“注入实现参考”
const persistence: WorkflowPersistence = myPersistence
// 3) CommandExecutor 注入：脚本用到 command() 时必须提供（无默认值，防权限绕过）
//    参考实现：同仓库 src/adapters/node/node-spawn-command-executor.ts
// 4) 执行
let runId = "my-run-1"
const result = await runWorkflow(scriptSource, {
  runId,
  agent,
  persistence,
  commandExecutor: myCommandExecutor, // 可选：不用 command() 可省略
  args: { title: "示例" },
  // 直调 runWorkflow 时 journal/事件落盘由调用方接（engine 路径自动接）：
  onAgentJournal: (entry) => persistence.appendJournal(runId, entry),
})
```

`result`：`{ result, logs, phases, agents, agentCount, durationMs, runId }`；`result.result` 为脚本 `return` 值。

### Workflow 脚本形态

```js
export const meta = {
  name: "my_flow",
  description: "示例流程",
  phases: [{ title: "采集" }, { title: "加工" }],
}

const raw = await agent("抓取数据", { label: "fetch" })
const cleaned = await sequence([
  async (prev) => clean(prev),
  async (prev) => enrich(prev),
])
await check(() => cleaned.ok, "清洗未通过")
const ok = await checkpoint("继续执行？")
return { cleaned, ok }
```

规则：脚本必须确定性（`Date.now()` / `Math.random()` 不可用）；`meta.capabilities` 声明所需领域能力；`agent()` / `command()` 至少调用一次。

路径全局（包化前置，2026-12-08）：

- `scriptDir`：当前脚本自身所在目录（canonicalPath 优先解析；子 workflow 各自取子脚本目录）——定位脚本自己的 package 资产（Python/Node 后端、模板、静态资源），如 `command({ executable: "python3", args: [scriptDir + "/backend/run.py", ...] })`；
- `args.cwd` / `fileExists()` / `command({ cwd })` 仍以 run 级 cwd（`WorkflowRunOptions.cwd`，缺省 process.cwd()）为基准——用户工作空间定位，与 `scriptDir` 各管一摊，不因后者存在而改变。

## 注入实现参考

| 缝 | 参考实现 | 说明 |
|---|---|---|
| AgentSessionRunner | `@pi-agentic-workflow/pi-adapter`（`src/pi-agent-adapter.ts`） | Pi Agent 实现：会话隔离 / 工具 profile / 用量统计 / 结构化输出校验 / 取消 |
| CommandExecutor | pi-agentic-workflow 仓库 `src/adapters/node/node-spawn-command-executor.ts` | spawn 逐参数（无 shell）/ 输出上限 / 超时双杀 |
| WorkflowPersistence | `@pi-agentic-workflow/storage-jsonl`（`src/jsonl-persistence.ts`） | JSONL 介质：CAS / 租约 / 序列前置条件完整语义 |
| 领域能力注册 | `@pi-agentic-workflow/obsidian-extension` | obsidian 三原语 + 注册表工厂（能力声明串与原语名分离） |
| 契约测试 | pi-agentic-workflow 仓库 `tests/helpers/persistence-contract-suite.ts` | **任何 Persistence 实现跑同一套 11 条断言**（含多写者场景）验证语义一致 |
| 宿主组合形态 | pi-agentic-workflow 仓库 `src/pi-engine.ts` | 根层全套缺省注入工厂（engine / run-service 两形态） |

第二宿主完整实例见 pi-code-mode 仓库 `packages/workflow-core-bridge/`（Windows 沙盒 CommandExecutor 适配、Agent 同形透传、契约 suite 11/11 通过）。

## 安全与边界

- VM 是**确定性控制**不是安全沙箱：workflow 来源可信是前提；不可信来源请把 `CommandExecutor` 注入为容器/沙盒实现
- `command()` 缺注入显式报错（不存在静默宿主执行路径）
- journal 回放保证"已记账节点不重复消耗"，**不保证外部副作用 exactly-once**——发布/支付类节点请走 `checkpoint` 或幂等键
- 终态不可逆（completed/failed/cancelled/interrupted 不可被迟到写入回翻）

## License

MIT
