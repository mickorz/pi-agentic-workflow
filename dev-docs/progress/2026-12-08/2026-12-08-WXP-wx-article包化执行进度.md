# WXP：wx-article 工作流包化执行进度（2026-12-08）

> 计划来源：`dev-docs/planning/completed/2026-12-08-wx-article包化可行性评估.md`（v2）
> 架构定稿：`dev-docs/design/completed/2026-12-08-workflow-package-registry设计.md`
> 阶段报告：`dev-docs/progress-result/2026-12-08/WXP-P{0,1,1.5,2,3}-执行报告.md`

## 里程碑状态表

| 阶段 | 状态 | 完成时间 | commit | 报告 |
|------|------|----------|--------|------|
| WXP-P0 — core 注入 scriptDir + canonicalWorkflowPath 修复 | ✅ 完成（六场景矩阵 PASS；全量基线零回归） | 2026-12-08 | `bb3d63c` | WXP-P0-执行报告.md |
| WXP-P1 — 包化试点（workspace 包 + 两脚本 scriptDir） | ✅ 完成（cwd 无关性实证 + sticker 四场景 + idea-article 10/10） | 2026-12-08 | `6d9c54d` | WXP-P1-执行报告.md |
| WXP-P1.5 — Workflow Package Registry 设计定稿 | ✅ 完成（唯一清单 26 条 + D1-D7 决策） | 2026-12-08 | `c094efb` | WXP-P1.5-执行报告.md |
| WXP-P2 — Registry 与生产运行时改造 | ✅ 完成（Gate B 13 场景 + pm2 多来源起服 + 538 用例基线净修复 1） | 2026-12-08 | `07ade25` | WXP-P2-执行报告.md |
| WXP-P3 — 整体搬迁与清理 | ✅ 完成（git mv 160+ 文件；引用面清零；pm2 切换 healthy） | 2026-12-08 | `1932f6d` | WXP-P3-执行报告.md |

## 当前终态

- `packages/wx-article/`：领域工作流资产包（25 个 DSL 脚本 + Python/Node 后端 + visual + registry.json 22 条 + .aws-article/aws.env 本地配置），脚本内后端路径全部 scriptDir 自定位；
- 生产 registry = 多来源组合：wx-article 包（22 条）+ sandbox 源（am-p0 瘦身 4 条），`loadFromSources` 宿主注入 sourceRoot（白名单不放宽）；
- `dev-examples/` 回归纯沙盒（am-p0 仅存 demo/videodigest 4 条 sandbox 条目）；
- 依赖归位：pi-image-gen / pi-ai 在包 dependencies（pi-adapter 的 pi-ai 显式化）。

## 遗留问题（跨阶段汇总）

1. 真机抽检 obsidian-note-create 待用户微信触发（P3 验收项，mock 已覆盖可执行性）；
2. Mac 侧同步：git pull + npm ci + npm run build；
3. 20 个既有测试失败（python3 Store stub 等）为环境问题，非本线引入；
4. videodigest 第二批包化直接走来源映射机制（P1.5 D7），未排期；
5. wx-article README 凭据位置表述矛盾（评估文档待定问题 4）随下次修订处理。
