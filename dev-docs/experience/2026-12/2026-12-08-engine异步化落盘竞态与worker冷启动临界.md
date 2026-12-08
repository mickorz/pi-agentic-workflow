# engine 异步化落盘的三类竞态与 Worker 冷启动临界真相

## 背景

Batch 0-B 把 engine 的 20+ 处同步文件写入改成异步持久化契约（`await` 落盘再继续），`WorkflowEventSink` / `onAgentJournal` 回调可等待化。改动核心区域（checkpoint / resume / 终态）出现 3 个真回归 + 1 个被误判两轮的"抖动"。

## 回归 1：终态写入挂在 `.then` 副链

- **现象**：`await handle.result` 之后 `getRun()` 读到的 status 还是 `running`。
- **根因**：把 `saveResult + transitionRun` 放在 `handle.result.then(...)` 里——result 先 resolve，落盘后行；同步写时代这窗口小到测不出来，异步化把它拉宽成了必现竞态。
- **修复**：终态落盘收进 result 的 Promise 链**内部**（`await finalize(result); return result;`），resolve 时磁盘已是终态。副链只留唤醒事件消费者。
- **教训**：异步化改造时，"写完才继续"的耐久点必须整体搬进主链，不能保留原同步代码的"事后补偿"结构。

## 回归 2：CAS 丢了一半条件

- **现象**：跨实例 resume 报"run 仍被存活 owner 持有，拒绝恢复"。
- **根因**：新写的 claimRun 只看 `isPidAlive(pid)`——in-process 引擎下 pid 就是本进程，永远存活。原代码的占用判定是 `status === "running" && isPidAlive(pid)` 两个条件，重构时丢了 status 这一半。
- **修复**：claimRun 占用判定补回 status 条件。
- **教训**：把既有守卫"显式化"为契约方法时，逐字段对照原判定条件；丢条件的典型信号是"原来能过的场景现在被拒"。

## 回归 3（最隐蔽）：入口快照做 CAS 期望值

- **现象**：checkpoint 拒绝后 manifest 永远停在 `waiting_checkpoint`，但 events.jsonl 里 `run.failed` 已经落盘——**事件说失败了，状态说还在等审批**。
- **根因**：engine 的 `finalize` 用 `transitionRun({ expectedStatus: manifest.status })`，而 `manifest` 是 execute() 入口的快照（running）。执行期间 run-service 的事件流订阅（wireCheckpointRecording）已把磁盘改成 `waiting_checkpoint` → CAS 冲突 → `PersistenceConflictError` → 被外层 catch 吞掉，终态永远写不上。
- **定位关键**：引擎单测的拒绝路径是绿的（不经 run-service），只有集成路径触发。"events 与 manifest 自相矛盾"是铁证——两个数据源只有一个在撒谎，查中间谁改过状态。
- **修复**：契约新增 `expectedNotTerminal: true`——终态写入的前置条件是"当前不是终态"，不锁定具体中间态；终态不可逆由此显式保证（已是终态则拒绝再次迁移）。
- **教训**：CAS 的期望值要么取"刚读到的最新值"，要么表达不变式（如"非终态"），**绝不用陈旧快照**。

## 附带发现：契约方法不得同步抛错

`Promise.resolve(syncFn())` 里 `syncFn` 同步 throw 的话，异常发生在 Promise 构造之前，调用方 `await` / `assert.rejects` 都捕获不到 rejection。契约方法的冲突路径用 `Promise.resolve().then(() => syncImpl())` 包装（契约测试抓出）。

## "Worker 并行抖动"真相（推翻两轮误判）

worker-supervisor 的 E05 / 取消升级 / start→completed 在 Batch 0-A 基线单跑也失败（worktree 对比法）：

- **根因**：Worker 经 tsx 从源码冷启动实测 **5.1–5.3s**，而测试 `waitFor("Worker ready 覆盖 pid")` 超时恰好 **5000ms**——预算与耗时重合，机器负载决定成败。时好时坏被误判为"并行抖动"两轮。
- **正确处理**：本批未调大超时制造全绿假象；如实记录，留待改 waitFor 预算或让 Worker 测试走 dist 产物。
- **教训**：`waitFor` 超时值与被等待操作的真实耗时（尤其进程启动/转译类）要做算术对比，"偶发失败"先量耗时再怪负载。

## 排查工具箱（本次实证有效）

1. **矛盾证据法**：同一 run 的 events.jsonl 与 manifest.json 说法不一致时，逐个列出"谁在什么时机写谁"，竞态窗口自己浮出来。
2. **最小探针脚本**：单测失败但原因不明时，写 20 行探针复刻测试调用链，打印每一步的磁盘真实状态（`tests/unit/_probe.ts` 临时文件，用完即删）。
3. **worktree 基线对比法**：`git worktree add ../baseline HEAD` + junction 共享 node_modules，同批文件跑基线，严格区分"我改坏的"与"既有的"（详见 `单测套件挂起排查与worktree基线对比法.md`）。
