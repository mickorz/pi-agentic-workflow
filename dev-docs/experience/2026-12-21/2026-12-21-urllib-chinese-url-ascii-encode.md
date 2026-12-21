# urllib 下载含中文文件名 URL 报 ascii codec 错（fgui-image-mcp 实录）

> 2026-12-21，`.pi/skills/fgui-image-mcp/scripts/mcp_client.py` 开发验证时踩到。

## 问题现象

`task 35146` 轮询到生图完成、拿到图片 URL 后，下载阶段报：

```
UnicodeEncodeError: 'ascii' codec can't encode characters in position 48-49: ordinal not in range(128)
```

且退出码 4，无下载产物。诡异点：`sys.stdout.encoding` 自始至终是 utf-8，
终端 locale 也是 `en_US.UTF-8`，与编码环境无关。

## 排查过程

1. 初步误判为「输出重定向中文 print 编码问题」——加了 `sys.stdout.reconfigure(utf-8)`
   无效（那条是另一个真实小坑，见下）；
2. 手动复现 `poll_task_result` 却 "poll ok"（时机差：手动跑时任务已完成且**下载那步没走到**）；
3. 给 `main()` except 分支加 `traceback.print_exc()`，完整堆栈指向：

```
http/client.py, in _encode_request
    return request.encode('ascii')
```

## 根因

远程返回的图片 URL 文件名含中文：`.../task_35146/MCP生成-1797843556_A_001.png`
（position 48-49 恰是"生成"两个中文字符）。`urllib.request.urlopen` →
`http.client.putrequest` 对请求行做 **`encode('ascii')`**，非 ASCII URL 直接炸。

原版 xc-spec-clarify 的 `mcp_client.py` 用 httpx，httpx 的 URL 类型会自动做
IRI→URI percent-encode，所以同一服务同一 URL 从不炸——换 urllib 后差异暴露。

## 解决方案

下载前对 URL 做 percent-encode（只编非安全字符，路径结构与查询串原样保留）：

```python
safe_url = urllib.parse.quote(url, safe=":/?&=#+%@!,$;*()[]~-._")
req = urllib.request.Request(safe_url, headers=...)
```

修复后下载成功，产物为合法 PNG（magic `89504e470d0a1a0a`）。

## 预防/注意事项

1. **urllib 从 stdlib 换掉 httpx/requests 时，URL percent-encode 是必查差异项**：
   httpx/requests 会自动编码非 ASCII URL，urllib 不会（请求行 ascii、Host 头亦受限）；
2. 排查此类问题别先入为主怀疑 stdout 编码——`UnicodeEncodeError` 可能来自
   网络栈而不是 print；完整 traceback 是唯一可靠证据；
3. 顺带记录同日另一坑：**Windows 下 Python stdout 重定向到文件/管道时，
   若 locale 回落（部分环境）中文 print 会炸**，CLI 入口统一加
   `sys.stdout.reconfigure(encoding="utf-8", errors="replace")`（AttributeError 兜底）可防。

## 关联

- skill：`.pi/skills/fgui-image-mcp/`（`_get()` 已内置修复）
- 设计文档：`dev-docs/design/2026-12-21/2026-12-21-fgui-image-mcp生图skill设计.md`
- 原始摸底：xc-spec-clarify `Docs/2026-12-21/FGUI-AI生图调用方式与配置速查.md`
