# 拆包后 obsidian 能力链两处断点（obsidianWrite ReferenceError）

2026-12-08 拉取 workflow-core 拆包重构（Batch 0-4，d728cce→3e481ac）后发现。两处独立断点，
症状相同（workflow 内 `obsidianWrite is not defined` / run failed），根因不同。

## 问题现象

- `tests/unit/obsidian-writer.test.ts`「DSL 能力门：capabilities+authorized → obsidianWrite 注入可用」失败：`ReferenceError: obsidianWrite is not defined`（而"未注入"的两个反向用例全过——正反向不对称是关键线索）。
- `tests/unit/obsidian-e2e.test.ts` E2E §7.1/§7.2/auto-approve 三个用例失败：run 状态 `failed`（预期 `completed`），微信保存灵感全链路断。
- 拉取前同 commit（worktree 基线）跑同样测试：**4 个用例全过** → 判定为拉取引入的回归（worktree 基线对比法，见 [[单测套件挂起排查与worktree基线对比法]]）。

## 排查过程

1. 全量单测新旧对比：旧 512 测试 9 挂（本机既有），新 527 测试 13 挂——多出的 4 个即回归。
2. 失败堆栈定位到 `packages/core/src/runtime/workflow-runtime.ts` VM globals 注入处（L1294 `resolveForScript` 展开）。
3. E2E run failed → 找到 `obsidian_note_create.js`（脚本用 `obsidianWrite.createNote`）→ 沿 service 组装链查到 `RunApplicationService` 用的 engine 没接 capabilities。

## 根因（两处）

### 断点 1：`resolveForScript` 命名空间错位

`WorkflowCapability` 描述符只有 `name`（VM 原语名，如 `obsidianWrite`），门校验却是
`declared.has(c.name)`——拿原语名去匹配脚本 `meta.capabilities` 里的 **kebab 能力串**
`"obsidian-write"`。两个命名空间（camelCase 标识符 vs kebab 声明串）永远匹配不上 →
写面能力永远不注入。拆包前 core 内联实现是 `meta.capabilities.includes("obsidian-write")`
（对的就是 kebab 串），抽成通用注册表时把"声明串"和"原语名"合并成了一个字段。

### 断点 2：run-service 未接能力注册表

拆包前 `RunApplicationService` 用的 engine **内建** obsidian 三原语；拆包后 core 纯化
（领域能力一律宿主注册），`createPiWorkflowEngine`（根层）补了注册表，但
`packages/web-server` 的 `RunApplicationService` 直接 new 裸 `createWorkflowEngine`——
**微信 in-process 链（wechat.ts/route.ts）与 E2E 测试装配链都没人传 capabilities**。
worker 链没事（worker-main.ts 用的就是 createPiWorkflowEngine）——"web 工作台好、微信链挂"
的不对称由此而来。

## 解决方案

1. `WorkflowCapability` 增加 `capability?: string` 字段（meta.capabilities 声明串，缺省=name）；
   `resolveForScript` 改为 `declared.has(c.capability ?? c.name)`。
   `packages/obsidian-extension` 的写原语描述符补 `capability: "obsidian-write"`。
2. `ServiceConfig` 增加 `capabilities?: WorkflowCapabilityRegistry` 透传给 engine；
   根层 `src/pi-engine.ts` 新增 `createPiRunApplicationService` 工厂（与
   `createPiWorkflowEngine` 同语义：缺省注入 obsidian 注册表）；wechat.ts / route.ts
   换用该工厂；E2E 测试也换用（顺带让 E2E 真正覆盖生产组合链）。

修复后 obsidian-writer/e2e 29/29 全过，全量 527 测试恢复到"旧 9 挂（本机既有）"基线；
WX-MOCK Gate B 11 场景全过。

## 预防/注意事项

- **通用化抽象时保留两个命名空间**：把特判逻辑抽成通用注册表时，逐字段对照原判定的
  "键"是什么（这里：门匹配键是 kebab 声明串，不是注入标识符）。典型信号：**正反用例
  不对称**（"不该注入"全过、"该注入"全挂）。
- **拆包 = 所有组合点重验**：内建能力改宿主注入后，列出原来隐式依赖它的全部装配链
  （engine 直用、run-service 组装、worker、CLI 入口、测试装配），逐个确认有人注入。
  修复模式：根层出带默认注入的工厂（对齐拆包前行为），组合点统一走工厂。
- 排查利器：worktree 基线对比法区分"拉取引入"与"本机既有"；E2E 挂时先看 run 的
  events/manifest 与服务日志（本次 run failed 的根因在服务组装层，不在 workflow 脚本）。
