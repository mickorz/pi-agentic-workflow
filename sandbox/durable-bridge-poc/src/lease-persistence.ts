/**
 * LeaseCompensatingPersistence —— Bridge 层租约补偿 adapter（POC 核心件）
 *
 * 背景（评估文档第四节 + 用户核查发现）：
 *  - engine.resume() 内部 claimRun 写 ownerInstanceId="engine-<pid>" + leaseUntil=now+24h；
 *  - JsonlPersistence.claimRun 判定 ② "leaseOwned" 只看租约时间戳、不看 owner 是否存活；
 *  - 结果：resume 成功一次后崩溃，24h 内任何再次 resume 都被旧租约拒绝（连续恢复必挂）。
 *
 * 本 adapter 不改 core：包装 JsonlPersistence，仅重写 claimRun——
 *  claim 被拒时读 manifest，若 ownerInstanceId 形如 engine-<pid> 且该 pid 已死，
 *  判定 owner 已亡、租约应视为过期：写入已过期哨兵 leaseUntil（不依赖实现支持删除字段），
 *  然后重试一次 claim。
 *
 * 这是在 Bridge 层验证 core 修复方向（"死亡 owner 视为过期"）的最小实现。
 * 其他格式的 ownerInstanceId（未来宿主自定义）一律不补偿、保守拒绝。
 */

import type {
  AppendEventsInput,
  ClaimRunInput,
  RunListItem,
  RunManifestOnDisk,
  SaveDecisionInput,
  TransitionRunInput,
  WorkflowEvent,
  WorkflowPersistence,
  JournalEntry,
} from "@pi-agentic-workflow/core";
import { isPidAlive } from "@pi-agentic-workflow/core";

/** engine-<pid> 形式的 ownerInstanceId（engine.ts resume 写入） */
const ENGINE_OWNER_RE = /^engine-(\d+)$/;

/** 过期哨兵：claimRun 判定 Date.parse(leaseUntil) > now 为 false，等效"无有效租约" */
const EXPIRED_LEASE = "1970-01-01T00:00:00.000Z";

function ownerPid(ownerInstanceId: string | undefined): number | null {
  if (!ownerInstanceId) return null;
  const match = ENGINE_OWNER_RE.exec(ownerInstanceId);
  return match ? Number.parseInt(match[1]!, 10) : null;
}

export class LeaseCompensatingPersistence implements WorkflowPersistence {
  constructor(private readonly inner: WorkflowPersistence) {}

  createRun(manifest: RunManifestOnDisk): Promise<void> {
    return this.inner.createRun(manifest);
  }
  getRun(runId: string): Promise<RunManifestOnDisk | null> {
    return this.inner.getRun(runId);
  }
  transitionRun(input: TransitionRunInput): Promise<RunManifestOnDisk> {
    return this.inner.transitionRun(input);
  }
  appendJournal(runId: string, entry: JournalEntry & { key: string }): Promise<void> {
    return this.inner.appendJournal(runId, entry);
  }
  loadJournal(runId: string): Promise<Map<string, JournalEntry & { key: string }>> {
    return this.inner.loadJournal(runId);
  }
  appendEvents(input: AppendEventsInput): Promise<WorkflowEvent[]> {
    return this.inner.appendEvents(input);
  }
  readEvents(runId: string, afterSequence?: number): Promise<WorkflowEvent[]> {
    return this.inner.readEvents(runId, afterSequence);
  }
  lastEventSequence(runId: string): Promise<number> {
    return this.inner.lastEventSequence(runId);
  }
  saveResult(runId: string, result: unknown): Promise<void> {
    return this.inner.saveResult(runId, result);
  }
  listRuns(): Promise<RunListItem[]> {
    return this.inner.listRuns();
  }
  readResult(runId: string): Promise<unknown | null> {
    return this.inner.readResult(runId);
  }
  saveDecision(input: SaveDecisionInput): Promise<void> {
    return this.inner.saveDecision(input);
  }

  async claimRun(input: ClaimRunInput): Promise<boolean> {
    const first = await this.inner.claimRun(input);
    if (first) return true;

    // claim 被拒：判定是"存活 owner 持有"还是"死亡 owner 残留租约"
    const manifest = await this.inner.getRun(input.runId);
    if (!manifest) return false;
    const pid = ownerPid(manifest.ownerInstanceId);
    if (pid === null || isPidAlive(pid)) return false; // 未知格式或 owner 真活着：不补偿

    // 死亡 owner 残留租约 → 过期化后重试一次（补偿动作自身参与竞争，失败即放弃）
    await this.inner.transitionRun({
      runId: input.runId,
      patch: { ownerInstanceId: manifest.ownerInstanceId, leaseUntil: EXPIRED_LEASE },
    });
    return this.inner.claimRun(input);
  }
}
