/**
 * bridge.ts —— durable-bridge 的公开契约（E3 验收对象）
 *
 * createOrReuseTask：requestId 去重是 Bridge 的公开契约，不依赖内存 Map。
 * 实现依赖两个持久化事实：
 *  1. task input 持久化在 pi-durable storage（重启后 scanTasks 仍可按 requestId 找回）；
 *  2. 同一 Session 的 commit 串行执行（group commit），scan + createTask 放进同一 commit
 *     即原子——并发重复提交时后到者命中先到者创建的 task，无孤立 task。
 */

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation, Task } from "@earendil-works/pi-durable";
import type { TaskId } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";

/** Bridge 任务契约：input 必含 requestId（持久化，去重锚点） */
export interface BridgeTaskInput {
  requestId: string;
}

/**
 * 创建或找回 task。同一 requestId（无论并发重复提交还是重启后重复提交）返回同一 task。
 * 扫描上限内未命中才创建；扫描走 kind 过滤，task 量大时调用方应传更窄的 kind。
 */
export async function createOrReuseTask<I extends BridgeTaskInput, S extends { phase: string }, R>(
  conversation: Conversation,
  task: Task<I, S, R, object>,
  input: I,
  kind: string,
  context: Context = BACKGROUND_CONTEXT,
): Promise<{ taskId: TaskId<R>; reused: boolean }> {
  return conversation.commit(async (tx) => {
    const page = await tx.scanTasks({ kind }, 200);
    const existing = page.items.find((record) => (record.input as Partial<BridgeTaskInput> | undefined)?.requestId === input.requestId);
    if (existing) return { taskId: existing.id as TaskId<R>, reused: true };
    const taskId = await tx.createTask(task, input, { ownership: { kind: "conversation" } });
    return { taskId, reused: false };
  }, context);
}
