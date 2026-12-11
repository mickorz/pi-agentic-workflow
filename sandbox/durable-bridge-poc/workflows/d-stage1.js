export const meta = {
  name: "poc_d_stage1",
  description: "D 场景第一段：产出 artifact 并写 pending 标记（runner 据此写决策文件）",
}

phase("produce")
const marks = args.marksDir
const s1 = marks + "/stage1.txt"
const pending = marks + "/pending.txt"

await sequence([
  () => command({
    executable: "python",
    args: ["-c", "import sys; open(sys.argv[1], 'a').write('stage1\\n')", s1],
    label: "stage1-artifact",
  }),
  () => command({
    executable: "python",
    args: ["-c", "import sys; open(sys.argv[1], 'w').write('awaiting\\n')", pending],
    label: "stage1-pending",
  }),
])
return { produced: true }
