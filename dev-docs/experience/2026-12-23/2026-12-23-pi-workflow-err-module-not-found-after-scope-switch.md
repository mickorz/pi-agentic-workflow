# 全局 pi-workflow 报 ERR_MODULE_NOT_FOUND pi-adapter

## 问题现象（2026-12-23，Spine-AI-Generator 小绿书篇）

仓库根跑 `pi-workflow run packages/wx-article/scripts/wechat_sticker_cards.js ...` 直接崩：

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@pi-agentic-workflow/pi-adapter'
imported from E:\WorkProjects\pi-agentic-workflow\dist\cli\shared.js
```

## 排查过程

1. `node_modules/@pi-agentic-workflow/` 只有 5 个包，无 pi-adapter
2. `packages/pi-adapter/` 目录存在但**没有 package.json**（只剩 dist/src 残留物），npm workspaces 因此不链接它
3. git log：`301444b refactor(batch-b): pi-adapter/channel 切换 @mickorz registry 版本`——源码已从本地 workspace 包切到 npm 包 `@mickorz/pi-adapter`，根 package.json dependencies 里有 `@mickorz/pi-adapter ^0.1.0`

## 根因

**dist/ 是切包之前的旧构建**：里面 import 的还是旧 workspace 包名 `@pi-agentic-workflow/pi-adapter`；而新依赖是 `@mickorz/pi-adapter`。全局 pi-workflow 的 bin 符号链接指向仓库 dist/，旧 dist + 新 node_modules = 模块名对不上。

## 解决方案

仓库根按 manual-test 约定重跑（link 后 rebuild 自动生效，无需重新 link）：

```bash
npm ci && npm run build
```

构建完成后 dist 里 import 的是 @mickorz/pi-adapter，全局命令恢复。

## 预防/注意事项

- **切依赖包名 / 拉新代码后，全局 pi-workflow 报模块找不到，第一反应就是 rebuild，不是重装 node**——bin 链接是活的，指向 dist/ 本身
- `packages/<name>/` 目录存在不代表它还是 workspace 包：**没有 package.json 的目录 npm 不链接**（pi-adapter 是切换后留下的残留物）
- 同类历史坑：link 前必须先 build（manual-test 约定第 3 条），本条是它的变体（切包后必须重 ci + 重 build）
