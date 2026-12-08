# WCORE-B2B 执行报告 —— 五包结构补齐（packages/ 全量到位）

> 日期：2026-12-08
> 背景：用户明确期望完整五包物理到位（此前"先只发 core"策略下 packages/ 只有 core）。本批按用户意图调整，补齐其余四包。
> 验收=行为零变化 + 每包独立编译 + 全量回归 0 新失败。

## 一、最终包结构

```text
packages/
├─ core/                 @pi-agentic-workflow/core          编排内核（B2 已搬迁）：runtime×10 / engine / agent 缝 / events 协议 / run-store / validation / 三注入缝契约 / 能力注册缝
├─ storage-jsonl/        @pi-agentic-workflow/storage-jsonl core 持久化契约的 JSONL 文件实现（journal / JsonlPersistence / events sink）
├─ pi-adapter/           @pi-agentic-workflow/pi-adapter    AgentSessionRunner 的 Pi 实现（会话隔离 / 工具 profile / 模型解析）
├─ web-server/           @pi-agentic-workflow/web-server    Fastify REST/SSE + RunApplicationService + CheckpointService + RunSupervisor + web DTO + 审批终端通道
└─ obsidian-extension/   @pi-agentic-workflow/obsidian-extension  Obsidian 领域能力（vaultResolve / obsidian / obsidianWrite 经能力缝注册）+ 纯函数复用
```

依赖方向（全单向）：core ← storage-jsonl / pi-adapter / obsidian-extension；core + storage-jsonl + fastify ← web-server。

## 二、搬迁明细（git mv 保留历史）

| 包 | 搬入（原 src 路径 → 包 src） |
|---|---|
| storage-jsonl | persistence/journal.ts、persistence/jsonl-persistence.ts、events/jsonl-sink.ts |
| obsidian-extension | runtime/obsidian-reader.ts、obsidian-writer.ts、vault-resolver.ts、capabilities/obsidian.ts |
| pi-adapter | adapters/pi/pi-agent-adapter.ts、model-resolver.ts、tool-profiles.ts（schema-validator 已在 core/validation） |
| web-server | server/（app/config/contract/projects/static-routes/worker-supervisor）+ application/（run-service/checkpoint-service）+ checkpoint/terminal-provider + contracts/web.ts |

**留 src（根聚合，组合点与根特化）**：cli / agent-host / dispatch / gateway / notify / model-routing / audit / server/gzh-routes（根特化路由）/ server/worker-main（Worker 组合入口）/ pi-engine.ts（四缺省组合点）/ contracts/wx.ts（微信契约）/ adapters/node（Node spawn 执行器）。

## 三、关键改造：app.ts 领域路由插件化

web-server 包若直接 import 留根的 gzh-routes 就违反包边界。改造（v3 第十一章"领域路由经插件注入"的落地）：

- `WebAppDeps.gzhVaultRoot` 退役 → `domainRoutes?: { errorStatusMap?: Record<string, number>; register?: (app: FastifyInstance) => void }`
- 错误映射表与路由注册器均由根项目注入，包内零领域感知；
- 根项目 cli/web.ts 接线：`domainRoutes: { errorStatusMap: GZH_ERROR_STATUS, register: (app) => registerGzhRoutes(app, {...}) }`（errorStatusMap 必须随插件一起注入——gzh 测试首跑 500≠409 抓出）。

## 四、验收

| 验收项 | 结果 |
|---|---|
| 根 typecheck / build | PASS；**dist 无重复 core 副本**（core 经包名引用） |
| 五包独立编译 | core / storage-jsonl / obsidian-extension / pi-adapter / web-server 各自 `tsc` PASS |
| 全量回归 | 527 测试 / 482 过 / 22 失败——与基线逐条同名，0 新失败 |
| 冒烟 | 真实 agent run + 纯 command run 全过（新包产物链路） |

### 过程修复（搬迁连带，均小型）

| # | 问题 | 修复 |
|---|---|---|
| 1 | 新包 main/exports 指向不存在的 dist/index.js（rootDir=. 时产物在 dist/src/） | exports 改指 dist/src/index.js（对齐 tsc 实际产物路径） |
| 2 | web-server 包内解析不到兄弟 workspace 包 | 补 package.json dependencies（npm install 后根 hoisted 链接可达） |
| 3 | obsidian-extension 导出面不全（detectPython/vaultQuerySearch/MAX_CONTENT_BYTES 等测试与宿主需要） | index 补全量转出（含 web-server 的 generateWebToken / DEFAULT_WEB_CONFIG / ConfirmChannel / StartRunInputV2） |
| 4 | gzh-routes 测试用旧 gzhVaultRoot 选项 + 漏 errorStatusMap 注入 | 迁移到 domainRoutes 插件注入 |

## 五、发布矩阵（Batch 4 后续）

| 包 | 发布 |
|---|---|
| core | **首选**（已 pack/试装验证；README/接入指南就绪；publish 待 npm login） |
| storage-jsonl / pi-adapter / obsidian-extension | 可选随 core 同批发布（依赖 core ^0.1.0） |
| web-server | 可选（依赖 core + storage-jsonl + fastify；含 Worker 监督） |

## 六、遗留

- 同 B4 报告遗留清单（既有环境失败 22 个、SQLite Adapter 留宿主演进、publish 待 npm login）。
- 根 index.ts 的转出继续兼容（部分从包名、部分本地），Batch 后续可整理为纯包名 re-export。
