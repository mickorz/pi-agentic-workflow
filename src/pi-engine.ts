/**
 * pi-engine —— 根聚合层兼容入口（v3 9.1，Batch 0-A）
 *
 * core（engine.ts）不再兜底 PiAgentAdapter / spawn 之后，本文件是 pi-agentic-workflow
 * 宿主的默认注入点：
 *  - piRunnerFactory：按 run 的 cwd / model 构造 PiAgentAdapter（原 engine 兜底语义等价迁移）
 *  - NodeSpawnCommandExecutor：原 workflow-runtime 的 spawn 语义（行为不变）
 *
 * 依赖方向：本文件属于根聚合层（可 import adapters）；core/engine 反向零依赖。
 * pi-code-mode 等其他宿主不使用本文件（自带 runner 与沙盒 commandExecutor）。
 */

import { createWorkflowEngine, type EngineConfig, type WorkflowEngine } from "@pi-agentic-workflow/core";
import { PiAgentAdapter } from "@pi-agentic-workflow/pi-adapter";
import { nodeSpawnCommandExecutor } from "./adapters/node/node-spawn-command-executor.js";
import { createObsidianCapabilityRegistry } from "@pi-agentic-workflow/obsidian-extension";
import { JsonlPersistence } from "@pi-agentic-workflow/storage-jsonl";
import { createRunApplicationService } from "@pi-agentic-workflow/web-server";
import type { ServiceConfig } from "@pi-agentic-workflow/web-server";

/** 根层 runner 工厂：等价迁移原 engine 兜底行为（cwd + defaultModel 按 run 构造） */
export function piRunnerFactory(ctx: { cwd: string; model?: string }): PiAgentAdapter {
  return new PiAgentAdapter({
    cwd: ctx.cwd,
    ...(ctx.model ? { defaultModel: ctx.model } : {}),
  });
}

/** 兼容 wrapper：缺省自动注入 Pi runner 工厂、Node spawn 命令执行器与 obsidian 能力注册表（对外行为与拆包前一致） */
export function createPiWorkflowEngine(config: EngineConfig = {}): WorkflowEngine {
  const cwd = config.baseDir ?? process.cwd();
  return createWorkflowEngine({
    ...config,
    ...(config.runner || config.runnerFactory ? {} : { runnerFactory: piRunnerFactory }),
    ...(config.commandExecutor ? {} : { commandExecutor: nodeSpawnCommandExecutor }),
    // 持久化介质缺省（core 无默认——红线）：JSONL 文件实现
    ...(config.persistence ? {} : { persistence: new JsonlPersistence({ baseDir: cwd }) }),
    // 领域能力（obsidian 三原语）由根层注册：core 不内置；行为与拆包前一致
    ...(config.capabilities ? {} : { capabilities: createObsidianCapabilityRegistry({ cwd }) }),
  });
}

/** 根层应用服务工厂：RunApplicationService 的缺省注入面（与 createPiWorkflowEngine 同一语义）。
 *  拆包前 run-service 直用的 engine 内建 obsidian 原语；拆包后 core 纯化，
 *  领域能力注册表改由根层注入（2026-12-08 拆包回归修复：微信/route in-process 链 obsidianWrite 断注）。 */
export function createPiRunApplicationService(config: ServiceConfig = {}) {
  const cwd = config.baseDir ?? process.cwd();
  return createRunApplicationService({
    ...config,
    ...(config.runner || config.runnerFactory ? {} : { runnerFactory: piRunnerFactory }),
    ...(config.commandExecutor ? {} : { commandExecutor: nodeSpawnCommandExecutor }),
    ...(config.capabilities ? {} : { capabilities: createObsidianCapabilityRegistry({ cwd }) }),
  });
}
