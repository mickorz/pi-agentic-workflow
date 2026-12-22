/**
 * Batch 0-A：core 零默认实现的注入守卫测试（v3 9.1/9.2）
 *
 *  - engine 缺 runner/runnerFactory → start 显式报错（不再兜底 PiAgentAdapter）
 *  - runWorkflow 缺 commandExecutor 且脚本调 command() → COMMAND_EXECUTOR_MISSING
 *  - 根层兼容：createPiWorkflowEngine 自动注入（engine 侧不再 import Pi）
 *  - core 源码零 Pi 依赖（grep 级断言）
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorkflowEngine } from "@pi-agentic-workflow/core";
import { JsonlPersistence } from "@pi-agentic-workflow/storage-jsonl";
import { runWorkflow } from "@pi-agentic-workflow/core";
import { makeRunner } from "../helpers/fake-runner.js";
import { WorkflowError, WorkflowErrorCode } from "@pi-agentic-workflow/core";

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "core-seams-"));

test("engine 缺 runner 且无 runnerFactory：start 显式报错（不静默兜底）", async () => {
  const base = tmpDir();
  const scriptPath = path.join(base, "wf.js");
  fs.writeFileSync(scriptPath, 'export const meta = { name: "seams" }\nreturn 1\n');
  const engine = createWorkflowEngine({ baseDir: base , persistence: new JsonlPersistence({ baseDir: base }) });
  await assert.rejects(
    () => engine.start({ scriptPath }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /必须注入 AgentSessionRunner/);
      return true;
    },
  );
});

test("runWorkflow 缺 commandExecutor：脚本调 command() 抛 COMMAND_EXECUTOR_MISSING", async () => {
  const { runner } = makeRunner(async () => ({ type: "text" as const, value: "v", sessionId: "s" }));
  await assert.rejects(
    () =>
      runWorkflow(
        'export const meta = { name: "no_cmd_exec" }\nconst r = await command({ executable: "node", args: ["-e", ""] })\nreturn r.exitCode',
        { agent: runner },
      ),
    (error: unknown) => {
      assert.ok(error instanceof WorkflowError);
      assert.equal(error.code, WorkflowErrorCode.COMMAND_EXECUTOR_MISSING);
      assert.equal(error.recoverable, false);
      return true;
    },
  );
});

test("core 包边界（Batch 1）：契约/编排模块零宿主层 import", () => {
  const root = path.resolve(import.meta.dirname, "../../../m-stack/packages/core/src");
  const hostMarkers = ['"../server/', '"../cli/', '"../dispatch/', '"../gateway/', '"../../src/server', '@earendil-works'];
  for (const rel of [
    "runtime/persistence-contract.ts",
    "runtime/command-executor.ts",
    "runtime/capabilities.ts",
    "runtime/workflow-runtime.ts",
    "runtime/vm.ts",
    "agent/session-runner.ts",
    "events/types.ts",
    "events/emitter.ts",
  ]) {
    const source = fs.readFileSync(path.join(root, rel), "utf8");
    // 只查 import/from 语句（注释提及依赖方向不算违反红线）
    const importLines = source.split("\n").filter((l) => l.includes("import") && l.includes("from"));
    for (const marker of hostMarkers) {
      assert.equal(
        importLines.some((l) => l.includes(marker)),
        false,
        `${rel} 不得引用宿主层（${marker}）`,
      );
    }
  }
});

test("core 源码零 Pi 依赖：engine/runtime 不 import adapters/pi", () => {
  // v3 验收：Pi 解耦 = core（engine + runtime）grep 零命中（core 源码 M3 起唯一维护源为 m-stack）
  const root = path.resolve(import.meta.dirname, "../../../m-stack/packages/core/src");
  for (const rel of ["engine.ts", "runtime/workflow-runtime.ts", "runtime/command-executor.ts"]) {
    const source = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(
      source.includes("adapters/pi"),
      false,
      `${rel} 不得引用 adapters/pi（core 与 Pi 解耦红线）`,
    );
  }
});
