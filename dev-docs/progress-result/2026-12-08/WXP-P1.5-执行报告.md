# WXP-P1.5 执行报告 —— Workflow Package Registry 架构决策定稿（2026-12-08）

## 完成时间

2026-12-08（commit `c094efb`；设计文档 `dev-docs/design/2026-12-08/2026-12-08-workflow-package-registry设计.md`）

## 目标

P2 搬迁前置闸门：唯一生产 Workflow 清单定稿（含旧 ID 兼容、demo 处置、坏条目修复）+ 宿主级多脚本根映射设计定稿。评估文档 v2 在 P1/P2 之间插入的架构决策批次。

## 交付清单

1. **唯一清单 26 条**：wx-article 包 registry 22 条（两侧 18 + 仅本地 2 + 仅生产 3；5 条 `wx-article/` 前缀规范化；修 am-p0 坏条目 idea-article-write）+ sandbox 源 4 条（translate/long-demo/write-demo/videodigest-extract）。
2. **设计定稿**：`WorkflowSourceConfig` + `loadFromSources`（sourceRoot/sourceId 宿主注入、JSON 自声明被覆盖、白名单不放宽）+ dispatcher 单行解析 + legacy `--registry/--scripts` 单来源模式原样保留（mock engine 依赖）。
3. **D1-D7 决策记录**：来源映射只归宿主代码（YAGNI）；demo 三条留 sandbox 源（修正评估文档"倾向删除"——删除改路由面且无护栏）；旧 ID article-insert-images 零兼容丢弃；元数据冲突取本地（3 条更新版）；P2 逻辑先行/P3 物理搬迁常量翻路径；videodigest 留 sandbox 待第二批。

## 验收证据

- 设计文档评审过（本仓 agent 执行模式：设计即实施基线，P2 全部按本文落地）。

## 经验索引

- 合并两份 registry 前先做字段级 diff：两侧仅 3 条元数据差异（examples/argsSchema/keywords，本地为更新版）+ enabled 全一致——"生产 wins"的直觉合并会丢本地修订。

## 遗留问题

- 无。
