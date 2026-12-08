# @pi-agentic-workflow/pi-adapter

`@pi-agentic-workflow/core` Agent 注入缝（`AgentSessionRunner`）的 **[Pi coding agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) 实现**——把 core 的 agent() 节点接到真实 LLM Agent（会话隔离、工具权限、模型解析、用量统计、结构化输出、取消）。

core 不依赖本包：其他宿主（OpenAI / 自研 Agent / 网关）实现自己的 `AgentSessionRunner` 即可。

## 内容

- `PiAgentAdapter` —— `AgentSessionRunner` 实现：
  - **会话隔离**：每次 `run()` 创建独立 in-memory session（互不共享上下文），结束 dispose（无论成败）
  - **工具 profile**（执行层强制，不靠系统提示词）：
    - `explore`（缺省）：只读白名单 `read / grep / find / ls`——**不配 bash**（bash 可绕过只读）
    - `general`：可写 `read / bash / edit / write`
    - 未知 agentType 直接抛结构性错误（不静默降级）
  - **模型解析**：`ModelResolver` 支持 `"provider/modelId"` spec 或裸 id（匹配唯一 provider）；缺省用会话默认模型
  - **用量统计**：订阅 message_end 累加 usage → `onUsage`（tokens / cost 回填 run 记录）
  - **结构化输出**：`schema` → prompt 追加 JSON 指令 + 本地解析校验
  - **取消**：`signal` → `session.abort()`；aborted 后 prompt 落定抛 "aborted"（映射 WORKFLOW_ABORTED）
- `resolveToolProfile` / `EXPLORE_TOOLS` / `GENERAL_TOOLS` / `KNOWN_AGENT_TYPES` —— 工具 profile 表
- `ModelResolver` —— 模型 spec 解析

## 安装

```bash
npm install @pi-agentic-workflow/pi-adapter
```

要求 Node >= 22。依赖 `@earendil-works/pi-coding-agent`（peer 语义，随本包安装）。

## 最小接入

```ts
import { createWorkflowEngine } from "@pi-agentic-workflow/core"
import { PiAgentAdapter } from "@pi-agentic-workflow/pi-adapter"

// 单 runner（所有 run 共用 adapter，每次 run 内部仍会话隔离）
const engine = createWorkflowEngine({
  baseDir: process.cwd(),
  runner: new PiAgentAdapter({ cwd: process.cwd(), defaultModel: "provider/model-id" }),
  // persistence / commandExecutor 由宿主注入（见 core README）
})

// 或工厂形态（每次 run 按其 cwd / model 构造，推荐多项目宿主）：
// const runnerFactory = (ctx: { cwd: string; model?: string }) =>
//   new PiAgentAdapter({ cwd: ctx.cwd, ...(ctx.model ? { defaultModel: ctx.model } : {}) })
```

workflow 脚本侧的对应写法：

```js
// 只读分析（缺省 explore：read/grep/find/ls）
const analysis = await agent("分析这个目录的代码结构", { label: "analyze" })
// 写类任务（general：read/bash/edit/write）
const draft = await agent("按大纲写正文", {
  label: "draft",
  agentType: "general",
  schema: { type: "object", properties: { article_md: { type: "string" } }, required: ["article_md"] },
})
```

## 参考

- 根仓库组合点：`src/pi-engine.ts` 的 `piRunnerFactory` / `createPiWorkflowEngine`（缺省注入本 adapter 的完整宿主形态）
- 工具 profile 设计出处：V1 执行文档 §2.6（权限落在工具执行层，缺 bash 的 explore 防绕过）
- 测试：`tests/unit/tool-profiles.test.ts` / `tests/unit/pi-adapter.test.ts` / `tests/integration/pi-adapter.test.ts`

## License

MIT
