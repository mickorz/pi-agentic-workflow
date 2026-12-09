# sandbox/ —— 开发期沙盒

约定（接替 2026-12-09 退役的 dev-examples/，语义不变）：

1. 一主题一子目录，kebab-case；**不对读者负责**，内容可随时失效或删除。
2. 不进根 README 宣传、不被正式文档（docs/）引用。
3. 运行产物一律 gitignore 不提交（子目录内自建 `.gitignore` 或由根 `.gitignore` 按主题覆盖）。
4. 毕业路径：验证通过 → 生产领域能力入 `packages/`，工具入 `tools/`，验收工具入 `manual-test/`
   → 必要时在 `docs/` 落地读者向文档 → 删除沙盒里对应目录。
5. 退役方案与历史：`dev-docs/planning/2026-12-09/2026-12-09-dev-examples退役分类方案.md`。
