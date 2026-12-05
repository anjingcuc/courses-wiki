"""视觉第三轮 T05（工单 #91 §3）：减少动态效果——T04 新增的动效都能被 .zg-reduced-motion 关闭，文字状态反馈保留。

接缝与 T04 相同：构建后的真实课程主页（game_url），只走玩家看得到的入口（设置对话框里的「减少动态效果」），
只读计算样式与公开属性。T04（ADR-0004）新增的动效：按钮悬停约 150ms（描边转青加左侧色条）、按压约 150ms（黑白反转并下沉 1px）、
面板与遮罩的 200ms 切入动画、区域视图条的悬停扫描线。减少动态效果下过渡与动画全部关闭，按压的位移与扫描线一并撤掉；
描边转青、色条、黑白反转、aria-pressed、状态行、选中描边与点亮的星这些状态反馈原样保留。
不读取任何私有函数，不为视觉层新增测试接口。
"""

from __future__ import annotations

import re

import pytest
from playwright.sync_api import Locator, Page, expect

from test_t01_expedition import answer_key
from test_t02_economy import answer_trial
from test_t15_finale import callout, open_fresh_map


pytestmark = pytest.mark.game

CYAN = "rgb(84, 244, 255)"
AMBER = "rgb(255, 211, 106)"
INK = "rgb(5, 8, 22)"
PRESS_FILL = "rgb(230, 247, 255)"

MOTION_JS = """
node => {
  const style = getComputedStyle(node);
  return {
    transitions: style.transitionDuration.split(",").map((part) => part.trim()),
    animation: style.animationName,
    transform: style.transform,
    border: style.borderTopColor,
    shadow: style.boxShadow,
    color: style.color,
    fill: style.backgroundColor,
  };
}
"""
AFTER_JS = "node => getComputedStyle(node, '::after').content"


def open_settings(page: Page):
    page.get_by_role("region", name="世界地图", exact=True).get_by_role("button", name="设置", exact=True).click()
    dialog = page.get_by_role("dialog", name="设置", exact=True)
    expect(dialog).to_be_visible()
    return dialog


def enable_reduced_motion(page: Page) -> None:
    dialog = open_settings(page)
    dialog.get_by_role("checkbox", name="减少动态效果", exact=True).check()
    expect(page.locator(".zg-root")).to_have_class(re.compile(r"\bzg-reduced-motion\b"))
    dialog.get_by_role("button", name="完成", exact=True).click()
    expect(dialog).to_have_count(0)


def press_and_read(page: Page, locator: Locator) -> dict:
    """按住元素读它的样式，再移开指针松开（不构成点击）。"""
    box = locator.bounding_box()
    assert box is not None
    center = {"x": box["x"] + box["width"] / 2, "y": box["y"] + box["height"] / 2}
    page.mouse.move(center["x"], center["y"])
    page.mouse.down()
    try:
        return locator.evaluate(MOTION_JS)
    finally:
        page.mouse.move(2, 2)
        page.mouse.up()


def test_reduced_motion_turns_off_t04_motion_but_keeps_state_feedback(game_page: Page, game_url: str) -> None:
    """开启「减少动态效果」后：终端层按钮的过渡归零，悬停仍描边转青并亮起左侧色条、按压仍黑白反转但不再下沉；
    对话框、遮罩与节点详情不再播放切入动画；区域视图条的悬停扫描线与按下位移撤掉，选中态照常。
    文字状态反馈保留：渲染档位状态行、区域按钮的 aria-pressed、试炼选项的青色选中描边与结算里点亮的星。"""
    open_fresh_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    map_region = game_page.get_by_role("region", name="世界地图", exact=True)
    button = map_region.get_by_role("button", name="补给站", exact=True)
    assert set(button.evaluate(MOTION_JS)["transitions"]) == {"0.15s"}, "对照：未开启时按钮的过渡约 150ms"

    enable_reduced_motion(game_page)
    rest = button.evaluate(MOTION_JS)
    assert set(rest["transitions"]) == {"0s"} and rest["animation"] == "none", f"减少动态效果下按钮不应有过渡或动画：{rest}"
    button.hover()
    expect(button).to_have_css("border-top-color", CYAN)
    expect(button).to_have_css("box-shadow", "rgb(84, 244, 255) 3px 0px 0px 0px inset")
    pressed = press_and_read(game_page, button)
    assert pressed["transform"] == "none", f"减少动态效果下按压不应下沉：{pressed}"
    assert pressed["color"] == INK and pressed["fill"] == PRESS_FILL, f"按压的黑白反转是状态反馈，应保留：{pressed}"
    button.hover()
    expect(button).to_have_css("color", "rgb(255, 255, 255)")

    dialog = open_settings(game_page)
    assert dialog.evaluate("node => getComputedStyle(node).animationName") == "none", "对话框不应再播放切入动画"
    assert game_page.locator(".zg-modal-backdrop").evaluate("node => getComputedStyle(node).animationName") == "none", "遮罩不应再淡入"
    assert set(dialog.get_by_role("button", name="完成", exact=True).evaluate("node => getComputedStyle(node).transitionDuration.split(',').map((part) => part.trim())")) == {"0s"}
    # 文字状态反馈保留：换一档，状态行照实说明。
    dialog.get_by_role("group", name="渲染档位", exact=True).get_by_role("radio", name="中档", exact=True).check()
    expect(game_page.get_by_role("status", name="渲染档位状态", exact=True)).to_contain_text("中档")
    dialog.get_by_role("button", name="完成", exact=True).click()
    expect(dialog).to_have_count(0)

    node = map_region.get_by_role("button", name="终端裂谷", exact=True)
    node.click()
    details = map_region.get_by_role("complementary", name="节点详情", exact=True)
    expect(details).to_be_visible()
    assert details.evaluate("node => getComputedStyle(node).animationName") == "none", "节点详情不应再播放展开动画"

    region_bar = map_region.get_by_role("group", name="区域视图", exact=True)
    dawn = region_bar.get_by_role("button", name="曙光港区", exact=True)
    dawn.hover()
    expect(dawn).to_have_css("border-top-color", CYAN)
    assert dawn.evaluate(AFTER_JS) == "none", f"减少动态效果下不应留下扫描线（静止的半透明带）：{dawn.evaluate(AFTER_JS)}"
    assert press_and_read(game_page, dawn)["transform"] == "none", "区域视图条按下不应位移"
    dawn.click()
    expect(dawn).to_have_attribute("aria-pressed", "true")
    expect(map_region.locator(".zg-map-field")).to_have_attribute("data-view", "dawn")

    game_page.keyboard.press("Escape")
    node.click()
    details.get_by_role("button", name="开始试炼", exact=True).click()
    question = game_page.get_by_role("group", name="当前题目", exact=True)
    question.locator(".zg-option input").first.check()
    selected = question.locator(".zg-option:has(input:checked)")
    expect(selected).to_have_css("border-top-color", CYAN)
    assert set(selected.evaluate("node => getComputedStyle(node).transitionDuration.split(',').map((part) => part.trim())")) == {"0s"}
    expect(question.locator(".zg-option input").first).to_have_css("accent-color", CYAN)
    answer_trial(game_page, answer_key(), correct_answers=10)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    lit = result.locator(".zg-result-stars .zg-star.is-lit")
    expect(lit).to_have_count(3)
    expect(lit.first).to_have_css("color", AMBER)
    assert lit.first.evaluate("node => getComputedStyle(node).animationName") == "none", "点亮的星不应再弹跳"
    expect(result.locator(".zg-reward")).to_have_css("color", AMBER)


def test_system_level_reduced_motion_preference_also_removes_press_shift_and_scan_line(game_page: Page, game_url: str) -> None:
    """系统级的 prefers-reduced-motion：即使档案里没开「减少动态效果」，按压同样不下沉、区域视图条同样不出扫描线。"""
    open_fresh_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    game_page.emulate_media(reduced_motion="reduce")
    map_region = game_page.get_by_role("region", name="世界地图", exact=True)
    button = map_region.get_by_role("button", name="补给站", exact=True)
    pressed = press_and_read(game_page, button)
    assert pressed["transform"] == "none" and pressed["color"] == INK, f"系统级减少动态效果下按压不下沉但保留反转：{pressed}"
    dawn = map_region.get_by_role("group", name="区域视图", exact=True).get_by_role("button", name="曙光港区", exact=True)
    dawn.hover()
    assert dawn.evaluate(AFTER_JS) == "none", "系统级减少动态效果下不应出现扫描线"
