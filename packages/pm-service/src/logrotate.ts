/**
 * pm2-logrotate 装配（PM2 默认不轮转日志，长期运行会把 data/logs 撑爆）
 * 从 tools/wechat/setup-logrotate.py 通用化移植（2026-12-14）。幂等：已装则仅校验配置。
 *
 * 默认策略：每日 0 点滚动、保留 14 份、压缩、单文件 50M 兜底。
 *
 * Windows 坑：pm2 7 模块安装器优先 spawn bun（无 shell），需 bun.exe 在 PATH
 * （npm i -g bun 后把 node_modules/bun/bin/bun.exe 复制到 npm-global 根，否则 spawn ENOENT）。
 */
import { spawnSync } from "node:child_process";

export interface LogrotateConf {
  rotateInterval: string;
  retain: string;
  compress: string;
  max_size: string;
}

export const DEFAULT_LOGROTATE_CONF: LogrotateConf = {
  rotateInterval: "0 0 * * *",
  retain: "14",
  compress: "true",
  max_size: "50M",
};

function run(cmd: string[], timeout = 300_000): { status: number; stdout: string; stderr: string } {
  const r = spawnSync(cmd.join(" "), { shell: true, encoding: "utf8", timeout });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: (r.stderr ?? "") + (r.error ? r.error.message : "") };
}

/** 安装（缺则装）+ 逐项配置 + 回读校验。返回 0 = 就绪。 */
export function logrotateSetup(conf: Partial<LogrotateConf> = {}): number {
  const final = { ...DEFAULT_LOGROTATE_CONF, ...conf };
  const mods = run(["pm2", "jlist"]);
  if (!mods.stdout.includes("pm2-logrotate")) {
    process.stdout.write("未安装 pm2-logrotate，执行 pm2 install …\n");
    const r = run(["pm2", "install", "pm2-logrotate"]);
    if (r.status !== 0) {
      process.stderr.write(`[FAIL] 安装失败：${r.stderr.slice(-300)}\n`);
      if (process.platform === "win32") {
        process.stderr.write(
          "提示（Windows）：pm2 7 模块安装器优先 spawn bun——需 bun.exe 在 PATH" +
            "（npm i -g bun 后复制 node_modules/bun/bin/bun.exe 到 npm-global 根，否则 spawn ENOENT）\n",
        );
      }
      return 1;
    }
  }
  for (const [key, value] of Object.entries(final)) {
    run(["pm2", "set", `pm2-logrotate:${key}`, value]);
  }
  // 校验：逐 key 回读当前值（pm2 conf <key> 输出含实际值；无模块帮助模板干扰）
  const missing: string[] = [];
  for (const [key, value] of Object.entries(final)) {
    const cur = run(["pm2", "conf", `pm2-logrotate:${key}`], 60_000).stdout;
    if (!cur.includes(String(value))) missing.push(key);
  }
  if (missing.length > 0) {
    process.stderr.write(`[FAIL] 配置未生效：${missing.join(", ")}\n`);
    return 1;
  }
  process.stdout.write(`[PASS] pm2-logrotate 已就绪：${JSON.stringify(final)}\n`);
  return 0;
}
