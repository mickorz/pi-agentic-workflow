# pm-service 包化设计（开机自启 + PM2 后台托管，通用化抽包）

- 日期：2026-12-14
- 状态：已实施
- 来源：评估「本项目的开机运行 / 后台运行 pm 模块能否封装成 package 给其他项目复用」，结论能且值得拆
- 相关代码：`packages/pm-service/`（新包）、`src/cli/commands/wechat-service.ts`（瘦身为业务装配层）

## 1. 背景与目标

微信服务线沉淀了一套 PM2 后台托管能力：`wechat service start/stop/status/restart`
（`src/cli/commands/wechat-service.ts`，456 行）+ 开机自启（`tools/wechat/setup-autostart.py`）
+ 日志滚动（`tools/wechat/setup-logrotate.py`）+ 单实例锁（`packages/channel/gateway/service-lock.ts`，本就零业务字眼）。

评估结论：约 70% 是通用部署层逻辑（pm2 调用、jlist 解析、ecosystem 生成、save 语义、自启、logrotate），
业务耦合点少且边界清晰（入口/args/env、混跑互斥、活跃 run 守卫、status 业务聚合行）。
目标：抽出新包 `@pi-agentic-workflow/pm-service`，其他 Node 项目装包即得同款后台托管 + 开机自启能力；
本仓微信线改为业务装配层，行为与输出契约不变。

## 2. 分层边界

```
packages/pm-service（部署层，零依赖，只碰 node 内置模块 + pm2 CLI）
  pm2.ts        Pm2Runner（shell 调用）/ jlist 解析 / pid 探活 / flag 工具
  ecosystem.ts  ecosystem.config.cjs 生成（参数化：name/script/nodeArgs/args/env/cwd/日志）
  lifecycle.ts  start/stop/restart/status 生命周期 + hooks（startGuard/stopGuard/statusLines）
  autostart.ts  开机自启（Windows: HKCU Run 键 + pm2 resurrect；macOS: pm2 startup）
  logrotate.ts  pm2-logrotate 装配（按天滚动/保留/压缩/单文件兜底）
  cli.ts        bin 入口：pm-service-autostart / pm-service-logrotate

业务装配层（wechat-service.ts，留在 src/cli/commands）
  spec：appName=wechat-bot、entry=src/cli/index.ts、nodeArgs=--import tsx、
        buildArgs=wechat start + consumed flags 重写、env PI_WECHAT_SERVICE=1
  hooks：startGuard=单实例锁混跑互斥（channel/service-lock）、
         stopGuard=活跃 workflow 守卫（core/listRuns）、
         statusLines=锁/Bot 连接/运营统计/版本指纹聚合（channel/bot-status+bot-stats）

运行时（不动，仍在 channel）：service-lock.ts（单实例互斥）、service-shutdown.ts（shutdown message 优雅停止）
  —— 锁与优雅停止是运行时语义（前台/后台共享 Bot 启动层），不是部署管理，不随包迁移；
     包通过 startGuard hook 间接消费锁。
```

## 3. 包 API

```ts
// pm2.ts
export interface Pm2Result { ok: boolean; stdout: string; stderr: string; status: number | null }
export type Pm2Runner = (args: string[]) => Pm2Result;
export function createShellPm2Runner(): Pm2Runner;          // Windows pm2 是 .cmd，必须 shell:true
export function findPm2App(runner, name?): Pm2AppInfo | null; // jlist 杂音容忍解析
export function pidAlive(pid: number): boolean;
export function flagValue(argv: string[], name: string): string | undefined;

// ecosystem.ts
export interface ServiceAppSpec {
  name: string;                                  // pm2 app name
  script: string;                                // 入口绝对路径
  nodeArgs?: string;                             // 如 "--import file:///.../tsx/dist/loader.mjs"
  buildArgs: (dataDir: string, flags: string[]) => string[];  // consumed flags 重写后的完整 args
  env?: Record<string, string>;
  cwd: string;
  consumedFlags?: string[];                      // 被重写为绝对路径、不再透传的 flags（如 --data/--registry）
  defaultDataDir?: string;                       // status/stop 解析 data 目录的缺省（缺省 cwd/.pm-service）
}
export function writeEcosystemConfig(spec, dataDir, flags): { configPath: string; entryMissing?: string };

// lifecycle.ts
export interface LifecycleHooks {
  startGuard?: (dataDir: string) => string | null;   // 返回文案 → 拒绝启动（exit 2）
  stopGuard?: () => string | null;                   // 返回文案 → 拒绝 stop/restart（--force 在包内跳过）
  statusLines?: (ctx: { app: Pm2AppInfo | null; dataDir: string; holderPid: number })
    => { lines: string[]; healthy: boolean };        // 业务聚合行 + 综合健康判定
}
export function pmService(argv: string[], spec, hooks?, runner?): Promise<number>;
// 子命令：start/stop/restart/status；未注册 stop 幂等 0；restart 未注册 exit 2

// autostart.ts / logrotate.ts
export function autostart(mode: "enable"|"remove"|"check", keyName: string): Promise<number>;
export function logrotateSetup(conf?): Promise<number>;
```

## 4. 生命周期行为契约（与现有 wechat service 逐条对齐）

| 命令 | 行为 | 退出码 |
|---|---|---|
| start | probe pm2（`--version`）→ startGuard → delete 同名残留 → 写 ecosystem → `pm2 start <config>` → `pm2 save` | 0 成功 / 1 失败 / 2 守卫拒绝 |
| stop | findApp（未注册→提示 0）→ stopGuard（--force 跳过）→ `pm2 stop` → `pm2 delete` → `pm2 save` | 0 / 1 / 2 |
| restart | findApp（未注册→提示先 start，exit 2）→ stopGuard → `pm2 restart` | 0 / 1 / 2 |
| status | findApp → resolveDataDir（--data flag > PM2 注册 args > spec.defaultDataDir）→ 通用行（PM2 进程态/data/崩溃 err 尾行/日志路径）→ statusLines hook 行 | hook.healthy 或 online → 0，否则 1 |

start/stop 后必 `pm2 save`：resurrect 恢复的是 save 时刻快照，不刷则登录时旧状态复活/新启动丢失。

## 5. 必须随包带走的踩坑结晶（都写在对应源码注释里）

1. **PM2 7 对 .ts 入口默认选 bun interpreter**，无 bun 时静默假 online（零日志）→ 强制 `interpreter: "node"` + `node_args: "--import <tsx>"`。
2. **Windows 下 pm2 是 .cmd**，Node 安全限制必须 `shell:true` 调用（DEP0190：整条命令字符串而非 args 数组 + shell）。
3. **jlist 输出带 `[PM2]` 日志杂音** → 中括号区间扫描式 JSON 解析（首个可解析数组即用）。
4. **ecosystem args 必须数组形态**：拼接字符串会在 Windows/含空格路径下拆错。
5. **`pm2 restart` 不刷新 args**：改启动参数必须 delete + start。
6. **Windows 自启用 HKCU Run 键**（用户登录触发，免管理员）而非 schtasks ONLOGON（需管理员）；拉起的是 `pm2 save` 快照。
7. **pm2-logrotate 在 Windows 安装需 bun.exe 可被无 shell spawn**（pm2 7 模块安装器优先 spawn bun）。
8. **stop 也要 save**：停止意图落盘，否则登录时 resurrect 把停掉的服务又拉起来。

## 6. CLI bin（给其他项目开箱用）

- `pm-service-autostart <enable|--remove|--check> --key <注册表键名>`（必填 --key，防止装错身份）
- `pm-service-logrotate [--retain N] [--max-size S]`（默认：按天 0 点、14 份、压缩、50M 兜底）

本仓 `tools/wechat/setup-autostart.py` / `setup-logrotate.py` 保留可用（已验证路径），README 标注通用版走包 CLI。

## 7. 测试

- `tests/unit/pm-service.test.ts`：包级单测（fake runner 注入）——jlist 解析（正常/杂音/坏 JSON）、
  start 守卫拒绝与配置契约（绝对路径/env/优雅停止/数组形态）、残留 delete+start、
  stop 序列 stop→delete→save、restart 未注册拒绝、status dataDir 解析链与退出码、
  autostart/logrotate 纯逻辑（命令序列断言，不真装）。
- `tests/unit/wechat-service.test.ts`：瘦身后改为装配层视角——spec 构建（tsx 入口/consumed flags）、
  hooks 行为（锁互斥/活跃 run 守卫/status 聚合行），通用断言迁往包级测试。
- 验收：`npm run build` 全绿 + `npm test` 全绿 + `wechat service status` 手动冒烟不变。

## 8. 不做的事（边界）

- 不动 `channel/gateway/service-lock.ts`、`service-shutdown.ts`（运行时语义，非部署层）。
- 不把 ecosystem 里 `shutdown_with_message`/`kill_timeout` 之外的停止协议搬进包——那是运行时约定。
- 不新增第三方依赖：包只用 node 内置模块 + 外部 pm2 CLI。
- `--force` 语义只作用于 stopGuard（活跃任务守卫），不越过 startGuard（混跑互斥：持有者活着就该拒绝）。
