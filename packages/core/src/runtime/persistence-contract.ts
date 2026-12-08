/**
 * WorkflowPersistence —— 持久化契约（v3 调研 9.2，Batch 0-B）
 *
 * core 只定义契约；实现由宿主注入（第一个 Adapter = JsonlPersistence，包装现有文件实现）。
 *
 * 设计要点（相对 v2 草案的落地取舍）：
 *  - transitionRun：CAS 语义显式化——expectedStatus 不匹配抛 PERSISTENCE_CONFLICT（现状
 *    updateManifest 是"终态静默丢弃 status"，契约层改为显式拒绝，调用方按需 catch）。
 *  - claimRun：Worker 租约——仅当 run 可认领（无 owner 或租约过期）时写入宿主元数据；
 *    JSONL 单机实现 = "pid 存活即不可认领"（与现状 isPidAlive 语义等价）。
 *  - appendEvents：expectedLastSequence 前置条件——并发写者检测；单写者宿主传当前值恒过。
 *  - 异步纪律：全部方法 Promise；engine 在"节点成功 → await appendJournal 落盘 → 才继续"。
 *
 * RunManifest 的 version/lease 字段：v3 9.3 定案 Batch 0 不拆记录，但契约需要 CAS 锚点——
 * 新增可选 version（JSONL 实现 = updatedAt 单调戳）与 leaseUntil；旧 manifest 缺省兼容读。
 */

import type { JournalEntry } from "./types.js";
import type { RunManifest, RunManifestOnDisk, RunListItem } from "../persistence/run-store.js";
import type { WorkflowEvent } from "../events/types.js";

/** CAS/租约/序列前置条件不满足（调用方据此判定并发写者或状态竞争） */
export class PersistenceConflictError extends Error {
  readonly kind: "STATUS" | "VERSION" | "LEASE" | "SEQUENCE";
  constructor(kind: "STATUS" | "VERSION" | "LEASE" | "SEQUENCE", message: string) {
    super(message);
    super.name = "PersistenceConflictError";
    this.kind = kind;
  }
}

export interface TransitionRunInput {
  runId: string;
  /** 期望当前状态；不匹配抛 STATUS conflict（与 expectedNotTerminal 二选一） */
  expectedStatus?: RunManifest["status"];
  /** 期望当前不是终态（终态集合 = completed/failed/cancelled/interrupted）；适合“写终态”这类不关心中间态的迁移 */
  expectedNotTerminal?: boolean;
  /** 期望当前版本（JSONL 实现 = updatedAt）；不匹配抛 VERSION conflict。缺省不校验 */
  expectedVersion?: string;
  patch: Partial<RunManifestOnDisk>;
  /** 显式恢复（终态 → running 的合法迁移）：绕过实现的终态不可逆守卫。仅 resume 路径使用 */
  force?: boolean;
}

export interface ClaimRunInput {
  runId: string;
  ownerInstanceId: string;
  /** 租约截止 ISO 时间；过期后可被再认领 */
  leaseUntil: string;
}

export interface AppendEventsInput {
  runId: string;
  events: WorkflowEvent[];
  /** 期望的当前最大序号；不匹配抛 SEQUENCE conflict。缺省不校验 */
  expectedLastSequence?: number;
}

/** checkpoint 决策记录（事务边界：决策写入与 run 状态更新须由实现保证一致；结构对齐 CheckpointService.decide 的 decision 行） */
export interface SaveDecisionInput {
  runId: string;
  record: {
    kind: "decision";
    checkpointId: string;
    decision: "approve" | "reject";
    decidedAt: string;
    decidedBy: string;
    version: number;
  };
}

export interface WorkflowPersistence {
  createRun(manifest: RunManifestOnDisk): Promise<void>;
  getRun(runId: string): Promise<RunManifestOnDisk | null>;
  /** 条件状态迁移（CAS）；patch 可含宿主元数据（pid/ownerInstanceId/leaseUntil） */
  transitionRun(input: TransitionRunInput): Promise<RunManifest>;
  /** Worker 租约认领；false = 已被存活 owner 持有 */
  claimRun(input: ClaimRunInput): Promise<boolean>;
  appendJournal(runId: string, entry: JournalEntry & { key: string }): Promise<void>;
  loadJournal(runId: string): Promise<Map<string, JournalEntry & { key: string }>>;
  appendEvents(input: AppendEventsInput): Promise<WorkflowEvent[]>;
  readEvents(runId: string, afterSequence?: number): Promise<WorkflowEvent[]>;
  lastEventSequence(runId: string): Promise<number>;
  saveResult(runId: string, result: unknown): Promise<void>;
  listRuns(): Promise<RunListItem[]>;
  /** 读结果（engine.getRun 用） */
  readResult(runId: string): Promise<unknown | null>;
  /** checkpoint 决策落盘（v3 9.2 事务边界：与 run 状态更新同一事务边界由实现保证） */
  saveDecision(input: SaveDecisionInput): Promise<void>;
}

/** 背压等待：直到队列清空（engine 在 result 落定后调用，保证事件全量落盘） */
export interface FlushAware {
  flush(): Promise<void>;
}
