# 小绿书截图页 caption 出画：两行大标题/contain 布局都会把图注挤出 1440 画板

日期：2026-12-21（live2d-forge 篇实测）

## 问题现象

workflow 审图 agent 判页 5/6 REVISION_REQUIRED：figcaption 渲染缺失（"底缘 80px 条带仅米黄无文字，三轮独立扫描一致"）。两页均为 screenshot-with-caption + well 1x1：

- 页 5：无 crop 字段（image_fit=contain，源图 800x800 方形）+ 标题"AI 只补看不见的"自动折行成两行（"的"字孤行）
- 页 6：crop manual（1 x 0.804 cover）+ 标题"纯2D烘出3D光"折行两行（"光"字孤行）

而同构的页 7（crop manual 1 x 0.75 cover + 单行标题 7 字）caption 正常。

## 排查过程

1. 铁律先行：先亲核再采信——zai 直读 output/05.png + 零依赖墨迹分带扫描。证实 caption 确实缺失（非 OCR 误读）：05 图井墨迹带直达 y≈1407，无独立文字带；06 同。
2. 第一轮修复想当然：只缩短 caption + 标题加 \n 断行（"AI 只补\n看不见的"）——重渲后 05 依然出画，且加 crop manual（w1 h1 cover）后图井反而更低（1434）。
3. 墨迹分带对照 06/07（井止 y=1302、caption y=1319）才发现真正变量：**05 无论自动折行还是手工 \n，标题都是两行 h-display（124px），标题块多占 ~140px，把 904px 井 + caption 推出 1440 画板**。第一轮只治了孤字没治行数，白重渲一次。
4. 另一坑：zai 读卡片时会**把 SVG 图内部的文字当成卡片文案转录**（05 的图注位置 zai 转录出的是 SVG 内部收束句"蓝图 refs 白名单…"），差一点误判 caption 已渲染。必须以"FIG.N 开头的小字"为 caption 识别锚点，配合像素分带扫描双确认。

## 根因

pitfalls #22 机制在截图页同样成立：**双行 h-display 标题（+~140px）+ 1x1 井（904px）+ caption 三者总和超 1440 画板**，caption 被推出画外；#22 原文只写了 checklist 场景，截图页没人设防。另：zai 对"图内文字 vs 卡片 UI 文字"无区分能力，SVG 信息图页尤甚。

## 解决方案

1. 截图页标题**一律单行短句**（≤6~7 汉字宽，ASCII 减半估），语义靠 caption 承载——本篇页 5 改"只补看不见的"、页 6 改"2D烘出3D光"后一轮过。
2. 规划阶段容量预算按"单行标题 + 井 + 两行 caption"算，两行标题 = 直接换短标题，不要指望 \n 断行救（断行只防孤字，不省高度）。
3. 改 pages.json 后全链：build_html → render --only 该页（逐条）→ normalize → 墨迹分带扫描 + zai 双确认 → mark_review。
4. 审图采纳纪律：zai 转录的"caption"必须带 FIG 前缀才算卡片图注；否则可能是图内文字。

## 预防/注意事项

- 墨迹分带扫描是-caption 出画的确定性判据（井带止于 ~1302 + 文字带 1319 起即健康；井带过 1400 即出画），比 zai 单次目读可靠。
- \n 手工断行与"控制行数"是两件事：h-display 行数由宽度决定，断行点只影响断在哪。
- 经验同源：pitfalls #22（checklist 触底）、#24（1x1 井 904px 单行标题预算）。
