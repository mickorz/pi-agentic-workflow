/**
 * 工作流来源默认配置（P1.5 定案，2026-12-08）——宿主级多脚本根映射。
 *
 * 设计与决策记录见 dev-docs/design/2026-12-08/2026-12-08-workflow-package-registry设计.md：
 *  - 来源 ID → root 映射只归宿主代码（D1：不做 CLI flag/外部配置文件，YAGNI）；
 *  - registry JSON 不能自声明 sourceRoot（loadFromSources 强制覆盖，白名单不放宽）；
 *  - P2 期间 wx-article 尚在 dev-examples/wx-article（逻辑改造先行）；P3 git mv 后
 *    本文件两常量翻为 packages/wx-article 即完成物理搬迁的路径切换（D6）。
 *
 * WX_ARTICLE_ROOT 供不经 VM 的直调点（gateway market_analysis_store.py 等）统一引用，
 * 避免散落字面量在 P3 时多处同步（评估文档 §5.4）。
 */

/** wx-article 工作流包根（P3 物理搬迁后改 packages/wx-article） */
export const WX_ARTICLE_ROOT = "dev-examples/wx-article";

/** 生产缺省工作流来源（wechat start 无 --registry 时启用；显式 --registry 走 legacy 单来源模式） */
export const DEFAULT_WORKFLOW_SOURCES: Array<{ id: string; root: string; registry: string }> = [
  { id: "wx-article", root: WX_ARTICLE_ROOT, registry: "registry.json" },
  { id: "sandbox", root: "dev-examples", registry: "am-p0/registry.json" },
];
