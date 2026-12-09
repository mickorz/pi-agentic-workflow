# DEX：dev-examples 整体退役执行进度（2026-12-09）

> 方案：`dev-docs/planning/2026-12-09/2026-12-09-dev-examples退役分类方案.md`（定案后归档 completed/）
> 阶段报告：`dev-docs/progress-result/2026-12-09/DEX-执行报告.md`

## 里程碑状态表

| 批次 | 状态 | commit | 报告 |
|------|------|--------|------|
| R1 — videodigest 毕业 | ✅ 完成（三源加载 26 条；adapter 16 测试绿；pm2 横幅三源） | `4cee47c`+`43807da` | DEX-执行报告.md |
| R2 — content-intelligence + gzh-preview 毕业 | ✅ 完成（skills 解析路径断言 OK；工具 --help 冒烟过） | `9fc6f68` | 同上 |
| R3 — manual-test 晋升 + tools/wechat + sandbox 约定 | ✅ 完成（engine 场景 PASS；CLAUDE.md/docs 改写） | `974f3fd`+`bba638e` | 同上 |
| R4 — sandbox 源退役 + 历史实验删除 | ✅ 完成（Gate B 13 场景修复后全 PASS；两源横幅 healthy） | `8bac062` | 同上 |
| R5 — 目录物理删除 + 暂存收尾 | ✅ 完成（dev-examples 不存在；活引用清零） | `8f2fef7` | 同上 |

## 当前终态

- `packages/`：wx-article（22 条）+ videodigest（1 条）+ content-intelligence + gzh-preview + 原五包；
- 顶层 `manual-test/`（Gate B 验收工具）+ `tools/wechat/`（运维工具）+ `sandbox/`（新沙盒约定，README 白名单跟踪）；
- 生产 registry 两源 23 条（启用 16）；`dev-examples/` 物理不存在。

## 遗留

见 DEX-执行报告.md 遗留节（sandbox 暂存用户产物处置、Mac 侧同步、videodigest riskLevel 复核）。

---

# 附：XLS —— xiaolvshu ego lite 采集迁移（2026-12-09）

独立线（非 DEX 批次）：用户四点定案 → 可行性分析+PoC（chrome-use 扩展方案否决/ego-browser 原生推荐）→ SKILL.md 三节改写+官网采集新增+封面双候选 → workflow 提示词 → explainer-video 流程级实测全链闭环。commit `efff4c2`→`6e6322c`→`5e352a6`。详见 `dev-docs/progress-result/2026-12-09/XLS-执行报告.md`。
