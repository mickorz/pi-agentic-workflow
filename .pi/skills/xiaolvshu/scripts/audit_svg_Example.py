#!/usr/bin/env python3
"""audit_svg_Example.py —— audit_svg.py 自测（合规图/违规图各一，assert 断言结果）"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

GOOD = """<svg viewBox="0 0 800 800" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="800" fill="#F5F8FC"/>
  <text x="48" y="82" font-size="34" font-weight="700" fill="#142B49">标题在这里</text>
  <rect x="48" y="120" width="704" height="120" fill="#1776E8"/>
  <text x="72" y="190" font-size="18" fill="#F5F8FC">关键条块一</text>
  <rect x="48" y="268" width="704" height="120" fill="#FF9B35"/>
  <text x="72" y="338" font-size="18" fill="#142B49">警示条块（唯一）</text>
</svg>"""

BAD = """<svg viewBox="0 0 800 800" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="800" fill="#F5F8FC"/>
  <rect x="700" y="700" width="200" height="200" fill="#1776E8"/>
  <text x="600" y="100" font-size="12" fill="#142B49">小字溢出测试行内容比较多</text>
  <rect x="48" y="200" width="704" height="80" fill="#FF9B35"/>
  <rect x="48" y="300" width="704" height="80" fill="#FF9B35"/>
</svg>"""


def run(svg_path: Path, profile_path: Path):
    return subprocess.run(
        [sys.executable, str(Path(__file__).parent / "audit_svg.py"),
         "--svg", str(svg_path), "--profile", str(profile_path)],
        capture_output=True, text=True, encoding="utf-8")


def main():
    tmp = Path(tempfile.mkdtemp())
    good, bad = tmp / "good.svg", tmp / "bad.svg"
    good.write_text(GOOD, encoding="utf-8")
    bad.write_text(BAD, encoding="utf-8")

    r1 = run(good, tmp / "no-profile.json")
    print(r1.stdout)
    assert r1.returncode == 0, "合规图应 PASS"
    assert "=== SVG AUDIT PASS ===" in r1.stdout
    assert "accent 使用 1/2" in r1.stdout and "warning 使用 1/1" in r1.stdout

    r2 = run(bad, tmp / "no-profile.json")
    print(r2.stdout)
    assert r2.returncode == 1, "违规图应 FAIL"
    assert "出界" in r2.stdout, "应检出 rect 出界"
    assert "字号" in r2.stdout, "应检出 12px 小字"
    assert "accent" in r2.stdout and "warning" in r2.stdout, "应检出计数超限"

    # 无 --profile 时向上查找：把 good.svg 放进模拟的仓库结构里验证
    fake_repo = tmp / "repo"
    (fake_repo / ".pi/skills/xiaolvshu/assets").mkdir(parents=True)
    (fake_repo / ".pi/skills/xiaolvshu/assets/style-profile.json").write_text(
        json.dumps({"palette": {"accent": "#1776E8", "warning": "#FF9B35"},
                    "constraints": {"min_font_px": 16, "accent_max": 2, "warning_max": 1}}),
        encoding="utf-8")
    nested = fake_repo / "deep" / "cards"
    nested.mkdir(parents=True)
    g2 = nested / "good.svg"
    g2.write_text(GOOD, encoding="utf-8")
    r3 = subprocess.run(
        [sys.executable, str(Path(__file__).parent / "audit_svg.py"), "--svg", str(g2)],
        capture_output=True, text=True, encoding="utf-8")
    print(r3.stdout)
    assert r3.returncode == 0, "向上查找 profile 后合规图应 PASS"

    print("=== ALL TESTS PASSED ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
