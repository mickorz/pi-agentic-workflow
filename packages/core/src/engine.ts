/**
 * WorkflowEngine —— 宿主无关的公共引擎 API（P3，V1 执行文档 §4.2）
 *
 * 第三方 TS 程序不依赖 CLI 即可启停 run、订阅同源事件、审批 checkpoint、查询历史。
 * V2 Web Server 直接把本接口挂到 HTTP/SSE：
 *   start() → 201 + runId；events → SSE（EventSource 映射 AsyncIterable）
 *   respondToCheckpoint() → POST /runs/:id/checkpoints/:nodeId
 *
 * 事件不因无人消费而无限积累：持久化优先（events.jsonl），内存队列有界；
 * 迟到消费者用 getRun().events.lastSequence 作为游标从持久层续读。
 */

import fs from "node:fs";
import path from "node:path";
import { runWorkflow } from "./runtime/workflow-runtime.js";
import { parseWorkflowScript } from "./runtime/vm.js";

/** workflow 脚本加载/解析失败（engine/supervisor 抛出；run-service 映射为 INVALID_INPUT） */
export class WorkflowScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowScriptError";
  }
}
import type { AgentSessionRunner } from "./agent/session-runner.js";
import type { CommandExecutor } from "./runtime/command-executor.js";
import type { WorkflowCapabilityRegistry } from "./runtime/capabilities.js";
import type { WorkflowPersistence } from "./runtime/persistence-contract.js";
import {
  hashArgs,
  hashContent,
  isPidAlive,
  runsRoot,
  type RunListItem,
  type RunManifestOnDisk,
} from "./persistence/run-store.js";
import { validateEventSequence } from "./events/types.js";
import type { WorkflowEvent } from "./events/types.js";
import type { WorkflowRunResult } from "./runtime/types.js";
import { WorkflowError, WorkflowErrorCode } from "./runtime/errors.js";

/** 内存事件队列上限（超出后丢弃最旧入队项，消费者应改用持久层游标） */
const EVENT_BUFFER_LIMIT = 500;

export interface WorkflowInput {
  scriptPath: string;
  /** V2-P1：预指派 runId（Server 先写 manifest 再 spawn Worker 时由 Supervisor 注入） */
  runId?: string;
  args?: unknown;
  cwd?: string;
  model?: string;
  concurrency?: number;
  timeoutMs?: number | null;
  retries?: number;
  /** P5.3-C3 重试预算策略（退避/jitter/可重试错误码），manifest 持久化跨进程恢复不重置 */
  retryPolicy?: { initialDelayMs?: number; maxDelayMs?: number; backoffMultiplier?: number; jitter?: boolean; retryableCodes?: string[] };
  maxAgents?: number;
  continueOnFailure?: boolean;
  /** P1a Phase W（方案 §3）：运行级授权信号（服务端传入，非 args）；manifest 持久化供 resume 重建 */
  authorized?: boolean;
}

export interface WorkflowHandle {
  runId: string;
  /** 同源事件流（有界内存队列；持久层为 events.jsonl） */
  events: AsyncIterable<WorkflowEvent>;
  result: Promise<WorkflowRunResult>;
}

export interface RunSnapshot {
  runId: string;
  status: string;
  effectiveStatus: string;
  manifest: RunManifestOnDisk | null;
  journalEntries: number;
  events: { count: number; lastSequence: number; sequenceValid: boolean; sequenceIssue?: string };
  result: unknown | null;
}

export type CheckpointDecision = "approve" | "reject";

export interface WorkflowEngine {
  start(input: WorkflowInput): Promise<WorkflowHandle>;
  /** 恢复既有 run（journal 回放；哈希不匹配拒绝） */
  resume(runId: string): Promise<WorkflowHandle>;
  /** 查询运行快照（含事件游标） */
  getRun(runId: string): Promise<RunSnapshot | null>;
  /** 列出历史 run */
  listRuns(): Promise<RunListItem[]>;
  /** 取消活跃 run（本进程内） */
  cancel(runId: string): Promise<void>;
  /** 审批等待中的 checkpoint（engine 级通道；approve/reject） */
  respondToCheckpoint(runId: string, decision: CheckpointDecision): Promise<boolean>;
  /** 从游标读取持久化事件（V2 SSE 续读面） */
  readEventsSince(runId: string, afterSequence: number): Promise<WorkflowEvent[]>;
}

/** v3 9.1：runner 工厂类型（根层提供实现；core 只定义形状）。P5.2.3-B：ctx.runId 由 engine 传入 manifest 的持久化 RunId，宿主不得自行推测 */
export type RunnerFactory = (ctx: { runId: string; cwd: string; model?: string }) => AgentSessionRunner;

export interface EngineConfig {
  /** 注入 runner（测试用 fake；显式实例优先于 runnerFactory） */
  runner?: AgentSessionRunner;
  /** v3 9.1（Batch 0-A）：runner 工厂——engine 每次执行按 manifest.cwd / input.model 构造；根层提供 Pi 实现（createPiWorkflowEngine），core 无默认 */
  runnerFactory?: RunnerFactory;
  /** v3 9.1（Batch 0-A）：宿主命令执行器；core 不提供默认实现，脚本调 command() 时缺注入即抛 COMMAND_EXECUTOR_MISSING */
  commandExecutor?: CommandExecutor;
  /** v3 9.2：持久化实现（core 不提供默认——红线同 runner/commandExecutor）。缺省注入见根层 createPiWorkflowEngine / RunApplicationService */
  persistence?: WorkflowPersistence;
  /** v3 第十一章（Batch 1）：领域能力注册表（obsidian 等由宿主注册；core 不内置）。缺省不注入 → 脚本无领域能力 */
  capabilities?: WorkflowCapabilityRegistry;
  /** 持久化根目录（缺省 process.cwd()） */
  baseDir?: string;
  /** 运行级默认模型 */
  model?: string;
  /** V2-P1 Worker 模式：false = 事件不落盘（Server 单写 events.jsonl），仅内存订阅转发 */
  eventsToDisk?: boolean;
}

interface ActiveRun {
  controller: AbortController;
  /** 等待审批的 checkpoint resolver */
  pendingCheckpoint?: { resolve: (reply: unknown) => void };
  buffer: WorkflowEvent[];
  waiters: Array<(event: WorkflowEvent) => void>;
  done: boolean;
  /** v3 9.2：终态落盘失败（原实现同步写抛错被 void 链吞掉；现显式保留供诊断） */
  persistError?: Error;
}

export function createWorkflowEngine(config: EngineConfig = {}): WorkflowEngine {
  const baseDir = config.baseDir ?? process.cwd();
  if (!config.persistence) {
    // v3 Batch 2：core 无持久化实现——缺注入显式报错（根层 createPiWorkflowEngine / RunApplicationService 自动注入 JSONL 实现）
    throw new WorkflowScriptError(
      "必须注入 WorkflowPersistence（config.persistence；core 不提供持久化实现，根层用 createPiWorkflowEngine / createRunApplicationService 自动注入 JSONL 实现）",
    );
  }
  const persistence = config.persistence;
  const active = new Map<string, ActiveRun>();

  const attach = (runId: string): ActiveRun => {
    let run = active.get(runId);
    if (!run) {
      run = { controller: new AbortController(), buffer: [], waiters: [], done: false };
      active.set(runId, run);
    }
    return run;
  };

  const makeEventsIterable = (runId: string): AsyncIterable<WorkflowEvent> => {
    const state = attach(runId);
    return {
      [Symbol.asyncIterator]() {
        let index = 0;
        return {
          next: (): Promise<IteratorResult<WorkflowEvent>> => {
            if (index < state.buffer.length) {
              return Promise.resolve({ value: state.buffer[index++]!, done: false });
            }
            if (state.done) return Promise.resolve({ value: undefined, done: true });
            return new Promise((resolve) => {
              state.waiters.push((event) => {
                index = state.buffer.length;
                resolve({ value: event, done: false });
              });
            });
          },
        };
      },
    };
  };

  const execute = (manifest: RunManifestOnDisk, input: WorkflowInput, resumeJournal?: Map<string, unknown>, resumeAttemptBase?: Map<string, number>): WorkflowHandle => {
    const state = attach(manifest.runId);
    const runId = manifest.runId;
    const script = fs.readFileSync(manifest.scriptPath, "utf-8");
    const adapter =
      config.runner ??
      config.runnerFactory?.({ runId, cwd: manifest.cwd, ...(input.model ? { model: input.model } : {}) });
    if (!adapter) {
      // v3 Batch 0-A：core 不再兑底 PiAgentAdapter——缺注入即显式报错，兼容入口见根层 createPiWorkflowEngine
      throw new WorkflowScriptError(
        "必须注入 AgentSessionRunner（config.runner 或 config.runnerFactory；core 不提供默认实现，根层用 createPiWorkflowEngine 自动注入 Pi）",
      );
    }
    // Worker 模式（eventsToDisk:false）：Server 是 events.jsonl 单写者，Worker 只转发不落盘——开关原样透传
    const eventsToDisk = config.eventsToDisk !== false;

    // v3 9.2：终态落盘（result.json + manifest 状态）。
    // 终态写入的 CAS 语义 = “当前不是终态”（expectedNotTerminal）：中间态在执行期间会变
    // （running → waiting_checkpoint → 回 running），用入口快照做 expectedStatus 会与之冲突，
    // 导致 run 已发 run.failed 事件但 manifest 卡死在 waiting_checkpoint（实踩）。
    // 终态不可逆由此显式保证：已是终态则拒绝再次迁移。
    // 落盘失败不得吞：显式 reject，调用方必须知道“run 结束了但终态没记上”。
    const finalize = async (result: WorkflowRunResult | undefined, failure?: { status: string; message: string }): Promise<void> => {
      if (result) {
        await persistence.saveResult(runId, result);
        await persistence.transitionRun({ runId, expectedNotTerminal: true, patch: { status: "completed", ownerInstanceId: undefined, leaseUntil: undefined } });
      } else if (failure) {
        const { status, message } = failure;
        await persistence.transitionRun({
          runId,
          expectedNotTerminal: true,
          patch: { status: status as RunManifestOnDisk["status"], ownerInstanceId: undefined, leaseUntil: undefined, ...(status === "failed" ? { error: message } : {}) },
        });
      }
    };

    const handle: WorkflowHandle = {
      runId,
      events: makeEventsIterable(runId),
      // 异步启动：先 await 事件序号续接（原同步读在 execute 内联），再进 runWorkflow
      result: (async () => {
        const eventSequenceStart = await persistence.lastEventSequence(runId);
        const result = await runWorkflow(script, {
        runId,
        cwd: manifest.cwd,
        scriptPath: manifest.scriptPath,
        ...(manifest.args !== undefined ? { args: manifest.args } : {}),
        agent: adapter,
        ...(config.commandExecutor ? { commandExecutor: config.commandExecutor } : {}),
        ...(config.capabilities ? { capabilities: config.capabilities } : {}),
        ...(input.concurrency ? { concurrency: input.concurrency } : {}),
        ...(input.maxAgents ? { maxAgents: input.maxAgents } : {}),
        ...(input.timeoutMs !== undefined ? { agentTimeoutMs: input.timeoutMs } : {}),
        ...(input.retries !== undefined ? { agentRetries: input.retries } : {}),
        ...(input.retryPolicy !== undefined ? { agentRetryPolicy: input.retryPolicy } : {}),
        ...(resumeAttemptBase !== undefined ? { resumeAttemptBase } : {}),
        signal: state.controller.signal,
        continueOnAgentFailure: input.continueOnFailure ?? false,
        ...(input.authorized !== undefined ? { authorized: input.authorized } : {}),
        eventSequenceStart,
        ...(resumeJournal ? { resumeJournal: resumeJournal as never } : {}),
        // v3 9.2 异步化纪律：节点成功的耐久点——await 落盘确认后才继续后续执行
        onAgentJournal: (entry) => persistence.appendJournal(runId, entry),
        confirm: async (promptText: string) => {
          // engine 级审批通道：挂起等待 respondToCheckpoint；拒绝 = false
          const reply = await new Promise<unknown>((resolve) => {
            state.pendingCheckpoint = { resolve };
          });
          state.pendingCheckpoint = undefined;
          return reply;
        },
        onEvent: (event) => {
          if (state.buffer.length >= EVENT_BUFFER_LIMIT) state.buffer.shift();
          state.buffer.push(event);
          for (const waiter of state.waiters.splice(0)) waiter(event);
          // 返回 Promise 由 emitter 写队列串行 await（落盘失败经 flush 抛出，不得静默）
          return eventsToDisk
            ? persistence.appendEvents({ runId, events: [event] }).then(() => undefined)
            : undefined;
        },
        });

        // v3 9.2 耐久点：终态落盘纳入 result 本身——handle.result resolve 时磁盘已是终态。
        // （不能挂在后续 .then 副链上：await 拉宽了窗口，调用方 await result 后读快照会读到 running）
        await finalize(result);
        return result;
      })().catch(async (error: unknown) => {
        // 业务失败也要先落终态再对外 reject（原因分类与原实现一致）
        const message = error instanceof Error ? error.message : String(error);
        const status =
          error instanceof WorkflowError && error.code === WorkflowErrorCode.WORKFLOW_ABORTED
            ? "cancelled"
            : error instanceof WorkflowError && error.code === WorkflowErrorCode.CHECKPOINT_WAITING
              ? "waiting_checkpoint"
              : "failed";
        await finalize(undefined, { status, message });
        throw error;
      }),
    };

    void handle.result
      .catch(() => {
        // 业务错误已在上方落终态后 rethrow；此处仅避免 unhandledRejection（调用方仍拿到原始 reject）
      })
      .finally(() => {
        state.done = true;
        for (const waiter of state.waiters.splice(0)) {
          // 唤醒剩余消费者结束迭代
          waiter({ schemaVersion: 1, eventId: "end", runId, sequence: -1, timestamp: new Date().toISOString(), type: "log.appended" });
        }
        // 运行结束后保留缓冲供 getRun 前读取；活跃表在进程生命周期内不删除（避免 GC 后 cancel 失效）
      });

    return handle;
  };

  return {
    async start(input) {
      const scriptPath = path.resolve(input.scriptPath);
      let script: string;
      let meta: ReturnType<typeof parseWorkflowScript>["meta"];
      try {
        script = fs.readFileSync(scriptPath, "utf-8");
        meta = parseWorkflowScript(script).meta;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new WorkflowScriptError(`workflow 无法加载/解析：${msg}`);
      }
      const now = new Date().toISOString();
      const runId = input.runId ?? `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const manifest: RunManifestOnDisk = {
        runId,
        scriptPath,
        scriptHash: hashContent(script),
        argsHash: hashArgs(input.args),
        ...(input.args !== undefined ? { args: input.args } : {}),
        cwd: input.cwd ?? process.cwd(),
        status: "running",
        pid: process.pid,
        meta: { name: meta.name, ...(meta.description ? { description: meta.description } : {}) },
        createdAt: now,
        updatedAt: now,
        options: {
          model: input.model,
          concurrency: input.concurrency,
          timeoutMs: input.timeoutMs,
          retries: input.retries,
          ...(input.retryPolicy !== undefined ? { retryPolicy: input.retryPolicy } : {}),
          maxAgents: input.maxAgents,
          continueOnFailure: input.continueOnFailure,
          authorized: input.authorized ?? false,
        },
      };
      // V2-P1 Worker 模式：Server 预写 manifest（所有权先于进程存在）——采纳并覆盖 pid，不重建
      const existing = await persistence.getRun(runId);
      if (existing) {
        return execute(await persistence.transitionRun({ runId, expectedStatus: "running", patch: { pid: process.pid } }), input);
      }
      await persistence.createRun(manifest);
      return execute(manifest, input);
    },

    async resume(runId) {
      const manifest = await persistence.getRun(runId);
      if (!manifest) throw new Error(`run not found: ${runId}`);
      if (manifest.status === "running" && isPidAlive(manifest.pid)) {
        throw new Error(`run ${runId} still active (pid=${manifest.pid})`);
      }
      if (manifest.status === "completed") throw new Error(`run ${runId} already completed`);
      // P5.3-D2：已取消 Run 显式拒绝恢复（终态约束）——取消意图（requested/stopping/stop_failed）同样不可恢复，
      // 防止绕过宿主恢复协调器的显式 resume 路径复活已取消任务
      if (manifest.status === "cancelled" || manifest.status === "cancelling" || manifest.status === "stop_failed") throw new Error(`run ${runId} 已取消或取消进行中（${manifest.status}），不可恢复`);
      if (manifest.cancellation !== undefined) throw new Error(`run ${runId} 存在取消意图（cancellation=${manifest.cancellation.status ?? "requested"}），拒绝恢复`);
      // 哈希校验
      const script = fs.readFileSync(manifest.scriptPath, "utf-8");
      if (hashContent(script) !== manifest.scriptHash) {
        throw new WorkflowError("脚本内容已变化，拒绝复用旧 journal", WorkflowErrorCode.RESUME_MISMATCH, {
          recoverable: false,
        });
      }
      const journal = await persistence.loadJournal(runId);
      // P5.3-D3 跨重启重试预算：从 events 统计每个节点已消耗的 attempt（node.failed 最大序号），恢复不重置预算
      const consumedEvents = await persistence.readEvents(runId);
      const resumeAttemptBase = new Map<string, number>();
      for (const event of consumedEvents) {
        const anyEvent = event as { type?: string; nodeId?: string; attempt?: number };
        if (anyEvent.type === "node.failed" && anyEvent.nodeId && typeof anyEvent.attempt === "number") {
          resumeAttemptBase.set(anyEvent.nodeId, Math.max(resumeAttemptBase.get(anyEvent.nodeId) ?? 0, anyEvent.attempt));
        }
      }
      // 同进程恢复：丢弃旧执行态（cancel/中断后 controller 已 abort、事件缓冲已消费），
      // 否则 attach 复用旧 state，新执行拿到已 aborted 的 signal 直接变 cancelled（V2 长驻服务场景）
      active.delete(runId);
      // 显式恢复是终态不可逆守卫的合法例外：CAS 以当前实际状态为期望值（已过上方存活校验）。
      // v3 9.2：claimRun 作租约闸。JSONL 实现的占用判定 = pid 存活或（存活 owner + 未过期租约）；
      // 死亡 owner 的残留租约（如本函数上次恢复写入的 24h 租约）不再阻塞重新认领（2026-12-11 假锁修复）。
      const claimed = await persistence.claimRun({
        runId,
        ownerInstanceId: `engine-${process.pid}`,
        leaseUntil: new Date(Date.now() + 24 * 3600_000).toISOString(),
      });
      if (!claimed) throw new Error(`run ${runId} 仍被存活 owner 持有（ownerInstanceId=${manifest.ownerInstanceId ?? "无"}，leaseUntil=${manifest.leaseUntil ?? "无"}），拒绝恢复；若确认 owner 已死亡，请等待租约过期后重试`);
      const updated = await persistence.transitionRun({
        runId,
        expectedStatus: manifest.status,
        patch: { status: "running", pid: process.pid },
        force: true,
      });
      const opts = manifest.options ?? {};
      return execute(updated, {
        scriptPath: manifest.scriptPath,
        cwd: manifest.cwd,
        ...(manifest.args !== undefined ? { args: manifest.args } : {}),
        model: opts.model,
        concurrency: opts.concurrency,
        timeoutMs: opts.timeoutMs,
        retries: opts.retries,
        ...(opts.retryPolicy !== undefined ? { retryPolicy: opts.retryPolicy } : {}),
        maxAgents: opts.maxAgents,
        continueOnFailure: opts.continueOnFailure,
        authorized: opts.authorized,
      }, journal, resumeAttemptBase);
    },

    async getRun(runId) {
      const manifest = await persistence.getRun(runId);
      if (!manifest) return null;
      const journal = await persistence.loadJournal(runId);
      const events = await persistence.readEvents(runId);
      const validation = validateEventSequence(events);
      const result = await persistence.readResult(runId);
      const effectiveStatus =
        manifest.status === "running" && !isPidAlive(manifest.pid) ? "interrupted" : manifest.status;
      return {
        runId,
        status: manifest.status,
        effectiveStatus,
        manifest,
        journalEntries: journal.size,
        events: {
          count: events.length,
          lastSequence: events.length > 0 ? (events[events.length - 1]?.sequence ?? 0) : 0,
          sequenceValid: validation.valid,
          ...(validation.issue ? { sequenceIssue: validation.issue } : {}),
        },
        result,
      };
    },

    async listRuns() {
      return persistence.listRuns();
    },

    async cancel(runId) {
      const state = active.get(runId);
      if (!state) throw new Error(`no active run in this engine: ${runId}`);
      // P5.3-C0：abort 携带 WORKFLOW_ABORTED reason——runWorkflow catch 据此落 cancelled 终态（而非 failed）
      state.controller.abort(new WorkflowError(`run ${runId} 已被取消`, WorkflowErrorCode.WORKFLOW_ABORTED, { recoverable: false }));
    },

    async respondToCheckpoint(runId, decision) {
      const state = active.get(runId);
      if (!state?.pendingCheckpoint) return false;
      state.pendingCheckpoint.resolve(decision === "approve");
      return true;
    },

    async readEventsSince(runId, afterSequence) {
      return persistence.readEvents(runId, afterSequence);
    },
  };
}

export { runsRoot };
