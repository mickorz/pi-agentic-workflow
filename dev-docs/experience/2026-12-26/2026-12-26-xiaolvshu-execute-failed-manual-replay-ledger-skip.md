# 小绿书 workflow execute 失败但手动重放成功：run 终结 FAILED 后 F 登记会被跳过

日期：2026-12-26（sleepy-character-lab 篇）

## 问题现象

workflow `wechat_sticker_cards.js` 全流程跑到发布授权 checkpoint（审图 7/7 APPROVED、prepare 指纹已出），用户批准后 `printf 'y\n' | pi-workflow resume <runId> --yes` 续跑，checkpoint 确认通过（journal 记 `true`），但紧随其后的 publish execute 节点失败，run 以正常返回分支终结：`发布未成功: FAILED（卡片已就绪，修复后重跑断点续跑）`，run 状态变 `completed`。

诡异点：
- journal 里只有 22 条，**execute 节点没有任何记录**（checkpoint 确认之后直接没有新条目）——失败发生在 runPy 落 journal 之前或异常路径未写 journal；
- 立即手动重放同参数 execute（同指纹），**秒级全过**：7 张图上传 OK、DRAFT OK、DRAFTED；
- 草稿箱核对无重复草稿（第一次失败发生在入箱前，未产生残留）。

## 排查过程

1. `pi-workflow status` 确认 run 已 completed（FAILED 是 return 分支不是 crash）；
2. 逐条读 journal，确认 execute 无记录、无 stdout 可查；
3. 手动重放 `publish_sticker_cards.py --execute --approval <同指纹>` 成功——说明是瞬时失败（网络抖动/接口超时类），非内容或指纹问题；
4. 指纹绑定验证：手动 execute 时显式传了 `--title`（pages.json 同值），指纹校验通过。

## 根因

- execute 一次瞬时失败（具体接口未留下输出，疑似微信素材上传或 draft/add 网络抖动）；
- workflow 的 FAILED 分支是 `return`，**F 发布登记（publish_ledger）在 DRAFTED 分支才跑**——发布实际成功了（手动路径），但 run 状态是 FAILED，登记被跳过，发布索引缺本篇。

## 解决步骤

1. 手动重放 execute（同指纹）→ DRAFTED；
2. `draft/batchget` 核对草稿箱：total=1 无重复（第一次失败未入箱）；
3. 手动补 `publish_ledger.py add --media-id <draft_media_id>` → #42 登记成功；
4. 补 track_time 时间戳并把「发表」修正为 publish-state 的 updatedAt（真实入箱时刻）。

## 预防/注意事项

- **workflow resume 后报「发布未成功: FAILED」先别重跑整个 run**：先手动重放同指纹 execute（pitfalls #15 同源纪律——先手动复跑再判断），成功则走手动收尾；
- **手动路径发布成功后必查两处**：草稿箱有无重复（draft/batchget total）、发布索引有无登记（publish_ledger list 当日）；缺则手动补 add；
- 改进方向（未做）：workflow FAILED 分支在 execute 已入箱（publish-state=drafted）时也提示检查 ledger，避免依赖人记；
- 凭据目录备忘：`load_account_credentials` 的 aws.env 在 `packages/wx-article/aws.env`，不在 vault 的 `.aws-article/`（那里只有 config.json）。
