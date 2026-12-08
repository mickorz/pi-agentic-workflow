/**
 * @pi-agentic-workflow/pi-adapter —— core AgentSessionRunner 的 Pi coding agent 实现
 *
 * 会话隔离（每 run 独立 in-memory session）/ 工具 profile（explore 只读白名单 / general 可写，
 * 执行层强制）/ 模型解析 / 用量统计 / 结构化输出本地校验 / 取消接线。
 * 这是 core 的可选 Adapter——其他宿主（OpenAI / 自研 Agent）实现自己的 AgentSessionRunner 即可，
 * core 不依赖本包。
 */

export { PiAgentAdapter } from "./pi-agent-adapter.js"
export type { PiAdapterOptions } from "./pi-agent-adapter.js"
export { resolveToolProfile, EXPLORE_TOOLS, GENERAL_TOOLS, KNOWN_AGENT_TYPES } from "./tool-profiles.js"
export { ModelResolver } from "./model-resolver.js"
