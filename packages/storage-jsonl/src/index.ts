/**
 * @pi-agentic-workflow/storage-jsonl —— core 持久化契约的 JSONL 文件实现
 *
 * 归属（v3 第十章）："Adapter 负责提供能力"——本包是介质实现，core 只含契约。
 * 换介质（SQLite 等）= 实现 core WorkflowPersistence 12 方法 + 跑同一契约 suite，宿主代码零改动。
 *
 * 内容：
 *  - JsonlPersistence：WorkflowPersistence 12 方法（CAS / claimRun 租约 / SEQUENCE 前置条件全语义）
 *  - journal 读写（append-only JSONL，损坏行跳过）
 *  - events jsonl sink（append + 游标读取）
 */

export { JsonlPersistence } from "./jsonl-persistence.js"
export type { JsonlPersistenceOptions } from "./jsonl-persistence.js"
export {
  loadJournal,
  appendJournalEntry,
  journalPath,
  type Journal,
  type JournalEntry,
} from "./journal.js"
export {
  eventsPath,
  appendEvent,
  readEvents,
  validateEventSequence,
  lastEventSequence,
  type EventsReadResult,
} from "./jsonl-sink.js"
