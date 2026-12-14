/**
 * wechat service 单测（2026-12-14 包化后：业务装配层视角）
 * 通用生命周期/配置契约已迁 tests/unit/pm-service.test.ts（fake spec 覆盖）；
 * 本文件只验证微信业务装配：
 *  - startGuard：单实例锁混跑互斥（锁持有者存活拒绝、不触 pm2 start）
 *  - start：配置契约（PI_WECHAT_SERVICE env / tsx nodeArgs / wechat start args / --data 绝对路径 / 业务 flags 透传）
 *  - stopGuard：活跃 workflow 守卫（--force 覆盖，listRuns 真实扫描）
 *  - status：dataDir 回落 PM2 注册 args → 锁读取正确性；综合状态/版本指纹行；非 healthy 退出码 1
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { wechatService, findPm2App } from "../../src/cli/commands/wechat-service.js";
import type { Pm2Result, Pm2Runner } from "@pi-agentic-workflow/pm-service";
import { listRuns } from "@pi-agentic-workflow/core";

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

const APP_ONLINE = [
  {
    name: "wechat-bot",
    pid: 4321,
    pm2_env: {
      status: "online",
      restart_time: 2,
      unstable_restarts: 0,
      pm_uptime: 1792600000000,
      args: ["wechat", "start", "--registry", "/repo/packages/videodigest/registry.json", "--data", ".pi-wechat"],
    },
  },
];

function captureStdout(): { read: () => string; restore: () => void } {
  let out = "";
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  return { read: () => out, restore: () => (process.stdout.write = orig) };
}

// ── start：混跑互斥 + 配置契约 ──

test("start：锁持有者存活（前台/后台在跑）→ 混跑互斥退出 2，不触 pm2 start", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p0b-lock-"));
  fs.writeFileSync(path.join(tmp, "service.lock"), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), cwd: process.cwd() }), "utf8");
  const { runner, commands } = mkRunner(() => "record");
  const rc = await wechatService(["start", "--data", tmp], runner);
  assert.equal(rc, 2, "持有者存活即拒绝");
  assert.ok(!commands.some((c) => c[0] === "start"), "未执行 pm2 start");
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("start：无锁 → 生成配置并 pm2 start；配置契约（PI_WECHAT_SERVICE/tsx nodeArgs/wechat start/绝对 --data/透传 flags）", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p0b-cfg-"));
  const { runner, commands } = mkRunner(() => "record");
  const rc = await wechatService(["start", "--data", tmp, "--routing-mode", "agent"], runner);
  assert.equal(rc, 0);
  const startCmd = commands.find((c) => c[0] === "start");
  assert.ok(startCmd, "执行了 pm2 start");
  const cfgPath = path.join(tmp, "ecosystem.config.cjs");
  assert.ok(fs.existsSync(cfgPath), "配置写入 data 目录");
  const cfg = fs.readFileSync(cfgPath, "utf8");
  assert.match(cfg, /PI_WECHAT_SERVICE/, "服务模式标记（JSON.stringify 形态）");
  assert.match(cfg, /shutdown_with_message: true/, "优雅停止开关");
  assert.match(cfg, /node_args: "--import file:\/\//, "tsx loader nodeArgs（防 PM2 7 选 bun）");
  assert.match(cfg, /"wechat","start"/, "wechat start 启动参数");
  assert.match(cfg, /--routing-mode","agent"/, "业务 flags 透传（数组形态，空格路径安全）");
  assert.match(cfg, new RegExp(tmp.replace(/\\/g, "\\\\\\\\")), "--data 被重写为绝对路径");
  assert.match(cfg, /name: "wechat-bot"/, "app 名固定 wechat-bot");
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ── stop / restart：活跃 workflow 守卫 ──

test("stop/restart：活跃 workflow 在跑 → 拒绝（--force 覆盖）；无活跃 → 正常执行", async () => {
  const active = listRuns(path.resolve(".")).filter((r) => r.effectiveStatus === "running").length;
  const { runner, commands } = mkRunner((args) =>
    args[0] === "jlist" ? { ok: true, stdout: JSON.stringify(APP_ONLINE), stderr: "", status: 0 } : "record",
  );
  const rcStop = await wechatService(["stop"], runner);
  if (active > 0) {
    assert.equal(rcStop, 2, "活跃时默认拒绝");
    assert.ok(!commands.some((c) => c[0] === "stop"), "未执行 pm2 stop");
    const rcForce = await wechatService(["stop", "--force"], runner);
    assert.equal(rcForce, 0, "--force 覆盖守卫");
  } else {
    assert.equal(rcStop, 0, "无活跃直接停");
  }
  commands.length = 0;
  const rcRestart = await wechatService(["restart"], runner);
  if (active > 0) {
    assert.equal(rcRestart, 2, "restart 活跃时拒绝");
    assert.ok(!commands.some((c) => c[0] === "restart"));
    assert.equal(await wechatService(["restart", "--force"], runner), 0);
  } else {
    assert.equal(rcRestart, 0);
  }
});

test("stop：未注册 → 提示并 0（幂等）；restart 未注册 → 退出 2 提示先 start", async () => {
  const { runner } = mkRunner(() => JLIST_EMPTY);
  assert.equal(await wechatService(["stop"], runner), 0);
  assert.equal(await wechatService(["restart"], runner), 2);
});

// ── status ──

test("status：dataDir 回落 PM2 注册 args → 锁从注册 dataDir 读取；--data flag 优先", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p0b-st-"));
  const flagDir = fs.mkdtempSync(path.join(os.tmpdir(), "p0b-st-flag-"));
  fs.writeFileSync(path.join(tmp, "service.lock"), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), cwd: process.cwd() }), "utf8");
  // 注册 args 指向 tmp；--data flag 指向 flagDir → flag 赢，锁读 flagDir（无锁）
  const app = [{ ...APP_ONLINE[0], pm2_env: { ...APP_ONLINE[0].pm2_env, args: ["wechat", "start", "--data", tmp] } }];
  const { runner } = mkRunner((args) => (args[0] === "jlist" ? { ok: true, stdout: JSON.stringify(app), stderr: "", status: 0 } : "record"));
  const cap = captureStdout();
  try {
    const rc = await wechatService(["status", "--data", flagDir], runner);
    assert.ok(cap.read().includes(`data 目录：${flagDir}`), `flag 优先：${cap.read()}`);
    assert.ok(!cap.read().includes(`data 目录：${tmp}`), "未回落到 PM2 注册 args");
    assert.equal(rc, 1, "锁读错路径 → 无存活持有者 → 非 healthy → 1");
    // 再验证回落：不带 --data → 用注册 args 的 tmp → 锁命中本进程（存活）
    cap.restore();
    const cap2 = captureStdout();
    try {
      const rc2 = await wechatService(["status"], runner);
      assert.ok(cap2.read().includes(`data 目录：${tmp}`), `回落 PM2 args：${cap2.read()}`);
      assert.ok(cap2.read().includes(`单实例锁：pid=${process.pid}（存活`), "锁从注册 dataDir 读到（业务行正确解析 dataDir）");
      assert.equal(rc2, 1, "online+锁存活但无 bot 状态文件 → starting 非 healthy → 1");
    } finally {
      cap2.restore();
    }
  } finally {
    cap.restore();
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(flagDir, { recursive: true, force: true });
  }
});

test("status：未注册 → 综合状态/版本指纹/业务行完整，退出码 1（供巡检判定就绪）", async () => {
  const { runner } = mkRunner(() => JLIST_EMPTY);
  const cap = captureStdout();
  try {
    const rc = await wechatService(["status"], runner);
    assert.equal(rc, 1, "unregistered → 非 healthy → 1");
    const out = cap.read();
    assert.match(out, /综合状态：/, "综合状态行");
    assert.match(out, /单实例锁：/, "锁行");
    assert.match(out, /Bot 连接：/, "Bot 行");
    assert.match(out, /版本：git \S+；registry \S+（\d+ 条，sha [0-9a-f]{8}）/, "指纹行完整（多来源 registry 聚合）");
    assert.match(out, /PM2 进程：未注册/, "包层进程态行");
    assert.match(out, /崩溃：无重启记录/, "包层崩溃行");
  } finally {
    cap.restore();
  }
});

// ── 用法与导出面 ──

test("无子命令 → 用法提示退出 2", async () => {
  const { runner } = mkRunner(() => "record");
  assert.equal(await wechatService([], runner), 2);
});

test("findPm2App 经 wechat-service 转出仍可用（wechat-login 依赖）", () => {
  const { runner } = mkRunner(() => ({ ok: true, stdout: JSON.stringify(APP_ONLINE), stderr: "", status: 0 }));
  assert.equal(findPm2App(runner, "wechat-bot")?.status, "online");
});
