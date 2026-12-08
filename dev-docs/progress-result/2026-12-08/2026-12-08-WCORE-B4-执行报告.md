# WCORE-B4 执行报告 —— Batch 4：core npm 发布

> 日期：2026-12-08
> 依据：`dev-docs/research/2026-12-08-工作流执行架构与移植性评估.md` v3（Batch 4）
> 状态：**发布就绪，publish 动作待用户本机 npm login 后执行**（AI 无法代办认证）

## 一、发布前准备（已全部完成）

| 项 | 结果 |
|---|---|
| README（安装 / 最小四步接入 / 缝参考表 / 安全边界） | ✅ packages/core/README.md（含与 JsonlPersistence 归属的准确性勘误：core 包只含契约，实现介质在宿主仓库） |
| npm 查重 | ✅ `@pi-agentic-workflow/core` 未被占用（scoped 默认私有，publish 需 `--access public`） |
| npm pack | ✅ 76 kB tarball / 276 kB unpacked / 70 文件（dist + README，tests 不入包） |
| **monorepo 外试安装试运行** | ✅ 独立目录 `npm install <tgz>` 成功；纯 tarball 依赖跑通含 agent+command+check 的 workflow（`tarball-ok` 验证脚本） |
| 第三方接入文档 | ✅ `docs/workflow-core-接入指南.md`（三缝契约 / 副作用认知 / 契约套件用法 / 双宿主实证） |

## 二、发布步骤（用户执行）

```bash
npm login
cd packages/core
npm publish --access public
```

发布后收尾（已完成脚本化准备，执行后告知即可）：README 徽章、pi-code-mode `file:` 依赖转 `^0.1.0` 版本号、monorepo 外换 registry 真装复测。

## 三、Batch 0-4 总收口

| 批次 | commit | 内容 |
|---|---|---|
| 0-A/B/C | c3fdf9c / cc45beb / 7258d73 | 三注入缝冻结 + Persistence 契约 + 契约测试 11 条 + 4 锁缺陷修复 |
| 1 | 7339de7 | 能力注册缝 + obsidian 出 core + RunManifest 拆分 |
| 2 | ee80a50 | core 物理搬迁 + 宿主包名化 + 构建归位 |
| 3 | 6009e98（本仓）/ 58eba2e（pi-code-mode） | 第二宿主集成：同一 Workflow JS 两仓执行逐字段一致；契约 suite 11/11；对方 engine 222 条零回归 |
| 4 | 本次 | 发布准备全部就绪 + 接入文档（publish 动作待 npm login） |

**v3 目标达成度**：核心目标"同一 Workflow JS 在两个宿主中真正跑起来"已于 Batch 3 实证达成；Batch 4 完成后 core 具备公网获取路径。

## 四、登记的遗留项（均不阻塞发布）

- 既有环境测试失败 22 个（python3 Store 占位符 / registry 基线漂移 / 本机活服务锁）——与本线无关，单独处理
- pi-code-mode 上 SQLite 时：实现 SqlitePersistence + 跑同一契约 suite（宿主代码零改动）
- pi-code-mode 特有原语（pipeline/judgePanel/mcp/budget）未来可经 core 能力缝反向注册
- storage-jsonl / pi-adapter / web-server / obsidian-extension 独立包化：按"先只发 core"策略留 monorepo，有第二消费方再拆
