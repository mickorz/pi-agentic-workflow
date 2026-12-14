/**
 * bin 入口：pm-service-autostart / pm-service-logrotate 共用本脚本。
 * bin 名取 process.argv[1] 的 basename（npm shim 下即 symlink 名）；
 * 直接 node cli.js 调用时按首参数分发。
 */
import { basename } from "node:path";
import { autostart, type AutostartMode } from "./autostart.js";
import { logrotateSetup } from "./logrotate.js";

function whichBin(): string {
  const self = basename(process.argv[1] ?? "");
  if (self.includes("autostart")) return "autostart";
  if (self.includes("logrotate")) return "logrotate";
  const first = process.argv[2] ?? "";
  if (first === "autostart" || first === "logrotate") {
    process.argv.splice(2, 1); // 消费掉子命令
    return first;
  }
  return "";
}

function flagValue(name: string): string | undefined {
  const argv = process.argv.slice(2);
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(): Promise<number> {
  const bin = whichBin();
  if (bin === "autostart") {
    const argv = process.argv.slice(2);
    const modeArg = argv.find((a) => a === "enable" || a === "--remove" || a === "--check");
    const mode: AutostartMode = modeArg === "--remove" ? "remove" : modeArg === "--check" ? "check" : "enable";
    const key = flagValue("--key");
    if (!key && process.platform === "win32") {
      process.stderr.write('用法：pm-service-autostart <enable|--remove|--check> --key <HKCU Run 键名>\n（--key 必填，防止装错身份；如 --key my-app-bot）\n');
      return 2;
    }
    return autostart(mode, key ?? "pm-service-resurrect");
  }
  if (bin === "logrotate") {
    return logrotateSetup({
      retain: flagValue("--retain"),
      max_size: flagValue("--max-size"),
      rotateInterval: flagValue("--rotate-interval"),
      compress: flagValue("--no-compress") !== undefined ? "false" : undefined,
    });
  }
  process.stderr.write(
    [
      "用法（二选一，bin 名即入口）：",
      "  pm-service-autostart <enable|--remove|--check> --key <HKCU Run 键名>   开机自启（登录拉起 pm2 快照）",
      "  pm-service-logrotate [--retain N] [--max-size S] [--rotate-interval CRON] [--no-compress]   日志滚动装配",
    ].join("\n") + "\n",
  );
  return 2;
}

main().then((code) => {
  process.exit(code);
});
