export const meta = {
  name: "poc_d_stage2",
  description: "D 场景第二段：按审批决策写最终标记（finalize run，幂等重入）",
}

phase("consume")
const marks = args.marksDir
const fin = marks + "/final.txt"

await sequence([
  () => command({
    executable: "python",
    args: ["-c", "import sys,json; open(sys.argv[1], 'a').write('final:' + sys.argv[2] + '\\n')", fin, String(args.decision)],
    label: "stage2-final",
  }),
])
return { decision: String(args.decision) }
