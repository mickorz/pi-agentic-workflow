# WXP-P0 执行报告 —— core 注入 scriptDir（2026-12-08）

## 完成时间

2026-12-08（commit `bb3d63c`）

## 目标

VM 注入 `scriptDir` 全局（canonicalPath 优先）+ 修复 `canonicalWorkflowPath()` 父目录基准 + 六场景测试矩阵。包化评估文档 v2 §五 的 P0 批次。

## 交付清单

1. `packages/core/src/runtime/workflow-runtime.ts`：
   - `scriptDir` 全局注入（`canonicalPath → scriptPath(resolve) → shared.cwd` 三级取值；子 workflow 传相对 scriptPath 时不再以进程 cwd 错位解析）；
   - `canonicalWorkflowPath()` 父脚本目录候选同步改 `scope.canonicalPath` 基准（同类隐患一并修复）；
   - 语义边界注释：scriptDir 只管 package 资产定位，`fileExists()`/`command({cwd})` 仍相对 `shared.cwd`（工作空间定位）。
2. `packages/core/README.md`：DSL 清单补 `scriptDir` 条目 + 路径全局边界说明。
3. `tests/unit/script-dir.test.ts`：六场景矩阵（绝对/相对/跨 cwd/子 workflow/多层嵌套/Windows 分隔符实证）+ 无 scriptPath 兼容（退回 shared.cwd）。

## 验收证据

- 六场景单测全 PASS（Windows 实测；mac 跨盘负例断言条件化处理）；
- 全量套件 533 用例与改动前基线逐项一致（21 个既有失败全部基线复现，零新增）；
- `pi-workflow validate` 对存量脚本零影响（idea_article_start / wechat_sticker_cards 抽验）。

## 经验索引

- 基线对照法：`git stash` 源码改动 + 重建 dist + 跑同一测试集，失败清单逐条对齐后恢复——P0 零回归的实证依据；
- packages 的单测跑 `dist` 产物（main 指向 dist）：改 src 后必须先 `tsc` 再测，否则测试在跑旧代码。

## 遗留问题

- 无。
