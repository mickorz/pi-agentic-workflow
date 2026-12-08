#!/usr/bin/env python3
"""dev-docs 按月归档迁移：带日期前缀的 md 移入 <目录>/YYYY-MM/；无前缀的按 git 首次提交日期补前缀后归月。
git mv 保留历史；幂等（已在 YYYY-MM/ 目录的跳过）。"""
import io
import os
import re
import subprocess
import sys

ROOT = "dev-docs"
DIRS = ["planning", "experience", "progress-result", "research", "guides", "design", "todos", "troubleshooting", "bugs", "progress"]
DATE_RE = re.compile(r"^(20\d{2}-\d{2}-\d{2})")


def git_log_first_commit_date(path: str) -> str | None:
    """文件首次提交日期 YYYY-MM-DD；无历史返回 None"""
    r = subprocess.run(
        ["git", "log", "--diff-filter=A", "--format=%ad", "--date=short", "--", path],
        capture_output=True, text=True, cwd=".",
    )
    lines = [l for l in r.stdout.strip().split("\n") if l]
    return lines[-1] if lines else None  # 最早一条 = 首次提交


def git_move(src: str, dst: str) -> None:
    subprocess.run(["git", "mv", src, dst], check=True)


def main() -> None:
    moved = 0
    renamed = 0
    skipped = 0
    for d in DIRS:
        base = os.path.join(ROOT, d)
        if not os.path.isdir(base):
            continue
        for name in sorted(os.listdir(base)):
            src = os.path.join(base, name)
            if not name.endswith(".md"):
                continue
            m = DATE_RE.match(name)
            if not m:
                # 无日期前缀：git 首次提交日期补前缀
                date = git_log_first_commit_date(src)
                if not date:
                    print(f"[SKIP 无历史] {src}")
                    skipped += 1
                    continue
                new_name = f"{date}-{name}"
                new_src = os.path.join(base, new_name)
                git_move(src, new_src)
                renamed += 1
                src, name = new_src, new_name
                m = DATE_RE.match(name)
            month = m.group(1)[:7]  # YYYY-MM
            dest_dir = os.path.join(base, month)
            os.makedirs(dest_dir, exist_ok=True)
            dst = os.path.join(dest_dir, name)
            if os.path.exists(dst):
                print(f"[SKIP 冲突] {src} → {dst} 已存在")
                skipped += 1
                continue
            git_move(src, dst)
            moved += 1
    print(f"\n[完成] 归档移动 {moved}，补前缀重命名 {renamed}，跳过 {skipped}")


if __name__ == "__main__":
    main()
