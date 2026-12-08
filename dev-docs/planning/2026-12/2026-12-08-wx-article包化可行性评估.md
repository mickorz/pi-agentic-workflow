# wx-article 包化可行性评估（2026-12-08）

## 结论（先说答案）

**可行，但不是"搬目录"而是一次三批迁移。** `dev-examples/wx-article` 具备包化条件（资产自包含、无 TS 编译依赖、依赖面清晰），真正的工作量在三处耦合：

1. **路径自定位缺失**（根因级）：workflow 脚本在 VM 里没有自身位置感知，全部用 `dev-examples/wx-article/...` 仓库相对路径引用 Python 后端，靠 run cwd=仓库根兜底——包化后前缀全变；
2. **registry × scriptsRoot × pm2 启动参数**三点一线；
3. **周边引用面**（gateway 硬编码 / 测试 / skill 文档 / mock fixtures）。

建议形态：**`packages/wx-article/` workspace 资产包（无 build）+ core 增设 `scriptDir` VM 全局根治 cwd 依赖**。包化的意义是仓库内部治理（毕业出沙盒、依赖归位、独立门禁），**不是 npm 对外发布**——内容是个人写作/发布流水线，发布价值低。

## 一、资产盘点（什么能进包）

| 资产 | 进包 | 说明 |
|---|---|---|
| `scripts/*.js`（24 个 workflow DSL 脚本） | ✅ | 纯 DSL 零 import，VM 解释执行，无编译 |
| `scripts/draft_manager/*.py` + `sticker_cards/`、`references/` 等 Python 后端 | ✅ | 标准库 only（CLAUDE.md 约定），子进程执行 |
| `scripts/image_gen/*.mjs` + `lib/` | ✅ | Node 工具，**依赖 `@amaster.ai/pi-image-gen` / `@earendil-works/pi-ai`**——当前挂在根 package.json（研究文档改动点 #6 本计划移出 dependencies，包化正好落实：挪进本包 dependencies） |
| `registry.json`（19 条，scriptPath 无 `wx-article/` 前缀） | ✅ | scriptsRoot=包根的约定天然成立 |
| `visual/`、`fixtures/` | ✅ | 静态资产 |
| `aws.env` | ❌ | 凭据不入包（且 publish 链已把它挪到 vault 侧，查引用后确认是否可删） |
| `__pycache__`、运行产物 | ❌ | gitignore |
| **不进包**：wechat-mock（验收工具留 manual-test）、src 微信线（研究文档 §7.3 已定案"留根聚合，未来第四包不阻塞本次"） | — | — |

## 二、引用面实测（迁移触点）

| 触点 | 数量 | 性质 |
|---|---|---|
| workflow 脚本内硬编码 `dev-examples/wx-article/...` | 18 个文件 | 传给 command() 的 cwd 相对路径 |
| `am-p0/registry.json`（pm2 生产 registry，24 条） | 20 条 `wx-article/` 前缀 + 4 条 demo/videodigest | scriptPath 相对 `--scripts dev-examples` |
| pm2 wechat-bot 启动参数 | `--scripts dev-examples --registry dev-examples/am-p0/registry.json` | ecosystem/pm2 start 快照 |
| src 硬编码 | 2 处：`gateway/wechat-app.ts`（market_analysis_store.py 直调）、`server/gzh-routes.ts`（注释级） | 生产代码 |
| 单测 | 10 个文件 `path.resolve("dev-examples/wx-article/...")` | cwd 相对 |
| skills | xiaolvshu 5 处、gzh-article-craft 6 处（SKILL.md + pitfalls） | agent 操作指令 |
| mock fixtures | 3 个（mock-sticker-cards / mock-sticker-publish / mock-market-analysis 硬编码真实脚本路径） | Gate B 验收 |
| dev-docs | ~75 处 | **历史报告不改**（当时事实），新文档用新路径 |
| `wechat_sticker_cards.js` 沙盒守卫 | `rel[0]==='dev-examples'` 白名单 | **与 wx-article 位置无关**（判的是 mock 的 article_dir 在 manual-test 下），迁移不影响，仅 `SC` 常量前缀要改 |

## 三、方案对比

### 方案 A：纯字符串前缀替换（最小改动）

`dev-examples/wx-article` → `packages/wx-article`，全仓 `dev-examples/wx-article` → `packages/wx-article`（脚本常量 / registry / pm2 / gateway / 测试 / skill / mock fixtures 同步替换）。

- 优点：机械、一次窗口完成、core 零改动；
- 缺点：**cwd 依赖照旧**（run 必须在仓库根起），包放哪都得跟着改路径字符串——下次再动位置还是全仓替换；scriptsRoot 若指 packages/ 则与 TS 包混居。

### 方案 B：scriptDir 自定位 + 包化（推荐）

core 给 VM 注入 `scriptDir` 全局（`executeWorkflow` 已有 `scope.scriptPath`，取 resolve 后 dirname 即可，~15 行 + 单测）；脚本内后端路径改相对脚本自身：`command({ executable: py, args: [scriptDir + '/draft_manager/idea_files.py', ...] })`。

- 优点：**根治 cwd 依赖**（任何 cwd 都能跑，对第二宿主 pi-code-mode 同样有价值）；包位置从此自由；registry scriptPath 去掉 `wx-article/` 前缀后 scriptsRoot=包根，语义干净；
- 缺点：24 个脚本的路径改写是语义改动（不是纯替换）；**journal 脚本哈希会变**——迁移时刻若有活跃/可恢复 run，resume 会因哈希不匹配拒绝（选无活跃 run 窗口执行即可，业务影响=极端情况下中断 run 重跑）；
- registry 统一：`am-p0/registry.json` 里 20 条去 `wx-article/` 前缀后与 `wx-article/registry.json` 同构，两者合一（见待定问题 2）。

### 方案 C：不搬，只把 dev-examples README 与 CLAUDE.md 边界写清

零风险但零收益——"名叫 examples 装着生产"的结构性矛盾保留。

## 四、推荐执行计划（方案 B，三批）

| 批次 | 内容 | 验收 |
|---|---|---|
| **P0**（core 增强） | VM 注入 `scriptDir`（scope.scriptPath 的 resolve dirname；child workflow 各自作用域）+ 单测 + core README DSL 清单补条目 | 单测绿；`pi-workflow validate` 对存量脚本零影响（新全局只是可用，不是必须） |
| **P1**（试点脚本） | 挑 `obsidian_note_create.js`（最简单）+ `wechat_sticker_cards.js`（最复杂）改 scriptDir 写法，其余脚本同批或分批 | mock execution-success + sticker 三个场景 PASS；单测 obsidian-e2e 绿 |
| **P2**（整体搬迁窗口） | ① `git mv dev-examples/wx-article packages/wx-article` ② 其余脚本改 scriptDir ③ registry 合一 + scriptPath 去前缀 ④ pm2 参数更新 + `pm2 delete/start`（restart 不会刷新 args，需 delete+start 或 `--update-env`） ⑤ gateway 硬编码 / 测试 / skill / mock fixtures 引用更新 ⑥ image_gen npm 依赖挪包、根 package.json 瘦身 | Gate B 全 11 场景 + 全量单测 + pm2 起服横幅确认 + 真机抽检一条 obsidian-note-create |
| **P3**（收尾） | dev-examples README 更新（回归纯沙盒声明）；CLAUDE.md 例外登记更新（image_gen 段路径）；新 dev-docs 记录迁移；`dev-examples/wx-article` 残留检查 | grep `dev-examples/wx-article` 仅剩 dev-docs 历史报告命中 |

## 五、风险与纪律

- **生产切换窗口**：pm2 实例迁移时 delete+start，期间微信消息进 inbox 幂等日志，重启后补处理（服务语义已保证，短暂下线可接受）；
- **迁移时刻的活跃 run**：journal 哈希变化 → 中断 run 不可 resume，`pi-workflow list` 确认无 waiting/interrupted 再动手；
- **Windows 侧同步**：本仓双机使用，脚本路径改动后 Windows 侧 pm2/ecosystem 配置同批核对（路径分隔符在 command() args 里都是 `/` 正斜杠写法，理论无差异，实测为准）；
- **验收门**：P2 属"Router/Registry/授权/执行器"面改动——Gate B mock 全量必须先行（CLAUDE.md 2026-10-27 纪律）。

## 六、待定问题（实施前需定案）

1. **videodigest 是否同批**：290 文件同类"生产线"资产（`am-p0/registry.json` 也有 1 条）；建议独立第二步（`packages/videodigest` 或并入一个 `workflows-app` 包），不阻塞 wx-article；
2. **am-p0 registry 拆分**：生产 registry（20+1 条）与 demo（wx-p1/wx-p2/write-demo 4 条）混住——迁移时建议拆：生产 registry 入包（或独立 `registry/`），demo 脚本归 mock fixtures 或删除（wx-p1/translate、wx-p2/long-demo 是早期验证用）；
3. **aws.env 处置**：publish 凭据已走 vault 侧后 `dev-examples/wx-article/aws.env` 是否仍是活配置——迁移前确认（在用则移 gitignore 管理位，不用则删）；
4. **两个 registry 合一**：`wx-article/registry.json`（测试用 19 条）与 `am-p0/registry.json`（生产 24 条）差异需 diff 清单化后定合并基线。
