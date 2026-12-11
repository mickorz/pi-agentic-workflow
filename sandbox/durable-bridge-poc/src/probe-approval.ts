/**
 * probe-approval.ts —— runner 用：从持久化 task checkpoint 读 approvalId（只读，不 resume）
 *
 * 用法：node node_modules/tsx/dist/cli.mjs src/probe-approval.ts <sqlite路径> <taskKind>
 * 输出：APPROVAL_ID=<id>（找不到时输出 APPROVAL_ID=）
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
  const harness = await Harness.open(storage, { models: createModels(), registry: createRegistry() }, ctx);
  const root = await harness.root(ctx);
  const id = await root.commit(
    async (tx) => (await tx.scanTasks({ kind }, 10)).items[0]?.id,
    ctx,
  );
  if (!id) {
    console.log("APPROVAL_ID=");
  } else {
    const record = await root.commit((tx) => tx.task(id), ctx);
    const checkpoint = record?.state.status === "sleeping" || record?.state.status === "running"
      ? (record.state.checkpoint as { approvalId?: string })
      : undefined;
    console.log(`APPROVAL_ID=${checkpoint?.approvalId ?? ""}`);
  }
  await harness.close(ctx);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
