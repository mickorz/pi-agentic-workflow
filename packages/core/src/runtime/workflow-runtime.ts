/**
 * Workflow Runtime —— 宿主无关的编排核心（P1 完整版）
 *
 * 迁移自参考仓库 src/runtime/workflow-runtime.ts（SHA 3373d1a），按 V1 执行文档裁剪。
 *
 * P0：args / phase / log / agent / parallel / sequence / setConcurrency / 阶段失败闸门
 * P1：fallback / race / workflow（子流程）/ check / verify / retry + fileExists / commandSuccess
 * P2：journal / resume / checkpoint（计划）
 *
 * 关键语义（与参考仓库一致）：
 *  - agent 可恢复失败重试耗尽 → 返回 null + 登记阶段失败闸门（不静默成功）
 *  - parallel：recoverable 塌缩 null；non-recoverable 上抛
 *  - sequence：抛出型可恢复失败立即停止；agent 耗尽 null 继续传递（闸门兜底）
 *  - fallback：串行竞争，首个 success 采纳；「null + 新增耗尽登记」视为候选失败换下一个
 *  - race：首个 success 胜出并 abort 兄弟候选（局部中止面经 ALS 传播）
 *  - workflow()：childSeq 同步领号（并行下 journal 身份稳定）、自环/深度检查、structuredClone 边界
 */

import fs from "node:fs";
import path from "node:path";
import { exec } from "node:child_process";
import { createLimiter } from "./semaphore.js";
import {
  DEFAULT_COMMAND_TIMEOUT_MS,
  type CommandExecutor,
} from "./command-executor.js";
import { parseWorkflowScript, runScriptInVm } from "./vm.js";
import { WorkflowError, WorkflowErrorCode, wrapError } from "./errors.js";
import { createNodeExecutor, compositeScopeStorage, type WorkflowNode } from "./node-contract.js";
import type { WorkflowCapabilityRegistry } from "./capabilities.js";
import type { AgentSessionRunner, AgentRunOptions } from "../agent/session-runner.js";
import type { AgentRecord, AgentUsage, CommandResult, CommandSpec, JournalEntry, WorkflowMeta, WorkflowRunResult } from "./types.js";
import { buildOutputPreview, truncatePromptForJournal } from "./agent-result.js";
import { createEventEmitter, type EventEmitter } from "../events/emitter.js";
import type { WorkflowEventSink } from "../events/types.js";
import { createHash } from "node:crypto";

/** 运行时最大并发 */
export const MAX_CONCURRENCY = 16;
/** 单次 run 的 agent 总数上限（可被 options.maxAgents 覆盖） */
export const MAX_AGENTS_PER_RUN = 1000;
/** 可恢复失败的最大自动重试次数 */
export const MAX_AGENT_RETRIES = 3;
/** 子 workflow 嵌套深度上限 */
export const MAX_WORKFLOW_DEPTH = 3;
// command 语义常量已移至 command-executor.ts（v3 9.1）；此处 re-export 保持既有导出面不变
export {
  DEFAULT_COMMAND_TIMEOUT_MS,
  DEFAULT_COMMAND_OUTPUT_BYTES,
  COMMAND_KILL_GRACE_MS,
} from "./command-executor.js";

/** 脚本内 agent() 的可选项 */
export interface ScriptAgentOptions {
  label?: string;
  phase?: string;
  /** JSON Schema（对象字面量），要求结构化输出 */
  schema?: Record<string, unknown>;
  /** agent 类型：缺省 explore（只读分析型），写类任务显式传 general */
  agentType?: string;
  /** "provider/modelId" 或裸 "modelId"；缺省用运行级默认模型 */
  model?: string;
  /** 本 agent 的超时毫秒数；null 表示不设硬超时 */
  timeoutMs?: number | null;
  /** 本 agent 的重试次数（可恢复失败后） */
  retries?: number;
}

/** workflow() 的 ref：字符串路径或对象形式（label 为实例显示名） */
export type WorkflowRef = string | { scriptPath: string; label?: string };

export interface WorkflowRunOptions {
  /** 暴露给脚本的 args 全局 */
  args?: unknown;
  /** 注入缝：真实实现为 PiAgentAdapter；测试注入 fake runner */
  agent: AgentSessionRunner;
  /** 注入缝（v3 9.1）：宿主命令执行器；core 不提供默认实现，脚本调 command() 时缺注入即抛 COMMAND_EXECUTOR_MISSING */
  commandExecutor?: CommandExecutor;
  concurrency?: number;
  maxAgents?: number;
  /** 整个 run 的外部中断信号（CLI SIGINT / 调用方） */
  signal?: AbortSignal;
  /** run 级默认超时；null 表示无硬超时 */
  agentTimeoutMs?: number | null;
  /** run 级默认重试次数 */
  agentRetries?: number;
  /** P5.3-C3 重试预算策略（跨 run 透传，缺省内置退避） */
  agentRetryPolicy?: { initialDelayMs?: number; maxDelayMs?: number; backoffMultiplier?: number; jitter?: boolean; retryableCodes?: string[] };
  /** P5.3-D3 跨重启重试预算：节点已消耗的 attempt（resume 从 events 统计），attempt 循环从此+1 开始 */
  resumeAttemptBase?: Map<string, number>;
  runId?: string;
  /** 项目基准目录（相对路径解析基准；缺省 process.cwd()） */
  cwd?: string;
  /** 阶段失败闸门逃生口：true 恢复旧行为——agent 重试耗尽返回 null 静默继续；缺省 false */
  continueOnAgentFailure?: boolean;
  /** 子 workflow 嵌套深度上限（缺省 MAX_WORKFLOW_DEPTH=3） */
  maxWorkflowDepth?: number;
  /** 根脚本路径（相对子脚本引用的解析基准之一 + 自环检测；缺省仅用 cwd） */
  scriptPath?: string;
  /** resume：上一轮的 journal（root key 为 runId:callIndex，child 为 runId:wfK:callIndex） */
  resumeJournal?: Map<string, JournalEntry>;
  /** 每个成功 live agent/checkpoint 完成后回调，调用方负责持久化 */
  onAgentJournal?: (entry: JournalEntry & { key: string }) => void | Promise<void>;
  /** checkpoint() 的人工确认通道（CLI 接 readline；缺省走等待态策略） */
  confirm?: (promptText: string) => Promise<unknown>;
  /** 事件消费方（CLI 展示 / JSONL 持久化 / V2 SSE 同源） */
  onEvent?: WorkflowEventSink;
  /** resume 续接序号（同 runId 的事件序列连续；缺省 0） */
  eventSequenceStart?: number;
  /** 领域能力注册表（v3 第十一章 Batch 1）：obsidian/vaultResolve 等原语由宿主注册，core 不内置任何领域能力 */
  capabilities?: WorkflowCapabilityRegistry;
  /** obsidian Reader 配置（P1a Phase R）：注入链 PI_VAULT_QUERY_PATH > dev 兜底，见 obsidian-reader.ts */
  obsidian?: { scriptPath?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number };
  /** P1a Phase W（方案 §3）：运行级授权信号（服务端传入，非 args）；true 才可能注入写能力门 */
  authorized?: boolean;
}

/** checkpoint() 的可选项（P2 实现运行时；类型先占位保持向前兼容） */
export interface CheckpointOptions {
  default?: unknown;
  headless?: "default" | "abort";
  /** 2026-11-15：随审批卡推送的图片路径（二维码远程扫码等）；进 hash（换图重问） */
  imagePath?: string;
}

/** 并发闸门封装：limiter 与 concurrency 两份状态不可能失同步；仅 agent dispatch 进入 */
export interface SharedScheduler {
  /** 唯一的并发入口：只包 agent() dispatch；编排原语永远不进入（死锁防线） */
  run<T>(task: () => Promise<T>): Promise<T>;
  getConcurrency(): number;
  setConcurrency(value: number): void;
}

function createSharedScheduler(initial: number, onChange: (from: number, to: number) => void): SharedScheduler {
  let concurrency = initial;
  const limiter = createLimiter(initial);
  return {
    run: (task) => limiter(task),
    getConcurrency: () => concurrency,
    setConcurrency(value) {
      const next = Math.min(MAX_CONCURRENCY, value);
      if (next !== concurrency) {
        const from = concurrency;
        concurrency = next;
        limiter.setLimit(next);
        onChange(from, next);
      }
    },
  };
}

/** 整棵 run（root + 全部 child scope）共享的资源层 */
interface SharedRunContext {
  runId: string;
  scheduler: SharedScheduler;
  maxAgents: number;
  agentCount: number;
  /** root 脚本异常即置位：与外部 signal 一起构成整 run 中止面 */
  aborted: boolean;
  signal?: AbortSignal;
  agentRunner: AgentSessionRunner;
  /** 宿主命令执行器（v3 9.1；缺注入时 command() 显式报错，不退回 spawn） */
  commandExecutor?: CommandExecutor;
  agents: AgentRecord[];
  logs: string[];
  phases: string[];
  agentTimeoutMs: number | null;
  agentRetries?: number;
  /** P5.3-C3 重试预算策略（缺省用内置退避常量） */
  agentRetryPolicy?: { initialDelayMs?: number; maxDelayMs?: number; backoffMultiplier?: number; jitter?: boolean; retryableCodes?: string[] };
  /** P5.3-D3 跨重启重试预算：节点已消耗的 attempt（resume 从 events 统计） */
  resumeAttemptBase?: Map<string, number>;
  cwd: string;
  phaseFailed: Array<{ label: string; phase?: string; error: string }>;
  continueOnAgentFailure: boolean;
  maxWorkflowDepth: number;
  /** command() 调用次数（独立于 agentCount：不占 LLM 配额/并发） */
  commandCount: number;
  resumeJournal?: Map<string, JournalEntry>;
  onAgentJournal?: (entry: JournalEntry & { key: string }) => void | Promise<void>;
  confirm?: (promptText: string) => Promise<unknown>;
  /** 领域能力注册表（透传 WorkflowRunOptions.capabilities） */
  capabilities?: WorkflowCapabilityRegistry;
  /** P1a Phase W（方案 §3）：运行级授权信号（审批链 authorized 启动才为 true；manifest 持久化供 resume） */
  authorized?: boolean;
  /** 事件发射器（per-run sequence 单调） */
  events: EventEmitter;
}

function createSharedRunContext(options: WorkflowRunOptions, runId: string): SharedRunContext {
  const shared: SharedRunContext = {
    runId,
    scheduler: undefined as never, // 下一行装配（闭包需要 shared.log）
    maxAgents: options.maxAgents ?? MAX_AGENTS_PER_RUN,
    agentCount: 0,
    aborted: false,
    signal: options.signal,
    agentRunner: options.agent,
    commandExecutor: options.commandExecutor,
    agents: [],
    logs: [],
    phases: [],
    agentTimeoutMs: options.agentTimeoutMs !== undefined ? options.agentTimeoutMs : null,
    agentRetries: options.agentRetries,
    agentRetryPolicy: options.agentRetryPolicy,
    resumeAttemptBase: options.resumeAttemptBase,
    cwd: options.cwd ?? process.cwd(),
    phaseFailed: [],
    continueOnAgentFailure: options.continueOnAgentFailure ?? false,
    maxWorkflowDepth: options.maxWorkflowDepth ?? MAX_WORKFLOW_DEPTH,
    commandCount: 0,
    resumeJournal: options.resumeJournal,
    onAgentJournal: options.onAgentJournal,
    confirm: options.confirm,
    capabilities: options.capabilities,
    authorized: options.authorized ?? false,
    events: createEventEmitter(runId, options.onEvent, options.eventSequenceStart ?? 0),
  };
  // 默认并发下限 2：parallel/race 的 DSL 契约是分支重叠（P0-03 测试断言）；
  // 3 核机器（如 CI macOS runner）的 cores-2=1 会把 parallel 串行化、race 挂死（首个分支慢时不排队不取消）。
  // 小机器上用 headroom 逻辑兑不现 DSL 语义，改为 max(2, cores-2)，大机器仍保留余量。
  const initial = normalizeConcurrency(
    options.concurrency ?? Math.max(2, (globalThis.navigator?.hardwareConcurrency ?? 8) - 2),
  );
  shared.scheduler = createSharedScheduler(initial, (from, to) => {
    shared.logs.push(`并发上限调整为 ${to}（原 ${from}）`);
  });
  return shared;
}

/** 单个 workflow invocation 的私有身份与游标 */
interface WorkflowScope {
  /** 定义身份：脚本 meta.name */
  name: string;
  /** 实例身份 / UI 名：调用方 label 或 meta.name */
  label: string;
  scriptPath?: string;
  /** 规范化绝对路径（自环检查用） */
  canonicalPath?: string;
  depth: number;
  /** phase 显示前缀：child 为 "▸ <label> / "，root 为空 */
  phasePrefix: string;
  currentPhase?: string;
  /** scope 私有调用序号 */
  callSeq: number;
  /** scope 私有 child 创建计数（与 callSeq 严格分离：journal 稳定性关键） */
  childSeq: number;
  /** scope 私有组合节点计数（展示寻址 cmpN） */
  compositeSeq: number;
  /** journal key 段：root 为 undefined，child 为 wfN */
  keySegment?: string;
  /** scope 私有回放边界：首个未命中 journal 的 callIndex（P2） */
  firstMiss: number;
  parent?: WorkflowScope;
  /** 展示身份链（label 数组） */
  pathLabels?: string[];
  /** 稳定身份链（keySegment 数组；root 为 ["root"]） */
  pathKeys?: string[];
}

/** journal key：root 为 runId:N；child 为全链段 runId:wfK:wfM:N（P2 journal 使用） */
function scopedKey(shared: SharedRunContext, scope: WorkflowScope, callIndex: number): string {
  return scope.keySegment
    ? `${shared.runId}:${scope.pathKeys!.slice(1).join(":")}:${callIndex}`
    : `${shared.runId}:${callIndex}`;
}

export async function runWorkflow<T = unknown>(
  script: string,
  options: WorkflowRunOptions,
): Promise<WorkflowRunResult<T>> {
  const started = Date.now();
  const runId = options.runId ?? `run-${started.toString(36)}`;
  const shared = createSharedRunContext(options, runId);
  const rootScope: WorkflowScope = {
    name: "root",
    label: "root",
    ...(options.scriptPath ? { scriptPath: options.scriptPath } : {}),
    ...(options.scriptPath ? { canonicalPath: path.resolve(options.scriptPath) } : {}),
    depth: 0,
    phasePrefix: "",
    callSeq: 0,
    childSeq: 0,
    compositeSeq: 0,
    firstMiss: Number.POSITIVE_INFINITY,
  };

  let meta: WorkflowMeta;
  let result: unknown;
  try {
    shared.events.emit("run.started", { payload: { name: "root" } });
    const outcome = await executeWorkflow(script, options.args, shared, rootScope);
    meta = outcome.meta;
    result = outcome.result;
    // 阶段失败闸门终检（在 run.completed 之前：闸门失败不得发 completed）
    if (shared.phaseFailed.length > 0) throw buildFailedGateError(shared.phaseFailed);
    if (shared.agentCount === 0 && shared.commandCount === 0) {
      throw new WorkflowError(
        "workflow 脚本必须至少调用一次 agent() 或 command()（或经 workflow() 子流程间接调用）；纯计算请直接完成，不要用 workflow",
        WorkflowErrorCode.SCRIPT_VALIDATION_ERROR,
        { recoverable: false },
      );
    }
    shared.events.emit("run.completed", { payload: { agentCount: shared.agentCount } });
    // v3 9.2 耐久点：终态事件落盘后才返回（engine 随后才写 manifest 终态）
    await shared.events.flush();
  } catch (error) {
    // 仅真取消（信号中止/WORKFLOW_ABORTED）发 run.cancelled；脚本异常（含人工拒绝 CHECKPOINT_REJECTED）发 run.failed。
    // 注意：shared.aborted 在任何根脚本异常都会置位（用于中止后续调度），不能作为「取消」证据——
    // 否则失败 run 会谎报 run.cancelled，与 manifest.failed 终态自相矛盾（V2-P2 浏览器门抓出）。
    const cancelled =
      Boolean(shared.signal?.aborted) ||
      (error instanceof WorkflowError && error.code === WorkflowErrorCode.WORKFLOW_ABORTED);
    shared.events.emit(cancelled ? "run.cancelled" : "run.failed", {
      payload: { error: error instanceof Error ? error.message : String(error) },
    });
    // 终态事件尽量落盘；flush 自身失败不得覆盖原始 error（原始 error 才是 run 失败的真因）
    try {
      await shared.events.flush();
    } catch {
      // 保留原始 error
    }
    throw error;
  }

  return {
    meta,
    result: result as T,
    logs: shared.logs,
    phases: shared.phases,
    agents: shared.agents,
    agentCount: shared.agentCount,
    durationMs: Date.now() - started,
    runId,
  };
}

/** 单个 workflow invocation 的执行体：独立 globals/args，共享资源层 */
async function executeWorkflow(
  script: string,
  args: unknown,
  shared: SharedRunContext,
  scope: WorkflowScope,
): Promise<{ meta: ReturnType<typeof parseWorkflowScript>["meta"]; result: unknown }> {
  const { meta, body } = parseWorkflowScript(script);

  // 路径身份链：root 补 [meta.name]/["root"]；child 在创建时已继承父链
  if (!scope.parent) {
    scope.pathLabels = [meta.name];
    scope.pathKeys = ["root"];
  }

  // 初始 phase（声明 meta.phases 时，首个 phase 之前的 agent 归入第一个声明的 phase）
  const initialPhase = meta.phases?.[0]?.title;
  if (initialPhase && !scope.parent) {
    shared.phases.push(initialPhase);
  }
  scope.currentPhase = initialPhase;

  const log = (message: string) => {
    shared.logs.push(String(message));
    shared.events.emit("log.appended", { payload: { message: String(message) } });
  };
  const isAborted = () =>
    shared.aborted || Boolean(shared.signal?.aborted) || Boolean(compositeScopeStorage.getStore()?.signal?.aborted);
  const throwIfAborted = () => {
    if (isAborted()) {
      throw new WorkflowError("workflow aborted", WorkflowErrorCode.WORKFLOW_ABORTED, { recoverable: true });
    }
  };

  const phase = (title: string) => {
    // 阶段失败闸门：上一阶段有 agent 重试耗尽 -> 此处即阶段边界，终止并报告
    if (shared.phaseFailed.length > 0) throw buildFailedGateError(shared.phaseFailed);
    scope.currentPhase = title;
    const display = scope.phasePrefix + title;
    if (!shared.phases.includes(display)) shared.phases.push(display);
    shared.events.emit("phase.started", {
      payload: { title: display, workflowScopePath: scope.pathKeys ?? ["root"] },
    });
  };

  const ensureAgentCapacity = () => {
    if (shared.agentCount >= shared.maxAgents) {
      throw new WorkflowError(
        `agent 数量超限 (${shared.agentCount}/${shared.maxAgents})；提高 maxAgents 或拆分任务`,
        WorkflowErrorCode.AGENT_LIMIT_EXCEEDED,
        { recoverable: false },
      );
    }
  };

  const defaultAgentLabel = (phaseTitle: string | undefined, index: number): string =>
    phaseTitle ? `${phaseTitle} agent ${index}` : `agent ${index}`;

  const agent = (prompt: string, agentOptions: ScriptAgentOptions = {}): Promise<unknown> => {
    let call: Promise<unknown>;
    if (typeof prompt !== "string" || !prompt.trim()) {
      call = Promise.reject(
        new WorkflowError("agent() 需要非空 prompt 字符串", WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, {
          recoverable: false,
        }),
      );
    } else {
      call = agentImpl(prompt, agentOptions);
    }
    // 防"脚本忘了 await"的拒绝演变为 unhandledRejection
    call.catch(() => {});
    return call;
  };

  const agentImpl = async (prompt: string, scriptOptions: ScriptAgentOptions): Promise<unknown> => {
    throwIfAborted();
    ensureAgentCapacity();

    // 显示 phase（child 内带 "▸ label / " 前缀）
    const assignedPhase = scriptOptions.phase ?? scope.currentPhase;
    const displayPhase = scope.phasePrefix ? scope.phasePrefix + (assignedPhase ?? "") : assignedPhase;
    const modelSpec = scriptOptions.model;
    const callIndex = scope.callSeq++;
    shared.agentCount++;
    const label = scriptOptions.label?.trim() || defaultAgentLabel(assignedPhase, shared.agentCount);

    // 组合链标记：在组合节点内执行时携带 cmpN 链（纯展示）
    const compositePath = compositeScopeStorage.getStore()?.compositePath;
    const record: AgentRecord = {
      id: scopedKey(shared, scope, callIndex),
      label,
      ...(displayPhase ? { phase: displayPhase } : {}),
      status: "running",
      ...(scope.parent ? { workflowPath: scope.pathLabels, workflowScopePath: scope.pathKeys } : {}),
      ...(compositePath?.length ? { compositePath: [...compositePath] } : {}),
    };
    shared.agents.push(record);

    // ---- journal / resume（P2）：确定性哈希 + 最长未变前缀回放 ----
    // 哈希身份：prompt/model/phase/agentType/schema；key 为 scope 稳定身份（并行乱序完成不影响 key）
    const deltaKey = record.id;
    const callHash = hashAgentCall(prompt, scriptOptions, displayPhase);
    const cached = shared.resumeJournal?.get(deltaKey);
    const hashMatches = cached != null && cached.hash === callHash;
    // 空文本结果不回放：历史 journal 里的空串一律重跑
    const cachedEmpty = hashMatches && isEmptyTextResult(cached.result, scriptOptions.schema);
    if (hashMatches && !cachedEmpty && callIndex < scope.firstMiss) {
      record.status = "ok";
      record.replayed = true;
      record.model = cached.model;
      record.executionId = cached.executionId;
      record.attempt = cached.attempt;
      if (cached.outputType === "text" || cached.outputType === "structured") {
        record.outputType = cached.outputType;
      }
      shared.events.emit("node.replayed", { nodeId: record.id, payload: { label } });
      return cached.result;
    }
    if (!hashMatches || cachedEmpty) {
      scope.firstMiss = Math.min(scope.firstMiss, callIndex);
    }

    return shared.scheduler.run(async () => {
      // 时间戳在拿到并发槽位后才打——排队等待期不计时、不计入 durationMs
      record.startedAt = Date.now();
      shared.events.emit("node.started", {
        nodeId: record.id,
        payload: {
          label,
          phase: displayPhase,
          workflowScopePath: scope.pathKeys ?? ["root"],
          ...(compositePath?.length ? { compositePath } : {}),
        },
      });
      const agentStarted = record.startedAt;
      const timeout = scriptOptions.timeoutMs !== undefined ? scriptOptions.timeoutMs : shared.agentTimeoutMs;
      record.timeoutMs = timeout;
      const retries = normalizeAgentRetries(scriptOptions.retries ?? shared.agentRetries ?? 1);
      const maxAttempts = retries + 1;
      // P5.3-D3 跨重启重试预算：attempt 从已消耗数+1 开始（events 恢复），不重置预算
      const consumedAttempts = shared.resumeAttemptBase?.get(record.id) ?? 0;
      // P5.3-C3 重试退避策略（SharedRunContext 透传；缺省内置常量）
      const retryPolicy = shared.agentRetryPolicy;

      try {
        for (let attempt = consumedAttempts + 1; attempt <= maxAttempts; attempt++) {
          record.attempt = attempt;
          record.maxAttempts = maxAttempts;
          record.attemptStartedAt = Date.now();
          throwIfAborted();
          // 每次 attempt 一个独立 controller：超时只取消本次，run 级 abort 取消所有
          const attemptController = new AbortController();
          const onRunAbort = () => attemptController.abort();
          shared.signal?.addEventListener("abort", onRunAbort);
          // Composite 局部中止面：race 胜出后 abort 只取消兄弟候选
          compositeScopeStorage.getStore()?.signal?.addEventListener("abort", onRunAbort);
          const attemptStarted = Date.now();
          const executionId = `${record.id}:${attempt}`;
          try {
            const runOptions: AgentRunOptions = {
              label,
              phase: displayPhase,
              // P5.2.3-B：身份链路——invocationId 为本 run 内稳定身份（含 runId），崩溃恢复复用；attempt 仅显式重试时递增
              invocationId: record.id,
              attempt,
              agentType: scriptOptions.agentType,
              model: modelSpec,
              schema: scriptOptions.schema,
              signal: attemptController.signal,
              onUsage: (usage: AgentUsage) => {
                record.tokens = (record.tokens ?? 0) + (usage.total ?? 0);
                record.cost = (record.cost ?? 0) + (usage.cost ?? 0);
                record.inputTokens = (record.inputTokens ?? 0) + (usage.input ?? 0);
                record.outputTokens = (record.outputTokens ?? 0) + (usage.output ?? 0);
              },
              onSessionCreated: (sessionId) => {
                record.sessionId = sessionId;
                shared.events.emit("agent.session.created", { nodeId: record.id, payload: { sessionId } });
              },
            };
            // P5.3-D1 Attempt 安全换手：持有底层 runner promise——超时后先等 Adapter 实际终止旧 Attempt
            // （Adapter 收到 abort 后停止任务并确认，waitForTaskOrCancel 有 15s 上限），确认后才抛超时错误重试；
            // 宽限（20s）内未确认终止则转为不可重试错误（未确认停止的任务保留待协调，禁止自动重试）
            const runnerPromise = shared.agentRunner.run(prompt, runOptions);
            const execution = await withTimeout(runnerPromise, timeout, label, () =>
              attemptController.abort(),
            ).catch(async (error) => {
              if (error instanceof WorkflowError && error.code === WorkflowErrorCode.AGENT_TIMEOUT) {
                const grace = 20000;
                const outcome = await Promise.race([
                  // P5.4-A StopOutcome：仅接受明确停止确认；未标记的普通拒绝视为未确认禁止重试——
                  // 例外：AbortError（signal 中断的标准错误）为旧版/测试 fake 语义，保持 "stopped" 兼容
                  runnerPromise.then(
                    () => "stopped",
                    (error) => {
                      if (error?.cancelled === true && error?.stopConfirmed === true) return "stopped";
                      if (error?.cancelled === true && error?.notDispatched === true) return "not_dispatched";
                      if (error instanceof Error && (error.name === "AbortError" || /\babort(?:ed)?\b/i.test(error.message))) return "stopped";
                      return "unconfirmed";
                    },
                  ),
                  new Promise<string>((resolve) => setTimeout(() => resolve("unconfirmed"), grace)),
                ]);
                if (outcome === "unconfirmed") {
                  throw new WorkflowError(
                    `agent "${label}" 超时后旧 Attempt 停止确认失败（${grace}ms），禁止自动重试（待协调）`,
                    WorkflowErrorCode.AGENT_TIMEOUT,
                    { recoverable: false, category: "timeout" },
                  );
                }
                // "stopped"/"not_dispatched"：旧 Attempt 已确认终止/无副作用，允许进入下一次 Attempt
              }
              throw error;
            });
            const value = execution.value;
            record.status = "ok";
            record.durationMs = Date.now() - agentStarted;
            record.model = modelSpec;
            record.executionId = executionId;
            record.sessionId = execution.sessionId;
            record.outputType = execution.type;
            record.outputPreview = buildOutputPreview(execution.value);
            shared.events.emit("node.completed", { nodeId: record.id, attempt, payload: { label } });
            // 成功且非空结果写入 journal 回放缓存；失败/null/空文本不进
            if (!isEmptyTextResult(value, scriptOptions.schema)) {
              // v3 9.2 异步化纪律：await 落盘确认后才返回——否则 resume 语义被破坏
              await shared.onAgentJournal?.({
                key: deltaKey,
                hash: callHash,
                result: value,
                model: modelSpec,
                label,
                workflowLabel: scope.parent ? scope.label : undefined,
                phase: displayPhase,
                agentType: scriptOptions.agentType,
                sessionId: execution.sessionId,
                prompt: truncatePromptForJournal(prompt),
                outputType: execution.type,
                executionId,
                attempt,
                startedAt: attemptStarted,
                durationMs: Date.now() - attemptStarted,
              });
            }
            // 耐久点：节点已成功的全部事件（node.started/completed/session.created）落盘后才继续
            await shared.events.flush();
            return value;
          } catch (error) {
            if (isAborted()) {
              record.status = "aborted";
              record.durationMs = Date.now() - agentStarted;
              shared.events.emit("node.failed", { nodeId: record.id, attempt, payload: { label, error: "aborted" } });
              throw wrapError(error);
            }
            const workflowError = wrapError(error);
            if (!workflowError.recoverable) {
              record.status = "failed";
              record.error = workflowError.message;
              record.durationMs = Date.now() - agentStarted;
              shared.events.emit("node.failed", {
                nodeId: record.id,
                attempt,
                payload: { label, error: workflowError.message },
              });
              throw workflowError;
            }
            if (attempt >= maxAttempts) {
              record.status = "failed";
              record.error = workflowError.message;
              record.durationMs = Date.now() - agentStarted;
              shared.events.emit("node.failed", {
                nodeId: record.id,
                attempt,
                payload: { label, error: workflowError.message },
              });
              log(`agent "${label}" ${maxAttempts} 次尝试后失败: ${workflowError.code} ${workflowError.message}`);
              // 阶段失败闸门：登记待裁决——下一 phase() 边界或 run 终检触发终止报告；
              // fallback/race 成功吸收时清除
              if (!shared.continueOnAgentFailure) {
                shared.phaseFailed.push({ label, phase: displayPhase, error: workflowError.message });
              }
              return null;
            }
            log(`agent "${label}" 第 ${attempt} 次尝试失败，重试: ${workflowError.message}`);
            // P5.3-C3 重试退避：指数退避 + jitter，等待期间响应 run 级取消信号（取消传播进退避等待）；
            // P5.3-C2：retryableCodes 配置时，仅允许列表内的错误码自动重试
            const retryable = retryPolicy?.retryableCodes !== undefined
              ? retryPolicy.retryableCodes.includes(workflowError.code)
              : workflowError.recoverable;
            if (retryable) {
              const initialMs = retryPolicy?.initialDelayMs ?? 1000;
              const maxMs = retryPolicy?.maxDelayMs ?? 8000;
              const multiplier = retryPolicy?.backoffMultiplier ?? 2;
              let backoff = Math.min(initialMs * multiplier ** Math.max(0, attempt - 1), maxMs);
              if (retryPolicy?.jitter !== false) backoff = Math.floor(backoff * (0.5 + Math.random() / 2));
              await new Promise<void>((resolve, rejectSignal) => {
                const done = () => { shared.signal?.removeEventListener("abort", onAbortSignal); resolve(); };
                const onAbortSignal = () => { clearTimeout(timer); rejectSignal(shared.signal?.reason ?? new Error("aborted during backoff")); };
                const timer = setTimeout(done, backoff);
                shared.signal?.addEventListener("abort", onAbortSignal, { once: true });
              });
            } else {
              // P5.3-C2 决策表：不可重试错误直接失败（permission/configuration/未确认停止等）
              record.status = "failed";
              record.error = `不可重试错误（category=${workflowError.category ?? "unknown"}）：${workflowError.message}`;
              shared.events.emit("node.failed", {
                nodeId: record.id,
                attempt,
                payload: { label, error: record.error },
              });
              throw workflowError;
            }
          } finally {
            shared.signal?.removeEventListener("abort", onRunAbort);
            compositeScopeStorage.getStore()?.signal?.removeEventListener("abort", onRunAbort);
          }
        }
        return null;
      } finally {
        // 资源释放由 adapter 的 dispose 保证；P1 无 worktree
      }
    });
  };

  // ── workflow() 原语：子流程（P1） ──

  /** 规范化 workflow 脚本路径：父脚本目录优先，其次 shared.cwd；realpath + Windows 大小写归一（自环检查用） */
  const canonicalWorkflowPath = (p: string): string => {
    const candidates: string[] = [];
    // 父脚本目录优先。基准取 scope.canonicalPath（绝对规范路径）——子 workflow 的 scriptPath
    // 可能是相对路径，path.resolve 以进程 cwd 为基准会错位（P0 2026-12-08 包化前置修复）
    const parentDir = scope.canonicalPath
      ? path.dirname(scope.canonicalPath)
      : scope.scriptPath
        ? path.dirname(path.resolve(scope.scriptPath))
        : undefined;
    if (parentDir) {
      candidates.push(path.resolve(parentDir, p));
    }
    candidates.push(path.resolve(shared.cwd, p));
    // 取第一个真实存在的候选；都不存在则用最后一个（后续读盘报精确错误）
    let resolved = candidates[candidates.length - 1] as string;
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) {
          resolved = candidate;
          break;
        }
      } catch {
        // 检查失败试下一个候选
      }
    }
    try {
      resolved = fs.realpathSync.native(resolved);
    } catch {
      // realpath 失败（文件不存在等）保留 resolve 结果
    }
    if (process.platform === "win32") resolved = resolved.toLowerCase();
    return resolved;
  };

  const workflow = async (ref: WorkflowRef, childArgs?: unknown): Promise<unknown> => {
    throwIfAborted();
    // [关键] 同步阶段首行领号：childSeq++ 必须发生在任何 await 之前——
    // parallel 下 resolve/parse 异步化会让 wfN 按完成顺序分配，身份不稳定
    const childIndex = scope.childSeq++;
    const keySegment = `wf${childIndex}`;

    let scriptPath: string;
    let label: string | undefined;
    if (typeof ref === "string") {
      scriptPath = ref;
    } else if (ref && typeof ref === "object" && typeof ref.scriptPath === "string") {
      scriptPath = ref.scriptPath;
      label = ref.label;
    } else {
      throw new WorkflowError(
        "workflow() 需要 scriptPath 字符串或 { scriptPath, label? } 对象",
        WorkflowErrorCode.SCRIPT_VALIDATION_ERROR,
        { recoverable: false },
      );
    }

    const canonical = canonicalWorkflowPath(scriptPath);
    // 自环检查（先于深度检查："child 调祖先"报更具体的自环错）
    for (let s: WorkflowScope | undefined = scope; s; s = s.parent) {
      if (s.canonicalPath && s.canonicalPath === canonical) {
        throw new WorkflowError(
          `workflow 不能调用自身或祖先：${canonical}`,
          WorkflowErrorCode.SCRIPT_VALIDATION_ERROR,
          { recoverable: false },
        );
      }
    }

    // 深度限制
    if (scope.depth >= shared.maxWorkflowDepth) {
      throw new WorkflowError(
        `workflow() 嵌套深度超限（当前最多 ${shared.maxWorkflowDepth} 层子 workflow；可用 maxWorkflowDepth 参数调整）`,
        WorkflowErrorCode.SCRIPT_VALIDATION_ERROR,
        { recoverable: false },
      );
    }

    let childScript: string;
    try {
      childScript = fs.readFileSync(canonical, "utf-8");
    } catch {
      throw new WorkflowError(
        `workflow() 子脚本不存在或不可读：${scriptPath}（解析为 ${canonical}）`,
        WorkflowErrorCode.SCRIPT_VALIDATION_ERROR,
        { recoverable: false },
      );
    }

    // structuredClone 调用边界：child args 与 parent 传入对象无引用共享
    let clonedArgs: unknown;
    try {
      clonedArgs = structuredClone(childArgs ?? {});
    } catch {
      throw new WorkflowError(
        "workflow() 的 args 必须是 structured-clone-compatible 数据（object/array/string/number/boolean/null）",
        WorkflowErrorCode.SCRIPT_VALIDATION_ERROR,
        { recoverable: false },
      );
    }

    const childMeta = parseWorkflowScript(childScript).meta;
    const childLabel = label?.trim() || childMeta.name;
    const childScope: WorkflowScope = {
      name: childMeta.name,
      label: childLabel,
      scriptPath,
      canonicalPath: canonical,
      depth: scope.depth + 1,
      phasePrefix: `▸ ${childLabel} / `,
      callSeq: 0,
      childSeq: 0,
      compositeSeq: 0,
      keySegment,
      parent: scope,
      firstMiss: Number.POSITIVE_INFINITY,
      pathLabels: [...(scope.pathLabels ?? []), childLabel],
      pathKeys: [...(scope.pathKeys ?? []), keySegment],
    };
    log(`workflow("${childLabel}") 启动（key=${keySegment}，script=${canonical}）`);
    try {
      const child = await executeWorkflow(childScript, clonedArgs, shared, childScope);
      log(`workflow("${childLabel}") 完成`);
      // 返回值同样克隆：child 结果不与 VM 内引用共享
      return structuredClone(child.result);
    } catch (error) {
      log(`workflow("${childLabel}") 失败：${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  };

  const parallel = async (thunks: Array<() => Promise<unknown>>) => {
    throwIfAborted();
    if (!Array.isArray(thunks)) throw new TypeError("parallel() 期望函数数组");
    if (thunks.some((thunk) => typeof thunk !== "function")) {
      throw new TypeError("parallel() 期望函数数组而非 Promise 数组，请用 () => agent(...) 包裹");
    }
    return Promise.all(
      thunks.map(async (thunk, index) => {
        try {
          return await thunk();
        } catch (error) {
          if (isAborted()) throw error;
          const workflowError = wrapError(error);
          // 不可恢复失败（脚本校验错/agent 超限）终止整个 run，不塌缩为 null
          if (!workflowError.recoverable) throw workflowError;
          log(`parallel[${index}] 失败: ${workflowError.message}`);
          return null;
        }
      }),
    );
  };

  const consoleShim = {
    log,
    info: log,
    warn: (m: unknown) => log(`[warn] ${String(m)}`),
    error: (m: unknown) => log(`[error] ${String(m)}`),
  };

  // ── Composite 组合节点（sequence/fallback/race） ──

  const assertCompositeNodes = (nodes: unknown, api: string): Array<WorkflowNode> => {
    if (!Array.isArray(nodes) || nodes.length === 0 || nodes.some((n) => typeof n !== "function")) {
      throw new TypeError(`${api}(nodes) 期望非空函数数组，请用 () => agent(...) 或 prev => workflow(...) 包裹`);
    }
    return nodes as Array<WorkflowNode>;
  };

  const executeNode = createNodeExecutor(isAborted);

  const throwCancelled = (): never => {
    throw new WorkflowError("workflow aborted", WorkflowErrorCode.WORKFLOW_ABORTED, { recoverable: true });
  };

  /** 组合节点公共骨架：同步领号 cmpN、ALS 注入组合链与（race 的）局部 signal */
  const runComposite = async (
    kind: "sequence" | "fallback" | "race",
    nodes: Array<WorkflowNode>,
    exec: (list: Array<WorkflowNode>) => Promise<{ value: unknown; failed: boolean }>,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    throwIfAborted();
    const list = assertCompositeNodes(nodes, kind);
    const id = `cmp${scope.compositeSeq++}`;
    const parentPath = compositeScopeStorage.getStore()?.compositePath;
    const compositePath = [...(parentPath ?? []), id];
    try {
      const outcome = await compositeScopeStorage.run({ signal, compositePath }, () => exec(list));
      return outcome.value;
    } catch (error) {
      throw error;
    }
  };

  /** sequence：串行传递执行，前一个节点的返回值作为下一个节点的入参 */
  const sequence = (nodes: Array<WorkflowNode>): Promise<unknown> =>
    runComposite("sequence", nodes, async (list) => {
      let value: unknown;
      for (const [index, node] of list.entries()) {
        const r = await executeNode(node, value);
        if (r.status === "success") {
          value = r.value;
          continue;
        }
        if (r.status === "cancelled") throwCancelled();
        // 可恢复失败：序列立即停止，返回 null（脚本可 if (!r) 判断）
        const message = r.error instanceof Error ? r.error.message : String(r.error);
        log(`sequence[${index}] 失败，序列停止: ${message}`);
        return { value: null, failed: true };
      }
      return { value, failed: false };
    });

  /** fallback：串行竞争，首个 success 结果返回；「null + 候选窗口内新增耗尽登记」视为候选失败 */
  const fallback = (nodes: Array<WorkflowNode>): Promise<unknown> =>
    runComposite("fallback", nodes, async (list) => {
      for (const [index, node] of list.entries()) {
        const before = shared.phaseFailed.length;
        const r = await executeNode(node, undefined);
        if (r.status === "success") {
          // 闸门归因：agent 耗尽失败以 null 值形态返回——「null + 候选窗口内新增登记」
          // 判定为本候选失败：回滚这批登记（已被换候选显式吸收），继续尝试下一候选
          const added = shared.phaseFailed.slice(before);
          if (r.value === null && added.length > 0) {
            shared.phaseFailed.length = before;
            log(`fallback[${index}] 候选返回 null 且有耗尽失败登记，视为候选失败换下一个`);
            continue;
          }
          // 阶段失败闸门：降级成功 = 失败已被显式吸收，清除登记
          if (shared.phaseFailed.length > 0) shared.phaseFailed = [];
          return { value: r.value, failed: false };
        }
        if (r.status === "cancelled") throwCancelled();
        // 可恢复失败：尝试下一候选；结构性错误已由 executeNode 上抛
        const message = r.error instanceof Error ? r.error.message : String(r.error);
        log(`fallback[${index}] 失败，尝试下一候选: ${message}`);
      }
      log("fallback 全部候选失败，返回 null");
      return { value: null, failed: true };
    });

  /** race：并行竞争，首个 success 胜出并取消其余候选 */
  const race = (nodes: Array<WorkflowNode>): Promise<unknown> => {
    const controller = new AbortController();
    return runComposite(
      "race",
      nodes,
      (list) =>
        new Promise<{ value: unknown; failed: boolean }>((resolve, reject) => {
          let settled = false;
          let failureCount = 0;
          /** 首个结论生效：后续到达（含被取消兄弟的迟到失败/取消）全部忽略 */
          const settle = (finish: () => void) => {
            if (settled) return;
            settled = true;
            finish();
          };
          list.forEach((node, index) => {
            const startLen = shared.phaseFailed.length;
            executeNode(node, undefined).then((result) => {
              // 闸门归因：「null + 本候选产生耗尽登记」不是真成功，
              // 回滚这批登记（被竞争吸收）并按可恢复失败参与竞争统计
              if (result.status === "success" && result.value === null && shared.phaseFailed.length > startLen) {
                shared.phaseFailed.length = startLen;
                return { status: "failure" as const, error: new Error("候选返回 null 且有耗尽失败登记") };
              }
              return result;
            }).then(
              (r) => {
                if (r.status === "success") {
                  settle(() => {
                    controller.abort();
                    log(`race[${index}] 胜出，取消其余 ${list.length - 1} 个候选`);
                    // 阶段失败闸门：败者的耗尽失败已被胜者吸收，清除登记
                    if (shared.phaseFailed.length > 0) shared.phaseFailed = [];
                    resolve({ value: r.value, failed: false });
                  });
                } else if (r.status === "cancelled") {
                  settle(() =>
                    reject(
                      new WorkflowError("workflow aborted", WorkflowErrorCode.WORKFLOW_ABORTED, {
                        recoverable: true,
                      }),
                    ),
                  );
                } else {
                  failureCount++;
                  log(`race[${index}] 可恢复失败（${failureCount}/${list.length}）`);
                  if (failureCount === list.length) {
                    settle(() => {
                      log("race 全部候选失败，返回 null");
                      resolve({ value: null, failed: true });
                    });
                  }
                }
              },
              (structural) =>
                settle(() => {
                  controller.abort();
                  reject(structural);
                }),
            );
          });
        }),
      controller.signal,
    );
  };

  // ── check / 确定性 helpers（P1） ──

  /** check：确定性事实验证。true=SUCCESS；false=FAILURE（可恢复失败，与其他节点同构）；
   *  condition 自身 throw=结构性错误（检查代码的 bug 不许伪装成「验证未通过」）。
   *  职责分离：check 客观事实 / verify AI 质量判断 / checkpoint（P2）人工决定 */
  const check = async (
    condition: () => boolean | Promise<boolean>,
    message?: string,
  ): Promise<boolean> => {
    if (typeof condition !== "function") {
      throw new WorkflowError("check(condition, message?) 需要函数条件", WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, {
        recoverable: false,
      });
    }
    let passed: boolean;
    try {
      passed = await condition();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new WorkflowError(
        `check 条件执行出错（不是验证未通过，是检查代码出错）：${reason}`,
        WorkflowErrorCode.SCRIPT_VALIDATION_ERROR,
        { recoverable: false },
      );
    }
    if (passed === true) return true;
    throw new WorkflowError(message ?? "check 验证未通过", WorkflowErrorCode.CHECK_FAILED, { recoverable: true });
  };

  /** 文件/目录存在性（相对 shared.cwd） */
  const fileExists = (target: string): boolean => {
    if (typeof target !== "string" || !target.trim()) return false;
    return fs.existsSync(path.resolve(shared.cwd, target));
  };

  /** 命令退出码为 0（超时视为失败） */
  const commandSuccess = (command: string, timeoutMs = 30_000): Promise<boolean> => {
    return new Promise((resolve) => {
      if (typeof command !== "string" || !command.trim()) {
        resolve(false);
        return;
      }
      exec(command, { cwd: shared.cwd, timeout: timeoutMs, windowsHide: true }, (error) => resolve(!error));
    });
  };

  // ── 领域能力注入（v3 第十一章 Batch 1）──
  // obsidian 三原语（vaultResolve / obsidian / obsidianWrite）已移出 core：宿主经
  // WorkflowCapabilityRegistry 注册（含 cwd 绑定），runtime 按 meta.capabilities 声明 +
  // write/always 描述符解析注入。core 不内置任何领域能力——未注册时脚本引用即 ReferenceError。
  // ── command（T1.0）：确定性子进程节点 ──
  // args 数组直传（spawn shell:false，无 shell 注入面）；stdout/stderr 捕获回传；
  // 与 agent() 共享 scope.callSeq（同一脚本调用序不变 → journal key 稳定）；
  // 仅 exitCode===0 的结果写 journal（失败重跑符合重试语义）；不占 agent 并发与配额。
  const validateCommandSpec = (spec: unknown): WorkflowError | undefined => {
    if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
      return new WorkflowError("command() 需要 { executable, args } 对象", WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, {
        recoverable: false,
      });
    }
    const s = spec as Partial<CommandSpec>;
    if (typeof s.executable !== "string" || !s.executable.trim()) {
      return new WorkflowError("command() executable 必须是非空字符串", WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, {
        recoverable: false,
      });
    }
    if (s.args !== undefined && (!Array.isArray(s.args) || s.args.some((a) => typeof a !== "string"))) {
      return new WorkflowError("command() args 必须是字符串数组（逐项直传，无 shell 解析）", WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, {
        recoverable: false,
      });
    }
    if (
      s.timeoutMs !== undefined &&
      (typeof s.timeoutMs !== "number" || !Number.isFinite(s.timeoutMs) || s.timeoutMs <= 0)
    ) {
      return new WorkflowError("command() timeoutMs 必须是正数（毫秒）", WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, {
        recoverable: false,
      });
    }
    if (
      s.env !== undefined &&
      (typeof s.env !== "object" || s.env === null || Array.isArray(s.env) || Object.values(s.env).some((v) => typeof v !== "string"))
    ) {
      return new WorkflowError("command() env 必须是 string→string 的对象", WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, {
        recoverable: false,
      });
    }
    if (s.label !== undefined && typeof s.label !== "string") {
      return new WorkflowError("command() label 必须是字符串", WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, {
        recoverable: false,
      });
    }
    if (s.cwd !== undefined && (typeof s.cwd !== "string" || !s.cwd.trim())) {
      return new WorkflowError("command() cwd 必须是非空字符串（相对 shared.cwd 解析）", WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, {
        recoverable: false,
      });
    }
    if (
      s.maxOutputBytes !== undefined &&
      (typeof s.maxOutputBytes !== "number" || !Number.isFinite(s.maxOutputBytes) || s.maxOutputBytes <= 0)
    ) {
      return new WorkflowError("command() maxOutputBytes 必须是正数（字节）", WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, {
        recoverable: false,
      });
    }
    return undefined;
  };

  const command = (spec: CommandSpec): Promise<CommandResult> => {
    let call: Promise<CommandResult>;
    const invalid = validateCommandSpec(spec);
    if (invalid) call = Promise.reject(invalid);
    else call = commandImpl(spec);
    // 防“脚本忘了 await”的拒绝演变为 unhandledRejection
    call.catch(() => {});
    return call;
  };

  const commandImpl = async (spec: CommandSpec): Promise<CommandResult> => {
    throwIfAborted();
    // v3 9.1：core 不提供命令执行默认值——缺注入即结构性报错，绝不退回宿主 spawn
    if (!shared.commandExecutor) {
      throw new WorkflowError(
        "command() 需要 CommandExecutor（core 不提供默认实现，宿主必须注入；pi-agentic-workflow 根层自动注入）",
        WorkflowErrorCode.COMMAND_EXECUTOR_MISSING,
        { recoverable: false },
      );
    }
    const assignedPhase = scope.currentPhase;
    const displayPhase = scope.phasePrefix ? scope.phasePrefix + (assignedPhase ?? "") : assignedPhase;
    const label = spec.label?.trim() || `${spec.executable} ${(spec.args ?? []).join(" ")}`.trim().slice(0, 60);
    const timeoutMs = spec.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;

    const callIndex = scope.callSeq++;
    shared.commandCount++;
    const compositePath = compositeScopeStorage.getStore()?.compositePath;
    const record: AgentRecord = {
      id: scopedKey(shared, scope, callIndex),
      label,
      kind: "command",
      ...(displayPhase ? { phase: displayPhase } : {}),
      status: "running",
      ...(scope.parent ? { workflowPath: scope.pathLabels, workflowScopePath: scope.pathKeys } : {}),
      ...(compositePath?.length ? { compositePath: [...compositePath] } : {}),
    };
    shared.agents.push(record);

    // ---- journal / resume：与 agent 同机制（确定性哈希 + 最长未变前缀回放）----
    // 哈希身份：kind 命名空间 + executable/args/timeoutMs/cwd/env/maxOutputBytes/phase
    const deltaKey = record.id;
    const callHash = hashCommandCall(spec, timeoutMs, displayPhase);
    const cached = shared.resumeJournal?.get(deltaKey);
    if (cached && cached.hash === callHash && callIndex < scope.firstMiss) {
      record.status = "ok";
      record.replayed = true;
      shared.events.emit("node.replayed", { nodeId: record.id, payload: { label } });
      return cached.result as CommandResult;
    }
    if (!cached || cached.hash !== callHash) {
      scope.firstMiss = Math.min(scope.firstMiss, callIndex);
    }

    record.startedAt = Date.now();
    record.timeoutMs = timeoutMs;
    shared.events.emit("node.started", {
      nodeId: record.id,
      payload: {
        label,
        phase: displayPhase,
        workflowScopePath: scope.pathKeys ?? ["root"],
        ...(compositePath?.length ? { compositePath } : {}),
      },
    });

    let result: CommandResult;
    try {
      result = await executeCommandViaExecutor(spec, timeoutMs, label);
      // 等价迁移：原实现在子进程 close 时检查 isAborted，abort 后不 resolve 而是拒绝
      throwIfAborted();
    } catch (error) {
      // 与原 runCommandProcess 行为一致：abort→aborted；超时/spawn 失败→failed（durationMs/error 同旧实现不落）
      record.status =
        error instanceof WorkflowError && error.code === WorkflowErrorCode.WORKFLOW_ABORTED ? "aborted" : "failed";
      throw error;
    }
    record.durationMs = Date.now() - (record.startedAt ?? Date.now());
    if (result.exitCode === 0) {
      record.status = "ok";
      shared.events.emit("node.completed", { nodeId: record.id, payload: { label, exitCode: result.exitCode } });
      // 成功结果写 journal（resume 免重执行副作用）；失败不写 → 重跑符合重试语义
      // v3 9.2 异步化纪律：await 落盘确认后才返回
      await shared.onAgentJournal?.({
        key: deltaKey,
        hash: callHash,
        result,
        label,
        workflowLabel: scope.parent ? scope.label : undefined,
        phase: displayPhase,
        outputType: "unknown",
        startedAt: record.startedAt,
        durationMs: record.durationMs,
      });
    } else {
      // exit≠0 正常 resolve（脚本自行 check；不进阶段失败闸门，不是 LLM 失败）
      record.status = "failed";
      record.error = `exit ${result.exitCode}${result.signal ? ` (${result.signal})` : ""}`;
      shared.events.emit("node.completed", { nodeId: record.id, payload: { label, exitCode: result.exitCode } });
    }
    await shared.events.flush();
    return result;
  };

  /** 经注入的 CommandExecutor 执行（v3 9.1，Batch 0-A）：core 聚合 run 级与 composite 局部中止面后交给宿主实现；
   *  spawn 语义本身下沉到根聚合层 NodeSpawnCommandExecutor（adapters/node） */
  const executeCommandViaExecutor = (spec: CommandSpec, timeoutMs: number, label: string): Promise<CommandResult> => {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    shared.signal?.addEventListener("abort", onAbort);
    const compositeSignal = compositeScopeStorage.getStore()?.signal;
    compositeSignal?.addEventListener("abort", onAbort);
    const executorSpec: CommandSpec = { ...spec, timeoutMs, label };
    return shared.commandExecutor!
      .execute(executorSpec, { signal: controller.signal, baseCwd: shared.cwd })
      .finally(() => {
        shared.signal?.removeEventListener("abort", onAbort);
        compositeSignal?.removeEventListener("abort", onAbort);
      });
  };

  // ── verify / retry（P1） ──

  const VERIFY_SCHEMA: Record<string, unknown> = {
    type: "object",
    properties: { real: { type: "boolean" }, reason: { type: "string" } },
    required: ["real"],
  };

  /** 对抗式评审：多个 reviewer 尝试反驳 item，投票达阈值判真 */
  const verify = async (
    item: unknown,
    opts: { reviewers?: number; threshold?: number; lens?: string | string[] } = {},
  ): Promise<unknown> => {
    throwIfAborted();
    const reviewerSlots = normalizeQualityFanout(opts.reviewers, 2, "verify() reviewers");
    const threshold = opts.threshold ?? 0.5;
    const lenses = opts.lens ? (Array.isArray(opts.lens) ? opts.lens : [opts.lens]) : [];
    const claim = typeof item === "string" ? item : JSON.stringify(item);
    const votes = (
      await parallel(
        Array.from({ length: reviewerSlots }, (_v, i) => () =>
          agent(
            `Adversarially review whether the following is REAL/correct. Try to refute it; default to real=false if unsure.${lenses.length ? ` Focus lens: ${lenses[i % lenses.length]}.` : ""}\n\n${claim}`,
            { label: `verify ${i + 1}`, schema: VERIFY_SCHEMA },
          )),
      )
    ).filter(Boolean) as Array<{ real?: boolean; reason?: string }>;
    const realCount = votes.filter((v) => v?.real).length;
    return {
      real: votes.length > 0 && realCount / votes.length >= threshold,
      realCount,
      total: votes.length,
      votes,
    };
  };

  /** 有界重试糖：直到 until 通过或耗尽，返回最后一次结果（不抛错） */
  const retry = async (
    thunk: (attempt: number) => Promise<unknown> | unknown,
    opts: { attempts?: number; until?: (r: unknown) => boolean } = {},
  ): Promise<unknown> => {
    const attempts = Math.max(1, opts.attempts ?? 3);
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      last = await thunk(i);
      const accepted = !opts.until || opts.until(last);
      if (accepted) return last;
    }
    return last;
  };

  const normalizeQualityFanout = (value: unknown, fallback: number, optionName: string): number => {
    const count = value === undefined ? fallback : value;
    if (typeof count !== "number" || !Number.isFinite(count) || !Number.isInteger(count) || count < 1) {
      throw new TypeError(`${optionName} 必须是大于等于 1 的整数`);
    }
    return count;
  };

  // ── checkpoint()：人工审批（P2，确认型子集）──
  // 语义：等待态持久化；拒绝是硬停止（不可被 fallback/塔缩吞掉）；V1 无通道且无显式默认 → 等待态，绝不自动通过
  const checkpoint = async (promptText: string, checkpointOptions: CheckpointOptions = {}): Promise<unknown> => {
    throwIfAborted();
    if (typeof promptText !== "string") throw new TypeError("checkpoint(promptText, options?) 需要 prompt 字符串");
    const callIndex = scope.callSeq++;
    const journalKey = scopedKey(shared, scope, callIndex);
    const callHash = createHash("sha256")
      .update(JSON.stringify({ promptText, default: checkpointOptions.default ?? null, headless: checkpointOptions.headless ?? null, imagePath: checkpointOptions.imagePath ?? null }))
      .digest("hex");
    const displayPhase = scope.phasePrefix ? scope.phasePrefix + (scope.currentPhase ?? "") : scope.currentPhase;
    const cpRecord: AgentRecord = {
      id: journalKey,
      label: promptText.length > 24 ? `${promptText.slice(0, 24)}…` : promptText,
      ...(displayPhase ? { phase: displayPhase } : {}),
      status: "running",
      kind: "checkpoint",
      ...(scope.parent ? { workflowPath: scope.pathLabels, workflowScopePath: scope.pathKeys } : {}),
    };
    shared.agents.push(cpRecord);
    const finishCp = (status: AgentRecord["status"], error?: string, replayed?: boolean) => {
      cpRecord.status = status;
      cpRecord.durationMs = Date.now() - (cpRecord.startedAt ?? Date.now());
      if (error) cpRecord.error = error;
      if (replayed) cpRecord.replayed = true;
    };
    // 回放：确定性重现拒绝（改 prompt 文本才会重新询问）
    const cached = shared.resumeJournal?.get(journalKey);
    if (cached != null && cached.hash === callHash && callIndex < scope.firstMiss) {
      shared.agentCount++;
      if (cached.result === false) {
        finishCp("failed", "人工拒绝（回放）", true);
        throw new WorkflowError(
          `checkpoint 被人工拒绝（回放）："${promptText}"`,
          WorkflowErrorCode.CHECKPOINT_REJECTED,
          { recoverable: false },
        );
      }
      finishCp("ok", undefined, true);
      return cached.result;
    }
    if (cached == null || cached.hash !== callHash) {
      scope.firstMiss = Math.min(scope.firstMiss, callIndex);
    }
    shared.agentCount++;

    cpRecord.startedAt = Date.now();
    shared.events.emit("checkpoint.requested", { nodeId: journalKey, payload: { prompt: promptText, ...(checkpointOptions.imagePath ? { imagePath: checkpointOptions.imagePath } : {}) } });
    let reply: unknown;
    if (shared.confirm) {
      try {
        reply = await shared.confirm(promptText);
      } catch (error) {
        if (isAborted()) {
          finishCp("aborted");
          throw wrapError(error);
        }
        throw error;
      }
    } else if (checkpointOptions.default !== undefined) {
      // 显式脚本级默认值是深思熟虑的选择，允许无通道时使用
      reply = checkpointOptions.default;
    } else {
      // V1 红线：无人工通道且无显式默认 → 等待态，绝不自动通过
      finishCp("failed", "等待人工确认（无交互通道）");
      throw new WorkflowError(
        `checkpoint 需要人工确认但当前无交互通道："${promptText}"（run 进入等待态，resume 后重新询问）`,
        WorkflowErrorCode.CHECKPOINT_WAITING,
        { recoverable: false },
      );
    }
    throwIfAborted();
    log(`checkpoint："${promptText}" -> ${JSON.stringify(reply)}`);
    // v3 9.2 异步化纪律：审批决定是副作用耐久点——落盘确认后才继续
    await shared.onAgentJournal?.({ key: journalKey, hash: callHash, result: reply });
    shared.events.emit("checkpoint.resolved", {
      nodeId: journalKey,
      payload: { prompt: promptText, approved: reply !== false },
    });
    // Human Reject 强停止：拒绝不是普通 failure——不可被 fallback 换候选、不可被 parallel 塔缩 null
    if (reply === false) {
      finishCp("failed", "人工拒绝");
      throw new WorkflowError(
        `checkpoint 被人工拒绝："${promptText}"（Human Reject：流程停止，不触发自动降级）`,
        WorkflowErrorCode.CHECKPOINT_REJECTED,
        { recoverable: false },
      );
    }
    finishCp("ok");
    return reply;
  };

  // 脚本内动态调节并发上限：非法值报错；超上限钳制并记日志
  const setConcurrency = (value: unknown) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 1 || Math.floor(value) !== value) {
      throw new WorkflowError(
        `setConcurrency 需要正整数，收到 ${String(value)}`,
        WorkflowErrorCode.SCRIPT_VALIDATION_ERROR,
        { recoverable: false },
      );
    }
    shared.scheduler.setConcurrency(value);
  };

  // ── scriptDir（P0 2026-12-08 包化前置）：脚本自身目录定位 ──
  // 语义边界：scriptDir 只负责定位 workflow 自己的 package 资产（Python/Node 后端、模板、
  // 静态资源）；用户工作空间定位仍是 shared.cwd（fileExists/command 默认 cwd 相对 shared.cwd
  // 解析，不变）。取值基准 canonicalPath 优先（绝对规范路径；子 workflow 传相对 scriptPath
  // 时 path.resolve 以进程 cwd 为基准会错位），scriptPath 次之，无路径信息退回 shared.cwd
  // （纯脚本内容运行的行为兼容：视作"脚本就在 cwd"）
  const scriptDir = scope.canonicalPath
    ? path.dirname(scope.canonicalPath)
    : scope.scriptPath
      ? path.dirname(path.resolve(scope.scriptPath))
      : shared.cwd;

  // globals：每次 invocation 独立构造（args 闭包绑定当前 scope）
  const globals: Record<string, unknown> = {
    agent,
    workflow,
    parallel,
    sequence,
    fallback,
    race,
    check,
    fileExists,
    commandSuccess,
    // 领域能力（obsidian/vaultResolve 等）由注册表解析：声明 ∩ 注册 ∩（写面 → authorized）
    ...shared.capabilities?.resolveForScript(meta.capabilities, shared.authorized === true),
    command,
    phase,
    log,
    args,
    scriptDir,
    setConcurrency,
    verify,
    retry,
    checkpoint,
    console: consoleShim,
  };

  try {
    const result = await runScriptInVm(body, scope.label, globals);
    return { meta, result };
  } catch (error) {
    // 仅 root 脚本异常置位整 run 中止面（child 失败不污染——父脚本可 fallback/捕获）
    if (!scope.parent) shared.aborted = true;
    throw error;
  }
}

/** 带超时的 Promise 竞争；onTimeout 在拒绝生效前触发，用于取消底层工作 */
async function withTimeout<T>(
  promise: Promise<T>,
  ms: number | null,
  label: string,
  onTimeout?: () => void,
): Promise<T> {
  if (ms === null) return promise;

  let timeoutId: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      try {
        onTimeout?.();
      } catch {
        // 尽力清理，不掩盖超时错误
      }
      reject(
        new WorkflowError(
          `agent "${label}" 超时 (${ms}ms)；调大或省略 timeoutMs 允许更长运行`,
          WorkflowErrorCode.AGENT_TIMEOUT,
          { recoverable: true },
        ),
      );
    }, ms);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/** 阶段失败闸门错误：报告全部重试耗尽的 agent 明细 */
function buildFailedGateError(failures: Array<{ label: string; phase?: string; error: string }>): WorkflowError {
  const lines = failures
    .map((f) => `  [${f.phase ?? "-"}] ${f.label}: ${f.error}`)
    .join("\n");
  return new WorkflowError(
    `阶段失败闸门：${failures.length} 个 agent 重试耗尽，workflow 终止（continueOnAgentFailure=true 可恢复静默继续的旧行为）\n${lines}`,
    WorkflowErrorCode.WORKFLOW_FAILED,
    { recoverable: false },
  );
}

function normalizeConcurrency(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) return 1;
  return Math.min(MAX_CONCURRENCY, Math.floor(value));
}

function normalizeAgentRetries(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(MAX_AGENT_RETRIES, Math.floor(value));
}

/** agent 调用的稳定身份哈希：prompt/model/phase/agentType/schema（scope 前缀已含在 phase） */
function hashAgentCall(prompt: string, options: ScriptAgentOptions, phase: string | undefined): string {
  const identity = JSON.stringify({
    prompt,
    model: options.model ?? null,
    phase: phase ?? null,
    agentType: options.agentType ?? null,
    schema: options.schema ?? null,
  });
  return createHash("sha256").update(identity).digest("hex");
}

/** command 调用的稳定身份哈希：kind 命名空间与 agent 隔离；可执行身份全参与（executable/args/timeoutMs/cwd/env/maxOutputBytes/phase） */
function hashCommandCall(spec: CommandSpec, timeoutMs: number, phase: string | undefined): string {
  const identity = JSON.stringify({
    kind: "command",
    executable: spec.executable,
    args: spec.args ?? [],
    timeoutMs,
    cwd: spec.cwd ?? null,
    env: spec.env ?? null,
    maxOutputBytes: spec.maxOutputBytes ?? null,
    phase: phase ?? null,
  });
  return createHash("sha256").update(identity).digest("hex");
}

/** 无 schema 且结果为空/纯空白字符串 → 视为空文本（不 journal、不回放） */
function isEmptyTextResult(result: unknown, schema: Record<string, unknown> | undefined): boolean {
  return schema === undefined && typeof result === "string" && result.trim().length === 0;
}
