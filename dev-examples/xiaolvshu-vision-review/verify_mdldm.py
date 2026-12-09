#!/usr/bin/env python3
"""verify_mdldm.py —— 对 mdldm-maitian 组 VL 疑点做靶向复核（qwen3-vl-plus）。

P1: 封面内嵌截图是否有浏览器地址栏(localhost:8787)？
P6: 日历图例"计划中"前的符号是实心圆还是空心圆？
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
CARDS = Path("E:/Obsidian/newsky/60_Workspace/写作/单篇/20261203/mdldm-maitian/_cards")

QUESTIONS = {
    1: """仔细看这张卡片中部偏右嵌入的浏览器窗口截图的顶部区域。
问题1：该截图顶部是否存在浏览器地址栏？若有，地址栏里的完整文字是什么？
问题2：截图内出现的项目英文名是 mdldm-maitian 还是 mldlm-maitian？（请逐字母仔细区分 d 和 l）
只回答这两个问题，不要转录其他内容。""",
    6: """找到卡片截图中日历底部的图例行（已发布/已定时/等你点发布/计划中/异常）。
问题：逐项说出每项文字前面的圆点符号是实心圆(●)还是空心圆(○)，格式如"已发布:●"。
特别注意"计划中"那一项，仔细区分实心与空心。只回答符号对照，不要转录其他内容。""",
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
    key = os.environ["DASHSCOPE_API_KEY"]
    for no, q in QUESTIONS.items():
        png = CARDS / "output" / f"{no:02d}.png"
        b64 = base64.b64encode(open(png, "rb").read()).decode()
        print(f"=== VERIFY PAGE {no} ===")
        print(vl_ask(key, b64, q))
        print(flush=True)
    print("=== ALL DONE ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
