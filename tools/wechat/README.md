# tools/wechat —— 微信线运维与装机工具

从 dev-examples 毕业归位的微信服务运维工具集（R3，2026-12-09，dev-examples 退役批次）。

## 工具清单

| 工具 | 用途 |
|---|---|
| `task_stats.py` | 任务成功率统计基线（只读消费 `tasks.jsonl`；gzh-article-craft pitfalls 引用） |
| `setup-autostart.py` | PM2 开机自启装机（Windows 计划任务）；**通用版已抽包，新项目用 `npx pm-service-autostart --key <键名>`**（@pi-agentic-workflow/pm-service，本脚本保留作装机对照） |
| `setup-logrotate.py` | pm2-logrotate 按天滚动装配；**通用版已抽包，新项目用 `npx pm-service-logrotate`** |
| `standalone-adapter.ts` | 微信登录二维码 SOP 工具（`npx tsx tools/wechat/standalone-adapter.ts --qr`；wechat start 启动失败提示引用） |
| `verify-p0{a,b,c,d}.py` | P0 各阶段服务验收脚本（历史可重复执行） |

## task_stats.py 用法

```bash
python3 tools/wechat/task_stats.py --data-dir .pi-wechat --stale-hours 2
# 只看某天起的任务
python3 tools/wechat/task_stats.py --data-dir .pi-wechat --since 2026-10-27
```

### 口径

- terminal = completed / failed / cancelled；running 超过 `--stale-hours`（默认 2h）无更新判为僵死
- strict 成功率 = completed / terminal（乐观）；real = completed / (terminal + 僵死)（悲观）
- 已知口径洞（待补）：run 层终态未落盘（run-attempts.jsonl 只有 launched/linked 事件），
  Run 层成功率暂不可算；tasks.jsonl 每行是状态快照，不去重会重复计数。

### 首次基线（2026-10-27，全部历史）

原始 77 行 → 去重 34 任务：completed 24 / failed 5 / cancelled 4 / running 1（僵死 1，cli summarize 10-21）。
**strict 72.7% / real 70.6%**，渠道 wechat 30 / cli 4。
Top 工作流：article-prepare 5/8 ok、videodigest-extract 5/7、github-research 3/6。
