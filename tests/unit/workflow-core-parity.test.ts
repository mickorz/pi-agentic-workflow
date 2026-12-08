/**
 * Batch 3 双宿主一致性：宿主 A（本仓）执行 parity 脚本并锁定 fixture
 * （宿主 B 侧的对比测试在 pi-code-mode：tests/workflow-core-bridge/parity.test.ts 读同一 fixture）
 * fixture 双向锁定：任何一侧 workflow-runtime 语义变更导致结果漂移，两侧测试同时报错。
 */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { runWorkflow } from "@pi-agentic-workflow/core"
import { JsonlPersistence } from "../../src/persistence/jsonl-persistence.js"
import { NodeSpawnCommandExecutor } from "../../src/adapters/node/node-spawn-command-executor.js"

export const PARITY_SCRIPT = `export const meta = { name: "parity", description: "双宿主一致性对比" }
phase("采集")
const a = await agent("collect")
const cmds = await parallel([
  async () => (await command({ executable: "node", args: ["-e", "console.log('c1')"] })).stdout.trim(),
  async () => (await command({ executable: "node", args: ["-e", "console.log('c2')"] })).stdout.trim(),
])
phase("加工")
const seq = await sequence([
  async (prev) => \`s1(\${prev})\`,
  async (prev) => \`s2(\${prev})\`,
])
const picked = await fallback([
  async () => { throw new Error("首选失败") },
  async () => "fallback-win",
])
const winner = await race([
  async () => new Promise((r) => setTimeout(() => r("slow"), 200)),
  async () => "fast",
])
await check(() => cmds[0] === "c1" && cmds[1] === "c2", "command 结果不符")
return { a, cmds, seq, picked, winner }`

const echoAgent = () => ({
  async run(prompt: string) {
    return { type: "text" as const, value: `v:${prompt}`, sessionId: "fake" }
  },
})

const FIXTURE = path.resolve("tests/fixtures/workflow-core-parity/expected.json")

test("宿主 A：parity 脚本执行 + fixture 锁定", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "parity-a-"))
  const runId = "parity-a"
  const pA = new JsonlPersistence({ baseDir: base })

  const result = await runWorkflow(PARITY_SCRIPT, {
    runId,
    agent: echoAgent(),
    commandExecutor: new NodeSpawnCommandExecutor(),
    persistence: pA,
    cwd: base,
    // 直调 runWorkflow 无 engine 缺省接线：journal 落盘由调用方接（engine 路径自动接）
    onAgentJournal: (entry) => void pA.appendJournal(runId, entry),
    onEvent: (event) => void pA.appendEvents({ runId, events: [event] }),
  })
  // 耐久点：result resolve 时 journal/事件已全落盘（B0-B 纪律），此处无需等待

  const actual = JSON.parse(JSON.stringify({ result: result.result, phases: result.phases })) as {
    result: unknown
    phases: string[]
  }

  // fixture 不存在（首次）→ 产出；存在 → 锁定比对
  if (!fs.existsSync(FIXTURE)) {
    fs.mkdirSync(path.dirname(FIXTURE), { recursive: true })
    fs.writeFileSync(FIXTURE, `${JSON.stringify(actual, null, 2)}\n`, "utf-8")
  }
  const expected = JSON.parse(fs.readFileSync(FIXTURE, "utf-8")) as { result: unknown; phases: string[] }
  assert.deepEqual(actual.result, expected.result, "结果 JSON 一致")
  assert.deepEqual(actual.phases, expected.phases, "阶段记录一致")

  // journal 落盘（resume 基础）：agent 1 条 + command 2 条
  const jA = await pA.loadJournal(runId)
  assert.equal(jA.size, 3, `journal 3 条（agent1+command2），实际 ${jA.size}`)
  // 事件序列完整
  const events = await pA.readEvents(runId)
  assert.equal(events[events.length - 1]?.type, "run.completed")
})
