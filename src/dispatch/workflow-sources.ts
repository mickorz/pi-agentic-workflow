/**
 * 工作流来源默认配置（P1.5 定案，2026-12-08；P3 已翻包路径）——宿主级多脚本根映射。
 *
 * 设计与决策记录见 dev-docs/design/2026-12-08/2026-12-08-workflow-package-registry设计.md。
 */

/** wx-article 工作流包根（P3 2026-12-08 已 git mv 到 packages/wx-article） */
export const WX_ARTICLE_ROOT = "packages/wx-article";

/** 生产缺省工作流来源（wechat start 无 --registry 时启用；显式 --registry 走 legacy 单来源模式） */
export const DEFAULT_WORKFLOW_SOURCES: Array<{ id: string; root: string; registry: string }> = [
  { id: "wx-article", root: WX_ARTICLE_ROOT, registry: "registry.json" },
  { id: "videodigest", root: "packages/videodigest", registry: "registry.json" },
  { id: "sandbox", root: "dev-examples", registry: "am-p0/registry.json" },
];
