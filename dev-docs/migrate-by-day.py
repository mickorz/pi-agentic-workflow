#!/usr/bin/env python3
"""dev-docs 归档粒度调整：YYYY-MM/ 月目录 → YYYY-MM-DD/ 日目录。
流程：先把月目录下的文件还原平铺到类型根目录（保留日期前缀文件名），再按具体日期归档。幂等可重跑。"""
import os
import re
import subprocess
import sys

ROOT = "dev-docs"
DIRS = ["planning", "experience", "progress-result", "research", "guides", "design", "todos", "troubleshooting", "bugs", "progress"]
MONTH_RE = re.compile(r"^20\d{2}-\d{2}$")
DAY_RE = re.compile(r"^(20\d{2}-\d{2}-\d{2})")


def git_move(src: str, dst: str) -> None:
    subprocess.run(["git", "mv", src, dst], check=True)


def main() -> None:
    # 阶段 1：月目录 → 类型根目录平铺（去重：目标重名则跳过，理论上文件名含日期不会重）
    flattened = 0
    for d in DIRS:
        base = os.path.join(ROOT, d)
        if not os.path.isdir(base):
            continue
        for entry in sorted(os.listdir(base)):
            src = os.path.join(base, entry)
            if MONTH_RE.match(entry) and os.path.isdir(src):
                for f in sorted(os.listdir(src)):
                    fsrc = os.path.join(src, f)
                    fdst = os.path.join(base, f)
                    if os.path.exists(fdst):
                        print(f"[冲突跳过] {fsrc}")
                        continue
                    git_move(fsrc, fdst)
                    flattened += 1
                os.rmdir(src)
    print(f"[阶段1] 月目录平铺 {flattened} 文件")

    # 阶段 2：按具体日期归档 YYYY-MM-DD/
    moved = 0
    for d in DIRS:
        base = os.path.join(ROOT, d)
        if not os.path.isdir(base):
            continue
        for name in sorted(os.listdir(base)):
            src = os.path.join(base, name)
            if not name.endswith(".md"):
                continue
            m = DAY_RE.match(name)
            if not m:
                continue
            day = m.group(1)
            dest_dir = os.path.join(base, day)
            os.makedirs(dest_dir, exist_ok=True)
            dst = os.path.join(dest_dir, name)
            if os.path.exists(dst):
                print(f"[冲突跳过] {src}")
                continue
            git_move(src, dst)
            moved += 1
    print(f"[阶段2] 按日归档 {moved} 文件")


if __name__ == "__main__":
    main()
