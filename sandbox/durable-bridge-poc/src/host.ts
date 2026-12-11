/**
 * host.ts —— POC 宿主：pi-durable Harness 与 WorkflowEngine 同进程驻留（4.3 驻留方案）
 *
 * 单写者约束的满足方式：Harness 与 engine 在同一进程（单进程多存储合法），
 * workflow 的 command 子进程由本进程 spawn，进程树可被 taskkill /T 整树击杀。
 *
 * CLI：
 *   tsx src/host.ts --task b|d|a|c|e1|e3 [--compensated] [--storage ...] [--runs-dir ...]
 *       [--script ...] [--marks-dir ...] [--approval-dir ...]
 *       [--request-id X]（Bridge requestId 契约；缺省 req-<task>）
 *       [--exit-on-sleeping]（C 场景：task 进入 sleeping 即退出，不占 Worker）
 *       [--duplicate-submit]（E3：进程内并发重复提交观察去重）
 */

import fs from "node:fs";
import path from "node:path";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createModels } from "@earendil-works/pi-ai/models";
import { createWorkflowEngine } from "@pi-agentic-workflow/core";
import { JsonlPersistence } from "@pi-agentic-workflow/storage-jsonl";
import { LeaseCompensatingPersistence } from "./lease-persistence.js";
import { NodeSpawnCommandExecutor } from "./spawn-executor.js";
import {
  createBTask,
  createDTask,
  createGraphTask,
  createGraphSubTask,
  createSleepTask,
  ApprovalSignal,
} from "./tasks.js";
import { createOrReuseTask } from "./bridge.js";
import { readApproval } from "./approval.js";

type TaskKind = "b" | "d" | "a" | "c" | "e1" | "e3";

interface Args {
  task: TaskKind;
  compensated: boolean;
  storage: string;
  runsDir: string;
  script: string;
  marksDir: string;
  approvalDir: string;
  requestId: string;
  exitOnSleeping: boolean;
  duplicateSubmit: boolean;
}

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const get = (flag: string): string => {
    const idx = argv.indexOf(flag);
    if (idx < 0) throw new Error(`缺少参数 ${flag}`);
    return argv[idx + 1]!;
  };
  const opt = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag);
    return idx < 0 ? undefined : argv[idx + 1];
  };
  return {
    task: get("--task") as TaskKind,
    compensated: argv.includes("--compensated"),
    storage: get("--storage"),
    runsDir: get("--runs-dir"),
    script: get("--script"),
    marksDir: get("--marks-dir"),
    approvalDir: opt("--approval-dir") ?? path.join(path.dirname(args0(argv, "--storage")), "approvals"),
    requestId: opt("--request-id") ?? "",
    exitOnSleeping: argv.includes("--exit-on-sleeping"),
    duplicateSubmit: argv.includes("--duplicate-submit"),
  };
}

// --storage 出现位置反查（approvalDir 缺省时的目录基准）
function args0(argv: string[], flag: string): string {
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1]! : "";
}

async function main(): Promise<void> {
  const args = parseArgs();
  const requestId = args.requestId || `req-${args.task}`;
  fs.mkdirSync(args.runsDir, { recursive: true });
  fs.mkdirSync(args.marksDir, { recursive: true });
  fs.mkdirSync(path.dirname(args.storage), { recursive: true });

  // persistence：compensated 模式包装租约补偿 adapter（core 不改）
  const rawPersistence = new JsonlPersistence({ baseDir: args.runsDir });
  const persistence = args.compensated ? new LeaseCompensatingPersistence(rawPersistence) : rawPersistence;

  const engine = createWorkflowEngine({
    persistence,
    // POC 场景无 agent 节点：注入永不调用的 fake runner（engine 强制要求注入，core 无默认实现）
    runner: { run: async () => { throw new Error("POC workflow 不应调用 agent()"); } },
    commandExecutor: new NodeSpawnCommandExecutor(),
    baseDir: args.runsDir,
    eventsToDisk: true,
  });

  // 注册全部 task 类型：重启后找回的 task 可能是任一类型
  const registry = createRegistry();
  registry.install({
    name: "poc-bridge",
    tasks: [
      createBTask(engine),
      createDTask(engine),
      createGraphTask(engine),
      createGraphSubTask(engine),
      createSleepTask(engine, 10_000),
    ],
  });

  const context = BACKGROUND_CONTEXT;
  const models = createModels();
  const storage = await openNodeSqliteStorage(args.storage);
  const harness = await Harness.open(storage, { models, registry, onReport: (report) => {
    const anyReport = report as { kind?: string; reason?: string };
    if (anyReport.kind === "task_faulted" || anyReport.reason) {
      console.log(`[host] report: ${JSON.stringify(report)}`);
    }
  } }, context);

  try {
    const root = await harness.root(context);
    const resolvedScript = path.resolve(args.script);
    const resolvedRuns = path.resolve(args.runsDir);
    const resolvedMarks = path.resolve(args.marksDir);

    // ---- 各场景的任务提交（全部走 Bridge requestId 契约）----
    type Pending = { taskId: import("@earendil-works/pi-durable").TaskId<never>; kindName: string };
    const pending: Pending[] = [];

    const submitOne = async (
      kindName: string,
      input: { requestId: string; scriptPath: string; runsDir: string; marksDir: string; fail?: boolean },
    ) => {
      const taskDef =
        kindName === "poc.workflow-run.b" ? createBTask(engine)
        : kindName === "poc.workflow-run.d" ? createDTask(engine)
        : kindName === "poc.graph" ? createGraphTask(engine)
        : kindName === "poc.sleep" ? createSleepTask(engine, 10_000)
        : createGraphSubTask(engine);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 分发器：kindName 已决定 task 类型
      const { taskId, reused } = await createOrReuseTask(root, taskDef as any, input as any, kindName, context);
      console.log(`[host] ${reused ? "复用" : "创建"} task ${String(taskId)}（requestId=${input.requestId}）`);
      return taskId;
    };

    if (args.task === "b" || args.task === "d") {
      const kindName = args.task === "b" ? "poc.workflow-run.b" : "poc.workflow-run.d";
      const taskId = await submitOne(kindName, {
        requestId,
        scriptPath: resolvedScript,
        runsDir: resolvedRuns,
        marksDir: resolvedMarks,
      });
      pending.push({ taskId: taskId as never, kindName });
    } else if (args.task === "a") {
      const taskId = await submitOne("poc.graph", {
        requestId,
        scriptPath: resolvedScript,
        runsDir: resolvedRuns,
        marksDir: resolvedMarks,
      });
      pending.push({ taskId: taskId as never, kindName: "poc.graph" });
    } else if (args.task === "c") {
      const taskId = await submitOne("poc.sleep", {
        requestId,
        scriptPath: resolvedScript,
        runsDir: resolvedRuns,
        marksDir: resolvedMarks,
      });
      pending.push({ taskId: taskId as never, kindName: "poc.sleep" });
    } else if (args.task === "e1") {
      // 一个 Harness 三个并发 B 型 task，各自独立标记目录（状态互不污染）
      for (const n of ["t1", "t2", "t3"]) {
        const sub = path.join(resolvedMarks, n);
        fs.mkdirSync(sub, { recursive: true });
        const taskId = await submitOne("poc.workflow-run.b", {
          requestId: `${requestId}-${n}`,
          scriptPath: resolvedScript,
          runsDir: resolvedRuns,
          marksDir: sub,
        });
        pending.push({ taskId: taskId as never, kindName: "poc.workflow-run.b" });
      }
    } else if (args.task === "e3") {
      // 并发重复提交：同 requestId ×2 并发 + 不同 requestId ×1，断言只产生 2 个 task
      const mk = (rid: string) => submitOne("poc.workflow-run.b", {
        requestId: rid,
        scriptPath: resolvedScript,
        runsDir: resolvedRuns,
        marksDir: resolvedMarks,
      });
      const results = await Promise.all([mk(requestId), mk(requestId), mk(`${requestId}-other`)]);
      const unique = new Set(results.map((r) => String(r)));
      console.log(`[host] 提交 3 次（2 同 requestId 并发 + 1 异）→ 唯一 task 数 ${unique.size}`);
      for (const r of results) pending.push({ taskId: r as never, kindName: "poc.workflow-run.b" });
    }

    // 唤醒上一进程留下的未完成工作（睡着的 task / 未完成 phase）
    harness.resume();

    // 轮询循环：等全部终态；--exit-on-sleeping 时任一 sleeping 即退出；D 兼做决策扫描投递
    const deadline = Date.now() + 15 * 60_000;
    let slept = false;
    let sleepStreak = 0;
    while (Date.now() < deadline) {
      const records = await root.commit(async (tx) => {
        const out: Array<{ id: string; status: string; outcome: unknown; checkpoint: unknown }> = [];
        for (const p of pending) {
          const record = await tx.task(p.taskId as never);
          if (record) {
            out.push({
              id: String(record.id),
              status: record.state.status,
              outcome: record.state.status === "terminal" ? record.state.outcome : undefined,
              checkpoint: "checkpoint" in record.state ? record.state.checkpoint : undefined,
            });
          }
        }
        return out;
      }, context);

      const allTerminal = records.length > 0 && records.every((r) => r.status === "terminal");
      if (allTerminal) {
        for (const r of records) {
          const outcome = r.outcome as { status?: string } | undefined;
          console.log(`[host] task ${r.id} 终态：${JSON.stringify(outcome)}`);
          if (outcome?.status !== "completed") process.exitCode = 1;
        }
        break;
      }
      if (args.exitOnSleeping && records.some((r) => r.status === "sleeping")) {
        // 给 resume() 的唤醒调度留窗口：deadline 刚过的 due sleep 在几百毫秒内会转 running，
        // 连续多次仍 sleeping 才认定真睡（否则会把正在唤醒中的 task 误判为睡眠而提前杀进程）
        sleepStreak += 1;
        if (sleepStreak >= 5) {
          console.log(`[host] task sleeping（${records.map((r) => `${r.id}:${r.status}`).join(", ")}），进程退出不占 Worker`);
          slept = true;
          break;
        }
      } else {
        sleepStreak = 0;
      }
      // D 场景：决策文件（独立持久化）已有 → 投 signal；重复投递返回 duplicate（天然幂等）
      if (args.task === "d") {
        const sleeping = records.find((r) => r.status === "sleeping");
        if (sleeping) {
          const checkpoint = sleeping.checkpoint as { approvalId?: string } | undefined;
          const approvalId = checkpoint?.approvalId;
          if (approvalId) {
            const decision = readApproval(args.approvalDir, approvalId);
            if (decision) {
              const target = pending.find((p) => String(p.taskId) === sleeping.id);
              if (target) {
                const result = await root.commit(
                  (tx) => tx.signal(target.taskId as never, ApprovalSignal, approvalId, {
                    decision: decision.decision,
                    decidedAt: decision.decidedAt,
                  }),
                  context,
                );
                console.log(`[host] 投递审批 signal：${approvalId} → ${result}`);
              }
            }
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await harness.close(context);
    console.log(slept ? "[host] sleeping-exit" : "[host] done");
  } catch (err) {
    console.error("[host] 失败：", err instanceof Error ? err.message : err);
    try {
      await harness.close(context);
    } catch {
      /* close 失败不再吞错路径 */
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[host] 未捕获异常：", err);
  process.exit(1);
});
