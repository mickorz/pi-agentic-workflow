export const meta = {
  name: "poc_b_recovery",
  description: "B 场景：3 个 command 节点，标记文件追加写（副作用可观测），node2 长窗口供崩溃注入",
}

phase("chain")
const marks = args.marksDir
const m1 = marks + "/mark1.txt"
const m2 = marks + "/mark2.txt"
const m3 = marks + "/mark3.txt"

await sequence([
  () => command({
    executable: "python",
    args: ["-c", "import sys; open(sys.argv[1], 'a').write('node1\\n')", m1],
    label: "node1-quick",
  }),
  () => command({
    executable: "python",
    args: ["-c", "import sys,time; open(sys.argv[1], 'a').write('node2\\n'); time.sleep(6)", m2],
    label: "node2-slow-window",
    timeoutMs: 120000,
  }),
  () => command({
    executable: "python",
    args: ["-c", "import sys; open(sys.argv[1], 'a').write('node3\\n')", m3],
    label: "node3-quick",
  }),
])
return { done: true }
