/**
 * pi-agentic-workflow 公共核心 API
 *
 * Core 不依赖 CLI；第三方 TS 程序可经本入口独立调用引擎。
 */

// 编排核心
export { runWorkflow } from "@pi-agentic-workflow/core";
export type { WorkflowRunOptions, ScriptAgentOptions } from "@pi-agentic-workflow/core";
export { parseWorkflowScript } from "@pi-agentic-workflow/core";
export { WorkflowError, WorkflowErrorCode, wrapError } from "@pi-agentic-workflow/core";
export type { AgentRecord, AgentUsage, WorkflowMeta, WorkflowRunResult } from "@pi-agentic-workflow/core";

// 注入缝
export type { AgentSessionRunner, AgentRunOptions, AgentExecutionResult } from "@pi-agentic-workflow/core";

// Command 执行缝（v3 9.1，Batch 0-A：core 零默认实现，宿主必注入）
export type { CommandExecutor, CommandContext } from "@pi-agentic-workflow/core";
export {
  DEFAULT_COMMAND_TIMEOUT_MS,
  DEFAULT_COMMAND_OUTPUT_BYTES,
  COMMAND_KILL_GRACE_MS,
} from "@pi-agentic-workflow/core";

// 持久化契约（v3 9.2，Batch 0-B：engine 读写全走契约；实现由宿主注入）
export type {
  WorkflowPersistence,
  TransitionRunInput,
  ClaimRunInput,
  AppendEventsInput,
  SaveDecisionInput,
} from "@pi-agentic-workflow/core";
export { PersistenceConflictError } from "@pi-agentic-workflow/core";
export { JsonlPersistence } from "@pi-agentic-workflow/storage-jsonl";

// 根聚合层兼容入口（core 去默认后的宿主默认注入）
export { createPiWorkflowEngine, createPiRunApplicationService, piRunnerFactory } from "./pi-engine.js";
export { NodeSpawnCommandExecutor, nodeSpawnCommandExecutor } from "./adapters/node/node-spawn-command-executor.js";
export type { RunnerFactory } from "@pi-agentic-workflow/core";

// Pi Adapter（可选依赖；runtime 不 import 它）
export { PiAgentAdapter } from "@pi-agentic-workflow/pi-adapter";
export type { PiAdapterOptions } from "@pi-agentic-workflow/pi-adapter";
export { resolveToolProfile, EXPLORE_TOOLS, GENERAL_TOOLS, KNOWN_AGENT_TYPES } from "@pi-agentic-workflow/pi-adapter";
export { validateJsonSchema, SchemaValidationError } from "@pi-agentic-workflow/core";
export type { SchemaIssue } from "@pi-agentic-workflow/core";

// 持久化（P2）
export { loadJournal, appendJournalEntry } from "@pi-agentic-workflow/storage-jsonl";
export {
  listRuns,
  readManifest,
  runDir,
  runsRoot,
  hashContent,
  hashArgs,
  isPidAlive,
} from "@pi-agentic-workflow/core";
export type { RunManifest, RunStatus, RunListItem } from "@pi-agentic-workflow/core";

// 事件（P3）
export { WORKFLOW_EVENT_SCHEMA_VERSION, isWorkflowEvent } from "@pi-agentic-workflow/core";
export type { WorkflowEvent, WorkflowEventType, WorkflowEventSink } from "@pi-agentic-workflow/core";
export { createEventEmitter } from "@pi-agentic-workflow/core";
export { appendEvent, readEvents, validateEventSequence, eventsPath } from "@pi-agentic-workflow/storage-jsonl";

// 引擎公共 API（P3）
export { createWorkflowEngine } from "@pi-agentic-workflow/core";
export type {
  WorkflowEngine,
  WorkflowInput,
  WorkflowHandle,
  RunSnapshot,
  CheckpointDecision,
  EngineConfig,
} from "@pi-agentic-workflow/core";

// checkpoint 通道
export { createTerminalCheckpointProvider } from "@pi-agentic-workflow/web-server";

// V2 应用服务层（Web 与 CLI 共用入口）
export { RunApplicationService, ServiceError, createRunApplicationService } from "@pi-agentic-workflow/web-server";
export type { StartRunOptions, ResumeOptions, ServiceConfig, ServiceErrorCode, RunDetail } from "@pi-agentic-workflow/web-server";
export { CheckpointService } from "@pi-agentic-workflow/web-server";
export type {
  RunStatusV2,
  RunDecision,
  CheckpointRecordV2,
  StartRunInputV2,
  WorkflowEventV1,
} from "@pi-agentic-workflow/web-server";
export { toV2Event } from "@pi-agentic-workflow/web-server";

// wechat-dispatch（WX-P1）
export { WorkflowRegistry } from "./dispatch/registry.js";
export { IntentRouter, CONFIDENCE_GATE } from "./dispatch/intent-router.js";
export type { RoutingLLM } from "./dispatch/intent-router.js";
export { ConversationStore } from "./dispatch/conversation.js";
export { TaskStore } from "./dispatch/task-store.js";
export { Dispatcher } from "./dispatch/dispatcher.js";
export type { ExecutionService } from "./dispatch/dispatcher.js";
export { ModelRouter } from "./model-routing/model-router.js";
export type { ModelPoolConfig, ModelAvailability } from "./model-routing/model-router.js";
export { MessageInbox } from "./gateway/message-inbox.js";
export { WechatBotAdapter, CHAT_FALLBACK_REPLY } from "./gateway/wechat/bot-adapter.js";
export type { BotAdapter } from "./gateway/wechat/bot-adapter.js";
export { Notifier } from "./notify/notifier.js";
export type {
  Intent,
  Action,
  RiskLevel,
  BotInboundMessage,
  BotMessageReceipt,
  WorkflowRegistration,
  RoutePlan,
  ConversationState,
  TaskBinding,
  ModelRoutingDecision,
  ModelTier,
  PlanInput,
  ExecutionAuthorization,
  ExecuteResult,
} from "./contracts/wx.js";
export { DispatchError } from "./contracts/wx.js";
