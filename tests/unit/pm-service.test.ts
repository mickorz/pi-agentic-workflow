/**
 * pm-service 包级单测（fake runner 注入；2026-12-14 从 wechat-service.test.ts 通用化迁移）
 *  - findPm2App：jlist JSON 解析（正常/带杂音/坏 JSON/未注册）
 *  - pmService start：配置生成契约（绝对路径/env/优雅停止项/args 数组形态）、consumed flags 不重复透传、
 *    startGuard 拒绝不触 pm2 start、残留先 delete 再 start、pm2 缺失提示
 *  - pmService stop：stop → delete → save 序列；未注册幂等 0；stopGuard 拒绝与 --force 覆盖
 *  - pmService restart：未注册拒绝；--force 跳过 stopGuard
 *  - pmService status：dataDir 解析链（--data flag > PM2 注册 args > spec.defaultDataDir）、
 *    hook 业务行与退出码（healthy 0 / 否则 1）、崩溃 err 尾行
 *  - autostart/logrotate 不做单测：纯 spawn 薄壳（reg/where/pm2 CLI），真跑会污染注册表与全局
 *    pm2 状态；命令序列与 Python 验证版一致，验证走装机对照（tools/wechat/setup-*.py）。
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  findPm2App,
  pidAlive,
  flagValue,
  resolveDataDir,
  writeEcosystemConfig,
  pmService,
  type Pm2Result,
  type Pm2Runner,
  type ServiceAppSpec,
} from "@pi-agentic-workflow/pm-service";

function mkRunner(handler: (args: string[]) => Pm2Result | "record"): { runner: Pm2Runner; commands: string[][] } {
  const commands: string[][] = [];
  const runner: Pm2Runner = (args) => {
    commands.push(args);
    const out = handler(args);
    if (out === "record") return { ok: true, stdout: "[]", stderr: "", status: 0 };
    return out;
  };
  return { runner, commands };
}

const JLIST_EMPTY: Pm2Result = { ok: true, stdout: "[]\n", stderr: "", status: 0 };

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** 测试用 spec：入口是 tmp 下真实存在的 .mjs 文件（.ts 会触发 nodeArgs 检查，单独用例覆盖）；rest 透传由包追加 */
function mkSpec(script: string, dataDirDefault: string): ServiceAppSpec {
  return {
    name: "test-app",
    script,
    cwd: os.tmpdir(),
    consumedFlags: ["--data"],
    defaultDataDir: dataDirDefault,
    env: { TEST_SERVICE: "1" },
    buildArgs: (dataDir) => ["run", "--data", path.resolve(dataDir)],
  };
}

// ── pm2 基础件 ──

test("findPm2App：正常 jlist 解析", () => {
  const app = [{ name: "test-app", pid: 4321, pm2_env: { status: "online", restart_time: 2, unstable_restarts: 0, pm_uptime: 1792600000000, args: ["run", "--data", "x"] } }];
  const { runner } = mkRunner(() => ({ ok: true, stdout: JSON.stringify(app), stderr: "", status: 0 }));
  const found = findPm2App(runner, "test-app");
  assert.ok(found);
  assert.equal(found.status, "online");
  assert.equal(found.pid, 4321);
  assert.equal(found.restarts, 2);
  assert.deepEqual(found.args.slice(0, 2), ["run", "--data"], "启动参数数组透出（dataDir 解析依据）");
});

test("findPm2App：jlist 前后带日志杂音仍可解析；坏 JSON / 未注册返回 null", () => {
  const noisy = `[PM2] some [noise]\n${JSON.stringify([{ name: "test-app", pid: 1, pm2_env: { status: "online" } }])}\n[PM2] done`;
  const { runner: r1 } = mkRunner(() => ({ ok: true, stdout: noisy, stderr: "", status: 0 }));
  assert.equal(findPm2App(r1, "test-app")?.status, "online", "杂音中提取 JSON 数组");
  const { runner: r2 } = mkRunner(() => ({ ok: true, stdout: "not json at all", stderr: "", status: 0 }));
  assert.equal(findPm2App(r2, "test-app"), null, "坏 JSON → null");
  const { runner: r3 } = mkRunner(() => JLIST_EMPTY);
  assert.equal(findPm2App(r3, "test-app"), null, "未注册 → null");
});

test("pidAlive：非法 pid false；当前进程 true", () => {
  assert.equal(pidAlive(0), false);
  assert.equal(pidAlive(-1), false);
  assert.equal(pidAlive(1.5), false);
  assert.equal(pidAlive(process.pid), true);
});

test("flagValue：取首个匹配 flag 的值；无值 undefined", () => {
  assert.equal(flagValue(["--data", "a", "--data", "b"], "--data"), "a");
  assert.equal(flagValue(["--data"], "--data"), undefined);
  assert.equal(flagValue([], "--data"), undefined);
});

// ── ecosystem ──

test("writeEcosystemConfig：契约（env/优雅停止/kill_timeout/args 数组形态/日志目录）", () => {
  const tmp = tmpdir("pms-cfg-");
  const script = path.join(tmp, "entry.mjs");
  fs.writeFileSync(script, "console.log(1)", "utf8");
  const spec = mkSpec(script, path.join(tmp, "data"));
  const { configPath } = writeEcosystemConfig(spec, tmp, ["--extra", "x"]);
  const cfg = fs.readFileSync(configPath, "utf8");
  assert.match(cfg, /shutdown_with_message: true/, "优雅停止开关");
  assert.match(cfg, /TEST_SERVICE/, "服务模式 env（JSON.stringify 形态）");
  assert.match(cfg, /kill_timeout: 10000/, "强杀兜底超时");
  assert.match(cfg, /max_restarts: 10/, "重启上限");
  assert.match(cfg, /interpreter: "node"/, "强制 node interpreter（PM2 7 bun 坑）");
  assert.match(cfg, /--extra","x"/, "未消费 flags 原样透传（数组形态）");
  assert.match(cfg, new RegExp(tmp.replace(/\\/g, "\\\\\\\\")), "--data 被重写为绝对路径");
  assert.ok(fs.existsSync(path.join(tmp, "logs")), "日志目录创建");
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("writeEcosystemConfig：入口缺失 → entryMissing 不写文件；.ts 入口无 nodeArgs → 拒绝（PM2 7 bun 坑）", () => {
  const tmp = tmpdir("pms-miss-");
  const spec = mkSpec(path.join(tmp, "no-such.mjs"), tmp);
  assert.equal(writeEcosystemConfig(spec, tmp, []).entryMissing, spec.script);
  const tsScript = path.join(tmp, "entry.ts");
  fs.writeFileSync(tsScript, "", "utf8");
  const tsSpec: ServiceAppSpec = { ...spec, script: tsScript, nodeArgs: undefined };
  const r = writeEcosystemConfig(tsSpec, tmp, []);
  assert.match(r.entryMissing ?? "", /nodeArgs/, ".ts 入口需显式 nodeArgs");
  assert.equal(fs.existsSync(path.join(tmp, "ecosystem.config.cjs")), false, "不写文件");
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ── pmService start ──

test("start：pm2 不可用 → 安装提示退出 1；首命令为 --version probe", async () => {
  const { runner, commands } = mkRunner(() => ({ ok: false, stdout: "", stderr: "not found", status: 127 }));
  const rc = await pmService({ argv: ["start"], spec: mkSpec("x.mjs", "d"), runner });
  assert.equal(rc, 1);
  assert.deepEqual(commands[0], ["--version"]);
});

test("start：startGuard 文案 → 拒绝 exit 2，不触 pm2 start", async () => {
  const tmp = tmpdir("pms-guard-");
  const { runner, commands } = mkRunner(() => "record");
  const rc = await pmService({
    argv: ["start", "--data", tmp],
    spec: mkSpec(path.join(tmp, "e.mjs"), tmp),
    hooks: { startGuard: () => "已在运行（pid=1）" },
    runner,
  });
  assert.equal(rc, 2, "守卫拒绝");
  assert.ok(!commands.some((c) => c[0] === "start"), "未执行 pm2 start");
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("start：无守卫 → delete 残留 → 写配置 → pm2 start → save（序列断言）", async () => {
  const tmp = tmpdir("pms-start-");
  const script = path.join(tmp, "entry.mjs");
  fs.writeFileSync(script, "", "utf8");
  const stale = [{ name: "test-app", pid: 0, pm2_env: { status: "stopped", restart_time: 5, unstable_restarts: 0, pm_uptime: 0 } }];
  const { runner, commands } = mkRunner((args) =>
    args[0] === "jlist" ? { ok: true, stdout: JSON.stringify(stale), stderr: "", status: 0 } : "record",
  );
  const rc = await pmService({ argv: ["start", "--data", tmp], spec: mkSpec(script, tmp), runner });
  assert.equal(rc, 0);
  const idxDelete = commands.findIndex((c) => c[0] === "delete");
  const idxStart = commands.findIndex((c) => c[0] === "start");
  const idxSave = commands.findIndex((c) => c[0] === "save");
  assert.ok(idxDelete >= 0 && idxStart > idxDelete, "先 delete 残留再 start");
  assert.ok(idxSave > idxStart, "start 后必须 save（resurrect 快照同步）");
  assert.ok(fs.existsSync(path.join(tmp, "ecosystem.config.cjs")), "配置写入 data 目录");
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ── pmService stop / restart ──

test("stop：已注册 → stop 后 delete 后 save；未注册 → 提示并 0（幂等）", async () => {
  const online = [{ name: "test-app", pid: 11, pm2_env: { status: "online", restart_time: 0, unstable_restarts: 0, pm_uptime: 0 } }];
  const { runner, commands } = mkRunner((args) =>
    args[0] === "jlist" ? { ok: true, stdout: JSON.stringify(online), stderr: "", status: 0 } : "record",
  );
  assert.equal(await pmService({ argv: ["stop"], spec: mkSpec("x.mjs", "d"), runner }), 0);
  const idxStop = commands.findIndex((c) => c[0] === "stop");
  const idxDelete = commands.findIndex((c) => c[0] === "delete");
  const idxSave = commands.findIndex((c) => c[0] === "save");
  assert.ok(idxStop >= 0, "执行 pm2 stop");
  assert.ok(idxDelete > idxStop, "stop 后 delete 清条目");
  assert.ok(idxSave > idxDelete, "停止意图也要 save（否则 resurrect 复活）");

  const { runner: r2 } = mkRunner(() => JLIST_EMPTY);
  assert.equal(await pmService({ argv: ["stop"], spec: mkSpec("x.mjs", "d"), runner: r2 }), 0, "未注册幂等 0");
});

test("stop/restart：stopGuard 文案 → exit 2 不触 pm2；--force 跳过守卫", async () => {
  const online = [{ name: "test-app", pid: 11, pm2_env: { status: "online", restart_time: 0, unstable_restarts: 0, pm_uptime: 0 } }];
  const { runner, commands } = mkRunner((args) =>
    args[0] === "jlist" ? { ok: true, stdout: JSON.stringify(online), stderr: "", status: 0 } : "record",
  );
  const spec = mkSpec("x.mjs", "d");
  const hooks = { stopGuard: () => "有任务在跑" };
  assert.equal(await pmService({ argv: ["stop"], spec, hooks, runner }), 2, "默认拒绝");
  assert.ok(!commands.some((c) => c[0] === "stop"), "未执行 pm2 stop");
  assert.equal(await pmService({ argv: ["stop", "--force"], spec, hooks, runner }), 0, "--force 覆盖");
  commands.length = 0;
  assert.equal(await pmService({ argv: ["restart"], spec, hooks, runner }), 2, "restart 同语义");
  assert.equal(await pmService({ argv: ["restart", "--force"], spec, hooks, runner }), 0);
});

test("restart：未注册 → exit 2 提示先 start", async () => {
  const { runner } = mkRunner(() => JLIST_EMPTY);
  assert.equal(await pmService({ argv: ["restart"], spec: mkSpec("x.mjs", "d"), runner }), 2);
});

test("无子命令 → 用法提示 exit 2", async () => {
  const { runner } = mkRunner(() => "record");
  assert.equal(await pmService({ argv: [], spec: mkSpec("x.mjs", "d"), runner }), 2);
});

// ── pmService status ──

function captureStdout(): { read: () => string; restore: () => void } {
  let out = "";
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  return { read: () => out, restore: () => (process.stdout.write = orig) };
}

test("status：dataDir 解析链——--data flag > PM2 注册 args > spec.defaultDataDir", async () => {
  const flagDir = tmpdir("pms-st-flag-");
  const registeredDir = tmpdir("pms-st-reg-");
  const app = [{ name: "test-app", pid: 7, pm2_env: { status: "stopped", restart_time: 0, unstable_restarts: 0, pm_uptime: 0, args: ["run", "--data", registeredDir] } }];
  const spec = mkSpec("x.mjs", path.join("fallback-default"));
  const { runner } = mkRunner((args) => (args[0] === "jlist" ? { ok: true, stdout: JSON.stringify(app), stderr: "", status: 0 } : "record"));
  const cap = captureStdout();
  try {
    await pmService({ argv: ["status", "--data", flagDir], spec, runner });
    assert.ok(cap.read().includes(`data 目录：${flagDir}`), `flag 优先：${cap.read()}`);
    await pmService({ argv: ["status"], spec, runner });
    assert.ok(cap.read().includes(`data 目录：${registeredDir}`), `回落 PM2 注册 args：${cap.read()}`);
    // app 为 null（未注册）→ spec.defaultDataDir
    const { runner: r3 } = mkRunner(() => JLIST_EMPTY);
    await pmService({ argv: ["status"], spec, runner: r3 });
    assert.match(cap.read(), /data 目录：.+fallback-default/, "兜底 defaultDataDir");
  } finally {
    cap.restore();
    fs.rmSync(flagDir, { recursive: true, force: true });
    fs.rmSync(registeredDir, { recursive: true, force: true });
  }
});

test("status：hook 业务行输出 + healthy 判定退出码；无 hook 按 online", async () => {
  const online = [{ name: "test-app", pid: 7, pm2_env: { status: "online", restart_time: 0, unstable_restarts: 0, pm_uptime: 0 } }];
  const { runner } = mkRunner((args) => (args[0] === "jlist" ? { ok: true, stdout: JSON.stringify(online), stderr: "" } : { ok: true, stdout: "[]", stderr: "", status: 0 }));
  const spec = mkSpec("x.mjs", "d");
  const cap = captureStdout();
  try {
    const rcHook = await pmService({
      argv: ["status"],
      spec,
      hooks: { statusLines: () => ({ lines: ["综合状态：healthy（全部正常）"], healthy: true }) },
      runner,
    });
    assert.equal(rcHook, 0, "hook healthy → 0");
    assert.ok(cap.read().includes("综合状态：healthy"), "业务行输出");
    const rcUnhealthy = await pmService({
      argv: ["status"],
      spec,
      hooks: { statusLines: () => ({ lines: ["综合状态：stopped"], healthy: false }) },
      runner,
    });
    assert.equal(rcUnhealthy, 1, "非 healthy → 1（巡检判定依据）");
    cap.restore();
    const rcOnline = await pmService({ argv: ["status"], spec, runner });
    assert.equal(rcOnline, 0, "无 hook：online → 0");
    const { runner: r2 } = mkRunner(() => JLIST_EMPTY);
    const rcOffline = await pmService({ argv: ["status"], spec, runner: r2 });
    assert.equal(rcOffline, 1, "无 hook：未注册 → 1");
  } finally {
    cap.restore();
  }
});

test("status：restarts>0 且 err 日志存在 → 崩溃尾行", async () => {
  const tmp = tmpdir("pms-crash-");
  fs.mkdirSync(path.join(tmp, "logs"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "logs", "test-app-err.log"), "Error: boom\nat line1\nat line2\n", "utf8");
  const crashed = [{ name: "test-app", pid: 7, pm2_env: { status: "errored", restart_time: 3, unstable_restarts: 0, pm_uptime: 0 } }];
  const { runner } = mkRunner((args) => (args[0] === "jlist" ? { ok: true, stdout: JSON.stringify(crashed), stderr: "", status: 0 } : "record"));
  const spec = mkSpec("x.mjs", tmp);
  const cap = captureStdout();
  try {
    await pmService({ argv: ["status", "--data", tmp], spec, runner });
    assert.match(cap.read(), /崩溃：restarts=3，err 尾行：.*at line2/, "err 日志尾行透出");
  } finally {
    cap.restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── resolveDataDir 直测 ──

test("resolveDataDir：flag > app args > default，均绝对化", () => {
  const spec = mkSpec("x.mjs", path.join("def"));
  assert.equal(resolveDataDir(spec, ["--data", "flag-dir"], null), path.resolve("flag-dir"));
  assert.equal(resolveDataDir(spec, [], { args: ["run", "--data", "reg-dir"] }), path.resolve("reg-dir"));
  assert.equal(resolveDataDir(spec, [], { args: [] }), path.resolve(path.join("def")));
});
