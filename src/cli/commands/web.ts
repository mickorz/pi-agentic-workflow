/**
 * pi-workflow web —— 本地 Web Server 启动命令（V2-P1 P1-01）
 *
 * 用法：pi-workflow web [--host 127.0.0.1] [--port 4317] [--config <dir>]
 * 配置：CLI flags > 环境变量(PI_WORKFLOW_WEB_PORT) > pi-workflow.config.json web 段 > 缺省。
 * 安全：仅 127.0.0.1；token 每次启动随机生成并打印（P1-06 起强制校验）。
 * Ctrl-C：优雅关停（停接新请求并等待在途完成；不触碰任何 Run——WG-007 同语义）。
 */

import { resolveWebConfig } from "@pi-agentic-workflow/web-server";
import { createWebApp } from "@pi-agentic-workflow/web-server";
import { ProjectRegistry } from "@pi-agentic-workflow/web-server";
import { RunSupervisor } from "@pi-agentic-workflow/web-server";
import { RunApplicationService } from "@pi-agentic-workflow/web-server";
import type { FastifyInstance } from "fastify";
import { resolveVaultRoot, registerGzhRoutes, deriveImgSecret, GZH_ERROR_STATUS } from "../../server/gzh-routes.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function web(argv: string[]): Promise<number> {
  const flag = (name: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const host = flag("--host");
  const portRaw = flag("--port");
  const port = portRaw !== undefined ? Number(portRaw) : undefined;
  if (port !== undefined && (!Number.isInteger(port) || port <= 0 || port >= 65536)) {
    process.stderr.write(`--port 非法：${portRaw}\n`);
    return 2;
  }
  const configDir = flag("--config");

  const config = resolveWebConfig({
    ...(host ? { host } : {}),
    ...(port !== undefined ? { port } : {}),
    ...(configDir ? { configDir } : {}),
  });

  // V2-P1-04：装配真实执行栈（Worker 进程隔离 + 白名单）
  const baseDir = process.cwd();
  const supervisor = new RunSupervisor({
    baseDir,
    maxConcurrentRuns: config.maxConcurrentRuns,
  });
  const service = new RunApplicationService({
    baseDir,
    maxConcurrentRuns: config.maxConcurrentRuns,
    supervisor,
  });
  const registry = new ProjectRegistry(config.projectRoots);

  // GZH 排版工作台:vault root 解析失败不阻塞 Server(仅不注册 gzh 路由,启动横幅提示)
  const gzhVaultRoot = resolveVaultRoot(process.cwd());

  // 静态工作台:web/dist 与 huasheng 编辑器按包根定位(向上找 package.json,不依赖 dist 层级)
  let pkgRoot = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6 && !fs.existsSync(path.join(pkgRoot, "package.json")); i += 1) {
    pkgRoot = path.dirname(pkgRoot);
  }
  const webDist = path.join(pkgRoot, "web", "dist");
  const huashengDir = path.join(pkgRoot, "thirdparties", "huasheng_editor");

  const app = createWebApp({
    config,
    service,
    registry,
    version: process.env.npm_package_version ?? "0.1.0",
    // 领域路由插件注入（gzh 留根；web-server 包零领域感知）
    ...(gzhVaultRoot
      ? {
          domainRoutes: {
            errorStatusMap: GZH_ERROR_STATUS,
            register: (app: FastifyInstance) => {
              registerGzhRoutes(app, { vaultRoot: gzhVaultRoot, imgSecret: deriveImgSecret(config.token) });
            },
          },
        }
      : {}),
    ...(fs.existsSync(webDist) ? { webDist } : {}),
    ...(fs.existsSync(huashengDir) ? { huashengDir } : {}),
  });

  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Web Server 启动失败：${msg}\n`);
    return 1;
  }

  process.stdout.write(
    [
      `pi-workflow web 已启动：http://${config.host}:${config.port}`,
      `本地访问 token（本次会话）：${config.token}`,
      `用法示例：curl -H "Authorization: Bearer ${config.token}" http://${config.host}:${config.port}/api/projects`,
      `注意：token 仅接受 Authorization/X-PI-Workflow-Token 头，不走 URL query；跨 Origin 请求全拒。`,
      `健康检查（免 token）：curl http://${config.host}:${config.port}/api/health`,
      `项目白名单（${config.projectRoots.length}）：${config.projectRoots.join(", ")}`,
      ...(fs.existsSync(webDist)
        ? [`工作台：http://${config.host}:${config.port}/gzh-preview（打开后粘贴上方 token）`]
        : []),
      ...(registry.warnings.length > 0 ? registry.warnings : []),
      `Ctrl-C 优雅停止（运行中 Run 不受影响）`,
    ].join("\n") + "\n",
  );

  await new Promise<void>((resolve) => {
    process.once("SIGINT", () => {
      void app.close().finally(resolve);
    });
    process.once("SIGTERM", () => {
      void app.close().finally(resolve);
    });
  });
  return 0;
}
