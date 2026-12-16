# ego-browser 截图通道整体故障，回落 chrome_devtools 完成采集

- 日期：2026-12-16
- 场景：sprite-style-transfer 小绿书篇 GitHub README 首屏/案例章节采集
- 关联：dev-docs/experience/2026-11-10/2026-11-10-sticker-graphic-page-ratio-font-cache.md（截图偶发超时）、xiaolvshu SKILL.md「README 首屏截图」节

## 问题现象

ego lite（ego-browser 0.6.4.33）的 `page.screenshot()` **对任何页面都失败**，报错恒定：

```
PageUnresponsiveError: Page pN (url) did not answer Page.captureScreenshot within 15000ms:
a main-frame navigation had started but not committed.
```

实测范围：
- GitHub 仓库首页与 blob 页（钉元素/全视口两种姿势）全失败
- `example.com` 朴素 `page.screenshot()` 也失败 → **与页面无关，是截图通道环境级故障**
- evaluate/goto/cdp（Emulation.setDeviceMetricsOverride）等其余 API 全部正常
- 重试 3 轮 × 每轮 3 次、dpr 1/2、先设视口后钉元素/先钉后设视口两种顺序（2026-12-09 PoC 已验证路径）均无效
- 同 TaskSpace 换 newPage 也失败；页面 Navigation 状态显示 URL 正常停驻

与 pitfalls #23/#24 记录的"截图偶发 captureScreenshot 超时，等 3~5s 重试即过"不同——本次是**恒定失败**，重试不可恢复。

## 排查过程

1. 按 pitfalls 先怀疑渲染忙（重试 3 次）→ 无效
2. 怀疑 GitHub Turbo 后台导航抢锁 → 换 blob 页 → 同样失败
3. 怀疑 dpr2 大位图 → 降 dpr1 + 对齐 2026-12-09 PoC 验证顺序 → 失败
4. 最小实验：example.com 直接截 → 失败 → 定性为环境级故障（浏览器实例 compositor/CDP 会话损坏）
5. 按 preference.md「浏览器通道优先级」回落：ego-browser 不可用 → chrome_devtools（chrome-use MCP）通道

## 根因

ego lite 浏览器实例的截图子系统损坏（具体层级未知：CDP target session 或 compositor）。
新开 TaskSpace/新 Page 均不恢复，指向实例级或版本级问题（0.6.4.33）。
未重启浏览器实例（用户纪律：不批量杀浏览器进程），直接通道回落绕过。

## 解决方案

chrome_devtools MCP 通道完整替代（页面操作 API 名称对照）：

| ego-browser | chrome_devtools |
|---|---|
| `page.goto` | `chrome_devtools_navigate_page` |
| `page.evaluate` | `chrome_devtools_evaluate_script` |
| 视口 resize | `chrome_devtools_resize_page`（正方形视口 1012x1012） |
| `page.screenshot({path})` | `chrome_devtools_take_screenshot`（filePath 限工作区根内，先落仓库 sandbox 再 cp 到 vault） |
| 钉元素法 | 同样用 evaluate 改样式：`article.markdown-body` fixed(0,0) 宽x宽正方形 + overflow hidden + 白底 |

chrome_devtools 通道注意：
1. **filePath 限制**：截图落盘路径必须在 workspace root 内（vault 路径被拒）→ 先落 `sandbox/<篇目>/` 再 `cp` 到 `_cards/assets/`
2. **页面选择**：`close_page` 后选中页会漂移，`navigate_page` 前确认 `[selected]` 的是目标页（本篇踩过：对 about:blank 执行 evaluate 报 null）
3. **偶发截图超时**：与 pitfalls #23 同款，重试即过（本篇第 3 次截图超时一次，重试成功）
4. **懒加载图未就绪就量偏移**：navigate 后 markdown-body innerText 就绪 ≠ 文档渲染完整——`scrollTo` 被钳制（scrollY 远小于目标）说明文档高度未稳定；先"滚到底→等 scrollHeight 连续两次一致"再量标题偏移，否则 crop 窗口系统性偏移（本篇首案例章节截图差 98px 即此因）

## 预防/注意事项

- ego-browser 截图失败时**先跑 example.com 朴素截图最小实验**区分"页面问题"vs"通道故障"，通道故障直接回落 chrome_devtools，不要在 ego 侧反复重试
- 通道回落不违反 preference.md 通道优先级——该偏好本就写明"chrome-use 不可用才回落替代"，此处是反向（ego 不可用回落 chrome-use MCP）
- ego lite 故障若持续，考虑 `ego-browser upgrade` 或重启 ego lite 应用（用户手动操作）
- chrome_devtools 采集后同样遵守 `page.close()`/还原样式纪律（blob 页样式 evaluate 还原；MCP 自留页无法关时确认非用户 Chrome 标签即可）
