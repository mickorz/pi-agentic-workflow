# xiaolvshu 开工前未 pull 未读 SKILL.md 最新定案，clone 仍落 vault 引用目录

## 问题现象

2026-11-29 已定案"GitHub 克隆改存 `~/xiaolvshu-repos/` 不进 vault"（提交 a45fe1e，含 SKILL.md「输入两种」节改写），但 2026-12-01 做 image-use 篇时 agent 仍按旧习惯 clone 到 `<文章目录>/引用/<repo>/`；回溯发现 2026-11-28 的 image-to-3dlab 篇同样落了 vault（该篇早于定案半天，属存量）。vault 走坚果云同步，全量克隆含 .git 数十 MB 占网盘空间，正是定案要避免的。

## 根因

1. **开工前没有 `git pull`**：定案提交在远端 master，agent 本地仓库落后 3 个提交，SKILL.md 是旧版；
2. **没有重读 SKILL.md**：xiaolvshu skill 要求"先读两份"（pitfalls.md + preference.md），但 skill 正文（SKILL.md 本身）是随会话加载的快照——**本会话加载的 skill 指令可能是旧的**，仓库工作区的最新定案不一定体现在会话内加载的 skill 文本里；
3. 定案跨机器：Mac 侧 11-29 定案并迁出存量，Windows 侧连 `~/xiaolvshu-repos/` 目录都不存在，无现成落点可参照，agent 沿用了眼前可见的旧目录结构。

## 解决

1. `git pull --rebase` 同步后按新定案迁移：两篇克隆 `mv` 到 `C:/Users/zhangqi95/xiaolvshu-repos/<owner>-<repo>/`（保留 .git 可继续 pull）；
2. 翻译渲染中间产物（readme-zh-*.html/md）随迁克隆目录 `_cards-cache/`，vault 只留 `_cards/assets/` 最终素材；
3. 清空两篇 `引用/` 目录；两篇 `大纲.md` 补记克隆绝对路径（定案要求）；`~/xiaolvshu-repos/README.md` 建立迁入清单（Windows 侧首建，注明双机各自维护不同步）。

## 预防/注意事项

- **xiaolvshu（及任何依赖仓库内规范文档的 skill）开工第一步先 `git pull --rebase`，再读一遍 SKILL.md 工作区最新版的"定案"段落**——会话加载的 skill 指令是快照，仓库里的定案可能更新；
- 跨机器定案（Mac 定案 Windows 执行）尤其危险：本机没有定案的物理痕迹（目录/清单都不存在），必须以仓库文档为准，不能以"本机有没有这个目录"为准；
- 执行中 rebase 拉到别人的定案提交时，**看一眼提交信息里有没有改变自己正在做的事的约定**——本次 rebase 时定案提交就在眼前（`a45fe1e GitHub 克隆改存 ~/xiaolvshu-repos`）但没引起注意。
