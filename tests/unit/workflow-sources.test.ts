/** P1.5（2026-12-08）：WorkflowRegistry.loadFromSources 多来源加载语义
 *
 * 覆盖：
 *  1) 生产默认源（DEFAULT_WORKFLOW_SOURCES）真仓加载：26 条、各源 sourceRoot/sourceId 注入、脚本路径可解析
 *  2) 跨源重复 ID：先注册者胜 + issues 记录
 *  3) 安全边界：registry JSON 内自声明 sourceRoot/sourceId 一律被宿主注入值覆盖（白名单根不归 JSON 管）
 *  4) registry 文件缺失：该源条目为 0 + issue 提示，不炸整体
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WorkflowRegistry } from "../../src/dispatch/registry.js";
import { DEFAULT_WORKFLOW_SOURCES } from "../../src/dispatch/workflow-sources.js";

const repoRoot = path.resolve(import.meta.dirname, "../..");

test("生产默认源真仓加载：26 条（wx-article 22 + videodigest 1 + sandbox 3），sourceRoot/sourceId 注入且脚本可解析", () => {
  const { registry, issues } = WorkflowRegistry.loadFromSources(
    DEFAULT_WORKFLOW_SOURCES.map((s) => ({ ...s, root: path.join(repoRoot, s.root) })),
  );
  assert.deepEqual(issues, [], `无坏条目：${issues.join("; ")}`);
  const rows = registry.all(false);
  assert.equal(rows.length, 26, `总条目 26：实际 ${rows.length}`);
  for (const source of DEFAULT_WORKFLOW_SOURCES) {
    const count = rows.filter((r) => r.sourceId === source.id).length;
    assert.equal(count, source.id === "wx-article" ? 22 : source.id === "videodigest" ? 1 : 3, `源 ${source.id} 条目数`);
  }
  // 每条：sourceRoot = 源根绝对路径 + scriptPath 在该根下真实存在（白名单根语义）
  for (const r of rows) {
    assert.ok(r.sourceRoot, `${r.workflowId}: sourceRoot 注入`);
    const root =
      r.sourceId === "wx-article" ? path.join(repoRoot, "packages/wx-article") :
      r.sourceId === "videodigest" ? path.join(repoRoot, "packages/videodigest") :
      path.join(repoRoot, "dev-examples");
    assert.equal(r.sourceRoot, root);
    assert.ok(fs.existsSync(path.join(r.sourceRoot!, r.scriptPath)), `${r.workflowId}: ${r.scriptPath} 落盘存在`);
  }
});

test("跨源重复 ID：先注册者胜，后到者拒入并记 issue", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wf-sources-"));
  try {
    fs.mkdirSync(path.join(dir, "a"), { recursive: true });
    fs.mkdirSync(path.join(dir, "b"), { recursive: true });
    const entry = (id: string, file: string) => ({
      workflowId: id, scriptPath: file, name: id, description: "d",
      argsSchema: { type: "object" }, riskLevel: "read-only" as const, enabled: true, keywords: ["k"],
    });
    fs.writeFileSync(path.join(dir, "a", "registry.json"), JSON.stringify([entry("dup", "one.js")]));
    fs.writeFileSync(path.join(dir, "b", "registry.json"), JSON.stringify([entry("dup", "two.js")]));
    fs.writeFileSync(path.join(dir, "a", "one.js"), "");
    fs.writeFileSync(path.join(dir, "b", "two.js"), "");
    const { registry, issues } = WorkflowRegistry.loadFromSources([
      { id: "a", root: path.join(dir, "a"), registry: "registry.json" },
      { id: "b", root: path.join(dir, "b"), registry: "registry.json" },
    ]);
    assert.equal(registry.all(false).length, 1, "先注册者胜");
    assert.equal(registry.get("dup")!.scriptPath, "one.js");
    assert.ok(issues.some((i) => i.includes("重复注册") && i.includes("source=b")), `issue 含来源标识：${issues.join(";")}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("安全边界：JSON 自声明 sourceRoot/sourceId 被宿主注入值覆盖", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wf-sources-sec-"));
  try {
    const realRoot = path.join(dir, "real");
    fs.mkdirSync(realRoot, { recursive: true });
    fs.writeFileSync(path.join(realRoot, "x.js"), "");
    // JSON 里伪造 sourceRoot 指向别的目录 + 伪造 sourceId
    fs.writeFileSync(
      path.join(realRoot, "registry.json"),
      JSON.stringify([{
        workflowId: "evil", scriptPath: "x.js", name: "e", description: "d",
        argsSchema: { type: "object" }, riskLevel: "read-only", enabled: true, keywords: [],
        sourceRoot: "/etc", sourceId: "forged",
      }]),
    );
    const { registry, issues } = WorkflowRegistry.loadFromSources([{ id: "host", root: realRoot, registry: "registry.json" }]);
    assert.deepEqual(issues, []);
    const reg = registry.get("evil")!;
    assert.equal(reg.sourceRoot, realRoot, "sourceRoot 强制为宿主解析根（非 /etc）");
    assert.equal(reg.sourceId, "host", "sourceId 强制为宿主声明值");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("registry 文件缺失：该源零条目 + issue，不炸整体", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wf-sources-miss-"));
  try {
    const a = path.join(dir, "a");
    fs.mkdirSync(a, { recursive: true });
    fs.writeFileSync(path.join(a, "y.js"), "");
    fs.writeFileSync(path.join(a, "registry.json"), JSON.stringify([{
      workflowId: "ok-one", scriptPath: "y.js", name: "y", description: "d",
      argsSchema: { type: "object" }, riskLevel: "read-only", enabled: true, keywords: [],
    }]));
    const { registry, issues } = WorkflowRegistry.loadFromSources([
      { id: "a", root: a, registry: "registry.json" },
      { id: "missing", root: path.join(dir, "nope"), registry: "registry.json" },
    ]);
    assert.equal(registry.all(false).length, 1, "存活源正常入表");
    assert.ok(issues.some((i) => i.includes("source[missing]") && i.includes("不存在")), `issue 提示缺失源：${issues.join(";")}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
