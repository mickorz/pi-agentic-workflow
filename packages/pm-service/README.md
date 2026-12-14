# @pi-agentic-workflow/pm-service

PM2 后台服务工具包：任意 Node 服务一条命令变成「pm2 托管 + 开机自启 + 日志滚动」。
零运行时依赖，只依赖全局 `pm2` CLI（`npm i -g pm2`）。

从 pi-agentic-workflow 微信服务线的 `wechat service` 命令族通用化抽取（2026-12-14），
上线前在微信 Bot 上跑了数月，PM2 的坑都已填（见文末「踩坑结晶」）。

## 快速上手（库）

```ts
import { pmService, type ServiceAppSpec } from "@pi-agentic-workflow/pm-service";

const spec: ServiceAppSpec = {
  name: "my-bot",
  script: "/abs/path/to/dist/cli.js",   // 入口绝对路径
  cwd: "/abs/path/to/repo",
  consumedFlags: ["--data"],            // 这些 flags 被重写为绝对路径，不再透传
  defaultDataDir: "/abs/path/to/.my-bot",
  env: { MY_SERVICE: "1" },             // 服务进程环境标记
  buildArgs: (dataDir, flags) => ["start", "--data", dataDir], // consumed 部分由你重写
};

// 对齐 pm2 语义：start / stop / restart / status（退出码 0=就绪，1=非 healthy，2=守卫拒绝/未注册）
await pmService({ argv: ["start", "--data", ".my-bot"], spec });
```

业务钩子（可选）：

```ts
await pmService({
  argv: ["start"],
  spec,
  hooks: {
    startGuard: (dataDir) => lockHeldElsewhere(dataDir) ? "已在运行（pid=…）" : null, // 混跑互斥
    stopGuard: () => activeJobs() ? "有任务在跑，--force 覆盖" : null,               // 停机保护
    statusLines: ({ app, dataDir }) => ({ lines: ["综合状态：healthy"], healthy: true }),
  },
});
```

## 快速上手（CLI bin）

```bash
# 开机自启：用户登录时 pm2 resurrect 恢复快照（Windows=HKCU Run 键免管理员；macOS=pm2 startup）
pm-service-autostart enable --key my-app-bot
pm-service-autostart --check --key my-app-bot
pm-service-autostart --remove --key my-app-bot

# 日志滚动：pm2-logrotate 按天滚动（默认保留 14 份、压缩、单文件 50M 兜底）
pm-service-logrotate
```

前提：全局装好 `pm2`。Windows 下 `pm2 install pm2-logrotate` 需要 `bun.exe` 在 PATH（见下）。

## API 一览

| 模块 | 导出 |
|---|---|
| `pm2` | `createShellPm2Runner` / `findPm2App` / `pidAlive` / `flagValue` / `Pm2Runner` |
| `ecosystem` | `ServiceAppSpec` / `writeEcosystemConfig` / `resolveDataDir` |
| `lifecycle` | `pmService` / `LifecycleHooks` |
| `autostart` | `autostart(mode, keyName)` |
| `logrotate` | `logrotateSetup(conf?)` / `DEFAULT_LOGROTATE_CONF` |

## 服务生命周期行为

- **start**：probe pm2 → startGuard → 清理同名残留 → 写 `<data>/ecosystem.config.cjs` → `pm2 start` → `pm2 save`
- **stop**：未注册幂等 0 → stopGuard（`--force` 跳过）→ `pm2 stop` → `pm2 delete` → `pm2 save`
- **restart**：未注册 exit 2 → stopGuard → `pm2 restart`（沿用现有配置，改参数需 stop 后重新 start）
- **status**：PM2 进程态 / data 目录 / 崩溃 err 尾行 / 日志路径 + statusLines 业务行；退出码即健康判定，可直接用于巡检脚本

`pm2 save` 在 start/stop 后都会执行：开机 resurrect 恢复的是 save 时刻快照，停止意图也要落盘，
否则登录时停掉的服务会被复活。

## 踩坑结晶（本包已内置处理，其他项目自建 pm2 体系时注意）

1. **PM2 7 对 `.ts` 入口自动选 bun interpreter**：无 bun 时进程静默假 online、零日志。
   `.ts` 入口必须 `interpreter: "node"` + `node_args: "--import <tsx loader>"`（spec 传入 `nodeArgs`）。
2. **Windows 下 pm2 是 `.cmd`**：Node spawn 必须 `shell: true`，且用整条命令字符串（DEP0190）。
3. **`pm2 jlist` 输出带 `[PM2]` 日志杂音**：不能直接 `JSON.parse`，需中括号区间扫描。
4. **ecosystem `args` 必须数组形态**：拼接字符串在 Windows/含空格路径下会拆错。
5. **`pm2 restart` 不刷新 args**：改启动参数必须 delete + start（本包 start 自带残留清理）。
6. **Windows 自启走 HKCU Run 键**而非 `schtasks ONLOGON`（后者要管理员）；拉起的是 `pm2 save` 快照。
7. **Windows 装 pm2-logrotate 需 `bun.exe` 可被无 shell spawn**：`npm i -g bun` 后把
   `node_modules/bun/bin/bun.exe` 复制到 npm-global 根，否则 `pm2 install` 报 ENOENT。
8. **优雅停止协议**：`shutdown_with_message: true` 后，pm2 stop 会向进程 stdin 发 message——
   运行时侧需监听并自行 exit(0)；`kill_timeout`（本包 10s）兜底强杀。运行时协议不在本包范围。

## 边界

- 不含运行时单实例锁与停止协议实现（前台/后台共享的启动层语义）——业务自备，经 hooks 接入。
- 自启只覆盖 Windows / macOS；Linux 参考 `pm2 startup`（systemd）自行装配。
