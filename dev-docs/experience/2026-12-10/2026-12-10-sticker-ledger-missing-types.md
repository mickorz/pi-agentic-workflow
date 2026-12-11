# workflow F 登记步缺 --types 致发布登记静默失败（2026-12-10，lemo-opuscar 首爆）

## 问题现象

lemo-opuscar 篇经 workflow 发布成功（DRAFTED，draft_media_id 正常返回），但发布索引未登记——`publish_ledger.py list` 仍 27 条。workflow run 状态 **completed**、无 error、journal 23 条止于 ledgerTitle，表面一切正常。

## 排查过程

1. journal 最后条是 ledgerTitle，publish_ledger 节点缺失 → 先怀疑进程死在中间；但 result.json 有完整返回值（publish_status=DRAFTED），排除崩溃。
2. 查 events.jsonl：`run-mxhijxzi-7ww9:107 node.completed publish_ledger exitCode=2`——节点跑了、非零退出。
3. 复现：node runner 调 publish_ledger.py add 不带 --types → `[FAIL] add 需要 --title、--kind、--types`。
4. 回溯：昨天 30446f1（F 登记自动化并入 workflow）就没传 --types；explainer-video 篇（同日）登记是 skill agent 人工跑的，其 run 里根本没有 publish_ledger 节点——该 bug 昨天上今天就爆，首次真实发布才覆盖到这条路径。

## 根因

两层叠加：

1. **参数缺失**：wechat_sticker_cards.js DRAFTED 分支的 publish_ledger 调用没传 `--types`（add 硬要求），且失败后 `log(过滤[OK])` 打印空串——失败被完全吞掉。
2. **可观测性缺口**：core 对非零退出的 command 节点**不落 journal**（journal 回放语义只记成功节点，失败节点 resume 会重跑），run 仍标记 completed——只看 journal/status 会误判"正常完成"。

## 解决方案

1. workflow 补 `--types`（args.types 可传，缺省 `开源项目`），失败时显式打 `[WARN] 发布登记失败（exit N）+ 手动补登记命令 + [FAIL] 原文`，不再静默。
2. 本次数据补齐：手动 `publish_ledger.py add`（#28）+ track_time 补记制作/审图/发布授权/发表。
3. Gate B 回归：sticker-cards-full 场景 ALL PASS。

## 预防/注意事项

- **诊断口诀：run completed ≠ 每步成功。journal 缺尾节点时先查 events.jsonl 的 `node.completed` exitCode**——events 是全量事件流（含失败节点），journal 只记成功节点。
- workflow 给发布后副步（登记/通知类）加参数时，对照被调脚本"硬要求参数"清单逐一核对；publish_ledger.py add 要求 title/kind/types 三件套。
- 新自动步上线后第一次真实发布是唯一可信验收——mock/fixture 难覆盖全部参数组合，发布后人工核对登记产物（发布索引条数 +1）应列入发布后固定动作。

## 二次案例（2026-12-11 早，lobehub-live2d-studio 篇之后 autoclip 篇）

- 参数已带全（--types 修复生效），workflow 内 publish_ledger 仍 **exit 2**，0.83s 即退、输出无 [FAIL] 行；同参数手工+包装层复现均 exit 0（重复登记还正确 SKIP）
- 时间相关性：resume 发生在早间机器唤醒后的冷启动窗口（事件时间戳 10:13）——python 启动器冷路径偶发异常码是 Windows 已知行为，未能锁定根因
- 处置：登记数据手工补（幂等，重复 add 会 SKIP）；workflow 加"失败 3s 后重试一次 + WARN 输出尾部 300 字"（原 [FAIL] 行过滤对 argparse usage 类错误是盲的——usage 打到 stderr 且不带 [FAIL] 前缀）
- 教训补充：**WARN 诊断信息要放完整输出尾部而非按前缀过滤**，否则自造的日志过滤器会把线索滤没

## 三次案例（2026-12-11 下午，photocraft 篇）

- 登记再次 exit 2（参数全带），且新增的**重试代码在 DSL 沙箱里炸**：`setTimeout is not defined`——workflow DSL 执行环境不暴露 Node 全局定时器，`await new Promise(r=>setTimeout(r,3000))` 直接 ReferenceError，把 run 整个拉成 failed（发布本体已成功入箱）
- 教训：**workflow DSL 脚本里不要用 Node 全局（setTimeout/console 计时器类），延时一律走命令节点**（`node -e "setTimeout(()=>process.exit(0),3000)"`）
- 登记已手工补；ledger exit 2 根因仍未锁定（包装层复现恒 exit 0），WARN 现在会带输出尾部 300 字，下次失败可直接看到 argparse 报错原文
