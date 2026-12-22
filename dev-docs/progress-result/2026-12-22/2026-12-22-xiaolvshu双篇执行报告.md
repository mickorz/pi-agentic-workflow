# xiaolvshu 双篇执行报告（online-squishy-model + 00GameDevs-VFX-Library）

- 日期：2026-12-22
- 状态：两篇均 DRAFTED（入箱即发布完成线），发布索引 #36/#37 已登记

## 篇一 · 电子捏捏 online-squishy-model

- 仓库：https://github.com/yangtianxu920-arch/online-squishy-model（tool 类，浏览器软体解压玩具，README 中文原生）
- 标题：`最近很火的3D捏捏源码工程`（用户自拟，len=13）｜封面：官网汉堡被戳瘪实拍（用户拍板）
- 素材：官网实拍 3 张（亮像素验证 pitfalls #28）+ README 首屏 + 仓库官方图 7 张；AI 生图 0
- 流程：大纲确认点 1（交互拍板封面+标题）→ workflow 一键（制作+审图）→ 审图 6/7 过、页1 REVISION（报"缺 Fig.1 图序断头"）→ **亲核推翻**（组件契约：role=cover 不渲染 Fig 序号，2026-11-27 定案）→ mark_review APPROVED → verify 20/20 → prepare/execute 指纹发布
- 产物：media_id=RzpZN4Rc6PTdKELZiQHK7YzV_WhBKhyc6Tq15U5CldWicQwGnUHQtOLmvRsubgO2，types=开源项目,AI做游戏,解压玩具,软体物理
- 文章目录：`E:/Obsidian/newsky/60_Workspace/写作/单篇/20261222/online-squishy-model/`

## 篇二 · 00GameDevs-VFX-Library

- 仓库：https://github.com/00vchannel/00GameDevs-VFX-Library（tool 类，100 款纯代码 Three.js 特效库，README.zh-CN 中文变体）
- 标题：`100款游戏特效，完全代码生成`（用户自拟，len=15）｜封面：官网黑洞吸积盘实拍（用户拍板）
- 素材：官网黑洞特效页实拍 + README 中文首屏（blob 页直截无需翻译）+ **本地拼图墙**（catalog.json 全 100 款官方缩略图 10x10 拼合 2444x1684，100/100 加载）；弃用：官网首页正方形视口 reflow 空白、hero GIF 静态拼贴单窗过小（site-probe.md 留痕）；AI 生图 0
- 流程：大纲确认点 1 → workflow 一键直达发布门（内置审图 7/7 全 APPROVED，含拼图墙 10x10 全满聚焦复核+目录数字自洽核验）→ 用户批准 → resume 入箱
- 产物：media_id=RzpZN4Rc6PTdKELZiQHK7f_raVJvqknapeKlTCH0YYVRmpkZpmwoLoPvOUK7Q1MA，types=开源项目,游戏开发,Three.js,特效
- 文章目录：`E:/Obsidian/newsky/60_Workspace/写作/单篇/20261222/00GameDevs-VFX-Library/`

## 本轮坑与修复

1. **workflow 发布登记路径 bug（已修）**：wechat_sticker_cards.js F 节用 `SC + '/publish_ledger.py'`（SC=sticker_cards 子目录），实际脚本在 scripts 根——登记 exit 2 失败，手动补登记后改两处引用为 `scriptDir + '/publish_ledger.py'`。
2. **审图组件契约误报（判例已入 pitfalls #10）**：Fig 序号"断头"实为既定设计；判据新增一类——组件代码内定案注释可直接作推翻依据。
3. **canvas 类官网正方形视口 reflow**：site-home.png 大面积空白弃用（site-probe.md 留痕）；黑洞性质图 darkPct 13%/colored 6% 属正常暗底发光体，亮像素阈值判读要按内容类型分。
4. **GIF 素材甄别**：hero-montage.gif 实为静态多窗拼贴非动画（8 帧逐帧抓取统计完全一致即证据），单窗过小不进页表。
5. bash 环境 `python3` 指向 Microsoft Store stub，统一用 `python`（3.14）。

## 经验索引

- pitfalls #10 追加 2026-12-22 判例（组件契约推翻）
- pitfalls #28 canvas 亮像素验证纪律再验证（黑洞暗底判读分型）
- site-probe.md 两篇均留痕（含弃用记录，审计可回溯）
