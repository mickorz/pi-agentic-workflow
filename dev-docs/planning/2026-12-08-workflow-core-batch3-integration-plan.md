# Batch 3 集成执行方案 —— workflow-core 第二宿主验证（pi-code-mode）

> 日期：2026-12-08
> 来源：pi-agentic-workflow 调研 v3（`pi-agentic-workflow/dev-docs/research/2026-12-08-工作流执行架构与移植性评估.md`）Batch 3
> 原则（v3 第十一章，两仓共识）：**复用 Workflow Runtime，不复用宿主运行时**——pi-code-mode 已有 SQLite/Worker/沙盒/Dashboard 体系，core 只提供 DSL/调度/失败语义/三注入缝，各宿主保留自己的 Agent、存储、命令执行、Worker 与前端。

## 一、摸底结论（2026-12-08 实测）

| # | 事实 | 对方案的影响 |
|---|---|---|
| 1 | 两仓 workflow-runtime 是**分叉的同源兄弟**（pi-code-mode 2149 行 vs core 1402 行）：pi-code-mode 有 pipeline/judgePanel/budget/mcp/runTool 自有原语，core 有 command/能力缝/fallback 归因差异 | **不互相替换运行时**。core 作为**独立执行内核**被 pi-code-mode 的宿主层（新 runner 入口）引用，与现有 engine 并存——本批验证"core 能在第二宿主跑通"，不动现有 engine |
| 2 | `AgentSessionRunner` 接口两仓**逐字同形**（run/prompt/options → text/structured + sessionId） | Agent 桥接零成本：直接把现有 adapter 桥接器的产品传给 core |
| 3 | 执行面已有 `packages/execution` 受控 CommandExecutor（Sandbox Runtime，M2 验收 CONDITIONAL PASS；接口 `command: string` 整串式） | 需要一个小适配器：core 的 `{ executable, args }` → 受控面 `{ command }`（拼串时对 args 做引号转义，或走无 shell 直拼语义对齐——见 3.2） |
| 4 | SQLite 未落地（journal 为 JSON 文件，package.json 无 sqlite 依赖；"SQLite Durable" 是规划语） | 本批 Storage 桥接先做**文件形态适配**（JournalStore → core 契约），SQLite Adapter 列为后续演进（接口已由契约锁定，换介质不影响宿主代码） |

## 二、集成形态

```mermaid
flowchart TD
    subgraph PCM[pi code mode 宿主]
        BRIDGE[packages workflow core bridge 桥接层 新增]
        EXEC[packages execution 受控面 已有]
        ADAPT[packages adapter AgentAdapter 已有]
        JRN[engine persistence JournalStore 文件 已有]
    end
    CORE["@pi-agentic-workflow/core（本仓 workspace 引用）"]
    BRIDGE --> CORE
    BRIDGE --> EXEC
    BRIDGE --> ADAPT
    BRIDGE --> JRN
```

桥接层（新增 `packages/workflow-core-bridge/`）实现三个适配器：

### 3.1 Agent 桥接（零成本）

`AgentSessionRunner` 同形——桥接器直接透传：`core runWorkflow({ agent: 现有桥接产品 })`。验证点：abort 消息归类（`/\babort/i` 命中 WORKFLOW_ABORTED）两仓同款。

### 3.2 CommandExecutor 桥接（形状转换 + 语义决策）

core：`execute({ executable, args, timeoutMs, cwd, env, maxOutputBytes }, { signal, baseCwd })` → 返回 `{ exitCode, stdout, stderr, truncated, durationMs }`。
受控面：`execute({ command, cwd, timeoutMs, signal, ... })` → 返回 `{ exitCode|null, stdout, stderr, timedOut, blocked }`。

转换决策：
- **命令拼装**：`[executable, ...args].map(引号转义含空格项).join(" ")`——受控面为 fail-closed 沙盒（无宿主 shell 注入面），引号转义是唯一注意点；`env` 参数受控面不支持 → 透传受限，在适配器文档标注（沙盒环境由策略层统一，符合"不得来自模型输入"约束）；
- **blocked → 映射为不可恢复 WorkflowError（COMMAND_SPAWN_FAILED 语义：被拦=配置性拒绝）**；
- **exitCode null（未运行）** → 同上映射；
- **timedOut** → COMMAND_TIMEOUT（可恢复）；
- **truncated**：受控面无输出上限 → 适配器内自行截断（core 语义保持）；
- **abort** → 依赖受控面 signal 传递 + 消息命中。

### 3.3 Persistence 桥接（文件形态先行）

`JournalStore`（JSON 文件，key 索引语义与 core journal 一致）→ 实现 core `WorkflowPersistence` 12 方法：
- `appendJournal/loadJournal` → JournalStore 读写（executions 历史字段透传，不影响 core 哈希回放——仅 hash 命中判定）；
- `transitionRun`（CAS）→ 基于 run-snapshot 文件的读-判-写（**进程内原子由事件循环保证，跨进程场景本宿主为单 Worker 串行，契约的 CAS 语义在此降级为顺序一致**——SQLite Adapter 落地时升级真事务）；
- `claimRun` → pid 存活 + owner 判定（与 JSONL Adapter 同款语义）；
- `appendEvents` → 本宿主事件经 Dashboard 自有管道，桥接层提供内存实现（sequence 校验仍执行，落盘交宿主）；
- `saveDecision` → 宿主审批记录（ctx.ui.confirm 结果）内存/文件落盘。

**明确不在本批做**：真 SQLite。理由：宿主当前无 sqlite 依赖且 Durable 架构是它自己的演进路线；core 契约已把"换介质"锁死为"实现 12 方法 + 跑契约 suite"，宿主什么时候上 SQLite 都不影响 core。

## 三、验证计划（v3 第十三章验收表的 Batch 3 子集）

| 验收项 | 验证方式 |
|---|---|
| 同一 Workflow JS 双宿主结果一致 | 用**同一个脚本文件**（core 语义子集：agent/parallel/sequence/fallback/race/check/checkpoint/phase/log/command——不含 core 特有的能力缝原语，不含 pi-code-mode 特有的 pipeline/mcp/budget）分别在两仓 runWorkflow 执行，结果 JSON 对比 |
| 存储：契约 suite 跑文件桥接 | 把 pi-agentic-workflow 的 `persistence-contract-suite` 复制到桥接层测试，套 `WorkflowFilePersistence`（桥接实现）——11 条含多写者场景全过 |
| 恢复 | 中断后 resume：journal 回放不重跑已完成 agent |
| 取消 | AbortController → agent abort + command signal 双路径 |
| 安全 | 沙盒不可绕过：脚本 command() 全部经受控面（blocked 时 core 收到显式拒绝，无宿主执行旁路） |
| 引擎零回归 | pi-code-mode 现有 `npm test`（engine 222 条等）全绿——现有 engine 与桥接层并存互不影响 |

## 四、目录与提交

- 桥接层：`packages/workflow-core-bridge/`（src + tests，自测 `tsx --test`）；
- core 引用：workspace 方式（`"@pi-agentic-workflow/core": "file:../../pi-agentic-workflow/packages/core"` 或 npm link——二选一，见执行时确认）；
- 测试：`tests/workflow-core-bridge/*.test.ts` + 双宿主对比脚本 `dev-examples/workflow-core-parity/`；
- 文档：本方案 + 完成后 Batch 3 执行报告（progress-result）。

## 五、边界（明确不做）

1. 不修改两仓任何现有 workflow-runtime / engine 代码（桥接层纯增量）；
2. 不在本宿主实现 core 的 JSONL Adapter（介质归属宿主）；
3. 不做真 SQLite（理由见 3.3）；
4. 不迁移 pipeline/judgePanel/mcp/budget 等 pi-code-mode 特有原语到 core（它们是宿主扩展，未来可经 core 能力缝反向注册——不在本批）。
