# 踩坑清单（gzh-article-craft）

按"发布链最先崩"排序。每条含：现象 → 根因 → 规避/修复。详细取证见关联文档。

## 1. 图片文件名含空格/括号 → 引用悬空

- 现象：`![](imgs/03-x (1).png)` 解析成路径 `imgs/03-x (1`，上传找不到文件
- 根因：全链 `IMG_REF = re.compile(r"!\[[^\]]*\]\(([^)]+)\)")`（check_state.py / content_hash.py / publish_html.py）`[^)]+` 在首个 `)` 停止；浏览器重复下载的 "(1)" 后缀文件必中
- 规避：图片文件名只用 `NN-分类-主题.ext`（中文+连字符+数字）；normalize_manual_images.py 第 0 步已加预检 [FAIL]，但下载/重命名时就该守住
- 关联：`dev-docs/experience/2026-10-27/2026-10-27-wechat-cover-235-ratio-and-filename-traps.md`

## 2. 封面非精确 2.35:1 → draft_add errcode 53401

- 现象：1922×818（比例 2.3496，与 2.35 差 0.0004）被微信拒绝"封面图片尺寸不合法"
- 根因：微信按**精确 2.35:1** 校验，"接近"不算
- 修复（已入管线，无需人工）：publish.py 上传前 `ensure_cover_235()`——比例在 ±1% 内自动缩到精确 47k×20k（典型 1880×800）并备份原图到 `_cover-original/`；明显偏离（如 16:9）只 WARN 不动图（历史 16:9 曾通过，别自动裁剪毁构图）
- 注意：非 PNG 封面（jpg/webp）自动缩放不支持，会 WARN 后原样上传，53401 时人工换图

## 3. 根目录 cover.* 优先级高于 imgs/cover-*

- 现象：换手动封面后发布仍是旧图
- 根因：`check_state.py cover_state()` 先查根 `cover.png/jpg/jpeg/webp` 再回落 imgs/cover-*；旧一轮生成的根封面会顶掉手动封面
- 规避：换封面时把根 cover.* 移走（`_prev-round-日期/`）；check_state 已加"封面优先级提示"issues 项

## 4. 关键图文字缺失复现（"老问题"）

- 现象：封面按新要求带了关键词文字，但新增正文图提示词全部无字、无 expected_text
- 根因三层：①旧 style_prefix"画面中不出现任何文字"条款惯性沿袭（visual-rules.md 实际允许"一个短词或短语"）②关键图没有"默认带关键词"的正面约定 ③expected_text 是可选字段，validate 只校验格式不提示缺失
- 规避：**每张图写 prompt 前先问"这张图的关键词是什么"**；声明了画面文字必同步 expected_text；style_prefix 用"文字只允许出现在指定标题位置"
- 关联：`dev-docs/troubleshooting/2026-10-28/2026-10-28-正文配图提示词文字缺失复现分析.md`、T0 报告（"零字约束失效"结论已作废）

## 5. image-use web 后端 E_ENV：chrome-use 驱动不了 Chrome

> 生成前预检：`python packages/wx-article/scripts/image_gen/preflight_relay.py`（[OK] 才生成，[FAIL] 按输出指引处理）；连不上/命令找不到的升级与注册路径见 dev-docs/experience/2026-10-29/2026-10-29-chrome-use-relay-not-connected-upgrade-1-5.md

- 现象：`relay not connected` + `profile 'Default' unavailable: composer never appeared`（41s 超时）
- 根因：web 后端强依赖 **Chrome 开着 + ab-connect relay 扩展在线**（接管已打开的标签页）；Chrome 被杀后 chrome-use 冷启动 profile，国内网络下拉不起 chatgpt.com（疑似未走代理/被墙）。**杀 Chrome 重试没用**
- 规避：生成前让用户正常打开 Chrome（能开 chatgpt.com 的那个），relay 随浏览器上线再跑；备选 `IMAGE_USE_BACKEND=codex`（无头，消耗 Codex 订阅额度）
- 附：chrome-use 0.39.4 落后 1.5.0 有警告（image-to-image/model-switch 可能失败），待升级
- 诊断命令：`./thirdparties/image-use/image-use --backend web --quiet "probe" -o /tmp/p.png --timeout 90`（失败信息会给出三条修复路径）

## 6. preview 模式对 failed 条目"空跑"

- 现象：manifest 里 cover=failed（E_ENV 残留）时重跑 preview，生成步骤 0 秒结束，风格确认检查点拿到空数据（"代表条目: ?"）
- 根因：executor 对 failed 状态条目默认不重试；result 无 failed_ids → workflow 照常进风格确认门
- 规避：**preview/batch 命令必带 `retry_failed: true`**

## 7. X 图床 404（原图下架）

- 现象：引用文里的截图 URL 下载 0B，`?format=jpg` 与 `.png` 均 404
- 根因：作者删推/X 下架媒体
- 规避：用同段落语义最接近的替代图并同步改配文；删掉 0B 残留文件再对账

## 8. 网络与代理

- X 图床下载走本地代理 `-x http://127.0.0.1:7897`（git 的 http.proxy 同源）
- git HTTPS 走该代理抖动（SSL_ERROR_SYSCALL）时：SSH 可用，`git fetch git@github.com:<owner>/<repo>.git <branch>` + `git merge --ff-only FETCH_HEAD` 兜底
- 下载后校验：`file -b` 类型正确且非 empty、大小 >10KB

## 9. 配图序号语义（2026-10-28 定版）

- `NN-中文标题.png` 的 NN=第 N 个 `##` 章节；封面 `cover-中文主题.png` 落根（旧约定落根，手动插图流程放 imgs/ 亦可被识别）
- check_state 序号预检：**跳号=无图章节，降为提示不阻断；越界（>章节数）=阻断**；序号重复/混入无序号 → 检查不适用（走语义，不报缺号）

## 10. 审批文档命名干扰正文定位（已修源头）

- 现象：文章目录出现 `image-prompts-review.md` 后，normalize/check_state 报"正文 md 候选不唯一或缺席"
- 根因：正文定位排除规则只认 `^(article|draft|review)` 开头和 NAME_ILLEGAL（审稿/图片引用清单/大纲/配图建议）旧名命中不了
- 修复（已入 export-review.mjs，2026-10-28）：缺省输出改名 `review-image-prompts.md`；存量老文章目录里的旧名文件手动 mv 改名即可

## 11. 封面图占首行后 digest 抓成章题

- 现象：normalize 自动补的 digest 是"一、国内市场先跑出来的 Personal Agent，出现了"这类章题，不是导语
- 根因：first_digest 取首个非空文本块；封面图在第 1 行被剥掉后首个块成了第一个 ## 标题
- 规避：normalize 后必检查 article.yaml 的 digest，不合格就手工改成一句话导语（含关键词，≤120 字）

## 12. 其他小坑

- **标题/摘要带包裹引号直接进微信草稿（2026-10-29）**：article.yaml 行式解析 `title: "xxx"` 不去引号，昨天发布后草稿标题成了 `"xxx"`。修复：publish.py 加 `_unquote`（读 yaml 与 CLI 参数统一去一层成对引号，ASCII 单双引号与中文弯引号）；传参侧仍约定裸串
- `validate-plan.mjs --article-dir` 报 EISDIR（用法不匹配）——计划校验用 workflow 的 dry-run 步骤即可，别依赖该入口
- pm2 wechat-bot 服务数据目录=仓库 `.pi-wechat/`（chat-logs/tasks.jsonl/run-attempts.jsonl 都在这）
- 任务成功率统计：`tools/wechat/task_stats.py --data-dir .pi-wechat`（tasks.jsonl 同 taskBindingId 多行末行为准；原始行数≠任务数）
- 正文 md 命名=最终标题（含空格/中文标点都行，md 文件名不受 IMG_REF 限制）；article.yaml 的 title/digest 由 normalize 自动补（title=文件名去 .md，digest=首段 120 字内句读截断）

## 13. 章题用框架序号词，GEO 不可检索(2026-11-04)

- 现象:多Agent篇章题"第一层怎么做?""第二层怎么做?""第三层怎么做?"入箱后被用户抓出——读者不会搜"第一层怎么做",这类章题 GEO 完全无匹配,被迫改题重导 layout 重发草稿
- 根因:方法论文章自造了"三层"框架,章题顺手拿框架序号词当了开头;大纲阶段就该拦,拖到了发布后
- 规矩(已入 SKILL.md A/B 两处):章题=真实用户搜索问法(疑问词开头+关键词入题);框架序号词(第一层/第二步/阶段一)禁进章题,层号/步骤号在章内正文交代;大纲确认时逐章题检查

## 14. E_CRASH 后 ChatGPT composer 残留草稿挡住全部重试（2026-11-09）

- 现象：batch 生图进程崩溃（条目 unknown/E_CRASH、无产物），此后重试全部静默失败：workflow 秒完且 [RESULT] 虚报 succeeded、executor `requests_issued=0`
- 根因：崩溃瞬间提示词已敲进 ChatGPT 输入框、未提交，草稿残留；image-use 的防误提交检查（composer 非空即拒发）挡下后续每次重试。unknown 默认禁自动重试（扣费不确定）加重了排查干扰
- 修复（实测一次过）：chrome-use 打开 chatgpt.com → eval 聚焦 `#prompt-textarea`/contenteditable → `execCommand('selectAll'+'delete')` 清草稿 → `--retry-failed` 重跑
- 规避：①重试失败先看 `[image-use] 完整 stderr 尾部`（requests_issued=0 必有静默拦截）②生成真实状态只认 image-manifest entries，workflow 汇总含 unknown 时可能虚报 ③unknown 条目重试必须显式 `retry_unknown:true` ④E_CRASH 后先清 composer 再重试，别指望开新聊天（草稿会恢复）
- 关联：`dev-docs/experience/2026-11-09/2026-11-09-image-use-ecrash-composer-leftover-blocks-retry.md`

## 15. 分批审批放大返工成本（2026-11-11；2026-11-12 两确认点制后规则已作废，风险形态演变）

- 旧规矩（已作废）：三级分批审批制+动态降级，随 2026-11-12 两确认点制（大纲确认+预览确认两门）取消
- 新风险形态：大纲确认后中途无用户门，成文方向跑偏返工面=全文；生图无签样，风格不合适要到确认点 2（预览工作台）才能发现
- 对策（已入 SKILL.md A 节）：把关前移到确认点 1——大纲每章要点写细（写什么/引用哪些事实数字/结论），确认时逐章把关；生图风格靠 space-image 九套默认+历史偏好锁定，预览不满意重生成
- 判定口径不变：方向问题=大纲级偏差（论点不成立/材料不支持/结构要调）；局部措辞问题随时聊天提非门禁修订

## 16. 分章扫描漏跨章 AI 味模式（2026-11-11，F3 两遍法配套）

- 风险：F3 改分章并行精扫后，跨章模式（§7 重复句首、§2 全文节奏、§12 AI 词频）单章内看不见，会漏检
- 规矩（已入 SKILL.md F3 节）：两遍法第一遍全文层专职跨章模式+问题索引+章节 sha，分章分支不做跨章判断；质量信号监控 humanizer 检出条目数，分章后检出量异常下降即回查
- 关联：缓存三条件（chapter_sha/rules_sha/scanner_version 全同才有效）见 SKILL.md F3 节；`failed` 不得当 `clean`

## 17. 生图风格头与 body 示意图风格冲突，ChatGPT 反问致不出图/跑偏（2026-11-12，前缀缓存审计篇首例）

- 症状：batch 中 body 图被画成封面风格的海报；单独 regenerate 时 ChatGPT 回复澄清问题不出图，325s 超时 E_TIMEOUT
- 根因：generate.mjs enrichPlan 把 style_prefix（黑铬海报）无差别拼给所有 item，与 body 扁平示意图风格段硬冲突；模型行为不确定（反问/随机站队）
- 修复（已入 generate.mjs）：非 cover 条目在两段之间自动插消歧指令"以下方风格描述为准直接出图，不要询问澄清"；fullPrompt 不参与哈希，风格审批不受影响
- 伴生教训：竖版示意图要"上下两栏、文字尽量大、禁英文代码注记行"，否则 390px 手机宽下半数标签失读
- E_TIMEOUT 处置：先开会话 URL 看 ChatGPT 是否在等澄清，再决定 recover 或改 prompt，勿盲目重试；详见 dev-docs/experience/2026-11-12/2026-11-12-imagegen-style-prefix-conflict-chatgpt-clarification.md

## 18. 确认点 2 后不读用户保存产物、另开浏览器重复导出（2026-11-24）

- 现象：用户在预览工作台改了章题、点保存、点了「导出渲染 HTML」，聊天回复确认后，agent 直接用 chrome-devtools MCP 另开 Chrome 注入 token 准备自己重新导出，被用户当场指出"为什么没按流程读取我保存的文件"
- 根因：把确认点 2 误解为"确认后由 agent 执行导出"，实际语义是"用户已在工作台完成编辑+导出，聊天确认即可发布"；没检查产物状态就动手
- 后果：跳过用户改动检查（本次用户删了章题副题，若直接 publish 会用旧认知漏掉改动）；多开一个 Chrome 实例还会加剧 chrome-use 多实例 E_ENV 问题
- 规避（脚本化，不靠 agent 自觉）：跑 `python packages/wx-article/scripts/draft_manager/post_confirm_check.py --article-dir <dir>`，按输出行动——`=== READY TO PUBLISH ===` 直接 publish；`=== NEED ACTION ===` 让用户重新导出后重跑；输出 `[WARN] 正文 CHANGED` 时发布前重跑 check_state+更新 humanizer 缓存。确需 agent 补导出时走工作台前端按钮（chrome-use eval 触发 `.gzh-toolbar button` 里含「导出」的按钮），不要另开浏览器实例
- 关联：`dev-docs/experience/2026-11-24/2026-11-24-gzh-confirm2-check-user-saved-artifacts-first.md`、SKILL.md G.5 节"收到确认后的标准动作"

## 19. 生图 E_LOGIN：Windows 下 relay 通道不可用，走 ego lite CDP（2026-12-21）

- 现象：relay 预检 `[OK]` 但 image-use 全部条目 E_LOGIN（`composer never appeared`），用户确认 chatgpt.com 已登录，反复重试无效
- 根因（三层叠加）：①image-use `_chrome_user_data_dirs()` 只有 macOS/Linux 路径，Windows 下 auto profile 检测永远空；②relay（扩展）开的标签隔离上下文拿不到用户 chatgpt.com 会话（用户手动开不跳登录、relay 开跳 auth/login，稳定复现）；③`.cmd` wrapper 转发含引号 JS 参数会被 cmd.exe `%*` 毁掉（`SyntaxError: Unexpected end of input`，被 `_wait_composer` 静默吞掉）
- 修复（已落地）：①image-use 子模块打补丁 `_ab()` 读 `IMAGE_USE_CDP` 环境变量插 `--cdp`；②ego lite 带调试端口跑（`--remote-debugging-port=9223`，强杀进程树后拉起）；③生图统一 `export IMAGE_USE_CDP=http://127.0.0.1:9223`；④open_preview.py 同款补丁读 `GZH_PREVIEW_CDP`。SKILL.md 通道优先级已同步
- 规避：E_LOGIN 三板斧定位（①curl 代理连通；②`chrome-use --cdp http://127.0.0.1:9223 open https://chatgpt.com/ + eval` 看 URL 是否跳 auth/login、composer 选择器分开测 `#prompt-textarea` 与 `form div.ProseMirror[contenteditable="true"]`（新前端只有后者）；③python 调 `_detect_logged_in_profiles()` 看是否空数组）；不要盲目重试生成
- **ego-browser nodejs API 的坑（2026-12-21 实测，0.6.5.39）**：①python subprocess 喂脚本（input= 管道 / 文件 import）均会触发 `dispatchCdpSendError`（命令被派发到已结束空间报 "task space is no longer assigned"），bash heredoc 才稳定——open_preview.py 的 nodejs 通道因此降为实验备选，生图链路不要用；②用户关闭 ego 里弹出的标签 = 空间被用户接管，后续命令硬停（finish({keep}) 的页同样如此）；③ego lite 长时间堆积 finished/user 空间后行为不稳，重启进程树可清运行时状态
- 关联：`dev-docs/experience/2026-12-21/2026-12-21-image-use-elogin-windows-cdp-egolite.md`；上游机会：给 image-use 提 PR 补 `_chrome_user_data_dirs()` Windows 路径

## 20. pi-workflow web 端口 4317 被排除区间拦截 EACCES + 裸 `&` 后台随会话死（2026-12-21）

- 现象：`pi-workflow web` 报 `listen EACCES: permission denied 127.0.0.1:4317`（之前同端口能起）；或服务起活后 bash 会话一结束就死，open_preview 接着报"web 服务不可达"
- 根因：①Windows 动态端口排除区间（Hyper-V/WSL 保留）随时变化，`netsh interface ipv4 show excludedportrange protocol=tcp` 可查，4317 可能落进 4268-4367；②裸 `&` 后台进程随 bash 会话终止被 SIGHUP 带走
- 规避：①查排除区间后换 `pi-workflow.config.json` 的 `web.port`（如 4400），`open_preview.py` 自动跟随无需改代码；②启动一律 `nohup pi-workflow web --port <port> > log 2>&1 & disown`；③起服务后必 `netstat` 验 LISTEN 再继续
