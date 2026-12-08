# Workflow Package Registry 与多脚本根映射设计（P1.5 定稿，2026-12-08）

> 本文是《wx-article 包化可行性评估》v2 的 P1.5 架构决策产出：唯一生产 Workflow 清单定稿 + 宿主级多来源 registry 加载设计。P2 按本文实施，P3 物理搬迁前本文是唯一事实来源。

## 一、目标与非目标

**目标**

1. 解决"单一 scriptsRoot 无法覆盖 packages 与 dev-examples 并存"的缺口——**不放宽白名单到仓库根**；
2. 每个 workflow package 自管 registry（scriptPath 只写相对包根路径），宿主组合加载；
3. 来源 ID → root 映射只由宿主维护（代码级默认值），registry JSON 永远不能自声明文件系统目录（安全边界不变）；
4. 两份 registry（wx-article 本地 20 条 / am-p0 生产 25 条）按唯一清单拆分落位，消灭坏条目与双 ID。

**非目标**

- 不做 `--source` CLI 参数（YAGNI：生产走默认映射，测试走 legacy `--registry`，无第三场景）；
- 不动 mock 引擎链路（`--registry`+`--scripts` 单来源模式原样保留，Gate B 依赖它）；
- 不提取 videodigest 独立包（第二批，直接复用本机制接入）；
- 不处理 thirdparties/guizang-social-card-skill（SKILL_GZ 为仓库级依赖，是否随包化另行定案）。

## 二、唯一生产 Workflow 清单（26 条定稿）

合并基线：两侧都有 18 条（仅 3 条元数据差异：obsidian-outline/wechat-md-to-draft/article-image-generate 的 examples/argsSchema/keywords/name/description——本地为更新版，**以本地为准**；enabled 两侧全一致）；仅本地 2 条；仅生产 7 条。

### 来源 1：wx-article 包 registry（P2 落位 `dev-examples/wx-article/registry.json`，P3 随 git mv → `packages/wx-article/registry.json`）——22 条

scriptPath 一律相对包根（`scripts/...`，5 条 `wx-article/` 前缀条目规范化去前缀）：

| workflowId | scriptPath | enabled | 说明 |
|---|---|---|---|
| article-prepare | scripts/article_prepare.js | ✅ | 生产 |
| article-publish | scripts/article_publish.js | ✅ | 生产 |
| article-inspect | scripts/article_inspect.js | ❌ | |
| article-humanize | scripts/article_humanize.js | ❌ | 仅生产并入 |
| article-insert-images-meta | scripts/article_insert_images_meta.js | ❌ | 唯一 ID 定稿；本地同名脚本旧 ID `article-insert-images` 丢弃（两者历史均 disabled，无线上唤起记录，**零兼容代码**） |
| article-image-generate | scripts/article_image_generate.js | ✅ | 生产；元数据取本地新版 |
| article-image-prompts-convert | scripts/article_image_prompts_convert.js | ❌ | |
| market-analysis | scripts/market_analysis.js | ✅ | 仅生产并入 |
| obsidian-note-create | scripts/obsidian_note_create.js | ✅ | 生产 |
| obsidian-note-append | scripts/obsidian_note_append.js | ❌ | |
| obsidian-note-search | scripts/obsidian_note_search.js | ✅ | 生产 |
| obsidian-outline | scripts/obsidian_outline.js | ❌ | |
| wechat-md-to-draft | scripts/wechat_md_to_draft.js | ❌ | |
| idea-article-start | scripts/idea_article_start.js | ✅ | 生产 |
| idea-article-turn | scripts/idea_article_turn.js | ✅ | 生产 |
| idea-article-write | scripts/idea_article_write.js | ✅ | 生产；**修 am-p0 坏 scriptPath**（原 `scripts/idea_article_write.js` 在 scriptsRoot=dev-examples 下解析不到） |
| idea-article-status | scripts/idea_article_status.js | ✅ | 生产 |
| idea-article-handoff | scripts/idea_article_handoff.js | ✅ | 生产 |
| github-research | scripts/github_research.js | ✅ | 生产 |
| github-article | scripts/github_article.js | ✅ | 生产 |
| github-recommend | scripts/github_recommend.js | ✅ | 生产 |
| sticker-cards | scripts/wechat_sticker_cards.js | ✅ | 仅本地并入（小绿书线；生产启用与否是运维开关，不由本次定） |

### 来源 2：sandbox registry（`dev-examples/am-p0/registry.json` 瘦身）——4 条

scriptPath 相对 `dev-examples`（root 不变，语义与今日一致）：

| workflowId | scriptPath | enabled | 处置 |
|---|---|---|---|
| translate | wx-p1/translate.js | ✅ | demo 保留（**定案：留 sandbox 源即"独立 demo registry"方案**；删除是后续运维决策，另行走门） |
| long-demo | wx-p2/long-demo.js | ✅ | 同上 |
| write-demo | am-p0/write-demo.js | ✅ | 同上 |
| videodigest-extract | videodigest/scripts/videodigest_extract.js | ✅ | 生产；待 videodigest 独立包化后迁出（第二批） |

两来源 workflowId 零重叠，无跨源冲突。合计 26 条 = 原 20 + 25 去重（18 双侧 + 2 仅本地 + 6 仅生产 wx-article 系 + 4 sandbox 条）。

## 三、核心设计

### 3.1 数据结构

```ts
// src/dispatch/registry.ts（或独立 workflow-sources.ts）
/** 工作流来源（宿主级配置；registry JSON 不能自声明 root） */
export interface WorkflowSourceConfig {
  id: string;          // 来源标识（日志/横幅展示）
  root: string;        // 脚本白名单根（相对 cwd 或绝对路径，宿主解析）
  registry: string;    // registry 文件路径（绝对，或相对 root）
}

// src/contracts/wx.ts —— WorkflowRegistration 增两个可选字段
export interface WorkflowRegistration {
  // ...现有字段不变
  /** 来源根（loadFromSources 注入的绝对路径；文件内出现即被覆盖——白名单只归宿主管） */
  sourceRoot?: string;
  /** 来源标识（日志展示） */
  sourceId?: string;
}
```

### 3.2 加载：`WorkflowRegistry.loadFromSources(sources)`

```
for each source（按数组顺序）:
  rootAbs = path.resolve(source.root)
  regFile = path.isAbsolute(source.registry) ? source.registry : path.join(rootAbs, source.registry)
  entries = JSON.parse(read(regFile))
  for each entry:
    entry.sourceId = source.id            // 覆盖文件值（防 JSON 自声明）
    entry.sourceRoot = rootAbs            // 覆盖文件值（安全边界：白名单根只来自宿主配置）
    register(entry)                       // 复用现有校验：相对路径/无 ..//ID 唯一/argsSchema/riskLevel
  → 重复 ID（跨源/源内）由 register() 现有"重复注册"拒绝，计入 issues（先注册者胜）
```

### 3.3 调度解析：dispatcher 单行改动

```ts
// dispatcher.ts（原）
const scriptPath = path.resolve(this.deps.scriptsRoot, reg.scriptPath);
//（新）
const scriptPath = path.resolve(reg.sourceRoot ?? this.deps.scriptsRoot, reg.scriptPath);
```

- 多来源模式：所有条目带 sourceRoot → deps.scriptsRoot 退化为兜底（传 cwd）；
- legacy 单来源模式（`--registry`+`--scripts`，mock engine 在用）：条目无 sourceRoot → 行为与今日逐字节一致。

### 3.4 CLI 默认（wechat.ts）

```ts
// src/dispatch/workflow-sources.ts
export const DEFAULT_WORKFLOW_SOURCES: WorkflowSourceConfig[] = [
  { id: "wx-article", root: "dev-examples/wx-article", registry: "registry.json" }, // P3 git mv 后改 packages/wx-article
  { id: "sandbox",    root: "dev-examples",             registry: "am-p0/registry.json" },
];
export const WX_ARTICLE_ROOT = "dev-examples/wx-article"; // gateway 直调等单点引用（P3 同步翻）
```

wechat.ts 启动逻辑：

- **显式 `--registry`** → legacy 单来源模式（scriptsRoot 缺省 = registry 所在目录）——**语义不变**，mock engine/手动测试依赖它；
- **无 `--registry`**（生产缺省）→ `loadFromSources(DEFAULT_WORKFLOW_SOURCES)`；启动横幅改示来源构成（如 `registry=26 个流程（wx-article 22 + sandbox 4）`）。

### 3.5 PM2 生成（wechat-service.ts）

`writeEcosystemConfig()`：用户未显式传 `--registry`/`--scripts` 时**不再注入**默认绝对路径（旧行为注入 `<root>/dev-examples/am-p0/registry.json` + `<root>/dev-examples`）——服务进程 cwd=仓库根，多来源默认在进程内解析。显式传了则原样透传。存量配置自检（`flagValue(app.args, "--registry") ?? 默认`）同步改。

### 3.6 gateway 直调（wechat-app.ts）

`market_analysis_store.py` 的 execFile 路径从字面量改为 `path.join(WX_ARTICLE_ROOT, "scripts/market_analysis_store.py")`（P3 只翻常量，直调点零散改动一次收口）。它不经 VM，scriptDir 覆盖不到——本条就是评估文档 §5.4 的落地。

## 四、兼容与风险

| 项 | 结论 |
|---|---|
| mock engine（`--registry`+`--scripts`） | 零改动可用（legacy 分支原样保留） |
| 旧 ID `article-insert-images` | 丢弃（历史 disabled，无兼容代码）；唯一 ID = `article-insert-images-meta` |
| journal 哈希 | registry 改动不影响（哈希只含脚本内容）；但 P2 同批改写其余 18 个脚本 → **P2 部署同样要求无 waiting/interrupted run 窗口**（与 P3 同纪律，评估文档 §九） |
| 白名单安全 | 不放宽：每来源独立根；sourceRoot 只能由宿主注入，registry JSON 内同名字段被覆盖 |
| 路由面 | sandbox 4 条 enabled 原样保留；wx-article 22 条中唯一新增路由候选是 sticker-cards（keywords 特异：小绿书卡片/做成卡片，write 级必走审批）——有意纳入（小绿书线生产入口），其余 enabled 与两侧现状一致 |
| 双机 | Windows/Mac 均 cwd=仓库根起（pm2 cwd 锚定），相对 root 解析一致 |

## 五、P2 实施清单（按序）

1. `contracts/wx.ts`：WorkflowRegistration 增 `sourceRoot?/sourceId?`；
2. `dispatch/registry.ts`：`loadFromSources()` + 文件值覆盖语义；
3. `dispatch/dispatcher.ts`：单行解析改动；
4. `dispatch/workflow-sources.ts`（新）：DEFAULT_WORKFLOW_SOURCES + WX_ARTICLE_ROOT；
5. registry 拆分落位：wx-article registry 重写为 22 条（合并 + 前缀规范化 + 修 idea-article-write 坏路径）；am-p0 瘦身为 4 条；
6. `wechat.ts`：双模式加载 + 横幅；
7. `wechat-service.ts`：生成器与自检去默认注入；
8. `gateway/wechat-app.ts`：market_analysis_store.py 走常量；
9. 其余 18 个 wx-article 脚本改 scriptDir 写法（含 tests 引用面补 scriptPath）；
10. `@amaster.ai/pi-image-gen` + `@earendil-works/pi-ai` 依赖挪 packages/wx-article（先全仓 import 检查）；
11. 测试更新：obsidian-workflows 存量断言 20/25 → 22/4；新增 loadFromSources 单测（多源加载/重复 ID 拒绝/文件自声明 sourceRoot 被覆盖/legacy 模式回归）；
12. 验收：全量单测 + Gate B 全 11 场景 + pm2 delete+start 起服横幅确认。

## 六、验收门（P2 完成定义）

- 生产 26 条 workflow 全部可被路由命中且脚本路径可解析（横幅 + 逐条 smoke）；
- Gate B 11 场景全 PASS（mock engine legacy 模式不回归）；
- 全量单测与基线一致（既有 21 失败不计入）；
- pm2 服务 delete+start 后新配置生效（inbox 幂等兜底，短暂下线可接受）。

## 七、决策记录

| # | 决策 | 依据 |
|---|---|---|
| D1 | 来源映射只在宿主代码（DEFAULT_WORKFLOW_SOURCES），不做 CLI flag/外部配置文件 | YAGNI；生产=默认、测试=legacy flag 两场景已覆盖；改路径=改一行代码随 git 走 |
| D2 | registry JSON 不能自声明 sourceRoot（文件值一律覆盖） | 白名单语义：放宽到"registry 自带目录"等于任意目录加载 |
| D3 | demo 三条（translate/long-demo/write-demo）留 sandbox 源 enabled | 删除会改路由面且无测试护栏；评估文档"倾向删除"修正为"留源、后续独立运维决策" |
| D4 | 旧 ID article-insert-images 直接丢弃，零兼容代码 | 两历史条目均 disabled；无线上唤起证据 |
| D5 | 元数据冲突取本地（3 条） | 本地为更新版（examples/argsSchema/keywords 修订）；enabled 无冲突 |
| D6 | P2 期间 wx-article 源 root 指向 dev-examples/wx-article（尚未搬迁） | P2=逻辑改造、P3=物理搬迁分离；P3 只翻 DEFAULT_WORKFLOW_SOURCES/WX_ARTICLE_ROOT 两个常量 + git mv |
| D7 | videodigest-extract 留 sandbox 源 | 第二批包化直接走本机制，不阻塞 wx-article |
