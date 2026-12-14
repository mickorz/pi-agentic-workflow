/**
 * ecosystem.config.cjs 生成（部署层通用件；从 wechat-service.ts 通用化抽取，2026-12-14）
 *
 * 契约：
 *  - 配置写入 <dataDir>/ecosystem.config.cjs（service start 重写，请勿手工编辑）
 *  - 日志锚定 <dataDir>/logs/<name>-{out,err}.log
 *  - consumedFlags（如 --data/--registry）由 spec.buildArgs 重写为绝对路径后不再透传，
 *    其余 flags 原样追加——透传保持数组形态（拼接字符串会在 Windows/空格路径下拆错）
 *
 * 踩坑结晶：
 *  - PM2 7 对 .ts 入口自动选 interpreter 时优先 bun；无 bun 时进程静默假 online、零日志。
 *    所以 TS 入口必须显式 interpreter:"node" + node_args:"--import <tsx loader>"（调用方解析好传入）。
 *  - shutdown_with_message + kill_timeout：优雅停止走 stdin message，超时兜底强杀——
 *    运行时侧需配套监听 process message 后自行 exit(0)（本包不管运行时协议）。
 *  - exp_backoff_restart_delay + min_uptime + max_restarts：崩溃退避，防无限重启风暴。
 *  - restart 不刷新 args：改启动参数必须 delete + start（lifecycle.ts 的 start 已处理残留清理）。
 *  - start/stop 后必须 pm2 save，否则开机 resurrect 恢复的是旧快照（lifecycle.ts 负责）。
 */
import fs from "node:fs";
import path from "node:path";
import { flagValue, isConsumedFlag } from "./pm2.js";

/** 服务应用规格：调用方描述「要把什么跑成 pm2 后台服务」 */
export interface ServiceAppSpec {
  /** pm2 app name（jlist/stop/restart 按此定位） */
  name: string;
  /** 入口脚本绝对路径（.ts 入口必须同时给 nodeArgs 指定 node loader） */
  script: string;
  /** 传给 node 的参数，如 "--import file:///…/tsx/dist/loader.mjs"（.ts 入口必填，防 PM2 7 选 bun 假 online） */
  nodeArgs?: string;
  /**
   * 构建 pm2 args：返回完整启动参数数组（含 consumedFlags 重写为绝对路径后的版本）。
   * 包再把 flags 中未被 consumedFlags 消费的剩余项原样追加在尾部。
   */
  buildArgs: (dataDir: string, flags: string[]) => string[];
  /** 注入服务进程的环境变量（如服务模式标记，供运行时区分前台/后台） */
  env?: Record<string, string>;
  /** 服务进程 cwd（ecosystem 锚定） */
  cwd: string;
  /** 被重写为绝对路径、不再透传的 flags（典型：--data/--registry/--scripts） */
  consumedFlags?: string[];
  /** status/stop 解析 data 目录的缺省值（缺省 <cwd>/.pm-service） */
  defaultDataDir?: string;
}

/** data 目录解析链：--data flag > PM2 注册 args 中的 --data > spec.defaultDataDir */
export function resolveDataDir(spec: ServiceAppSpec, flags: string[], app: { args: string[] } | null): string {
  const v = flagValue(flags, "--data") ?? (app ? flagValue(app.args, "--data") : undefined);
  return path.resolve(v ?? spec.defaultDataDir ?? path.join(spec.cwd, ".pm-service"));
}

/** 拼装最终 args：spec.buildArgs 结果 + flags 中未被 consumedFlags 消费的剩余项 */
function buildServiceArgs(spec: ServiceAppSpec, dataDir: string, flags: string[]): string[] {
  const consumed = spec.consumedFlags ?? [];
  const rest: string[] = [];
  for (let i = 0; i < flags.length; i++) {
    if (isConsumedFlag(flags, i, consumed)) continue;
    rest.push(flags[i]!);
  }
  return [...spec.buildArgs(dataDir, flags), ...rest];
}

/** 生成 ecosystem 配置（幂等重写）。entry 缺失时返回 entryMissing 提示，不写文件。 */
export function writeEcosystemConfig(
  spec: ServiceAppSpec,
  dataDir: string,
  flags: string[],
): { configPath: string; entryMissing?: string } {
  const dataAbs = path.resolve(dataDir);
  if (!fs.existsSync(spec.script)) return { configPath: "", entryMissing: spec.script };
  if (/\.[cm]?tsx?$/.test(spec.script) && !spec.nodeArgs) {
    return { configPath: "", entryMissing: `${spec.script}（.ts 入口需 spec.nodeArgs 指定 loader，防 PM2 7 选 bun 假 online）` };
  }

  const args = buildServiceArgs(spec, dataAbs, flags);
  fs.mkdirSync(path.join(dataAbs, "logs"), { recursive: true });
  const logOut = path.join(dataAbs, "logs", `${spec.name}-out.log`);
  const logErr = path.join(dataAbs, "logs", `${spec.name}-err.log`);
  const configPath = path.join(dataAbs, "ecosystem.config.cjs");
  const config = `/**
 * ${spec.name} service 自动生成（pm-service service start；请勿手工编辑，重跑 start 会重写）
 * 形态：单进程 fork；停止走 shutdown message 优雅停止（kill_timeout 兜底强杀）
 */
module.exports = {
  apps: [
    {
      name: ${JSON.stringify(spec.name)},
      script: ${JSON.stringify(spec.script)},
      interpreter: "node", // PM2 7 对 .ts 默认选 bun（无 bun 时静默起不来，online 假象零日志），强制 node
${spec.nodeArgs ? `      node_args: ${JSON.stringify(spec.nodeArgs)},\n` : ""}      // 参数保持数组形态：含空格路径由 PM2 自行处理边界（拼接字符串会在 Windows/空格路径下拆错）
      args: ${JSON.stringify(args)},
      cwd: ${JSON.stringify(path.resolve(spec.cwd))},
      exec_mode: "fork",
      instances: 1,
      shutdown_with_message: true,
      kill_timeout: 10000,
      exp_backoff_restart_delay: 1000,
      min_uptime: "30s",
      max_restarts: 10,
      env: ${JSON.stringify(spec.env ?? {})},
      out_file: ${JSON.stringify(logOut)},
      error_file: ${JSON.stringify(logErr)},
      merge_logs: true,
      time: true,
    },
  ],
};
`;
  fs.writeFileSync(configPath, config, "utf8");
  return { configPath };
}
