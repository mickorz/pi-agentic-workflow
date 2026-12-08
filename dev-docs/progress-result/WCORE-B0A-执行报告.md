# WCORE-B0A 执行报告 —— Batch 0-A：冻结 Agent 与 Command 边界

> 日期：2026-12-08
> 依据：`dev-docs/research/2026-12-08-工作流执行架构与移植性评估.md` v3 第十二章（Batch 0-A）
> 目标：engine 去 Pi 默认 + CommandExecutor 接口定义（core 零默认实现）+ 根层注入；验收=单测行为零变化

## 一、交付清单

### 新文件（4）

| 文件 | 内容 |
|---|---|
| `src/runtime/command-executor.ts` | CommandExecutor / CommandContext 接口 + 三个语义常量（DEFAULT_COMMAND_TIMEOUT_MS / DEFAULT_COMMAND_OUTPUT_BYTES / COMMAND_KILL_GRACE_MS，自 workflow-runtime 迁入）；core 只定义契约零实现 |
| `src/adapters/node/node-spawn-command-executor.ts` | NodeSpawnCommandExecutor（原 runCommandProcess 原样下沉：spawn shell:false / 输出上限 / 超时与中止双杀 SIGTERM→3s→SIGKILL / 错误文案不变）+ 无状态单例 nodeSpawnCommandExecutor |
| `src/pi-engine.ts` | 根聚合层兼容入口：piRunnerFactory（等价迁移原 engine 兜底行为，按 manifest.cwd / input.model 构造 PiAgentAdapter）+ createPiWorkflowEngine（缺省自动注入 runner 工厂与 Node spawn 执行器） |
| `tests/unit/core-seams.test.ts` | 注入守卫测试 ×3：engine 缺 runner 显式报错 / command() 缺注入抛 COMMAND_EXECUTOR_MISSING / core 源码零 Pi 依赖（grep 级断言） |

### 修改（9 源 + 5 测试）

| 文件 | 改动 |
|---|---|
| `src/runtime/errors.ts` | 新增 COMMAND_EXECUTOR_MISSING（不可恢复） |
| `src/runtime/workflow-runtime.ts` | WorkflowRunOptions / SharedRunContext 加 commandExecutor；commandImpl 缺注入抛 COMMAND_EXECUTOR_MISSING（结构性，与 validateCommandSpec 同款处理）；执行体替换为 executeCommandViaExecutor（core 聚合 run 级 + composite 局部中止面成单一 signal 传宿主）；runCommandProcess 整体删除（~130 行搬家）；常量 re-export 保持导出面；spawn import 移除 |
| `src/engine.ts` | **删除 PiAgentAdapter import（core 解耦红线落地）**；EngineConfig 新增 runnerFactory?: RunnerFactory + commandExecutor?；execute() 缺 runner 抛 WorkflowScriptError（构造零副作用，只读引擎不受影响） |
| `src/application/run-service.ts` | ServiceConfig 新增 runnerFactory / commandExecutor（application 层零 Pi import），构造透传 |
| `src/server/worker-main.ts` | 引擎构造改 createPiWorkflowEngine（根聚合组合点；PI_WORKFLOW_TEST_RUNNER=fake 显式 runner 路径保留） |
| `src/cli/shared.ts` | runWorkflow 调用注入 commandExecutor（adapter 本就显式） |
| `src/cli/commands/wechat.ts` / `route.ts` | createRunApplicationService 注入 piRunnerFactory + nodeSpawnCommandExecutor（in-process 执行路径；web 的 supervisor 模式只读不注入） |
| `src/index.ts` | 导出 CommandExecutor/CommandContext/常量/RunnerFactory + 根层 createPiWorkflowEngine / piRunnerFactory / NodeSpawnCommandExecutor |
| 测试 ×5 | command-node / idea-article×3 补 commandExecutor 注入；wx-dispatch 进程 B 补 fakeRunner（v3 语义：跨进程宿主必须自带 runner） |

### 关键设计决策

1. **CommandExecutor context 只传单个聚合 signal**：core 在 executeCommandViaExecutor 内把 run 级 + composite（race 局部中止）信号聚合为一个 AbortController，宿主只见一个 signal——与 agent attempt 的中止面模式同构。
2. **超时/双杀留在执行器**：core 只能取消 signal 杀不了子进程；timeoutMs resolve 后随 spec 传入执行器（journal 哈希身份不变）。
3. **record 状态更新搬回 commandImpl catch**：abort→aborted / 超时与 spawn 失败→failed，与旧实现逐字段一致（durationMs/error 不落同旧实现）。
4. **engine 读引擎不受影响**：缺 runner 报错只在 execute()（start/resume 触达），构造零副作用——worker-supervisor 的只读 reader 引擎不变。

## 二、验收结果

| 验收项 | 结果 |
|---|---|
| typecheck / build | PASS |
| 受影响测试单跑 | command-node 13/13、core-seams 3/3、wx-dispatch 20/20、worker-supervisor 7/7 |
| 真实 agent 冒烟 | `pi-workflow run examples/smoke.js`：completed，1 agent，tokens=7166，"pi-workflow smoke ok" |
| command 链路冒烟 | 纯 command 脚本经 CLI：completed 0.5s，"cmd-executor-ok"（NodeSpawnCommandExecutor 全链路生效） |
| core 零 Pi 依赖 | core-seams grep 断言绿 |
| **行为零变化** | 全量 515 测试 / 468 过 / 23 跳过（python 守卫）/ **24 失败全部为基线既有或环境性，本次改动造成 0 个新失败** |

### 失败分类（24 项，git worktree HEAD 基线对比法核验）

| 类别 | 数量 | 性质 |
|---|---|---|
| python3 Store 占位符（本机 python3 不可执行） | 16 | 既有环境失败：write/handoff/status 系列在基线干净树同样失败 |
| registry 基线漂移（wx-article 19/24 断言） | 1 | 既有：dev-examples 工作区漂移（registry.json 非本次改动） |
| archive python 脚本 ×2 / symlink 权限 / writeEcosystemConfig | 4 | 既有环境失败（基线复现） |
| wechat-service service stop | 1 | 环境性：本机 `.pi-wechat/service.lock` 持有者 pid=23164（用户 12/7 启动的常驻服务）触发混跑互斥退出 2；基线 worktree 无锁故通过 |
| worker-supervisor（E05 / 取消升级） | 2 | 并行负载时序抖动：单跑 7/7 全绿；两次全量跑分别挂 4 个/2 个（"waitFor Worker ready"心跳超时），非本次引入 |

## 三、中途修正

- wx-dispatch「跨进程决策恢复」首跑挂起整个套件：进程 B 不带 runner → resume 被 v3 新语义正确拒绝 → 原执行留下未 resolve 的 checkpoint promise + wait 轮询 60s 超时挂起。修复 = svcB 注入 fakeRunner 后 1.8s 通过。排查与基线对比法详见 `dev-docs/experience/单测套件挂起排查与worktree基线对比法.md`。

## 四、遗留与下一步

- **Batch 0-B（Persistence 契约）**：异步接口（20 处同步 fs + 3 处同步 fire 回调可等待化）、transitionRun CAS / claimRun 租约、checkpoint 事务边界。
- **Batch 0-C（契约测试）**：同套测试验 JSONL 与未来 SQLite 实现。
- 既有环境失败 24 项与本批次无关，建议后续单独处理（python3 探测下沉 / registry 基线校准 / worker 测试并行稳定性）。
- README/docs 的第三方接入说明待 Batch 2 拆包时一起补。
