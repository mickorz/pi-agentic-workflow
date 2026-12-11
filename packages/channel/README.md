# @pi-agentic-workflow/channel

`@pi-agentic-workflow/core` 的外部 channel 接入层：微信 bot gateway、channel 无关的消息分发路由（dispatch）、通知 outbox、消息契约（contracts）与审计日志（audit）。宿主无关——Pi 引擎绑定由宿主装配（组合根在宿主 `src/gateway/wechat-app.ts`），新 channel（telegram/discord/...）照 wechat 模式加 `gateway/<name>/` 子目录即可。

## 子模块

| 子路径 | 内容 |
|---|---|
| `channel/gateway/*` | bot-stats、bot-status、catalog、message-inbox、service-lock、service-shutdown；`gateway/wechat/*`：bot-adapter、chat-log、mock-client、route-stub |
| `channel/dispatch/*` | dispatcher、intent-router、prefix-router、registry、task-store、conversation、limits、url-router、run-monitor、task-control、workflow-sources |
| `channel/notify/*` | notifier、outbox |
| `channel/contracts/*` | wx.ts 消息契约（BotInboundMessage / RoutePlan / WorkflowRegistration 等） |
| `channel/audit/*` | audit-log、redact |

依赖：仅 `@pi-agentic-workflow/core`（schema 校验）。

## 构建与使用

```bash
npm run build   # 在本包目录（宿主根 build 已自动先构建本包）
```

宿主（workspace 内）通过 `@pi-agentic-workflow/channel/<sub>/<file>.js` 子路径导入；
外部项目 `npm install @pi-agentic-workflow/channel` 后同样用法。
