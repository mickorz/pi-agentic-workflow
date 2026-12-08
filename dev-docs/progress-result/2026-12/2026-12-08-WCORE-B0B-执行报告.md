# WCORE-B0B 执行报告 —— Batch 0-B：冻结 Persistence 契约

> 日期：2026-12-08
> 依据：`dev-docs/research/2026-12-08-工作流执行架构与移植性评估.md` v3 第九章 9.2（Batch 0-B）
> 目标：WorkflowPersistence 异步契约 + JSONL Adapter + engine 全调用点走契约 + 回调可等待化（await 落盘再继续）；验收=行为零变化

## 一、交付清单

### 新文件（3）

| 文件 | 内容 |
|---|---|
| `src/runtime/persistence-contract.ts` | WorkflowPersistence 契约（12 方法）+ TransitionRunInput / ClaimRunInput / AppendEventsInput / SaveDecisionInput + PersistenceConflictError（kind: STATUS / VERSION / LEASE / SEQUENCE）。core 只定义契约零实现 |
| `src/persistence/jsonl-persistence.ts` | JsonlPersistence：第一个 Adapter，包装原有文件函数，落盘格式字节级不变；实现 CAS / claimRun / 序列前置条件 |
| `tests/unit/persistence-contract.test.ts` | 契约测试 8 条（面向契约而非实现，未来 SQLite Adapter 直接复用）：CRUD 往返、CAS STATUS / expectedNotTerminal / force、claimRun 占用判定、SEQUENCE 前置条件、journal / result / decision 读写、异步化纪律耐久点 |

### 修改（7）

| 文件 | 改动 |
|---|---|
| `src/engine.ts` | 20+ 处文件直调全部改走 `persistence` 契约（await）；EngineConfig 新增 `persistence?`（缺省 JsonlPersistence，行为不变） |
| `src/events/types.ts` | `WorkflowEventSink` 返回 `void \| Promise<void>` |
| `src/events/emitter.ts` | emit 保持同步分配序号（19 处调用点零改动）；sink 返回 Promise 时串行排队（行序 == sequence 序）；新增 `flush()`，首个落盘错误由 flush 抛出 |
| `src/runtime/workflow-runtime.ts` | `onAgentJournal` 可等待（2 处声明）+ 三处写入点 await；新增耐久点 flush：agent 成功 / command 结束 / checkpoint 决策 / run 终态事件后（catch 分支 flush 失败不覆盖原始 error） |
| `src/persistence/run-store.ts` | RunManifest 新增可选 `version` / `leaseUntil`（旧 manifest 兼容读） |
| `src/application/run-service.ts` | ServiceConfig 透传 `persistence` |
| `src/index.ts` | 导出契约类型 / PersistenceConflictError / JsonlPersistence |

## 二、关键设计决策

1. **终态落盘纳入 `handle.result` 本身**：`run → finalize（saveResult + transitionRun）→ 才 resolve`。不能挂在 `.then` 副链——await 拉宽窗口，调用方 `await result` 后读快照会读到 `running`（实踩，回归 1）。
2. **终态 CAS 用 `expectedNotTerminal` 而非具体状态值**：执行期间中间态会变（running → waiting_checkpoint → 回 running），入口快照做 expectedStatus 必与之冲突（实踩，回归 3）。
3. **`force` 只留给 resume 路径**：终态 finalize 不用 force——force 会绕过终态不可逆守卫（worker-supervisor 注释记录过的 completed 被迟到写入回翻的真实 bug）。
4. **emitter 同步分配序号 + 异步串行落盘**：脚本时序、事件序号、19 处 emit 调用点全部不变；只把"写盘"变成可等待。
5. **claimRun 占用判定 = `status==="running" && isPidAlive(pid)`**：不能只看 pid（in-process 引擎下 pid 就是本进程）。JSONL 单机不按 leaseUntil 判占用——没有独立 Worker 抢租约，真租约竞争留给 SQLite Adapter（`ponytail:` 注释标明）。
6. **契约方法冲突必须以 rejected Promise 暴露**：`Promise.resolve().then(() => syncImpl())` 包装——同步 throw 会绕过调用方的 await / assert.rejects（契约测试抓出）。
7. **Worker 模式开关原样透传**：`eventsToDisk:false` 时 Worker 不落盘（Server 是 events.jsonl 单写者），契约化不改 IPC 所有权。

## 三、验收结果

| 验收项 | 结果 |
|---|---|
| typecheck / build | PASS |
| 契约测试（JSONL 实现） | 8/8 PASS |
| 核心回归 26 文件 | 195 测试 / 176 过 / **0 失败**（19 skip = python 守卫既有跳过） |
| 全量回归 | 523 测试 / 478 过 / 22 失败——与 Batch 0-A 基线失败清单逐条吻合（python3 占位符 16 + registry 漂移 1 + archive/symlink 4 + 活服务锁 1），**本批 0 新失败**；上批挂的 worker 两项本次反而通过 |
| 真实 agent 冒烟 | `pi-workflow run examples/smoke.js` completed，result.json 可读 |
| 异步化纪律耐久点 | 探针 + 单测双重验证：`handle.result` resolve 的同一瞬间 manifest=completed、journal=2 条、result.json 存在、事件以 run.completed 结尾——无延迟写入窗口 |

### 过程中抓到并修复的 3 个真回归（均为本批引入，契约测试/耐久点验证抓出）

| # | 现象 | 根因 | 修复 |
|---|---|---|---|
| 1 | `await result` 后快照读到 running | 终态写入挂在 `.then` 副链，await 拉宽窗口 | 终态落盘收进 result 链内（决策 1） |
| 2 | 跨实例 resume 被拒"仍被存活 owner 持有" | claimRun 只看 pid，丢了原校验的 status 条件 | 占用判定补回 `status==="running"`（决策 5） |
| 3 | checkpoint 拒绝后 manifest 永远停在 waiting_checkpoint（events 里 run.failed 已落盘） | finalize 的 CAS 用入口快照 status=running，与 wireCheckpointRecording 写的 waiting_checkpoint 冲突 → 冲突被吞 | 契约新增 `expectedNotTerminal`（决策 2） |

回归 3 最隐蔽：引擎单测拒绝路径是绿的，只有经 run-service（事件流驱动改 manifest）才触发。靠"events 有 run.failed 但 manifest 不是 failed"的矛盾证据定位。

### 失败分类修正（推翻前两轮"并行抖动"结论）

worker-supervisor 的 E05 / 取消升级在 **Batch 0-A 基线上单跑同样失败**（worktree 对比法）：真因是 **Worker 经 tsx 从源码冷启动需 5.1–5.3s，而测试 `waitFor("Worker ready")` 超时恰好 5000ms**，机器负载决定成败。本批未调大超时制造全绿假象，如实记录待处理（见经验文档）。

## 四、遗留与下一步

- **Batch 0-C 契约测试**：本批 8 条契约测试已作地基；0-C 补 worker/多写者场景断言，抽出可复用 contract suite 供 SQLite Adapter 引用。
- **worker-supervisor 冷启动临界**：waitFor 预算显式覆盖 tsx 冷启动，或测试改走 dist 产物。
- CLI 命令（stop/status/resume/list）、worker-supervisor、server/app 仍直调文件函数（宿主读路径）——按计划 Batch 2 宿主收口时切契约。
- RunManifest 拆分按 v3 9.3 留 Batch 1；本批仅加可选 version/leaseUntil，未扩大宿主耦合。
