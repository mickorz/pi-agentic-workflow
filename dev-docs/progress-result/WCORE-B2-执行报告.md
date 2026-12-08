# WCORE-B2 执行报告 —— Batch 2：宿主收口（core 物理搬迁）

> 日期：2026-12-08
> 依据：`dev-docs/research/2026-12-08-工作流执行架构与移植性评估.md` v3 第十一章（Batch 2）
> 目标：core 物理搬迁至 packages/core + 宿主 import 改包名 + 构建产物归位。验收=行为零变化 + 包产物单份。

## 一、交付内容

### 物理搬迁（git mv 保留历史，16 文件）

| 搬入 packages/core/src/ | 说明 |
|---|---|
| runtime/ ×10（workflow-runtime / vm / errors / types / agent-result / node-contract / semaphore / persistence-contract / command-executor / capabilities） | 编排核心 |
| agent/session-runner.ts | Agent 注入缝 |
| events/types.ts + emitter.ts | 事件协议（`validateEventSequence` 纯校验从 jsonl-sink 归位 types） |
| persistence/run-store.ts | 引擎域/宿主域类型 + manifest 原语 |
| engine.ts | 引擎公共 API |
| validation/schema-validator.ts（原 adapters/pi/） | 纯函数校验（无 Pi 依赖，归 core） |

**留 src（实现/宿主侧）**：events/jsonl-sink（JSONL 实现）、persistence/journal + jsonl-persistence（存储实现）、runtime/obsidian-* + vault-resolver（领域扩展）、checkpoint/terminal-provider（CLI 宿主）。

### 边界执行：core 去除最后一个实现依赖

engine.ts 原本缺省 `new JsonlPersistence(...)`——物理搬迁让这条 import 跨包，红线执行：**core 缺 persistence 显式报错**（与 runner/commandExecutor 同款零默认）。缺省注入上移到根层组合点：
- `createPiWorkflowEngine`（pi-engine.ts）：JSONL + runner 工厂 + commandExecutor + obsidian 能力 四缺省；
- `RunApplicationService`（run-service.ts）：JSONL 缺省；
- supervisor 只读 reader 引擎显式注入。

### import 改写

- 根层宿主 src/ ×25 文件 → `@pi-agentic-workflow/core`（静态 from + worker-main 的类型 import）；
- 测试 ×43 文件（35 静态 + 8 动态 `await import()`——第一轮脚本只匹配静态形态，动态漏网由回归暴露后补齐）；
- 包内互引改包内相对路径；packages/core/index.ts 重导出 + 补齐宿主所需导出（持久化原语 / WorkflowScriptError / CommandSpec/CommandResult / validateEventSequence / writeResult / withManifestLock）。

### 构建产物归位

- packages/core 增加构建（tsc → dist，exports 指向 dist/index.js）：修复 Node 运行时解析 `.ts` 失败；
- 根构建（rootDir=src）不再产出 core 副本——dist 单份宿主代码 + core 经包名引用（清理旧残留后验证）。

## 二、验收结果

| 验收项 | 结果 |
|---|---|
| typecheck（根 + 包） | PASS |
| core 纯度编译（packages/core 独立 tsconfig） | PASS |
| 全量回归 | 526 测试 / 481 过 / 22 失败——与基线逐条同名，**0 新失败** |
| worker-supervisor | 7/7 全绿 |
| 冒烟 | 真实 agent run（smoke ok）+ 纯 command run（b2-ok）+ `pi-workflow list`（dist bin 全链路） |

### 过程中修复的 3 类接线遗漏（均为搬迁连带，契约/红线生效的体现）

| # | 现象 | 根因 | 修复 |
|---|---|---|---|
| 1 | 77 测试失败（engine/run-service/web/worker 全线）"必须注入 WorkflowPersistence" | B0-B 时 engine 有 JSONL 缺省所以 pi-engine/run-service 不用传；B2 删 core 缺省后**根层组合点没跟上** | pi-engine / run-service / supervisor reader 三处补缺省注入 |
| 2 | Worker 子进程启动即崩（code=1） | 同上根因的 worker-main 路径（spawn 后模块顶层构造抛错） | 同修复 1，随后 worker 7/7 |
| 3 | 8 处动态 `await import()` 漏网（模块找不到） | 首轮改写只匹配静态 `from` 语法 | 补动态 import 改写 |

## 三、遗留与下一步

- **Batch 3（pi-code-mode 集成验证）**：同一 Workflow JS + 自研 Agent + SQLite Adapter（实现 12 契约方法 + 跑 persistence-contract-suite）+ Windows 沙盒 CommandExecutor；不引入第二套 Worker 生命周期。
- **Batch 4**：core npm publish（包构建已就绪：exports → dist，`npm publish` 前补 README 与 final version）。
- pi-adapter / storage-jsonl / web-server / obsidian-extension 独立包化：按 v3 7.6"先只发 core"策略，留 monorepo 内部待第二宿主需要时拆。
- 既有环境失败 22 项不变。
