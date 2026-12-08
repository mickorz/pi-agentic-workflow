#!/usr/bin/env python3
"""components_Example.py —— 文字版式系统自测（2026-12-02 text-card 升级配套）

断言：八版式可渲染；新版式关键 markup 存在；text-card emphasis 不再劫持主标题（行为修正）。
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from components import COMPONENTS  # noqa: E402

PAGES = [
    {"no": 1, "role": "body", "source": "html", "layout": "text-card",
     "copy": {"title": "主标题在这里", "body": "正文说明一段话。",
              "eyebrow": "观点 · Statement", "takeaway": "结论：这就是要点"}},
    # 兼容旧行为对照：emphasis 不再劫持 title
    {"no": 2, "role": "body", "source": "html", "layout": "text-card",
     "copy": {"title": "真主标题", "body": "正文。"}, "emphasis": "旧的强调大字"},
    {"no": 3, "role": "body", "source": "html", "layout": "editorial-essay",
     "copy": {"title": "解释卡标题", "body": "第一段解释。\n第二段解释。\n第三段解释。",
              "takeaway": "一句话结论"}},
    {"no": 4, "role": "body", "source": "html", "layout": "process-card",
     "copy": {"title": "流程卡标题",
              "steps": [{"t": "识别任务", "d": "理解目标与输入"},
                        {"t": "锁定主题", "d": "读 theme.json"},
                        {"t": "生成产出", "d": "确定性渲染"}]}},
    {"no": 5, "role": "body", "source": "html", "layout": "comparison-card",
     "copy": {"title": "对比卡标题",
              "left": {"tag": "Before", "t": "三个 skill 各管各的", "items": ["重新选风格", "配色对不上"]},
              "right": {"tag": "After", "t": "一套规范", "items": ["同一色板", "字级一致"]}}},
    {"no": 6, "role": "body", "source": "html", "layout": "checklist",
     "copy": {"title": "清单卡", "points": ["一", "二", "三"], "notes": ["a", "b", "c"]}},
    {"no": 7, "role": "body", "source": "html", "layout": "quote", "emphasis": "金句内容", "copy": {"title": "出处"}},
]


def main():
    # 1. 表完整性
    need = {"text-card", "editorial-essay", "process-card", "comparison-card", "checklist", "quote"}
    assert need <= set(COMPONENTS), f"缺组件: {need - set(COMPONENTS)}"

    rendered = {}
    for pg in PAGES:
        html = COMPONENTS[pg["layout"]]["render"](pg, pg["no"])
        rendered[pg["layout"] + str(pg["no"])] = html

    # 2. Statement 重构断言：title 永远占 h-display
    st = rendered["text-card1"]
    assert '<h1 class="h-display">主标题在这里</h1>' in st, "title 应占 h-display"
    assert "结论：这就是要点" in st and "gz-compare__rule" in st, "takeaway 应渲染为底部强调行"
    assert "观点 · Statement" in st, "eyebrow 应渲染为 kicker"

    # 3. 兼容断言：emphasis 不再进 h-display（行为修正），降级为底部强调行
    old = rendered["text-card2"]
    assert '<h1 class="h-display">真主标题</h1>' in old, "emphasis 不得劫持 h-display（行为修正）"
    assert '<h1 class="h-display">旧的强调大字</h1>' not in old
    assert "旧的强调大字" in old, "emphasis 兼容渲染为底部强调行"

    # 4. Essay：M03 左标题右段落中细线
    es = rendered["editorial-essay3"]
    assert 'data-side="before"' in es and 'data-side="after"' in es and "gz-compare__rule" in es
    assert es.count("<p class=" + '"gz-t-small"') >= 3, "essay 右栏应 3 段"
    assert "一句话结论" in es

    # 5. Process：gz-process 编号流程 3 步
    pr = rendered["process-card4"]
    assert 'class="gz-process" style="--n:3"' in pr
    assert pr.count("gz-process__step") == 3 and "01" in pr and "识别任务" in pr

    # 6. Comparison：gz-compare 前后对照
    cp = rendered["comparison-card5"]
    assert cp.count('gz-compare__side') == 2 and 'data-side="after"' in cp
    assert "Before" in cp and "After" in cp and "一套规范" in cp

    # 7. 既有组件不回归
    assert "gz-ledger" in rendered["checklist6"] and "gz-quote" in rendered["quote7"]

    print("=== COMPONENTS SELFTEST PASSED（8 版式渲染 + 行为修正断言全过）===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
