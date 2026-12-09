# DEX 执行报告 —— dev-examples 整体退役 R1-R5（2026-12-09）

## 完成时间

2026-12-09（R1 `4cee47c` → R5 `8f2fef7`，含收口修正 `bba638e`/`43807da`）

## 目标

按《dev-examples 退役分类方案》五批次执行：活资产毕业归位、验收工具晋升、demo/历史实验退役、目录物理删除。终态 `dev-examples/` 不存在。

## 交付清单（按批次）

| 批次 | commit | 内容 |
|---|---|---|
| R1 | `4cee47c`+`43807da` | videodigest 毕业 `packages/videodigest`：三常量 scriptDir 化、registry 合一（am-p0 新 description+examples 并集）、git mv 整树（work/ 产物随走）、来源映射加源、migrate_flat_archive.py 删除、am-p0 摘条目 |
| R2 | `9fc6f68` | content-intelligence（三渠道采集器）+ gzh-preview（排版预览工具链）毕业 `packages/`：skills py 硬编码解析与 SKILL.md 引用改、gzh-preview workspace 注册（playwright-core） |
| R3 | `974f3fd`+`bba638e` | manual-test 晋升顶层（wechat-mock Gate B 载体；01-09 演示退役）；tools/wechat/ 归位（task_stats/setup-*/standalone-adapter/verify-p0a-d）；CLAUDE.md 沙盒章节改写 sandbox/ 新约定；docs 8 文件（中英）改写；v1-v2 指南注记 |
| R4 | `8bac062` | sandbox 源退役（demo 三条 translate/long-demo/write-demo 删除，P1.5 D3 落地）；DEFAULT_WORKFLOW_SOURCES 收敛两源（wx-article+videodigest）；D 类历史实验删除 9 项（wx-p1/wx-p2/wx-m0 实验/v2-web/router-eval/image-gen-p0/am-p0-sandbox/旧审图工具）；kill-9 套件归位 manual-test/；docs v2-web 引用退役注记 |
| R5 | `8f2fef7` | 用户未跟踪产物挪 sandbox/dev-examples-remains/ 暂存（不销毁）；dev-examples 目录物理删除；.gitignore sandbox 规则（README 白名单）；尾引用修复（bot-adapter 登录提示/e2e 集成测试/fixture 恢复入包） |

## 验收证据

- Gate B mock 13 场景全 PASS（R4 修复后终态全绿）；
- pm2 生产 healthy：横幅 `registry=16 个流程（wx-article 15 + videodigest 1）`，指纹两源；
- 全量单测 538 用例 538/495/20 与基线逐项一致（20 失败均为既有 python3 Store stub/8.3 短名环境问题）；
- `ls dev-examples` 不存在；活引用面 grep `dev-examples` 清零（仅剩 dev-docs 历史与退役注记）。

## 经验索引（坑点沉淀）

1. **git add/rm 多 pathspec 一个失效即整体 fatal**：R1/R2 的 `git add ... 已搬走的旧路径` 静默中止（错误被 `2>/dev/null` 吞），内容级编辑漏提交两个 commit——收口修正 `bba638e`/`43807da` 补齐。教训：搬移后 add 列表绝不含旧路径；提交前 `git show --stat` 必查。
2. **目录级 git mv 只重写 index 路径不改 blob**：rename 显示 100% 相似 ≠ 内容未改——mv 前的内容编辑不会随之入栈，必须显式 `git add`。同坑两次（wx-article P3 显式处理过、videodigest R1 踩中）。
3. **`git add -A <目录>` 在混合 WIP 工作区会扫入用户产物**：R3 误入库 wechat-mock reports 3478 文件 + 用户 png/WIP（`bba638e` 出库修正）。教训：gitignore 规则先于目录搬移更新；add 前用 status 预检。
4. **深度敏感的 `parents[N]`**：engine.py/driver.py 的 `REPO = parents[3]/[2]` 在 manual-test 晋升后错一层 → bot baseDir 指向仓库父目录 → Gate B 两场景失败。教训：目录搬移必须 grep `parents[` 全量核对。
5. **路径前缀白名单类守卫**：sticker 双守卫（js guard + publish_sticker_cards.py）豁免 `dev-examples` 前缀，mock 工作目录搬到 manual-test 后失配——豁免清单需并列新旧前缀。

## 遗留问题

1. `sandbox/dev-examples-remains/` 内为用户产物暂存（xiaolvshu-vision-review 为进行中 WIP），由用户定型后处置或清空；
2. Mac 侧同步：`git pull && npm ci && npm run build`（dist 已含两源配置）；
3. videodigest 待定问题 4（riskLevel read-only 复核）维持登记未改。
