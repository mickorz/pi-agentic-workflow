#!/usr/bin/env python3
"""review_cards.py —— 小绿书卡片视觉审图（qwen3-vl-plus 兜底通道）。

用法: python review_cards.py --cards-dir <文章>/_cards [--pages 1,2,7]
对每页输出: 逐字转录 + 布局观察 + 疑点清单。结论由主 agent 结合源文件与像素取证判定。
输出契约: 每页 "=== PAGE <no> ===" 分节，结尾 "=== ALL DONE ==="。
"""
from __future__ import annotations

import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
MODEL = "qwen3-vl-plus"

TYPE_RULES = {
    "screenshot": "截图/图形页：文字清晰、裁切正确（无地址栏/无关区域）、关键代码或数据完整",
    "ai-image": "AI图页：构图合理、与全组风格一致、事实准确、图中无错误文字",
    "layout-text": "排版页：无溢出无重叠、层级清晰、留白得当、中文无缺字",
}


def vl_ask(key: str, img_b64: str, prompt: str, timeout: int = 180) -> str:
    body = {
        "model": MODEL,
        "messages": [{"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": "data:image/png;base64," + img_b64}},
            {"type": "text", "text": prompt},
        ]}],
    }
    req = urllib.request.Request(API, data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + key})
    last = None
    for _ in range(3):
        try:
            r = json.load(urllib.request.urlopen(req, timeout=timeout))
            return r["choices"][0]["message"]["content"]
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError) as e:
            last = e
            time.sleep(5)
    raise RuntimeError(f"VL API failed: {last}")


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = __import__("argparse").ArgumentParser()
    ap.add_argument("--cards-dir", required=True)
    ap.add_argument("--pages", default="")
    args = ap.parse_args()

    cards = Path(args.cards_dir)
    pages = json.load(open(cards / "pages.json", encoding="utf-8"))["pages"]
    want = {int(x) for x in args.pages.split(",") if x.strip()}
    key = os.environ["DASHSCOPE_API_KEY"]

    for p in pages:
        no = p["no"]
        if want and no not in want:
            continue
        png = cards / "output" / f"{no:02d}.png"
        b64 = base64.b64encode(open(png, "rb").read()).decode()
        ptype = p.get("layout", "")
        if ptype in ("screenshot-with-caption",):
            tlabel = "screenshot"
        elif ptype == "checklist":
            tlabel = "layout-text"
        elif ptype == "quote":
            tlabel = "layout-text"
        else:
            tlabel = "layout-text"
        expected = json.dumps(p.get("copy", {}), ensure_ascii=False)
        prompt = f"""你是小绿书卡片审图员。这是一张 1080x1440 竖版卡片（第{no}页，类型: {tlabel}）。
该页应有的文案(期望值): {expected}

请严格完成三件事:
1.【逐字转录】把图上所有可见文字按视觉层级从上到下逐字转录（不要凭期望值脑补，图上没有的字不要写）；
2.【布局观察】描述各文字块位置、大小关系、是否有文字溢出边界/互相重叠/贴到画布边缘/末行孤字；
3.【疑点清单】对照类型标准({TYPE_RULES[tlabel]})，只列你能明确看到的缺陷；没有就写"无明显缺陷"。"""
        print(f"=== PAGE {no} ===")
        try:
            print(vl_ask(key, b64, prompt))
        except Exception as e:
            print(f"[FAIL] {e}")
        print(flush=True)
    print("=== ALL DONE ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
