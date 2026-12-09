# 小绿书卡片审图清单

- pages.json SHA256: `edafb6305d988755...`（变更后本清单自动失效）
- 页数: 2

## 审核标准（按页面类型）

- **screenshot**: 文字清晰可读、裁切正确（无地址栏/无关区域残留）、关键代码或数据完整
- **ai-image**: 画面构图合理、与本组其他页风格一致、内容事实准确、图中无错误文字
- **layout-text**: 排版无溢出无重叠、字体层级清晰、与画板边缘留白得当

## 逐页核对

| 页 | 类型 | 来源 | 尺寸 | SHA256(前8) | 审核状态 |
|--|--|--|--|--|--|
| 01 | layout-text | html | 1080x1440 | `ee98dad2` | PENDING_REVIEW |
| 02 | layout-text | html | 1080x1440 | `509babb8` | PENDING_REVIEW |

## 通用检查（每页都要过）

- 首图为封面钩子，缩略图下仍可辨；- 图序叙事连贯；- 全组风格统一不漂移；
- 图中中文完整无缺字；- 无溢出/重叠/贴边。

审核结论用 mark_review.py 记录（APPROVED / REJECTED / REVISION_REQUIRED）。
