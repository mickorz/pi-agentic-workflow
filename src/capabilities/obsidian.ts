/**
 * Obsidian 能力注册（v3 第十一章 Batch 1：obsidian 三件移出 core）
 *
 * 宿主（pi-agentic-workflow 根层）把三个领域原语注册进 WorkflowCapabilityRegistry，
 * workflow 脚本的可见行为与移出前完全一致：
 *   - obsidian        读面，always（全 workflow 可用，无 capabilities 声明要求）
 *   - vaultResolve    读面，always（同上；原实现无声明门）
 *   - obsidianWrite   写面（write:true）：meta.capabilities 声明 "obsidian-write" + run authorized 双条件
 *
 * core（workflow-runtime）不再 import 本文件——依赖方向：根层 → obsidian-extension → core。
 */

import { WorkflowCapabilityRegistry } from "../runtime/capabilities.js";
import { createObsidianReader, vaultQueryRead, vaultQueryCanonicalize } from "../runtime/obsidian-reader.js";
import { createObsidianWriter } from "../runtime/obsidian-writer.js";
import { vaultResolve as callVaultResolver } from "../runtime/vault-resolver.js";
import type { VaultResolveResult } from "../runtime/vault-resolver.js";

export interface ObsidianCapabilityOptions {
  /** run 的 cwd（原语内部用它解析 vault 引用链） */
  cwd: string;
  /** vault 根目录（vault_resolver.py / obsidian reader/writer 的 --vault-root；测试注入固定 vault 用） */
  vaultRoot?: string;
  /** vault-resolver 脚本路径覆盖（缺省 env 注入链，见 vault-resolver.ts） */
  vaultResolverScriptPath?: string;
  /** 注入链环境变量覆盖（对齐原 WorkflowRunOptions.vaultResolver.env；缺省透传 process.env） */
  env?: NodeJS.ProcessEnv;
  /** obsidian reader/writer 脚本路径覆盖 */
  obsidianScriptPath?: string;
  timeoutMs?: number;
}

/** 构建注册了 obsidian 三原语的注册表（pi-engine / worker 组合点调用） */
export function createObsidianCapabilityRegistry(options: ObsidianCapabilityOptions): WorkflowCapabilityRegistry {
  const extra = {
    ...(options.vaultRoot ? { vaultRoot: options.vaultRoot } : {}),
    ...(options.vaultResolverScriptPath ? { scriptPath: options.vaultResolverScriptPath } : {}),
    ...(options.env ? { env: options.env } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  };
  const obsidianExtra = {
    ...(options.vaultRoot ? { vaultRoot: options.vaultRoot } : {}),
    ...(options.obsidianScriptPath ? { scriptPath: options.obsidianScriptPath } : {}),
    ...(options.env ? { env: options.env } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  };
  return new WorkflowCapabilityRegistry().registerAll([
    {
      name: "vaultResolve",
      // 原 core 内联实现等价迁移：参数校验 + cwd/env 注入链
      value: (
        ref: string,
        opts: { scope?: string; want?: "dir" | "file" | "article" | "any" } = {},
      ): Promise<VaultResolveResult> => {
        if (opts === null || typeof opts !== "object") {
          return Promise.resolve({ ok: false, issues: ["vaultResolve(ref, options?) 第二参需为对象 { scope?, want? }"] });
        }
        return callVaultResolver(ref, { ...opts, cwd: options.cwd, ...extra });
      },
      always: true,
    },
    {
      name: "obsidian",
      value: createObsidianReader({ ...obsidianExtra, cwd: options.cwd }),
      always: true,
    },
    {
      name: "obsidianWrite",
      value: createObsidianWriter({ ...obsidianExtra, cwd: options.cwd }),
      write: true,
    },
  ]);
}

// agent-host（微信线宿主）直接复用的纯函数原样转出口——行为不变
export { vaultQueryRead, vaultQueryCanonicalize };
