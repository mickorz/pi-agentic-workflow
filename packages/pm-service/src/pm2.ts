/**
 * pm2 CLI 调用与解析（部署层通用件；从 wechat-service.ts 通用化抽取，2026-12-14）
 *
 * 踩坑结晶（改动前先读）：
 *  - Windows 下 pm2 是 .cmd，Node spawn 安全限制必须 shell:true（DEP0190：args 数组与 shell:true
 *    组合已废弃，故拼整条命令字符串；含空格参数手工加引号，unix shell 同样兼容）。
 *  - `pm2 jlist` stdout 带杂音（[PM2] 前缀日志也含中括号），不能直接 JSON.parse——
 *    用中括号区间扫描：外层找每个 '[' 起点、内层从每个 ']' 终点回溯尝试解析，首个可解析数组即用。
 *  - PM2 7 对 .ts 入口默认选 bun interpreter，无 bun 时静默假 online（零日志）——
 *    见 ecosystem.ts，本文件不涉及。
 */
import { spawnSync } from "node:child_process";

/** pm2 单次调用结果（runner 可注入替换，单测用 fake） */
export interface Pm2Result {
  ok: boolean;
  stdout: string;
  stderr: string;
  status: number | null;
}

export type Pm2Runner = (args: string[]) => Pm2Result;

/** 默认 runner：spawnSync pm2 走 shell（Windows pm2.cmd 必须 shell 才能执行） */
export function createShellPm2Runner(): Pm2Runner {
  return (args: string[]) => {
    const quoted = args.map((a) => (a.includes(" ") ? `"${a}"` : a));
    const line = ["pm2", ...quoted].join(" ");
    const r = spawnSync(line, { shell: true, encoding: "utf8", timeout: 120_000 });
    return {
      ok: r.status === 0,
      stdout: r.stdout ?? "",
      stderr: (r.stderr ?? "") + (r.error ? r.error.message : ""),
      status: r.status,
    };
  };
}

export interface Pm2AppInfo {
  name: string;
  pid: number;
  /** online / stopped / errored / unknown */
  status: string;
  restarts: number;
  unstableRestarts: number;
  startedAt: string;
  /** ecosystem args 数组（可从中提取 --data 等锚定真实路径） */
  args: string[];
}

/** pm2 jlist 解析：返回指定应用的进程条目（未注册或输出不可解析返回 null） */
export function findPm2App(runner: Pm2Runner, name: string): Pm2AppInfo | null {
  const r = runner(["jlist"]);
  if (!r.ok) return null;
  let list: Array<Record<string, unknown>> | null = null;
  outer: for (let begin = r.stdout.indexOf("["); begin >= 0; begin = r.stdout.indexOf("[", begin + 1)) {
    for (let end = r.stdout.lastIndexOf("]"); end > begin; end = r.stdout.lastIndexOf("]", end - 1)) {
      try {
        const parsed = JSON.parse(r.stdout.slice(begin, end + 1)) as unknown;
        if (Array.isArray(parsed)) {
          list = parsed as Array<Record<string, unknown>>;
          break outer;
        }
      } catch {
        // 该区间不是 JSON 数组，试下一组
      }
    }
  }
  if (!list) return null;
  const app = list.find((a) => a.name === name);
  if (!app) return null;
  const env = (app.pm2_env ?? {}) as Record<string, unknown>;
  const rawArgs = env.args ?? [];
  return {
    name,
    pid: typeof app.pid === "number" ? app.pid : 0,
    status: typeof env.status === "string" ? env.status : "unknown",
    restarts: typeof env.restart_time === "number" ? env.restart_time : 0,
    unstableRestarts: typeof env.unstable_restarts === "number" ? env.unstable_restarts : 0,
    startedAt: typeof env.pm_uptime === "number" ? new Date(env.pm_uptime).toISOString() : "",
    args: Array.isArray(rawArgs) ? rawArgs.map(String) : [],
  };
}

/** pid 探活：ESRCH=不存在；EPERM=存在但无权限（按存活处理，Windows/容器常见） */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** --flag 值提取（首个匹配），无值/无 flag 返回 undefined */
export function flagValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** 该位置是否为 consumedFlag 本体或其值（consumed flags 由 spec.buildArgs 重写，不再透传） */
export function isConsumedFlag(argv: string[], i: number, consumed: string[]): boolean {
  for (let j = 0; j < argv.length; j++) {
    const tok = argv[j];
    if (tok !== undefined && consumed.includes(tok)) {
      if (j === i) return true;
      if (j + 1 === i) return true;
    }
  }
  return false;
}
