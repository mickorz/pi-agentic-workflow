# Windows 中文环境 subprocess text=True 读 cmd 输出炸 UnicodeDecodeError

## 问题现象

`wf-pkg-link` skill 自测时，`subprocess.run(["cmd","/c","mklink",...], capture_output=True, text=True)` 每次调用都抛：

```
Exception in thread Thread-1 (_readerthread):
UnicodeDecodeError: 'utf-8' codec can't decode byte 0xb4 in position 208: invalid start byte
```

子进程本身执行成功（链已建出），但 stdout/stderr 读取线程崩溃，错误信息捕获不可靠。

## 排查过程

- `0xb4` 是 GBK 双字节首字节范围——中文 Windows 的 cmd 输出是 OEM/GBK 编码；
- Python 3.14 在本机 UTF-8 mode 下 `text=True` 按 utf-8 解码，GBK 字节流直接炸；
- 首次跑测试 30/30 PASS 但满屏线程异常栈，属"功能过、日志炸"型隐性坑。

## 根因

`text=True` 只开文本模式，解码用默认编码（此处 utf-8），与 cmd 的 GBK 输出编码不匹配。

## 解决方案

对会调 Windows 原生命令（cmd/pwsh 等）的 subprocess 显式声明容错：

```python
subprocess.run([...], capture_output=True, text=True, encoding="utf-8", errors="replace")
```

只依赖 `returncode` + 落盘结果判断成败，stderr 文本仅作展示（乱码可容忍）。若需正确解码中文消息可改 `encoding="mbcs"`，但通用脚本不建议依赖本机代码页。

## 预防/注意事项

- 仓库内任何 Python 脚本 subprocess 调 Windows 原生命令时，统一带 `encoding="utf-8", errors="replace"`；
- 判成败靠 returncode 与副作用验证，不靠解析本地化错误文案（中文 Windows 文案随系统语言变）；
- 首例记录于 `.pi/skills/wf-pkg-link`（2026-12-10）。
