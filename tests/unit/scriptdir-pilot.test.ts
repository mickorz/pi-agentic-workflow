/** P1（2026-12-08 包化试点）：idea_article_start 全链 cwd 无关性验证
 *
 * 试点脚本已改 scriptDir 自定位后端（IDEA_FILES = scriptDir + '/draft_manager/idea_files.py'），
 * 本用例把进程 cwd 与 run shared.cwd 都切到临时目录（远离仓库根）跑真实全链：
 * 脚本登记、Python 后端执行、vault 落盘均不得依赖"run 在仓库根起"这一旧假设。
 * 这是包化（git mv 到 packages/wx-article）后零改动的行为前置证明。
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runWorkflow } from "@pi-agentic-workflow/core";
import { nodeSpawnCommandExecutor } from "../../src/adapters/node/node-spawn-command-executor.js";
import { makeRunner } from "../helpers/fake-runner.js";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const START_SCRIPT = "dev-examples/wx-article/scripts/idea_article_start.js";

const CANDIDATES = [
  { label: "A", 标题: "甲方向", 目标读者: "读者甲", 核心观点: "观点甲", 读者收益: "收益甲", 写作角度: "角度甲" },
  { label: "B", 标题: "乙方向", 目标读者: "读者乙", 核心观点: "观点乙", 读者收益: "收益乙", 写作角度: "角度乙" },
  { label: "C", 标题: "丙方向", 目标读者: "读者丙", 核心观点: "观点丙", 读者收益: "收益丙", 写作角度: "角度丙" },
];

test("cwd 无关性：进程 cwd 与 shared.cwd 均为临时目录，全链仍跑通（scriptDir 自定位）", async () => {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), "scriptdir-pilot-"));
  const ideaRoot = path.join(vault, "60_Workspace", "写作", "灵感");
  fs.mkdirSync(ideaRoot, { recursive: true }); // 后端约定：灵感根目录须已存在（同 idea-article.test.ts）
  const runCwd = fs.mkdtempSync(path.join(os.tmpdir(), "scriptdir-pilot-cwd-"));
  const prevCwd = process.cwd();
  const prevEnv = process.env.OBSIDIAN_VAULT_ROOT;
  process.env.OBSIDIAN_VAULT_ROOT = vault; // command() 子进程继承 process.env → idea_files.py 配置链 env 通道
  try {
    process.chdir(runCwd); // 进程 cwd 远离仓库根
    const runner = makeRunner(async (_prompt, options) => {
      const label = options?.label ?? "";
      if (label === "选题分析") {
        return { type: "structured" as const, value: { candidates: CANDIDATES, suggestion: "推荐 A", questions: [] }, sessionId: "pilot" };
      }
      if (label === "启动播报") {
        return { type: "structured" as const, value: { message: "已创建任务" }, sessionId: "pilot" };
      }
      throw new Error("unexpected agent label: " + label);
    }).runner;

    const script = fs.readFileSync(path.join(repoRoot, START_SCRIPT), "utf-8");
    const result = await runWorkflow(script, {
      agent: runner,
      commandExecutor: nodeSpawnCommandExecutor,
      cwd: runCwd, // shared.cwd 也远离仓库根
      scriptPath: path.join(repoRoot, START_SCRIPT), // 脚本身份（生产链 CLI/engine 均传）
      args: { content: "cwd 无关性试点：灵感原文", title: "cwd无关试点", message_id: "scriptdir-pilot-0001" },
    });
    const r = JSON.parse(JSON.stringify(result.result)) as { ok: boolean; dir: string; message: string };
    assert.equal(r.ok, true, JSON.stringify(r));
    const dir = path.join(vault, "60_Workspace", "写作", "灵感", "cwd无关试点");
    assert.ok(fs.existsSync(path.join(dir, "1-idea.md")), "1-idea.md 应落盘（Python 后端经 scriptDir 绝对路径执行成功）");
    assert.ok(fs.existsSync(path.join(dir, "2-topic.md")), "2-topic.md 应落盘");
  } finally {
    process.chdir(prevCwd);
    if (prevEnv === undefined) delete process.env.OBSIDIAN_VAULT_ROOT;
    else process.env.OBSIDIAN_VAULT_ROOT = prevEnv;
    fs.rmSync(vault, { recursive: true, force: true });
    fs.rmSync(runCwd, { recursive: true, force: true });
  }
});
