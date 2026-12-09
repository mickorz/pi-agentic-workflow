#!/usr/bin/env python3
"""小绿书审图代读 v2：anthropic 兼容端点 + glm-5.3-flash 视觉，逐页转写+检版式，带 pages.json 预期文案对照。"""
import base64, json, os, sys, urllib.request
from pathlib import Path

BASE = Path(r"E:/Obsidian/newsky/60_Workspace/写作/单篇/20261128/image-use/_cards")
URL = "https://open.bigmodel.cn/api/anthropic/v1/messages"
KEY = os.environ["ANTHROPIC_AUTH_TOKEN"]
MODEL = "glm-5.3-flash"

pages = json.loads((BASE / "pages.json").read_text(encoding="utf-8"))["pages"]

def expected(page):
    c = page.get("copy", {})
    parts = [f"标题：{c.get('title','')}"]
    if c.get("body"): parts.append(f"正文：{c['body']}")
    if c.get("caption"): parts.append(f"图注：{c['caption']}")
    if c.get("points"): parts.append("要点：" + "；".join(c["points"]))
    if c.get("notes"): parts.append("注释：" + "；".join(c["notes"]))
    if c.get("emphasis"): parts.append(f"大字强调：{c['emphasis']}")
    if page.get("asset"): parts.append(f"配图素材：{page['asset']}")
    return "\n".join(parts)

PROMPT = """你是小绿书卡片审图员。这是第{no}页（共9页），类型 {type}，角色 {role}。
该页预期文案（来自 pages.json，应与图中文字一致）：
{expected}

请严格核对图片后只输出以下 JSON（无其他文字）：
{{
 "transcription": "图中全部文字逐字转录（含标题/正文/图注/装饰性小字；保持原断行用\\n；无法辨认的单字用?占位）",
 "text_matches_expected": true/false,
 "mismatch_detail": "与预期文案的差异（多字/少字/错字/断行不同），无差异则空字符串",
 "issues": ["版式问题清单：文字溢出/被裁切/重叠/贴边/缺字/乱码/对比度不足/截图含地址栏或无关区域等，逐条列出；没有则[]"],
 "main_text_readable": true/false,
 "verdict": "APPROVED 或 REVISION_REQUIRED 或 REJECTED"
}}
判定标准：{criteria}"""

CRITERIA = {
 "screenshot": "screenshot页：文字清晰可读、裁切正确（无地址栏/无关区域残留）、关键代码或数据完整、缩略可辨",
 "layout-text": "layout-text页：逐字核对转录与预期一致、无溢出无重叠、断行自然、层级清晰、留白得当、无孤字尾行",
 "ai-image": "ai-image页：构图合理、风格与整组一致、事实准确、图中无错误文字",
}

def ptype(page) -> str:
    return "screenshot" if "screenshot" in page.get("layout", "") else "layout-text"

def review(page) -> dict:
    png = BASE / "output" / f"{page['no']:02d}.png"
    b64 = base64.b64encode(png.read_bytes()).decode()
    prompt = PROMPT.format(no=page["no"], type=ptype(page), role=page.get("role"),
                           expected=expected(page), criteria=CRITERIA[ptype(page)])
    body = json.dumps({"model": MODEL, "max_tokens": 4000, "temperature": 0.1,
        "messages": [{"role": "user", "content": [
            {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": b64}},
            {"type": "text", "text": prompt}]}]}).encode()
    req = urllib.request.Request(URL, data=body, headers={
        "x-api-key": KEY, "Authorization": f"Bearer {KEY}",
        "anthropic-version": "2023-06-01", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=240) as r:
        resp = json.loads(r.read())
    text = "".join(b.get("text", "") for b in resp["content"] if b.get("type") == "text")
    s, e = text.find("{"), text.rfind("}")
    out = json.loads(text[s:e+1]) if s >= 0 else {"raw": text}
    out["_model"] = resp.get("model"); out["_usage"] = resp.get("usage", {}).get("output_tokens")
    return out

def main():
    only = [int(x) for x in sys.argv[1:]] or list(range(1, 10))
    results = {}
    for page in pages:
        if page["no"] not in only: continue
        try:
            results[f"{page['no']:02d}"] = review(page)
            print(f"[OK] {page['no']:02d}", file=sys.stderr)
        except Exception as exc:
            results[f"{page['no']:02d}"] = {"error": repr(exc)}
            print(f"[FAIL] {page['no']:02d}: {exc!r}", file=sys.stderr)
    print(json.dumps(results, ensure_ascii=False, indent=1))

if __name__ == "__main__":
    main()
