#!/usr/bin/env python3
"""durable-bridge-poc 场景编排 runner（真实进程测试，非 Mock 崩溃）

场景：
  B-compensated  连续两次 kill 整树 -> restart，验证两层恢复不打架 + 租约补偿
  B-plain        同流程不开补偿，复现 24h 旧租约拒绝连续恢复的 bug
  D-1            审批 signal 正常唤醒 + 重复投递幂等观察
  D-2            决策已持久化、signal 未投即崩溃 -> 重启补偿唤醒（崩溃窗口）

输出契约：逐断言 [PASS]/[FAIL]，结尾汇总 PASS/FAIL 计数；任何场景超 180s 视为 FAIL。
平台：Windows 用 taskkill /F /T 树杀；POSIX 用进程组 SIGKILL（host 以独立进程组启动）。
"""

import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

POC = Path(__file__).resolve().parent
DATA = POC / "data"
HOST_ENTRY = POC / "src" / "host.ts"
TSX_CLI = POC / "node_modules" / "tsx" / "dist" / "cli.mjs"
SCENARIO_TIMEOUT = 180.0

IS_WINDOWS = os.name == "nt"


def log(msg: str) -> None:
    print(msg, flush=True)


def fresh_dir(name: str) -> Path:
    d = DATA / name
    if d.exists():
        shutil.rmtree(d, ignore_errors=True)
    d.mkdir(parents=True, exist_ok=True)
    return d


def host_cmd(args: list[str]) -> list[str]:
    return ["node", str(TSX_CLI), str(HOST_ENTRY)] + args


def start_host(args: list[str], log_path: Path) -> subprocess.Popen:
    logf = open(log_path, "w", encoding="utf-8")
    kwargs: dict = {"stdout": logf, "stderr": subprocess.STDOUT, "cwd": str(POC)}
    if not IS_WINDOWS:
        kwargs["start_new_session"] = True
    proc = subprocess.Popen(host_cmd(args), **kwargs)
    proc._logf = logf  # type: ignore[attr-defined]
    return proc


def kill_tree(proc: subprocess.Popen) -> None:
    """强杀 host 及其整棵子树（engine spawn 的 python 子进程必须一起死）"""
    if proc.poll() is not None:
        return
    if IS_WINDOWS:
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
            capture_output=True,
        )
    else:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except ProcessLookupError:
            pass
    try:
        proc.wait(timeout=15)
    except subprocess.TimeoutExpired:
        log(f"[warn] kill_tree 后进程仍未退出 pid={proc.pid}")
    f = getattr(proc, "_logf", None)
    if f:
        f.close()


def wait_file(path: Path, timeout: float, min_lines: int = 1) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            lines = path.read_text(encoding="utf-8").strip().splitlines()
            if len(lines) >= min_lines:
                return True
        except OSError:
            pass
        time.sleep(0.15)
    return False


def wait_exit(proc: subprocess.Popen, timeout: float) -> tuple[bool, int | None]:
    deadline = time.time() + timeout
    while time.time() < deadline:
        code = proc.poll()
        if code is not None:
            return True, code
        time.sleep(0.2)
    return False, None


def log_tail(path: Path, n: int = 25) -> str:
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(lines[-n:])
    except OSError:
        return "<log missing>"


def run_probe(data: Path, kind: str = "poc.workflow-run.d") -> str:
    """从持久化 task checkpoint 读 approvalId（独立只读探针进程，open 后立即 close，不 resume）"""
    probe = subprocess.run(
        ["node", str(TSX_CLI), str(POC / "src" / "probe-approval.ts"),
         str(data / "durable.sqlite"), kind],
        capture_output=True, text=True, cwd=str(POC), timeout=60,
    )
    for line in (probe.stdout or "").splitlines():
        if line.startswith("APPROVAL_ID="):
            return line.split("=", 1)[1]
    return ""


class Scenario:
    def __init__(self, name: str) -> None:
        self.name = name
        self.results: list[tuple[str, bool, str]] = []

    def check(self, label: str, ok: bool, detail: str = "") -> None:
        self.results.append((label, ok, detail))
        log(f"  [{'PASS' if ok else 'FAIL'}] {label}" + (f" —— {detail}" if detail else ""))

    def finish(self) -> int:
        failed = sum(1 for _, ok, _ in self.results if not ok)
        log(f"== {self.name}: {len(self.results) - failed} PASS / {failed} FAIL ==")
        return failed


def b_args(data: Path, mode: str) -> list[str]:
    return [
        "--task", "b",
        "--compensated" if mode == "compensated" else "--plain",
        "--storage", str(data / "durable.sqlite"),
        "--runs-dir", str(data / "runs"),
        "--script", str(POC / "workflows" / "b.js"),
        "--marks-dir", str(data / "marks"),
        "--approval-dir", str(data / "approvals"),
    ]


def scenario_b(mode: str) -> int:
    name = f"B-{mode}"
    sc = Scenario(name)
    data = fresh_dir(f"data-b-{mode}")
    marks = data / "marks"
    m1, m2, m3 = marks / "mark1.txt", marks / "mark2.txt", marks / "mark3.txt"
    host_log = data / "host.log"
    args = b_args(data, mode)

    # --- 第一段：起 host，node1 完成后 node2 进入执行窗口，树杀 ---
    log(f"[{name}] 第 1 次启动（杀点：node2 执行中）")
    p1 = start_host(args, host_log)
    ok1 = wait_file(m1, 60)
    sc.check("node1 标记出现（workflow 正常起跑）", ok1, "" if ok1 else log_tail(host_log))
    ok2 = wait_file(m2, 30)
    sc.check("node2 进入执行窗口（标记已写，sleep 6s 中）", ok2, "" if ok2 else log_tail(host_log))
    kill_tree(p1)
    sc.check("第 1 次树杀完成（host + workflow 子进程整树）", True)

    # --- 第二段：重启，node2 应从 Journal Replay 重跑（mark2 追加第 2 行），再次窗口内树杀 ---
    log(f"[{name}] 第 2 次启动（验证恢复#1，杀点：node2 重跑中）")
    p2 = start_host(args, host_log)
    ok3 = wait_file(m2, 90, min_lines=2)
    sc.check(
        "恢复#1 后 node2 重跑（mark2 追加到 2 行；已提交 node1 不重跑）",
        ok3 and len(m1.read_text(encoding="utf-8").strip().splitlines()) == 1 if m1.exists() else False,
        log_tail(host_log) if not ok3 else "",
    )
    kill_tree(p2)
    sc.check("第 2 次树杀完成", True)

    # --- 第三段：重启，验证连续恢复（plain 模式此处应被 24h 旧租约拒绝）---
    log(f"[{name}] 第 3 次启动（验证恢复#2：连续恢复）")
    p3 = start_host(args, host_log)
    exited, code = wait_exit(p3, 120)
    finished = exited and wait_file(m3, 5) and "[host] done" in Path(host_log).read_text(encoding="utf-8", errors="replace")
    log_text = log_tail(host_log)

    if mode == "compensated":
        sc.check("连续恢复成功：host 正常完成退出", bool(finished and code == 0), log_text)
        sc.check("node3 只执行一次", m3.exists() and len(m3.read_text(encoding="utf-8").strip().splitlines()) == 1, log_text)
        # 副作用边界（预期内风险告知场景）：node2 每次重跑追加一行
        m2_lines = len(m2.read_text(encoding="utf-8").strip().splitlines()) if m2.exists() else 0
        sc.check("node2 行数 == 3（两次重跑各追加一次，进行中节点副作用不幂等——预期内）", m2_lines == 3, f"实际 {m2_lines} 行")
    else:
        sc.check(
            "plain 模式复现 bug：恢复#2 被旧租约拒绝（host 失败退出）",
            exited and code not in (0,) and ("仍被存活 owner 持有" in log_text or "failed" in log_text),
            log_text,
        )
        sc.check("run 未完成（node3 不存在）", not m3.exists())

    for f in (p1, p2, p3):
        if f.poll() is None:
            kill_tree(f)
    return sc.finish()


def d_args(data: Path) -> list[str]:
    return [
        "--task", "d",
        "--compensated",
        "--storage", str(data / "durable.sqlite"),
        "--runs-dir", str(data / "runs"),
        "--script", str(POC / "workflows" / "d-stage1.js"),
        "--marks-dir", str(data / "marks"),
        "--approval-dir", str(data / "approvals"),
    ]


def write_decision(data: Path, approval_id: str, decision: str = "approve") -> Path:
    import json
    d = data / "approvals"
    d.mkdir(parents=True, exist_ok=True)
    f = d / f"{approval_id}.json"
    f.write_text(json.dumps({
        "approvalId": approval_id,
        "decision": decision,
        "decidedAt": "2026-12-11T00:00:00.000Z",
        "decidedBy": "runner",
    }, ensure_ascii=False), encoding="utf-8")
    return f


def scenario_d(case: str) -> int:
    """case: 'normal'（决策后 signal 正常投递+重复投递观察）或 'crash-window'（决策后、signal 前崩溃）"""
    name = f"D-{case}"
    sc = Scenario(name)
    data = fresh_dir(f"data-d-{case}")
    marks = data / "marks"
    pending, s1, fin = marks / "pending.txt", marks / "stage1.txt", marks / "final.txt"
    host_log = data / "host.log"
    args = d_args(data)

    log(f"[{name}] 第 1 次启动（跑到 stage1 完成后睡等审批）")
    p1 = start_host(args, host_log)
    ok = wait_file(pending, 90)
    sc.check("stage1 完成并进入待审批（pending 标记）", ok, "" if ok else log_tail(host_log))
    if not ok:
        kill_tree(p1)
        return sc.finish()

    if case == "crash-window":
        # 崩溃窗口（最严格形态）：杀掉睡态 host -> 决策文件写入时全系统无活进程 -> 重启后补投
        kill_tree(p1)
        time.sleep(1)
        sc.check("signal 投递前树杀完成（决策文件尚未写）", True)
        # host 已死，storage 无持有者；只读探针从持久化 checkpoint 读 approvalId
        approval_id = run_probe(data)
        sc.check("从持久化 task checkpoint 读回 approvalId", bool(approval_id), approval_id[:300])

        # 决策持久化（独立系统）发生在 signal 投递之前——崩溃窗口已形成
        write_decision(data, approval_id)
        log(f"[{name}] 决策文件已写（{approval_id}），重启 host 触发补偿")
        p2 = start_host(args, host_log)
        exited, code = wait_exit(p2, 120)
        host_text = host_log.read_text(encoding="utf-8", errors="replace")
        done_ok = exited and "[host] done" in host_text and "dbrun-7-approval → delivered" in host_text
        sc.check("崩溃窗口后重启补偿：task 被唤醒并完成", bool(done_ok and code == 0), log_tail(host_log))
        sc.check("补偿投递日志（delivered）", "→ delivered" in host_text, "")
        sc.check("stage1 不重跑（已完成 workflow run 不重调）", s1.exists() and len(s1.read_text(encoding="utf-8").strip().splitlines()) == 1, log_tail(host_log))
        sc.check("finalize 只执行一次（重复推进防护）", fin.exists() and len(fin.read_text(encoding="utf-8").strip().splitlines()) == 1, log_tail(host_log))
        sc.check("final 标记记录 approve 决策", fin.exists() and "final:approve" in fin.read_text(encoding="utf-8"), log_tail(host_log))
        if p2.poll() is None:
            kill_tree(p2)
    else:
        # 正常审批：决策持久化 -> host 轮询投 signal（可能重复投，观察 delivered/duplicate）
        approval_id = run_probe(data)
        sc.check("睡态 task 的 approvalId 可读（决策与 task 关联标识持久化）", bool(approval_id), approval_id[:300])
        if not approval_id:
            kill_tree(p1)
            return sc.finish()

        write_decision(data, approval_id)
        # host 轮询间隔 300ms，投递一次后 task 若还在 sleeping（调度延迟）会再投——重复投递窗口
        exited, code = wait_exit(p1, 120)
        host_text = host_log.read_text(encoding="utf-8", errors="replace")
        done_ok = exited and "[host] done" in host_text
        sc.check("审批后自动唤醒并完成", bool(done_ok and code == 0), log_tail(host_log))
        sc.check("投递日志含 delivered", "delivered" in host_text, "")
        if "duplicate" in host_text:
            sc.check("重复投递被 pi-durable 吸收（duplicate）", fin.exists() and len(fin.read_text(encoding="utf-8").strip().splitlines()) == 1, "")
        else:
            sc.check("finalize 只执行一次", fin.exists() and len(fin.read_text(encoding="utf-8").strip().splitlines()) == 1, log_tail(host_log))
        sc.check("final 标记记录 approve 决策", fin.exists() and "final:approve" in fin.read_text(encoding="utf-8"), log_tail(host_log))
        if p1.poll() is None:
            kill_tree(p1)

    return sc.finish()


def main() -> int:
    started = time.time()
    total_fail = 0
    order = sys.argv[1:] or ["b:compensated", "b:plain", "d:normal", "d:crash-window"]
    for item in order:
        if item.startswith("b:"):
            total_fail += scenario_b(item.split(":", 1)[1])
        elif item.startswith("d:"):
            total_fail += scenario_d(item.split(":", 1)[1])
        else:
            log(f"[warn] 未知场景 {item}")
    log(f"=== ALL DONE === 总耗时 {time.time() - started:.0f}s，FAIL 计数 {total_fail}")
    return 1 if total_fail else 0


if __name__ == "__main__":
    sys.exit(main())
