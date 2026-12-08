# WCORE-B1 执行报告 —— Batch 1：抽取 packages/core

> 日期：2026-12-08
> 依据：`dev-docs/research/2026-12-08-工作流执行架构与移植性评估.md` v3 第十章/十一章（Batch 1）
> 目标：能力注册缝 + RunManifest 拆分 + packages/core 包边界。验收=行为零变化 + core 纯度可验证。

## 一、交付清单

### 新文件（5）

| 文件 | 内容 |
|---|---|
| `src/runtime/capabilities.ts` | WorkflowCapabilityRegistry：领域能力注册缝（name/value/write/always 描述符；resolveForScript 按 `meta.capabilities` 声明 ∩ 注册 ∩（写面→authorized）解析 VM globals）。core 只认这个缝，不内置任何领域能力 |
| `src/capabilities/obsidian.ts` | obsidian 三原语注册（obsidian/vaultResolve 读面 always；obsidianWrite 写面 write:true 双条件门）——原 core 内联实现等价迁移；vaultQueryRead/Canonicalize 纯函数转出口供 agent-host 复用 |
| `packages/core/package.json` + `index.ts` + `tsconfig.json` | `@pi-agentic-workflow/core`：工作流执行内核包（源码重导出形态，Batch 2 物理搬迁）。导出面：runWorkflow/parseWorkflowScript/WorkflowError + 三注入缝（AgentSessionRunner/CommandExecutor/WorkflowPersistence，均无默认实现）+ WorkflowCapabilityRegistry + 引擎域/宿主域类型 + schema-validator。**独立 tsconfig 只编译 core 模块集**（排除 cli/server/dispatch/gateway/agent-host/adapters），core 纯度可编译验证 |
| 根 `package.json` | workspaces: packages/* |

### 修改（重点）

| 文件 | 改动 |
|---|---|
| `src/runtime/workflow-runtime.ts` | obsidian 三原语硬编码（~60 行）移除；VM globals 注入改为 `capabilities?.resolveForScript(meta.capabilities, authorized)`；WorkflowRunOptions.vaultResolver/obsidian 配置退役 → `capabilities?: WorkflowCapabilityRegistry` |
| `src/persistence/run-store.ts` | **RunManifest 拆分（v3 9.3）**：RunManifest 收窄为纯引擎域（runId/scriptHash/args/status/options...）；新增 HostExecutionMetadata（pid/ownerInstanceId/startedAt/leaseUntil/executionLocation）；RunManifestOnDisk = 引擎域+宿主域平铺（既有 manifest.json 兼容）；readManifest 返回 OnDisk；isPidAlive 可选化（pid 缺省=非进程模型=不存活） |
| 类型面切换 | engine/persistence-contract/jsonl-persistence/worker-supervisor/cli-shared/index 的 manifest 读写点 → RunManifestOnDisk（宿主域字段属磁盘扩展） |
| `src/cli/commands/stop.ts` | pid 缺失守卫（宿主非进程模型不可发信号） |
| `src/pi-engine.ts` | createPiWorkflowEngine 缺省注册 obsidian 能力注册表（cwd 绑定）——对外行为与拆包前一致 |
| `src/agent-host/task-control-facade.ts` | 纯函数 import 改走 capabilities/obsidian 转出口 |
| 测试 ×5 | vr-approval / vault-resolver / obsidian-reader / obsidian-writer 迁移到能力缝（`capabilities:` 替代旧 vaultResolver/obsidian 选项）；core-seams 增补包边界断言（core 模块零宿主层 import，只查 import 语句不误伤注释） |

## 二、关键设计决策

1. **能力缝取代硬编码原语**：core 提供 `WorkflowCapabilityRegistry`（通用机制），obsidian 三件变成根层注册的领域数据。语义对齐原实现：读面 always 注入（无声明要求）；写面 capabilities 声明 + authorized 双条件；未注册时脚本引用 → ReferenceError。
2. **RunManifest 拆分以类型先行**：引擎域/宿主域在类型上分离（core 契约只认 RunManifest），磁盘保持平铺兼容（`RunManifestOnDisk` 显式声明扩展）。**磁盘 host 子对象归位推迟到 SQLite Adapter**——JSONL 平铺无迁移收益，避免无语义的双形态分支。
3. **packages/core 源码重导出形态**：物理搬迁（文件移动+65 个测试 import 改写）推迟到 Batch 2 与宿主收口一起做。本批用**独立 tsconfig 只编译 core 模块集**验证包边界——core 内部若依赖宿主层会立刻编译失败，加上 core-seams 的 import 级断言，纯度双重可验证。
4. **pi-engine 缺省注册 obsidian**：根层组合点保证 CLI/Worker 行为零变化；其他宿主（pi-code-mode）不注册即无领域能力。

## 三、验收结果

| 验收项 | 结果 |
|---|---|
| typecheck / build | PASS |
| **core 纯度**：packages/core 独立 tsconfig（排除宿主层）编译 | PASS（core 模块集自洽） |
| core-seams 包边界断言 | PASS（core 模块 import 零宿主层零 Pi） |
| 能力缝行为回归（obsidian-reader/writer/vr-approval/vault-resolver/obsidian-workflows） | 46+40 测试全过（19 skip=python 守卫）；DSL 注入/语义失败/check 转换/写面授权门行为不变 |
| 全量回归 | 526 测试 / 481 过 / 22 失败——失败集与 Batch 0-C 基线逐条同名，**0 新失败** |
| 真实冒烟 | `pi-workflow run examples/smoke.js` completed（能力缝+manifest 拆分后全链路正常） |

### 过程中抓到并修复的问题

| # | 问题 | 根因 | 修复 |
|---|---|---|---|
| 1 | obsidian DSL 测试挂死→快速失败 `vault_root 未配置` | capability 的 obsidianExtra 漏传 `env`（vaultResolve 的 extra 传了） | obsidianExtra 补 env |
| 2 | obsidian 测试 cwd 错位 | obsCaps 帮助函数写死 process.cwd()，原 options 用 fixture root | cwd 参数化，调用点传 f.root |
| 3 | 测试迁移脚本两次执行残留重复行（obsidian-reader/writer 的 mkEnv 双声明） | 脚本无幂等保护 | 手工修复结构；教训：迁移脚本必须先查后插 |

## 四、遗留与下一步

- **Batch 2 宿主收口**：物理搬迁 packages/core（源码移动 + 65 测试 import 改写 + 构建拓扑序）；pi-adapter / storage-jsonl / web-server / obsidian-extension 包化；gzh/huasheng 路由插件化留根；磁盘 host 子对象归位（随 storage 换介质时做）。
- RunManifestOnDisk 平铺兼容在 SQLite Adapter 实现时改为 host 子对象形态（读兼容保留）。
- 既有环境失败 22 项不变（python3 占位符 / registry 漂移 / 活服务锁）。
