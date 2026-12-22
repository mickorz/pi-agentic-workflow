# xiaolvshu 踩坑清单（pitfalls）

规划/制作/审图/发布各阶段的"必须避免"。每条：现象 -> 一句话解法（-> 全文）。新坑按编号追加，首发实战（mcode-stack 2026-11-10）提纯为主。

## 规划阶段

1. **标题超 20 字**：微信小绿书后台标题上限 20 字，draft/add 接口不拦（32 字曾入箱成功）、后台编辑/发表才拦——接口不报错不等于规则不存在。-> 三处护栏已就位（publish.py STICKER_TITLE_MAX / validate_pages.py TITLE_MAX / 规划提示词），规划时直接按 <=20 字写，定稿前 `len()` 一下。（dev-docs/experience/2026-11-10/2026-11-10-xiaolvshu-title-limit-20.md）

2. **大字行孤字尾行**：h-display 固定 124px 约 7 汉字/行、quote 64px 约 13 字/行，超容量的行自动折行，常出"末行只有 1~2 字"的硬伤（首发"合集/地/惯。"三条）。-> 规划阶段按容量手工断行（字段里写 \n），断在语义边界，品牌名不拆行，末行 >=4 字。（dev-docs/experience/2026-11-10/2026-11-10-sticker-cover-title-newline-collapsed.md）

3. **以为注入器会自动缩字号**：封面靠 --chars 自适应，其余 display 字段固定 124px 不缩——"每张卡自行 inline 调字号"是模板设计约定，注入器不会替你缩。-> 文案长度在规划阶段管住，别指望渲染端兜底。（同上）

4. **pages.json.title 与 --title 不一致**：两者都进发布 hash，不一致会让下次不带 --title 的重跑 hash 漂移，触发一次毫无内容的 draft_update（重传全部素材）。-> 改标题时两处一起改；发布后核一眼 publish-state.json 的 hash 来源。（dev-docs/experience/2026-11-10/2026-11-10-xiaolvshu-title-limit-20.md）

## 制作阶段

5. **截图页用过扁横幅**：宽高比 >2:1 的 banner（如仓库 hero 图）contain 进 3:4 卡片只剩一条细带，等于没放。-> 过扁图直接不用；大地图类素材定位成"概览页"（列标题可读、图注承载要点）并在规划时想清楚。（首发实战，AP-S1-执行报告）

6. **render.mjs 多次 --only 只有最后一个生效**：`--only xhs-01 --only xhs-02` 只渲 xhs-02。-> 多页重渲逐条跑（每页一条命令）。（首发实战）

7. **normalize_cards 的 --cards-dir 传错层级**：传成文章目录会把 render 产物路径找成 `<文章目录>/render/`，全页报"渲染产物缺失"，且旧 manifest 已被挪走。-> 该参数传 `<文章目录>/_cards`；失败后重跑 normalize 即恢复。（首发实战）

8. **pages.json 改了但没重 normalize**：manifest 与 pages sha 绑定，不重绑则 verify/发布门直接拒。-> pages.json 任何变更后按序：build_html -> render（变更页）-> normalize -> 受影响页 mark_review -> verify。（首发实战；normalize 对未变页幂等继承审核）

9. **弱网下字体内嵌渲染超时**：render.mjs 默认内嵌 Noto Serif SC，下载可超 5 分钟。-> 直接 `--no-embed`（浏览器在线字体渲染），产出合规；离线确定性链路（mock/冒烟）一律 --no-embed。（首发实战）

## 审图阶段

10. **审图 agent 误读"缺字/截断"**：读图 OCR 假阴性率高（首发 5 判 4 误："合集/地/惯。"全部实际完好），直接采信会白白重渲甚至改错文案。-> 凡"疑似缺字/截断"，亲自开图逐字转录核验后才可采信；核验通过即推翻，notes 写明核验方式。（dev-docs/experience/2026-11-10/2026-11-10-sticker-review-agent-misread-truncation.md）2026-11-16 LoopForge 篇补充：workflow 审图 agent 本环境无读图工具时会自调外部视觉 API（DashScope qwen-vl）兜底，其风格性意见（"卖点横排不可辨""金句偏上留白大"）也可能把组件设计当缺陷——同样亲核后推翻，组件契约与容量纪律表是推翻依据。2026-11-29 sakurai-skill 篇补充：主模型无视觉时用嵌套 headless pi + 视觉模型 @file 传图可替代外部 API（本例 glm-5.3-flash），但小字号误读依旧：攒气→携气、srv1→srtv1（srv1 是 YouTube 字幕格式术语、本字正确）、CSS text-transform 大写被当文案改写——三处均靠**源文件（diagrams/*.html 与 index.html 变量）grep 核实推翻**；风格性意见（quote 下部 68% 留白失衡）再次被 LoopForge 先例推翻。判定纪律不变：视觉意见只当线索，源文件+组件契约+像素分析（零依赖 PNG 逐行墨迹扫描）才是判据。**2026-12-22 online-squishy-model 篇补充：审图把"封面 caption 缺 Fig.1 标号、图序断头"报为 REVISION_REQUIRED——亲核为组件既定契约（components.py _render_screenshot 注释：role=cover 封面不渲染 Fig 序号，2026-11-27 定案），Fig 编号从内容页起编是设计语义非模板遗漏，REVISION 推翻直接 mark_review APPROVED。判据新增一类：组件代码内注释/定案日期注释可直接作推翻依据。**

## 发布阶段

11. **跳过 prepare 直接 execute**：execute 必须带 `--approval <指纹>`，指纹来自 prepare 且绑定 pages/manifest/图片/标题/配文/账号——内容任一变化旧指纹作废。-> 流程固定为 prepare -> 人工批准 -> 同参数 execute；改了任何内容就重新 prepare。（T5 设计，P0-1）

12. **盲目重试 UNKNOWN**：发布网络不确定时 publish.py 进 pending 保护，自动重试可能重复入箱。-> 按 [HOLD]/pending 提示人工核对草稿箱，`--resolve-media-id <id>`（已产生草稿）或 `--clear-pending`（未产生）恢复后再重跑。（AP-S0/AP-S1 设计）

13. **后台定时发布锁草稿**：草稿在后台被设了定时发布后被微信锁定，draft_update 报 errcode 53407。-> 先在后台取消定时再更新。（gzh-article-craft G.5 同款坑，newspic 同理）

## workflow / CLI 层

14. **resume 时多个 readline 抢输入**：管道喂多个 y 时第二个 readline 面对已 EOF 的 stdin，进程退出停回等待态。-> `printf 'y\n' | pi-workflow resume <runId> --yes`：--yes 跳过副作用窗口确认，全流程只剩 checkpoint 一个 readline。（dev-docs/experience/2026-10-26/2026-10-26-pi-workflow-non-tty-checkpoint-pipe.md）

15. **command 节点无输出超时就加超时/重起**：往往是瞬超时（首发 validate_pages 180s 超时，同命令手动秒过）。-> 先手动复跑同一命令，秒过即直接 `pi-workflow resume <runId> --non-interactive`（journal 回放已完成节点，不重跑 LLM 不重复副作用）；复现才查环境。（dev-docs/experience/2026-11-10/2026-11-10-sticker-runner-probe-transient-timeout.md）

16. **--json 输出中文解析失败**：GBK 代码页终端下 --json 的中文可能混入导致 json.loads 失败。-> 先 `pi-workflow status <runId>` 确认实际状态，别只信 stdout。（dev-docs/experience/2026-10-26/2026-10-26-pi-workflow-non-tty-checkpoint-pipe.md）

17. **display 标题字段换行被吞**：注入器 display 级字段必须走 esc_multiline（\n -> <br>），esc() 会把 \n 折叠成空格，封面"三行设计"变自然折行、品牌名被拆（已修复：components.py 三处）。-> 新增组件片段时 display 字段一律 esc_multiline，esc 只给单行小字。（dev-docs/experience/2026-11-10/2026-11-10-sticker-cover-title-newline-collapsed.md）

18. **双源漂移**：页面规划规范同时活在 skill（规范源）与 workflow 规划 agent 提示词（执行快照）里。-> 改规划规范先改本 skill，再对照同步 wechat_sticker_cards.js 提示词并重过 Gate B；发现两边不一致以 skill 为准并登记修正。
19. **图形页图比例 ≠ 图框比例**：screenshot 组件嵌竖版/异比例图会三连坑——gz CSS 默认 object-fit:cover 裁切、well 3x4（1205px）加上标题区超出 1440 画板底部被裁、fit 缩放后图内小字不可读。-> 图形页资产先定 well 比例再按同比例画图；**well_ratio=1x1 + 正方形图（800x800 viewBox / 1600x1600 PNG @2x）是竖版图形页最稳组合**（比例相同 = contain/cover/fill 等价，免疫一切 fit 坑）。
  **竖版手机截图同解（2026-11-17 PanWatch 篇实证）**：勿整图 contain 进 3x4——well 3x4（1205px）+ 标题区必超 1440 画板，figcaption 被推出画板外（图注缺失）且墨迹触底 y=1439；正确姿势 = 1x1 well + crop manual 取原图正方形窗口（fit cover，如 y 偏移后 1290x1290），满铺无留白无变形，well 904px 高安全。（dev-docs/experience/2026-11-11/2026-11-11-sticker-graphic-page-ratio-font-cache.md）。现成正方形模板：assets/diagram-templates/（架构图/流程图各一）；字体预置脚本：scripts/preflight_fonts.py
20. **render.mjs 字体内嵌下载超时**：字体内嵌要从 raw.githubusercontent.com 拉 Noto Serif/Sans SC，国内直连超时，workflow 里 300s 强杀直接 fail。-> 走代理预下载 9 个 TTF 到 `~/.cache/guizang-design/fonts/<pin 前12>/ofl/...`（文件名把 `[` `]` 换 `_`），并 mkdir `<skill>/fonts/`（fetchFont 首次要写 lock.json）；预置后 embed 全程离线。或临时 `--no-embed` 降级。（dev-docs/experience/2026-11-11/2026-11-11-sticker-graphic-page-ratio-font-cache.md）
21. **像素取证不要手写 PNG 解码器**：手写 zlib unfilter + 裁剪重编码链路产出损坏文件（zai 看到尺寸错乱+纯黑），此前"琥珀 0 像素"结论亦不可信。-> 卡片像素统计用 chrome canvas getImageData（页面 evaluate 内解码，100% 可靠）；zai 对变形拉伸图的"重复实例/截断"判定需封闭式三问 + 结构性修复（比例匹配）兜底，不依赖单次视觉判断。（同上）

## 22. checklist 页 6 行容量超载触底（2026-11-13，boss-agent-cli 篇）

- 症状：checklist 6 points + notes 渲染后文字直达画布底 y=1439（规范底部留白 >=231px），verify --require-approved 拒发
- 根因：6 行清单每行 = 标题行+note 行，叠加双行 h-display 大标题后纵向超高；notes 长度精简不解决行数问题
- 规矩：checklist 页规划时按 **5 行**预算（6 是 schema 上限不是推荐值）；双行大标题页更紧，notes 每条 <=10 字；pages.json 改后必须 build_html -> render -> normalize 全链重跑（只重渲不重建 index.html 是无效返工，本次连踩两次）
- 视觉工具不可用时的核验口径：PIL 像素扫描（ink<200 最后一行 y、底部 300px 墨迹行数），全组对比底部留白；触底即真缺陷
- **1x1 井 904px 预算按单行标题计（2026-11-27 opengame 篇实测）**：两行 h-display 标题（+130px）会把 figcaption 整个推出画板、图框触底裁字（同上述超画板机制）——截图页标题放不下就改单行短语，细节挪进图注；改 pages.json 后必须 build_html 重建 index.html 再重渲（只重渲是无效返工，本篇又踩一次）

## 24. crop.manual 参数语义与源图修整（2026-11-27，spritecook-skills 篇实测）

- **crop manual 的可视窗口永远延伸到源图底部**：width 驱动缩放时渲染盒=100%x100%，窗口=[y*100, 100]%——调小 height 只会改变缩放，**裁不掉底部残行**（连续三轮复审同报“同一行半截”即此因，不是渲染问题）。**裁底部 X% 的正确姿势**：width=切口行号比例、height=1、x=0、y=0、fit=cover → 盒高=100/r%，底部 (1-r) 落出井外、列满宽不切行尾（切口选行间空白带，Range.getClientRects 实测行坐标）
- **源图本身有残行/瑕疵时先修图再渲染**：chrome 打开 file:// 源图 → canvas drawImage + fillRect 涂白 → 替换 body 按 1:1 CSS px 展示 → emulate 同尺寸 @dpr1 视口截图，得像素 1:1 新 PNG（不写 PNG 解码器，#21 同源；file:// 页 canvas 无跨域污染）
- **疑似“切边”必须实测**：Range.getClientRects() 量行右缘 vs 文章盒右缘——本次 zai 两次报“疑似轻微切到”，实测余量 168px，纯误报（C 节铁律实证）
- **复杂 UI 横图取方窗切字：零依赖像素扫描定空白带（2026-12-03 screenbench 篇）**：manual crop 窗口边缘切中文字笔画（审图报“全部 44”剩“部 44”），按坐标猜窗口不可靠。修法：对源图跑零依赖 PNG 逐行墨迹扫描（zlib+unfilter 只读不重编码，#21 同源纪律），量出竖向空白列段，让窗口左右双边各落进一段空白带（如 studio 画廊图窗口 [449,2249] 双边分别落 (377,520)/(2143,2276) 白带）——几何上保证不切字，重渲一轮过审

## 26. SVG `<image>` 加载检查 naturalWidth 假阴性（2026-11-29，sakurai-skill 篇）

- 症状：图形页（diagram 嵌真实产物小图）渲染前检查 `image.naturalWidth === 0` 计数=0，实际图片文件名写错（hajiki-icon.png 不存在）却检查通过，截图出来是破图占位符
- 根因：SVG `<image>` 元素无 `naturalWidth` 属性（undefined），把 undefined 当 1 放行 = 假阴性；skill 原文的 naturalWidth 检查口径只适用于 HTML `<img>`
- 解法：对 SVG `<image>` 用 `new Image(); im.src = new URL(href, location.href); await im.decode(); im.naturalWidth === 0 则真失败`（fetch+Image 双重探测）；截图前目检一张即可兜底
- 规矩：图形页嵌图后先目检再进后续阶段；检查口径按元素类型分流（HTML img 用 naturalWidth，SVG image 用 Image 代理探测）

## 23. GitHub README 首屏截图三坑（2026-11-27，markitdown 实测）

- **选择器漂移**：`#readme` 与 `[data-testid="readme"]` 在 2026-11 的 GitHub react 版仓库页已不存在，命中的是 `article.markdown-body`。-> 选择器按优先级逐级回落，命中后用 innerText 长度（>=500 字符量级）+ 可见性确认是 README 正文，不假设 DOM 恒定
- **视口直截混入侧栏**：宽视口（>=1012px）下 README 与 Contributors/Languages 侧栏并排，视口截图右侧混入非 README 内容；缩窄视口又触发 reflow，README 列宽塔到 423px（@800px 视口），低于 720px 可读线。-> **钉元素截图法**（SKILL.md A 节）：article fixed(0,0) + 实测宽 x 900px + overflow hidden + 白底，视口 emulate 同尺寸 @dpr2，PNG 即纯 README 且实际宽 x2 满足 >=720px
- **遮罩方案必失败**：body 级白遮罩 z-index 再高也会被 GitHub 页面的 `isolation:isolate` 包裹层（div.logged-out.env-production）整体压住——隔离上下文内部 z-index 再大对外也只是 auto，表现为整屏白图。-> 不用遮罩；article 自身白底 + 满视口覆盖即可，html/body overflow:hidden 关滚动条残影
- **空白图自检**：截图后必须用 zai 读图确认顶部是 README 标题而非空白/侧栏；全白 = 钉元素被遮罩盖住（上一条），删除遮罩重截即可
- **章节偏移截图两坑（2026-11-27 opengame 案例章节实测）**：①负 top 偏移（top:-offset）会把整个钉住盒子移出视口，拍到的是背景页（文件头/面包屑）而非章节——正确做法是盒子钉 top:0 盖满视口 + el.scrollTop=章节偏移（overflow:hidden 盒子可编程滚动）；②操作后立即截图偶发 Page.captureScreenshot 超时（滚动/图片加载后渲染器忙），等 3~5s 重试即过，不要调 protocolTimeout 或重启浏览器

## 25. text-card 正文自然折行产生行尾歧义词（2026-11-28，wechat-minigame-publisher-skill 篇）

- 症状：正文 lead 是自然流排，折行点渲染器决定——"出名称头像简介"行尾断出"出名"、"备发布资料"行尾断出"备发"，快速扫读歧义（审图 zai 逐行转录暴露）
- 解法：text-card body 走 esc_multiline，**支持 \n 手工断行**——发现歧义直接在 pages.json body 里写 \n 按语义断行（断行行宽须 ≤ 自然行宽，否则混入自动折行前功尽弃），build -> render --only 该页 -> normalize -> 重审
- 规矩：规划阶段对 8 项并列长句预判折行点；改断行一次到位（本篇两轮才定稿，第一轮只换词没控断行点，白重渲一次）

## 26. 图形页出图后 chrome 页面不关（2026-12-03，用户反馈；2026-12-09 引擎迁移更新）

- 症状：制作开篇用 chrome_devtools 打开 `_cards/diagrams/*.html`（或 README blob 页）出图，出完图页面经常留在浏览器里不关，多篇累积后一堆死标签页
- 解法：出图流程加收尾动作——素材落 `_cards/assets/` 并经 zai 核验后，**立即关掉本篇打开的所有页面**（graph HTML、blob 页、临时预览页）；browser 重启/reconnect 后 page id 会变，关之前先 `list_pages` 再按 id 关
- **2026-12-09 ego lite 迁移后**：采集引擎改 ego-browser，收尾动作改为脚本末尾 **`page.close()`**（ego-browser skill 原生纪律：Agent 创建的页用完必关，SKILL.md「官网发现与适合性采集」节已把"分析完关闭标签页"写为硬性要求——适合/不适合/失败三种结局都要关）；官方案例/README 截图同理，每步采集结束即关
- 规矩：一篇一清，出图收尾和 track_time 记录一样是阶段完成的固定动作；发现遗留时逐个关闭，不批量杀浏览器进程

## 27. 标题超 20 字：需显式 override，后台仍可能拦（2026-12-08 登记，game-anything / langbot 两例）

- 背景：微信后台标题上限 20 字（#1），但用户有时明确要求更长的钩子标题（game-anything 29 字、langbot 28 字，均实测入箱成功）
- 解法：两处护栏已支持环境变量放开，**默认仍是 20，不设变量时行为不变**：
  ```bash
  export STICKER_TITLE_MAX_OVERRIDE=40   # validate_pages.py / build_html.py / publish.py 都读
  ```
  三处必须同时带（build_html 内部也调校验，只给 validate 或只给 publish 会中途 FAIL）
- **风险与处置**：draft/add 接口不拦（能入箱），但**后台编辑/发表时才拦**。被拦时就地在后台改短标题即可——图片和配文都已入箱，不需要重传图，也不用重跑 publish
- 纪律：用 override 前必须向用户说清"超限 N 字 + 后台可能拦"，拿到明确同意再用；规划时也把主关键词保留的合规备选写进大纲标题候选，万一后台拦可直接切换

## 28. 官网 canvas demo 未加载就截图（2026-12-10，lobehub-live2d-studio 篇）

- 症状：页 1 封面截到空画布——工作台 UI 面板齐全但中部无角色，审图 agent 判 REVISION_REQUIRED（封面承诺"会动的立绘"与图不符）
- 根因：官网 canvas 内嵌 demo 默认不加载（需勾选「示例角色」或等待）；**canvas 内容不进 a11y 快照**——snapshot 能看到 canvas 节点和面板文字，但画布里有没有角色完全不可见，"适合性判定"与"内容已渲染"是两回事
- 解法：截图前对画布区做亮像素占比验证（截图后零依赖 PNG 扫描，或 evaluate 临时 2d canvas drawImage 中转读像素——webgl canvas 无 preserveDrawingBuffer 时 toDataURL 会黑）；角色在场应有显著非背景亮像素，空画布趋近 0
- 附带坑：站点主题存 localStorage，裸 text 点击可能顺手切主题（dark 变 light 全白图）——重截前 localStorage.clear() + Emulation.setEmulatedMedia 强制目标主题
- 规矩：canvas 类 demo 站（游戏/3D/动画）采集一律"亮像素验证→截图"，不认快照判定；审图抓出空画布属正常质量网，重截重渲走手动路径（render --only → normalize → mark_review → verify）

## 29. crop.manual 参数是 0~1 小数不是百分比；横贯文字条的图裁不净（2026-12-15，nb3-pixel-character-craft 篇）

- **crop.manual 的 x/y/width/height 语义**：全部是 **0~1 小数**（比例），写成百分比（如 13.11）会被 validate_pages 拒（「必须在 0~1」「区域越界」）。-> 写 crop 前先看 schema 校验，别凭直觉传百分数。
- **横贯式展示图无法 x 裁切**：设计过的 showcase 图常带三条全宽文字带（顶部标题条/中部说明条/底部横幅，实测 cyberpunk story 图三条分别横贯 y=0-140/340-420/640-680）——任何 x 窗口都会在窗口边缘切某条文字。-> 选素材时先判断：全宽文字条 ≥2 条的横图放弃裁切方案，直接换别的素材（同仓库通常有替代 showcase）。
- **墨迹扫描对浅色内容失效**：米色底+白色人偶（浅色内容）在「列均值高于阈值=空白带」判定里会被当成空白——按扫描结果选的裁剪窗口照样切人偶。-> 扫描后必须目检候选窗口（裁出来给 zai 看边界），浅色图不认单次扫描结论。
- **本轮实战顺序**：cyberpunk story 图四轮窗口（0.4783/0.0132+0.6184/[47,724]/[47,751]×y 裁切）全部撞文字 → 换 xianxia NPC 图一轮过审；对比卡 takeaway 字段 comparison-card 模板不渲染（规划了没产物）——规划前查 components.py 渲染函数支持的字段。

## 30. 截图页两行大标题/contain 无 crop → caption 出画（2026-12-21，live2d-forge 篇）

- 症状：screenshot-with-caption 页（1x1 井）审图报 figcaption 渲染缺失，墨迹分带扫描证实图井墨迹直达 y≈1407+、无独立文字带——井+caption 被推出 1440 画板
- 根因：**两行 h-display 标题（+~140px）+ 904px 井 + caption 三者超画板**（#22 机制在截图页同样成立）；自动折行与手工 \n 断行都改变不了行数，\n 只防孤字不省高度
- 解法：截图页标题一律单行短句（≤6~7 汉字宽），语义进 caption；规划阶段按"单行标题+井+两行 caption"算预算
- 附：zai 读卡会把 SVG 图内文字当卡片文案转录（图注位置转出 SVG 收束句）——caption 识别锚点是 **FIG 前缀小字**，配合墨迹分带扫描（井带止于 ~1302 + 文字带 1319 起即健康）双确认；详见 dev-docs/experience/2026-12-21/2026-12-21-xiaolvshu-screenshot-page-caption-out-of-canvas.md

## 31. 横版游戏截图裁窗只看主体不看 HUD（2026-12-21，hd2d-world-builder 篇）

- 症状：横版截图（游戏/软件 UI）方形裁窗连续两轮被审图抓"半截文字"——第一轮右下操作提示框被切右半，第二轮躲开右下又切掉左上 HUD 徽章（"双桥雪镇"只剩"C 白模试玩"）
- 根因：给 zai 的定窗提问只问"画面主体区间"，没问 UI——横版截图四角几乎总有小字 UI，方形窗必牺牲两角，半截文字框在成品卡上就是硬伤
- 解法：定窗提问模板补一条——"同时给出四角所有 UI 元素（HUD/徽章/提示框/水印）的精确像素边界"；窗口取"避开全部 UI 矩形（留 ≥30px）∩ 最大化主体"的交集；雪景/浅色图 HUD 别用亮度扫描（#29 浅色失效同源），用局部裁图 2x 放大让 zai 报坐标
- 附：process-card steps 上限 5 条，标题数字与条目数一致（"流水线六步"配 5 条被抓）；详见 dev-docs/experience/2026-12-21/2026-12-21-xiaolvshu-game-screenshot-hud-crop-trap.md
