/**
 * 事件发射器：sequence 单调分配 + 脱敏 + 大小限制
 */

import { randomUUID } from "node:crypto";
import { WORKFLOW_EVENT_SCHEMA_VERSION, type WorkflowEvent, type WorkflowEventType, type WorkflowEventSink } from "./types.js";
import { redactValue, truncateUtf8ByBytes } from "../runtime/agent-result.js";

/** 单事件 payload 的字节预算（防事件膨胀） */
const PAYLOAD_LIMIT_BYTES = 4096;

export interface EventEmitter {
  emit(type: WorkflowEventType, options?: { nodeId?: string; attempt?: number; payload?: unknown }): void;
  /** v3 9.2：等待已 emit 事件的异步 sink 全部落定（耐久点用；同步 sink 恒立即 resolve）。
   *  某个 sink 拒绝时 reject（落盘失败不得静默——事件流是 SSE/CLI 的真源） */
  flush(): Promise<void>;
}

export function createEventEmitter(runId: string, sink?: WorkflowEventSink, startSequence = 0): EventEmitter {
  let sequence = startSequence;
  // 串行写队列：保证 events.jsonl 的行序 == sequence 序（并行 agent 完成乱序 emit 时尤其关键）
  let writeQueue: Promise<void> = Promise.resolve();
  let writeError: unknown;
  return {
    emit(type, options = {}) {
      sequence += 1;
      const event: WorkflowEvent = {
        schemaVersion: WORKFLOW_EVENT_SCHEMA_VERSION,
        eventId: `${runId}:${sequence}`,
        runId,
        sequence,
        timestamp: new Date().toISOString(),
        type,
        ...(options.nodeId !== undefined ? { nodeId: options.nodeId } : {}),
        ...(options.attempt !== undefined ? { attempt: options.attempt } : {}),
        ...(options.payload !== undefined ? { payload: sanitizePayload(options.payload) } : {}),
      };
      if (!sink) return;
      // 同步 sink（原行为）：直接调用，异常照常抛出
      const returned = sink(event);
      if (returned === undefined) return;
      // 异步 sink：排队串行，首个错误被记住并由 flush() 抛出（避免 unhandledRejection）
      writeQueue = writeQueue
        .then(() => returned)
        .catch((error: unknown) => {
          if (writeError === undefined) writeError = error;
        });
    },
    async flush() {
      await writeQueue;
      if (writeError !== undefined) throw writeError;
    },
  };
}

/** 脱敏 + 4KB 截断（序列化失败退化为 String）；返回脱敏后的副本 */
function sanitizePayload(payload: unknown): unknown {
  try {
    const redacted = redactValue(payload);
    const serialized = JSON.stringify(redacted);
    if (serialized === undefined) return { preview: truncateUtf8ByBytes(String(payload), PAYLOAD_LIMIT_BYTES) };
    if (serialized.length <= PAYLOAD_LIMIT_BYTES) return redacted;
    return { preview: truncateUtf8ByBytes(serialized, PAYLOAD_LIMIT_BYTES) };
  } catch {
    return { preview: truncateUtf8ByBytes(String(payload), PAYLOAD_LIMIT_BYTES) };
  }
}

export { randomUUID };
