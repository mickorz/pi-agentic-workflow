# wx-article 包化可行性评估（2026-12-08，v2 修订）

> **v2 修订说明**：v1 结论"可行"维持，但经外部评审（2026-12-08，对照 master 分支实测）发现 v1 存在 4 个未解决的架构问题（registry 混住、scriptDir 实现基准、cwd 语义边界、scriptsRoot 单根缺口），**v1 的"直接执行 P2 整体搬迁"暂缓**。v2 在 P1 与 P2 之间插入 **P1.5 架构决策（Workflow Package Registry + 多脚本根映射）**，完成前不搬目录。
>
> 定位升级：本次工作定义为 **pi-agentic-workflow 从单体 Workflow 项目向 Workflow Package 宿主架构演进的第一步**，不是 `dev-examples/wx-article` → `packages/wx-article` 的目录搬迁。

## 结论（先说答案）

**可行，值得做；但方案需先修订两项架构决策再搬迁。** `dev-examples/wx-article` 具备包化条件（资产自包含、无 TS 编译依赖、依赖面清晰），真正的工作量在四处耦合：

1. **路径自定位缺失**（根因级）：workflow 脚本在 VM 里没有自身位置感知，全部用 `dev-examples/wx-article/...` 仓库相对路径引用 Python 后端，靠 run cwd=仓库根兜底——包化后前缀全变；
2. **registry 双份混住**：本地 `wx-article/registry.json`（20 条）与生产 `am-p0/registry.json`（25 条）不是简单重复，存在独有条目、同脚本不同 ID、混合 scriptsRoot 约定、已出现坏条目（见 §二），不能直接合并；
3. **scriptsRoot 单根缺口**：当前启动链路只支持一个 `--scripts` 白名单根，包化后 `packages/wx-article/` 与仍留沙盒的 `dev-examples/videodigest/` 无法同时覆盖；放宽到仓库根会破坏 registry 白名单的安全语义（见 §六）；
4. **周边引用面**（gateway 硬编码 / PM2 双生成点 / 测试 / skill 文档 / mock fixtures / gitignore 配置）。

建议形态：**`packages/wx-article/` workspace 资产包（无 build、`private: true`）+ core 增设 `scriptDir` VM 全局（canonicalPath 优先）+ 宿主级 Workflow Package Registry（多脚本根映射）**。包化的意义是仓库内部治理（毕业出沙盒、依赖归位、独立门禁），**不是 npm 对外发布**——内容是个人写作/发布流水线，发布价值低。

## 〇、v1→v2 事实勘误

| v1 表述 | 实测（2026-12-08，master） | 影响 |
|---|---|---|
| 本地 registry 19 条、scriptPath 无 `wx-article/` 前缀 | **20 条**，且自身就是混合约定：15 条 `scripts/...` + 5 条 `wx-article/scripts/...`（article-inspect / article-prepare / github-research / github-article / github-recommend），单一 scriptsRoot 无法整体解析 | registry 合一不能按 v1"去前缀即同构"处理 |
| 生产 registry 24 条 | **25 条**（含 videodigest-extract、market-analysis 等 7 条 wx-article 外条目） | 拆分边界重新划 |
| 顶层 JS 脚本 24 个 | **25 个** | 盘点修正 |
| `aws.env` 不入包（"publish 链已挪 vault 侧，确认后可删"） | **错误**：`dev-examples/wx-article/.aws-article/`（config.json + presets）+ `aws.env` 实际存在且是活配置——wechat-md-to-draft / wechat-article-publish 默认读包内 `.aws-article/`（`args.config_dir` 可覆盖，README L44），均已 gitignore | gitignore 文件**不随 `git mv` 迁移**，需单独配置迁移方案（见 §八） |
| 方案 B "取 `scope.scriptPath` resolve 后 dirname 即可" | `workflow-runtime.ts` 同时存在 `scope.scriptPath`（传入原始路径，可能相对）与 `scope.canonicalPath`（绝对）；`path.resolve(scope.scriptPath)` 以**进程 cwd** 为基准，嵌套子 workflow 传相对路径时会解析到错误目录 | scriptDir 必须以 canonicalPath 优先（见 §五） |
| 待定问题 2"生产与 demo 拆分" | `am-p0/registry.json` 的 `idea-article-write -> scripts/idea_article_write.js` 是**坏条目**（`dev-examples/scripts/` 下无此文件，实际在 `wx-article/scripts/`），当前 scriptsRoot=dev-examples 下解析不到 | 混住 registry 已产生实际坏账，唯一清单不能再拖 |

## 一、资产盘点（什么能进包）

| 资产 | 进包 | 说明 |
|---|---|---|
| `scripts/*.js`（25 个 workflow DSL 脚本） | ✅ | 纯 DSL 零 import，VM 解释执行，无编译 |
| `scripts/draft_manager/*.py` + `sticker_cards/`、`references/` 等 Python 后端 | ✅ | 标准库 only（CLAUDE.md 约定），子进程执行 |
| `scripts/image_gen/*.mjs` + `lib/` | ✅ | Node 工具，依赖 `@amaster.ai/pi-image-gen` / `@earendil-works/pi-ai`——当前挂在根 package.json，包化时挪进本包 `dependencies`（移除前全仓 import 检查，见 §八） |
| `registry.json`（20 条，混合前缀） | ✅ | 进包后 scriptPath 统一为相对包根路径（去 `wx-article/` 前缀），前提是 P1.5 定稿多根映射 |
| `visual/`、`fixtures/` | ✅ | 静态资产 |
| `.aws-article/`（config.json + presets）+ `aws.env` | ⚠️ **位置随包走但需单独迁移** | gitignore 文件不随 `git mv` 走：搬迁窗口手动复制到新位置 → 验证发布 workflow 可用 → 保留旧位置至验证通过再清理；换机同步说明（README L44）同批更新 |
| `__pycache__`、运行产物 | ❌ | gitignore |
| **不进包**：wechat-mock（验收工具留 manual-test）、src 微信线（研究文档 §7.3 已定案"留根聚合，未来第四包不阻塞本次"） | — | — |

**包定位声明**：wx-article package 是**工作流能力包，不是 Core 的一部分**。Core 只负责 VM 执行、workflow 调度、Agent 调用、command 执行、journal 与恢复、事件记录；wx-article 负责具体业务 workflow、Python/Node 后端、文章生产规则、发布能力、模板与视觉资源、自己的 registry。其他项目要文章生产能力时接入整个包，不依赖本仓 CLI。

**不拆小包**：当前各 workflow 耦合紧密，保持一个完整领域包。Python 后端不急着拆独立 package——**某个后端能力出现第二个真实消费者时再提取通用库**。

## 二、Registry 现状：两份不是简单重复（v2 新增）

实测（2026-12-08，master）：

| 项 | 本地 `wx-article/registry.json` | 生产 `am-p0/registry.json` |
|---|---|---|
| 条目数 | 20 | 25 |
| scriptsRoot 约定 | **混合**：15 条 `scripts/...`（按包根解析）+ 5 条 `wx-article/scripts/...`（按 dev-examples 解析） | wx-article 条目统一 `wx-article/scripts/...`；另有 `wx-p1/`、`wx-p2/`、`am-p0/`、`videodigest/scripts/`、1 条坏前缀 `scripts/` |
| 仅本地有 | `article-insert-images`、`sticker-cards` | — |
| 仅生产有 | — | `translate`、`long-demo`、`write-demo`、`article-insert-images-meta`、`article-humanize`、`videodigest-extract`、`market-analysis` |
| 坏条目 | — | `idea-article-write -> scripts/idea_article_write.js`（目标不存在） |

两个特别注意：

- **同脚本不同 ID**：`article_insert_images_meta.js` 在本地叫 `article-insert-images`、在生产叫 `article-insert-images-meta`——合并时是 ID 冲突，需定旧 ID 兼容策略；
- **本地混合约定**意味着"去前缀即同构"不成立：本地那 5 条带前缀条目与生产一致，其余 15 条与生产不一致（前缀缺失）。

**结论：先建立唯一的生产 Workflow 清单（单一事实来源），再谈 registry 合一。** 每条明确：

| 字段 | 说明 |
|---|---|
| workflowId | 含旧 ID 兼容标记（如 article-insert-images → article-insert-images-meta） |
| 所属 package | wx-article / videodigest / demo 沙盒 / 不再维护 |
| scriptPath | 统一为相对所属 package 根的路径 |
| 生产使用 | 是/否（以 am-p0 实际启用 + 近期调用为准） |
| 仅测试使用 | 是/否（demo：translate / long-demo / write-demo 等早期验证用） |
| 风险等级 | read-only / write / external-side-effect（现有字段） |
| 是否启用 | enabled 现状 |
| 旧 ID 兼容需求 | 微信侧是否有人用旧 ID 唤起过 |

清单产出物建议放 `dev-docs/planning/`（决策文档）或直接固化为 P1.5 的宿主映射配置。

## 三、引用面实测（迁移触点）

| 触点 | 数量 | 性质 |
|---|---|---|
| workflow 脚本内硬编码 `dev-examples/wx-article/...` | 18 个文件 | 传给 command() 的 cwd 相对路径 |
| `am-p0/registry.json`（pm2 生产 registry，25 条） | 19 条 `wx-article/` 前缀 + 6 条其他（含 1 坏条目） | scriptPath 相对 `--scripts dev-examples` |
| CLI 默认值 | `src/cli/commands/wechat.ts`：registry 缺省 `dev-examples/am-p0/registry.json`，scriptsRoot 缺省 `dev-examples`（显式 `--registry` 时取 registry 所在目录） | **改默认值必须动这里** |
| PM2 配置生成 | `src/cli/commands/wechat-service.ts` `writeEcosystemConfig()`：生成**绝对路径** `--registry <root>/dev-examples/am-p0/registry.json --scripts <root>/dev-examples` | **手改 ecosystem 文件没用**——下次 `service start` 会按这里的默认值重新生成旧路径，两处必须同批改 |
| src 硬编码 | `gateway/wechat-app.ts`：`execFile("python3", ["dev-examples/wx-article/scripts/market_analysis_store.py", ...], { cwd: process.cwd() })`——**不经 VM，scriptDir 帮不上，必须单独改**；`server/gzh-routes.ts`（注释级） | 生产代码 |
| 单测 | 10 个文件 `path.resolve("dev-examples/wx-article/...")` | cwd 相对 |
| skills | xiaolvshu 5 处、gzh-article-craft 6 处（SKILL.md + pitfalls） | agent 操作指令 |
| mock fixtures | 3 个（mock-sticker-cards / mock-sticker-publish / mock-market-analysis 硬编码真实脚本路径） | Gate B 验收 |
| dev-docs | ~75 处 | **历史报告不改**（当时事实），新文档用新路径 |
| `wechat_sticker_cards.js` 沙盒守卫 | `rel[0]==='dev-examples'` 白名单 | 判的是 mock 的 article_dir 在 manual-test 下，与 wx-article 位置无关，迁移不影响，仅 `SC` 常量前缀要改 |
| 根 package.json 依赖 | `@amaster.ai/pi-image-gen`、`@earendil-works/pi-ai` 实际仅 `image_gen/lib/providers/*.mjs` 使用 | 挪进包 dependencies（见 §八） |

## 四、方案对比

### 方案 A：纯字符串前缀替换（否决）

全仓 `dev-examples/wx-article` → `packages/wx-article`。机械、一次窗口完成、core 零改动；但 **cwd 依赖照旧**（run 必须在仓库根起），包放哪都得跟着改字符串——下次再动位置还是全仓替换；scriptsRoot 若指 packages/ 则与 TS 包混居；registry 混住问题原样保留。

### 方案 B：scriptDir 自定位 + 包化（v1 推荐，v2 并入 B′）

core 给 VM 注入 `scriptDir` 全局；脚本内后端路径改相对脚本自身。优点：根治 cwd 依赖（任何 cwd 都能跑，对第二宿主 pi-code-mode 同样有价值）、包位置从此自由。缺点：24+ 个脚本路径改写是语义改动；**journal 脚本哈希会变**（迁移选无活跃 run 窗口）。v1 缺陷：scriptDir 取值基准写错（见 §五），且未触及 scriptsRoot 缺口。

### 方案 B′：scriptDir + Workflow Package Registry（v2 推荐 = B + P1.5）

在 B 基础上，把 registry 与脚本根的组合做成**宿主级能力**：每个 package（或沙盒目录）自己维护 registry，宿主维护"来源 ID → root"映射并组合加载，registry 内部只写相对自身根的路径（详见 §六）。这是 v2 与 v1 的本质差异：**解决的是"第 N 次包化"的问题，不只是 wx-article 这一次**——videodigest 及后续沙盒毕业都走同一机制，不再是每次全仓替换。

### 方案 C：不搬，只写清边界（否决）

零风险但零收益——"名叫 examples 装着生产"的结构性矛盾保留，registry 坏条目继续潜伏。

## 五、scriptDir 设计细化（v2 新增）

### 5.1 取值基准：canonicalPath 优先

`workflow-runtime.ts` 中 scope 已有 `scriptPath`（传入原始路径，子 workflow 可能是相对路径）与 `canonicalPath`（规范化绝对路径）。`path.resolve(scope.scriptPath)` 以**进程 cwd** 为基准，嵌套场景下子 workflow 的相对 `scriptPath` 会解析到错误目录。scriptDir 必须写为：

```ts
const scriptDir = scope.canonicalPath
  ? path.dirname(scope.canonicalPath)
  : scope.scriptPath
    ? path.dirname(path.resolve(scope.scriptPath))
    : shared.cwd;
```

### 5.2 顺手修复 canonicalWorkflowPath 的同类问题

现有 `canonicalWorkflowPath()` 父脚本候选也是 `path.dirname(path.resolve(scope.scriptPath))`——同样的 cwd 基准隐患：子 workflow 传相对路径时父目录优先解析可能错选或退化。P0 应将其父候选基准改为 `scope.canonicalPath`（存在时），**完善脚本位置的统一解析语义**，而不是只加一个全局变量。

### 5.3 语义边界：scriptDir ≠ 取代 shared.cwd

两个全局各管一摊，**不能因增加 scriptDir 就把 command 默认 cwd 改成 package 目录**（会破坏现有 workflow 对用户文件的相对路径语义）：

| 全局 | 职责 | 例 |
|---|---|---|
| `scriptDir` | **Package 资源定位**：当前 workflow 自己的 Python/Node 后端、模板、静态资源 | `command({ executable: 'python3', args: [scriptDir + '/draft_manager/idea_files.py', '--article-dir', args.article_dir] })` |
| `shared.cwd` | **工作空间定位**：用户文件、文章目录、相对工作目录、command/fileExists 默认基准 | 保持现状：`fileExists(target)`、`command({ cwd })` 仍相对 `shared.cwd` 解析 |

### 5.4 Gateway 直调单独改

`wechat-app.ts` 的 `market_analysis_store.py` 走 `execFile` 不经 VM，scriptDir 自动覆盖不到，P2 单独改为包内绝对路径（或由 Registry 来源映射解析）。

### 5.5 P0 测试矩阵（缺一不收）

| 测试场景 | 预期 |
|---|---|
| 根 workflow 绝对路径 | 正确获取目录 |
| 根 workflow 相对路径 | 正确获取目录 |
| cwd 与脚本目录不同 | 不受影响 |
| 子 workflow 相对路径 | 获取**子脚本自己**的目录 |
| 多层 workflow 嵌套 | 每层目录各自正确 |
| Windows 路径 | 正确处理 |

验收底线：**原有 workflow 零行为回归**（scriptDir 只是新增可用全局，不强制使用）。

## 六、Workflow Package Registry 设计（v2 新增 = P1.5 架构决策产出）

### 6.1 scriptsRoot 缺口

当前启动链路只有一个 scriptsRoot：

```
wechat.ts:  registryFile = --registry ?? dev-examples/am-p0/registry.json
            scriptsRoot  = --scripts ?? (显式 registry ? dirname(registry) : "dev-examples")
```

`registry.ts` 白名单限制：不允许绝对路径、不允许 `..`、scriptPath 必须处于白名单根内——**这是有安全意义的边界，不能为包化放宽到仓库根**。包化后 `packages/wx-article/` 与仍留沙盒的 `dev-examples/videodigest/` 并存，单一 scriptsRoot 无法自然覆盖两个位置。

### 6.2 设计：每包 registry + 宿主来源映射

```
packages/wx-article/
├── package.json
├── registry.json          ← scriptPath 只写相对包根："scripts/article_prepare.js"
├── scripts/
├── visual/
└── fixtures/

dev-examples/videodigest/
├── registry.json
└── scripts/
```

宿主维护允许加载的工作流来源（示例形态，落地字段以实现为准）：

```ts
const workflowSources = {
  "wx-article": { root: "packages/wx-article", registry: "registry.json" },
  "videodigest": { root: "dev-examples/videodigest", registry: "registry.json" },
};
```

运行时由宿主按来源 ID 解析真实脚本路径。**安全边界不变**：来源 ID 与 root 映射由宿主维护（配置/CLI 层），registry 自身不允许指定任意文件系统目录；每个来源仍是独立的路径白名单根。

### 6.3 设计原则

- 这是**宿主级能力**（core/dispatch 层），不是 wx-article 的专属补丁——后续 videodigest 及其他沙盒毕业直接复用；
- 每个 package 管理自己的 workflow 与 registry；宿主统一加载组合；
- `wechat.ts` 默认值与 `wechat-service.ts` 生态生成改为按来源映射展开（或等价的多 `--source` 参数），P2 同批落地；
- demo workflow（translate / long-demo / write-demo）的处置在此阶段一并定案：归 mock fixtures、独立 demo registry 或删除（wx-p1 / wx-p2 是早期验证用，倾向删除）。

## 七、推荐执行计划（方案 B′，五段）

| 批次 | 内容 | 验收 |
|---|---|---|
| **P0**（core 脚本位置能力） | ① VM 注入 `scriptDir`（**canonicalPath 优先**，见 §5.1）② `canonicalWorkflowPath()` 父候选基准同步修复（§5.2）③ §5.5 六场景测试矩阵 + 单测 ④ core README DSL 清单补条目 | 单测绿（六场景全覆盖）；`pi-workflow validate` 对存量脚本零影响；**原有 workflow 零行为回归** |
| **P1**（试点脚本） | ① 创建 `packages/wx-article/` workspace package（package.json：`@pi-agentic-workflow/wx-article`、`private: true`、`version 0.1.0`、`type: module`）② 迁移一条**实际调用 Python 后端**的简单 workflow（建议 `idea_article_start.js`，draft_manager 后端链路短；~~v1 选的 `obsidian_note_create.js`~~ 主要消费注入的 Obsidian 能力，不是 scriptDir 的有效测试样本，弃用）③ `wechat_sticker_cards.js` 作复杂场景同批 | mock execution-success + sticker 三个场景 PASS；试点脚本在任何 cwd 下可跑通 |
| **P1.5**（架构决策，v2 新增，搬迁前置闸门） | ① §二唯一生产 Workflow 清单定稿（含旧 ID 兼容、demo 处置）② §六 Workflow Package Registry + 多脚本根映射设计定稿（宿主级）③ 更新 CLI 默认配置与 PM2 生成逻辑的实现方案评审 | 设计文档评审通过；**本关不过不进入 P2** |
| **P2**（Registry 与生产运行时改造） | ① 落地来源映射加载（core/dispatch）② 两份 registry 按唯一清单拆分落位 ③ `wechat.ts` 默认值 + `wechat-service.ts` 生态生成更新 ④ gateway 直调（market_analysis_store.py）改路径 ⑤ 单测 / skills / mock fixtures 引用更新 ⑥ image_gen npm 依赖挪包、根 package.json 瘦身（全仓 import 检查后）⑦ gitignore 配置（`.aws-article/` + `aws.env`）迁移方案执行 ⑧ 其余脚本改 scriptDir 写法 | **所有生产 workflow 正常启动**（pm2 起服横幅确认）；Gate B 全 11 场景 + 全量单测 |
| **P3**（正式搬迁与清理） | ① `git mv dev-examples/wx-article packages/wx-article`（**无 waiting/interrupted run 窗口执行**，journal 哈希约束）② gitignore 配置文件手工迁位 + 验证 ③ Windows 侧 pm2/ecosystem 核对 ④ `pm2 delete` + `start`（restart 不刷新 args）⑤ 真机抽检一条 obsidian-note-create ⑥ dev-examples README 回归纯沙盒声明、CLAUDE.md image_gen 例外登记路径更新 ⑦ 残留引用清理 | grep `dev-examples/wx-article` 仅剩 dev-docs 历史报告命中；**dev-examples 不再承担生产业务资产** |

> P2（P1.5 落地）属"Router/Registry/授权/执行器"面改动——Gate B mock 全量必须先行（CLAUDE.md 2026-10-27 纪律）。

## 八、三个易漏点（v2 新增）

1. **PM2 不能只改 ecosystem 文件**：`wechat.ts`（默认值定义）与 `wechat-service.ts`（`writeEcosystemConfig()` 生成绝对路径）两处必须同批改，否则下次 `service start` 重新生成旧路径；运行态切换需 `pm2 delete` + `start`（restart 不刷新 args）。
2. **gitignore 配置不随 `git mv` 走**：`.aws-article/`（config.json + presets）+ `aws.env` 是活配置（发布 workflow 默认读包内，README L44；README L20 另有一处"凭证在工作区根"的旧说法，迁移时一并核对统一）。流程：手动复制到新位置 → 发布 workflow 实测可用 → 保留旧位置至确认 → 清理；换机手动同步说明同批更新。
3. **依赖真正归属 package**：`@amaster.ai/pi-image-gen`、`@earendil-works/pi-ai` 挪进包 `dependencies`；从根移除前全仓 import 检查（确认其他应用代码无直接使用）。包声明带 `private: true`——本次是仓库内部能力治理，不发 npm。

## 九、风险与纪律

- **生产切换窗口**：pm2 实例迁移时 delete+start，期间微信消息进 inbox 幂等日志，重启后补处理（服务语义已保证，短暂下线可接受）；
- **迁移时刻的活跃 run**：脚本改动 → journal 哈希变化 → 中断 run 不可 resume；`pi-workflow list` 确认无 waiting/interrupted 再动手（P3 硬性前置）；
- **Windows 侧同步**：双机使用，脚本路径改动后 Windows 侧 pm2/ecosystem 同批核对（command() args 里路径统一 `/` 正斜杠写法，理论无差异，实测为准）；
- **验收门**：P1.5/P2 属"Router/Registry/授权/执行器"面改动——Gate B mock 全量先行（CLAUDE.md 2026-10-27 纪律）；
- **白名单不放宽**：scriptsRoot 多根化通过宿主来源映射实现，禁止把白名单根放宽到仓库根。

## 十、待定问题（实施前需定案）

1. **videodigest 是否同批**：290 文件同类"生产线"资产（生产 registry 1 条）；建议独立第二批，直接走 P1.5 定稿的来源映射机制接入（这正是该机制的价值验证），不阻塞 wx-article；
2. **demo workflow 处置**：`translate`（wx-p1）、`long-demo`（wx-p2）、`write-demo`（am-p0）为早期验证用，P1.5 一并定案：删除 / 归 mock fixtures / 独立 demo registry（倾向删除）；
3. **旧 ID 兼容**：`article-insert-images`（本地）vs `article-insert-images-meta`（生产）同脚本双 ID，唯一清单定基准 ID 与兼容策略；
4. **README 配置说明矛盾**：wx-article README L20（凭证在工作区根）与 L44（凭证在包内 `.aws-article/`）说法不一，P2 配置迁移时核实实际读取链路并统一文档。
