/**
 * tasks.ts —— Bridge 的 durable task 定义（S1：run 级 phase + runId 幂等重入）
 *
 * 核心纪律（评估文档 4.1/4.2）：
 *  1. runId 确定性派生自 taskId：prepare phase 崩溃重跑不产生第二个 run；
 *  2. phase handler 顶部"查状态再动作"：无 manifest → start；非终态 → engine.resume()；
 *     绝不在 Bridge 层自己调 claimRun（engine.resume 内部已有认领，外部重复认领会
 *     把租约写在自己名下，导致 engine.resume 的 claimRun 被拒——两层认领是互斥故障不是冗余）；
 *  3. ownerInstanceId 保持"一次执行实例"语义（engine-<pid>），durableTaskId 只作为
 *     runId 派生源（关联标识），不进 claimRun。
 */

import { defineTask, defineSignal } from "@earendil-works/pi-durable";
import type { TaskId } from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";
import type { WorkflowEngine } from "@pi-agentic-workflow/core";
import type { ApprovalDecision } from "./approval.js";
import type { BridgeTaskInput } from "./bridge.js";

/** taskId（TaskId branded number）→ 安全 runId 片段 */
function runIdFromTask(taskId: unknown, suffix = ""): string {
  const safe = String(taskId).replace(/[^a-zA-Z0-9_-]/g, "").slice(-24);
  return `dbrun-${safe}${suffix}`;
}

export interface WfTaskInput extends BridgeTaskInput {
  scriptPath: string;
  /** B/D 共用：engine baseDir（runs 根目录） */
  runsDir: string;
  /** B：标记文件目录（副作用可观测）；D：stage1/stage2 产物目录 */
  marksDir: string;
}

/* ---------------- B 场景 task：prepare/run 两 phase ---------------- */

export type BState =
  | { phase: "prepare" }
  | { phase: "run"; runId: string };

export function createBTask(engine: WorkflowEngine) {
  return defineTask<WfTaskInput, BState, null>({
    name: "poc.workflow-run.b",
    version: 1,
    initial: () => ({ phase: "prepare" }),
    phases: {
      // runId 确定性派生：prepare 重跑不产生第二个 run
      prepare: async (task, runtime, context) => {
        const runId = runIdFromTask(task.id);
        await runtime.commit(() => ({ status: "running", checkpoint: { phase: "run", runId } }), context);
      },
      run: async (task, runtime, context) => {
        const { runId } = task.state.checkpoint;
        const { scriptPath, runsDir, marksDir } = task.input;
        // runId 幂等重入：只查状态 + start/resume，绝不自己 claimRun
        const manifest = await engine.getRun(runId);
        if (!manifest) {
          const handle = await engine.start({
            scriptPath,
            runId,
            args: { marksDir },
            cwd: runsDir,
          });
          await handle.result;
        } else if (manifest.status !== "completed") {
          // engine.resume 内部 claimRun（租约闸）+ Journal Replay；plain 模式下被旧租约拒即抛错
          const handle = await engine.resume(runId);
          await handle.result;
        }
        await runtime.commit(
          () => ({ status: "terminal", outcome: { status: "completed", result: null } }),
          context,
        );
      },
    },
    abort: async (_task, runtime, context) => {
      await runtime.commit(
        () => ({ status: "terminal", outcome: { status: "aborted", result: null } }),
        context,
      );
    },
  });
}

/* ---------------- D 场景 task：产出 → 睡等审批 signal → 消费 ---------------- */

/** 审批 signal：值 = 决策（独立持久化在决策文件；signal 只做唤醒与传递） */
export const ApprovalSignal = defineSignal({
  name: "poc.approval",
  version: 1,
  schema: obj({ decision: str(), decidedAt: str() }),
});

export type DState =
  | { phase: "prepare" }
  | { phase: "stage1"; runId: string }
  | { phase: "finalize"; runId: string; finalRunId: string; approvalId: string };

const APPROVAL_TIMEOUT_MS = 10 * 60_000; // 审批 deadline 兜底（signal 先到则提前醒）

export function createDTask(engine: WorkflowEngine) {
  return defineTask<WfTaskInput, DState, null>({
    name: "poc.workflow-run.d",
    version: 1,
    initial: () => ({ phase: "prepare" }),
    phases: {
      prepare: async (task, runtime, context) => {
        const runId = runIdFromTask(task.id);
        await runtime.commit(
          () => ({ status: "running", checkpoint: { phase: "stage1", runId } }),
          context,
        );
      },
      // stage1：跑产出 workflow；完成后睡在审批 signal 上（不占进程，deadline 兜底）
      stage1: async (task, runtime, context) => {
        const { runId } = task.state.checkpoint;
        const { scriptPath, runsDir, marksDir } = task.input;
        const manifest = await engine.getRun(runId);
        if (!manifest) {
          const handle = await engine.start({
            scriptPath,
            runId,
            args: { marksDir },
            cwd: runsDir,
          });
          await handle.result;
        } else if (manifest.status !== "completed") {
          const handle = await engine.resume(runId);
          await handle.result;
        }
        const approvalId = runIdFromTask(task.id, "-approval");
        await runtime.commit(
          () => ({
            status: "sleeping",
            checkpoint: {
              phase: "finalize",
              runId,
              finalRunId: runIdFromTask(task.id, "-final"),
              approvalId,
            },
            signals: [ApprovalSignal.key(approvalId)],
            until: runtime.now() + APPROVAL_TIMEOUT_MS,
          }),
          context,
        );
      },
      // finalize：被 signal 唤醒（或 deadline 到）；决策幂等 + finalize run 幂等重入
      finalize: async (task, runtime, context) => {
        const cp = task.state.checkpoint;
        // 醒来原因判定：deadline 先到且无 signal 值 → 审批超时
        // signal 值经 schema 迁移后为 { decision, decidedAt }（decision 为 string，读时窄化）
        const signalState = await runtime.readSignal(ApprovalSignal, cp.approvalId, context);
        let decision: ApprovalDecision | null = null;
        if (signalState?.kind === "value") {
          const v = signalState.value as { decision?: string; decidedAt?: string };
          if (v?.decision) {
            decision = {
              approvalId: cp.approvalId,
              decision: v.decision === "reject" ? "reject" : "approve",
              decidedAt: v.decidedAt ?? "",
              decidedBy: "signal",
            };
          }
        }
        if (!decision) {
          await runtime.commit(
            () => ({
              status: "terminal",
              outcome: {
                status: "failed",
                error: { message: "审批超时（deadline 先于 signal）", kind: "approval-timeout" },
                result: null,
              },
            }),
            context,
          );
          return;
        }

        // task 层幂等第二道：finalize run 已 completed 则不再推进（重复 signal/duplicate 场景）
        const finalManifest = await engine.getRun(cp.finalRunId);
        if (!finalManifest) {
          const handle = await engine.start({
            scriptPath: task.input.scriptPath.replace(/stage1\.js$/, "stage2.js"),
            runId: cp.finalRunId,
            args: { marksDir: task.input.marksDir, decision: decision.decision },
            cwd: task.input.runsDir,
          });
          await handle.result;
        } else if (finalManifest.status !== "completed") {
          const handle = await engine.resume(cp.finalRunId);
          await handle.result;
        }
        await runtime.commit(
          () => ({ status: "terminal", outcome: { status: "completed", result: null } }),
          context,
        );
      },
    },
    abort: async (_task, runtime, context) => {
      await runtime.commit(
        () => ({ status: "terminal", outcome: { status: "aborted", result: null } }),
        context,
      );
    },
  });
}

/* ---------------- A 场景：五阶段任务链 + Task Graph（3 并行子任务 + allSettled Join） ---------------- */

export interface GraphSubInput {
  requestId: string;
  scriptPath: string;
  runsDir: string;
  marksDir: string;
  mark: string;
  /** true = 不跑 workflow，直接 commit failed（模拟失败子任务，验证失败隔离） */
  fail?: boolean;
}

/** A 场景子任务：跑一个小 workflow run（或按 fail 标志直接失败） */
export function createGraphSubTask(engine: WorkflowEngine) {
  return defineTask<GraphSubInput, { phase: "run" }, null>({
    name: "poc.graph-sub",
    version: 1,
    initial: () => ({ phase: "run" }),
    phases: {
      run: async (task, runtime, context) => {
        const input = task.input;
        if (input.fail) {
          await runtime.commit(
            () => ({
              status: "terminal",
              outcome: {
                status: "failed",
                error: { message: `子任务 ${input.requestId} 模拟失败`, kind: "sub-fail" },
                result: null,
              },
            }),
            context,
          );
          return;
        }
        const runId = runIdFromTask(`${task.id}`);
        const manifest = await engine.getRun(runId);
        if (!manifest) {
          const handle = await engine.start({
            scriptPath: input.scriptPath,
            runId,
            args: { marksDir: input.marksDir, mark: input.mark },
            cwd: input.runsDir,
          });
          await handle.result;
        } else if (manifest.status !== "completed") {
          const handle = await engine.resume(runId);
          await handle.result;
        }
        await runtime.commit(
          () => ({ status: "terminal", outcome: { status: "completed", result: null } }),
          context,
        );
      },
    },
    abort: async (_task, runtime, context) => {
      await runtime.commit(
        () => ({ status: "terminal", outcome: { status: "aborted", result: null } }),
        context,
      );
    },
  });
}

export interface GraphInput extends BridgeTaskInput {
  scriptPath: string;
  runsDir: string;
  marksDir: string;
}

type GraphState =
  | { phase: "prepare" }
  | { phase: "analyze"; runId: string }
  | { phase: "extract"; runId: string }
  | { phase: "spawn" }
  | { phase: "join"; children: number[]; childRequestIds: string[]; summaryRunId: string }
  | { phase: "summarize"; summaryRunId: string; childResults: Array<{ requestId: string; status: string }> };

async function runMarkWorkflow(
  engine: WorkflowEngine,
  runId: string,
  scriptPath: string,
  runsDir: string,
  marksDir: string,
  mark: string,
  content?: string,
): Promise<void> {
  const manifest = await engine.getRun(runId);
  if (!manifest) {
    const handle = await engine.start({
      scriptPath,
      runId,
      args: { marksDir, mark, ...(content !== undefined ? { content } : {}) },
      cwd: runsDir,
    });
    await handle.result;
    return;
  }
  if (manifest.status !== "completed") {
    const handle = await engine.resume(runId);
    await handle.result;
  }
}

/**
 * A 场景父任务：analyze → extract → spawn（原子创建 3 子任务 + waiting/allSettled）
 *   → join（读 outcomes）→ summarize（汇总 workflow run）→ terminal
 * 崩溃恢复锚点：每阶段 workflow runId 确定性派生；spawn 的 createTask ×3 + waiting
 * 在同一 commit 内（原子：要么全建并进入 waiting，要么重入重跑 spawn）。
 */
export function createGraphTask(engine: WorkflowEngine) {
  return defineTask<GraphInput, GraphState, null>({
    name: "poc.graph",
    version: 1,
    initial: () => ({ phase: "prepare" }),
    phases: {
      prepare: async (task, runtime, context) => {
        const runId = runIdFromTask(`${task.id}-analyze`);
        await runtime.commit(() => ({ status: "running", checkpoint: { phase: "analyze", runId } }), context);
      },
      analyze: async (task, runtime, context) => {
        const { runId } = task.state.checkpoint;
        await runMarkWorkflow(engine, runId, task.input.scriptPath, task.input.runsDir, task.input.marksDir, "graph-a1");
        await runtime.commit(
          () => ({ status: "running", checkpoint: { phase: "extract", runId: runIdFromTask(`${task.id}-extract`) } }),
          context,
        );
      },
      extract: async (task, runtime, context) => {
        await runMarkWorkflow(engine, task.state.checkpoint.runId, task.input.scriptPath, task.input.runsDir, task.input.marksDir, "graph-a2");
        await runtime.commit(() => ({ status: "running", checkpoint: { phase: "spawn" } }), context);
      },
      spawn: async (task, runtime, context) => {
        const subSpecs = [
          { key: "art", mark: "graph-sub-art", fail: false },
          { key: "gameplay", mark: "graph-sub-gameplay", fail: true },
          { key: "tech", mark: "graph-sub-tech", fail: false },
        ];
        const summaryRunId = runIdFromTask(`${task.id}-summary`);
        // createTask ×3 与 waiting 状态同一 commit：Join 由 pi-durable 调度器在子任务全终态后唤醒
        await runtime.commit(async (tx, current) => {
          const childIds: number[] = [];
          const childTaskIds: TaskId<null>[] = [];
          for (const spec of subSpecs) {
            const childId = await tx.createTask(
              createGraphSubTask(engine),
              {
                requestId: `${task.input.requestId}-sub-${spec.key}`,
                scriptPath: task.input.scriptPath,
                runsDir: task.input.runsDir,
                marksDir: task.input.marksDir,
                mark: spec.mark,
                ...(spec.fail ? { fail: true } : {}),
              },
              { ownership: { kind: "task", taskId: current.id } },
            );
            childIds.push(childId as unknown as number);
            childTaskIds.push(childId);
          }
          return {
            status: "waiting" as const,
            checkpoint: {
              phase: "join" as const,
              children: childIds,
              childRequestIds: subSpecs.map((spec) => `${task.input.requestId}-sub-${spec.key}`),
              summaryRunId,
            },
            on: childTaskIds,
            policy: "allSettled" as const,
          };
        }, context);
      },
      join: async (task, runtime, context) => {
        const cp = task.state.checkpoint;
        const ids = cp.children as unknown as TaskId<null>[];
        // JoinPolicy=allSettled：全部终态后唤醒（含 failed）；outcomes 与 ids 顺序一一对应
        const outcomes = await runtime.outcomes(ids, context);
        const childResults = cp.childRequestIds.map((requestId, i) => ({
          requestId,
          status: String(outcomes[i]?.status ?? "unknown"),
        }));
        await runtime.commit(
          () => ({
            status: "running" as const,
            checkpoint: { phase: "summarize" as const, summaryRunId: cp.summaryRunId, childResults },
          }),
          context,
        );
      },
      summarize: async (task, runtime, context) => {
        const cp = task.state.checkpoint;
        const summary = cp.childResults.map((c) => `${c.requestId.split("sub-")[1]}=${c.status}`).join(",");
        await runMarkWorkflow(engine, cp.summaryRunId, task.input.scriptPath, task.input.runsDir, task.input.marksDir, "graph-a3", summary);
        await runtime.commit(
          () => ({ status: "terminal", outcome: { status: "completed", result: null } }),
          context,
        );
      },
    },
    abort: async (_task, runtime, context) => {
      await runtime.commit(
        () => ({ status: "terminal", outcome: { status: "aborted", result: null } }),
        context,
      );
    },
  });
}

/* ---------------- C 场景：sleepUntil 跨进程恢复（真实时钟，不 Mock Timer） ---------------- */

export type SleepState =
  | { phase: "prepare" }
  | { phase: "work"; runId: string }
  | { phase: "after"; runId: string; wakeAt: number };

export function createSleepTask(engine: WorkflowEngine, sleepMs: number) {
  return defineTask<GraphInput, SleepState, null>({
    name: "poc.sleep",
    version: 1,
    initial: () => ({ phase: "prepare" }),
    phases: {
      prepare: async (task, runtime, context) => {
        const runId = runIdFromTask(`${task.id}-sleep`);
        await runtime.commit(() => ({ status: "running", checkpoint: { phase: "work", runId } }), context);
      },
      work: async (task, runtime, context) => {
        const { runId } = task.state.checkpoint;
        await runMarkWorkflow(engine, runId, task.input.scriptPath, task.input.runsDir, task.input.marksDir, "sleep-c1");
        // 睡眠持久化后 phase 结束：task 不占 invocation/进程，host 可退出
        await runtime.sleepUntil(runtime.now() + sleepMs, { phase: "after", runId, wakeAt: runtime.now() + sleepMs }, context);
      },
      after: async (task, runtime, context) => {
        // 独立 runId：与 work 阶段分开（共用会被 completed 幂等跳过）
        await runMarkWorkflow(engine, runIdFromTask(`${task.id}-sleep-after`), task.input.scriptPath, task.input.runsDir, task.input.marksDir, "sleep-c2");
        await runtime.commit(
          () => ({ status: "terminal", outcome: { status: "completed", result: null } }),
          context,
        );
      },
    },
    abort: async (_task, runtime, context) => {
      await runtime.commit(
        () => ({ status: "terminal", outcome: { status: "aborted", result: null } }),
        context,
      );
    },
  });
}
