---
name: fgui-image-mcp
display_name: FGUI 远程 MCP 生图通道
description: 通过远程 reskin-mcp 服务（gemini-3-pro-image，img2img 图生图 + VITMatte 去底）生图的通用客户端通道。五能力：上传参考图/生图任务/轮询/下载/去底透明 PNG。Use when 用户要走 fgui/art-test/gemini 生图通道、要图生图（参考图+提示词）、要去底抠图，或 FGUI 素材链路需要生图时。密钥走 secure.env（不入 git）。
description_zh: 远程 MCP 图生图与去底客户端：CLI 一条龙（上传→生图→轮询→下载）+ 协议说明 + 踩坑清单。
---

# FGUI 远程 MCP 生图通道（fgui-image-mcp）

远程 reskin-mcp 服务的通用生图客户端：**图生图（img2img）+ 高精度去底**。
能力本体来自 xc-spec-clarify 仓库 `fgui_art_generator` skill（协议层摸底文档：
`E:/WorkProjects/xc-spec-clarify/Docs/2026-12-21/FGUI-AI生图调用方式与配置速查.md`），
本 skill 只封装协议调用层，不绑 FGUI 排版链路——小绿书、文章配图等任何需要
"参考图 + 提示词 → 大图 → 去底"的场景都可调用。

## 密钥配置（先做这一步）

密钥**不入 git、不进文档**。两处二选一（环境变量优先）：

1. 环境变量：`FGUI_MCP_TOKEN`（可选 `FGUI_MCP_URL` 覆盖端点）；
2. 本目录 `secure.env`（KEY=VALUE 每行一条，模板见 `secure.env.example`）：

```
FGUI_MCP_TOKEN=<token 向用户索取，仓库与文档中均无明文>
```

缺 token 时脚本报 `[FAIL] 未找到 FGUI_MCP_TOKEN` 并退出码 2，不会明文兜底。
`secure.env` 已被 .gitignore 排除（`.pi/skills/*/secure.env`），确认改动不携带它。

## 用法（CLI 一条龙，标准库零依赖）

脚本：`.pi/skills/fgui-image-mcp/scripts/mcp_client.py`（python3，输出 `[OK]/[FAIL]/[WAIT]` 契约）。

```bash
S=".pi/skills/fgui-image-mcp/scripts/mcp_client.py"

# 0. 连通性自测（initialize 握手）
python3 "$S" doctor

# 1. 图生图一条龙：参考图 + 提示词 -> 下载成品（默认 gemini-3-pro-image / 16:9 / 2K）
python3 "$S" generate --ref <参考图.png> --prompt "<提示词>" --out out_raw.png

# 2. 只上传参考图（拿远程 path 给后续步骤复用）
python3 "$S" upload <参考图.png>

# 3. 轮询既有任务（断点续取，task_id 从 generate 输出拿）
python3 "$S" task <task_id> --out out_raw.png

# 4. 高精度去底 -> 透明 PNG（本地图或远程 URL；远程忙时加 --timeout 加大服务端等待）
python3 "$S" cutout --image out_raw.png --out out_cutout.png --timeout 300
python3 "$S" cutout --url <https://...> --out out_cutout.png
```

编程调用：`from mcp_client import RemoteMcpClient`（见脚本头部 docstring 流程图），
或按 SKILL 下方协议裸调（任何语言）。

## 固定参数（与 FGUI 版面几何绑定，不要乱改）

| 项 | 值 | 说明 |
| --- | --- | --- |
| model | `gemini-3-pro-image` | 唯一实测过的模型 |
| mode | `img2img` 默认 / `text2img` 已实测（2026-12-21 task 35358） | 有风格参考图时走 img2img（`--ref`）；纯 icon/无合适参考时走 text2img——**不要硬塞不相关参考图当噪声**（2026-12-21 教训：拿后台截图当“扁平风格”参考属不当沿用） |
| aspect_ratio | `16:9` | 默认；换比例只影响生图尺寸档，裁切靠下游自己处理 |
| image_size | `2K` | 实际产出 2048x1152（16:9 时） |
| num_outputs | 1 | |
| 轮询 | 间隔 3s，超时 300s | 排队慢时 `--timeout` 可加大 |
| 去底 | preset=general, detail_method=VITMatte, process_detail=true, timeout 180s | |

## 提示词纪律（FGUI 实战沉淀）

- **禁写尺寸/比例数字**（如"320x64"）——尺寸信息靠参考图/线框传达，写数字反而画蛇添足；
- 白底出图方便去底（要透明 PNG 时在提示词里注明"白色背景"）；
- 要"画面元素居中、不画文字编号"这类约束直接写进提示词。

## 退出码

`0` 成功 / `2` 输入缺失（如缺 token、img2img 缺 --ref）/ `4` 网络或 MCP 业务异常 / `130` 用户中断。

## 协议裸调（任何语言，脚本不可用时）

```text
POST https://external.xk-devops.com/art-test/mcp/
Headers: Authorization: Bearer <FGUI_MCP_TOKEN>
         Content-Type: application/json
         Accept: application/json, text/event-stream
         Mcp-Session-Id: <initialize 响应头返回值>

1) initialize  {"jsonrpc":"2.0","id":1,"method":"initialize","params":{
     "protocolVersion":"2024-11-05","capabilities":{},
     "clientInfo":{"name":"my-client","version":"1.0.0"}}}
   -> 响应头取 mcp-session-id；再发 notifications/initialized
2) tools/call upload_image  {"image_base64":"<b64>","filename":"a.png","mime_type":"image/png"}
   -> result.content[0].text（字符串化 JSON）里 image_path 为远程路径
3) tools/call generate_image {"prompt":"...","mode":"img2img","model":"gemini-3-pro-image",
     "aspect_ratio":"16:9","image_size":"2K","prototype_image_path":"<远程路径>","num_outputs":1}
   -> task_id
4) 每 3s tools/call get_task_result {"task_id":<id>,"timeout_seconds":30}
   -> status ∈ success/succeeded/completed/done/finished 取 images[0]（URL），
      带 Authorization 头 GET 下载
5) tools/call remove_background {"image_path":"<远程路径>","preset":"general",
     "detail_method":"VITMatte","process_detail":true,"timeout_seconds":180}
   -> result_url，带鉴权下载透明 PNG
```

注意：`result.content[0].text` 是字符串化 JSON 需再 `json.loads`；响应可能是
SSE（`data:` 行取最后一条）或普通 JSON，两种都要兼容。

## 踩坑清单（来自 xc-spec-clarify 实测，2026-12-21）

| 症状 | 处置 |
| --- | --- |
| 生图慢 / 超 300s | 远程排队，`--timeout` 加大即可；超时是诊断信号不是重试信号，先 `task <id>` 续查（2026-12-21 实测排队约 25 分钟出图） |
| cutout 报 `status=timeout` | 去底是同步等待（服务端 timeout_seconds，默认 180s），远程排队时直接超时退出；加大 `--timeout` 或换空闲时段重试（2026-12-21 复测：队列空闲时 300s 内顺利出图，排队是间歇性的） |
| 任务完成但无 images | 远端偶发，重提交任务 |
| remove_background 报失败 | 先确认输入不是全透明/单色图；必要时跳过去底看原图 |
| 缺 FGUI_MCP_TOKEN | 配 secure.env 或环境变量，token 向用户索取 |
| 提示词里写了尺寸数字 | 删掉，改用参考图传达几何信息 |
| 下载报 ascii codec 错 | 图片 URL 可能含中文文件名（如 `MCP生成-xxx.png`），http.client 请求行只接受 ASCII；脚本已做 percent-encode，裸调时需自行 `quote(url)` |
| 下载 401 | 图片 URL 也要带 `Authorization: Bearer` 头（脚本已处理，裸调时别漏） |

## 与其他生图通道的关系

- 本通道（fgui-image-mcp）：**图生图 + 去底**特化，远程 GPU 服务，无需本地浏览器；
- image-use（ChatGPT 订阅，ego lite CDP）：小绿书/文章线的默认生图通道（见 gzh-article-craft / xiaolvshu）；
- 两者互不替代：需要参考图强控制或透明底素材时优先本通道；其余默认 image-use。

## 引用

- 协议摸底与实测记录：`E:/WorkProjects/xc-spec-clarify/Docs/2026-12-21/FGUI-AI生图调用方式与配置速查.md`
- 能力源头：xc-spec-clarify `.opencode/skills/fgui/fgui_art_generator/tools/mcp_client.py`（httpx 原版）
- MCP 规范：https://modelcontextprotocol.io/specification/2024-11-05
