# Pi Durable 集成可行性评估

> 日期：2026-12-11
> 状态：**POC 已执行，B/D 四场景 29 断言全 PASS**（结果见第九节订正与执行报告）
> 结论：混合架构可行，推荐 `packages/durable-bridge` 独立集成包；B/D 已验证，毕业前补 A/C/E
> 实测对象：`@earendil-works/pi-durable@1.9.1`（tarball 解包逐项核对 README 与 d.ts）

## 一、结论先行

1. **方向成立**：不自己造 Durable Scheduler，也不整体替换 Workflow Engine。Pi Durable 管任务生命周期（休眠/唤醒/子任务/外部信号等待），Workflow Core 管流程执行（DSL 编排/Agent 调度/节点级恢复）。
2. **成本收益要摆正**：本仓库 v3 拆包已落地 CAS/租约/序列前置的 `WorkflowPersistence` 契约、节点级 Journal Replay、Worker 崩溃接管、人工审批持久化。Pi Durable 的真正增量只有三个原语：**sleepUntil 定时唤醒、Signals 持久化等待、跨 run Task Graph**。集成是"买三个新原语"，不是"补齐缺失的 Durable 层"。
3. **接缝成败在一处**：pi-durable phase 语义是"重启后 phase 从顶部重跑"，因此 phase handler 必须写成 runId 幂等（顶部 claim 已有 run → resume），否则两层恢复会重复执行副作用节点。详见第四节。
4. **API 不稳定是头号风险**：README 首行即声明 Experimental、"API changes without notice between releases"。所有 pi-durable 类型只允许出现在 durable-bridge 包内，锁版本。

## 二、事实核查（针对建议来源的表述）

建议来源的描述大体准确，两处偏差需要修正：

| 表述 | 核实结果 |
|------|----------|
| defineTask / phases / checkpoint 恢复 | 属实 |
| runtime.sleepUntil 休眠不占 Worker | 属实，另有 `commit({status:"sleeping", until, checkpoint})` 等价形式 |
| SQLite / JSONL 持久化 | 属实（另有 Memory / IndexedDB / Cloudflare Durable Object） |
| 子任务与父子关系、任务依赖等待 | 属实（Child Tasks + TaskGraph + JoinPolicy） |
| **漏项：Signals** | **建议未提**：`defineSignal` 让任务睡在 signal key 上不占进程，外部输入（webhook/人工答复）到达即唤醒，可带 deadline 兜底。对"等人工审批/微信回复"场景比轮询贴合 |
| "SQLite 同一时间只能由一个进程持有" | **不准确**：SQLite WAL + 文件锁，读者可 `readOnly` 并存（"SQLite's file locks keep it safe beside the writer"）；严格单写者只约束写侧。Dashboard 类只读进程可直接连同一库 |
| "一个 Storage 同一时间只能由一个进程持有"（写侧） | 属实："One process writes a storage at a time; there is no cross-process locking"。JSONL 更严：可写打开会做修复（截断 torn line），观察者必须 `readOnly: true` |
| Experimental / 非 SessionManager 替代品 | 属实（README 首行） |

## 三、能力重叠矩阵

| 能力 | pi-durable 1.9.1 | 本仓库现状 | 判断 |
|------|------------------|-----------|------|
| 阶段 Checkpoint | phase 边界自动提交 | 节点边界 Journal（engine await 落盘才继续） | 重叠；粒度不同，两层可并存 |
| 崩溃恢复 | resume() 从 checkpoint 续 | claimRun 租约 + Journal Replay 节点级接管 | 重叠；本仓库粒度更细 |
| 任务所有权 | storage 单写者 + Task Ownership | claimRun(ownerInstanceId, leaseUntil) CAS | **同一问题两个解，接缝点** |
| 状态持久化 | SQLite/JSONL Document | JSONL journal + manifest | 重叠 |
| 人工审批 | Signals（睡到 signal key） | CheckpointService pending/decision + HTTP API | 重叠但模型不同：轮询 vs 持久化唤醒 |
| **定时休眠唤醒** | sleepUntil | 无 | **增量** |
| **外部信号持久等待** | defineSignal | 无（审批靠 worker 轮询 checkpoint 文件） | **增量** |
| **跨 run 任务图/依赖** | TaskGraph + JoinPolicy | 无（嵌套 workflow 是 run 内概念） | **增量** |
| 多 Agent 对话管理 | Conversation transcript | pi-adapter 每节点独立 session | 半增量；当前业务不需要跨节点对话连续性 |
| DSL 编排 / 并行 / race / fallback | 无（自定义 Task 手写） | sequence/parallel/race/fallback/嵌套 workflow | 本仓库强项，不可替换的原因 |

## 四、接缝设计（POC 成败所在）

三个会师点：

### 4.1 runId 幂等 phase（最关键）

pi-durable 的 phase 语义：重启后 phase **从顶部重跑**（"a phase reruns from its top after a restart"）。把 `runWorkflow()` 包进一个 phase 后，若 phase 内是"启动一个全新 run"，Worker 崩溃时 phase 重跑会重复执行已成功的副作用节点。

正确写法：phase handler 顶部先查 run-store：

```
phases.run = async (task, runtime) => {
  const existing = await runStore.getRun(task.state.runId);
  if (!existing) {
    // 首次：预指派 runId（runWorkflow options.runId 支持预指派）并持久化到 task state
  } else {
    // 重入：claimRun({ ownerInstanceId: durableTaskId, leaseUntil })
    //   认领成功 → 走现有 Journal Replay resume（已完成节点不重跑）
    //   认领失败（存活 owner 持有）→ 等待/挂起
  }
  await runWorkflow(script, { runId: task.state.runId, ... });
}
```

`runWorkflow` 的 `options.runId ?? 自动生成` 与 Web Server supervisor 的预指派机制（V2-P1）正好复用，不需要改 core。

### 4.2 Task Ownership ↔ claimRun 的归属划分

> **[2026-12-11 POC 订正]** 原方案“ownerInstanceId 直接用 durableTaskId”不可行：Bridge 先 claim 会把租约写在自己名下，`engine.resume()` 内部的 claimRun 随即被拒抛错——两层认领是互斥故障不是冗余。定案：phase handler 顶部只查状态（getRun）+ 调 engine.resume()（认领由 engine 内部完成），Bridge 绝不自己 claimRun；ownerInstanceId 保持“一次执行实例”语义（engine-<pid>），durableTaskId 只作 runId 派生源（关联标识）。

同一个“谁在跑”的问题，两层各答一半，必须定主从：

- **durable task 状态机是唯一事实源**：task 的 phase 即"这个 workflow run 该不该在跑"。
- **claimRun 是执行层租约**：ownerInstanceId 直接用 durable taskId（如 `task-<id>`），leaseUntil 由 phase 活性维护。Worker 与 task 一对一，durable task 死 → 租约必然过期 → resume 时再认领。
- 禁止两边各自发明"重跑判断"：重跑判断只看 durable checkpoint + runId 查询结果，不看内存。

### 4.3 Harness 驻留与单写者约束

- pi-durable 一个 storage 一个写者进程，但**一个进程可以开多个 Harness/多个 SQLite 文件**。
- 第一版推荐：Harness 内嵌 web-server 进程（或独立 durable-host），**每顶层 durable task 一个 SQLite 文件**，Task phase 内 spawn 现有 worker-main 进程跑 workflow（Web 模式）或进程内直调 `runWorkflow`（嵌入式）。单写者约束自动满足。
- Dashboard/观察需求走 SQLite `readOnly` 读者，不复制状态。
- 不推荐：每个 worker 进程各自开 Harness 打同一 storage（违反单写者）；第一版也不做独立 Durable Host 进程池（等共享需求出现再说）。

## 五、包装策略对比

| 策略 | 做法 | 恢复 | 改动量 | 判断 |
|------|------|------|--------|------|
| S1 run 级 phase（推荐） | 1 个 workflow run = 1 个 durable task phase；节点恢复仍走 Journal Replay | 双层：phase 间归 pi-durable，节点内归 Journal | durable-bridge 一个包 + phase handler 幂等封装；core 零改动 | 最小改动，能力边界清晰 |
| S2 节点级 task 化 | 每个 workflow 节点 = durable 子任务，agent 调用走 pi-durable generation | 单层（全归 pi-durable） | 重写 engine 节点循环 + agent 通道迁移到 pi-durable conversation | 等于整体替换 Engine，损失 DSL 编排，否决（同建议来源的判断） |
| S3 只借鉴思路自己写 | 自己实现 sleep/signal/task graph | 单层 | 大量新代码 | 重复造轮子，否决 |

选 S1。S1 的代价是双层恢复模型，要求 4.1 的接缝纪律；收益是 core 与其余 packages 完全不感知 pi-durable。

## 六、POC 设计（durable-bridge POC，sandbox 内执行）

按仓库约定：POC 代码与试验配置进 `sandbox/durable-bridge-poc/`，验证通过再考虑毕业进 `packages/durable-bridge`。

| 场景 | 验证目标 | 通过判据 |
|------|----------|----------|
| A 长任务 | 连续 5 个 workflow 阶段（每阶段一个 phase，内嵌一个最小 workflow run） | 5 阶段顺序完成，task state 逐阶段推进 |
| B 杀进程 | phase 内 workflow 运行中 kill -9 整个进程，重启 | 重启后 task 从最近已提交 phase 恢复；**进行中 phase 内的已完成 workflow 节点不重跑**（Journal Replay 接管）；已完成 phase 不重跑 |
| C 休眠恢复 | phase 间 sleepUntil 10 分钟，中途关进程再启动 | 到点自动唤醒续跑，等待期间进程可退出（不占 Worker） |
| D 人工信号（补充，建议来源漏项） | phase 睡在 signal key 上等人工 approve（模拟 CheckpointService 决策 → 发 signal） | 决策后任务被唤醒且决策值可读；deadline 兜底生效 |
| E 幂等/并发 | 两个顶层 task 并发 + 各自 SQLite；同一 task 重复 submit 同 requestId | 无 storage 争抢；requestId 去重生效 |

验收标准（沿用建议来源 6 条并修订）：

1. 进程重启后能找到未完成任务（harness.resume()）。
2. Worker/phase 可以重新接管任务（claimRun 成功）。
3. 已完成 phase 不重跑、不重复调用模型；进行中 phase 内已完成 workflow 节点不重跑（两层恢复各司其职）。
4. 未完成 phase 从 checkpoint 继续。
5. 人工审批状态不丢失（POC 内用 task state 承载审批结果）。
6. 多任务并发不争抢同一 SQLite storage（一 task 一文件）。
7. （新增）外部副作用（文件写入/API 调用）在 phase 重跑场景下有幂等防护或明确风险告知——对齐 v3 副作用两阶段定案，POC 阶段用 acknowledgeSideEffects 式风险告知即可。

POC 优先级：B 和 D 是真正的新东西（两层恢复不打架 + signal 审批），A 只是连通性；先跑 B/D。

## 七、风险与边界

| 风险 | 应对 |
|------|------|
| Experimental，API 无通知变动（26 个版本到 1.9.1） | durable-bridge 是唯一接触面；core 与其余 packages 零 pi-durable 类型；锁精确版本；升级跑 POC E 场景回归 |
| 依赖重：chord 是完整对象运行时，共 8 个依赖 | 同上，隔离在 bridge；评估其对安装体积/冷启动影响（POC 记录） |
| 单写者约束 | 4.3 驻留方案；禁多 worker 共写 |
| JSONL 存储可写打开会修复文件 | durable-bridge 一律用 SQLite（长任务场景官方也推荐 SQLite）；JSONL 只读视图仅观察用 |
| 外部副作用 Exactly Once 无保证 | 官方明确不保证；对齐本仓 v3 副作用两阶段：第一阶段风险告知，effect+idempotencyKey 原语后续进 |
| 与 wx 微信 Worker 并存的锁语义 | durable task 不碰 draft_manager/article_lock 领域锁；bridge 只管任务生命周期，领域锁照旧 |
| 时钟一致性：sleep deadline 存在 now 上 | 同一 storage 的所有打开进程必须同时钟（单机部署天然满足；跨机部署前重新评估） |

## 八、决策建议

1. 采纳混合架构，新增 `packages/durable-bridge`（DurableTaskManager / WorkflowTaskAdapter / StateAdapter / RecoveryAdapter 的最小集，POC 期先只有 Task 定义 + phase 幂等封装）。
2. 不迁移现有 packages；durable-bridge 与微信等业务解耦，保持可复用包定位（对齐 v3 范围红线：core 不塞任务队列，durable-bridge 同理不塞业务）。
3. POC 放 `sandbox/durable-bridge-poc/`，按第六节 A-E 场景执行，B/D 优先；通过后按毕业路径合入 packages 并补读者向文档。
4. pi-durable 版本锁 1.9.1，升级视为显式动作。

## 九、POC 后订正（2026-12-11 晚，执行报告：dev-docs/progress-result/2026-12-11/2026-12-11-durable-bridge-POC-执行报告.md）

POC 实测（B-compensated 8 / B-plain 7 / D-normal 6 / D-crash-window 8，全 PASS，真实进程树杀）对本文的三处订正：

1. **4.1/4.2 的接缝修正**：Bridge 层禁止自己 claimRun（互斥故障，见 4.2 订正框）；runId 确定性派生自 taskId（prepare 崩溃重跑不产生第二个 run，免 memo）。
2. **本仓 core 存在一个被 POC 复现的真 bug**：`engine.resume()` 写 24h 租约 + `JsonlPersistence.claimRun` 判定 ② 不看 owner 存活 → 恢复#1 成功后崩溃，恢复#2 被旧租约拒（B-plain 复现原文：“仍被存活 owner 持有，拒绝恢复”）。POC 用 LeaseCompensatingPersistence（bridge 层，死亡 owner 租约过期化后重试）验证了修复方向；core 侧规范化修复建议见执行报告第三节。engine.ts:350 “此处恒可认领”注释已过时（0-C 加互斥判定后不成立）。
3. **4.3 补充实测语义**：signal 投递是 commit = 写操作，只能由写进程投（host 轮询决策文件→tx.signal）；signal 值可在任务睡上之前投递（pi-durable 先存任务上）；重复投递返回 duplicate 天然幂等；SQLite 读者可并存已由只读探针验证。

POC 实测新增确认：进行中节点副作用不幂等（mark2 三行实锤）——v3 副作用第二阶段 effect+idempotencyKey 原语有真实需求支撑。毕业判断与前置条件见执行报告第四节。

## 十、Batch1 结果回填（2026-12-11 晚，报告：dev-docs/progress-result/2026-12-11/2026-12-11-durable-bridge-POC-Batch1-执行报告.md）

1. **三个增量原语全部实测验证**：sleepUntil（C 场景三段式真实进程：睡眠不占 Worker/提前重启不提前执行/deadline 自动唤醒）、TaskGraph/JoinPolicy（A 场景：createTask+waiting 同 commit 原子、allSettled 唤醒、失败隔离 `art=completed,gameplay=failed,tech=completed`）、Signals（前批 B/D）。
2. **Core 假锁已根治**（fb4fe15 独立提交）：claimRun 锁内死亡 owner 判定 + 终态清租约 + 错误区分；契约套件补 3 用例；546 单测 22 失败与基线逐条同名 0 新失败。第四节 4.2 的 Bridge 层补偿 adapter 转为兼容适配器（可退役）。
3. **requestId 去重成为 Bridge 公开契约**（同 commit scan+create 原子化）：并发重复提交与重启重复提交均验证无孤立 task。
4. 恢复语义定案：已提交节点不重复执行 / 进行中节点可能重新执行 / 外部副作用需幂等保护——不做 Exactly Once 宣传。
5. Batch3 拆包设计定案：dev-docs/design/2026-12-11/2026-12-11-durable-bridge拆包方案.md（DurableTaskManager / WorkflowTaskAdapter / request-id / lease-compat 四件，依赖单向红线，pi-durable 锁 1.9.1）。

## 参考

- `@earendil-works/pi-durable@1.9.1` README（tarball 实测）：npm https://www.npmjs.com/package/@earendil-works/pi-durable
- pi monorepo：https://github.com/earendil-works/pi
- 本仓 v3 拆包基线：dev-docs/research/2026-12-08/2026-12-08-工作流执行架构与移植性评估.md（第八至十三章）
- WorkflowPersistence 契约：packages/core/src/runtime/persistence-contract.ts
- 五包结构与批次记录：dev-docs/progress-result/ 下 WCORE 系列执行报告
