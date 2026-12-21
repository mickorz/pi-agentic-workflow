# dashscope 兼容模式 VL 接口参数坑（qwen3-vl-plus）

- 日期：2026-12-21
- 场景：小绿书审图走视觉转录通道（模型不支持直接读图时，按 2026-12-09 视觉通道纪律），
  纯 urllib 调 dashscope OpenAI 兼容端点，脚本
  `sandbox/xiaolvshu-vision-review/transcribe_pages.py`。

## 问题现象

`POST https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions`
model=qwen3-vl-plus，带图请求一律 HTTP 400。

## 排查过程

400 响应体才给真因（错误信息有三次演变）：
1. `Missing required parameter:'messages.[0].content[1].type'`
2. 补 type 后变成 `Missing required parameter: 'messages.[0].content[1].image_url.url'.
   You provided 'urls', did you mean to provide 'url'?`
3. 把 `image_url.image_url` 改成 `image_url.url` 后通。

## 根因

dashscope 兼容模式走的是**标准 OpenAI Chat Completions 图格式**，不是 dashscope
native 格式。两个坑：
- 每个 content 段都必须带 `type`（`image_url` / `text`），不能省略；
- 图片段是 `{"type":"image_url","image_url":{"url":"data:image/png;base64,..."}}`，
  **内层键是 `url`**；写成 native 风格的 `{"image_url":{"image_url":...}}` 就 400。

## 解决方案

```python
{"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64}"}},
{"type": "text", "text": prompt}
```

## 预防/注意事项

- 调 dashscope 排 4xx 时**先打印响应体**（`HTTPError.read()`），错误信息会指名缺哪个参数；
  只看状态码会瞎猜。
- png/jpeg 都可直接 data URL 内联；1080x1440 卡片单张约 2MB base64，无超限问题。
- 报错里的 content 索引（`content[1]`）可能指向图片段而非文案段，别按字面位置修。
