# WX-MOCK engine.py 收尾 killpg 连坐自身（mac 进程组自杀，stdout 契约断裂）

2026-12-08 拉取后跑 WX-MOCK Gate B 验收时发现。**早于本次拉取就存在**（孤儿进程自
2026-10-27 起累积），与代码重构无关，属 engine.py 在 macOS 的既有缺陷。

## 问题现象

- `python3 engine.py --scenario execution-success.json` 场景本身 **PASS**
  （report.json verdict=PASS、断言全过），但进程退出码 **143**（SIGTERM），
  stdout 停在最后一步 `[OK]`，`report: ...` 与 `=== ALL PASS ===` 永远打不出来
  ——README 承诺的 stdout 契约（结尾 ALL PASS / exit 0/1）断裂。
- 机器上残留 2 组 10-27 / 11-13 的孤儿 mock 服务进程（`node pi-workflow` 包装进程 +
  tsx `src/cli/index.ts wechat start` 子进程各一）。
- 换 `python3 -u` + 输出重定向到文件复跑：现象一致，日志止步于 `[OK]`——排除缓冲假象。

## 排查过程

1. report.json 已写出 → `finally` 里 `write_report()` 已执行，卡点锁定在 `eng.svc.kill()`。
2. `kill()` 的 mac 分支：`os.killpg(os.getpgid(self.proc.pid), signal.SIGTERM)`。
3. `ps -o pgid` 查存活服务：包装进程与 tsx 子进程同组；而 `subprocess.Popen(cmd, ...)`
   **没开 `start_new_session`** → 服务进程组 = 引擎 python 自己的进程组。
4. 结论：killpg 的 SIGTERM 广播到引擎自身 → python 默认 SIGTERM 处置终止 → exit 143，
   "ALL PASS" 收尾输出与 exit 0 契约全部丢失。旧孤儿 = 当时 killpg 抛错/未执行等历史环境
   差异下服务树存活（直接 `kill -TERM <pid>` 实测服务可正常终止，服务并无信号免疫）。

## 根因

`Popen` 未做会话隔离，`killpg` 收尾时把引擎自己（及其 bash 父进程组）一并 SIGTERM。
Windows 走 `taskkill /T` 按树杀不受影响——纯 POSIX 侧缺陷。

## 解决方案

`engine.py` 服务 Popen 增加 `start_new_session=True`（POSIX 生效；Windows 忽略、
仍走 taskkill 分支）：

```python
self.proc = subprocess.Popen(cmd, cwd=str(REPO), start_new_session=True,
                             stdout=open(self.log_file, "a", encoding="utf-8"),
                             stderr=subprocess.STDOUT, env=env)
```

修复后：单场景 `[RUN]→[OK]→report:→=== ALL PASS ===`、exit 0、零孤儿；
`--all --mode deterministic` 11 场景全过。另手动清掉了历史孤儿进程。

## 预防/注意事项

- **杀进程组前先问自己是谁**：`killpg(getpgid(child))` 在 child 未开新会话时=杀自己的组。
  子进程长驻服务一律 `start_new_session=True`（POSIX）后再 killpg，语义才收敛到"服务树"。
- 引擎类工具的**退出码即契约**：exit 0/143 与 stdout 截断是"自杀"的直接指纹——
  场景 PASS 但 exit≠0/1 时，优先查信号传播路径而不是场景逻辑。
- 顺手排查环境：`pgrep -fl "wechat start"` 看有没有历史孤儿（mock 实例用独立 --data
  目录，孤儿不碰 pm2 生产数据，但占端口排查视线、易误导后续排查）。
