# @pi-agentic-workflow/web-server

`@pi-agentic-workflow/core` 的 **Web 宿主**：run 生命周期应用服务、审批 checkpoint 服务、Fastify REST/SSE 面、Worker 进程监督。**零领域感知**——gzh / huasheng 等根特化路由经 `domainRoutes` 插件注入，不在本包。

## 内容

- `RunApplicationService` / `createRunApplicationService` —— 唯一启动/取消/恢复入口：
  - 组合 `WorkflowEngine`（in-process）或 `RunSupervisor`（Worker 进程隔离）
  - 资源限额 `maxConcurrentRuns`、resume 副作用确认（interrupted 且有 journal 必须确认）
  - `ServiceConfig` 注入缝：`runner` / `runnerFactory` / `commandExecutor` / **`capabilities`**（领域能力注册表）/ `persistence`（缺省 JSONL）/ `supervisor`
- `CheckpointService` —— 持久化审批记录与决策
- `createWebApp(deps)` —— Fastify REST/SSE 应用工厂，全依赖可注入（测试 fake / 生产真实服务）
- `RunSupervisor` —— Worker 进程监督：IPC + 心跳超时 + 取消升级（SIGINT→SIGTERM）
- `resolveWebConfig` / `ProjectRegistry` / `buildOpenApiDocument` —— 配置、项目白名单、OpenAPI 契约
- `contracts/web` DTO —— `CheckpointRecordV2` / `RunDecision` / `RunStatusV2` / `WorkflowEventV1`，前端与宿主共享

## REST 面（13 端点）

```
GET  /api/health                                无敏感信息
GET  /api/projects                              白名单项目列表
GET  /api/projects/:id/workflows                安全枚举
POST /api/workflows/validate                    meta 解析+args 校验（不执行 JS）
POST /api/runs                                  启动（Idempotency-Key 幂等）→ 202 {runId}
GET  /api/runs?page&pageSize&status             历史（分页+状态过滤）
GET  /api/runs/:id                              Run Snapshot（含 checkpoints）
GET  /api/runs/:id/events?after&limit           增量事件（SSE: /api/runs/:id/stream）
POST /api/runs/:id/cancel                       幂等取消
POST /api/runs/:id/resume                       恢复（副作用确认）
GET  /api/runs/:id/checkpoints                  待审批清单
POST /api/runs/:id/checkpoints/:cid/decision    approve/reject（expectedVersion）
```

错误统一 `{ code, message, details?, requestId }`。

## 安全模型（默认全拒）

- 除 `/api/health` 外全部要求 **Bearer token**（绝不从 URL query 读，SSE 同规）
- 带 Origin 头时仅允许**本机同源**（跨站全拒，防 CSRF）；CORS 默认不加任何 `Access-Control-Allow-*` 头
- POST body JSON Schema 校验；每 IP 滑动窗口限流（缺省 60s / 600 次）+ 全局 1MB body 上限
- 仅监听 `127.0.0.1`（远程访问需宿主自担反代与鉴权）

## 安装

```bash
npm install @pi-agentic-workflow/web-server
```

要求 Node >= 22。依赖 `fastify`。

## 最小接入

```ts
import { createWebApp, RunApplicationService, resolveWebConfig, ProjectRegistry } from "@pi-agentic-workflow/web-server"
import { JsonlPersistence } from "@pi-agentic-workflow/storage-jsonl"

const baseDir = process.cwd()
const service = new RunApplicationService({
  baseDir,
  persistence: new JsonlPersistence({ baseDir }),
  runnerFactory,        // Agent 注入（见 pi-adapter / core README）
  commandExecutor,      // command() 原语执行器
  capabilities,         // 领域能力注册表（obsidian 等，见 obsidian-extension README）
})
const config = resolveWebConfig() // 覆盖链：入参 > PI_WORKFLOW_WEB_PORT 环境变量 > pi-workflow.config.json > 安全缺省（127.0.0.1:4317，token 每次随机生成，控制台输出）
const app = createWebApp({ config, service, registry: new ProjectRegistry(roots), version: "1.0.0" })
await app.listen({ port: config.port, host: config.host })
```

**领域能力提示**：本包**不含** obsidian 等领域能力——直用 `RunApplicationService` 而不传 `capabilities` 时，声明了 `meta.capabilities` 的 workflow 将无领域能力可用（写面原语 ReferenceError）。根仓库提供了带全套缺省注入的组合工厂（Pi runner + Node spawn commandExecutor + obsidian 注册表）：`src/pi-engine.ts` 的 `createPiRunApplicationService`。

## Worker 进程模式

`RunSupervisor` 把执行下沉到独立 Worker 子进程（`worker-main`），IPC 传事件 + 心跳存活探测 + 取消升级。参考实现与启动协议见根仓库 `src/server/worker-main.ts`；in-process（`service` 直组 engine）与 Worker 模式对 `createWebApp` 完全同形。

## 参考

- 完整生产组合：根仓库 `src/cli/commands/web.ts`（Web 工作台）/ `wechat.ts`（微信 Gateway）
- 领域路由注入示例：根仓库 `src/server/app` 相关（gzh 排版预览、huasheng 编辑器静态托管）
- 测试：`tests/unit/web-*.test.ts`（contract / rest / sse / security / security-extra / projects）

## License

MIT
