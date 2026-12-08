/**
 * @pi-agentic-workflow/core —— 工作流执行内核公共 API（Batch 1：源码重导出形态）
 *
 * 物理形态说明：本包当前以重导出方式指向 monorepo 根 src/ 的 core 模块（Batch 1 验证包边界）；
 * Batch 2 宿主收口时物理搬迁为独立 src 树（import 改写为包内相对路径）。
 *
 * 依赖红线（CI 可 grep 验证，见 tests/unit/core-seams.test.ts）：
 *  - 不 import Pi SDK（@earendil-works/*）
 *  - 不提供 CommandExecutor 默认实现（宿主必注入）
 *  - 不包含持久化实现（WorkflowPersistence 契约在此，JSONL 实现在根包 adapters/storage 侧）
 *  - 不内置领域能力（obsidian 等经 WorkflowCapabilityRegistry 由宿主注册）
 *
 * 领域划分（v3 9.3）：
 *  - 引擎域：RunManifest（runId/scriptHash/args/status/options...）
 *  - 宿主域：HostExecutionMetadata / RunManifestOnDisk（pid/owner/lease——磁盘平铺兼容，SQLite Adapter 起归位 host 子对象）
 */

// ── 编排核心 ──
export { runWorkflow } from "./src/runtime/workflow-runtime.js";
export type { WorkflowRunOptions, ScriptAgentOptions } from "./src/runtime/workflow-runtime.js";
export { parseWorkflowScript } from "./src/runtime/vm.js";
export { WorkflowError, WorkflowErrorCode, wrapError } from "./src/runtime/errors.js";
export type { AgentRecord, AgentUsage, WorkflowMeta, WorkflowRunResult } from "./src/runtime/types.js";

// ── 注入缝（三缝齐备，core 均无默认实现）──
export type { AgentSessionRunner, AgentRunOptions, AgentExecutionResult } from "./src/agent/session-runner.js";
export type { CommandExecutor, CommandContext } from "./src/runtime/command-executor.js";
export {
  DEFAULT_COMMAND_TIMEOUT_MS,
  DEFAULT_COMMAND_OUTPUT_BYTES,
  COMMAND_KILL_GRACE_MS,
} from "./src/runtime/command-executor.js";
export type {
  WorkflowPersistence,
  TransitionRunInput,
  ClaimRunInput,
  AppendEventsInput,
  SaveDecisionInput,
} from "./src/runtime/persistence-contract.js";
export { PersistenceConflictError } from "./src/runtime/persistence-contract.js";

// ── 领域能力注册缝（obsidian 等由宿主注册；core 不内置）──
export { WorkflowCapabilityRegistry } from "./src/runtime/capabilities.js";
export type { WorkflowCapability } from "./src/runtime/capabilities.js";

// ── 事件（同源协议）──
export { WORKFLOW_EVENT_SCHEMA_VERSION, isWorkflowEvent } from "./src/events/types.js";
export type { WorkflowEvent, WorkflowEventType, WorkflowEventSink } from "./src/events/types.js";
export { createEventEmitter } from "./src/events/emitter.js";
export { validateEventSequence } from "./src/events/types.js";

// ── 引擎（缺 runner/commandExecutor 即显式报错；宿主负责注入）──
export { createWorkflowEngine } from "./src/engine.js";
export type {
  WorkflowEngine,
  WorkflowInput,
  WorkflowHandle,
  RunSnapshot,
  CheckpointDecision,
  EngineConfig,
  RunnerFactory,
} from "./src/engine.js";

// ── 引擎域/宿主域类型（v3 9.3）──
export type { RunManifest, HostExecutionMetadata, RunManifestOnDisk, RunStatus, RunListItem } from "./src/persistence/run-store.js";
export type { JournalEntry } from "./src/runtime/types.js";

// ── 校验（纯函数，无实现介质）──
export { validateJsonSchema, SchemaValidationError } from "./src/validation/schema-validator.js";
export type { SchemaIssue } from "./src/validation/schema-validator.js";

// ── 持久化域函数与类型（宿主 run-service / CLI / supervisor 直接使用；实现介质无关）──
export {
  createManifest,
  updateManifest,
  updateManifestLocked,
  readManifest,
  listRuns,
  runsRoot,
  runDir,
  hashContent,
  hashArgs,
  isPidAlive,
  TERMINAL_STATUSES,
  atomicWriteJson,
  writeResult,
  withManifestLock,
} from "./src/persistence/run-store.js";

// ── Worker 模式错误（WorkflowScriptError 由 engine 抛出，宿主 run-service 捕获分类）──
export { WorkflowScriptError } from "./src/engine.js";

// ── command 节点类型（NodeSpawnCommandExecutor 等宿主实现需要）──
export type { CommandSpec, CommandResult } from "./src/runtime/types.js";
