# image-use 生图 E_LOGIN 排查：Windows 下 chrome-use 通道全链路修复（IMAGE_USE_CDP 补丁）

> 日期：2026-12-21 · 心动CEO AI游戏篇生图阶段
> 现象：relay 预检 [OK] 但 image-use 全部条目 E_LOGIN，用户确认 chatgpt.com 已登录，反复重试无效

## 问题现象

1. `preflight_relay.py` 输出 `[OK] relay 已连接`，但 batch/preview 的 image-gen 步骤全部失败，manifest 报 `E_LOGIN`
2. evidence_log 统一信息：`composer never appeared (likely a login wall — that Chrome isn't signed in to chatgpt.com)`
3. 用户日常 Chrome 手动新开标签访问 chatgpt.com **不跳登录页**，与报错矛盾

## 排查过程（关键分叉）

1. **curl 代理连通性**：`curl -x http://127.0.0.1:7897 https://chatgpt.com` 返回 200，排除网络
2. **chrome-use CLI 复现**：`chrome-use open https://chatgpt.com/` 后 eval，URL 是 `chatgpt.com/auth/login?next=%2F`——relay 开的标签确实落在登录墙
3. **image-use profile 检测**：auto 模式靠 `_detect_logged_in_profiles()` 扫 Chrome Cookies SQLite 找 `__Secure-next-auth.session-token`；调它发现 `_chrome_user_data_dirs()` 返回的全是 **macOS/Linux 路径模板**（`Library/Application Support/Google/Chrome`、`~/.config/google-chrome`），**没有任何 Windows 路径** → Windows 上永远检测不到已登录 profile → 永远回落 relay
4. **relay 标签为何没登录态**：relay（扩展）开的标签上下文与用户手动开的标签 cookie store 不同（用户手动开不跳登录、relay 开跳登录，同 Chrome 同 profile 复现稳定）
5. **尝试 `--profile Default`**：需先 `chrome-use daemon restart`（daemon 已跑时 `--profile` 被忽略）；重启后 open 仍跳登录页——launch/attach 到的上下文依然拿不到会话，死路
6. **cmd wrapper 方案失败**：PATH 前置 `chrome-use.cmd`（内部插 `--cdp`）让 image-use 的 shutil.which 命中——JS 里的引号经 **cmd.exe `%*` 转发被吃**，chrome-use eval 报 `SyntaxError: Unexpected end of input`（GatewayError 被 `_wait_composer` 静默吞掉，表现为 composer never appeared）
7. **换 ego lite 的登录态**（用户指认 chatgpt.com 登录在 ego-browser）：CDP 连接可行，但 image-use 调 chrome-use 无 `--cdp` 透传参数

## 根因（三个叠加）

1. **image-use 的 `_chrome_user_data_dirs()` 缺 Windows 路径**，auto profile 检测在 Windows 永远空手而归
2. **relay 隔离上下文拿不到用户 chatgpt.com 会话**，登录墙必现；且 `.cmd` wrapper 会毁掉含引号的 JS 参数，不能作为注入通道
3. 本机 **4317 端口落入 Windows 动态排除区间**（`netsh interface ipv4 show excludedportrange protocol=tcp`，4268-4367），pi-workflow web 起不来 `EACCES`，干扰 open_preview 判断

## 解决方案（最终形态）

1. **给 image-use 打最小补丁**：`_ab()` 函数开头读 `IMAGE_USE_CDP` 环境变量，非空则给所有 chrome-use 调用插入 `--cdp <url>`：

```python
cmd = [ab]
cdp = os.environ.get("IMAGE_USE_CDP", "").strip()
if cdp:
    cmd += ["--cdp", cdp]
```

   不设变量时行为与原版完全一致。补丁已提交进 `thirdparties/image-use/image-use`（本地快照，升级覆盖后需重打）。

2. **ego lite 带调试端口重启**：

```
taskkill //F //IM ego.exe //T   # ego lite 有常驻服务进程，优雅关闭无效，需强杀进程树
cmd /c start "" "C:\Program Files\Citro Labs\ego lite\Application\ego.exe" --remote-debugging-port=9223
```

3. **生图命令统一带环境变量**：

```
export IMAGE_USE_CDP="http://127.0.0.1:9223"
pi-workflow run packages/wx-article/scripts/article_image_generate.js ... （batch/preview 均带）
```

4. **pi-workflow web 换端口**：4317 被排除区间拦截时改 `pi-workflow.config.json` 的 `web.port`（本次用 4400），`open_preview.py` 自动读取；**服务必须 nohup + disown 跑**（裸 `&` 会随 bash 会话结束被杀）

## 预防/注意事项

- **验证 composer 真身**：`document.querySelector('#prompt-textarea')` 在新 chatgpt 前端会 false，复合选择器里 `form div.ProseMirror[contenteditable="true"]` 才是活路；诊断时分开测
- **E_LOGIN 三板斧顺序**：①curl 代理连通 ②chrome-use CLI open+eval 看 URL 是否跳 auth/login ③查 `_detect_logged_in_profiles()` 返回——空数组即 Windows 路径 bug 实锤，别再反复重试生成
- **pi-browser-use 的 Chrome 无代理**，X/chatgpt 等被墙站点截图用「系统 Chrome headless + `--proxy-server=127.0.0.1:7897` + `--virtual-time-budget=20000`」直出
- **pi-workflow 端口被排除区间拦截**：`netsh ... excludedportrange` 查区间，config 换端口即可，open_preview 跟随配置无需改代码
- **chrome-use session 记录污染**：报 "non-relay browser record but no running daemon" 时 `chrome-use session stop <name> --force` 清记录重开
- **上游机会**：`_chrome_user_data_dirs()` 补 Windows 路径（`%LOCALAPPDATA%\Google\Chrome\User Data`）可让 auto 检测在 Windows 恢复，值得给 image-use 上游提 PR
