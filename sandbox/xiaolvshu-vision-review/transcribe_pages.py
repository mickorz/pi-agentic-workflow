#!/usr/bin/env python3
"""dashscope qwen3-vl-plus 逐页转录小绿书卡片（视觉通道纪律专用）。
用法: python transcribe_pages.py <output_dir> [page_no ...]
stdout: 每页 === PAGE <no> === 后跟模型返回文本。
"""
import base64
import json
import os
import sys
import time
import urllib.request

API = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
MODEL = "qwen3-vl-plus"

PROMPT = (
    "你是小绿书卡片审图转录员。请对这张 1080x1440 卡片图做两件事，"
    "用中文回答：\n"
    "1.【逐字转录】把图上所有可见文字逐字抄出（标题、正文、角标、页码、装饰字、"
    "截图内嵌文字、图中标签都算），按出现位置从上到下排列；"
    "手抖不清的字用（?）标注；不要改写、不要概括。\n"
    "2.【布局体检】简述版式，并明确回答：a)文字是否溢出画板或被裁切；"
    "b)元素是否重叠；c)是否有贴边(贴到画板边缘)的正文；d)中文是否有缺字/乱码/"
    "豆腐块；e)若是照片/截图，是否有地址栏、浏览器边框等无关区域；"
    "f)图片主体是否完整、居中程度如何。"
)


def call(img_b64: str) -> str:
    key = os.environ["DASHSCOPE_API_KEY"]
    body = {
        "model": MODEL,
        "messages": [
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": f"data:image/png;base64,{img_b64}"
                        }
                    },
                    {"type": "text", "text": PROMPT},
                ],
            }
        ],
    }
    req = urllib.request.Request(
        API,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {key}",
        },
        method="POST",
    )
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            return data["choices"][0]["message"]["content"]
        except Exception as exc:  # retry on transient errors
            if attempt == 2:
                return f"[API ERROR] {exc}"
            time.sleep(5 * (attempt + 1))
    return "[API ERROR] unreachable"


def main() -> None:
    out_dir = sys.argv[1]
    pages = [int(a) for a in sys.argv[2:]] or sorted(
        int(f[:2]) for f in os.listdir(out_dir) if f.endswith(".png")
    )
    for no in pages:
        path = os.path.join(out_dir, f"{no:02d}.png")
        with open(path, "rb") as fh:
            b64 = base64.b64encode(fh.read()).decode("ascii")
        text = call(b64)
        print(f"=== PAGE {no} ===")
        print(text)
        print(flush=True)


if __name__ == "__main__":
    main()
