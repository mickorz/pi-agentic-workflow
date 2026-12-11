# durable-bridge POC

Pi Durable（1.9.1）与 Workflow Core 双层恢复系统的可行性验证沙盒。

- 评估文档：`dev-docs/research/2026-12-11/2026-12-11-pi-durable集成可行性评估.md`
- 执行报告：`dev-docs/progress-result/2026-12-11/2026-12-11-durable-bridge-POC-执行报告.md`

## 跑法

```bash
cd sandbox/durable-bridge-poc
npm install
python runner.py              # 四场景全量（B-compensated / B-plain / D-normal / D-crash-window）
python runner.py b:compensated  # 单场景
```

依赖根仓 packages（file: 协议引用 `packages/core`、`packages/storage-jsonl`），先在根目录 `npm run build`。

## 结构

- `src/host.ts`：驻留宿主（Harness + engine 同进程，单写者）
- `src/tasks.ts`：B/D 场景 durable task 定义（run 级 phase + runId 幂等重入）
- `src/lease-persistence.ts`：LeaseCompensatingPersistence（死亡 owner 租约补偿，core 不改）
- `src/probe-approval.ts`：只读探针（从持久化 checkpoint 读 approvalId）
- `workflows/`：B/D 的 workflow 脚本（标记文件追加写，副作用可观测）
- `runner.py`：真实进程编排（树杀/重启/断言，逐条 PASS/FAIL）

`data*/` 为运行产物，已 gitignore。
