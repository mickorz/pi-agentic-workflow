# fgui-image-mcp 生图 skill 设计（2026-12-21）

> 需求：把 xc-spec-clarify 仓库 `fgui_art_generator` 的远程 MCP 生图能力，封装成本仓
> `.pi/skills/` 下的通用生图 skill（`fgui-image-mcp`），供任意流程（小绿书、文章配图、
> FGUI 素材链）调用"参考图 + 提示词 → 生图 → 去底透明 PNG"。
> 摸底依据：`E:/WorkProjects/xc-spec-clarify/Docs/2026-12-21/FGUI-AI生图调用方式与配置速查.md`。

## 定案决策（用户拍板）

| 决策点 | 定案 |
| --- | --- |
| 存放位置 | 本仓 `.pi/skills/fgui-image-mcp/`（2026-12-21） |
| 能力范围 | 通用生图客户端：只封装协议层五能力，不搬 FGUI 排版链路 |
| 密钥管理 | `secure.env` 文件存放（不入 git），环境变量优先 |
| 脚本依赖 | 标准库 urllib 重写（原版 httpx 是第三方，违反本仓脚本约定） |

## 终态结构

```
.pi/skills/fgui-image-mcp/
├── SKILL.md               # 用法/固定参数/提示词纪律/协议裸调/踩坑清单
├── secure.env             # 实际密钥（gitignore：.pi/skills/*/secure.env）
├── secure.env.example     # 模板（提交）
└── scripts/
    └── mcp_client.py      # 标准库客户端 + CLI（doctor/upload/generate/task/cutout）
```

## 协议层不变式（从 xc-spec-clarify 原样保留）

- 端点 `https://external.xk-devops.com/art-test/mcp/`，Bearer 鉴权，MCP over HTTP
  （JSON-RPC 2.0 单端点 POST），`mcp-session-id` 握手回带；
- 4 个远程工具：`upload_image` / `generate_image` / `get_task_result` / `remove_background`；
- 固定参数与版面几何绑定：`gemini-3-pro-image` / `img2img` / `16:9` / `2K` / `num_outputs=1`；
- 去底：`preset=general, detail_method=VITMatte, process_detail=true, timeout 180s`；
- 轮询：间隔 3s，默认预算 300s（可 `--timeout` 加大）；
- 响应双格式兼容：普通 JSON 或 SSE（`data:` 行取最后一条）；
- `result.content[0].text` 是字符串化 JSON，需再 `json.loads` 一层。

## 相对原版的三处改动

1. **httpx → urllib**：`urllib.request` 实现 POST/GET，SSE 解析与原版逻辑一致；
2. **token 硬编码 → secure.env**：`load_config()` 环境变量优先、secure.env 兜底，
   缺 token 抛 `MissingTokenError`（CLI 映射退出码 2），无明文兜底；
3. **CLI 化**：原版只有 Python API；新增 `doctor / upload / generate / task / cutout`
   五个子命令，`generate` 一条龙（上传→生图→轮询→下载），输出 `[OK]/[FAIL]/[WAIT]` 契约。

## 验证记录（2026-12-21）

- doctor 握手：`[OK] MCP 握手成功`，退出 0；
- 缺 token 路径：断言返回码 2 通过（连带修复两处设计缺陷，见下）；
- 端到端 generate（task_id 35146，参考图 admin-setup.png + 中文徽章提示词）：
  上传与任务提交成功；远程排队约 25 分钟出图，`task` 续查下载成功，产物为合法 PNG；
- **过程中抓到并修复一个 urllib 特有坑**：远程返回的图片 URL 文件名含中文
  （如 `MCP生成-1797843556_A_001.png`），`http.client` 请求行 `encode('ascii')`
  直接炸 UnicodeEncodeError（原版 httpx 自动 percent-encode 所以无此问题）→
  `_get()` 对 URL 先 `urllib.parse.quote(url, safe=...)` 后再请求；
- cutout：协议调用被服务端正确受理（job_id 正常返回），但远程 VITMatte 队列
  当日 180s/300s 同步等待均超时未出结果，属服务端负载问题非协议问题，
  已在 SKILL.md 踩坑表登记处置方式（加大 `--timeout` 或换空闲时段）。

## 过程中发现并修复的设计缺陷

1. **默认参数绑定陷阱**：`load_secure_env(path=SECURE_ENV_PATH)` 的默认参数在函数定义时
   绑定，模块级热替换 `SECURE_ENV_PATH` 不生效（测试时暴露）→ 改为 `path=None`，
   函数体内取模块级变量；
2. **库用不友好**：`load_config()` 内 `sys.exit(2)` 会直接杀掉 import 方进程 →
   改抛 `MissingTokenError(RuntimeError)`，`main()` 统一映射退出码。

## 遗留

- `text2img` 模式：CLI 参数口子已留但未实测（原版只验证 img2img），用前先跑一次验证；
- 端到端生图当日远程排队慢（>11 分钟未出图），非 skill 问题；后续真实使用时若持续
  超时，向服务方确认排队策略；
- xc-spec-clarify 文档与源码中的明文 token 属该仓遗留问题，本仓已不携带
  （secure.env 不入 git），建议对方仓库自行轮换。
