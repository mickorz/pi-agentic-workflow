# WXP-P1 执行报告 —— 包化试点（workspace 包 + 两脚本 scriptDir 改写）（2026-12-08）

## 完成时间

2026-12-08（commit `6d9c54d`）

## 目标

创建 `packages/wx-article` workspace 包 + 试点脚本改 scriptDir 写法（评估文档 v2 §七 P1 批次；试点样本按 v2 评审修正：弃 `obsidian_note_create.js`（仅消费注入能力，非 scriptDir 有效样本），选 `idea_article_start.js`（真实 Python 后端链路）+ `wechat_sticker_cards.js`（复杂场景））。

## 交付清单

1. `packages/wx-article/package.json`：`@pi-agentic-workflow/wx-article`、`private: true`、`type: module`、无 build 资产包；package-lock 同步 workspace 注册。
2. `scripts/idea_article_start.js`：`IDEA_FILES = scriptDir + '/draft_manager/idea_files.py'`——git mv 后零改动的行为前置证明。
3. `scripts/wechat_sticker_cards.js`：`SC = scriptDir + '/sticker_cards'`；components.py 必读规范引用同步 scriptDir；`SKILL_GZ`（thirdparties/guizang-social-card-skill）边界注释（仓库级第三方依赖，P1.5 决策项——最终定案：暂保持仓库根相对路径）。
4. `tests/unit/idea-article.test.ts`：runStart/runTurn 补 `scriptPath`（scriptDir 需要脚本身份；生产链 CLI/engine 均传）。
5. `tests/unit/scriptdir-pilot.test.ts`：**进程 cwd 与 shared.cwd 双切临时目录**跑 idea_article_start 真实全链（fake runner + 真 Python），1-idea.md / 2-topic.md 落盘断言——cwd 无关性实证。

## 验收证据

- mock execution-success + sticker 四场景（full/duplicate/unknown/publish）Gate B 全 PASS；
- idea-article 套件 10/10；
- 全量 534 用例与基线一致。

## 经验索引

- 测试跑实际 wx-article 脚本时必须传 `scriptPath`，否则 scriptDir 退化为 shared.cwd（脚本后端路径错位）——后续 16 脚本改写时测试侧统一用"内容→路径 Map"零调用点改法（见 WXP-P2 报告）。

## 遗留问题

- 无（sticker 的 SKILL_GZ 归属已在 P1.5 D 决策定案：留仓库根）。
