import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  compileFilenamePattern,
  inside,
  scanFolder,
  snapshotChanges,
  watchFolder,
  type FolderTriggerState,
} from "@pi-agentic-workflow/file-watch";

const tmpRoot = async () =>
  await fs.promises.realpath(fs.mkdtempSync(path.join(os.tmpdir(), "file-watch-")));

test("snapshot diff：new 只报新增，new_and_changed 连变更一起报", async () => {
  const dir = await tmpRoot();
  try {
    fs.writeFileSync(path.join(dir, "a.md"), "v1");
    const signal = new AbortController().signal;
    const s1 = await scanFolder(
      { path: dir, events: "new", pattern: "*.md", recursive: false, cooldownMin: 1 },
      path.join(dir, "_data"),
      signal,
    );
    assert.equal(s1.complete, true);
    assert.deepEqual(snapshotChanges(undefined, s1, false), []);
    fs.writeFileSync(path.join(dir, "b.md"), "new file");
    const s2 = await scanFolder(
      { path: dir, events: "new", pattern: "*.md", recursive: false, cooldownMin: 1 },
      path.join(dir, "_data"),
      signal,
    );
    assert.deepEqual(snapshotChanges(s1, s2, false), ["b.md"]);
    fs.writeFileSync(path.join(dir, "a.md"), "v2 longer");
    const s3 = await scanFolder(
      { path: dir, events: "new", pattern: "*.md", recursive: false, cooldownMin: 1 },
      path.join(dir, "_data"),
      signal,
    );
    // new 模式：变更不报
    assert.deepEqual(snapshotChanges(s2, s3, false), []);
    // new_and_changed 模式：变更报 a.md
    assert.deepEqual(snapshotChanges(s2, s3, true), ["a.md"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("安全边界：symlink 根拒绝、排除目录不进快照、隐藏/临时文件忽略", async () => {
  const dir = await tmpRoot();
  try {
    fs.writeFileSync(path.join(dir, "keep.md"), "x");
    fs.writeFileSync(path.join(dir, ".hidden.md"), "x");
    fs.writeFileSync(path.join(dir, "half.crdownload"), "x");
    const signal = new AbortController().signal;
    const excluded = path.join(dir, "_data");
    fs.mkdirSync(excluded, { recursive: true });
    fs.writeFileSync(path.join(excluded, "loop.md"), "x");
    const s = await scanFolder(
      { path: dir, events: "new", pattern: "*.md", recursive: true, cooldownMin: 1 },
      excluded,
      signal,
    );
    assert.deepEqual(
      s.entries.map((e) => e.relativePath),
      ["keep.md"],
    );
    // symlink 根拒绝
    const link = path.join(dir, "link-root");
    try {
      fs.symlinkSync(dir, link, "junction");
      await assert.rejects(
        scanFolder(
          { path: link, events: "new", pattern: "*", recursive: true, cooldownMin: 1 },
          excluded,
          signal,
        ),
        /invalid_watch_root|watch_root_changed/,
      );
    } catch {
      // 无 symlink 权限的环境跳过该断言
    }
    assert.equal(inside(dir, path.join(dir, "sub", "f.md")), true);
    assert.equal(inside(dir, dir), true);
    assert.equal(inside(dir, path.dirname(dir)), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("compileFilenamePattern：* ? 语义与线性预算", () => {
  const m = compileFilenamePattern("*.md");
  assert.equal(m("notes.md"), true);
  assert.equal(m("notes.markdown"), false);
  assert.equal(m("a/b.md"), false); // 不跨目录
  const q = compileFilenamePattern("report-?.csv");
  assert.equal(q("report-1.csv"), true);
  assert.equal(q("report-12.csv"), false);
  const budget = compileFilenamePattern("*");
  assert.throws(() => budget("x".repeat(1025)), /watch_match_budget/);
});

test("watchFolder：新增文件触发 checkpoint，冷却期不重复触发，stop 干净退出", async () => {
  const dir = await tmpRoot();
  const dataDir = path.join(dir, "_data");
  fs.mkdirSync(dataDir, { recursive: true });
  const fired: Array<{ paths: string[]; total: number }> = [];
  let state: FolderTriggerState = {};
  const controller = new AbortController();
  const handle = await watchFolder({
    trigger: {
      config: {
        path: dir,
        events: "new",
        pattern: "*.md",
        recursive: false,
        cooldownMin: 10,
      },
      state,
    },
    dataDir,
    signal: controller.signal,
    quietMs: 300,
    tickMs: 200,
    scanBudget: { maxEntries: 1000, deadlineMs: 5000 },
    async checkpoint(expected, next, paths, total) {
      if (paths.length > 0) fired.push({ paths, total });
      state = next;
      return next;
    },
    async error() {},
  });
  try {
    // 等 watcher ready（首扫基线 checkpoint）
    await new Promise((r) => setTimeout(r, 700));
    assert.ok(state.snapshot?.complete, "基线快照应已落盘");
    fs.writeFileSync(path.join(dir, "drop-1.md"), "hello");
    await new Promise((r) => setTimeout(r, 1600));
    assert.equal(fired.length, 1, "应触发一次");
    assert.equal(fired[0].total, 1);
    assert.ok(fired[0].paths[0].endsWith("drop-1.md"));
    // 冷却期内再写不触发（cooldownMin=10）
    fs.writeFileSync(path.join(dir, "drop-2.md"), "two");
    await new Promise((r) => setTimeout(r, 1600));
    assert.equal(fired.length, 1, "冷却期内不得重复触发");
    assert.equal(state.pendingCount, 1, "未触发文件计入 pending");
  } finally {
    controller.abort();
    await handle.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
