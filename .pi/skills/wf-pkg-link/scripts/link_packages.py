#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把本仓 @pi-agentic-workflow 公开包 junction/symlink 链入目标项目 packages/ 目录。

用途：本地联调 workflow 执行内核，免 npm publish 循环。
- Windows 用 junction（mklink /J，免管理员权限），Mac/Linux 用目录 symlink。
- 幂等：已指向源包的链 [SKIP]；真实目录/指向错误的链一律 [FAIL] 拒动（安全红线）。
- 校验：源包 dist 是否构建、目标 workspaces glob 是否覆盖 @scope 子目录。
- --unlink 只删本脚本建的链（先验 reparse 指向再删），真实目录永不触碰。

输出契约：逐包 [OK]/[SKIP]/[WARN]/[FAIL] 行 + 结尾统计与 === ALL DONE ===。
用法：
    python3 link_packages.py --target <目标项目路径> [--packages core,storage-jsonl] [--unlink] [--dry-run]
"""
import argparse
import json
import os
import platform
import stat
import subprocess
import sys
from pathlib import Path
from typing import List, Optional, Tuple

SCOPE = "@pi-agentic-workflow"
# 默认只链最小接入集（执行内核 + 持久化 + Pi Agent 适配）；obsidian-extension / web-server 是可选宿主组件，需要时 --packages 显式点名
DEFAULT_PACKAGES = ["core", "storage-jsonl", "pi-adapter"]


def repo_root() -> Path:
    """从脚本位置反推本仓根：scripts -> wf-pkg-link -> skills -> .pi -> 仓库根。"""
    return Path(__file__).resolve().parents[4]


def is_reparse(p: Path) -> bool:
    """目录是否为 junction/symlink（Windows 查 reparse point 属性，其他平台查 islink）。"""
    try:
        st = p.lstat()
    except OSError:
        return False
    if platform.system() == "Windows":
        return bool(st.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    return stat.S_ISLNK(st.st_mode)


def resolves_to(link: Path, src: Path) -> bool:
    """链解析后的绝对路径是否等于源包路径（realpath 解析 junction/symlink）。"""
    return os.path.realpath(str(link)) == os.path.realpath(str(src))


def create_link(dst: Path, src: Path) -> Tuple[bool, str]:
    """建 junction（Windows）或 symlink（其他平台）。返回 (成功, 错误信息)。"""
    if platform.system() == "Windows":
        # mklink 是 cmd 内建命令，必须借道 cmd；参数顺序：先链名后目标。
        # 中文 Windows 下 cmd 输出是 GBK/OEM 编码，必须 errors=replace，否则 text 解码直接炸读线程
        r = subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(dst), str(src)],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
        if r.returncode != 0 or not dst.exists():
            return False, (r.stderr or r.stdout or "mklink 失败").strip()
        return True, ""
    os.symlink(str(src), str(dst), target_is_directory=True)
    return True, ""


def remove_link(dst: Path) -> Tuple[bool, str]:
    """删链本身（junction/symlink 用 rmdir，不动目标内容）。"""
    try:
        os.rmdir(str(dst))
    except OSError as e:
        return False, "删链失败: %s" % e
    return True, ""


def check_dist(src: Path) -> Optional[str]:
    """源包 dist 是否按 package.json main 字段构建到位。缺则返回提示，齐则 None。"""
    pkg_json = src / "package.json"
    try:
        main = json.loads(pkg_json.read_text(encoding="utf-8")).get("main", "dist/index.js")
    except (OSError, ValueError) as e:
        return "源包 package.json 不可读: %s" % e
    if not (src / main).exists():
        return "源包未构建（缺 %s），先在本仓 packages/%s 下跑 npm run build" % (main, src.name)
    return None


def workspace_patterns(target: Path) -> Optional[List[str]]:
    """读目标项目根 package.json 的 workspaces 模式列表；无该文件返回 None。"""
    pkg_json = target / "package.json"
    if not pkg_json.exists():
        return None
    try:
        data = json.loads(pkg_json.read_text(encoding="utf-8"))
    except ValueError as e:
        print("[WARN] 目标 package.json 解析失败: %s" % e)
        return []
    ws = data.get("workspaces")
    if isinstance(ws, dict):
        ws = ws.get("packages")
    if not isinstance(ws, list):
        return None  # 有 package.json 但未配置 workspaces，与无配置同路处理
    return ws


def pattern_matches(pattern: str, rel: str) -> bool:
    """路径感知 glob：* 匹配单段，** 匹配多段。不用 fnmatch（其 * 会跨段误报）。"""
    pparts = Path(pattern).parts
    rparts = Path(rel).parts

    def m(i: int, j: int) -> bool:
        if i == len(pparts):
            return j == len(rparts)
        if pparts[i] == "**":
            return any(m(i + 1, k) for k in range(j, len(rparts) + 1))
        if j == len(rparts):
            return False
        if pparts[i] == "*" or pparts[i] == rparts[j]:
            return m(i + 1, j + 1)
        return False

    return m(0, 0)


def link_one(src: Path, dst: Path, dry_run: bool, unlink: bool) -> str:
    """处理单个包，返回 [OK]/[SKIP]/[WARN]/[FAIL] 开头的状态行。"""
    tag = "%s -> %s" % (src.name, dst)
    if not src.is_dir():
        return "[FAIL] %s 源包目录不存在（本仓没有 packages/%s）" % (tag, src.name)
    if unlink:
        if not dst.exists() and not is_reparse(dst):
            return "[SKIP] %s 目标不存在，无需移除" % tag
        if not is_reparse(dst):
            return "[FAIL] %s 目标是真实目录，拒绝删除（安全红线，请人工处置）" % tag
        if not resolves_to(dst, src):
            return "[FAIL] %s 是链但指向其他位置，不是本脚本建的，拒绝删除" % tag
        if dry_run:
            return "[OK] (dry-run) 将移除链 %s" % tag
        ok, err = remove_link(dst)
        return "[OK] 已移除链 %s" % tag if ok else "[FAIL] %s %s" % (tag, err)
    # 建链方向
    if dst.exists() or is_reparse(dst):
        if is_reparse(dst):
            if resolves_to(dst, src):
                warn = check_dist(src)
                if warn:
                    return "[SKIP] %s 已链（幂等）；[WARN] %s" % (tag, warn)
                return "[SKIP] %s 已链且指向正确（幂等跳过）" % tag
            return "[FAIL] %s 已存在链但指向其他位置，请先 --unlink 或人工处置" % tag
        return "[FAIL] %s 目标位置已有真实文件/目录，拒绝覆盖（安全红线）" % tag
    warn = check_dist(src)
    if dry_run:
        line = "[OK] (dry-run) 将建链 %s" % tag
        return line + ("；[WARN] %s" % warn if warn else "")
    dst.parent.mkdir(parents=True, exist_ok=True)
    ok, err = create_link(dst, src)
    if not ok:
        return "[FAIL] %s 建链失败: %s" % (tag, err)
    line = "[OK] 已建链 %s" % tag
    if warn:
        line += "；[WARN] %s" % warn
    return line


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="把本仓 workflow 公开包链入目标项目 packages/ 下")
    ap.add_argument("--target", required=True, help="目标项目根目录，或其 packages 目录")
    ap.add_argument("--packages", default=",".join(DEFAULT_PACKAGES),
                    help="逗号分隔的包名（默认 5 个公开包：%s）" % ",".join(DEFAULT_PACKAGES))
    ap.add_argument("--unlink", action="store_true", help="移除链而非建立（只删指向本仓的链）")
    ap.add_argument("--dry-run", action="store_true", help="只打印计划动作，不写盘")
    args = ap.parse_args(argv)

    root = repo_root()
    names = [n.strip() for n in args.packages.split(",") if n.strip()]

    target = Path(args.target).resolve()
    pkg_base = target / "packages" if (target / "packages").is_dir() else target
    if pkg_base.name != "packages":
        print("[FAIL] --target 未找到 packages 目录：%s（传项目根或 packages 目录均可）" % target)
        return 1

    sources = []
    for n in names:
        src = root / "packages" / n
        dst = pkg_base / SCOPE / n
        print(link_one(src, dst, dry_run=args.dry_run, unlink=args.unlink))
        sources.append((src, dst))

    if not args.unlink:
        # 目标 workspaces 覆盖校验：链接要生效，glob 必须能匹配到 @scope 子目录
        patterns = workspace_patterns(pkg_base.parent)
        rel = os.path.join("packages", SCOPE, names[0]) if names else ""
        if patterns is None:
            print("[WARN] 目标未配置 npm workspaces：链入的包不会被 npm 识别，"
                  "可用相对路径 import（如 packages/%s/core/dist/index.js）；"
                  "若想让 npm 识别，在目标根 package.json 加 \"workspaces\": [\"packages/%s/*\"] 后重跑 npm install" % (SCOPE, SCOPE))
        elif not any(pattern_matches(p, rel) for p in patterns):
            print("[WARN] 目标 workspaces %r 未覆盖 %s；npm 不认这些链。"
                  "处置：在目标根 package.json 的 workspaces 数组加一条 \"packages/%s/*\"，然后重跑 npm install" % (patterns, rel, SCOPE))

    print("=== ALL DONE ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
