/**
 * WorkflowPersistence 契约 suite 工厂（v3 9.2 / Batch 0-C）
 *
 * 面向契约而非实现：任何 WorkflowPersistence 实现（JSONL / SQLite / 未来后端）传入
 * `runPersistenceContractSuite({ name, make })` 即可验证语义一致——实现之间唯一的差异
 * 应该是存储介质，不是行为。
 *
 * 用法（新 Adapter 的测试文件内）：
 * ```ts
 * import { runPersistenceContractSuite } from "./persistence-contract-suite.js";
 * runPersistenceContractSuite({
 *   name: "SqlitePersistence",
 *   make: () => ({ p: new SqlitePersistence({ file: tmpSqlite() }), cleanup: () => {} }),
 * });
 * ```
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PersistenceConflictError, type WorkflowPersistence } from "@pi-agentic-workflow/core";
import { spawnSync } from "node:child_process";

export interface ContractSuiteContext {
  p: WorkflowPersistence;
  /** suite 结束后释放资源（JSONL 删临时目录；SQLite 关连接+删文件） */
  cleanup(): void;
}

export interface ContractSuiteOptions {
  /** suite 名称前缀（如 "JsonlPersistence"），测试标题为 `[<name>] ...` */
  name: string;
  /** 每条测试一个全新实例（隔离状态） */
  make(): ContractSuiteContext | Promise<ContractSuiteContext>;
}

/**
 * 取一个确认死亡的 pid（spawn 即退子进程并用与 isPidAlive 同一语义验证）；
 * 高 pid 重用率环境下"刚死的 pid"可能立即被新进程占用，验证不通过则换下一个。
 */
function findDeadPid(): number {
  for (let i = 0; i < 10; i++) {
    const dead = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
    const pid = dead.pid!;
    if (!pid || pid <= 0) continue;
    try {
      process.kill(pid, 0);
      continue; // 已被重用（kill 成功=活），换下一个
    } catch {
      return pid;
    }
  }
  throw new Error("找不到稳定死亡的 pid（重试 10 次）");
}

export function runPersistenceContractSuite(options: ContractSuiteOptions): void {
  const { name, make } = options;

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

  test(`[${name}] createRun → getRun 往返；readResult 缺省 null`, async () => {
    const { p, cleanup } = await make();
    try {
      await p.createRun(manifest("r1"));
      assert.equal((await p.getRun("r1"))?.status, "running");
      assert.equal(await p.readResult("r1"), null);
      assert.equal(await p.getRun("nope"), null);
    } finally {
      cleanup();
    }
  });

  test(`[${name}] transitionRun：expectedStatus 匹配则迁移；不匹配抛 STATUS conflict`, async () => {
    const { p, cleanup } = await make();
    try {
      await p.createRun(manifest("r2"));
      const next = await p.transitionRun({ runId: "r2", expectedStatus: "running", patch: { status: "waiting_checkpoint" } });
      assert.equal(next.status, "waiting_checkpoint");
      await assert.rejects(
        () => p.transitionRun({ runId: "r2", expectedStatus: "running", patch: { status: "completed" } }),
        (e: unknown) => e instanceof PersistenceConflictError && e.kind === "STATUS" === true,
      );
    } finally {
      cleanup();
    }
  });

  test(`[${name}] transitionRun：expectedNotTerminal —— 中间态任意可写终态，已是终态则拒绝（终态不可逆）`, async () => {
    const { p, cleanup } = await make();
    try {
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
    } finally {
      cleanup();
    }
  });

  test(`[${name}] transitionRun：force 是终态→running 显式恢复的合法通道（仅 resume 使用）`, async () => {
    const { p, cleanup } = await make();
    try {
      await p.createRun(manifest("r4", "interrupted"));
      const revived = await p.transitionRun({
        runId: "r4",
        expectedStatus: "interrupted",
        patch: { status: "running" },
        force: true,
      });
      assert.equal(revived.status, "running");
    } finally {
      cleanup();
    }
  });

  test(`[${name}] claimRun：status=running 且 pid 存活 → 不可认领；非 running 态可认领并写入 owner/lease`, async () => {
    const { p, cleanup } = await make();
    try {
      await p.createRun(manifest("r5", "running"));
      assert.equal(await p.claimRun({ runId: "r5", ownerInstanceId: "w1", leaseUntil: "2099-01-01T00:00:00.000Z" }), false);
      // waiting_checkpoint：进程仍存活但 run 未被占用（in-process 引擎 resume 的真实场景）
      await p.createRun(manifest("r6", "waiting_checkpoint"));
      assert.equal(await p.claimRun({ runId: "r6", ownerInstanceId: "w2", leaseUntil: "2099-01-01T00:00:00.000Z" }), true);
      const m = await p.getRun("r6");
      assert.equal(m?.ownerInstanceId, "w2");
      assert.equal(await p.claimRun({ runId: "nope", ownerInstanceId: "w", leaseUntil: "" }), false);
    } finally {
      cleanup();
    }
  });

  test(`[${name}] appendEvents：expectedLastSequence 不匹配抛 SEQUENCE conflict；匹配则追加并可游标续读`, async () => {
    const { p, cleanup } = await make();
    try {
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
    } finally {
      cleanup();
    }
  });

  test(`[${name}] journal / result / decision 读写`, async () => {
    const { p, cleanup } = await make();
    try {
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
      assert.equal((await p.listRuns()).length, 1);
    } finally {
      cleanup();
    }
  });

  test(`[${name}] 多写者：双 writer SEQUENCE 竞争——迟到的 expectedLastSequence 被拒，不产生分叉`, async () => {
    const { p, cleanup } = await make();
    try {
      await p.createRun(manifest("m1"));
      // writer A 抢先写了 seq 1-2；writer B 基于"末序号还是 0"的旧认知提交 → 必须被拒
      await p.appendEvents({ runId: "m1", events: [event("m1", 1), event("m1", 2)] });
      await assert.rejects(
        () => p.appendEvents({ runId: "m1", events: [event("m1", 3)], expectedLastSequence: 0 }),
        (e: unknown) => e instanceof PersistenceConflictError && e.kind === "SEQUENCE" === true,
      );
      // B 重读真实末序号后按序追加：事件流无分叉、无缺口
      const actual = await p.lastEventSequence("m1");
      await p.appendEvents({ runId: "m1", events: [event("m1", actual + 1)] });
      assert.deepEqual((await p.readEvents("m1")).map((e) => e.sequence), [1, 2, 3]);
    } finally {
      cleanup();
    }
  });

  test(`[${name}] 多写者：终态不可逆——迟到 writer 不能把 completed 回翻（IPC 双写竞态回归）`, async () => {
    const { p, cleanup } = await make();
    try {
      await p.createRun(manifest("m2"));
      await p.transitionRun({ runId: "m2", expectedNotTerminal: true, patch: { status: "completed" } });
      // 迟到的失败写入（expectedNotTerminal）必须被拒且不留痕
      await assert.rejects(
        () => p.transitionRun({ runId: "m2", expectedNotTerminal: true, patch: { status: "failed", error: "late" } }),
        (e: unknown) => e instanceof PersistenceConflictError === true,
      );
      const m = await p.getRun("m2");
      assert.equal(m?.status, "completed");
      assert.equal(m?.error, undefined, "迟到写入的 error 字段也不得落盘");
    } finally {
      cleanup();
    }
  });

  test(`[${name}] 多写者：claimRun 互斥——两个 Worker 竞争同一 run，只有一个成功`, async () => {
    const { p, cleanup } = await make();
    try {
      await p.createRun(manifest("m3", "interrupted"));
      const [w1, w2] = await Promise.all([
        p.claimRun({ runId: "m3", ownerInstanceId: "worker-1", leaseUntil: "2099-01-01T00:00:00.000Z" }),
        p.claimRun({ runId: "m3", ownerInstanceId: "worker-2", leaseUntil: "2099-01-01T00:00:00.000Z" }),
      ]);
      assert.notEqual(w1, w2, "两个 Worker 不得同时认领成功");
      const owner = (await p.getRun("m3"))?.ownerInstanceId;
      assert.ok(owner === "worker-1" || owner === "worker-2", `owner 必须是竞争者之一，实际 ${owner}`);
    } finally {
      cleanup();
    }
  });

  // 2026-12-11 租约假锁修复：死亡 owner（engine-<pid> 格式）的未过期残留租约不再阻塞接管。
  // 背景：engine.resume 写 24h 租约后进程崩溃，租约期内任何 resume 被拒（连续恢复必挂，POC B-plain 复现）。
  test(`[${name}] 死亡 owner 的未过期残留租约可被接管（假锁修复）`, async () => {
    const { p, cleanup } = await make();
    try {
      const deadPid = findDeadPid();
      await p.createRun(manifest("dead1", "interrupted"));
      await p.transitionRun({
        runId: "dead1",
        patch: { ownerInstanceId: `engine-${deadPid}`, leaseUntil: "2099-01-01T00:00:00.000Z" },
      });
      assert.equal(
        await p.claimRun({ runId: "dead1", ownerInstanceId: `engine-${process.pid}`, leaseUntil: "2099-01-01T00:00:00.000Z" }),
        true,
        "死亡 owner 的残留租约不得阻塞接管",
      );
    } finally {
      cleanup();
    }
  });

  test(`[${name}] 活 owner（engine-<存活pid>）+ 未过期租约 → 拒绝认领`, async () => {
    const { p, cleanup } = await make();
    try {
      await p.createRun(manifest("alive1", "interrupted"));
      await p.transitionRun({
        runId: "alive1",
        patch: { ownerInstanceId: `engine-${process.pid}`, leaseUntil: "2099-01-01T00:00:00.000Z" },
      });
      assert.equal(
        await p.claimRun({ runId: "alive1", ownerInstanceId: "someone-else", leaseUntil: "2099-01-01T00:00:00.000Z" }),
        false,
        "存活 owner 持有期间必须拒绝",
      );
      // 非 engine-<pid> 格式的自定义 owner：保守视为存活（行为同修复前）
      await p.createRun(manifest("alive2", "interrupted"));
      await p.transitionRun({
        runId: "alive2",
        patch: { ownerInstanceId: "custom-owner-x", leaseUntil: "2099-01-01T00:00:00.000Z" },
      });
      assert.equal(
        await p.claimRun({ runId: "alive2", ownerInstanceId: "someone-else", leaseUntil: "2099-01-01T00:00:00.000Z" }),
        false,
        "未知格式 owner 保守视为存活",
      );
    } finally {
      cleanup();
    }
  });

  test(`[${name}] 死亡 owner 接管互斥——两个恢复者竞争同一残留租约，恰好一个成功`, async () => {
    const { p, cleanup } = await make();
    try {
      const deadPid = findDeadPid();
      await p.createRun(manifest("dead2", "interrupted"));
      await p.transitionRun({
        runId: "dead2",
        patch: { ownerInstanceId: `engine-${deadPid}`, leaseUntil: "2099-01-01T00:00:00.000Z" },
      });
      const [r1, r2] = await Promise.all([
        p.claimRun({ runId: "dead2", ownerInstanceId: "recovery-1", leaseUntil: "2099-01-01T00:00:00.000Z" }),
        p.claimRun({ runId: "dead2", ownerInstanceId: "recovery-2", leaseUntil: "2099-01-01T00:00:00.000Z" }),
      ]);
      assert.notEqual(r1, r2, "两个恢复者不得同时接管成功");
      const owner = (await p.getRun("dead2"))?.ownerInstanceId;
      assert.ok(owner === "recovery-1" || owner === "recovery-2", `owner 必须是接管者之一，实际 ${owner}`);
    } finally {
      cleanup();
    }
  });
}
