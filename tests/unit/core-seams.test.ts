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
import { createWorkflowEngine } from "../../src/engine.js";
import { runWorkflow } from "../../src/runtime/workflow-runtime.js";
import { makeRunner } from "../helpers/fake-runner.js";
import { WorkflowError, WorkflowErrorCode } from "../../src/runtime/errors.js";

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "core-seams-"));

test("engine 缺 runner 且无 runnerFactory：start 显式报错（不静默兜底）", async () => {
  const base = tmpDir();
  const scriptPath = path.join(base, "wf.js");
  fs.writeFileSync(scriptPath, 'export const meta = { name: "seams" }\nreturn 1\n');
  const engine = createWorkflowEngine({ baseDir: base });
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

test("core 源码零 Pi 依赖：engine/runtime 不 import adapters/pi", () => {
  // v3 验收：Pi 解耦 = core（engine + runtime）grep 零命中
  const root = path.resolve(import.meta.dirname, "../../src");
  for (const rel of ["engine.ts", "runtime/workflow-runtime.ts", "runtime/command-executor.ts"]) {
    const source = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(
      source.includes("adapters/pi"),
      false,
      `${rel} 不得引用 adapters/pi（core 与 Pi 解耦红线）`,
    );
  }
});
