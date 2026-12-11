/**
 * probe-approval.ts —— runner 用只读探针：从持久化 task checkpoint 读 approvalId / 状态
 *
 * readOnly 模式（E2 验收 + 与写进程并存）：Harness.open 传 readOnly: true，
 * open 不做恢复、不写 storage，可安全与存活写者并存（单写者约束只限写侧）。
 *
 * 用法：node node_modules/tsx/dist/cli.mjs src/probe-approval.ts <sqlite路径> <taskKind>
 * 输出：APPROVAL_ID=<id>，TASK_STATUS=<status>
 */

import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";

async function main(): Promise<void> {
  const storagePath = process.argv[2]!;
  const kind = process.argv[3] ?? "poc.workflow-run.d";
  const ctx = BACKGROUND_CONTEXT;
  const storage = await openNodeSqliteStorage(storagePath);
  // readOnly：观察者不恢复、不写，与写者并存
  const harness = await Harness.open(storage, { models: createModels(), registry: createRegistry(), readOnly: true }, ctx);
  const root = await harness.root(ctx);
  const id = await root.commit(
    async (tx) => (await tx.scanTasks({ kind }, 50)).items[0]?.id,
    ctx,
  );
  if (!id) {
    console.log("APPROVAL_ID=");
    console.log("TASK_STATUS=");
    console.log("TASK_COUNT=0");
  } else {
    const record = await root.commit((tx) => tx.task(id), ctx);
    const checkpoint = record && "checkpoint" in record.state
      ? (record.state.checkpoint as { approvalId?: string })
      : undefined;
    const total = await root.commit(async (tx) => (await tx.scanTasks({ kind }, 200)).items.length, ctx);
    console.log(`APPROVAL_ID=${checkpoint?.approvalId ?? ""}`);
    console.log(`TASK_STATUS=${record?.state.status ?? ""}`);
    console.log(`TASK_COUNT=${total}`);
  }
  await harness.close(ctx);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
