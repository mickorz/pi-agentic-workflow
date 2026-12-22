# LoopForge Designer（LOOP 流程设计器）实现分析

> 调研对象：`thirdparties/LoopForge`（Tencent/LoopForge，submodule，main@86bcbcd v0.4.6）
> 调研日期：2026-12-21
> 问题：designer 怎么实现的？这个功能如何串联各个节点？
> 方法：Explore 全量梳理 + 关键文件定位核对。

## 结论先行

LoopForge 的 "Designer" 是 **LOOP 流程设计器**，分四层：画布本体（原生 JS）、AI 编排助手（React 面板 + 后端草稿展开）、后端校验链（唯一权威）、执行引擎（事件驱动调度）。一句话：**画布只管"画"，AI 只出"草稿"，后端校验链是唯一权威，引擎靠"快照冻结 + 事件驱动 tick + 就绪判定"把静态 DAG 变成并发执行流，人工门禁用 park/resume 打断主循环，返工用节点字段绕开 DAG 限制**。

## 一、Designer 的三层实现

### 1. 画布本体：`web/app/flows.js`（原生 JS，无框架）

核心状态：`state.workflow = { nodes, edges }`

- **渲染**：`renderCanvas()`（flows.js:577）把节点画成绝对定位 HTML；边用 SVG 贝塞尔曲线（`renderEdges`，flows.js:860）；viewport 支持缩放平移
- **节点类型**：`addNode(type)`（flows.js:339）支持 `agent | script | approval | sop | preview`，添加后打开属性抽屉
- **连线**：出端口 pointerdown → `startFlowConnect` → 入端口 `completeFlowConnect` → `connect(source, target)`（flows.js:773），**前端就拦截成环**（`flowReaches` DFS）
- **返工边是特例**：`setRejectTo`（flows.js:789）设置节点字段（画布渲染红色回边），**不进 edges 数组**——刻意设计，见"精巧设计点"
- **删除**：`removeNode(id)`（flows.js:372）级联删边、清空指向它的 `rejectTo`、清理无效 `defaultTarget`
- **保存/发布**：`saveWorkflow`（flows.js:1664）`PUT /api/workflows`（带 revision 乐观锁，冲突提示并 `syncWorkflowFromServer`）；`publishWorkflow`（flows.js:1876）`POST /api/workflows/:id/publish`

相关：`web/app/sops.js`（目录页保存/共享）、`web/app/revisions.js`（版本列表/恢复：`GET /api/workflows/:id/revisions`、`POST /api/workflows/:id/revisions/:rev/restore`）。

### 2. AI 编排助手：`chatbot/src/SopDesigner.jsx` + `web/orchestrate.js`

侧边聊天面板，**AI 无写权限**，只能出草稿，用户确认后手动保存/发布：

- `SopDesigner.jsx`（532 行）：React 侧边面板（对话、模型选择、草稿卡片）；`sop-designer.js` 是 postMessage 协议常量（CONTEXT/BEGIN/DRAFT/REPLY/PLACE）
- 流程：面板把画布 JSON 快照（≤256KB）随对话发 `POST /api/assistant/generations`（surface=sop-designer）
- 后端 `prepareSOPDesignerContext`（assistant_sop_designer.go）注入角色清单 + 压缩画布（`compactSOPDesignerWorkflow` 去掉 position、超长脚本替换"已省略"占位）
- 模型每轮只产出一个 `workflows_save` 或 `agents_save` 草稿（画布非空时 body 用 `operations` 增量）
- 后端 `expandSOPDesignerReply`（assistant_sop_designer_ops.go）展开 operations 成完整图：`applySOPDesignerOperations` 实现 add_node/update_node/remove_node（连带清 rejectTo 与边）/add_edge/remove_edge/update_workflow；`restoreSOPDesignerScripts` 还原真实脚本；`vetSOPDesignerReply` 拒绝非法草稿；失败的 operations 带原因退回模型重试
- SSE 流回 → 画布 `orchestrate.js mergeAIEdit` 按 id 合并（保留旧节点 script/position 与服务端 revision）→ 流式动画逐个放置 → `state.workflow` 标脏

### 3. 后端领域模型：`internal/domain/workflow.go`

```go
WorkflowDefinition{Nodes, Edges, Status: draft/published/archived, Version, Revision, PublishedRevision}
WorkflowEdge{Source, Target, When:"success", Condition *WorkflowCondition}
```

- 条件只有两种声明式类型：`route`（按标签匹配）与 `artifact`（产物 JSON Pointer + Equals 标量比较）——**刻意不做表达式语言**
- 节点类型（`WorkflowNode.Type`）：

| type | 关键字段 | 说明 |
| --- | --- | --- |
| `agent` | AgentID、prompt、ArtifactOutputs | 绑定角色执行 CLI |
| `script` | ScriptLanguage(shell/python)、Script | `command` 是 legacy，保存时归一为 script |
| `approval` | TaskPrompt、Approvers | 人工门禁 |
| `sop` | SOPWorkflowID | 子 LOOP，不可自引用 |

- 编排语义字段：`JoinRule`（`all_success` 默认 / `none_failed_min_one_success`）、`RejectTo`+`OnFailure`（fail/reject/human/loop）、`RetryStrategy`（targeted_fix/full_redo）+`MaxAttempts`/`MaxReworks`、`ArtifactOutputs []ArtifactContract`、`DefaultTarget`、`ExecutionScope`、`Position`

### 4. 后端三层校验链（保存时唯一权威）

1. `domain/workflow_graph.go:10 ValidateWorkflowDAG`——Kahn 拓扑排序，执行图必须 DAG
2. `engine/workflow_graph.go:155 validate/validateNode`——每类节点必填字段、枚举校验、join 规则、artifact 契约路径（相对、非越界、不重名）、RejectTo 必须存在
3. `engine/workflow_routing.go:383 validateRoutingWithArtifacts`——条件边规则：默认分支边必须无条件、route 标签不重复、artifact 条件必须引用已声明产物、DefaultTarget 必须有无条件边
4. 另有 `WorkflowRoutingWarnings`（workflow_routing.go:536）：条件分支汇合点配 `all_success` 警告"上游跳过则本节点跳过"

前端 `connect()` 拦环、`flowDiagnostics()` 只是体验层，**最终权威在后端保存校验链**（AI 草稿的环只在 `workflowDraftGraphWarnings` 以警告出现，靠保存拦截）。

## 二、节点串联：从编辑到执行的完整链路

```mermaid
flowchart TD
    A[画布编辑节点与连线] --> B[保存 PUT api workflows]
    B --> C[三层校验链]
    C --> D[发布 POST publish]
    D --> E[派发运行 冻结 WorkflowSnapshot]
    E --> F[引擎主循环 tick]
    F --> G[就绪判定 nodeReadiness]
    G --> H[就绪节点并发 goroutine 执行]
    H --> I[agent 提交 GateResult 带路由标签]
    I --> J[decideRoute 计算选中边]
    J --> K[下游就绪或跳过]
    K --> G
    H --> L[approval 节点 Park 等审批]
    L --> M[用户批准 POST approve]
    M --> G
    H --> N[失败 按重试策略打回或重试]
    N --> G
    G --> O[全部汇聚点成功 Run 终态 success]
```

引擎主循环在 `internal/engine/node_execute.go:46 Engine.execute`，事件驱动 tick（80ms 自旋 + lease 心跳防多实例竞争），每轮：

1. 检查 cancel/pause 标志；`missingRouteDecision` 补漏路由节点置 failed
2. `propagateSkipped`（workflow_routing.go:610）迭代式把不可达 pending 节点置 skipped
3. `readyNodes` → `nodeReadiness`（workflow_routing.go:434）判定就绪
4. 就绪节点开独立 goroutine（`inflight` map + `wake` channel；`lockNodeExec` 同节点互斥）——**分支随依赖就绪即跑，无波次等待**
5. 无就绪节点时收尾：全成功→success；汇聚点全被 skip→failed；有 waiting→`ParkRunForApproval`；有 failed→failed

### 关键机制拆解

| 机制 | 实现 | 位置 |
| --- | --- | --- |
| **快照冻结** | 启动时发布版定义 + 沙箱快照冻进 `Run.WorkflowSnapshot`，后续编辑/发布不影响在途 run | `run_start.go:62 StartWithRepositories` |
| **节点状态机** | `pending→running→succeeded/failed/waiting_approval`，`shouldCommitNodeOutcome` generation+attempt 写栅栏防并发覆盖 | `node_execute.go:230 executeNode`、`node_outcome.go:28` |
| **agent 节点** | 渲染 prompt（含 `{{artifacts}}` 上下文）→ 调 CLI → 必须通过 `submit_gate_result` MCP 工具提交 `GateResult{Decision: pass/rework/fail/human, Route}`；未提交则恢复同一 CLI session 重试一次 | `gate_submit.go` |
| **script 节点** | 沙箱 `sb.Exec`；有条件边时注入 `LOOPFORGE_ROUTE_FILE` 环境变量让脚本写路由文件 | `node_execute.go` |
| **条件路由** | `decideRoute`（workflow_routing.go:243）：route 标签匹配 GateResult.Route 或脚本路由文件；artifact 条件读产物 JSON Pointer 比较；全不匹配落 `DefaultTarget`；仍无匹配报错 | `workflow_routing.go:243` |
| **分支汇合 join** | `all_success`：任一入边被跳过 → 本节点连带跳过（`propagateSkipped` 传播）；`none_failed_min_one_success`：有一条选中边上游成功即就绪 | `nodeReadiness` 内联 |
| **人工门禁** | 节点 `waiting_approval` → `ParkRunForApproval` 挂起整个 run（释放 lease）→ 前端批准 `POST /api/runs/:id/approve`（run_ops.go:154）→ 节点置 succeeded（补算 RouteDecision）、append decision.md 产物 → run 回 running 重新调度 | `run_ops.go:154`、HTTP 路由 `httpapi/runs.go:325` |
| **节点间传值** | 产物按 `ArtifactContract` 校验（`validateArtifactOutputs`）后归档 `run.Artifacts`（大文件走 blob）；下游 `materializeInputs` 物化到工作区 + 清单拼进 prompt `{{artifacts}}` | `node_outputs.go` |
| **自动重试** | `nodeFailedAt`（node_outcome.go:60）：`attempt < MaxAttempts` 回 pending 带 Feedback；agent 提交 `rework` 且有预算 → `engine.Reject` 自动打回 `RejectTo` 上游，`MaxReworks` 耗尽转人工 | `node_outcome.go:60` |
| **人工重跑** | `POST /api/runs/:id/retry` → `retryContext`（run_ops.go:518）用 `descendants()` 把目标节点及全部下游 reset 为 pending；`guardRoutingRoleDrift` 防角色漂移重放；`Pass` 可人工放行失败节点 | `run_ops.go:430/518` |
| **子 LOOP** | `executeSOPNode`：`guardSOPCycle`（嵌套上限 6）→ 启动子 Run（ChildRunID，共享父 checkout）→ 等子 Run 终态回收产物 | `sop_node.go` |

### 端到端叙述（从 AI 编辑到执行）

1. 画布侧栏输入"加一个人工评审" → `SopDesigner.jsx send()` 先 BEGIN 握手拿画布快照 → `POST /api/assistant/generations`（surface=sop-designer, canvas JSON）
2. 服务端拼系统提示词 + 角色清单 + 画布上下文 → 模型产出 `workflows_save` 草稿（operations 增量）→ `expandSOPDesignerReply` 展开成完整图附 DAG 警告 → SSE 流回
3. `mergeAIEdit` 合并进画布 → 动画放置 → 标脏
4. 保存 `PUT /api/workflows` → 三层校验链 → `repo.PutWorkflow`：revision 乐观锁、revision+1、旧内容快照进 `definition_revisions`（保留 20 条）、status=draft
5. 发布 `POST /api/workflows/:id/publish` → version+1、status=published、`PublishedRevision=Revision`
6. 派发运行 → `StartWithRepositories` 冻结快照 → `execute()` 按 DAG 调度：就绪节点并发 goroutine → agent 调 CLI 提交 `submit_gate_result` → `decideRoute` → `propagateSkipped`+`nodeReadiness` 推进下游 → approval park 等审批 → 汇聚点全成功 run 终态 success
7. 失败按 `OnFailure`/`MaxAttempts` 自动重试或打回；人工可对任意节点 retry（descendants reset 后续跑）

## 三、两个精巧的设计点

1. **返工边绕过 DAG 约束**：执行图必须无环 DAG，但"评审不通过打回上游"天然是环。解法：打回做成**节点字段**（`RejectTo` + `OnFailure`）而非边——DAG 校验只管 edges，红色回边语义合法存在，两全其美。
2. **Run 与定义解耦靠快照**：编辑/发布只影响未来的 run；唯一例外是显式 `RefreshRunSOP`，且产物路由节点重放要求 `RoutingRoleFingerprints` 匹配（`guardRoutingRoleDrift`），防止角色被改后路由语义漂移的重放事故。

## 四、可借鉴清单（对照本仓 workflow-core）

- **声明式条件边**（route 标签 / artifact JSON Pointer）替代表达式语言，校验与执行都简单可靠
- **GateResult 单一提交口**：agent 节点的决策/路由/转人工全部收敛到一个 MCP 工具提交，引擎侧只需处理一种协议
- **rejectTo 作为节点字段**：让"打回上游"合法绕过 DAG 约束，画布与校验各自简单
- **快照冻结 + revision 乐观锁 + 修订历史**：在途 run 与定义演进彻底解耦
- **AI 只出草稿、人确认保存**：设计器 AI 化的安全边界范式

## 引用

- 画布：`web/app/flows.js`、`web/orchestrate.js`
- AI 面板：`chatbot/src/SopDesigner.jsx`、`chatbot/src/sop-designer.js`
- 后端 API：`internal/httpapi/assistant_sop_designer.go`、`assistant_sop_designer_ops.go`、`httpapi/catalog.go`、`httpapi/runs.go`
- 领域模型：`internal/domain/workflow.go`、`workflow_graph.go`、`workflow_reject.go`
- 引擎：`internal/engine/node_execute.go`、`node_outcome.go`、`node_outputs.go`、`workflow_routing.go`、`run_start.go`、`run_ops.go`、`sop_node.go`、`gate_submit.go`
- 条件路由文档：LoopForge `docs/sop-conditional-routing.md`
