# durable-bridge POC 执行报告

> 日期：2026-12-11
> 范围：`sandbox/durable-bridge-poc/`（未动 core 与其他 packages）
> 依赖：`@earendil-works/pi-durable@1.9.1`（锁精确版本）+ workspace 包（file: 依赖）
> 结论先行：**B/D 四场景 29 断言全 PASS（25s 全量）——双层恢复系统成立，值得毕业；core 修一处租约判定后更干净**

## 一、测试报告

### 1.1 场景与结果

| 场景 | 断言 | 结果 | 验证目标 |
|------|------|------|----------|
| B-compensated | 8 | 全 PASS | 连续两次 kill 整树 → restart，租约补偿下双层恢复不打架 |
| B-plain | 7 | 全 PASS | 同流程无补偿，**复现 24h 旧租约拒绝连续恢复 bug** |
| D-normal | 6 | 全 PASS | 审批 signal 唤醒 + finalize 幂等 |
| D-crash-window | 8 | 全 PASS | 决策持久化后、signal 投递前崩溃，重启补偿唤醒 |

测试方法：真实进程测试（非 Mock）——host（Harness + engine 同进程）由 Python runner 启动，
Windows `taskkill /F /T` 树杀（POSIX 进程组 SIGKILL 双路径），杀点由标记文件轮询精确控制。

### 1.2 关键判据实测值

- **mark1 == 1 行**：已提交节点在两次崩溃后均不重跑——**pi-durable phase 恢复与 Workflow Journal Replay 两层恢复不打架**，本次 POC 要验证的核心命题成立。
- **mark2 == 3 行**：进行中节点每次重跑追加一次——Journal Replay 保证"已提交节点不重跑"，**不保证进行中节点恰好一次**（副作用重复实锤，风险告知场景）。
- **mark3 == 1 行**：终节点只执行一次，run 正常 completed。
- B-plain 复现报错原文：`run dbrun-7 仍被存活 owner 持有，拒绝恢复`——恢复#1 成功写入 24h 租约，恢复#2 被 leaseOwned 判定拒绝，24h 内 run 永久卡死。
- D-crash-window：决策文件写入时全系统无活进程（最严格形态），重启后 host 轮询补投 signal（日志 `dbrun-7-approval → delivered`），task 醒来 finalize 完成，stage1 不重跑、finalize 只执行一次。

### 1.3 复现产物

每次运行清场重建（`data-b-*` / `data-d-*`，已 gitignore）。全量命令：`python runner.py`（默认四场景）。

## 二、架构接缝问题（实测确认与新增发现）

### 2.1 租约 bug 坐实（用户核查发现 → 真实进程复现 → bridge 补偿修复）

- `engine.resume()` 写 `ownerInstanceId="engine-<pid>" + leaseUntil=now+24h`；`JsonlPersistence.claimRun` 判定 ② `leaseOwned` 只看时间戳不看 owner 存活。
- engine.ts:350 注释"此处恒可认领"是 Batch 0-B 的假设，0-C 加判定 ② 后已过时，注释未同步。
- **Bridge 层修复**：`LeaseCompensatingPersistence` 重写 claimRun——被拒时解析 owner pid，确认死亡则写过期哨兵（`1970-01-01`）再重试一次。不动 core，POC 验证了"死亡 owner 视为过期"这个 core 修复方向的可行性。

### 2.2 两层认领是互斥故障，不是冗余（比评估文档更严重）

评估文档 4.2 原方案"phase handler 顶部 claimRun(ownerInstanceId=durableTaskId)"**在实测中不可行**：Bridge 先 claim 会把租约写在自己名下，`engine.resume()` 内部的 claimRun 随即被拒抛错。最终接缝：

- phase handler 顶部只做"查状态再动作"三分支（无 manifest → start；非终态 → resume；completed → 直接收尾），**绝不在 Bridge 层 claimRun**；
- ownerInstanceId 保持"一次执行实例"语义（`engine-<pid>`），durableTaskId 只作 runId 派生源（关联标识），不进 claimRun。

### 2.3 runId 确定性派生免掉 memo

`runId = "dbrun-" + taskId` 确定性派生：prepare phase 崩溃重跑不产生第二个 run，连 pi-durable memo 都不需要。两套持久化的关联键由此唯一。

### 2.4 signal 的单写者约束落地形态

signal 投递（`tx.signal`）是 commit = 写操作，**只能由 storage 写进程（host）投**。跨进程形态为：审批方写决策文件（独立持久化）→ host 轮询发现 → host 投 signal。评估文档 4.3 的"Harness 内嵌 + 单写进程"方案由此自然覆盖 signal 投递。

两个 pi-durable 内建语义实测受益：
- signal 值在任务睡上之前投递也会存着（"stored in the task until a sleep on the key wakes on it"）——投递与睡眠顺序解耦；
- 重复投递返回 `duplicate`（值不被覆盖）——pi-durable 层天然幂等，task 层再用"finalize run 已 completed 则跳过"补第二道。

### 2.5 task faulted 语义

phase handler 抛错 → task 终态 `outcome.status="faulted"`（不是 failed）——host 按 outcome 判退出码时需覆盖 faulted。

## 三、Core 是否需要修改

**POC 范围内不需要**（bridge adapter 已补偿）。毕业为正式包之前建议按优先级修三处（均为规范化，非阻塞）：

1. **claimRun 判定 ② 增加 owner 存活性检查**（ownerInstanceId 含 pid 时 `isPidAlive`），或 engine run 终态化时清租约字段——根治 24h 假锁，之后 bridge 可退化为纯透传；
2. `engine.resume()` 拒绝文案区分"存活 owner 持有"与"残留租约"（现统一文案，误导诊断——POC 复现时靠对照实验才定位）；
3. 更新 engine.ts:350 过时注释。

## 四、是否值得毕业为 packages/durable-bridge

**值得。** 本次 POC 验证的不是"Pi Durable 能不能跑"，而是"它能否与现有 Workflow Engine 形成可靠的双层恢复系统"——答案成立。

毕业前置条件（按序）：

1. 补 A/C/E 场景（A：5 阶段长任务链；C：sleepUntil 定时唤醒跨进程重启；E：多 task 并发 storage 争抢 + requestId 去重）；
2. probe 类只读访问改 `readOnly` 打开（POC 里 probe 依赖"无活写者"时序，正式包不应依赖）；
3. 包面最小集：`DurableTaskManager`（task 创建/找回/等待）+ `WorkflowTaskAdapter`（run 级 phase 定义工厂）+ `LeaseCompensatingPersistence`（core 修复后可退役）；
4. pi-durable 锁精确版本 + 升级跑全量 runner 回归（Experimental API 无通知变动）;
5. 保持零业务耦合（wx/gzh 概念不进 bridge，POC 已遵守）。

## 五、交付清单

- `sandbox/durable-bridge-poc/src/`：host.ts（驻留宿主）、tasks.ts（B/D task 定义）、lease-persistence.ts（租约补偿 adapter）、spawn-executor.ts、approval.ts、probe-approval.ts
- `sandbox/durable-bridge-poc/workflows/`：b.js / d-stage1.js / d-stage2.js
- `sandbox/durable-bridge-poc/runner.py`：四场景编排（逐断言 PASS/FAIL，结尾汇总）
- 运行产物：`data-*/`（gitignore）

## 六、遗留

- A/C/E 场景未跑（按执行决定等 B/D 验证后再补）
- 重复投递 duplicate 分支本轮未自然触发（投递后 task 立即醒）；幂等防护已由 task 层断言覆盖，duplicate 语义属 pi-durable API 文档级证据
- probe 写模式打开依赖单写者时序（见毕业前置 2）
