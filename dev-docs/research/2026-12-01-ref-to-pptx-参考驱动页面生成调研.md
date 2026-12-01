# 调研：ref-to-pptx 的"截图→页面"机制，及其对 xiaolvshu 讲解图的参考价值

> 日期：2026-12-01 · 对象：`thirdparties/ref-to-pptx-skill`（forguse，MIT，40 脚本约 8000 行）
> 调研动机：评估其"参考稿驱动页面生成"机制能否借鉴到 xiaolvshu 讲解图片（diagram-design SVG/图片驱动信息图）的生产线。

## 一、先纠正一个直觉：它不是"截图生成 PPT"

ref-to-pptx 的本质是 **"从截图提取视觉规则，再用规则驱动新页面生成"**——截图是视觉语言的来源（style reference），不是内容的载体。链路：

```
参考稿(截图/PDF/PPTX) + 内容大纲
  → ① 原图研究：提取视觉规则（八维度观察框架）
  → ② style-profile.json：结构化视觉规范（确定性输入）
  → ③ 逐页 plan：版式原型库选型 + reference_use 出处登记
  → ④ SVG/HTML 生成：每页带 design contract（对齐/间距/避让规则，绑定 SVG 稳定 ID）
  → ⑤ 三道程序化校验：plan_project check-style / layout_audit.cjs 几何审计 / render_check 截图
  → ⑥ 单页试排 + 独立评审评分门（冻结 rubric 后才许打分）
  → ⑦ 扩稿到全组 → PPT Master 导出可编辑 PPTX
```

## 二、四个值得注意的机制

### 1. 参考稿拆解是结构化的，不是"看一眼学样子"

`references/reference-analysis.md` 给出**八维度观察框架**：画布与版心 / 字体排版 / 配色 / 渐变阴影光线 / 信息密度与留白 / 对齐与分组 / 图表配图 / 重复线索。每条观察必须注明原始页码/区域 + 置信度，并区分三类：
- **固定线索**（必须延续：如左上角标题、两种字重、细横线）
- **可调项**（允许适配：栏数、图表数量）
- **身份素材**（需授权复用：logo、姓名、照片）

PPTX 源走 `inspect_reference.py` 做 XML 级图层清点（绘制顺序/媒体哈希/srcRect 裁切/渐变色标）；扁平截图则按框架人工观察，"证据不足时写'可能'"——不虚构确定性。

### 2. 视觉规范是机器可校验的 JSON，不是散文

`style-schema.md` 定义 style-profile.json：palette（每个色键带 color_use 用途说明）/ typography（每个字级角色带 family/size/weight/line_height/ink/use）/ margins / visual_system（basis/viewing/spacing/imagery/page_families）。`plan_project.py check-style` 先校验规范本身的完整性和角色作用域，然后才允许展开逐页设计。**偏好登记从"文字描述"升级为"可校验的数据"是它最大的工程亮点。**

### 3. 设计契约 + 浏览器端几何审计

每页 SVG 带 `contract.rules`，五种规则：`align / inside / gap / equal-gap / avoid`，绑定 SVG 元素稳定 ID + 容差（tolerance 1-2 单位）。`layout_audit.cjs` 在浏览器里用 getScreenCTM 把所有元素坐标换算到 SVG 根空间逐规则检查；image 元素还用祖先 clip 容器修正可视框（图片被裁切时按可见部分算对齐）。关键设计哲学写在注释里：**"Contracts are authored design intent, never automatically learned from an unchecked draft"**——契约是作者声明的意图，不允许从草稿自动反推。

### 4. 单页试排 + 冻结 rubric 的独立评审门

- 先挑**最难的代表页**试排（poster 页和信息页各有自己的参考和评审）
- 评分标准（rubric）必须**先冻结**才能评分：每条 similarity 项绑定 reference_region + 可指认的 failure_condition；标准有缺失先修标准
- 独立评审 agent（非作者）先对原图打分再对试排打分，四维：绝对质量 / 核心相似度 / 转换保真度 / 序列延续；0-5 半步分 + 加权 + critical 封顶规则（critical≤1 分直接封顶 66%）
- 所有评审证据（原图裁切/渲染截图的 sha256）随项目存档

## 三、xiaolvshu 讲解图现状 vs 可借鉴点

| 维度 | xiaolvshu 现状 | ref-to-pptx 做法 | 可借鉴度 |
|---|---|---|---|
| 风格输入 | preference.md 文字描述（02-七件套）+ 参考图路径，每次靠 agent 重读领会 | style-profile.json 可校验 schema | **高**——把七件套偏好结构化成 xiaolvshu 的 style-profile |
| 版式选型 | diagram-templates 仅 2 个模板（workflow-map/install-flow），靠 agent 现场发挥 | page-prototypes 按"当页任务"索引的构图关系库，每条带可调变量+验收方法 | **高**——按讲解图任务类型（对比/并列/流程/分层/全貌-细节）扩原型库 |
| 几何质量 | 审图 agent 视觉判断（OCR 假阴性高，pitfalls #10 三轮实锤） | contract.rules + layout_audit 程序化几何审计 | **中高**——SVG 讲解图可加声明式对齐/溢出契约 + 浏览器审计，把"看起来对齐"变成"算出来对齐" |
| 流程 | 全组渲染后统一审图 | 最难代表页先试排+冻结评分门 | **中**——讲解图先试排最复杂一张，通过再画其余；评分门对单图太重可裁 |
| 产物 | PNG 直出 | PPT Master 可编辑导出 | 不借鉴——xiaolvshu 产物就是 PNG |
| 参考分析 | 图片驱动信息图判定（能否用真实图表达） | 八维度观察+三分类（固定/可调/身份） | **中**——观察框架可充实到 diagram-design 规范里 |

## 四、结论与落地建议

**能参考，且借鉴点清晰**，但应做"元素级吸收"而非流程移植——ref-to-pptx 的四阶段+多轮独立评审是为一份 deck 服务的重量级流程，xiaolvshu 卡片组一条 workflow 已闭环，不必套。

按性价比排序的落地项：

1. **讲解图 style-profile 结构化**（收益最大）：把 preference.md 02-七件套风格（暖白 #F5F8FC 底/深海蓝 #142B49/科技蓝 #1776E8/青绿 #16B6AF/暖橙仅一处警示）从文字升级为 `_cards/style-profile.json` schema，build_html 注入 SVG 时作为确定性输入，讲解图不再逐篇重新领会偏好。
2. **讲解图版式原型库**：在 `.pi/skills/xiaolvshu/assets/diagram-templates/` 之下按任务类型扩充（对比/并列/流程/分层堆叠/全貌-细节/清单映射），每条带"当页任务/可调变量/验收判据"三段式说明。
3. **SVG 声明式契约审计**（可选，工程量较大）：diagram 页 SVG 关键元素加稳定 ID + align/inside/gap 规则，浏览器端脚本审计后再交审图 agent——直接针对 pitfalls #10（审图误读）的根源性问题。

登记：preference.md 如拍板做 1/2 项再登记；本调研先立此存照。
