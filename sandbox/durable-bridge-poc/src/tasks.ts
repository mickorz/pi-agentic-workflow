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
import { obj, str } from "@earendil-works/pi-schema";
import type { WorkflowEngine } from "@pi-agentic-workflow/core";
import type { ApprovalDecision } from "./approval.js";

/** taskId（TaskId branded number）→ 安全 runId 片段 */
function runIdFromTask(taskId: unknown, suffix = ""): string {
  const safe = String(taskId).replace(/[^a-zA-Z0-9_-]/g, "").slice(-24);
  return `dbrun-${safe}${suffix}`;
}

export interface WfTaskInput {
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
