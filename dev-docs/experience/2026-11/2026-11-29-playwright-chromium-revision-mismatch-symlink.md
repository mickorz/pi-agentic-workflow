# playwright chromium 版本不匹配：下载卡死时用相邻版本符号链接兜底（2026-11-29）

## 问题现象

Mac 上跑小绿书渲染链路（`thirdparties/guizang-social-card-skill` 的 render.mjs），`npx playwright install chromium` 下载
chrome-mac-arm64.zip（169MB）卡在 10% 半小时不动（CDN 慢/被限速），渲染链路报：
`Executable doesn't exist at ~/Library/Caches/ms-playwright/chromium_headless_shell-1223/...`。

本机缓存里已有其他项目装的 `chromium-1248` 与 `chromium_headless_shell-1248`（版本号 = playwright 内部 browser revision，
不同项目的 playwright 版本要求的 revision 不同）。

## 根因

guizang 的 package-lock 锁定的 playwright 要求 revision 1223；本机只有 1248。playwright 启动时按精确 revision
路径找可执行文件，找不到即报错，不会自动回落到相邻已装版本。

## 解决方案

把相邻版本符号链接成要求的版本号（两个目录都要链）：

```bash
cd ~/Library/Caches/ms-playwright
ln -sfn chromium-1248 chromium-1223
ln -sfn chromium_headless_shell-1248 chromium_headless_shell-1223
```

验证：

```bash
cd thirdparties/guizang-social-card-skill
node -e "const {chromium}=require('playwright');chromium.launch({headless:true}).then(b=>{console.log('OK');return b.close()})"
```

1248 与 1223 都是 Chrome for Testing 近版本，launch/screenshot API 完全兼容，实测渲染正常。

## 注意事项

- 只做启动类基本操作（截图/PDF）时版本极近可链；若用到新版本才有的协议能力需真装对应版本
- 这是逃生口，网络恢复后仍建议 `npx playwright install chromium` 补装正版本（符号链接不影响后续安装，
  playwright 会写真实目录替换链接）
- Windows 同理：`%USERPROFILE%\AppData\Local\ms-playwright` 下做 directory junction（`mklink /J`）
- 关联：字体内嵌预置走 `.pi/skills/xiaolvshu/scripts/preflight_fonts.py`（pitfalls #20），渲染环境自检
  （npm install + chromium 可启动）应在跑 workflow 前做，避免 RENDER_BLOCKED 中断
