# WXP-P2 执行报告 —— Registry 与生产运行时改造（2026-12-08）

## 完成时间

2026-12-08（commit `07ade25`；P1.5 设计 `dev-docs/design/2026-12-08/2026-12-08-workflow-package-registry设计.md` 全量落地）

## 目标

多来源 registry 加载落地 + 两份 registry 按唯一清单拆分 + CLI/PM2/Gateway/依赖/引用面更新。评估文档 v2 §七 P2 批次。

## 交付清单

1. **core 调度链**：`contracts/wx.ts` WorkflowRegistration 增 `sourceRoot?/sourceId?`；`WorkflowRegistry.loadFromSources()`（跨源重复 ID 先注册者胜 + issue；registry 文件缺失该源零条目不炸整体）；dispatcher 相对 `reg.sourceRoot ?? deps.scriptsRoot` 解析。
2. **registry 拆分落位**：`dev-examples/wx-article/registry.json` 22 条（合并/去前缀/丢旧 ID article-insert-images）；`dev-examples/am-p0/registry.json` 瘦身 4 条。
3. **宿主接线**：`src/dispatch/workflow-sources.ts`（DEFAULT_WORKFLOW_SOURCES + WX_ARTICLE_ROOT 单点常量）；`wechat.ts` 双模式（无 --registry → 多来源，显式 --registry → legacy 语义不变）+ 来源横幅；`wechat-service.ts` 生态生成去默认注入 + 状态指纹双源展示；`wechat-app.ts` market_analysis_store.py 直调走常量。
4. **其余 16 个脚本 scriptDir 改写**：`scripts/` 内 `dev-examples/wx-article` 引用清零（含 wechat_article_publish 两处绝对路径、VISUAL_DIR 包根相对、提示文本动态化）；测试侧 scriptPath 以"内容→路径 Map"补齐（零调用点改动）。
5. **依赖挪包**：`@amaster.ai/pi-image-gen` + `@earendil-works/pi-ai` → packages/wx-article dependencies；pi-adapter 补 pi-ai 显式依赖（原靠根 hoist 的隐式引用）。
6. **测试**：`workflow-sources.test.ts` 新增（真仓 26 条加载契约/跨源重复 ID/JSON 自声明覆盖/缺源容错）；obsidian-workflows 存量断言 19/24 → 22/4；vr-approval/T20 断言范围改 wx-article 唯一归属。
7. **顺带修复**：mock-market-analysis fixture 补 python 探测（python3 Store stub 坑，对齐仓库既有探测约定）。

## 验收证据

- Gate B mock 全量 13 场景 PASS（含 integration 模式 approval 两场景）；
- 起服横幅实测：`registry=19 个流程（wx-article 15 + sandbox 4）`（无 --registry 的多来源默认模式，mock client + 独立 data 目录）；
- pm2 delete+start 生产切换：旧 args 指向已瘦身的 am-p0（崩溃自重启将只剩 4 条）——停机窗口内完成切换，服务 healthy、指纹行显示两源 22+4；
- 全量 538 用例：较基线净修复 1（registry 存量断言），余 20 失败均为既有环境失败（python3 Store stub / 8.3 短名 / 用户 WIP 相关）。

## 经验索引

- registry 拆分后"瘦身"文件与运行中 pm2 旧 args 的组合是隐形炸弹（崩溃自重启即丢生产流程）——拆分与 delete+start 必须同一窗口完成；
- 测试断言"两份 registry 都含 X"类跨文件不变式在拆分时集中爆（存量断言/T20/vr-approval 三处），属预期断裂面，逐一改唯一归属即可。

## 遗留问题

- 20 个既有测试失败（python3 别名 stub 为主）非本线引入，待环境侧治理；
- 用户 WIP（publish.py / sticker_cards 两文件 / service-lock）保持未提交。
