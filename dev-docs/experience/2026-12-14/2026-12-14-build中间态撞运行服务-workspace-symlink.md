# build 中间态撞运行中服务——workspace 新包 symlink 未建时崩溃重启会撞新 import

- 日期：2026-12-14（pm-service 包化时实录）
- 关键词：pm2、workspace symlink、npm install、崩溃重启、ERR_MODULE_NOT_FOUND

## 问题现象

pm-service 包化改造进行到一半（`wechat-service.ts` 已改为 `import "@pi-agentic-workflow/pm-service"`，
但尚未跑 `npm install` 建立 workspace symlink）时，全量 `npm run build` 改写了 `dist/`。
此时 pm2 托管的 wechat-bot 服务正好崩溃重启（另有一个既有的启动错误在循环），
新进程经 tsx 加载了新 `src/cli/commands/wechat-service.ts`，立刻报：

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@pi-agentic-workflow/pm-service'
  imported from src\cli\commands\wechat-service.ts
```

## 排查过程

- `pm2 jlist` 看 restart_time 已 1500+，err 日志按时间戳分段定位；
- 早于改造时间（09:13 起）的报错是 `channel/dist/thirdparties/.../auth.ts` 缺失（既有问题，另一条线）；
- 改造期间（16:41）出现一条 `pm-service` 找不到——与 `npm install` 的执行时序对上。

## 根因

两个因素叠加：

1. pm2 `exp_backoff_restart_delay` 会在进程崩溃后自动拉起——**改代码期间服务进程可能随时重新加载半成品状态**；
2. 新增 workspace 包后，`import "@scope/new-pkg"` 要等 `npm install` 才有 symlink，
   而「改源码 → build」与「npm install」之间没有原子性。

## 解决方案

- `npm install`（补 symlink）后 restart 服务一次，err 回到既有错误形态（不再出现 pm-service 报错），瞬态污染消除。
- 流程约定：**新增 workspace 包的改造，源码 import 与 `npm install` 应尽量同批完成**；
  若服务正在跑，build 后主动 `service restart` 一次并看 err 尾行，确认没有撞出中间态错误。

## 预防/注意事项

- pm2 服务对「工作区半成品」没有隔离：开发期改 CLI 依赖面 + rebuild 时，先想一下后台服务会不会在窗口期内重启。
- 判定「是不是我弄坏的」用时间戳分段：err 日志逐时间戳 `sort | uniq -c`，早于开工时间的错误另行归因。
- 既有崩溃循环（如本例的 `pi-wechat-assistant` thirdparties 缺失）不要顺手修，先划界记录，避免改动范围失控。
