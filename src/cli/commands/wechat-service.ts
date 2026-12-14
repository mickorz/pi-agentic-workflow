/**
 * pi-workflow wechat service —— 微信业务装配层（2026-12-14 包化改造）
 *
 * 通用 PM2 后台托管已抽包 @pi-agentic-workflow/pm-service（lifecycle/ecosystem/pm2/autostart/logrotate）；
 * 本文件只做微信业务装配，不再含 pm2 调用细节：
 *   spec：appName=wechat-bot、entry=<root>/src/cli/index.ts、nodeArgs=--import tsx、
 *         buildArgs=wechat start + consumed flags 绝对路径重写、env PI_WECHAT_SERVICE=1
 *   hooks：startGuard=单实例锁混跑互斥（前台+后台互斥，设计 §7 门禁）、
 *          stopGuard=活跃 workflow 守卫（--force 由包层跳过）、
 *          statusLines=综合状态聚合（锁/Bot 连接/版本指纹/运营统计）
 *
 * 输出契约与包化前逐行对齐（status 顺序：综合状态 → PM2 → data → 锁/Bot/版本/统计 → 崩溃 → 日志）；
 * 退出码语义：0=就绪/成功，1=失败或非 healthy（供巡检），2=守卫拒绝/未注册/用法错误。
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import {
  pmService,
  pidAlive,
  findPm2App,
  createShellPm2Runner,
  flagValue,
  type ServiceAppSpec,
  type LifecycleHooks,
  type Pm2Runner,
} from "@pi-agentic-workflow/pm-service";
import { readServiceLock } from "@pi-agentic-workflow/channel/gateway/service-lock.js";
import { readBotStatus, aggregateServiceStatus, type BotStatusFile } from "@pi-agentic-workflow/channel/gateway/bot-status.js";
import { readBotStats } from "@pi-agentic-workflow/channel/gateway/bot-stats.js";
import { listRuns } from "@pi-agentic-workflow/core";
import { DEFAULT_WORKFLOW_SOURCES } from "@pi-agentic-workflow/channel/dispatch/workflow-sources.js";

const PM2_APP_NAME = "wechat-bot";

// 供 wechat-login.ts 等业务侧复用（通用件本体在包内，此处转出维持既有 import 路径）
export { pidAlive, findPm2App, createShellPm2Runner };
export type { Pm2Runner };

/** 仓库根：dist/cli/commands 或 src/cli/commands 均为三级向上 */
function repoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../..");
}

/** tsx 绝对 file URL（与 wechat.ts reexec 同款解析；仓库根 node_modules 内） */
function tsxImportArg(root: string): string | null {
  try {
    const tsx = createRequire(path.join(root, "package.json")).resolve("tsx");
    return pathToFileURL(tsx).href;
  } catch {
    return null;
  }
}

/** 微信服务 spec：把 pi-workflow wechat start 装配成 pm2 单进程服务（P0-A 定型形态） */
function buildWechatSpec(root = repoRoot()): ServiceAppSpec {
  return {
    name: PM2_APP_NAME,
    script: path.join(root, "src", "cli", "index.ts"),
    // --import 前缀必须在此拼：包模板原样输出 nodeArgs，PM2 会把它直接传给 node
    nodeArgs: tsxImportArg(root) ? `--import ${tsxImportArg(root)}` : undefined,
    cwd: root,
    // P1.5（2026-12-08）：无显式 --registry/--scripts 时不再注入默认绝对路径——服务进程 cwd=仓库根，
    // 进程内走 DEFAULT_WORKFLOW_SOURCES 多来源加载；显式传入则重写绝对路径（legacy 单来源模式）。
    // 注意：服务模式启动后改 registry 需 delete+start（restart 不刷新 args）
    consumedFlags: ["--registry", "--scripts", "--data"],
    defaultDataDir: path.join(".pi-wechat"),
    env: { PI_WECHAT_SERVICE: "1" }, // 服务进程标记：shutdown message 优雅停止后 exit(0)（T1）
    buildArgs: (dataDir, flags) => {
      const registryFlag = flagValue(flags, "--registry");
      const scriptsFlag = flagValue(flags, "--scripts");
      return [
        "wechat",
        "start",
        ...(registryFlag ? ["--registry", path.resolve(registryFlag)] : []),
        ...(scriptsFlag ? ["--scripts", path.resolve(scriptsFlag)] : []),
        "--data",
        path.resolve(dataDir),
      ];
    },
  };
}

// ── 业务 hooks ──

/** startGuard：混跑互斥——锁持有者存活即拒绝（前台在跑也要拦；viaService 决定一步 restart 还是两步指引） */
function makeStartGuard(runner: Pm2Runner): NonNullable<LifecycleHooks["startGuard"]> {
  return (dataDir) => {
    const lock = readServiceLock(dataDir);
    if (!lock || !pidAlive(lock.pid)) return null;
    const viaService = findPm2App(runner, PM2_APP_NAME) !== null;
    return [
      `微信服务已在运行（pid=${lock.pid}，startedAt=${lock.startedAt}，cwd=${lock.cwd}）`,
      `data 目录：${dataDir}`,
      viaService
        ? `如需重启：pi-workflow wechat service restart；查看状态：pi-workflow wechat service status`
        : `如需重启：停掉现有进程（前台 Ctrl-C / 后台 wechat service stop）后再启动`,
    ].join("\n");
  };
}

/** 活跃 workflow 扫描（服务进程 cwd=仓库根，即 RunApplicationService baseDir） */
function activeWorkflowRuns(): { runId: string; name: string }[] {
  try {
    return listRuns(repoRoot())
      .filter((r) => r.effectiveStatus === "running")
      .map((r) => ({ runId: r.runId, name: r.name }));
  } catch {
    return []; // runs 目录不存在/不可读 → 不阻断生命周期命令
  }
}

/** stopGuard：活跃 workflow 守卫（--force 跳过由包层处理，这里只产出文案） */
function makeStopGuard(): NonNullable<LifecycleHooks["stopGuard"]> {
  return () => {
    const active = activeWorkflowRuns();
    if (active.length === 0) return null;
    const head = active.slice(0, 5).map((r) => `  - ${r.runId}（${r.name}）`).join("\n");
    const more = active.length > 5 ? `\n  …共 ${active.length} 个` : "";
    return [
      `有 ${active.length} 个 workflow 正在运行，停止/重启会中断它们：`,
      head + more,
      `确认中断请加 --force；或等任务完成 / pi-workflow status 查看进度。`,
    ].join("\n");
  };
}

/** git HEAD 短指纹（识别「跑的是哪个版本」；非 git 环境返回 ?） */
function gitHead(root: string): string {
  try {
    const r = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" });
    return r.status === 0 ? (r.stdout ?? "").trim() : "?";
  } catch {
    return "?";
  }
}

/** registry 指纹：条数 + sha256 前 8 位（识别「加载的是哪份注册表」） */
function registryFingerprint(file: string): string {
  try {
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    const count = Array.isArray(parsed) ? parsed.length : -1;
    const sha8 = createHash("sha256").update(raw).digest("hex").slice(0, 8);
    return `${file}（${count} 条，sha ${sha8}）`;
  } catch {
    return `${file}（不可读）`;
  }
}

/** statusLines：综合状态聚合——锁/Bot 连接/版本指纹/运营统计（包层负责 PM2 进程态与崩溃行） */
function makeStatusLines(): NonNullable<LifecycleHooks["statusLines"]> {
  return ({ app, dataDir }) => {
    const lock = readServiceLock(dataDir);
    const holderPid = lock && pidAlive(lock.pid) ? lock.pid : 0;
    const bot = readBotStatus(dataDir);
    const ps = app?.status ?? "unregistered";
    const agg = aggregateServiceStatus({
      processStatus: ps === "online" || ps === "stopped" || ps === "errored" ? ps : "unregistered",
      holderPid,
      botStatus: bot as BotStatusFile | null,
    });
    const root = repoRoot();
    // P1.5：显式 --registry（legacy）显示单文件指纹；缺省显示多来源各文件指纹
    const explicitReg = app ? flagValue(app.args, "--registry") : undefined;
    const registryLine = explicitReg
      ? `registry ${registryFingerprint(path.resolve(explicitReg))}`
      : `registry ${DEFAULT_WORKFLOW_SOURCES.map((s) => registryFingerprint(path.resolve(s.root, s.registry))).join(" + ")}`;
    const lines: string[] = [
      `综合状态：${agg.overall}（${agg.detail}）`,
      `单实例锁：${lock ? `pid=${lock.pid}（${pidAlive(lock.pid) ? "存活" : "已死（陈锁，下次启动自愈）"}，startedAt=${lock.startedAt}）` : "无锁（服务未运行）"}`,
      bot
        ? `Bot 连接：${agg.bot}（attempt=${bot.attempt}，updatedAt=${bot.updatedAt}，lastPollOkAt=${bot.lastPollOkAt || "无"}）`
        : `Bot 连接：无状态文件`,
      `版本：git ${gitHead(root)}；${registryLine}`,
      (() => {
        const s = readBotStats(dataDir);
        if (!s || s.pid !== holderPid) return `运营统计：无（本代未记录）`;
        const fmt = (iso: string) => (iso ? new Date(iso).toLocaleString() : "无");
        return `运营统计：最近收 ${fmt(s.lastInboundAt)} / 发 ${fmt(s.lastOutboundAt)}；累计 ${s.turnsCount} 轮 / ${s.totalTokens} tokens`;
      })(),
    ];
    return { lines, healthy: agg.overall === "healthy" };
  };
}

/** 微信用法（业务 flags 面与 wechat start 同款） */
function usage(): string {
  return [
    "用法：pi-workflow wechat service <start|stop|status|restart>",
    "  start [wechat start 同款 flags：--registry/--scripts/--data/--routing-mode/--model/--rate-max/--budget-tokens/--agent-limits/--allow-user/--allow-all]",
    "  stop [--data <dir>] [--force]   优雅停止（活跃 workflow 在跑时需 --force）",
    "  status [--data <dir>]           PM2 进程态 + 单实例锁 + 版本指纹（非 healthy 退出码 1）",
    "  restart [--data <dir>] [--force] 用现有配置重启（活跃 workflow 在跑时需 --force）",
  ].join("\n");
}

export async function wechatService(argv: string[], runner: Pm2Runner = createShellPm2Runner()): Promise<number> {
  const sub = argv[0];
  if (sub !== "start" && sub !== "stop" && sub !== "status" && sub !== "restart") {
    process.stderr.write(usage() + "\n");
    return 2;
  }
  return pmService({
    argv,
    spec: buildWechatSpec(),
    hooks: {
      startGuard: makeStartGuard(runner),
      stopGuard: makeStopGuard(),
      statusLines: makeStatusLines(),
    },
    runner,
  });
}
