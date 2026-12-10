---
name: xiaolvshu
display_name: 小绿书创作全流程
description: 素材(本地文章目录或 GitHub 仓库链接，2026-11-12 起支持 GitHub 链接，2026-11-29 起 clone 入 ~/xiaolvshu-repos/ 本地缓存、不进 vault，流程同本地)到成套 3:4 小绿书卡片(封面+内容页)的完整流程：页面规划(大纲.md 用户确认，两确认点制 2026-11-12)->版式渲染与截图证据页->审图(误读亲核)->两阶段发布授权->newspic 入草稿箱(后台手发)。生图唯一通道 image-use(ChatGPT 订阅，无授权门)。Use when 用户要把素材/github 项目"做成小绿书/做成卡片/卡片化/发布贴图/发布图片帖"。
description_zh: 素材到成套卡片、审图、newspic 入草稿箱的小绿书生产全流程，含页面容量纪律与踩坑规避清单。
---

# 小绿书创作全流程（xiaolvshu）

小绿书 = 微信"图片帖"（newspic）：一组 3:4 竖版卡片（1080x1440，封面+内容页）+ 标题 + 配文，入公众号草稿箱后**后台手动发表**。与公众号文章线（gzh-article-craft）是两条独立流程：用户要写长文走那边，要把素材做成图片卡片组走本 skill。

**先读两份**：① `references/pitfalls.md`——踩坑清单是地基，规划/制作/审图/发布的"必须避免"都在那；② 仓库根 `preference.md`——用户偏好登记册，流程中每次可复用的拍板（钩子风格、断行偏好、发布时机）当场登记并 commit。

分层职责：本 skill 管**规范、审批与救火**；确定性编排走 `sticker-cards` workflow；具体生产与发布由 `packages/wx-article/scripts/sticker_cards/` 脚本族执行。本 skill 不重复脚本实现。

## 流程总览

| 阶段 | 动作 | 产物 / 落盘点 |
|---|---|---|
| A 页面规划 | 素材三问 -> 写大纲.md -> **用户确认（确认点 1，2026-11-12 改制）** -> 写 pages.json | `<文章目录>/_cards/大纲.md`、`pages.json` |
| B 制作 | 截图预处理 -> AI 生图（image-use 唯一通道，无授权门）-> HTML 构建 -> 渲染 -> normalize -> verify | `_cards/output/01..NN.png` |
| C 审图 | 逐页读图核验 -> mark_review 结构化判定 | `_cards/cards-manifest.json` 审核状态 |
| D 发布授权 | prepare 取指纹 -> 人工批准 -> execute 同指纹 | `publish-state.json` kind=sticker, DRAFTED |
| E/F 发布登记 | **DRAFTED 即发布完成（2026-12-09 定案）**——无独立发表步骤，发布成功后 workflow 自动跑 publish_ledger 登记（含 media_id 与类型标签） | `<vault>/60_Workspace/写作/单篇/发布索引.json` |

文章目录约定：**一律建在 Obsidian vault 内** `E:/Obsidian/newsky/60_Workspace/写作/单篇/<YYYYMMDD>/<主题>/`（2026-11-14 定案）。红线：**严禁建在 pi-workflow 仓库内**（含新建仓库内 60_Workspace）——仓库根 `.aws-article/` 只存 vault_root 指针无 aws.env，会让 publish.py 向上查找提前命中致凭据找不到；且仓库内目录未 gitignore，素材/产物会混入 git。踩坑记录：dev-docs/experience/2026-11-14/2026-11-14-xiaolvshu-article-dir-must-be-in-vault.md。**GitHub 仓库克隆不落 vault（2026-11-29 定案）**：vault 走坚果云网盘同步，全量克隆（含 .git）动辄数十 MB 占网盘空间——克隆统一放本地主目录 `~/xiaolvshu-repos/<owner>-<repo>/`（见下文「输入两种」；存量克隆同日已迁出，清单在 `~/xiaolvshu-repos/README.md`）。卡片工作目录 `_cards/` 在文章目录下，与文章线 imgs/ 天然隔离（publish-state 记 kind=sticker，混型发布显式拒绝）。

## 耗时记录（2026-11-11 新增，复用文章线 track_time.py）

每阶段完成时记一条时间戳（数据落文章目录 time-log.jsonl），发布后出耗时报告，与文章线共用同一脚本和历史汇总入口：

```bash
S=".pi/skills/gzh-article-craft/scripts/track_time.py"
# 阶段完成时顺手记一条（补录历史加 --ts "YYYY-MM-DDTHH:MM:SS"；--article-dir 传文章目录，不是 _cards/）
python3 "$S" log --article-dir <文章目录> --stage 制作
# D execute 入箱成功后：单篇报告；跨篇历史分析同文章线
python3 "$S" report --article-dir <文章目录> --html   # html 版落 文章目录/耗时报告.html（2026-11-13）
python3 "$S" report --vault-root "<vault>/60_Workspace/写作/单篇"
```

- 小绿书标准阶段名（跨篇一致，与文章线区别）：规划 / 制作 / 审图 / 发布授权 / 发表；会话开始可加一条 `--stage 规划 --event start`
- E 发表时间戳规则（2026-12-04 用户定案）：**publish 入箱成功即自动记一条 `--stage 发表`（发表时间按草稿箱时间计，即 publish 时刻），不等后台手动发表确认、不事后补记**；后台手动发表与入箱的间隔不再计入耗时分析
- 报告算法与文章线相同：阶段耗时=相邻完成点间隔，含阶段内等待用户确认的时间

## A. 页面规划（唯一内容产出点）

**素材策略（2026-11-27 定案；2026-12-09 采集引擎改 ego-browser）**：图像素材只走两条真实通道——**贴图**（已有图片/演示 assets）与**截图**（ego-browser 采集：README 首屏/官网/案例/UI 界面/网页证据，2026-12-09 起 chrome-use 全面替换为 ego lite，见 references/pitfalls.md 与 dev-docs/research/2026-12-09/2026-12-09-egolite-迁移可行性分析.md）；AI 生图维持 2026-11-19 克制偏好不收紧（≤2 张/篇且 ≤30%，能真实不 AI，采集不到删图留文不用 AI 凑数）。**GitHub 输入时四类真实素材优先（2026-12-09 官网通道补齐，仅 tool/hybrid 类）**：README 首屏（项目身份）→ 官网首页（产品展示力，适合时采集，见「官网发现与适合性采集」）→ 案例章节（真实成果）→ 仓库 UI/演示截图（运行效果），文字卡负责解释技术价值——不为凑页数上 AI 生图。**全组统一 3:4 1080x1440**：封面定全组展示比例（异尺寸会被后台裁剪/补底），卡内图框按素材比例配 well（正方形素材配 1x1，pitfalls #19），但发布物永远是整张 1080x1440 卡，组内永不混尺寸；文字卡/清单/金句页保留。

**项目类型识别与视觉策略分流（2026-11-27 评审定案，helix/spritecook 两类实战后提炼）**：GitHub 项目分享不应只有一种截图生产模式——规划前先判定类型：

| 类型 | 判定信号 | 主要分析对象 | 主要视觉素材 |
|---|---|---|---|
| **tool 工具类** | 有 UI/操作/运行结果（演示 assets、截图、Web 界面） | 产品功能与操作 | 真实截图（README 首屏/案例/UI） |
| **skill-library 能力库** | 以 skills/ 目录 + SKILL.md 为主体、无 UI 演示资产 | Agent 能力与工作流 | 架构图/流程图（diagram-design）+ 示意贴图（image-use ≤1） |
| **hybrid 混合型** | 既有产品 UI 又有 Skill/MCP 层 | 产品与 Agent 能力并重 | 截图 + 架构图 |

原则：**没有真实 UI，就不要为了完成截图任务而制造截图**——Skill 类仓库的 README 截图只 produced 一篇“仓库介绍”，价值密度极低。

**Skill 库结构化分析（模式 B 流程，spritecook 篇实测）**：不能只读 README，必须读实际的 SKILL.md（README 常漏新技能）：

1. 递归读全部 `skills/*/SKILL.md`，逐个提取：能力职责 / 触发条件 / 依赖的 MCP 工具 / 输入输出 / 执行流程 / 质量约束
2. 按能力分组（如 spritecook 实测分五组：生成 / 后处理 / 动画 / 引擎集成 / 工作流支撑）
3. 提炼文章核心观点（Skill 层与 MCP 层的分工、跨技能的 asset_id 主线等）
4. 视觉方案：**图片驱动信息图优先判定（2026-11-27 二次评审定案，spritecook 篇重制实证）**——生成视觉图前先问：这张图的主要信息能否用真实图片或示意图片表达？**能 → 图片驱动信息图**（图片占主要视觉面积，文字只作注释，箭头只表关系；SVG 里用 `<image href>` 嵌真实产物缩略图）；**不能（权限/调用关系/数据结构/复杂状态机）→ 纯 SVG 节点图**。素材来源四级优先：①项目真实产物 ②项目真实 UI/Demo 截图 ③AI 生成辅助示意图（标注概念演示，不得伪装实际产物）④纯图标/几何。密度限制：一张图只讲一个核心观点；每阶段 ≤2~3 条说明；复杂内容拆两张，不压成一张大图；全部 Skill 目录名/工具参数不塞进图，卡片小字注明对应 Skill 即可。**解释卡与产线图分工（2026-11-27 用户确认）**：讲协作机制（如 Skill 编排 vs MCP 执行）用轻流程时间线卡（编号节点 + 气泡/清单示意 + 真实产物小图 + 底部一句总结），完整产线图讲端到端各阶段——两卡各讲一件事不撞车。技术实现：保持 SVG/HTML 渲染方案，`<image href="../assets/本地相对路径">` 引用素材（HTML 在 _cards/diagrams/ 下，素材随 HTML 放 _cards/assets/），渲染后统一检查图片加载状态（naturalWidth=0 计数=0 才过）；页面滚动触发懒加载后再截
 + AI 主视觉封面 ≤1（image-use，中文标题用 canvas 后期排版补——AI 直写中文不可靠）+ diagram-design 架构图/流程图 2 张（800×800 规范）+ 文字卡承载分工/明细/安装
5. **内容定位五问**（面向老板+AI 负责人+开发者）：解决了什么原来需要人工完成的问题？把哪些能力固化进了 Agent？多个 Skill 怎么协作？最终交付什么成果？这种模式对其他企业工作流有什么借鉴价值？

注意：ai-image 页规划时即预写确定性产物路径 `_cards/assets/ai-{no:02d}.png`（ASSET_FMT 页号确定，生成后即就位，build 阶段校验必须有）；生图后如需标题排版，用 chrome canvas 补排（pitfalls #21 同源技法，AI 直写中文不可靠）

**发布索引互引（2026-11-25 新增）**：规划前先跑 `python packages/wx-article/scripts/publish_ledger.py list --article-dir <dir>` 查发布历史；配文与发表时对同类型历史内容互相引用话题标签（如"AI做游戏"系列互相提及）。类型标签随内容定，可自创新词（现有：AI做游戏 / 开源项目 / Claude Code / AI行业动态 / 核实）。

**输入两种（2026-11-12 新增 GitHub 链接）**：

1. **本地文章目录**（现有方式）：素材已在 vault `E:/Obsidian/newsky/60_Workspace/写作/单篇/<YYYYMMDD>/<主题>/` 下
2. **GitHub 仓库链接**（如 `https://github.com/can4hou6joeng4/boss-agent-cli`）：agent 建文章目录（主题取 repo 名，**必须建在 vault `E:/Obsidian/newsky/60_Workspace/写作/单篇/` 下**，见上方红线）后克隆仓库、从 README/docs/仓库结构提取素材三问的答案；截图素材从仓库内图片/演示 assets 取（复制进 `_cards/assets/` 走 prep_screenshots）；仓库拉取失败（私有/网络）→ 用 zread 系列 GitHub 工具读结构化内容作为回落；后续流程与本地目录完全一致。**克隆落点（2026-11-29 定案）：本地主目录 `~/xiaolvshu-repos/<owner>-<repo>/`**（Windows：`C:\Users\<用户>\xiaolvshu-repos\`），命令 `git clone --depth 1 <url> ~/xiaolvshu-repos/<owner>-<repo>/`——**不再 clone 进 `<文章目录>/引用/`**（旧做法，vault 坚果云同步、全量克隆含 .git 占网盘空间）；已存在同 URL 克隆直接复用（要新版本 rm 后重 clone）；克隆在 vault 外，**把克隆绝对路径记进 `_cards/大纲.md` 素材来源行**，防后续找不到；翻译版 README.zh-CN.md 等中间产物也落克隆目录不落 vault，vault 内只留复制进 `_cards/assets/` 的最终素材

**README 首屏截图（2026-11-27 新增，仅 tool/hybrid 类；skill-library 类跳过本节，走模式 B 结构化分析；2026-12-09 采集引擎改 ego-browser）**：用 ego-browser（ego lite）打开仓库页，截 README 渲染区首屏存 `_cards/assets/github-readme-first-screen.png`；该文件存在时与官网截图构成封面双候选（页位见「官网发现与适合性采集」，缺省 README 首屏优先）——workflow 规划提示词按大纲.md 用户确认的页位执行（缺省第一页 role=cover + screenshot-with-caption，真实项目截图作封面，对齐真实素材优先偏好）。**ego-browser 执行要点（2026-12-09 PoC 实测）**：`ego-browser nodejs` 跑脚本（git-bash 用 heredoc，PowerShell 5.1 写 .mjs 文件入口，见 ego-browser skill）；`page.goto` 一律显式 `timeout: 60000`（GitHub 页资源多，默认 15s 会超时但页面已可用）；截图用 `page.screenshot({ clip })`（evaluate 取/设元素矩形）；**每步采集结束 `page.close()` 关闭标签页**（用户纪律 + ego-browser skill 明文要求，Agent 创建的页用完必关）。要点：

- **语言变体优先；无中文版先翻译再截（2026-11-27 二次迭代）**：①有中文变体（README.zh-CN.md 等）→ 从 README 内语言切换链接解析真实路径（如 `/blob/main/README.zh-CN.md`），走 blob 页渲染预览截图；②**无中文变体 → 先翻译出中文版再截，不截英文**（读者看不懂英文）：翻译保 markdown 结构（标题/列表/代码块/链接/表格原样，专有名词/命令/模型名保留英文），落克隆目录 `~/xiaolvshu-repos/<owner>-<repo>/README.zh-CN.md`（不进 vault）；渲染 = `gh api markdown -f text="$MD" -f mode=gfm -f context="<owner>/<repo>"`（gh 已认证 5000/h；**gfm 模式+仓库 context 更贴近 README 原生语义**——表格/任务列表/仓库引用，2026-11-27 评审建议，后续仓库默认用 gfm；helix 篇无表格用的 markdown 模式）优先，匿名 urllib（60/h/IP）回落；得 HTML 片段 → 在英文 blob 页 evaluate 注入 `article.markdown-body.innerHTML`（样式 100% GitHub 原生，读者无感知）→ 钉元素法照旧；注入被 React 洗掉就重新注入再截
  - **首屏中文结构调优（helix 篇实测）**：若原 README 首屏被大图占据（Logo+截图占满 823px，中文全在下方），翻译版可把中文简介/特性段移到图片段之前——本地化排版本就是翻译职责，保证首屏有中文
  - **图片徽章网络不可靠**：shields.io 徽章（camo 代理或直连）在部分网络会破图（helix 篇 5/5 破）→ 翻译版把图片徽章改成纯文字链接行（永不破图）
  - **相对路径重写（注入前对 markdown 源做，比改 HTML 稳）**：API 不知道文件在仓库的位置。以 README 所在目录为基准：`base_raw=https://raw.githubusercontent.com/<owner>/<repo>/<分支>/<readme目录>/`、`base_blob=https://github.com/<owner>/<repo>/blob/<分支>/<readme目录>/`；图片 `](./a.png)`/`](a.png)`/`](../x.png)` 及 `<img src="相对">` → `base_raw`+归化路径；链接指向 `.md`/无扩展名 → `base_blob`+路径；`#锚点`与绝对 http(s) 保持原样（不重写）
  - **缓存与限流**：翻译 md 与渲染 HTML 都落盘（HTML 落 `_cards/assets/readme-zh-<md的sha8>.html`），md SHA256 未变不重复请求；遇 403/429 按 `retry-after` 响应头退避等待，不连续重试
  - **失败即跳过，不回落英文（2026-11-27 评审修正）**：翻译失败/渲染 API 失败/截图失败 → 直接跳过 README 截图，走原 cover-hook 文字封面流程——**宁缺毋滥，不拿读者看不懂的英文截图充当封面**
  - **blob 页瞬时 404/503**：首次导航可能报 404 Unicorn 或 503（GitHub 瞬时故障，urllib 同报），reload/退避重试即好，不是仓库或流程问题（helix 篇实测）

- 定位 `article.markdown-body`（2026-11 实测 `#readme` / `[data-testid=readme]` 已不存在，选择器逐级回落并校验可见性与 innerText 长度）
- **钉元素截图法**（视口直截会混入侧栏、缩窄视口又 reflow 变窄；clip 定元素矩形即避开）：evaluate 给 article 设 `position:fixed(0,0)` + 实测宽度 x 目标高度 + `overflow:hidden` + 白底（html/body `overflow:hidden` 关滚动条），`page.screenshot({ clip: {x:0, y:0, width, height} })` 即纯 README；截后 evaluate 还原样式。GitHub 桌面 markdown-body 宽约 1012px（满足 >=720px 可读线；需 2x 像素时用 screenshot 的 scale 选项）
- **clip 超视口 = 空白 + clip 参数走独立捕获路径（2026-12-09 双实锤，ego-browser 与 Playwright 关键差异）**：坑① `screenshot({clip})` 不捕获视口外文档区——clip 高于视口时超出部分全空白（explainer-video 首篇：视口 532 + clip 1480 → 65% 空白）；坑② **带 clip 会走独立 capture 路径，钉元素 fixed 盒子不参与，拍到的是文档层当前可见区域（含 GitHub 左侧文件树）**（zeqi 篇：钉元素正确但交付图 1/3 宽是文件树；无 clip 全视口截图则正常）。**修复（两坑同解）：不用 clip 参数**——截前 `page.cdp("Emulation.setDeviceMetricsOverride", {width: W, height: H, deviceScaleFactor: 1, mobile: false})` 把视口设成目标尺寸，**全视口截图（无 clip 参数）**，截后 `Emulation.clearDeviceMetricsOverride` 还原；顺序纪律：①原布局下等图片懒加载完成 → ②钉元素/滚动 → ③设视口 → ④等重渲染稳定（2s）→ **重新验证钉样式仍在** → ⑤全视口截图 → ⑥还原
- **正方形出图（2026-11-27 比例对齐，用户纠偏）**：钉元素高度 = 实测宽度（如 846x846），出正方形图配 **well_ratio 1x1**——比例相等免疫 contain 留白/cover 裁切（pitfalls #19 同源纪律）；勿用 4x3（左右留白柱）或 3x4（1205px 井高+标题必超 1440 画板，pitfalls #22）
- 页面有 `isolation:isolate` 包裹层，任何 body 级遮罩会被整体压住（pitfalls #23），**勿用遮罩方案**；完成后还原页面样式
- 失败（无 README/超时/DOM 变更）→ 直接跳过走原有流程（仓库 assets 截图/文字封面），不阻塞
- **截图页标题单行纪律**：封面/案例截图页 copy.title 一行、≤7 汉字宽、禁 \n（1x1 井 904px 预算按单行标题计，pitfalls #22/#24）；详细信息全部放 caption

**README 案例章节截图（2026-11-27 新增，紧随首屏截图；2026-12-09 采集引擎改 ego-browser）**：读 clone 下来的 README（语言变体与封面同一选择），发现**案例章节**且**配图+说明俱全**时，追加截一张案例区首屏存 `_cards/assets/github-readme-cases.png`：

- 章节识别：##/### 标题命中 `/(案例|示例|实战|作品|showcase|examples?|demos?|gallery)/i`
- 门槛：章节内（至下一同级/更高级标题）>=1 张图片且说明文字 >=50 字，不满足跳过
- 截图：钉元素法变体——盒子钉 top:0 盖满视口（宽 x 宽正方形），**用 el.scrollTop=章节偏移**（文章文档 top - 盒子文档 top）让章节标题对齐视口顶；overflow:hidden 盒子可编程滚动，**勿用负 top 偏移**（整个盒子会移出视口，拍到的是背景页，pitfalls #23）
- 截图偶发 captureScreenshot 超时：等 3~5s 重试即过（滚动/加载后渲染器忙，非页面死，勿重启浏览器）
- 落位：workflow 提示词把该图排为前部截图证据页（well_ratio 1x1）；无案例章节/门槛不满足 → 跳过，不阻塞

**官网发现与适合性采集（2026-12-09 新增，ego lite 定案；用户四点决策落地）**：GitHub 输入时在 README 首屏/案例截图之后追加——从仓库找官网（**在线 demo 也算官网**），用 ego-browser 实测是否适合截图做展示（**适合 = 产品展示页或实例演示页**）：

- **官网发现两通道（demo 算）**：①结构化优先：`gh api repos/<owner>/<repo> --jq .homepage`（非空且 http(s) 才算）；②README 兜底：克隆内 README 的链接/badge 命中 `/(官网|主页|网站|website|homepage|在线|演示|试用|demo|live|try\s?it|playground)/i` 的外链（排除 github.com 自身、包管理页 npm/pypi/crates、纯 badge 图片）；两通道均无 → 跳过本节不阻塞
- **ego-browser 实测检索**：`page.goto(官网URL, {timeout: 60000})` → `page.snapshot()` 检索：**适合** = 产品 UI / hero 演示画面 / 可交互实例（页面有可截的展示性内容）；**不适合** = 纯文字着陆页 / 404 或域名失效 / 跳应用商店 / 需登录才见内容。判定必须基于 snapshot 实见，**不许凭 README 描述想象**
- **判定落盘**：`_cards/site-probe.md`（官网 URL、发现通道、适合/不适合、一句理由、截图路径或“无”）——审图环节复核依据，也是“为什么没用官网图”的留痕
- **适合 → 截图**：首屏 clip 截图（正方形纪律同首屏：宽 x 宽）落 `_cards/assets/github-site-first-screen.png`；多屏产品站可加截 1 张实例操作页 `_cards/assets/github-site-demo.png`（克制，最多 2 张）
- **页位（用户定案）**：官网截图与 README 首屏是**封面双候选**——大纲.md 素材来源行必须列出两候选与建议页位，**确认点 1 由用户拍板封面用哪张**；pages.json 按拍板结果写；未采集到官网截图时维持 README 首屏封面缺省
- **会话纪律（用户明确要求）**：分析完 **`page.close()` 关闭 ego lite 标签页**——适合/不适合/失败三种结局都要关；一个仓库的采集尽量共用同一 TaskSpace 页签复用（用完即关）
- 失败（超时/DOM 异常/被墙）→ 判定落盘 site-probe.md 记“不适合+原因”，跳过截图不阻塞

先回答素材三问，再动 pages.json：

1. 这组卡片**一句话讲什么**（中心论点，决定封面钩子与 quote 收尾）
2. 给谁看（他们的搜索词/关键词决定标题与封面文字）
3. 钩子是什么（封面第一眼：数字/反差/利益点）

pages.json（schema v2）硬约束，`validate_pages.py` 会拦：

- 页数 1~9；页 1 必须 role=cover；no 唯一递增；source 仅 html|ai-image
- html 页 layout 必填枚举：cover-hook / text-card(Statement) / editorial-essay(解释卡) / process-card(轻流程卡) / comparison-card(对比卡) / screenshot-with-caption / checklist / quote（2026-12-02 Text Layout System 新增三版式：按内容结构选型勿千篇一律 text-card——一个观点→text-card、解释原理→editorial-essay(body \n 分 2-3 段)、介绍步骤→process-card(steps [{t,d}] 3-5)、表达差异→comparison-card(left/right {tag,t,items[]})、并列要点→checklist、金句→quote；竖版卡片媒介下 comparison/essay 为上下对照形态——Guizang 官方设计，勿要求左右分栏；密度纪律 >=75% 画布：essay 2-3 段+takeaway、process 每步完整句、comparison items 3-4 条，内容不够合并页或换版式）
- **页 2 版式定案（2026-12-03 用户拍板）**：封面后首张内容卡（页 2）**一律用 checklist 列表形式**，不用 text-card 大段陈述——开篇痛点/能力用编号列表（points+notes）更易扫读；规画时直接按 checklist 写，不再先写 text-card 再返工（mdldm-maitian 篇首例）
- screenshot 页 asset 以 `_cards/assets/` 开头且文件真实存在（先把素材图复制进去）
- **title <=20 字**（微信后台实测上限，draft/add 接口不拦但后台拦）；content 配文 <=1000 字
- pages.json.title 就是发布标题（兜底链第一顺位），与最终 --title 保持一致——两者都进发布 hash，不一致会导致下次重跑 hash 漂移、触发无谓的 draft_update

**容量纪律（规划阶段就要过，不是渲染后才发现）**：

| 字段 | 版式 | 单行容量 | 纪律 |
|---|---|---|---|
| copy.title（text-card 大字 / 截图页·清单页标题） | h-display 124px | **约 7 个汉字** | 超了手工断行（写 \n）或缩句；每行断在语义边界（词组/标点后） |
| emphasis（quote 金句） | 64px | **约 13 字** | 长金句手工断行成 3~4 行等长行，末行 >=4 字防孤字 |
| 封面 gz-cover__title | --chars 自适应 | 按最长行缩放 | 支持 \n 三行设计；**品牌名不拆行**（Claude Code 必须同行） |
| 底部 meta 小字 | 每栏窄 | 自然折行可接受 | 不算缺陷，但别放关键信息 |

孤字尾行（末行只有 1~2 字）不是错误但是硬伤——规划时就按容量断好行，省一轮重渲。

截图页素材规则：UI/代码截图强制 image_fit=contain（禁 cover 裁切）；宽 <720px 的图文字可能不可读，换高清图或放大局部；**过扁横幅（宽高比 >2:1）不做截图页**——contain 后只剩一条细带。

**确认点 1 = 大纲.md（2026-11-12 改制，替代规划审批门；与文章线同构）**：agent 先产出 `_cards/大纲.md`（每页一行：页码/版式/标题/要点/素材来源，含主题色板与容量预算），**必含发布标题候选小节（2026-11-16 定案）：>=2 个候选、每条 len() 实测 <=20 字、标出首选，确认点 1 连标题一起定**，pages.json.title 与最终 --title 锁定同一候选；落盘并聊天摘要给用户；用户改文件或聊天提修改，多轮均可；确认后锁页表写 pages.json，以 skip_confirm:true 非交互跑 workflow（workflow 内规划 checkpoint 仅作交互模式的兼容门）。容量纪律（下方表格）在写大纲.md 时就按住，确认后不再因容量返工。

## B. 制作

**路径一（首选）：workflow 一键。**

```bash
pi-workflow run packages/wx-article/scripts/wechat_sticker_cards.js \
  --args '{"article_dir":"<文章目录绝对路径>","shots_dir":"<截图目录>","count":7,"style_mode":"editorial","publish_method":"draft"}'
```

args 契约：article_dir 必需；shots_dir 截图目录（规划 agent 会复制进 _cards/assets）；count 页数上限（缺 6，硬上限 9）；title/content 可显式传（覆盖 pages.json）；types 发布登记标签逗号分隔（缺省 开源项目，随内容定，进发布索引）；publish_method draft(缺省)|none；account_slot 缺 1；skip_confirm 跳规划门——**确认点 1 已在 workflow 外经大纲.md 完成（2026-11-12 改制），常规路径一律 skip_confirm:true**；发布授权 checkpoint 仍不可 skip。

checkpoint 语义：带 `--non-interactive` 时人工门进入等待态（退出码 3），批准后 `printf 'y\n' | pi-workflow resume <runId> --yes` 续跑（只余 checkpoint 一个 readline，喂一个 y；详见 pitfalls #6）。

**职责边界（2026-11-27 评审补充）**：GitHub 输入的素材采集（clone/翻译/README 截图/案例截图/官网发现与适合性采集）是 **skill agent 的前置步骤**，workflow 只消费 `_cards/assets/` 里已存在的素材文件，不会自动补截图；补做截图后必须删除 `_cards/pages.json` 重新规划（workflow 检测到既有 pages.json 会跳过规划，新素材不会被旧页表吸收）。

**路径二（部分重做/断点）：手动驱动脚本族。** 全部在仓库根执行：

```bash
SC=packages/wx-article/scripts/sticker_cards
C=<文章目录>/_cards
python $SC/validate_pages.py  --pages $C/pages.json --cards-root <文章目录>     # schema 门
python $SC/build_html.py      --pages $C/pages.json --out $C/index.html --cards-root <文章目录>
node thirdparties/guizang-social-card-skill/scripts/render.mjs $C/index.html --out $C/render            # 字体内嵌；弱网/超时直接加 --no-embed
node .../render.mjs $C/index.html --only xhs-03 --no-embed --out $C/render      # 单页重渲（多次 --only 只有最后一个生效，多页就逐条跑）
python $SC/normalize_cards.py --pages $C/pages.json --cards-dir $C              # 注意 --cards-dir 传 _cards 目录
python $SC/verify_cards.py    --pages $C/pages.json --cards-dir $C [--require-approved]
```

铁律：**pages.json 任何变更后必须重跑 normalize**（manifest 与 pages sha 绑定，不重绑 verify/发布门直接拒）；normalize 对未变化的页幂等并**继承已有审核**，只重置产物真变了的页。改一页文案 -> render --only 该页 -> normalize -> 该页重新 mark_review。

AI 生图页（可选）：**通道唯一 image-use（2026-11-12 定案：ChatGPT 订阅 web，chrome-use 驱动已登录浏览器，零 API 计费、订阅内消耗，不再设付费授权门）**；支持 pi-image-gen 等其他 provider 的代码路径保留但默认不用。拒绝/失败=终止，提示词已存档可稍后重跑。纯文字+截图页的组合零费用，素材类内容优先这条路。

**图形页（流程图/架构图/结构化清单，2026-11-11 新增）**：内容含流程/架构/分组关系、纯文字卡表达不了时，用 diagram-design 规范手绘 SVG（参考 `.pi/skills/xiaolvshu/assets/diagram-templates/` 两个模板：workflow-map 架构图 / install-flow 流程图，参数化点见文件头注释；版式选型查同目录 PROTOTYPES.md 原型库——2026-12-02 新增：L 分层/P 并列/F 流程/D 全貌细节/M 映射五系列，每条带构图关系/可调变量/验收判据三段式，大纲标注原型编号；ref-to-pptx page-prototypes 机制借鉴）。**风格规范读 `assets/style-profile.json`**（2026-12-01 定案：02-七件套偏好结构化——palette/typography/spacing/composition/constraints 五段确定性输入；分层/清单/对比类讲解图默认沿用，流程/架构图可按内容选模板灰系或本规范；ref-to-pptx 调研后元素级借鉴，调研见 dev-docs/research/2026-12-01/2026-12-01-ref-to-pptx-参考驱动页面生成调研.md）。硬纪律：
- **SVG viewBox 正方形 800×800 = well_ratio 1x1 比例**——图比例=框比例，免疫 contain/cover/fill 一切裁切与变形坑（pitfalls #19）
- 文字 ≥16px（viewBox 基准，落卡后 ≈14px）；命令/路径一律 Geist Mono；accent 单色 ≤2 处
- 绘成 .svg 后先跑 `python3 .pi/skills/xiaolvshu/scripts/audit_svg.py --svg <file.svg>` （2026-12-02 新增：出界/字号/accent-warning 计数程序化自检，读 style-profile constraints；配套自测 audit_svg_Example.py；模板 HTML 为历史结构参考其字号偏小，新绘 SVG 以 audit 通过为准）
- 产出链：chrome emulate 1200×1200 打开 HTML → 截图 → 裁出 svg 区域（body flex 居中：x=(宽-800)/2, y=(高-800)/2，尺寸 800×800）→ 存 `_cards/assets/<名称>.png` → pages.json 用 screenshot-with-caption + well_ratio 1x1 + crop manual contain
- 渲染前跑 `python3 .pi/skills/xiaolvshu/scripts/preflight_fonts.py` 预置字体内嵌缓存（首次必跑，否则字体内嵌下载超时，见 pitfalls #20）

## C. 审图

逐页用视觉工具（zai_mcp_server_analyze_image）读 `_cards/output/NN.png`，分类型核验：

- screenshot 页：文字清晰、裁切正确（无地址栏/无关区域）、关键信息完整；缩略不可辨的地图/大图，确认其定位是"概览页"（图注承载要点）才算过
- ai-image 页：构图合理、与全组风格一致、事实准确、图中无错误文字
- layout-text 页：**逐字转录大字区**，无溢出无重叠、断行符合规划、无孤字尾行、正文完整收尾

**铁律：审图 agent（或任何读图环节）报"疑似缺字/截断"必须亲自开图逐字核验后才可采信**——OCR 假阴性率极高（首发 5 判 4 误，"合集/地/惯。"全部实际完好）。核验通过即推翻该意见；真截断才改文案重渲。

判定落盘：`mark_review.py --manifest $C/cards-manifest.json --no <N> --status APPROVED --reviewer <名> --notes "<意见+核验方式>"`。notes 写清核验方式（如"zai 逐字转录核验"）。`verify_cards.py --require-approved` 是发布硬门：审核缺失/过期（产物 sha 变了）/非 APPROVED 任一即拒。

## D. 发布（两阶段授权，副作用不可自动通过）

```bash
# 1. 纯本地 prepare：verify + 资格 + 指纹（不碰微信接口）
python $SC/publish_sticker_cards.py --pages $C/pages.json --cards-dir $C \
  --account-slot 1 --title "<=20字" --content "<配文>" --prepare
# 2. 人工看过实际 PNG/标题/配文/账号槽位后，以同一指纹执行
python $SC/publish_sticker_cards.py ... --execute --approval <64位指纹>
```

- 指纹绑定 pages/manifest/图片字节/标题/配文/账号槽位，**任一变化授权作废**（重新 prepare 取新指纹）
- 兜底链：title 取 args.title > pages.json.title；content 取 args.content > pages.json.content
- 执行语义：同 hash 且已入箱 -> draft/get 核对后直接复用不重发；hash 变（改标题/配文/换图）-> **draft_update 原地更新**（media_id 不变，已真机验证）；旧草稿已删/已发表（40007）-> 自动重置状态，重跑即新建；网络不确定 -> UNKNOWN pending 保护，人工核对后 `--resolve-media-id <id>` 或 `--clear-pending` 恢复，**禁止盲目自动重试**
- 成功字面量：`[5] DRAFT OK media_id=...` + `=== ALL DONE draft_media_id=... ===`
- 发布后：到公众号后台**手动发表**（newspic 无 freepublish，通道显式拒绝自动发表）；后台若给草稿设了定时发布会被锁（errcode 53407），先取消定时才能再 update
- **发布登记（2026-11-25 新增，D 成功即登记，发表确认后补 types 亦可）**：跑 `python packages/wx-article/scripts/publish_ledger.py add --article-dir <dir> --title "<标题>" --kind sticker --types "<类型1,类型2>" --media-id <draft_media_id>`，登记进 `<vault>/60_Workspace/写作/单篇/发布索引.json`；类型标签随内容定可自创新词（现有词表见 A 节），查询用 `... list [--type <类型>]`——后续同类型发布时互相引用话题标签

## 断点续跑与救火

- workflow 卡在人工门：`pi-workflow status <runId>` 看等待的 checkpoint 内容，批准后按 B 节 resume 姿势续跑；journal 回放已完成节点（不重跑 LLM、不重复副作用）
- command 节点"无输出超时"（如 validate_pages 180s 超时）：**先手动复跑同一命令**，秒过即瞬超时，直接 resume——不要加长超时、不要重起整个 run
- 审图没全过：改 pages.json / 重渲对应页 -> normalize -> 重新 mark_review -> verify --require-approved
- 渲染环境报 RENDER_BLOCKED：`thirdparties/guizang-social-card-skill` 没 npm install 或缺 chromium（`npx playwright install`），环境就绪后 resume，已产出的 pages.json/index.html 不动
- 输出用 `--json` 时终端 GBK 代码页可能混入中文导致解析失败：先 `pi-workflow status <runId>` 确认实际状态，别只信 stdout

## 首发实战索引

mcode-stack 案例（2026-11-10，7 卡全链）：标题 32->20 返工、审图误读推翻、瞬超时 resume 续跑、draft_update 真机验证——过程与证据见 `dev-docs/progress-result/2026-11-10/2026-11-10-AP-S1-执行报告.md`；规划/渲染/发布契约的设计细节见 `dev-docs/planning/2026-11-05/2026-11-05-小绿书卡片化接入执行方案.md`。
