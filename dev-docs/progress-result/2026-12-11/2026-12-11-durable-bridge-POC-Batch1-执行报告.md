# durable-bridge POC Batch1 执行报告（A/C/E + Core 租约修复）

> 日期：2026-12-11
> 前序：2026-12-11-durable-bridge-POC-执行报告.md（B/D 四场景）
> 本批 commit：085cec4（A/C/E 场景）、fb4fe15（Core 租约修复，独立提交）
> 结论先行：**A/C/E 六场景 29 断言全 PASS + Core 假锁修复落地（546 测试 0 新失败）——三个新原语（sleepUntil/Signals/TaskGraph）全部实测验证，毕业条件仅剩 Batch3/4 的包化设计与迁移**

## 一、A：五阶段任务链 + Task Graph（8 断言全 PASS）

实现：父任务 `poc.graph`（prepare→analyze→extract→spawn→join→summarize 六 phase，含三个真实 Workflow Run：a1/a2/a3）+ 子任务 `poc.graph-sub`（art=completed / gameplay=模拟失败 / tech=completed）。

关键实测证据：

| 验收点 | 结果 |
|--------|------|
| 子任务独立持久化 | 3 个子 task 独立 TaskRecord（ownership=task 父），各自 workflow run 独立 manifest |
| 父等待多子任务 | `tx.createTask ×3 + { status:"waiting", on, policy:"allSettled" }` **同一 commit 原子提交**，pi-durable 调度器在子任务全终态后唤醒父任务 |
| 失败隔离 | `graph-a3.txt: art=completed,gameplay=failed,tech=completed`——gameplay 失败不拖垮其余子任务，allSettled 含 failed 唤醒，`runtime.outcomes(ids)` 读全部结果 |
| 崩溃后已完成子任务不重复执行 | 子任务启动后树杀 → 重启 → graph-a1/a2 均为 1 行，汇总行只写一次 |
| 真实 Workflow Run | analyze/extract/summarize 三阶段均经现有 WorkflowEngine 执行（runId 确定性派生） |

实现要点：spawn 的 `createTask ×3 + waiting 状态在同一 commit`（要么全建并进入 waiting，要么重入重跑 spawn），免 memo 实现幂等。

## 二、C：sleepUntil 跨进程恢复（8 断言全 PASS）

三段式真实进程（10 秒真实时钟，无 Mock Timer）：

1. **host1**：work phase（真实 Workflow Run 写 c1 标记）→ `runtime.sleepUntil(+10s)` → host 以 `sleeping-exit` 退出——**睡眠期间不占 Worker**；
2. **host2**（deadline 前）：readOnly 探针确认 `TASK_STATUS=sleeping`；host2 快进快出，**c2 不存在（未提前执行）**；
3. **host3**（deadline 后）：`harness.resume()` 由调度器 timer 唤醒 → after phase 真实 Workflow Run 写 c2 → completed。c1 仍 1 行（已完成阶段不重复执行）。

## 三、E：并发与幂等（9 断言全 PASS）

| 项 | 实测 |
|----|------|
| E1 多 Task 并发 | 单 Harness 3 个并发 B 型 task（t1/t2/t3），各自标记组完整无串扰（各 3 文件各 1 行） |
| E2 SQLite 读写并存 | 写进程运行中，readOnly 探针并存读取成功（status=running），写进程不受影响正常完成——验证评估文档 4.3"读者并存"判断 |
| E3 requestId 去重 | Bridge 公开契约 `createOrReuseTask`：同 commit 内 scan+createTask 原子化；并发 2 同 requestId + 1 异 → 唯一 task 数 2；重启后重复提交 → 复用原 task，持久层 task 数仍 2，无孤立 task |

单写者约束声明：所有场景均为"一个写进程 + 任意只读进程"，未验证（也不允许）多写进程同 storage。

## 四、Core 租约修复（fb4fe15，独立提交）

POC B-plain 复现的 24h 假锁 bug 在 Core 层根治：

1. **`JsonlPersistence.claimRun` 判定 ② 加 owner 存活判定**：`ownerInstanceId` 形如 `engine-<pid>` 时解析 pid 检查存活，死亡 owner 的残留租约不阻塞接管；非该格式 owner 保守视为存活（行为同修复前）。在现有 `withManifestLock` **同一把锁内**完成判定+接管（无 read-modify-write 竞态窗口）。PID 重用：误判方向是"多拒绝"（保守），租约过期仍是限时兜底通道。
2. **engine 终态清租约**：finalize 的 completed/终态 patch 带清 `ownerInstanceId/leaseUntil`——24h 假锁源头治理。
3. **错误区分**：resume 拒绝文案带 ownerInstanceId/leaseUntil 上下文；过时注释（"此处恒可认领"）更新。

回归证据：
- 契约套件新增 3 用例：死亡 owner 接管 / 活 owner 拒绝（含非 engine 格式保守路径）/ 死亡 owner 接管互斥（并发恰好一个成功）；
- engine 测试新增：终态清租约（start 完成 + resume 完成（残留 24h 租约）两路径断言无残留字段）；
- 全量 546 测试：**22 失败与基线逐条同名（0 新失败）**；
- POC 侧：B-plain 场景由"bug 复现"转为"修复回归"通过，9 场景 54 断言全 PASS。

**Bridge 侧 `LeaseCompensatingPersistence` 定位随之改变**：core 修复后补偿分支不再触发（保留作旧 Persistence 实现的兼容适配器，Batch4 后可退役）。

## 五、本批新增的接缝工程教训（供 Batch3 设计吸收）

1. **每阶段独立 runId**：analyze/extract 共用 runId 时第二段被"completed 幂等跳过"（实踩两次：A 的 extract、C 的 after）。Bridge 契约应固化"一个 phase 一个确定性 runId"。
2. **exit-on-sleeping 的唤醒竞态**：deadline 刚过的 due sleep 在 resume() 后几百毫秒才转 running，轮询即退会把唤醒中的 task 误杀——需要连续多次仍 sleeping 才退出（已实现 sleepStreak 机制）。
3. **script 与 task 类型必须匹配**：E1 首跑 script/task 不匹配产生 `undefined.txt`（静默成功假象）——Batch3 的 WorkflowTaskAdapter 应在提交时校验 scriptPath 与 task kind 的绑定。
4. **测试找死 pid 需验证稳定性**：高 pid 重用率环境下"刚死的 pid"可能立即被占用，契约测试用"spawn 即退 + 同语义验证"找稳定死 pid（与 isPidAlive 同判定，最多重试 10 次）。

## 六、毕业结论与 Batch2-4 路线

- **三个增量原语全部实测验证**：sleepUntil（C）、Signals（B/D 前批）、TaskGraph/JoinPolicy（A）。
- **双层恢复系统在五类场景下可靠**：连续崩溃（B）、子任务图崩溃（A）、跨进程定时唤醒（C）、审批崩溃窗口（D）、并发隔离（E）。
- **恢复语义定案**（不做 Exactly Once 宣传）：已提交节点不重复执行；进行中节点可能重新执行；外部副作用需幂等保护（effect+idempotencyKey 原语另立，不进 Bridge 范围）。
- **Batch2（core 修复）已完成**（fb4fe15）。
- **Batch3**：durable-bridge 正式包设计（见 dev-docs/design/2026-12-11/2026-12-11-durable-bridge拆包方案.md）。
- **Batch4**：正式拆包 + POC 代码迁移。
- **尚存风险**：pi-durable Experimental（锁 1.9.1）；JSONL 存储不用于 Bridge（一律 SQLite）；pid 重用误判方向保守；多机部署的时钟一致性未验证（单机前提）。
