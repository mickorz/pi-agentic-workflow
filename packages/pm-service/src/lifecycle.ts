/**
 * pm2 后台服务生命周期：start / stop / restart / status（部署层通用件）
 * 从 wechat-service.ts 通用化抽取（2026-12-14）；业务差异经 spec + hooks 注入。
 *
 * 行为契约（与原 wechat service 逐条对齐）：
 *   start   probe pm2 → startGuard（文案即拒绝，exit 2）→ delete 同名残留（stopped/errored
 *           条目会让 pm2 start 报已存在）→ 写 ecosystem → pm2 start → pm2 save
 *   stop    未注册→提示并 0（幂等）→ stopGuard（--force 跳过）→ pm2 stop → pm2 delete → pm2 save
 *   restart 未注册→提示先 start（exit 2）→ stopGuard（--force 跳过）→ pm2 restart
 *   status  通用行（PM2 进程态/data 目录/崩溃 err 尾行/日志路径）+ statusLines hook 业务行；
 *           退出码 = hook.healthy（无 hook 时按 online）——供脚本/巡检判定服务就绪与否
 *
 * 关键不变式：
 *   - start/stop 成功后必 pm2 save：resurrect 恢复的是 save 时刻快照，不刷则登录时
 *     旧状态复活（停掉的又被拉起）/新启动丢失。
 *   - --force 只跳过 stopGuard（活跃任务守卫）；不越过 startGuard（持有者活着就该拒绝混跑）。
 *   - restart 沿用现有配置，不刷新 args；改启动参数必须 stop 后重新 start。
 */
import fs from "node:fs";
import path from "node:path";
import { findPm2App, pidAlive, type Pm2AppInfo, type Pm2Result, type Pm2Runner } from "./pm2.js";
import { resolveDataDir, writeEcosystemConfig, type ServiceAppSpec } from "./ecosystem.js";

export type { Pm2AppInfo, Pm2Result, Pm2Runner, ServiceAppSpec };

/** 业务钩子：混跑互斥、停机守卫、status 业务聚合行 */
export interface LifecycleHooks {
  /** start 前守卫：返回提示文案 → 拒绝启动（exit 2）；null → 放行（典型：单实例锁混跑互斥） */
  startGuard?: (dataDir: string) => string | null;
  /** stop/restart 前守卫：返回提示文案 → 拒绝（exit 2）；--force 跳过（典型：活跃任务保护） */
  stopGuard?: () => string | null;
  /** status 业务聚合行 + 综合健康判定（healthy → exit 0，否则 1） */
  statusLines?: (ctx: { app: Pm2AppInfo | null; dataDir: string }) => { lines: string[]; healthy: boolean };
}

export interface PmServiceCommandContext {
  argv: string[];
  spec: ServiceAppSpec;
  hooks?: LifecycleHooks;
  runner?: Pm2Runner;
}

function usage(spec: ServiceAppSpec): string {
  return [
    `用法：pm-service <start|stop|status|restart>（app=${spec.name}）`,
    "  start [业务 flags…]              生成 ecosystem 配置并 pm2 start（+save）",
    "  stop [--data <dir>] [--force]    优雅停止并注销（stopGuard 拒绝时需 --force）",
    "  status [--data <dir>]            PM2 进程态 + 业务聚合行（非 healthy 退出码 1）",
    "  restart [--data <dir>] [--force] 沿用现有配置重启（改参数请 stop 后重新 start）",
  ].join("\n");
}

/** 入口：子命令分发。argv 为子命令后的参数（如 ["start","--data","…"]） */
export async function pmService(ctx: PmServiceCommandContext): Promise<number> {
  const { argv, spec } = ctx;
  const hooks = ctx.hooks ?? {};
  const runner = ctx.runner ?? (await import("./pm2.js")).createShellPm2Runner();
  const sub = argv[0];
  const flags = argv.slice(1);
  if (sub === "start") return serviceStart(spec, hooks, flags, runner);
  if (sub === "stop") return serviceStop(spec, hooks, flags, runner);
  if (sub === "status") return serviceStatus(spec, hooks, flags, runner);
  if (sub === "restart") return serviceRestart(spec, hooks, flags, runner);
  process.stderr.write(usage(spec) + "\n");
  return 2;
}

async function serviceStart(
  spec: ServiceAppSpec,
  hooks: LifecycleHooks,
  flags: string[],
  runner: Pm2Runner,
): Promise<number> {
  // 0) pm2 可用性
  const probe = runner(["--version"]);
  if (!probe.ok) {
    process.stderr.write("未找到可用的 pm2（后台托管依赖）。安装：npm i -g pm2\n");
    return 1;
  }
  const dataDir = resolveDataDir(spec, flags, null);

  // 1) 启动守卫（典型：前台/后台混跑互斥）
  const guardMsg = hooks.startGuard?.(dataDir);
  if (guardMsg) {
    process.stderr.write(guardMsg + "\n");
    return 2;
  }

  // 2) 清理 PM2 内同名残留（stopped/errored 条目会让 pm2 start 报已存在）
  const existing = findPm2App(runner, spec.name);
  if (existing) {
    runner(["delete", spec.name]);
  }

  // 3) 生成配置并启动
  const { configPath, entryMissing } = writeEcosystemConfig(spec, dataDir, flags);
  if (!configPath) {
    process.stderr.write(`启动入口缺失：${entryMissing}\n`);
    return 1;
  }
  const start = runner(["start", configPath]);
  if (!start.ok) {
    process.stderr.write(`pm2 start 失败：${start.stderr || start.stdout}\n`);
    return 1;
  }
  runner(["save"]); // 自启快照同步：resurrect 恢复 save 时刻进程表
  process.stdout.write(
    [
      `服务已提交 PM2 托管（app=${spec.name}，data=${dataDir}）`,
      `配置：${configPath}`,
      `日志：${path.join(dataDir, "logs")}`,
      `停止：pm-service stop（或业务封装命令）`,
    ].join("\n") + "\n",
  );
  return 0;
}

async function serviceStop(
  spec: ServiceAppSpec,
  hooks: LifecycleHooks,
  flags: string[],
  runner: Pm2Runner,
): Promise<number> {
  const app = findPm2App(runner, spec.name);
  if (!app) {
    process.stdout.write(`PM2 中无 ${spec.name} 条目（服务未以 service 形态运行）。\n`);
    return 0;
  }
  if (!flags.includes("--force")) {
    const guardMsg = hooks.stopGuard?.();
    if (guardMsg) {
      process.stderr.write(guardMsg + "\n");
      return 2;
    }
  }
  const stop = runner(["stop", spec.name]);
  if (!stop.ok) {
    process.stderr.write(`pm2 stop 失败：${stop.stderr || stop.stdout}\n`);
    return 1;
  }
  runner(["delete", spec.name]); // 清条目：下次 start 不撞「已存在」
  runner(["save"]); // 停止意图落盘：登录时 resurrect 不会把停掉的服务又拉起来
  process.stdout.write(`已停止并注销 ${spec.name}（优雅停止完成）。\n`);
  return 0;
}

async function serviceRestart(
  spec: ServiceAppSpec,
  hooks: LifecycleHooks,
  flags: string[],
  runner: Pm2Runner,
): Promise<number> {
  const app = findPm2App(runner, spec.name);
  if (!app) {
    process.stderr.write(`PM2 中无 ${spec.name} 条目；首次启动请用 start（可带参数）。\n`);
    return 2;
  }
  if (!flags.includes("--force")) {
    const guardMsg = hooks.stopGuard?.();
    if (guardMsg) {
      process.stderr.write(guardMsg + "\n");
      return 2;
    }
  }
  const r = runner(["restart", spec.name]);
  if (!r.ok) {
    process.stderr.write(`pm2 restart 失败：${r.stderr || r.stdout}\n`);
    return 1;
  }
  process.stdout.write(`已重启 ${spec.name}（沿用现有配置；改参数请 stop 后重新 start）。\n`);
  return 0;
}

async function serviceStatus(
  spec: ServiceAppSpec,
  hooks: LifecycleHooks,
  flags: string[],
  runner: Pm2Runner,
): Promise<number> {
  const app = findPm2App(runner, spec.name);
  const dataDir = resolveDataDir(spec, flags, app);
  const lines: string[] = [];
  // 顺序对齐原版：进程态/data 在前，业务聚合行居中，崩溃/日志在后
  lines.push(
    app
      ? `PM2 进程：${app.status}（pid=${app.pid}，restarts=${app.restarts}，unstable=${app.unstableRestarts}，startedAt=${app.startedAt}）`
      : `PM2 进程：未注册（服务未以 service 形态运行）`,
  );
  lines.push(`data 目录：${dataDir}`);
  let healthy = app?.status === "online";
  if (hooks.statusLines) {
    const biz = hooks.statusLines({ app, dataDir });
    lines.push(...biz.lines);
    healthy = biz.healthy;
  }
  lines.push(crashLine(spec, dataDir, app));
  lines.push(`日志：${path.join(dataDir, "logs")}`);
  process.stdout.write(lines.join("\n") + "\n");
  return healthy ? 0 : 1;
}

/** 崩溃线索：restarts>0 时取 err 日志尾行（非权威 crash 栈，定位起点用） */
function crashLine(spec: ServiceAppSpec, dataDir: string, app: Pm2AppInfo | null): string {
  if (!app || app.restarts <= 0) return `崩溃：无重启记录`;
  const errLog = path.join(dataDir, "logs", `${spec.name}-err.log`);
  try {
    const tail = fs
      .readFileSync(errLog, "utf8")
      .trim()
      .split(/\r?\n/)
      .slice(-2)
      .join(" | ");
    return `崩溃：restarts=${app.restarts}，err 尾行：${tail.slice(-160)}`;
  } catch {
    return `崩溃：restarts=${app.restarts}（err 日志不可读）`;
  }
}

// pidAlive 从本模块再导出：业务 hooks（锁互斥）常与 findPm2App 同场使用
export { pidAlive };
