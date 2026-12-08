/**
 * WorkflowCapabilities —— 脚本可用能力（DSL 原语之外的宿主扩展）注册缝
 *
 * v3 第十一章（Batch 1）：Obsidian 三原语（vaultResolve / obsidian / obsidianWrite）移出 core，
 * core 只提供通用注册面——宿主把领域原语注册进来，workflow-runtime 执行时按
 * `meta.capabilities` 声明 + 注册表 presence 决定是否注入 VM globals：
 *   - 注册了能力 A 且脚本 meta.capabilities 声明 A → 注入（obsidianWrite 类写面原语还要求 authorized）；
 *   - 脚本引用未注入的原语 → ReferenceError（与既有 obsidianWrite 行为一致：缺一即不注入）。
 *
 * 写面能力约定：capability 描述符可声明 `write: true`——该原语额外要求 run 经审批链 authorized
 * （对齐原 obsidian-write 的双条件门：capabilities 声明 + 运行级授权）。
 */

/** 单个能力的注入描述符 */
export interface WorkflowCapability {
  /** 注入 VM 的原语名（脚本内可见的标识符，如 obsidianWrite） */
  name: string;
  /** 注入的值（函数 / 对象）；执行时调用 */
  value: unknown;
  /** meta.capabilities 里声明的能力串（kebab-case，如 "obsidian-write"）；缺省 = name。
  原语名与能力串分属两个命名空间（camelCase 标识符 vs kebab 声明串），写面能力必填 */
  capability?: string;
  /** 写面能力：额外要求 run authorized（审批链授权）才注入 */
  write?: boolean;
  /** 无需 meta.capabilities 声明即注入（读面原语，对齐原 obsidian "全 workflow 可用"行为） */
  always?: boolean;
}

export class WorkflowCapabilityRegistry {
  private readonly capabilities = new Map<string, WorkflowCapability>();

  register(capability: WorkflowCapability): this {
    this.capabilities.set(capability.name, capability);
    return this;
  }

  registerAll(capabilities: WorkflowCapability[]): this {
    for (const c of capabilities) this.register(c);
    return this;
  }

  has(name: string): boolean {
    return this.capabilities.has(name);
  }

  /** 解析某次 run 应注入的 VM globals：
   *  always 原语直接注入；其余要求声明串 ∩ 注册 ∩（写面 → authorized）。
   *  声明匹配用 capability 串（缺省 name）——与 meta.capabilities 的 kebab 声明串比对，
   *  而非原语标识符名（obsidianWrite ≠ "obsidian-write"，2026-12-08 拆包回归修复） */
  resolveForScript(scriptCapabilities: readonly string[] | undefined, authorized: boolean): Record<string, unknown> {
    const declared = new Set(scriptCapabilities ?? []);
    const globals: Record<string, unknown> = {};
    for (const c of this.capabilities.values()) {
      if (!c.always && !declared.has(c.capability ?? c.name)) continue;
      if (c.write && !authorized) continue;
      globals[c.name] = c.value;
    }
    return globals;
  }
}
