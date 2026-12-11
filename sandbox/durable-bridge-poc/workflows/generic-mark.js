export const meta = {
  name: "poc_mark",
  description: "A/C/E 通用标记节点：向 marksDir/<mark>.txt 追加一行（内容=content 缺省 mark）",
}

phase("mark")
const file = args.marksDir + "/" + args.mark + ".txt"
const content = args.content !== undefined ? String(args.content) : String(args.mark)

await command({
  executable: "python",
  args: ["-c", "import sys; open(sys.argv[1], 'a', encoding='utf-8').write(sys.argv[2] + '\\n')", file, content],
  label: "mark-" + String(args.mark),
})
return { marked: String(args.mark) }
