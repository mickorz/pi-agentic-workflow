/** P0（2026-12-08 包化前置）：scriptDir 全局——canonicalPath 优先解析、嵌套各自正确、与 shared.cwd 语义边界
 *
 * 场景矩阵（评估文档 §5.5）：
 *   1) 根 workflow 绝对路径        → 正确获取目录（含 Windows 分隔符有效性）
 *   2) 根 workflow 相对路径        → 仍按 scriptPath 解析（不以 shared.cwd 为基准）
 *   3) cwd 与脚本目录不同          → scriptDir 不受影响；fileExists 仍以 shared.cwd 为基准
 *   4) 子 workflow 相对路径        → 子脚本自己的目录（非父目录、非 shared.cwd）
 *   5) 多层 workflow 嵌套          → 每层目录各自正确
 *   6) Windows 路径                → 分隔符正确（existsSync 实证）
 *   +) 无 scriptPath 兼容          → 退回 shared.cwd（纯脚本内容运行的旧行为）
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runWorkflow } from "@pi-agentic-workflow/core";
import { makeRunner } from "../helpers/fake-runner.js";

function withFixtures(fn: (dir: string) => Promise<void>) {
  return async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-wf-scriptdir-"));
    try {
      await fn(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

/** 与 canonicalWorkflowPath 同一套归一化（realpath + Windows 小写）——child scriptDir 断言用 */
function norm(p: string): string {
  let r = p;
  try {
    if (fs.existsSync(r)) r = fs.realpathSync.native(r);
  } catch {
    // 保留原路径（与 runtime 的 catch 行为一致）
  }
  if (process.platform === "win32") r = r.toLowerCase();
  return r;
}

const { runner } = makeRunner(async (prompt) => ({
  type: "text" as const,
  value: `echo:${prompt}`,
  sessionId: "s",
}));

const script = (name: string, body: string) =>
  `export const meta = { name: "${name}" }\nawait agent("probe")\n${body}`;

test("场景1+6：根 workflow 绝对路径——scriptDir = 脚本所在目录（含 Windows 分隔符有效性）", withFixtures(async (dir) => {
  const abs = path.join(dir, "root.js");
  fs.writeFileSync(abs, script("root_abs", "return scriptDir"));
  const r = await runWorkflow(fs.readFileSync(abs, "utf-8"), { agent: runner, scriptPath: abs });
  const dirResult = r.result as string;
  assert.equal(dirResult, path.dirname(abs));
  assert.ok(path.isAbsolute(dirResult), `scriptDir 应为绝对路径：${dirResult}`);
  assert.ok(fs.existsSync(dirResult), `scriptDir 应真实存在（Windows 反斜杠路径有效）：${dirResult}`);
}));

test("场景2：根 workflow 相对路径——scriptDir 仍按 scriptPath 解析", withFixtures(async (dir) => {
  const abs = path.join(dir, "root.js");
  fs.writeFileSync(abs, script("root_rel", "return scriptDir"));
  // 相对路径相对进程 cwd（与 path.resolve 基准一致；CLI/宿主侧总是传 resolve 后的路径）
  const rel = path.relative(process.cwd(), abs);
  const r = await runWorkflow(fs.readFileSync(abs, "utf-8"), {
    agent: runner,
    scriptPath: rel,
    cwd: dir,
  });
  assert.equal(r.result, path.dirname(path.resolve(rel)));
  // cwd 与脚本目录不同也不受影响（若以 shared.cwd 为基准会解析到 dir 本身）。
  // Windows 跨盘（repo E:/tmp C:）时 path.relative 返回绝对路径，负例失去意义——仅真相对路径时校验
  if (!path.isAbsolute(rel)) {
    assert.notEqual(r.result, path.resolve(dir));
  }
}));

test("场景3：cwd 与脚本目录不同——scriptDir 不受影响，fileExists 仍以 shared.cwd 为基准", withFixtures(async (dirA) => {
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "pi-wf-scriptdir-b-"));
  try {
    fs.writeFileSync(
      path.join(dirA, "root.js"),
      script("root_cwd", 'return { dir: scriptDir, marker: fileExists("marker.txt") }'),
    );
    // marker 只在 dirB（shared.cwd）——若 fileExists 改以 scriptDir 为基准则查 dirA 找不到
    fs.writeFileSync(path.join(dirB, "marker.txt"), "x");
    const r = await runWorkflow(fs.readFileSync(path.join(dirA, "root.js"), "utf-8"), {
      agent: runner,
      scriptPath: path.join(dirA, "root.js"),
      cwd: dirB,
    });
    const res = r.result as { dir: string; marker: boolean };
    assert.equal(res.dir, path.dirname(path.join(dirA, "root.js")));
    assert.equal(res.marker, true, "fileExists 语义应保持相对 shared.cwd（语义边界：不因 scriptDir 存在而改变）");
  } finally {
    fs.rmSync(dirB, { recursive: true, force: true });
  }
}));

test("场景4：子 workflow 相对路径——scriptDir 是子脚本自己的目录（非父目录、非 shared.cwd）", withFixtures(async (dirA) => {
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "pi-wf-scriptdir-b-"));
  try {
    fs.mkdirSync(path.join(dirA, "sub"), { recursive: true });
    fs.writeFileSync(
      path.join(dirA, "sub", "child.js"),
      script("child_dir", "return scriptDir"),
    );
    fs.writeFileSync(
      path.join(dirA, "root.js"),
      script("root_child", 'const c = await workflow("./sub/child.js")\nreturn { rootDir: scriptDir, childDir: c }'),
    );
    const r = await runWorkflow(fs.readFileSync(path.join(dirA, "root.js"), "utf-8"), {
      agent: runner,
      scriptPath: path.join(dirA, "root.js"),
      cwd: dirB,
    });
    const res = r.result as { rootDir: string; childDir: string };
    assert.equal(res.rootDir, path.dirname(path.join(dirA, "root.js")));
    // child 取子脚本自己的目录（canonicalPath 优先——相对 scriptPath 不以进程 cwd / shared.cwd 错位解析）
    assert.equal(res.childDir, norm(path.dirname(path.join(dirA, "sub", "child.js"))));
    assert.notEqual(res.childDir, norm(path.dirname(path.join(dirA, "root.js"))), "child 不应取父目录");
    assert.notEqual(res.childDir, norm(dirB), "child 不应取 shared.cwd");
  } finally {
    fs.rmSync(dirB, { recursive: true, force: true });
  }
}));

test("场景5：多层 workflow 嵌套——每层 scriptDir 各自正确", withFixtures(async (dir) => {
  fs.mkdirSync(path.join(dir, "sub", "deep"), { recursive: true });
  fs.writeFileSync(path.join(dir, "sub", "deep", "d2.js"), script("d2", "return scriptDir"));
  fs.writeFileSync(
    path.join(dir, "sub", "d1.js"),
    script("d1", 'const c = await workflow("./deep/d2.js")\nreturn { d1Dir: scriptDir, d2Dir: c }'),
  );
  fs.writeFileSync(
    path.join(dir, "d0.js"),
    script("d0", 'const c = await workflow("./sub/d1.js")\nreturn { d0Dir: scriptDir, child: c }'),
  );
  const r = await runWorkflow(fs.readFileSync(path.join(dir, "d0.js"), "utf-8"), {
    agent: runner,
    scriptPath: path.join(dir, "d0.js"),
  });
  const res = r.result as { d0Dir: string; child: { d1Dir: string; d2Dir: string } };
  assert.equal(res.d0Dir, path.dirname(path.join(dir, "d0.js")));
  assert.equal(res.child.d1Dir, norm(path.dirname(path.join(dir, "sub", "d1.js"))));
  assert.equal(res.child.d2Dir, norm(path.dirname(path.join(dir, "sub", "deep", "d2.js"))));
}));

test("兼容：无 scriptPath——scriptDir 退回 shared.cwd（纯脚本内容运行的旧行为）", withFixtures(async (dir) => {
  const body = script("root_compat", "return scriptDir");
  const r = await runWorkflow(body, { agent: runner, cwd: dir });
  assert.equal(r.result, dir);
}));
