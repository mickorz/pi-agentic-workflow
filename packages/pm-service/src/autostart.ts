/**
 * 开机自启（登录触发拉起 pm2 快照）：Windows=HKCU Run 键 + pm2 resurrect；macOS=pm2 startup(launchd)
 * 从 tools/wechat/setup-autostart.py 通用化移植（2026-12-14），键名参数化。
 *
 * 平台方案依据（勿改回 schtasks）：
 *  - Windows：schtasks ONLOGON 需管理员权限，故不用；HKCU\...\Run 键用户登录触发、免管理员，
 *    执行 `pm2 resurrect` 恢复 `pm2 save` 的进程快照（不引 pm2-installer 等重装方案）。
 *  - macOS：`pm2 startup`（launchd，官方路径）会输出需 sudo 的注册指令——本函数代跑并回显，
 *    用户按提示执行 sudo 命令后生效。
 *
 * 注意：
 *  - 自启拉起的是「快照时刻在跑的应用」——service start/stop 后需重跑 enable 刷新快照（内部会 pm2 save）。
 *  - 凭据失效时自启仍拉起进程，服务侧 status 应能报出（本包不管业务健康）。
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";

export type AutostartMode = "enable" | "remove" | "check";

interface CmdResult {
  status: number;
  stdout: string;
  stderr: string;
}

function run(cmd: string[], timeout = 120_000): CmdResult {
  const r = spawnSync(cmd.join(" "), { shell: true, encoding: "utf8", timeout });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: (r.stderr ?? "") + (r.error ? r.error.message : "") };
}

/** pm2 可执行文件绝对路径（写自启项用绝对路径——登录时刻 Run 键的 PATH 可能与终端不同） */
function pm2Path(): string {
  const finder = process.platform === "win32" ? "where" : "which";
  const r = run([finder, "pm2"]);
  const first = r.stdout.trim().split(/\r?\n/)[0] ?? "";
  if (r.status !== 0 || !first) {
    throw new Error("未找到 pm2（npm i -g pm2）");
  }
  return first;
}

function saveSnapshot(): number {
  const pm2 = pm2Path();
  const save = run([pm2, "save"]);
  if (save.status !== 0) {
    process.stderr.write(`[FAIL] pm2 save 失败：${save.stderr.slice(-200)}\n`);
    return 1;
  }
  return 0;
}

function windowsEnable(keyName: string): number {
  const pm2 = pm2Path();
  if (saveSnapshot() !== 0) return 1;
  // HKCU Run 键（免管理员）；cmd 包装避免引号解析问题
  const val = `cmd /c "${pm2}" resurrect`;
  const create = run(["reg", "add", RUN_KEY, "/v", keyName, "/t", "REG_SZ", "/d", val, "/f"]);
  if (create.status !== 0) {
    process.stderr.write(`[FAIL] reg add 失败：${create.stderr.slice(-200)}\n`);
    return 1;
  }
  const q = run(["reg", "query", RUN_KEY, "/v", keyName]);
  if (q.status !== 0 || !q.stdout.includes("pm2")) {
    process.stderr.write("[FAIL] 写入后查询不到（异常）\n");
    return 1;
  }
  process.stdout.write(
    [
      `[PASS] Windows 自启已启用：HKCU Run 键 ${keyName} → pm2 resurrect（快照已 pm2 save）`,
      `      注意：之后改动服务（start/stop）需重跑本命令刷新快照`,
    ].join("\n") + "\n",
  );
  return 0;
}

function windowsRemove(keyName: string): number {
  const r = run(["reg", "delete", RUN_KEY, "/v", keyName, "/f"]);
  if (r.status !== 0 && !r.stderr.includes("找不到")) {
    process.stderr.write(`[FAIL] 删除失败：${r.stderr.slice(-200)}\n`);
    return 1;
  }
  process.stdout.write("[PASS] 已删除用户级自启项\n");
  return 0;
}

function windowsCheck(keyName: string): number {
  const q = run(["reg", "query", RUN_KEY, "/v", keyName]);
  const last = q.stdout.trim().split(/\r?\n/).pop()?.trim() ?? "";
  process.stdout.write(q.status === 0 ? `[状态] 自启已启用：${last}\n` : "[状态] 未启用\n");
  return 0;
}

function macosEnable(): number {
  pm2Path();
  if (saveSnapshot() !== 0) return 1;
  const startup = run(["pm2", "startup"]);
  // pm2 startup 输出含需 sudo 执行的注册命令——原样回显让用户执行
  if (startup.stdout.trim()) process.stdout.write(startup.stdout.trim() + "\n");
  if (startup.stderr.trim()) process.stdout.write(startup.stderr.trim() + "\n");
  process.stdout.write("[PASS] macOS：按上方 pm2 输出的 sudo 命令注册 launchd 后自启生效（快照已 pm2 save）\n");
  return 0;
}

function macosRemove(): number {
  const r = run(["pm2", "unstartup"]);
  process.stdout.write(
    r.status === 0 ? "[PASS] 已注销 launchd 自启\n" : `[注意] pm2 unstartup：${r.stderr.slice(-200)}\n`,
  );
  return 0;
}

function macosCheck(): number {
  run(["pm2", "startup", "launchd"], 30_000);
  process.stdout.write("[状态] 见 pm2 输出（已注册的会提示）\n");
  return 0;
}

/**
 * 开机自启装配入口。
 * @param keyName Windows HKCU Run 键名（如 "pi-workflow-wechat-bot"）；macOS 忽略
 */
export function autostart(mode: AutostartMode, keyName: string): number {
  if (process.platform === "win32") {
    if (mode === "remove") return windowsRemove(keyName);
    if (mode === "check") return windowsCheck(keyName);
    return windowsEnable(keyName);
  }
  if (process.platform === "darwin") {
    if (mode === "remove") return macosRemove();
    if (mode === "check") return macosCheck();
    return macosEnable();
  }
  process.stderr.write(`[FAIL] 平台 ${process.platform} 暂不支持自启装配（Linux 可参考 pm2 startup systemd）\n`);
  return 1;
}

/** 供 cli.ts 定位本包（bin 从任意 cwd 调用都要能 import 到自身入口——实际无需，保留给测试） */
export function packageRoot(): string {
  return path.dirname(createRequire(import.meta.url).resolve("../package.json"));
}
