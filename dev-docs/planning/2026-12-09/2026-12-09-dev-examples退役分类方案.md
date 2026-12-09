# dev-examples 整体退役：全目录分类与去向方案（2026-12-09）

> 目标：**移除 `dev-examples/` 顶层目录**。本文是全量分类（每个子目录逐项：性质 → 去向 → 引用 → 风险），定案后按批次执行。
> 背景：wx-article 已毕业（WXP P0-P3），`packages/` + 来源映射机制就绪；本方案是沙盒体系的整体收口。

## 〇、总原则

1. **毕业路径**（CLAUDE.md 约定）：验证通过 → 合入正式代码 → 必要时 docs 落地 → **删除沙盒目录**——多数历史实验已走完前两步，本方案补最后一步；
2. **活资产先搬后删**：被 src/skills/CLAUDE.md 生产引用的先归位，引用同步改，最后才删目录；
3. **历史报告不改**：dev-docs 里的旧路径引用一律保留（当时事实）。

## 一、分类总表（26 项 → 六类去向）

### A 类：生产领域包（毕业 → `packages/`）

| 目录 | 跟踪文件 | 性质 | 去向 | 关键引用（须同步改） |
|---|---|---|---|---|
| `videodigest/` | 24 | 生产工作流（videodigest-extract enabled）+ 编译型 adapter | `packages/videodigest` | 已出独立分类盘点（`dev-docs/planning/2026-12-09/2026-12-09-videodigest包化分类盘点.md`，4 项待定） |
| `content-intelligence/collectors/` | 4 | **活生产采集器**（mp/dy/xhs/collect_common，chrome-use 驱动） | `packages/content-intelligence` | `mp-article-collect` / `xhs-article-collect` skills 的 SKILL.md + `scripts/*.py`（py 侧硬编码 `repo_root / "dev-examples" / "content-intelligence" / "collectors"` 解析） |

### B 类：活工具（归位 → `packages/` 或 `tools/`）

| 目录/文件 | 跟踪 | 性质 | 去向 | 引用 |
|---|---|---|---|---|
| `gzh-preview/` | 14（+自有 node_modules） | 排版预览工具链（自有 playwright-core 依赖；open_preview.py 是**生产入口**） | `packages/gzh-preview` | `gzh-article-craft` SKILL.md（open_preview.py 预览指令）+ `src/server/gzh-routes.ts`（配套路由）；run_p0_suite/check_* 是包内验收套件随包走 |
| `wechat-stats/task_stats.py` | 2 | 微信任务统计运维工具（活的） | `tools/wechat/` | `gzh-article-craft` pitfalls.md |
| `wechat-service/`（setup-autostart / setup-logrotate / verify-p0a） | 7 | PM2 装机/自启/logrotate 运维工具（活的） | `tools/wechat/`；`ecosystem.config.cjs` 为历史手写版（已被自动生成的 `.pi-wechat/ecosystem.config.cjs` 取代）→ **删** | dev-docs 指南（历史为主） |
| `wx-m0/standalone-adapter.ts` | — | 微信登录二维码 SOP 工具（启动失败提示引用） | `tools/wechat/` | `src/cli/commands/wechat.ts:281` 错误提示文案 |

### C 类：验收工具（晋升 → 顶层 `manual-test/`）

| 内容 | 跟踪 | 性质 | 去向 | 引用 |
|---|---|---|---|---|
| `manual-test/wechat-mock/`（引擎+13 场景+fixtures） | 50 | **Gate B 验收门**（CLAUDE.md 微信工作流验收纪律的载体） | 顶层 `manual-test/wechat-mock/` | CLAUDE.md 5 处（去 `dev-examples/` 前缀即可）；engine.py 内部路径相对自身不受影响 |
| `manual-test/run-{resume,stop-signal,prompt-pipeline}-suite.py` + `wechat-mock-driver.py` | 4 | 时序类程序化手动套件 | 顶层 `manual-test/` | CLAUDE.md 2 处 |
| `manual-test/01-09 demo js` | 12 | 早期 DSL 演示（冒烟/并行/嵌套等） | **待定**：留 manual-test（v1-v2 手测指南引用）或删（指南同步改） | dev-docs/guides/2026-10-19 v1-v2-manual-test.md（活指南） |
| `am-p0/kill-window-suite.py + crash-window.ts` | 2 | AM-P0 kill-9 崩溃窗口套件 | 顶层 `manual-test/` | dev-docs 历史为主 |

### D 类：历史实验（**删除**——毕业路径终点）

| 目录 | 跟踪 | 判断依据 |
|---|---|---|
| `image-gen-p0/` | 9 | 批量生图 P0 双轨验证沙盒——image_gen 已毕业进 `packages/wx-article/scripts/image_gen`，沙盒使命完成 |
| `wx-p1/`（translate/deploy-service/github-review demo + eval 报告 + registry.json） | 9 | 早期路由验证（RP 线已归档）；demo workflow 待退役（见 D 类机制改动） |
| `wx-p2/`（long-demo/approval-demo/b-seq/batch-decide 等） | 7 | 同上，WX-P2 时期实验 |
| `am-p0/registry.json + write-demo.js` | 2 | sandbox 源 registry——**随源退役删除**（见 §二机制改动）；write-demo 为 demo |
| `am-p0-sandbox/probe-session.mts` | 1 | 一次性探测 |
| `wx-m0/bifrost-*.ts + login-flow.ts` | 3 | M0 期适配器实验（standalone-adapter 除外，B 类） |
| `v2-web/` | 14 | V2-P2 Web 工作台时期验证套件（阶段完结、报告已归档） |
| `router-eval/`（evaluate.ts + reports/） | 14 | RP-P0~P3 路由评测（基线结论已进 progress-result；reports 原始数据可归档 dev-docs 后删） |
| `xiaolvshu-image-review/` + `xiaolvshu-review-vision/` | 3 | 小绿书审图探针旧版（xiaolvshu skill 无引用；未跟踪的 `xiaolvshu-vision-review/` 是用户进行中的继任 WIP）→ 删旧，等新 WIP 定型后归位 |
| `dev-examples/README.md` | 1 | 沙盒声明，随目录消亡 |

### E 类：用户未跟踪产物（用户自理，建议直接删）

`goal-live-test/`（42 磁盘）、`dsh-ee-shots/`（23）、`github-readme-shot/`（26）、`home-repo-sticker/`（2）、`zenstory-shots/`（6）、`xiaolvshu-review/`（1）、`_asset_bot.png`、`_asset_top.png`——一次性截图/评审产物；`xiaolvshu-vision-review/`（14 磁盘）为**用户进行中 WIP**，由用户定型后决定归位（不在本方案批内）。

### F 类：机制与配置改动（删目录的配套代码面）

| 项 | 改动 |
|---|---|
| **sandbox 源退役** | demo 三条（translate/long-demo/write-demo）删除 + videodigest 毕业后 `am-p0/registry.json` 删除 → `DEFAULT_WORKFLOW_SOURCES` 收敛为 `wx-article + videodigest` 两源；`wechat.ts` legacy 兜底默认值、`wechat-service.ts` 指纹行、`workflow-sources.test.ts`、`obsidian-workflows.test.ts`（sandbox 断言）同步 |
| `wechat.ts:116` 缺省 registry 兜底 | sandbox 源退役后，`explicitRegistry ?? am-p0` 的兜底指向不存在的文件 → 改为仅 multiSource 报错路径（提示语更新） |
| `route.ts` / `wechat.ts` 注释示例 | 指向新路径（packages/videodigest 等） |
| `.gitignore` | 约 15 条 `dev-examples/...` 规则清理/改写（work/、reports/、各 shots/ 随目录消亡直接删） |
| CLAUDE.md | `manual-test/` 引用去前缀（5+2 处）；**「示例目录 dev-examples」整节改写**——见待定问题 1 |
| docs/（读者向 5 文件）+ dev-docs/guides 活指南 | dev-examples 引用改新路径（历史报告不动） |
| tests | `obsidian-workflows` / `workflow-sources` / `wechat-service` / `videodigest-archive` / `article-image-wechat-e2e` 的路径与断言更新 |

## 二、建议执行批次（依赖排序）

| 批 | 内容 | 验收 |
|---|---|---|
| **R1** | videodigest 毕业（先定其 4 项待定）→ `packages/videodigest` + 来源映射加一源 | Gate B 全量 + pm2 横幅（三源→两源） |
| **R2** | content-intelligence / gzh-preview 毕业：git mv + skills 侧 py 硬编码与 SKILL.md 引用改 + gzh-preview node_modules 重装 | 两个 skill 冒烟（采集器 --help / open_preview 生成 URL） |
| **R3** | manual-test 晋升顶层 + CLAUDE.md / docs / guides 引用改 + tools/wechat/ 归位（task_stats / setup-* / standalone-adapter / verify-p0a） | CLAUDE.md 验收门路径全部有效；wechat-stats 跑通 |
| **R4** | demo 退役 + sandbox 源退役（F 类代码改动）+ 历史实验删除（D 类） | 全量单测 + `wechat service status` 两源指纹 |
| **R5** | `.gitignore` 清理 + E 类用户产物确认删除 + `dev-examples/` 目录物理删除 | `ls dev-examples` 不存在；全仓 grep 仅剩 dev-docs 历史 |

## 三、待定问题（需定案）

1. **新沙盒约定**（CLAUDE.md「示例目录」章节的继任）：移除 dev-examples 后，未来的开发期实验/验证放哪？候选：A) 新顶层 `sandbox/`（沿用 dev-examples 语义，含 gitignore 约定）；B) 不留常设沙盒（实验用临时目录 + dev-docs 记录，验证通过直接进 packages/tools）。**建议 A**——dev-examples 的"一主题一子目录 + 不对读者负责"语义本身是对的，问题只在于生产资产长期滞留。
2. **demo 三条删除**（translate/long-demo/write-demo，P1.5 D3 遗留的运维决策）：生产路由面 -3 条 demo。**建议删**（早期验证用途已尽，enabled 状态是历史遗留）。
3. **历史实验删除清单**（D 类 9 项）：router-eval 的 reports 基线原始数据是否先归档 dev-docs 再删。**建议删**（结论已沉淀 progress-result）。
4. **manual-test 01-09 demo js**：随 v1-v2 手测指南留 or 删（删则指南同步改）。**建议删**——DSL 能力已被 538 个单测覆盖，演示脚本无独立价值。
5. **xiaolvshu 旧审图工具**（3 跟踪文件）：删 or 并入 `packages/wx-article`。**建议删旧**，用户 WIP（xiaolvshu-vision-review）定型后按新位置归位。

## 四、规模与风险

- 跟踪文件变动约 **150 文件**（A/B/C 类搬移 ~110 + F 类改动 ~30 + 删除 ~40，含重叠）；磁盘上另有 manual-test node_modules（搬运用 mv 带走，git 不感知）；
- 风险集中点：① skills 侧 py 硬编码解析路径（content-intelligence）——改后必须实跑采集器验证；② CLAUDE.md 验收门路径（Gate B 纪律的载体，改错会断验收流程）；③ sandbox 源退役的 registry 面变化（demo 消失）；
- 生产切换窗口：R1/R4 各需一次 pm2 delete+start（registry 构成变化）；R2/R3 纯文件搬移无需重启。
