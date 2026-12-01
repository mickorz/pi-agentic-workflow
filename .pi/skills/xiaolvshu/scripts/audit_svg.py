#!/usr/bin/env python3
"""audit_svg.py —— 讲解图 SVG 渲染前几何自检（2026-12-02，ref-to-pptx 调研第 3 项落地）

背景：pitfalls #10 审图误读的根源是几何问题靠 OCR 视觉判断。本脚本把
可程序化的几何纪律变成确定性检查，渲染前先过一遍，减少审图轮次。

检查项（通用 lint，不做逐页契约）：
  1. 出界：全部绘制元素估计包围盒须在 viewBox 内（容差 2px）
  2. 字号：text 的 font-size >= style-profile constraints.min_font_px（默认 16）
  3. accent 计数：style-profile palette.accent 色出现次数 <= constraints.accent_max（默认 2）
  4. warning 计数：palette.warning 色出现次数 <= constraints.warning_max（默认 1）
  5. 文本溢出：text 估计宽度（CJK 1.05x/字、其他 0.62x/字）+ x 不得超过 viewBox 右缘减边距

用法：
  python3 audit_svg.py --svg <file.svg> [--profile <style-profile.json>]
  输出契约：逐项 [OK]/[FAIL]；全过打印 "=== SVG AUDIT PASS ===" 退出码 0，否则退出码 1。

局限（第一版，ponytail）：文本宽度为字数估计非真实排版宽度（真实宽度需浏览器
getBBox，见 ref-to-pptx layout_audit.cjs）；tspan/嵌套 transform 不展开。
边界存疑的条目会标注 [WARN] 交人工确认，不直接 FAIL。
"""
import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

TOL = 2.0
CJK_RE = re.compile(r'[\u3000-\u9fff\uff00-\uffef]')
DRAW_TAGS = {"rect", "circle", "ellipse", "line", "path", "polygon", "polyline", "text", "image"}


def text_width_estimate(s: str, font_size: float) -> float:
    cjk = len(CJK_RE.findall(s))
    other = len(s) - cjk
    return cjk * font_size * 1.05 + other * font_size * 0.62


def iter_draw(parent):
    for el in parent.iter():
        if el.tag.split("}")[-1] in DRAW_TAGS:
            yield el


def num(el, attr, default=0.0):
    v = el.get(attr)
    try:
        return float(v) if v is not None else default
    except ValueError:
        return default


def est_bbox(el, vb_scale: float = 1.0):
    """粗估元素包围盒（用户单位）。path/polygon 只取坐标点极值；text 用锚点+估宽。"""
    tag = el.tag.split("}")[-1]
    if tag == "rect":
        x, y = num(el, "x"), num(el, "y")
        return x, y, x + num(el, "width"), y + num(el, "height")
    if tag == "circle":
        cx, cy, r = num(el, "cx"), num(el, "cy"), num(el, "r")
        return cx - r, cy - r, cx + r, cy + r
    if tag == "ellipse":
        cx, cy = num(el, "cx"), num(el, "cy")
        rx, ry = num(el, "rx"), num(el, "ry")
        return cx - rx, cy - ry, cx + rx, cy + ry
    if tag == "line":
        x1, y1, x2, y2 = (num(el, a) for a in ("x1", "y1", "x2", "y2"))
        return min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)
    if tag in ("polygon", "polyline"):
        pts = re.findall(r'(-?\d+\.?\d*)[,\s]+(-?\d+\.?\d*)', el.get("points", ""))
        if not pts:
            return None
        xs = [float(a) for a, _ in pts]
        ys = [float(b) for _, b in pts]
        return min(xs), min(ys), max(xs), max(ys)
    if tag == "image":
        x, y = num(el, "x"), num(el, "y")
        return x, y, x + num(el, "width"), y + num(el, "height")
    if tag == "text":
        x, y = num(el, "x"), num(el, "y")
        fs = num(el, "font-size", 16)
        content = "".join(el.itertext()).strip()
        est = text_width_estimate(content, fs)
        anchor = el.get("text-anchor", "start")
        x0 = x - est if anchor == "end" else (x - est / 2 if anchor == "middle" else x)
        return x0, y - fs, x0 + est, y
    if tag == "path":
        nums = [float(v) for v in re.findall(r'-?\d+\.?\d*', el.get("d", ""))]
        if len(nums) < 2:
            return None
        xs, ys = nums[0::2], nums[1::2]
        return min(xs), min(ys), max(xs), max(ys)
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--svg", required=True)
    ap.add_argument("--profile", default=None, help="style-profile.json；缺省向上查找 .pi/skills/xiaolvshu/assets/")
    args = ap.parse_args()

    svg_path = Path(args.svg)
    if not svg_path.is_file():
        print(f"[FAIL] SVG 不存在: {svg_path}")
        return 1

    # 规范定位：显式传入 > SVG 同级向上找 xiaolvshu/assets/style-profile.json > 内置默认
    profile = {
        "palette": {"accent": "#1776E8", "warning": "#FF9B35"},
        "constraints": {"min_font_px": 16, "accent_max": 2, "warning_max": 1},
    }
    prof_path = Path(args.profile) if args.profile else None
    if prof_path is None:
        for parent in svg_path.resolve().parents:
            cand = parent / ".pi/skills/xiaolvshu/assets/style-profile.json"
            if cand.is_file():
                prof_path = cand
                break
    if prof_path and Path(prof_path).is_file():
        profile.update(json.loads(Path(prof_path).read_text(encoding="utf-8")))

    cons = profile.get("constraints", {})
    min_font = cons.get("min_font_px", 16)
    accent_max = cons.get("accent_max", 2)
    warning_max = cons.get("warning_max", 1)
    accent = profile.get("palette", {}).get("accent", "#1776E8").lower()
    warning = profile.get("palette", {}).get("warning", "#FF9B35").lower()

    root = ET.parse(svg_path).getroot()
    vb = root.get("viewBox")
    if not vb:
        print("[FAIL] 缺少 viewBox（讲解图必须 800x800 正方形，pitfalls #19）")
        return 1
    nums = [float(v) for v in vb.split()]
    if len(nums) != 4 or nums[2] != nums[3]:
        print(f"[FAIL] viewBox 非正方形: {vb}")
        return 1
    vx, vy, vw, vh = nums

    fails, warns = [], []
    accent_n = warning_n = 0

    for el in iter_draw(root):
        tag = el.tag.split("}")[-1]
        bb = est_bbox(el)
        eid = el.get("id") or f"{tag}@{round(num(el, 'x') or num(el, 'cx') or 0)}"
        if bb is None:
            continue
        x0, y0, x1, y1 = bb
        if x0 < vx - TOL or y0 < vy - TOL or x1 > vx + vw + TOL or y1 > vy + vh + TOL:
            fails.append(f"[FAIL] 出界 {eid}: bbox=({x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f}) 超出 viewBox {vb}")
        if tag == "text":
            fs = num(el, "font-size", 16)
            if fs < min_font:
                fails.append(f"[FAIL] 字号 {eid}: font-size={fs:.0f} < {min_font}px")
            if x1 > vx + vw - 24:
                warns.append(f"[WARN] 文本贴右缘 {eid}: 估宽右缘 x={x1:.0f}（右缘-边距={(vx + vw - 24):.0f}），请人工确认是否溢出")
        for attr in ("fill", "stroke"):
            c = (el.get(attr) or "").lower()
            if c == accent:
                accent_n += 1
            elif c == warning:
                warning_n += 1

    if accent_n > accent_max:
        fails.append(f"[FAIL] accent({accent}) 使用 {accent_n} 处 > 上限 {accent_max}（style-profile constraints）")
    else:
        print(f"[OK] accent 使用 {accent_n}/{accent_max}")
    if warning_n > warning_max:
        fails.append(f"[FAIL] warning({warning}) 使用 {warning_n} 处 > 上限 {warning_max}（style-profile constraints）")
    else:
        print(f"[OK] warning 使用 {warning_n}/{warning_max}")

    for w in warns:
        print(w)
    for f in fails:
        print(f)

    if fails:
        print(f"=== SVG AUDIT FAIL（{len(fails)} 项）===")
        return 1
    print("=== SVG AUDIT PASS ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
