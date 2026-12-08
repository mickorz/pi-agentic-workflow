/**
 * @pi-agentic-workflow/obsidian-extension —— Obsidian 领域能力（v3 第十一章：业务能力出 core）
 *
 * 三个 DSL 原语经 WorkflowCapabilityRegistry 注册进 core 宿主：
 *  - vaultResolve   读面（always）：Obsidian vault 逻辑引用确定性解析（零 LLM，Python 直调）
 *  - obsidian       读面（always）：ObsidianReader 只读面
 *  - obsidianWrite  写面（write）：capabilities 声明 + run authorized 双条件门
 *
 * 纯函数（vaultQueryRead / vaultQueryCanonicalize）供宿主非 DSL 场景直接复用。
 */

export { createObsidianCapabilityRegistry } from "./obsidian.js"
export type { ObsidianCapabilityOptions } from "./obsidian.js"
export {
  createObsidianReader,
  vaultQueryRead,
  vaultQuerySearch,
  vaultQueryCanonicalize,
  resolveVaultQueryScript,
  MAX_LIST_LIMIT,
  DEFAULT_VAULT_QUERY_TIMEOUT_MS,
  DEV_VAULT_QUERY_REL,
  VAULT_QUERY_ENV,
  validNotePath,
  type ObsidianReader,
  type ObsidianNoteItem,
  type ObsidianQueryOk,
  type ObsidianQueryFail,
  type ObsidianReadOk,
  type ObsidianCanonicalOk,
  type VaultQueryCallOptions,
  type VaultQueryScript,
} from "./obsidian-reader.js"
export { createObsidianWriter, MAX_CONTENT_BYTES, validWriteRel } from "./obsidian-writer.js"
export {
  vaultResolve,
  resolveVaultResolverScript,
  VAULT_RESOLVER_ENV,
  detectPython,
  DEFAULT_VAULT_RESOLVE_TIMEOUT_MS,
  DEV_VAULT_RESOLVER_REL,
  type VaultResolveResult,
  type VaultResolverCallOptions,
} from "./vault-resolver.js"
