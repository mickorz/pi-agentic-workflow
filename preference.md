# preference.md — 用户偏好登记册

> 用途：用户每次做出选择或明确表达偏好时，登记到本文件（agent 主动维护，用户可随时手改）。
> 新条目追加到对应分类下，注明定案日期与出处场景。已作废的偏好不删除，标注"已作废"保留痕迹。

## 写作（公众号/gzh）

- **2026-10-29** 正文不得出现网友 @handle（含不带 @ 的英文 handle），统一改写为身份描述（"一位工程师""评论区有人"），事实与金句保留只去句柄。
- **2026-10-31** 结尾钩子：定位阶段必须询问"是否留下篇预告钩子"，第一项默认**不留**（自然收尾）；未经确认不得自行写预告段。旧偏好"结尾留下篇预告钩子"已作废。
- **2026-11-09** 段首禁用压缩倒装/名词短语开场（如"判断力高下，……测了出来""基准 CL-Bench 1.0 专测这件事"）：开头必须用完整自然的句子直接答章题或点事实，机构名/基准名等背景退到段中或段尾交代。同日补：也禁"断言句开场+立刻自我解释"的 staging 形态（如"笔记是会错的。写的时候判断错了，或者环境变了……"）——段首直接进入事实、场景或实验，原理性总结放在案例之后或直接删掉（例已在，不复述）。
- **2026-11-09** 禁巧合连接词与"预贴标签"式衔接：不用"正好考出了/恰好印证了/这就是…的最佳注脚"这类把事实与论点强行焊在一起的框架；叙述完事实后如需点题，用平实句式（"对着原始转写核笔记，是 dreaming 的第一项工作"），不预先替读者惊叹。
- **2026-11-09** 指代要明确：不用"顶层这一层""这个方案"类模糊指代升场——对象首次在章内出现时点名（如"注入层在每个新会话开局自动加载"），后文代词也尽量回指具体名词。
- **2026-11-09** 第一章要简洁、直接命中主题：人脑类比类软开场压缩或后置，第一段直入痛点与主对象。
- **2026-11-12** 标题候选任何交付形态（chat 表格、交互选项 label、缩写标签）都必须含主关键词（工具名/产品名），不为省字数截掉核心词；Minimax H3-Image 篇表格带词、选项 label 丢词被用户抓出。已同步入 gzh-article-craft SKILL.md A 阶段。
- **2026-11-19** 文章配图真实素材优先：AI 生成 body 图 ≤2 张/篇（封面豁免不计）、AI 图总占比 ≤30%（封面不计）；能真实不 AI（产品界面/公告页/事件照片/名场面截图优先采集），采集不到删图留文不用 AI 凑数；保留 AI 图单篇同款模板 ≤1 张防同质化；图内文案须与所在章标题/论点合并语义核对。依据：X @xionghuanwei《贴图和文章配图少用AI图片技术，或者不用AI图片》对照 Manus 篇 86% 现状。方案：dev-docs/design/2026-11-19-文章配图真实素材优先优化方案.md；已同步入 gzh-article-craft SKILL.md A/C/D/F 节与自检清单。

## 工具与流程

- **2026-12-21** 生图与预览工作台默认走 ego lite（ego-browser）CDP 通道：image-use 生图统一 `export IMAGE_USE_CDP=http://127.0.0.1:9223`（子模块已打补丁），gzh-preview 打开统一 `export GZH_PREVIEW_CDP=http://127.0.0.1:9223`（open_preview.py 同款补丁，chrome-use --cdp 驱动 ego lite，标签开在 ego 窗口）；前置=ego lite 带 `--remote-debugging-port=9223` 运行且 chatgpt.com 登录态在 ego 里；chrome-use relay（用户 Chrome）降级为备选（Windows 下 profile 检测失效+隔离上下文登录墙，勿反复重试）。pi-workflow web 端口可换 config `web.port`（4317 可能被排除区间拦），启动一律 nohup+disown。ego-browser nodejs API 不作 image-use/preview 首选驱动（0.6.5.39 空间管理不稳定，见 gzh pitfalls #19）。出处：心动CEO AI游戏篇 E_LOGIN 排查；已同步 gzh-article-craft SKILL.md + pitfalls #19/#20。
- **2026-11-09** 封面风格默认走 space-image 九套（按内容气质选，必走提炼五项视觉简报），账号 Business AI 3D 降为可选。

- **2026-11-03** git：完成一组修改后默认主动 commit + push，不要询问用户是否提交；提交信息 `type(scope): 中文描述`；例外=用户明确叫停或改动是用户编辑中的半成品。
- **2026-11-04** 桌面浏览器测试/复现 UI 优先用 chrome-use，不临时装 playwright-core、不让用户手动开 Web Inspector。
- **2026-11-04** G.5 排版审阅优先用 chrome-use 免粘贴打开器（open_preview.py）自动注入 token 打开页面，用户只需看；不要让用户手动复制 URL+token。
- **2026-11-12** 公众号全流程两确认点制：全流程只留两个用户确认点——确认点 1=大纲包（A 阶段，用户改大纲.md 或聊天提修改，多轮均可，确认后进入全自动段）；确认点 2=gzh-preview 预览工作台（G.5，用户预览内编辑/浏览/保存+聊天确认发布）。逐章 ok 制/三级分批审批制/封面 preview 签样/humanizer 用户审批/提示词过目等用户门全部取消，agent 自主推进+自主质检（视觉核对/对账/check_state 照旧）。代价与对策：大纲要点写细（每章列引用事实与结论）作为质量契约把关前移。已同步入 gzh-article-craft SKILL.md。
- **2026-11-12** G.5 用户聊天确认发布的同时，agent 自己起的预览 web 服务（pi-workflow web，端口 4317）就地停掉（记 PID 或查端口 kill），不留到事后收尾；用户自己常驻的服务不动。已同步入 gzh-article-craft SKILL.md G.5。
- **2026-11-12（补充）** 确认即停台同时要处理 agent 用 open_preview.py 打开的 Chrome 预览标签页（服务已死页面是死链）：当前 agent 对浏览器标签无所有权关不掉，提醒用户 Ctrl+W 手动关；待 open_preview.py 支持 --close 后改自动关。已同步入 gzh-article-craft SKILL.md G.5。
- **2026-11-12** 入箱方式唯一：layout-html——所有文章 publish 必须带 --html-file layout.html（G.5 确认后先导出 layout.html、检查比正文新且图片齐全），不再支持默认固定转换；发布前确认草稿未设定时（53407 锁定）。前缀缓存审计篇踩坑（动过主题仍走默认转换 + 53407 两连漏）后定案。已同步入 gzh-article-craft SKILL.md G.5 与自检清单。
- **2026-11-12** xiaolvshu 三确认点改两点（对齐文章线）：①规划审批门改为大纲.md 用户确认（agent 先产 _cards/大纲.md，用户修改后确认，再 skip_confirm:true 跑 workflow）；②AI 生图付费授权门取消——生图通道唯一 image-use（ChatGPT 订阅，零 API 计费），代码路径保留其他 provider 但默认不用；③发布授权两阶段指纹门不变。已同步入 xiaolvshu SKILL.md + wechat_sticker_cards.js。
- **2026-12-09** 小绿书发布完成线定案：**DRAFTED 即发布完成**——到草稿箱就算发布，无独立"后台手动发表"步骤；workflow DRAFTED 后自动跑 publish_ledger 登记（media_id+类型标签），E/F 两步合一自动化。出处：explainer-video 首篇发布后用户定案。已同步入 xiaolvshu SKILL.md 流程总览 + wechat_sticker_cards.js DRAFTED 分支。
- **2026-11-12** 浏览器通道优先级：需要浏览器采集/操作时默认 chrome-use（已登录态、零 API key），chrome-use 不可用才回落 pi-browser-use 等替代通道；不跳过 chrome-use 直接走替代。已同步入 gzh-article-craft SKILL.md（顶部通则 + C 截图下载通道）。
- **2026-11-12** 生图偏好（前缀缓存审计篇 02-七件套 定样）：技术讲解类 body 示意图优先用该张的提示词风格——纵向堆叠条块清单式构图：暖白 #F5F8FC 底、深海蓝 #142B49 文字、科技蓝 #1776E8 焦点、青绿 #16B6AF 次强调、暖橙 #FF9B35 仅一处警示；顶部大号中文标题，主体为等宽横向条块纵向排列，关键行用色底+短注记，无需英文代码注记行；用户明确表示很喜欢这种风格，后续同类配图（分层/清单/对比类）默认沿用此风格。参考 prompt 见 前缀缓存审计/image-prompts.json items[context-stack]。
- **2026-11-27** GitHub README 首屏截图优先中文变体：目标读者中文时，截图取 README 中文版（README.zh-CN.md 等），不是默认英文 README.md——从页面语言切换链接解析真实路径，走 blob 页渲染预览截图（钉元素法不变）。出处：opengame 试截用户纠偏。**同日补充（二次迭代）：无中文变体时不再截英文**——先翻译出中文版 README 再截（保 md 结构；GitHub markdown API 渲染 + blob 页 innerHTML 注入，样式 100% 原生；失败回落英文）。出处：spritecook/skills 试截用户纠偏（首页英文读者看不懂）。
- **2026-11-27（补充）** README 截图正方形出图配 well_ratio 1x1：钉元素高度=实测宽度，比例相等免疫留白/裁切（pitfalls #19 同源纪律）；弃用首版 900px 高+4x3 井组合（留白柱）。出处：opengame 试截用户发现比例与规范不一致。
- **2026-11-27（补充）** 模式 B 图形页=图片驱动信息图：Skill 能力库类项目，架构图/流程图不放纯文字方框，用项目真实产物图片作主体（能力墙瓦片/分阶段产物图），文字仅注释——用户对重制版明确认可（"效果好很多"）。已入 SKILL.md 模式 B 视觉方案与素材四级优先。
- **2026-11-27** xiaolvshu 素材策略定案：图像素材只做贴图+截图（两条真实通道）；AI 生图维持 2026-11-19 克制偏好不收紧；全组统一 3:4 1080x1440（封面定全组展示比例，组内永不混尺寸）；文字卡/清单/金句页保留（"只做贴图和截图"指图像素材来源，非页面类型）。出处：小红书配图尺寸干货文对照后用户拍板。
- **2026-12-01** 讲解图风格规范结构化：02-七件套偏好（2026-11-12 定样）升级为 `.pi/skills/xiaolvshu/assets/style-profile.json`（palette/typography/spacing/composition/constraints 五段确定性输入，含 color_use 用途与 accent≤2/warning≤1 约束）；分层/清单/对比类讲解图默认沿用，流程/架构图可按内容选模板灰系。出处：ref-to-pptx 子模块调研（style-profile 机制元素级借鉴），调研笔记 dev-docs/research/2026-12-01-ref-to-pptx-参考驱动页面生成调研.md；已同步入 xiaolvshu SKILL.md 图形页节。
- **2026-12-02** 讲解图版式原型库：`assets/diagram-templates/PROTOTYPES.md`——L 分层/P 并列/F 流程/D 全貌细节/M 映射五系列，每条带构图关系/可调变量/验收判据三段式（ref-to-pptx page-prototypes 文字库形态借鉴）；大纲标注原型编号，一页组合写清主次，不适配写 extend；验收判据作 zai 审图前的渲染自检第一道。已同步入 xiaolvshu SKILL.md 图形页节。
- **2026-12-02** 讲解图渲染前几何自检：`scripts/audit_svg.py`（出界/字号≥16/accent-warning 计数，读 style-profile constraints，stdlib 无依赖，配套 audit_svg_Example.py 自测）——SVG 绘成先过 audit 再渲染，渲染前确定性排掉几何缺陷（ref-to-pptx layout_audit 简化版：通用 lint 而非逐页契约，文本宽度为估算、复杂场景仍以 zai 审图亲核为准）。实测抓到官方模板 12-14px 历史小字，模板仅作结构参考。已同步入 xiaolvshu SKILL.md 图形页节。
- **2026-12-02** 文字版式系统（Text Layout System）：text-card 升级为 Statement（title 永远主标题，emphasis 不再劫持，新增 eyebrow/takeaway 语义字段）+ 新增 editorial-essay(解释卡)/process-card(轻流程卡)/comparison-card(对比卡) 三版式，复用 Guizang gz-compare/gz-process 组件 CSS；AI 按内容结构选版式（观点/解释/步骤/差异/并列/金句六选一）；密度纪律 >=75% 画布。竖版卡片媒介下 comparison/essay 为上下对照（Guizang 官方设计）。出处：用户 ref-to-pptx 式方案提案+gz-components 权威 markup 核实；双源已同步（components.py/validate_pages.js/wechat_sticker_cards.js/SKILL.md），自测 components_Example.py。
- **2026-11-14** 小绿书/文章线文章目录一律建在 vault `E:/Obsidian/newsky/60_Workspace/写作/单篇/<YYYYMMDD>/<主题>/`，不在 git 仓库内建 60_Workspace（仓库内目录会被仓库根 `.aws-article` 截胡 find_config_root 导致凭据找不到，且素材混入 git）。详见 dev-docs/experience/xiaolvshu-article-dir-must-be-in-vault.md。
- **2026-11-16** xiaolvshu 大纲.md 必含发布标题候选小节：>=2 个候选、每条 len() 实测 <=20 字、标出首选；确认点 1 连标题一起定，pages.json.title 与 --title 锁同一候选。已同步入 xiaolvshu SKILL.md 确认点 1 段。
- **2026-11-29** xiaolvshu GitHub 克隆不进 vault：GitHub 仓库链接输入的克隆统一落本地主目录 `~/xiaolvshu-repos/<owner>-<repo>/`（Windows：`C:\Users\<用户>\xiaolvshu-repos\`），不再 clone 进文章目录 `引用/`——vault 走坚果云同步，全量克隆含 .git 占网盘空间；克隆可复用（同 URL 直接用，要新版重 clone），vault 内只留复制进 `_cards/assets/` 的最终素材，译制 README.zh-CN.md 也落克隆目录。已同步入 xiaolvshu SKILL.md；当日 15 个存量克隆已迁出 vault（清单见 `~/xiaolvshu-repos/README.md`）。出处：sakurai-skill 篇用户反馈网盘空间占用。
- **2026-11-04** 工作台切过主题的文章必须走 layout-html 入箱（publish --html-file layout.html），不能落回默认固定转换。

## 工具与流程（xiaolvshu 续）

- **2026-12-21** 官网被墙时的采集替代通道：官网域名不可达（如 *.pages.dev 被墙，直连/代理均失败）时，若仓库内含官网静态源码（如 pages_dist/，且原生中文则更优），直接本地起 http.server 镜像采集，内容与线上一致，判定与截图纪律不变（site-probe.md 留痕不可达原因）；官方 hero/渲染图等 README 引用的仓库图片优先直接复制原图（比截 README 首屏信息量更高）。纯英文 README 且首屏图片已单独收齐时跳过 README 首屏截图（翻译+注入成本高零新增信息）。出处：live2d-forge 篇。

- **2026-12-03** 页 2 版式定案：封面后首张内容卡（页 2）一律用 **checklist 列表形式**，不用 text-card 大段陈述——开篇痛点/能力用编号列表（points+notes）更易扫读，规划时直接按 checklist 写。出处：mdldm-maitian 篇用户反馈"第二张如果是文字卡，下次都设成列表形式"。已同步入 xiaolvshu SKILL.md A 节 pages.json 硬约束段。

## 工程与架构

- **2026-12-08** workflow 引擎拆包 v2 定案（用户评审后修正）：① core 只含编排语义与契约，业务能力（Obsidian/gzh）与实现（JSONL 存储、spawn 命令）一律出 core——"有无第三方依赖"不是 Core 归属判据；② 新增 CommandExecutor + WorkflowPersistence 两个注入抽象，与 AgentSessionRunner 并列为宿主适配缝；③ 发布策略先只发 core 包，不为拆包而拆包；④ 执行顺序 Batch 0-4：先冻结边界不搬代码，pi-code-mode 作为第二宿主验证先于 npm 发布；⑤ 本轮只更新调研文档，暂缓大规模代码迁移。文档 dev-docs/research/2026-12-08-工作流执行架构与移植性评估.md（第八至十二章）。
- **2026-12-11** Durable 能力方向定案（POC 前的方向选择）：不自己造 Durable Scheduler，也不整体替换 Workflow Engine，采用 Pi Durable（@earendil-works/pi-durable）+ Workflow Core 混合架构——durable task 管任务生命周期（sleepUntil/signals/task graph），Workflow Core 管 DSL 编排与节点级 Journal 恢复，经独立包 packages/durable-bridge 衔接（唯一 pi-durable 接触面，锁版本）；包装策略 S1=run 级 phase + runId 幂等重入（claimRun ownerInstanceId 用 durable taskId），否决节点级 task 化与纯自研。**同日晚 POC 订正**：Bridge 层禁止自己 claimRun（与 engine.resume 内部认领互斥故障），ownerInstanceId 保持一次执行实例语义（engine-<pid>），durableTaskId 只作 runId 派生源；B/D 四场景 29 断言全 PASS（双层恢复不打架核心判据过，24h 租约假锁 bug 复现+bridge 补偿修复），毕业前补 A/C/E 场景。评估：dev-docs/research/2026-12-11/2026-12-11-pi-durable集成可行性评估.md；报告：dev-docs/progress-result/2026-12-11/2026-12-11-durable-bridge-POC-执行报告.md。
- **2026-12-08（v3 接口细化，Batch 0 前定案）**：① **core 不提供 CommandExecutor 默认实现**（推翻 v2 的 defaultCommandExecutor 进 core；根层注入 NodeSpawnCommandExecutor，杜绝忘注入静默退回 spawn 绕过沙盒的路径）；② WorkflowPersistence 契约含 transitionRun CAS / claimRun 租约 / appendEvents 前置序列，**异步化必须 await 落盘再继续**（回调 void→Promise，不能只改 import）；③ checkpoint 决策纳入事务边界（JSONL 维持事件流驱动，SQLite 同事务）；④ RunManifest 拆 WorkflowRunRecord + HostExecutionMetadata（Batch 1 完成，接口期禁止新增宿主耦合字段）；⑤ 副作用验收分两阶段：第一阶段=风险告知非阻止重放，effect+idempotencyKey 原语不进 Batch 0；⑥ Batch 0 细分 0-A/0-B/0-C（含契约测试）。文档同上（9.1-9.3 / 12.1）。

## 工具与流程（发表时间戳）

- **2026-12-04** 「发表」时间戳规则：publish 入箱成功即自动记 `--stage 发表`（发表时间按草稿箱时间计，即 publish 时刻），不等后台手动发表确认、不事后补记；后台手动发表与入箱的间隔不计入耗时分析。已同步入 gzh-article-craft 与 xiaolvshu 两条 SKILL.md 耗时记录段。
