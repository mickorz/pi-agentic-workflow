#!/usr/bin/env python3
"""gzh-preview 工作台免粘贴打开器（G.5 排版审阅用）。

代替"给用户 URL+token 让他手贴 TokenGate"：驱动浏览器开标签页 → 写入
localStorage token → 跳转目标页，用户只需看已经登录的页面。

通道（2026-12-21 定案）：
  1. 默认走 ego-browser（ego lite，用户登录态浏览器）：`ego-browser nodejs`
     跑一段 Node 脚本完成 origin→localStorage→target 三步，官方 API、
     不依赖 relay/CDP 手搭；Page 以 finish({keep}) 留给用户。
  2. 回落 chrome-use relay：ego-browser CLI 不可用时走原通道（用户 Chrome）；
     设 GZH_PREVIEW_CDP 环境变量可给 chrome-use 调用插 --cdp 桥接 ego lite。

前置：token 读取 pi-workflow.config.json 的 web.token（固定 token，gitignore）。

输出契约：[OK] / [FAIL] 行 + 指引；exit 0=成功，1=失败。
用法:
    python3 open_preview.py                          # 打开工作台首页
    python3 open_preview.py --dir <文章目录绝对路径>   # 直接进指定文章预览
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

CHROME_USE_CANDIDATES = ("chrome-use", "agent-browser", "agent-browser-stealth", "abs")
EGO_CANDIDATES = ("ego-browser",)
TOKEN_KEY = "pi-workflow-web.token"  # 与 web/src/api/auth.ts TOKEN_KEY 保持一致
TIMEOUT_SECONDS = 90


def find_binary(candidates):
    for name in candidates:
        path = shutil.which(name)
        if path:
            return path
    return None


def load_config(repo_root):
    path = os.path.join(repo_root, "pi-workflow.config.json")
    if not os.path.exists(path):
        return None, path
    with open(path, encoding="utf-8") as f:
        cfg = json.load(f)
    web = cfg.get("web") or {}
    return web, path


def open_via_ego(origin, target, token):
    """ego-browser nodejs 官方通道：一个脚本完成 origin→token→target。

    返回 (ok, 摘要信息)。Page finish({keep}) 留给用户看。
    """
    binary = find_binary(EGO_CANDIDATES)
    if binary is None:
        return False, "ego-browser CLI 不在 PATH"
    # 唯一空间名：不复用旧空间，避免上次异常退出留下的死标签引用（dispatchCdpSendError）
    space_name = "gzh-preview-open-%d" % int(time.time())
    script = f"""
const ORIGIN = {json.dumps(origin)};
const TARGET = {json.dumps(target)};
const task = await createTaskSpace({json.dumps(space_name)});
const page = await task.newPage();
await page.goto(ORIGIN);
console.log("S1_GOTO_ORIGIN_OK");
await page.evaluate((t) => localStorage.setItem({json.dumps(TOKEN_KEY)}, t), {json.dumps(token)});
console.log("S2_TOKEN_OK");
await page.goto(TARGET);
console.log("S3_GOTO_TARGET_OK");
// 工具栏出现与否不作硬依赖（列表页无编辑工具栏）；核心诉求是开页+注入 token
await page.waitForSelector(".gzh-toolbar", {{ timeout: 15000 }}).catch(() => {{}});
console.log("OPENED " + page.url());
await task.finish({{ keep: ["p1"] }});
"""
    fd, path = tempfile.mkstemp(suffix=".mjs")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(script)
    try:
        # 实测：python subprocess input=/文件 import 两种方式都会触发 ego 0.6.5.39 的
        # dispatchCdpSendError（命令被派发到已结束空间）；唯一稳定通道是 bash stdin
        # 重定向（git-bash 环境约定，见 SKILL.md G.5）
        posix_path = path.replace("\\", "/")
        if path.startswith("C:") or path.startswith("c:"):
            posix_path = "/c/" + posix_path[3:]
        git_bash = None
        for cand in ("C:\\Program Files\\Git\\bin\\bash.exe", "C:\\Program Files\\Git\\usr\\bin\\bash.exe"):
            if os.path.exists(cand):
                git_bash = cand
                break
        if git_bash is None:
            return False, "git bash 不存在（ego-browser 通道需要 git bash 的 stdin 重定向）"
        proc = subprocess.run(
            [git_bash, "-c", 'ego-browser nodejs < "%s"' % posix_path],
            capture_output=True,
            timeout=TIMEOUT_SECONDS,
        )
    finally:
        os.unlink(path)
    out = (proc.stdout or b"").decode("utf-8", "replace")
    err = (proc.stderr or b"").decode("utf-8", "replace")
    # ego-browser 的 console.log 输出走 stderr；OPENED 判定查合并流
    if proc.returncode != 0 or "OPENED" not in (out + err):
        return False, (out[-200:] + err)[:700]
    return True, "ego lite（ego-browser nodejs，Page 已留给用户）"


def open_via_chrome_use(origin, target, token):
    """回落通道：chrome-use（relay 或 GZH_PREVIEW_CDP 桥接 ego lite）。"""
    binary = find_binary(CHROME_USE_CANDIDATES)
    if binary is None:
        return False, "chrome-use CLI 不在 PATH（也没有旧名 agent-browser 等别名）"
    cdp = os.environ.get("GZH_PREVIEW_CDP", "").strip()
    prefix = ["--cdp", cdp] if cdp else []
    steps = [
        ["open", origin],
        ["eval", "localStorage.setItem('%s', %s); 'set'" % (TOKEN_KEY, json.dumps(token))],
        ["open", target],
    ]
    for argv in steps:
        try:
            proc = subprocess.run(
                [binary] + prefix + argv, capture_output=True, text=True, timeout=TIMEOUT_SECONDS
            )
        except subprocess.TimeoutExpired:
            return False, "chrome-use %s 超时（%ds）" % (argv[0], TIMEOUT_SECONDS)
        if proc.returncode != 0:
            return False, (
                "chrome-use %s 失败（exit %d）\n%s\n%s"
                % (argv[0], proc.returncode, (proc.stdout or "")[-400:], (proc.stderr or "")[-400:])
            )
    return True, "ego lite CDP" if cdp else "Chrome relay"


def main():
    parser = argparse.ArgumentParser(description="免粘贴打开 gzh-preview 工作台")
    parser.add_argument("--dir", default=None, help="文章目录绝对路径（直接进该文章预览）")
    args = parser.parse_args()

    repo_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    web, cfg_path = load_config(repo_root)
    if not web or not web.get("token"):
        print("[FAIL] 未读到 pi-workflow.config.json 的 web.token（固定 token 未配置）")
        print("指引：写入 {\"web\": {\"host\": \"127.0.0.1\", \"port\": 4317, \"token\": \"<高熵随机串>\"} 后重试")
        return 1
    host = web.get("host", "127.0.0.1")
    port = int(web.get("port", 4317))
    token = web["token"]

    # 服务存活检查（免 token 的 health 端点）
    try:
        with urllib.request.urlopen("http://%s:%d/api/health" % (host, port), timeout=3) as resp:
            if resp.status != 200:
                raise OSError("status %d" % resp.status)
    except Exception as exc:  # noqa: BLE001
        print("[FAIL] web 服务不可达 http://%s:%d/api/health（%s）" % (host, port, exc))
        print("指引：先启动 pi-workflow web 再重试（nohup pi-workflow web --port <port> & disown）")
        return 1

    # gzh-preview 路由可达性预检（旧 dist 未重建时路由不注册，会落到 JSON 404 兜底页）
    try:
        req = urllib.request.Request("http://%s:%d/gzh-preview" % (host, port), headers={"Authorization": "Bearer " + token})
        with urllib.request.urlopen(req, timeout=3) as resp:
            body = resp.read(64)
            if resp.status != 200 or b"<" not in body:
                raise OSError("非 HTML 响应")
    except Exception as exc:  # noqa: BLE001
        print("[FAIL] /gzh-preview 不可达或未注册（%s）" % exc)
        print("指引：仓库拉取新代码后需先 npm run build && (cd web && npm run build) 再重启 pi-workflow web")
        return 1

    origin = "http://%s:%d/" % (host, port)
    target = "http://%s:%d/gzh-preview" % (host, port)
    if args.dir:
        from urllib.parse import quote
        target += "?dir=" + quote(args.dir, safe="")

    ok, detail = open_via_chrome_use(origin, target, token)
    if ok:
        cdp = os.environ.get("GZH_PREVIEW_CDP", "").strip()
        print("[OK] 已打开（token 已注入，无需粘贴，通道=%s）: %s" % (detail, target))
        if cdp:
            print("提醒：ego 里这个工作台标签页别关，关了空间会被接管，后续导出要重新打开")
        return 0
    print("[WARN] chrome-use 通道失败（%s），尝试 ego-browser nodejs 官方 API（实验性）" % detail)
    ok, detail = open_via_ego(origin, target, token)
    if not ok:
        # ego 空间可能被用户接管/关闭（硬停）；换新空间名自动重试一次
        time.sleep(2)
        ok, retry_detail = open_via_ego(origin, target, token)
        if ok:
            print("[OK] 已在 ego lite 打开（ego-browser nodejs 重试成功）: " + target)
            return 0
        print("[FAIL] 两通道均失败：%s / nodejs 重试：%s" % (detail, retry_detail))
        print("指引：确认 ego lite 在跑（带 9223 调试端口更佳）或 Chrome 开着且 relay 扩展在线；不要为此杀浏览器")
        return 1
    print("[OK] 已在 ego lite 打开（ego-browser nodejs）: " + target)
    return 0
    ok, detail = open_via_chrome_use(origin, target, token)
    if ok:
        print("[OK] 已打开（token 已注入，无需粘贴，通道=%s）: %s" % (detail, target))
        return 0
    print("[FAIL] %s" % detail)
    print("指引：确认浏览器在跑（ego lite 或 Chrome）； relay 通道需 Chrome 开着且扩展在线（preflight_relay.py 预检）；不要为此杀浏览器")
    return 1


if __name__ == "__main__":
    sys.exit(main())
