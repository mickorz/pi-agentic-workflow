#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""fgui-image-mcp 远程生图客户端（标准库实现，零第三方依赖）。

来源：xc-spec-clarify 仓库 fgui_art_generator 的 tools/mcp_client.py（httpx 版），
按本仓「脚本一律 Python 标准库」约定用 urllib 重写，协议行为保持一致：

1. initialize 握手与会话保持（mcp-session-id 回带）；
2. upload_image: 本地图片 Base64 上传，换取远程存储 path；
3. generate_image: img2img 图生图任务（gemini-3-pro-image / 16:9 / 2K），返回 task_id；
4. poll_task_result: 轮询任务（间隔 3s，超时 300s），返回图片 URL 并可自动下载；
5. remove_background: 高精度去底（VITMatte），下载透明 PNG。

调用流程图：

 CLI 子命令
   ├─> load_config()          读环境变量 + 同目录 secure.env（token/url）
   ├─> RemoteMcpClient()
   │     ├─> initialize()     POST initialize -> 回带 mcp-session-id
   │     │                    POST notifications/initialized（失败忽略）
   │     └─> call_tool()      POST tools/call -> 解析 SSE/JSON -> json.loads(content[0].text)
   ├─> upload -> generate -> poll -> download   （generate 子命令一条龙）
   └─> remove_background -> download            （cutout 子命令）

密钥：FGUI_MCP_TOKEN / FGUI_MCP_URL 优先读环境变量，否则读脚本同目录 secure.env；
secure.env 不入 git。两者都没有时直接报错退出，不做任何明文兜底。

输出契约：[OK] / [FAIL] / [WAIT] 文本前缀，供 agent 与下游脚本断言。
"""
from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
import sys
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

# ---- 默认配置（可用 secure.env / 环境变量覆盖）----
DEFAULT_MCP_URL = "https://external.xk-devops.com/art-test/mcp/"

# 生图固定参数：与 FGUI 版面几何绑定，不要乱改（详见 SKILL.md）
DEFAULT_MODEL = "gemini-3-pro-image"
DEFAULT_ASPECT = "16:9"
DEFAULT_SIZE = "2K"

# 轮询与去底默认值
POLL_INTERVAL_SEC = 3.0
POLL_TIMEOUT_SEC = 300
CUTOUT_TIMEOUT_SEC = 180

# 成功状态词集合（远程服务返回口径不统一，全量兼容）
SUCCESS_STATUS = ("success", "succeeded", "completed", "done", "finished")
FAIL_STATUS = ("failed", "error", "cancelled")

SCRIPT_DIR = Path(__file__).resolve().parent
SECURE_ENV_PATH = SCRIPT_DIR.parent / "secure.env"


class MissingTokenError(RuntimeError):
    """缺 FGUI_MCP_TOKEN 时抛出，CLI 映射为退出码 2。"""


def load_secure_env(path: Optional[Path] = None) -> Dict[str, str]:
    """读取 secure.env（KEY=VALUE 每行一条，# 开头为注释），不覆盖已有环境变量。

    path 缺省时读模块级 SECURE_ENV_PATH（函数体内取值，保证可测试性）。
    """
    if path is None:
        path = SECURE_ENV_PATH
    values: Dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        values[key.strip()] = val.strip().strip("'\"")
    return values


def load_config() -> Dict[str, str]:
    """组装最终配置：环境变量优先，secure.env 兜底；缺 token 直接退出。"""
    env = load_secure_env()
    url = os.environ.get("FGUI_MCP_URL") or env.get("FGUI_MCP_URL") or DEFAULT_MCP_URL
    token = os.environ.get("FGUI_MCP_TOKEN") or env.get("FGUI_MCP_TOKEN")
    if not token:
        raise MissingTokenError(
            "未找到 FGUI_MCP_TOKEN：请设置环境变量或在 "
            f"{SECURE_ENV_PATH} 写入 FGUI_MCP_TOKEN=<token>（该文件不入 git）"
        )
    return {"url": url, "token": token}


class RemoteMcpClient:
    """MCP over HTTP（JSON-RPC 2.0 单端点 POST）客户端，标准库实现。"""

    def __init__(self, endpoint_url: str, token: str, timeout: float = 60.0):
        self.endpoint_url = endpoint_url
        self.token = token
        self.timeout = timeout
        self._msg_id = 0
        self._session_id: Optional[str] = None

    # ---- HTTP 底座 ----

    def _post(self, payload: Dict[str, Any], timeout: Optional[float] = None):
        """POST JSON-RPC，返回 (解析后的 body, 响应头对象)。"""
        headers = {
            "Authorization": f"Bearer {self.token}",
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
        }
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        req = urllib.request.Request(
            self.endpoint_url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout or self.timeout) as resp:
            raw = resp.read()
            ctype = resp.headers.get("content-type", "")
            return self._parse_body(raw, ctype), resp.headers

    @staticmethod
    def _parse_body(raw: bytes, ctype: str) -> dict:
        """兼容两种响应：普通 JSON；SSE（取最后一条 data: 行）。"""
        text = raw.decode("utf-8", errors="replace")
        if "text/event-stream" in ctype:
            last = None
            for line in text.splitlines():
                line = line.strip()
                if line.startswith("data:"):
                    payload = line[5:].strip()
                    if payload:
                        last = payload
            if last is None:
                raise RuntimeError(f"SSE 响应中无 data 行: {text[:200]}")
            return json.loads(last)
        return json.loads(text)

    def _get(self, url: str, timeout: float = 120.0) -> bytes:
        """带鉴权下载（图片 URL 也要求 Bearer 头）。

        远程返回的图片 URL 可能含中文文件名，http.client 请求行只接受 ASCII，
        需先 percent-encode（httpx 会自动做，urllib 必须手动）。
        """
        safe_url = urllib.parse.quote(url, safe=":/?&=#+%@!,$;*()[]~-._")
        req = urllib.request.Request(safe_url, headers={"Authorization": f"Bearer {self.token}"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()

    # ---- MCP 会话 ----

    def initialize(self) -> None:
        """握手并保持会话；notifications/initialized 失败不阻断。"""
        payload = {
            "jsonrpc": "2.0",
            "id": self._next_id(),
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "fgui-image-mcp", "version": "1.0.0"},
            },
        }
        _, headers = self._post(payload)
        sid = headers.get("mcp-session-id") or headers.get("Mcp-Session-Id")
        if sid:
            self._session_id = sid
        try:
            self._post({"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}})
        except Exception:
            pass

    def _next_id(self) -> int:
        self._msg_id += 1
        return self._msg_id

    # ---- 工具调用 ----

    def call_tool(self, name: str, arguments: Dict[str, Any]) -> Dict[str, Any]:
        """tools/call 并解包 result.content[0].text（字符串化 JSON）。"""
        payload = {
            "jsonrpc": "2.0",
            "id": self._next_id(),
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        }
        data, _ = self._post(payload)
        if "error" in data:
            raise RuntimeError(f"Tool {name} JSON-RPC 错误: {data['error']}")
        result = data.get("result", {})
        if result.get("isError"):
            raise RuntimeError(f"Tool {name} 业务错误: {result}")
        content = result.get("content", [])
        if content and content[0].get("type") == "text":
            try:
                return json.loads(content[0]["text"])
            except json.JSONDecodeError:
                return {"_text": content[0]["text"]}
        return result

    # ---- 五个业务能力 ----

    def upload_image(self, image_path: Path) -> str:
        """上传本地图片，返回远程存储 path。"""
        if not image_path.is_file():
            raise FileNotFoundError(f"上传文件不存在: {image_path}")
        mime_type = mimetypes.guess_type(str(image_path))[0] or "image/png"
        b64_content = base64.b64encode(image_path.read_bytes()).decode("utf-8")
        res = self.call_tool(
            "upload_image",
            {"image_base64": b64_content, "filename": image_path.name, "mime_type": mime_type},
        )
        remote_path = res.get("image_path") or res.get("file_path")
        if not remote_path:
            raise RuntimeError(f"upload_image 未返回 image_path/file_path: {res}")
        return remote_path

    def generate_image(
        self,
        prompt: str,
        prototype_image_path: str,
        model: str = DEFAULT_MODEL,
        aspect_ratio: str = DEFAULT_ASPECT,
        image_size: str = DEFAULT_SIZE,
        mode: str = "img2img",
    ) -> int:
        """发起生图任务，返回 task_id。img2img 必须带参考图远程路径。"""
        args: Dict[str, Any] = {
            "prompt": prompt,
            "mode": mode,
            "model": model,
            "aspect_ratio": aspect_ratio,
            "image_size": image_size,
            "num_outputs": 1,
        }
        if prototype_image_path:
            args["prototype_image_path"] = prototype_image_path
        res = self.call_tool("generate_image", args)
        task_id = res.get("task_id")
        if not task_id:
            raise RuntimeError(f"generate_image 未返回 task_id: {res}")
        return int(task_id)

    def poll_task_result(
        self,
        task_id: int,
        download_to: Optional[Path] = None,
        timeout_sec: int = POLL_TIMEOUT_SEC,
        interval_sec: float = POLL_INTERVAL_SEC,
    ) -> str:
        """轮询任务至完成，返回图片 URL；指定 download_to 时同时下载。"""
        start_t = time.time()
        while time.time() - start_t < timeout_sec:
            res = self.call_tool("get_task_result", {"task_id": task_id, "timeout_seconds": 30})
            status = str(res.get("status", "")).lower()
            if status in SUCCESS_STATUS:
                images = res.get("images") or []
                if not images:
                    raise RuntimeError(f"任务 {task_id} 完成但无 images: {res}")
                img_url = images[0]
                if download_to:
                    self.download_file(img_url, download_to)
                return img_url
            if status in FAIL_STATUS:
                raise RuntimeError(f"生图任务 {task_id} 失败: {res.get('error') or res}")
            print(f"[WAIT] 任务 {task_id} 状态 {status or 'pending'}，{interval_sec}s 后重查", flush=True)
            time.sleep(interval_sec)
        raise TimeoutError(f"轮询生图任务 {task_id} 超时 ({timeout_sec}s)")

    def download_file(self, url: str, out_path: Path) -> Path:
        """下载远程文件（带 Bearer 头）。"""
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(self._get(url))
        return out_path

    def remove_background(
        self,
        image_path: Optional[Path] = None,
        image_url: Optional[str] = None,
        out_path: Optional[Path] = None,
        preset: str = "general",
        timeout_seconds: int = CUTOUT_TIMEOUT_SEC,
    ) -> Path:
        """高精度去底（VITMatte），返回透明 PNG 本地路径（或未指定 out_path 时的远程 URL Path）。"""
        args: Dict[str, Any] = {
            "preset": preset,
            "detail_method": "VITMatte",
            "process_detail": True,
            "timeout_seconds": timeout_seconds,
        }
        if image_path and image_path.is_file():
            args["image_path"] = self.upload_image(image_path)
        elif image_url:
            args["image_url"] = image_url
        else:
            raise ValueError("必须提供 image_path 或 image_url")
        res = self.call_tool("remove_background", args)
        status = str(res.get("status", "")).lower()
        if status and status not in SUCCESS_STATUS:
            raise RuntimeError(f"remove_background 失败: {res}")
        result_url = res.get("result_url")
        if not result_url:
            raise RuntimeError(f"remove_background 未返回 result_url: {res}")
        if out_path:
            return self.download_file(result_url, out_path)
        return Path(result_url)


# ---- CLI ----

def _out_path(args: argparse.Namespace, default_name: str) -> Path:
    out = getattr(args, "out", None)
    return Path(out) if out else Path(default_name)


def cmd_doctor(_args: argparse.Namespace) -> int:
    """连通性自测：完成 initialize 握手即视为 [OK]。"""
    cfg = load_config()
    client = RemoteMcpClient(cfg["url"], cfg["token"])
    client.initialize()
    print(f"[OK] MCP 握手成功: {cfg['url']}")
    return 0


def cmd_upload(args: argparse.Namespace) -> int:
    cfg = load_config()
    client = RemoteMcpClient(cfg["url"], cfg["token"])
    client.initialize()
    remote = client.upload_image(Path(args.image))
    print(f"[OK] 上传完成 remote_path={remote}")
    return 0


def cmd_generate(args: argparse.Namespace) -> int:
    """一条龙：upload 参考图 -> generate -> poll -> download。

    模式自动推断：给 --ref 走 img2img，不给走 text2img；--mode 仅用于显式覆盖。
    """
    cfg = load_config()
    client = RemoteMcpClient(cfg["url"], cfg["token"])
    client.initialize()
    mode = args.mode
    if mode and args.ref and mode == "text2img":
        print("[FAIL] 显式 --mode text2img 与 --ref 矛盾：要么去掉 --ref，要么不传 --mode 走 img2img")
        return 2
    if not mode:
        mode = "img2img" if args.ref else "text2img"
    out = _out_path(args, "generated.png")
    remote = ""
    if args.ref:
        remote = client.upload_image(Path(args.ref))
        print(f"[OK] 参考图已上传 remote_path={remote}")
    elif mode == "img2img":
        print("[FAIL] img2img 模式必须提供 --ref 参考图")
        return 2
    print(f"[OK] 生图模式 mode={mode}")
    task_id = client.generate_image(
        prompt=args.prompt,
        prototype_image_path=remote,
        model=args.model,
        aspect_ratio=args.aspect,
        image_size=args.size,
        mode=mode,
    )
    print(f"[OK] 任务已提交 task_id={task_id}")
    url = client.poll_task_result(task_id, download_to=out, timeout_sec=args.timeout)
    print(f"[OK] 生图完成 url={url}")
    print(f"[OK] 已下载 out={out.resolve()}")
    return 0


def cmd_task(args: argparse.Namespace) -> int:
    """只轮询既有任务并下载。"""
    cfg = load_config()
    client = RemoteMcpClient(cfg["url"], cfg["token"])
    client.initialize()
    out = _out_path(args, f"task_{args.task_id}.png")
    url = client.poll_task_result(args.task_id, download_to=out, timeout_sec=args.timeout)
    print(f"[OK] 任务完成 url={url}")
    print(f"[OK] 已下载 out={out.resolve()}")
    return 0


def cmd_cutout(args: argparse.Namespace) -> int:
    """去底：本地图上传后去底，或直接给远程/URL。"""
    cfg = load_config()
    client = RemoteMcpClient(cfg["url"], cfg["token"])
    client.initialize()
    out = _out_path(args, Path(args.image or "image").stem + "_cutout.png")
    result = client.remove_background(
        image_path=Path(args.image) if args.image else None,
        image_url=args.url,
        out_path=out,
        timeout_seconds=args.timeout,
    )
    print(f"[OK] 去底完成 out={result.resolve()}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="fgui-image-mcp 远程生图客户端（标准库）")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("doctor", help="连通性自测（initialize 握手）")
    p.set_defaults(func=cmd_doctor)

    p = sub.add_parser("upload", help="上传本地图片，打印远程 path")
    p.add_argument("image", help="本地图片路径")
    p.set_defaults(func=cmd_upload)

    p = sub.add_parser("generate", help="上传参考图 + 生图 + 轮询 + 下载（一条龙）")
    p.add_argument("--prompt", required=True, help="生图提示词（禁写尺寸/比例数字）")
    p.add_argument("--ref", default="", help="参考图本地路径（img2img 必填）")
    p.add_argument("--out", default="", help="输出本地路径（默认 generated.png）")
    p.add_argument("--mode", default=None, choices=["img2img", "text2img"], help="显式指定模式（默认自动推断：给 --ref 走 img2img，不给走 text2img）")
    p.add_argument("--model", default=DEFAULT_MODEL)
    p.add_argument("--aspect", default=DEFAULT_ASPECT, help="宽高比，默认 16:9")
    p.add_argument("--size", default=DEFAULT_SIZE, help="尺寸档，默认 2K")
    p.add_argument("--timeout", type=int, default=POLL_TIMEOUT_SEC, help="轮询超时秒数，默认 300")
    p.set_defaults(func=cmd_generate)

    p = sub.add_parser("task", help="轮询既有任务并下载结果")
    p.add_argument("task_id", type=int)
    p.add_argument("--out", default="", help="输出本地路径")
    p.add_argument("--timeout", type=int, default=POLL_TIMEOUT_SEC)
    p.set_defaults(func=cmd_task)

    p = sub.add_parser("cutout", help="高精度去底（VITMatte），输出透明 PNG")
    p.add_argument("--image", default="", help="本地图片路径（与 --url 二选一）")
    p.add_argument("--url", default="", help="远程图片 URL（与 --image 二选一）")
    p.add_argument("--out", default="", help="输出本地路径")
    p.add_argument("--timeout", type=int, default=CUTOUT_TIMEOUT_SEC, help="服务端等待秒数，默认 180")
    p.set_defaults(func=cmd_cutout)

    return parser


def main(argv=None) -> int:
    # Windows 下输出重定向到文件时 stdout 编码会回落 ascii，中文会炸编码，强制 utf-8
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except AttributeError:
        pass
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except KeyboardInterrupt:
        print("[FAIL] 用户中断")
        return 130
    except MissingTokenError as exc:
        print(f"[FAIL] {exc}")
        return 2
    except (RuntimeError, TimeoutError, FileNotFoundError, ValueError, urllib.error.URLError) as exc:
        print(f"[FAIL] {exc}")
        traceback.print_exc(file=sys.stderr)  # 失败时输出堆栈便于定位（诊断信号）
        return 4


if __name__ == "__main__":
    sys.exit(main())
