---
name: wf-pkg-link
display_name: workflow 核心包链入目标项目
description: >-
  把本仓 @pi-agentic-workflow 的核心三包（core / storage-jsonl / pi-adapter：执行内核+持久化+Pi Agent 适配，
  即最小接入集）以 junction（Windows）/ symlink（Mac）链入目标项目的 packages/@pi-agentic-workflow/ 目录，
  本地联调迭代 workflow 执行内核，免 npm publish 循环。obsidian-extension / web-server 等可选宿主组件
  不进默认集，需要时 --packages 显式点名。含幂等建链、真实目录拒覆盖安全红线、workspaces 覆盖校验、
  只删自建链的 --unlink。Use when 用户要"把 workflow 包链到其他项目 / 本地联调 workflow-core /
  不发 npm 直接在别的项目用 core / 目标项目接入 workflow 做联调"。
description_zh: >-
  本仓 workflow 公开包 junction/symlink 链入目标项目 packages/ 下的本地联调工具：
  建链、幂等跳过、安全红线、workspaces 校验、安全移除。
---

# wf-pkg-link — workflow 核心包链入目标项目

确定性操作全部在 `scripts/link_packages.py`（纯标准库，Python 3.9 兼容），本 skill 只管流程编排与 WARN/FAIL 处置。

## 输入

| 输入 | 必填 | 说明 |
|---|---|---|
| 目标项目路径 | 是 | 项目根目录或其 `packages/` 目录均可，脚本自动识别 |
| 包集合 | 否 | 默认核心三包（最小接入集）：core / storage-jsonl / pi-adapter；`--packages` 覆盖，obsidian-extension、web-server 等可选组件按需点名 |

## 流程

1. **确认源包已构建**：脚本会对缺 dist 的包报 `[WARN] ...npm run build`；提前在本仓对应包目录跑 `npm run build` 可消除（一般根目录一次 `npm run build` 即全量覆盖）。
2. **预览（可选）**：`--dry-run` 只打印计划动作不写盘。
3. **建链**（Windows 用 `python`，Mac 用 `python3`）：

   ```bash
   python <skill目录>/scripts/link_packages.py --target <目标项目路径> [--packages core,storage-jsonl] [--dry-run]
   ```

   链落在 `<目标>/packages/@pi-agentic-workflow/<包名>`，与包名 import 说明符一致。
4. **处置 WARN/FAIL**：
   - `[WARN] 目标未配置 npm workspaces`——链入的包 npm 不识别，用相对路径 import（如 `packages/@pi-agentic-workflow/core/dist/index.js`）；若想 npm 识别，在目标根 package.json 加 `"workspaces": ["packages/@pi-agentic-workflow/*"]`（征得用户同意后可代改）。
   - `[WARN] workspaces 未覆盖`——在目标 workspaces 数组补 `"packages/@pi-agentic-workflow/*"`，然后目标根目录重跑 `npm install`。
   - `[FAIL] 源包目录不存在`——包名拼错或该包不在本仓。
   - `[FAIL] 目标位置已有真实文件/目录`——**安全红线，脚本拒动**，问用户如何处置，禁止 `rm -rf` 绕过。
   - `[FAIL] 已存在链但指向其他位置`——先确认那条链的来历再 `--unlink`。
5. **生效验证**：目标若配了 workspaces，目标根目录跑 `npm install` 让 node_modules 出链，再冒烟：
   `node -e "import('@pi-agentic-workflow/core').then(m=>console.log('ok',Object.keys(m).length))"`。
   无 workspaces 的目标直接相对路径 import 冒烟。
6. **汇报**：链清单 + WARN 处置结果 + 冒烟结论。

## 移除

```bash
python <skill目录>/scripts/link_packages.py --target <目标项目路径> --unlink
```

只删"指向本仓对应包"的链（先验 reparse 指向再删）；真实目录、指向其他位置的链一律 `[FAIL]` 拒删。删完目标如配了 workspaces 再跑一次 `npm install` 收敛 node_modules。

## 边界

- 只动 `<目标>/packages/@pi-agentic-workflow/` 这一个子树；不改本仓包代码；不改目标 package.json（workspaces 补丁需用户同意）；不发 npm、不装依赖包内容。
- 链是目录级引用：本仓 `npm run build` 后目标立即可见新 dist，无需重链。
- Windows junction 免管理员权限；跨本地盘符可用（网络盘不行）。

## 自测

```bash
python <skill目录>/scripts/link_packages_example.py
```

覆盖：建链/幂等 SKIP/dry-run 不写盘/真实目录拒覆盖/错误指向拒建拒删/安全 unlink/dist 缺失 WARN/glob 路径感知匹配/端到端 main()。30 断言全 PASS 为过。
