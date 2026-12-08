#!/usr/bin/env python3
"""引用修复：dev-docs/<类型>/YYYY-MM/ → dev-docs/<类型>/YYYY-MM-DD/（按文件名日期前缀）"""
import io, os, re, sys

ROOT = "dev-docs"
PATH_RE = re.compile(r"dev-docs/[A-Za-z0-9_\-\u4e00-\u9fff/（）()：·]+\.md")

def build_index() -> dict[str, str]:
    """按文件名 → 实际日目录路径"""
    idx = {}
    for dirpath, _, files in os.walk(ROOT):
        for f in files:
            if f.endswith(".md"):
                idx[f] = os.path.join(dirpath, f).replace(os.sep, "/")
    return idx

def main() -> None:
    idx = build_index()
    targets = sys.argv[1:]
    fixed = 0
    for path in targets:
        if not os.path.exists(path):
            continue
        text = io.open(path, encoding="utf-8").read()
        refs = 0
        def repl(m):
            nonlocal refs
            spec = m.group(0)
            fname = spec.split("/")[-1]
            if fname in idx and os.path.exists(idx[fname]):
                refs += 1
                return "dev-docs/" + idx[fname].split("/", 1)[1]
            return spec
        new = PATH_RE.sub(repl, text)
        if new != text:
            io.open(path, "w", encoding="utf-8", newline="\n").write(new)
            fixed += 1
            print(f"[修] {path} ({refs} 处)")
    print(f"[完成] {fixed} 文件")

if __name__ == "__main__":
    main()
