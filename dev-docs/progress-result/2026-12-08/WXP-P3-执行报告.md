# WXP-P3 执行报告 —— 整体搬迁与清理（2026-12-08）

## 完成时间

2026-12-08（commit `1932f6d`）

## 目标

`git mv dev-examples/wx-article → packages/wx-article` 整树搬迁 + 引用面清理 + pm2 切换。评估文档 v2 §七 P3 批次。

## 交付清单

1. **物理搬迁**：160+ 文件整树 `git mv`（先回并 packages/wx-article/package.json 再目录级 rename）；`.aws-article/`（config.json + presets）与 `aws.env` 随目录级 rename **物理迁移到位**（目录 rename 连 gitignore 文件一起走，无需单独复制流程）；`.gitignore` 三条路径规则同步。
2. **路径常量翻新**：`WX_ARTICLE_ROOT = "packages/wx-article"`（gateway 直调/来源映射一处切换）；obsidian-extension 三处 dev 兜底 `path.join` 拆分形式手改 + dist 重建。
3. **引用面清理**（全仓 `dev-examples/wx-article` 清零，除 dev-docs 历史与运行时 manifest）：tests 13 文件、skills 3 文件（gzh-article-craft SKILL/pitfalls + xiaolvshu SKILL）、mock fixtures 3 个、gzh-preview 套件、包内 README/注释/test-fixture ×10。
4. **用户 WIP 隔离**：publish.py / sticker_cards components.py / validate_pages.py 三个用户半成品以 HEAD 内容提交 rename、WIP 内容保留为未暂存修改（新路径下继续可编辑）；service-lock.test.ts / gzh-routes 用户行 / xiaohongshu-mcp / vision-review 等一律不入本提交。
5. **生产切换**：pm2 delete+start；起服横幅 `registry=19 个流程（wx-article 15 + sandbox 4）`；状态指纹行 `packages\wx-article\registry.json（22 条） + dev-examples\am-p0\registry.json（4 条）`。

## 验收证据

- 全量单测 538 用例与 P2 一致（20 既有失败不变）；
- Gate B 13 场景全 PASS（fixtures 已指新路径，Python 后端经 packages 路径真实执行）；
- pm2 服务 healthy + connected（inbox 幂等语义兜底停机窗口）；
- `grep dev-examples/wx-article` 仅剩 dev-docs 历史报告与 .pi-workflows 运行时 manifest（按约定不改）。

## 经验索引

- 目录级 rename 天然携带 gitignore 文件——评估文档担心的"配置需单独迁移"在整树搬法下自动解决（逐文件 git mv 才会漏）；
- `git add -A` 在混合 WIP 工作区会扫入用户半成品：重置后按路径精确重加，rename+WIP 用"HEAD 内容提交、WIP 还原为未暂存"两步法两全。

## 遗留问题

1. **真机抽检未做**（评估文档 P3 验收项"真机抽检一条 obsidian-note-create"）：需用户从手机发一条微信消息触发；Gate B mock 已覆盖 obsidian-note-create 脚本可执行性，真机项留给用户验收；
2. **双机同步**：Mac 侧需 `git pull && npm ci && npm run build`（工作树路径变化不影响 link 的 bin 符号链接——指向 dist 不变）；
3. **wx-article README L20/L44 凭据位置表述矛盾**（评估文档待定问题 4）：本次未处理，随下次 README 修订一并理顺。
