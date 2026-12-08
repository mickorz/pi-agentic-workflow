# @pi-agentic-workflow/obsidian-extension

`@pi-agentic-workflow/core` 领域能力注册缝（`WorkflowCapabilityRegistry`）的 **Obsidian 实现**——三个 DSL 原语 + 宿主直调纯函数，把 workflow 脚本接到 Obsidian vault（读写走确定性 Python 脚本，零 LLM）。

core 不感知 Obsidian：依赖方向为**宿主 → obsidian-extension → core**。

## 三个 DSL 原语

经 `createObsidianCapabilityRegistry` 注册进宿主后，workflow 脚本内可见（行为与拆包前 core 内联版完全一致）：

| 原语 | 面 | 注入门 |
|---|---|---|
| `vaultResolve` | 读 | **always**（全 workflow 可用）：Obsidian 逻辑引用确定性解析（目录名/相对路径 → vault 内定位，跨设备免绝对路径） |
| `obsidian` | 读 | **always**：只读面 `obsidian.listNotes / search / read` |
| `obsidianWrite` | 写 | **双条件**：脚本 `meta.capabilities` 声明 `"obsidian-write"` **且** run 级 `authorized`（审批链授权，服务端传入，禁 args 传参判权）——缺一即不注入，脚本引用得 ReferenceError |

```js
// workflow 脚本内
export const meta = {
  name: "note_create",
  capabilities: ["obsidian-write"],   // 声明写能力
}
const dir = await vaultResolve("AI生图", { scope: "dir" })
const r = await obsidianWrite.createNote({ rel: "灵感/新想法/1-idea.md", content, operationId })
```

`obsidianWrite.createNote` 为 **O_EXCL 语义**（目标已存在即拒绝，绝不覆盖）；`appendNote` 追加（目标不存在即拒绝）。`operationId` 为幂等键——同键同内容重试幂等成功不重复写。

## 宿主直调纯函数（非 DSL 场景）

`vaultQueryRead` / `vaultQuerySearch` / `vaultQueryCanonicalize`（scope_aliases / file_aliases 锚定改写）、`vaultResolve`、`detectPython` —— 微信审批链预检 / 冲突探测直接复用，不经 workflow。

## 安装

```bash
npm install @pi-agentic-workflow/obsidian-extension
```

要求 Node >= 22 + 本机 `python3`（后端脚本执行器）。

## 最小接入

```ts
import { createWorkflowEngine } from "@pi-agentic-workflow/core"
import { createObsidianCapabilityRegistry } from "@pi-agentic-workflow/obsidian-extension"

const engine = createWorkflowEngine({
  baseDir: process.cwd(),
  capabilities: createObsidianCapabilityRegistry({ cwd: process.cwd() }),
  // runner / persistence / commandExecutor 由宿主注入（见 core README）
})
```

选项：`cwd`（vault 引用链解析基准）、`vaultRoot`（固定 vault，测试用）、`vaultResolverScriptPath` / `obsidianScriptPath`（脚本路径覆盖）、`env`（环境覆盖，缺省逐调用透传 `process.env`）、`timeoutMs`。

## 后端脚本与解析链

三个原语的执行体是 Python 脚本（仓库 `dev-examples/wx-article/scripts/draft_manager/` 下 `vault_query.py` / `vault_writer.py` / `vault_resolver.py`）。脚本定位三级链：

1. 构造选项 `scriptPath`（显式覆盖）
2. 环境变量 `PI_VAULT_QUERY_PATH` / `PI_VAULT_WRITER_PATH` / `PI_VAULT_RESOLVER_PATH`
3. cwd 相对开发位兜底（`dev-examples/...`）

vault 根解析：`--vault-root` 显式 > `OBSIDIAN_VAULT_ROOT` 环境变量 > config 发现链（`obsidian.config.json` 的 `vault_root`）。

## 安全契约

- rel 必须是 vault 相对 `.md` 路径：拒绝绝对路径、`..` / 隐藏段；内容 UTF-8 ≤ 1MB（`MAX_CONTENT_BYTES`）
- 内容经 **stdin** 传后端，不进 argv / 日志 / journal（日志只记 rel / status / digest 派生信息）
- 写面经审批链：`authorized` 是服务端信号（审批卡用户批准或 auto-approve 白名单的唯一入口）

## 参考

- 根仓库组合点：`src/pi-engine.ts`（`createPiWorkflowEngine` / `createPiRunApplicationService` 缺省注入本注册表）
- 注册缝契约：core 包 `WorkflowCapabilityRegistry`（`capability` 声明串与 `name` 原语名分属两个命名空间——坑见 `dev-docs/experience/拆包后obsidian能力链断注排查.md`）
- 测试：`tests/unit/obsidian-*.test.ts`（含 DSL 能力门正反向用例与微信保存灵感 E2E 全链路）

## License

MIT
