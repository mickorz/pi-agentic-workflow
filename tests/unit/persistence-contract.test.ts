/**
 * WorkflowPersistence 契约测试（v3 9.2 / Batch 0-B，为 0-C 铺底）
 *
 * 同一套断言面向契约而非实现：未来 SQLite Adapter 复用本文件即可验证语义一致。
 * 覆盖：createRun/getRun、transitionRun CAS（STATUS / expectedNotTerminal / force）、
 * claimRun 占用判定、appendEvents 序列前置条件、journal/result/decision 读写。
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JsonlPersistence } from "../../src/persistence/jsonl-persistence.js";
import { PersistenceConflictError, type WorkflowPersistence } from "../../src/runtime/persistence-contract.js";

function makePersistence(): { p: WorkflowPersistence; base: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "persistence-contract-"));
  return { p: new JsonlPersistence({ baseDir: base }), base };
}

const manifest = (runId: string, status: string = "running") => ({
  runId,
  scriptPath: "/tmp/wf.js",
  scriptHash: "h".repeat(64),
  argsHash: null,
  cwd: "/tmp",
  status: status as never,
  pid: process.pid,
  meta: { name: "t" },
  createdAt: "2026-12-08T00:00:00.000Z",
  updatedAt: "2026-12-08T00:00:00.000Z",
});

const event = (runId: string, sequence: number) => ({
  schemaVersion: 1 as const,
  eventId: `${runId}:${sequence}`,
  runId,
  sequence,
  timestamp: "2026-12-08T00:00:00.000Z",
  type: "log.appended" as const,
});

test("createRun → getRun 往返；readResult 缺省 null", async () => {
  const { p } = makePersistence();
  await p.createRun(manifest("r1"));
  assert.equal((await p.getRun("r1"))?.status, "running");
  assert.equal(await p.readResult("r1"), null);
  assert.equal(await p.getRun("nope"), null);
});

test("transitionRun：expectedStatus 匹配则迁移；不匹配抛 STATUS conflict", async () => {
  const { p } = makePersistence();
  await p.createRun(manifest("r2"));
  const next = await p.transitionRun({ runId: "r2", expectedStatus: "running", patch: { status: "waiting_checkpoint" } });
  assert.equal(next.status, "waiting_checkpoint");
  await assert.rejects(
    () => p.transitionRun({ runId: "r2", expectedStatus: "running", patch: { status: "completed" } }),
    (e: unknown) => e instanceof PersistenceConflictError && e.kind === "STATUS" === true,
  );
});

test("transitionRun：expectedNotTerminal —— 中间态任意可写终态，已是终态则拒绝（终态不可逆）", async () => {
  const { p } = makePersistence();
  await p.createRun(manifest("r3"));
  await p.transitionRun({ runId: "r3", expectedStatus: "running", patch: { status: "waiting_checkpoint" } });
  // 不关心具体中间态：waiting_checkpoint 也能直接写终态（engine finalize 依赖此语义）
  await p.transitionRun({ runId: "r3", expectedNotTerminal: true, patch: { status: "failed", error: "x" } });
  assert.equal((await p.getRun("r3"))?.status, "failed");
  await assert.rejects(
    () => p.transitionRun({ runId: "r3", expectedNotTerminal: true, patch: { status: "completed" } }),
    (e: unknown) => e instanceof PersistenceConflictError === true,
  );
  assert.equal((await p.getRun("r3"))?.status, "failed", "终态未被回翻");
});

test("transitionRun：force 是终态→running 显式恢复的合法通道（仅 resume 使用）", async () => {
  const { p } = makePersistence();
  await p.createRun(manifest("r4", "interrupted"));
  const revived = await p.transitionRun({
    runId: "r4",
    expectedStatus: "interrupted",
    patch: { status: "running" },
    force: true,
  });
  assert.equal(revived.status, "running");
});

test("claimRun：status=running 且 pid 存活 → 不可认领；非 running 态可认领并写入 owner/lease", async () => {
  const { p } = makePersistence();
  await p.createRun(manifest("r5", "running"));
  assert.equal(await p.claimRun({ runId: "r5", ownerInstanceId: "w1", leaseUntil: "2099-01-01T00:00:00.000Z" }), false);
  // waiting_checkpoint：进程仍存活但 run 未被占用（in-process 引擎 resume 的真实场景）
  await p.createRun(manifest("r6", "waiting_checkpoint"));
  assert.equal(await p.claimRun({ runId: "r6", ownerInstanceId: "w2", leaseUntil: "2099-01-01T00:00:00.000Z" }), true);
  const m = await p.getRun("r6");
  assert.equal(m?.ownerInstanceId, "w2");
  assert.equal(await p.claimRun({ runId: "nope", ownerInstanceId: "w", leaseUntil: "" }), false);
});

test("appendEvents：expectedLastSequence 不匹配抛 SEQUENCE conflict；匹配则追加并可游标续读", async () => {
  const { p } = makePersistence();
  await p.createRun(manifest("r7"));
  assert.equal(await p.lastEventSequence("r7"), 0);
  await p.appendEvents({ runId: "r7", events: [event("r7", 1), event("r7", 2)], expectedLastSequence: 0 });
  await assert.rejects(
    () => p.appendEvents({ runId: "r7", events: [event("r7", 3)], expectedLastSequence: 0 }),
    (e: unknown) => e instanceof PersistenceConflictError && e.kind === "SEQUENCE" === true,
  );
  assert.equal(await p.lastEventSequence("r7"), 2, "冲突写入未落盘");
  await p.appendEvents({ runId: "r7", events: [event("r7", 3)], expectedLastSequence: 2 });
  assert.deepEqual((await p.readEvents("r7", 1)).map((e) => e.sequence), [2, 3]);
});

test("journal：appendJournal → loadJournal 按 key 索引；saveResult/readResult 往返；saveDecision 落盘", async () => {
  const { p, base } = makePersistence();
  await p.createRun(manifest("r8"));
  await p.appendJournal("r8", { key: "r8:0", hash: "a", result: { ok: 1 } });
  await p.appendJournal("r8", { key: "r8:1", hash: "b", result: "x" });
  const j = await p.loadJournal("r8");
  assert.equal(j.size, 2);
  assert.deepEqual(j.get("r8:0")?.result, { ok: 1 });

  await p.saveResult("r8", { done: true });
  assert.deepEqual(await p.readResult("r8"), { done: true });

  await p.saveDecision({
    runId: "r8",
    record: { kind: "decision", checkpointId: "c1", decision: "approve", decidedAt: "2026-12-08T00:00:00.000Z", decidedBy: "local-user", version: 1 },
  });
  const cpFile = path.join(base, ".pi-workflows", "runs", "r8", "checkpoints.jsonl");
  assert.equal(JSON.parse(fs.readFileSync(cpFile, "utf-8").trim()).checkpointId, "c1");

  assert.equal((await p.listRuns()).length, 1);
});

test("异步化纪律：handle.result resolve 的瞬间，终态/journal/result/事件已全部落盘（无延迟写入窗口）", async () => {
  // v3 9.2 核心保证——落盘不能挂在 result 之后的副链上（否则调用方 await 后读快照会读到 running）
  const { createWorkflowEngine } = await import("../../src/engine.js");
  const { nodeSpawnCommandExecutor } = await import("../../src/adapters/node/node-spawn-command-executor.js");
  const { makeRunner } = await import("../helpers/fake-runner.js");
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "persistence-durability-"));
  const scriptPath = path.join(base, "wf.js");
  fs.writeFileSync(
    scriptPath,
    'export const meta = { name: "dur" }\n' +
      'const a = await command({ executable: "node", args: ["-e", "console.log(1)"] })\n' +
      'const b = await command({ executable: "node", args: ["-e", "console.log(2)"] })\n' +
      "return { a: a.exitCode, b: b.exitCode }\n",
  );
  const engine = createWorkflowEngine({
    baseDir: base,
    runner: makeRunner(async () => ({ type: "text" as const, value: "v", sessionId: "s" })).runner,
    commandExecutor: nodeSpawnCommandExecutor,
  });
  const handle = await engine.start({ scriptPath, cwd: base });
  await handle.result; // 关键：此刻检查磁盘，不再额外等待
  const dir = path.join(base, ".pi-workflows", "runs", handle.runId);
  const m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf-8")) as { status: string };
  const journalLines = fs.readFileSync(path.join(dir, "journal.jsonl"), "utf-8").trim().split("\n");
  const types = fs.readFileSync(path.join(dir, "events.jsonl"), "utf-8").trim().split("\n").map((l) => (JSON.parse(l) as { type: string }).type);
  assert.equal(m.status, "completed");
  assert.equal(journalLines.length, 2, "两个 command 节点的 journal 均已落盘");
  assert.equal(fs.existsSync(path.join(dir, "result.json")), true);
  assert.equal(types[types.length - 1], "run.completed", "终态事件已落盘且为最后一条");
});
