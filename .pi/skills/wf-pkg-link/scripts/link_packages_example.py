#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""link_packages.py 自测：临时目录造假源包/假目标，逐断言验证建链/幂等/拒覆盖/安全删除/glob 匹配。

运行：python scripts/link_packages_example.py
输出：逐用例 PASS/FAIL，结尾汇总，有 FAIL 时退出码 1。
"""
import json
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import link_packages as lp  # noqa: E402

RESULTS = []


def check(name, cond, detail=""):
    RESULTS.append((name, bool(cond), detail))
    print("%s %s%s" % ("PASS" if cond else "FAIL", name, ("  | " + detail) if detail and not cond else ""))


def make_fake_pkg(root: Path, name: str) -> Path:
    """造一个最小假源包：package.json(main 指向 dist/index.js) + dist/index.js。"""
    src = root / "packages" / name
    (src / "dist").mkdir(parents=True, exist_ok=True)
    (src / "package.json").write_text(json.dumps({"name": name, "main": "dist/index.js"}), encoding="utf-8")
    (src / "dist" / "index.js").write_text("export const x = 1;\n", encoding="utf-8")
    return src


def make_target(base: Path, workspaces=None) -> Path:
    t = base / "target"
    t.mkdir(parents=True, exist_ok=True)
    pkg = {"name": "fake-target", "type": "module"}
    if workspaces is not None:
        pkg["workspaces"] = workspaces
    (t / "package.json").write_text(json.dumps(pkg), encoding="utf-8")
    (t / "packages").mkdir(exist_ok=True)
    return t


def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="wf-pkg-link-example-"))
    try:
        # ---- 造环境 ----
        src_root = tmp / "src-repo"
        src = make_fake_pkg(src_root, "core")
        make_fake_pkg(src_root, "storage-jsonl")
        target = make_target(tmp, workspaces=["packages/*", "packages/@pi-agentic-workflow/*"])

        dst = target / "packages" / lp.SCOPE / "core"

        # ---- 1. 建链 ----
        line = lp.link_one(src, dst, dry_run=False, unlink=False)
        check("建链返回 OK", line.startswith("[OK]"), line)
        check("链落盘且为 reparse", dst.exists() and lp.is_reparse(dst))
        check("链解析指向源包", lp.resolves_to(dst, src))

        # ---- 2. 幂等重跑 ----
        line = lp.link_one(src, dst, dry_run=False, unlink=False)
        check("重跑幂等 SKIP", line.startswith("[SKIP]"), line)

        # ---- 3. dry-run 不写盘 ----
        dst2 = target / "packages" / lp.SCOPE / "storage-jsonl"
        src2 = src_root / "packages" / "storage-jsonl"
        line = lp.link_one(src2, dst2, dry_run=True, unlink=False)
        check("dry-run 返回 (dry-run) 标记", "(dry-run)" in line, line)
        check("dry-run 未写盘", not dst2.exists())

        # ---- 4. 真实目录拒覆盖 ----
        real = target / "packages" / lp.SCOPE / "storage-jsonl"
        real.mkdir(parents=True)
        (real / "keep.txt").write_text("真实数据", encoding="utf-8")
        line = lp.link_one(src2, real, dry_run=False, unlink=False)
        check("真实目录 FAIL 拒覆盖", line.startswith("[FAIL]"), line)
        check("真实目录内容未动", (real / "keep.txt").read_text(encoding="utf-8") == "真实数据")

        # ---- 5. 指向错误的链拒绝建/删 ----
        wrong_src = make_fake_pkg(src_root, "web-server")
        wrong_dst = target / "packages" / lp.SCOPE / "web-server"
        wrong_dst.parent.mkdir(parents=True, exist_ok=True)
        lp.create_link(wrong_dst, src2)  # 故意链到 storage-jsonl
        line = lp.link_one(wrong_src, wrong_dst, dry_run=False, unlink=False)
        check("错误指向 FAIL 拒重建", line.startswith("[FAIL]"), line)
        line = lp.link_one(wrong_src, wrong_dst, dry_run=False, unlink=True)
        check("错误指向 FAIL 拒删", line.startswith("[FAIL]"), line)
        check("错误链仍在", wrong_dst.exists())

        # ---- 6. unlink 只删自己的链 ----
        line = lp.link_one(src, dst, dry_run=False, unlink=True)
        check("unlink 自己的链 OK", line.startswith("[OK]"), line)
        check("链已移除", not dst.exists())
        check("源包完好", (src / "dist" / "index.js").exists())

        # ---- 7. dist 缺失给 WARN ----
        (src / "dist" / "index.js").unlink()
        line = lp.link_one(src, dst, dry_run=False, unlink=False)
        check("dist 缺失带 WARN 提示构建", "[WARN]" in line and "npm run build" in line, line)
        lp.remove_link(dst)  # 清理，供后面 glob 用例复用目录

        # ---- 8. workspaces glob 路径感知匹配 ----
        check("精确段匹配", lp.pattern_matches("packages/@pi-agentic-workflow/*", "packages/@pi-agentic-workflow/core"))
        check("单段星号不跨段", not lp.pattern_matches("packages/*", "packages/@pi-agentic-workflow/core"))
        check("** 跨段匹配", lp.pattern_matches("packages/**", "packages/@pi-agentic-workflow/core"))
        check("不匹配返回 False", not lp.pattern_matches("apps/*", "packages/@pi-agentic-workflow/core"))

        # ---- 9. workspace_patterns 读取 ----
        check("读 workspaces 列表", lp.workspace_patterns(target) == ["packages/*", "packages/@pi-agentic-workflow/*"])
        no_ws = make_target(tmp / "no-ws-parent")
        check("未配置 workspaces 返回 None", lp.workspace_patterns(no_ws) is None)

        # ---- 10. check_dist main 字段校验 ----
        check("dist 在位返回 None", lp.check_dist(src2) is None)
        warn = lp.check_dist(src)
        check("dist 缺失返回构建提示", warn is not None and "npm run build" in warn)

        # ---- 11. main() 端到端：建链 + 非 workspace 目标 WARN ----
        import io
        import contextlib
        t2 = make_target(tmp / "e2e", workspaces=None)  # 无 workspaces 配置
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = lp.main(["--target", str(t2), "--packages", "core,storage-jsonl"])
        out = buf.getvalue()
        check("端到端退出码 0", rc == 0)
        check("端到端含 ALL DONE", "=== ALL DONE ===" in out)
        check("端到端逐包 OK", out.count("[OK]") == 2, out)
        check("端到端非 workspace WARN", "[WARN] 目标未配置 npm workspaces" in out, out)
        check("端到端链真实落盘", all(
            lp.is_reparse(t2 / "packages" / lp.SCOPE / n) for n in ("core", "storage-jsonl")))
        with contextlib.redirect_stdout(buf := io.StringIO()):
            rc2 = lp.main(["--target", str(t2), "--packages", "core,storage-jsonl", "--unlink"])
        check("端到端 unlink 全 OK", rc2 == 0 and "[OK]" in buf.getvalue() and "[FAIL]" not in buf.getvalue())
        check("unlink 后 @scope 目录下无残留", not (t2 / "packages" / lp.SCOPE / "core").exists())
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    fails = [n for n, ok, _ in RESULTS if not ok]
    print("\n汇总: PASS %d / FAIL %d" % (len(RESULTS) - len(fails), len(fails)))
    if fails:
        print("失败用例: %s" % ", ".join(fails))
    print("=== ALL DONE ===" if not fails else "=== FAILED ===")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
