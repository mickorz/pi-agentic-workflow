# videodigest 包化分类盘点（2026-12-09，先分类后搬迁）

> 承接 wx-article 包化（WXP P0-P3 已完成）的**第二批毕业**。本文只做分类盘点（对齐 `dev-docs/planning/completed/2026-12-08-wx-article包化可行性评估.md` §一/§二 的同款结构），搬迁执行待定案后另列批次。
> 机制已就绪：`DEFAULT_WORKFLOW_SOURCES` 加一条 source + git mv + registry 落位即可，core 零改动（WXP-P1.5 D7 决策）。

## 结论（先说答案）

**具备包化条件，且比 wx-article 干净一个量级**：单一 workflow、src/gateway/skills 零硬编码引用、adapter 无独立依赖。真正要决策的只有三件事：adapter（编译型子项目）的包内形态、WORK_ROOT（运行产物）的归属、migrate_flat_archive.py（一次性工具）的存废。

## 一、资产盘点（24 个 git 跟踪文件 + gitignored 产物）

| 资产 | 进包 | 说明 |
|---|---|---|
| `scripts/videodigest_extract.js`（DSL 脚本，注册的生产 workflow） | ✅ | **3 个 cwd 依赖常量**（ADAPTER_CLI / ARCHIVE_PY / WORK_ROOT 全是 `dev-examples/videodigest/...` 仓库相对路径）——搬迁前需改 scriptDir 写法（同 wx-article 16 脚本改造） |
| `scripts/archive_inspire.py`（归档后端） | ✅ | 生产链路；幂等/扁平归档（2026-11-10 定案格式） |
| `scripts/vd-cdp-grab.py`（CDP 抓取器） | ✅ | adapter 调用的页内抓取脚本（生产链路组件） |
| `scripts/migrate_flat_archive.py` | ⚠️ 待定（倾向删） | **一次性迁移工具**（2026-11-10 扁平化配套；历史迁移完成后使命已尽，删除 or 随包走待定案） |
| `adapter/`（src 13 + tests 4 + tsconfig + package.json） | ✅ | 编译型 TS 子项目（`video-extract-adapter`，private 无依赖，构建用仓库根工具链）；从 thirdparties/VideoDigest 移植的生产实现 |
| `adapter/dist/` | ❌ | 构建产物（gitignored，磁盘存在）；包化后 build 步骤保留（`tsc -p .`） |
| `registry.json`（1 条） | ✅ | 进包后成为包 registry（scriptPath `scripts/...` 相对包根，与来源映射天然吻合） |
| `README.md` | ✅ | 包说明 |
| `work/`（gitignored 运行产物） | ⚠️ 待定 | **与 wx-article 的关键差异**：运行产物落仓库内（包内 work/）。见待定问题 1 |
| **不进包**：`thirdparties/VideoDigest`（移植来源参考实现）、`dev-examples/am-p0/registry.json`（sandbox 源，条目迁出后仅剩 3 demo） | — | — |

## 二、引用面实测（迁移触点）

| 触点 | 数量 | 性质 |
|---|---|---|
| 脚本内硬编码 `dev-examples/videodigest` | 3 处（`videodigest_extract.js` 常量） | cwd 相对路径，改 scriptDir |
| `adapter/src/lib/cdp-grab.ts` | 1 处 | 注释级（与 vd-cdp-grab.py 的一致性说明） |
| `tests/unit/videodigest-archive.test.ts` | 3 处路径常量（SCRIPT/DSL/REGISTRY） | 补 scriptPath + 改路径（该文件的 2 个 archive 测试现为既有环境失败：python3 Store stub） |
| `am-p0/registry.json` | 1 条 videodigest-extract | sandbox 源条目 → 迁出后 am-p0 仅剩 translate/long-demo/write-demo 3 条 demo |
| src / gateway / .pi/skills | **零引用** | 远小于 wx-article（gateway 直调/skills 5+6 处全都没有） |
| dev-docs | ~若干 | 历史报告不改 |

## 三、registry 双份差异（合并基线）

am-p0 条目 vs 本地 `videodigest/registry.json`（同 ID 单条）：

| 字段 | am-p0（生产） | 本地 | 合并基线 |
|---|---|---|---|
| scriptPath | `videodigest/scripts/...`（相对 dev-examples） | `scripts/...`（相对包根） | 本地形式（来源映射天然吻合） |
| description | **新版**（"逐字稿排版归档…0-raw.md 扁平格式"） | 旧版（"AI 提炼"——已废弃语义） | **am-p0 为准**（与 wx-article D5 相反：这次生产侧是更新版） |
| examples | 2 条 | 3 条（多"把这个短视频转成文字存到灵感库"） | 取并集（本地 3 条） |

## 四、待定问题（需定案后才能列搬迁批次）

1. **WORK_ROOT 归属**：运行产物（音频/转写 JSON）现落包内 `work/`（gitignored）。选项 A：随包走（改动最小，gitignore 已盖，但"包=纯资产"里混运行产物）；选项 B：迁 vault/用户工作区（对齐 wx-article"产物不进包"语义，但要动 WORK_ROOT 语义与历史产物迁移）。**建议 A**——现状 gitignore 已解决脏树问题，语义纯度不值得为此加复杂度。
2. **migrate_flat_archive.py 存废**：一次性扁平化迁移（2026-11-10 配套）。**建议删**（迁移完成即退役），保守方案是随包走。
3. **adapter 的 workspace 形态**：进 `packages/videodigest/` 后自然落入根 workspaces glob（`packages/*`）；它 private 无依赖、构建用根工具链，workspace 化对 npm ci 无行为影响（无依赖可装）。**建议随包走，无需特殊处理**；dist 维持 gitignore + 保留 `tsc -p .` build 步骤（包化后与 image_gen 同为"包内可执行子项目"先例）。
4. **风险等级复核**：registry 条目 `riskLevel: "read-only"`——但归档会写 Obsidian 灵感区。wx-article 线同类（idea-article-*）也是 read-only + 无 capabilities 声明（写面走 python 子进程）。**建议维持现状**（与仓库既有约定一致），仅登记此复核项。

## 五、搬迁预案（定案后执行，预计单批完成）

比 wx-article 三批结构简单得多（机制全就绪，无 core 改动）：

1. ① `videodigest_extract.js` 3 常量改 scriptDir ② registry 合一落包（§三 基线）③ `git mv dev-examples/videodigest packages/videodigest` ④ `DEFAULT_WORKFLOW_SOURCES` 加 `{id: "videodigest", root: "packages/videodigest", registry: "registry.json"}` ⑤ am-p0 条目移除 ⑥ 测试路径 + adapter 注释更新 ⑦ 待定问题 1/2 落实；
2. 验收：`workflow-sources` 加载 27 条（22+4+1 合一即 23 包+3 demo……实际为 wx-article 22 + videodigest 1 + sandbox 3 = 26 总量不变，来源构成变为 3 源）；Gate B 全量；pm2 delete+start 横幅确认；全量单测基线对齐。
