# 单测套件挂起排查与 worktree 基线对比法

## 问题现象

Batch 0-A 改造（engine 去默认 runner）后跑全量单测 `npx tsx --test tests/unit/*.test.ts`：

1. 第一次 600s 超时被杀；
2. 第二次跑到 432 个测试后**挂死**（日志 6 分钟无更新），但无新失败输出；
3. 单跑任一文件都正常（command-node 13/13、wx-dispatch 20/20）。

## 排查过程

1. **先看日志停在哪**：最后一个完成的测试是 wx-dispatch 的「跨进程决策恢复」——它本身以 ✖ 失败（61s = 测试内 wait 轮询超时）。
2. **定位失败根因**：该测试模拟跨进程：进程 A（带 fakeRunner）把 run 跑到 waiting_checkpoint 后弃置；进程 B（`createRunApplicationService({ baseDir })` **不带 runner**）提交决策 → decideCheckpoint 内部走 resume → 新语义下 execute 缺 runner 抛错 → run 永不推进 → 测试 wait("completed") 60s 超时失败。
3. **挂起根因**：失败的测试留下了**未 resolve 的 checkpoint promise**（进程 A 的 confirm() 永远挂起）+ engine 有界事件 waiters——node:test 的文件进程事件循环不清空，整个套件停在文件收尾。测试失败本身"完成"了，但残留的 pending 状态卡死了 runner。
4. **修复**：svcB 注入 fakeRunner（v3 语义：跨进程宿主必须自带 runner）→ 该测试 1.8s 通过，套件恢复推进。

## 根因

两条叠加：

1. **语义变更暴露了测试的隐式依赖**：旧代码 engine 兜底 PiAgentAdapter（resume 回放路径从不真正调用它，只是"需要它存在"），测试进程 B 靠这个兜底存在。core 去默认后此依赖显性化。
2. **失败测试的副作用清理不完整**：挂起不是失败本身，而是失败路径留下的未 settle promise。测试里起过 engine run 的，失败分支也要能收敛（本例靠正确注入让 resume 成功收敛）。

## 解决方案

- 测试修复：`tests/unit/wx-dispatch.test.ts` svcB 带 fakeRunner。
- 套件挂死时的止损：`powershell Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where CommandLine -match 'tsx --test'` 找 PID 定点 Stop-Process（**绝不全量 taskkill node.exe**——本机跑着用户 pm2 常驻服务/MCP/采集器）。

## 预防/注意事项

1. **改 engine/注入语义前先 grep 测试里的隐式依赖**：`createRunApplicationService({ baseDir })` 不带 runner、`runWorkflow` 不带 commandExecutor 的调用点，都是"靠默认实现存在"的隐式契约；语义收紧后必须逐个补注入。
2. **worktree 基线对比法（判定"是不是我改坏的"）**：改动后出现批量失败时，`git worktree add ../repo-baseline HEAD` + `cmd //c mklink /J ...node_modules`（junction 共享依赖，秒级就绪）+ 在基线跑同批文件。本次用该方法确证 21 个失败在干净树同样失败（python3 Store 占位符 / registry 基线漂移 / symlink 权限），**改动造成 0 新失败**。用完 `git worktree remove --force` 清理。
3. **环境性失败分类要留证据**：service stop 失败 = 本机 `.pi-wechat/service.lock` 活锁（用户常驻服务 pid 23164）触发混跑互斥；基线 worktree 是新目录无锁故通过——目录相关而非代码相关，这类"基线过、本仓挂"要先查运行时状态文件再怀疑代码。
4. **worker-supervisor 类（spawn 真子进程 + 心跳超时）测试在并行负载下天然抖动**：两次全量分别挂 4 个/2 个，单跑 7/7 绿。判定标准=单跑结果，不要按并行跑的抖动失败改代码。
