/**
 * @pi-agentic-workflow/web-server —— core 的 Web 宿主（Batch 2：物理搬迁）
 *
 * 内容：
 *  - RunApplicationService / CheckpointService（run 生命周期与审批服务）
 *  - createWebApp（Fastify REST/SSE，领域路由经 deps.domainRoutes 插件注入）
 *  - RunSupervisor（Worker 进程监督：IPC + 心跳 + 取消升级）
 *  - WebServerConfig / ProjectRegistry（白名单）/ OpenAPI 契约
 *  - contracts/web（DTO 与状态机类型，供前端与宿主共享）
 *
 * 领域路由（gzh / huasheng）留根项目——经 `domainRoutes` 注入，本包零领域感知。
 */

// 应用服务
export { RunApplicationService, ServiceError, createRunApplicationService } from "./application/run-service.js"
export type {
  StartRunOptions,
  ResumeOptions,
  ServiceConfig,
  ServiceErrorCode,
  RunDetail,
} from "./application/run-service.js"
export { CheckpointService } from "./application/checkpoint-service.js"

// Web 应用与契约
export { createWebApp } from "./app.js"
export type { WebAppDeps } from "./app.js"
export { resolveWebConfig, DEFAULT_WEB_CONFIG, generateWebToken, type WebServerConfig } from "./config.js"
export { API_ROUTES, buildOpenApiDocument, type ApiErrorCode } from "./contract.js"
export { ProjectRegistry, ProjectError } from "./projects.js"

// Worker 监督
export { RunSupervisor } from "./worker-supervisor.js"
export type { SupervisorConfig } from "./worker-supervisor.js"

// web DTO（前端/宿主共享）
export type { CheckpointRecordV2, RunDecision, RunStatusV2, WorkflowEventV1, StartRunInputV2 } from "./web.js"
export { toV2Event } from "./web.js"

// 审批终端通道（CLI resume 交互）
export { createTerminalCheckpointProvider } from "./checkpoint/terminal-provider.js"
export type { ConfirmChannel } from "./checkpoint/terminal-provider.js"
