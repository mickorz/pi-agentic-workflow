# XLS 执行报告 —— xiaolvshu ego lite 采集迁移 + 官网发现与适合性采集（2026-12-09）

## 完成时间

2026-12-09（commit `5e352a6`；可行性分析 `efff4c2`+`6e6322c`，方案依据 `dev-docs/research/2026-12-09/2026-12-09-egolite-迁移可行性分析.md`）

## 目标

用户四点定案落地：① GitHub 输入时从 README 找官网（demo 算）→ ② ego lite 实测判定是否适合截图做展示（产品展示/实例，分析完关标签）→ ③ 官网截图与 README 首屏的封面页位由用户在大纲确认时拍板 → ④ GitHub 采集整体从 chrome-use 迁 ego lite。

## 交付清单

1. **可行性分析**（research 文档）：路径 A（ego lite 装 chrome-use 扩展）否决（relay 多实例零实证+Space 语义冲突+价值倒挂）；路径 B（ego-browser 原生）推荐；**PoC 三步实测全过**（登录态继承/blob 页 evaluate 注入+clip 截图/page.close）+ goto 15s 默认超时坑沉淀；
2. **SKILL.md**：
   - 素材策略：三类→**四类**真实素材（README 首屏→官网首页→案例章节→UI 截图），采集引擎声明改 ego-browser；
   - 「README 首屏截图」「案例章节截图」两节：chrome-use 指令改写为 ego-browser 执行要点（nodejs 脚本形态/goto timeout:60000/clip 截图/每步 page.close() 硬性纪律）；钉元素截图法适配 clip；
   - **新增「官网发现与适合性采集」节**：官网两通道（gh api homepage 优先+README 正则兜底含 demo）→ snapshot 实见判定（适合=产品展示/实例；禁凭 README 想象）→ site-probe.md 留痕 → 截图（正方形纪律+克制最多 2 张）→ 三种结局均关标签 → 失败不阻塞；
   - 封面双候选页位：大纲.md 素材来源行列两候选+建议，确认点 1 用户拍板；
   - 职责边界句补官网采集；
3. **wechat_sticker_cards.js**：规划提示词首屏条目改双候选条件式+新增官网素材条目（指定封面/证据页两形态）；
4. **pitfalls #26**：页面不关坑补 ego-browser `page.close()` 对应（与 ego-browser skill 原生纪律同源）。

## 验收证据

- `pi-workflow validate` 通过；单测 10/10（script-dir+workflow-sources）；sticker-cards-full mock 场景 PASS；
- **explainer-video 流程级实测全链闭环**（`sandbox/egolite-poc/explainer-video/`，产物不进 git）：官网双通道一致命中（gh api homepage = README "Live 60fps Studio"）→ snapshot 实见判定适合（中文 hero+产品入口+video 演示区+3 实例切换+全屏审片）→ 1494×1494 正方形 clip 截图（399KB）→ site-probe.md 全留痕 → page.close()。

## 边界（未动）

- image-use 生图 web 后端（chrome-use 驱动 ChatGPT，与本线无关）；
- content-intelligence 采集器、gzh-preview 预览（各自通道）。

## 遗留问题

1. ~~截图视觉质量待用户目测确认~~ **已确认（2026-12-09 用户目测 OK）**：clip 超视口捕获行为正常，无需滚动分段截变体；
2. ~~正式首篇实战待用户发起~~ **已完成（2026-12-09）**：kaomei/explainer-video 全流程 DRAFTED 入草稿箱（A 采集→B 制作 0 AI 图→C 审图 8/8→D 两阶段指纹发布）；实战暴露并修复 4 坑——clip 超视口空白（CDP 视口重设法）/案例图 React 洗样式（视口重设后重新钉）/封面 title 折行吞题注（改单行短标）/审图通道不稳定（dashscope 通道固化进提示词）；页 2 text-card 违反 2026-12-03 偏好返工为 checklist；
3. 多屏产品站 github-site-demo.png 使用频率：首篇未用补充截图（官网单图已够），维持定义待后续篇章按需。

## 追记：DRAFTED 即发布完成定案（2026-12-09，commit `30446f1`）

- 用户定案：到草稿箱就算发布，无独立"后台手动发表"步骤；F 登记自动化——workflow DRAFTED 分支自动跑 publish_ledger.py add（标题从 pages.json 顶层读、media_id 自动带入）
- SKILL.md 流程总览 E/F 合并；preference.md 登记出处
- 首篇的登记已手工补跑（发布索引 #26）
