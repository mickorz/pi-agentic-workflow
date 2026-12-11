/**
 * host.ts —— POC 宿主：pi-durable Harness 与 WorkflowEngine 同进程驻留（4.3 驻留方案）
 *
 * 单写者约束的满足方式：Harness 与 engine 在同一进程（单进程多存储合法），
 * workflow 的 command 子进程由本进程 spawn，进程树可被 taskkill /T 整树击杀。
 *
 * 职责：
 *  1. 打开 SQLite storage + Harness，注册 task 定义
 *  2. 首次创建 task（scanTasks 找回既有 task）
 *  3. harness.resume() 唤醒未完成工作
 *  4. D 模式：轮询决策文件（独立持久化）→ 发现新决策 → tx.signal 投递（写进程内部投递，
 *     不跨进程——单写者约束下 signal 只能由写者投）
 *  5. 所有相关 task 终态后退出
 *
 * CLI：
 *   tsx src/host.ts --task b|d --mode plain|compensated --storage <sqlite> --runs-dir <dir>
 *       --script <workflow.js> --marks-dir <dir> --approval-dir <dir>
 */

import fs from "node:fs";
import path from "node:path";
import type { TaskId } from "@earendil-works/pi-durable";
import type { JsonValue } from "@earendil-works/chord/json";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createModels } from "@earendil-works/pi-ai/models";
import { createWorkflowEngine } from "@pi-agentic-workflow/core";
import { JsonlPersistence } from "@pi-agentic-workflow/storage-jsonl";
import { LeaseCompensatingPersistence } from "./lease-persistence.js";
import { NodeSpawnCommandExecutor } from "./spawn-executor.js";
import { createBTask, createDTask, ApprovalSignal } from "./tasks.js";
import { readApproval } from "./approval.js";

interface Args {
  task: "b" | "d";
  mode: "plain" | "compensated";
  storage: string;
  runsDir: string;
  script: string;
  marksDir: string;
  approvalDir: string;
}

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const get = (flag: string): string => {
    const idx = argv.indexOf(flag);
    if (idx < 0) throw new Error(`缺少参数 ${flag}`);
    return argv[idx + 1]!;
  };
  return {
    task: get("--task") as "b" | "d",
    mode: (argv.includes("--compensated") ? "compensated" : "plain") as "plain" | "compensated",
    storage: get("--storage"),
    runsDir: get("--runs-dir"),
    script: get("--script"),
    marksDir: get("--marks-dir"),
    approvalDir: get("--approval-dir"),
  };
}

async function main(): Promise<void> {
  const args = parseArgs();
  fs.mkdirSync(args.runsDir, { recursive: true });
  fs.mkdirSync(args.marksDir, { recursive: true });
  fs.mkdirSync(path.dirname(args.storage), { recursive: true });

  // persistence：compensated 模式包装租约补偿 adapter（core 不改）
  const rawPersistence = new JsonlPersistence({ baseDir: args.runsDir });
  const persistence =
    args.mode === "compensated" ? new LeaseCompensatingPersistence(rawPersistence) : rawPersistence;

  const engine = createWorkflowEngine({
    persistence,
    // POC 场景无 agent 节点：注入永不调用的 fake runner（engine 强制要求注入，core 无默认实现）
    runner: { run: async () => { throw new Error("POC workflow 不应调用 agent()"); } },
    commandExecutor: new NodeSpawnCommandExecutor(),
    baseDir: args.runsDir,
    eventsToDisk: true,
  });

  const registry = createRegistry();
  registry.install({
    name: "poc-bridge",
    tasks: [args.task === "b" ? createBTask(engine) : createDTask(engine)],
  });

  const context = BACKGROUND_CONTEXT;
  const models = createModels();
  const storage = await openNodeSqliteStorage(args.storage);
  const harness = await Harness.open(storage, { models, registry, onReport: (report) => {
    const anyReport = report as { kind?: string; reason?: string; error?: unknown };
    if (anyReport.kind === "task_faulted" || anyReport.reason) {
      console.log(`[host] report: ${JSON.stringify(report)}`);
    }
  } }, context);

  try {
    // 找回既有 task（重启路径）；没有则创建（首启路径）
    const root = await harness.root(context);

    const found = await root.commit(async (tx) => {
      const page = await tx.scanTasks({ kind: args.task === "b" ? "poc.workflow-run.b" : "poc.workflow-run.d" }, 10);
      return page.items[0]?.id;
    }, context);

    const input = {
      scriptPath: path.resolve(args.script),
      runsDir: path.resolve(args.runsDir),
      marksDir: path.resolve(args.marksDir),
    };

    let taskId: TaskId<JsonValue>;
    if (found) {
      taskId = found;
      console.log(`[host] 找回既有 task ${String(taskId)}`);
    } else if (args.task === "b") {
      taskId = await root.commit((tx) => tx.createTask(createBTask(engine), input, { ownership: { kind: "conversation" } }), context);
      console.log(`[host] 创建 task ${String(taskId)}`);
    } else {
      taskId = await root.commit((tx) => tx.createTask(createDTask(engine), input, { ownership: { kind: "conversation" } }), context);
      console.log(`[host] 创建 task ${String(taskId)}`);
    }

    // 唤醒上一进程留下的未完成工作（睡着的 task / 未完成 phase）
    harness.resume();

    // 轮询循环：等终态；D 模式兼做决策扫描与 signal 投递（崩溃窗口补偿=重启后本循环再扫一遍）
    const deadline = Date.now() + 15 * 60_000;
    while (Date.now() < deadline) {
      const record = await root.commit((tx) => tx.task(taskId), context);
      if (!record) throw new Error("task 记录消失");
      if (record.state.status === "terminal") {
        const outcome = record.state.outcome;
        console.log(`[host] task 终态：${JSON.stringify(outcome)}`);
        if (outcome?.status !== "completed") process.exitCode = 1;
        break;
      }
      if (args.task === "d" && record.state.status === "sleeping") {
        // 决策文件（独立持久化）已有 → 投 signal；pi-durable 层重复投递返回 duplicate（天然幂等）
        const checkpoint = record.state.checkpoint as { approvalId?: string };
        const approvalId = checkpoint.approvalId;
        if (approvalId) {
          const decision = readApproval(args.approvalDir, approvalId);
          if (decision) {
            const result = await root.commit(
              (tx) => tx.signal(taskId, ApprovalSignal, approvalId, {
                decision: decision.decision,
                decidedAt: decision.decidedAt,
              }),
              context,
            );
            console.log(`[host] 投递审批 signal：${approvalId} → ${result}`);
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await harness.close(context);
    console.log("[host] done");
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
