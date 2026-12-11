/**
 * approval.ts —— 审批决策的独立持久化（D 场景）
 *
 * 语义对齐 web-server CheckpointService：决策先于 signal 落盘、幂等（重复决策以首条为准）。
 * 与 pi-durable storage 是两套独立持久化——两者之间的崩溃窗口正是 D 场景要验的东西。
 *
 * 文件协议：<approvalDir>/<approvalId>.json
 *   { approvalId, decision: "approve"|"reject", decidedAt, decidedBy }
 * 决策文件存在即已持久化；写入用临时文件+rename 保证原子性。
 */

import fs from "node:fs";
import path from "node:path";

export interface ApprovalDecision {
  approvalId: string;
  decision: "approve" | "reject";
  decidedAt: string;
  decidedBy: string;
}

export function approvalPath(approvalDir: string, approvalId: string): string {
  return path.join(approvalDir, `${approvalId}.json`);
}

export function readApproval(approvalDir: string, approvalId: string): ApprovalDecision | null {
  const file = approvalPath(approvalDir, approvalId);
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as ApprovalDecision;
  } catch {
    return null;
  }
}

/** 幂等写入：已存在时不覆盖（重复决策不改变首条） */
export function writeApproval(approvalDir: string, decision: ApprovalDecision): boolean {
  const file = approvalPath(approvalDir, decision.approvalId);
  if (fs.existsSync(file)) return false;
  fs.mkdirSync(approvalDir, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(decision, null, 2), "utf-8");
  fs.renameSync(tmp, file);
  return true;
}
