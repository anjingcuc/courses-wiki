"""视觉 T06：面板、描边按钮、本地 Rajdhani 与五级反馈动效（几何自视觉第三轮 T04 起按 ADR-0004 改为终端层直角，
完整的分层几何与一色一职断言在 test_visual_terminal.py）。

接缝与 T02–T05 相同：构建后的真实课程主页（game_url），只通过公开结果观察——
面板与按钮的计算样式（裁剪路径、描边、毛玻璃、动画名与时长）、反馈层的
data-feedback / data-duration、字体的同源来源，以及减少动态效果下的退场。
不读取任何私有函数，不为视觉层新增测试接口。
"""

from __future__ import annotations

import os
import re

import pytest
from playwright.sync_api import Page, expect

from conftest import DELIVERED_DIR
from test_t01_expedition import answer_key
from test_t02_economy import answer_trial
from test_t04_rift import answer_current_rift, open_terminal_details
from test_t06_anomaly import solve_cache, solve_log, spawn_and_enter
from test_t14_achievements import browse_all_intel_pages
from test_t15_finale import open_fresh_map, open_game


pytestmark = pytest.mark.game

PANEL_STYLE_JS = """
node => {
  const style = getComputedStyle(node);
  return {
    clip: style.clipPath,
    borderWidth: style.borderTopWidth,
    borderStyle: style.borderTopStyle,
    blur: style.backdropFilter || style.webkitBackdropFilter || "",
    shadow: style.boxShadow,
    animation: style.animationName,
    duration: style.animationDuration,
  };
}
"""


def shadow_parts(value: str) -> list[str]:
    """按顶层逗号拆分 box-shadow（rgba() 内部的逗号不算）。"""
    parts, depth, start = [], 0, 0
    for index, char in enumerate(value):
        if char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
        elif char == "," and depth == 0:
            parts.append(value[start:index])
            start = index + 1
    parts.append(value[start:])
    return parts


def assert_glass_panel(page: Page, selector: str, label: str) -> None:
    """视觉第三轮 T04 起（ADR-0004）终端层面板是直角工业终端：1px 细描边、不模糊、没有厚阴影，
    并以约 200ms 的展开淡入开场；四角角标与炭黑底的完整断言在 test_visual_terminal.py。"""
    panel = page.locator(selector).first
    expect(panel).to_be_visible()
    style = panel.evaluate(PANEL_STYLE_JS)
    context = f"{label}（{selector}）：{style}"
    assert style["clip"] == "none", f"{context} 应直角化，不再用裁剪路径切角"
    assert style["borderWidth"] == "1px" and style["borderStyle"] == "solid", f"{context} 不是 1px 细边框"
    assert "blur" not in style["blur"], f"{context} 面板本体不应模糊（模糊只用在模态层）"
    assert style["shadow"] == "none" or all("inset" in part for part in shadow_parts(style["shadow"])), f"{context} 只应有内侧高光"
    assert style["animation"].startswith("zg-panel-"), f"{context} 没有面板开场动画"
    assert style["duration"] == "0.2s", f"{context} 开场时长应为 200ms"


def test_main_menu_panel_is_right_angled_terminal_that_opens_in_200ms(game_page: Page, game_url: str) -> None:
    """主菜单面板：直角、细霓虹描边、半透明炭黑底与内侧高光，打开时约 200ms 展开加淡入。"""
    open_game(game_page, game_url)
    assert_glass_panel(game_page, ".zg-menu-panel", "主菜单")


def test_every_screen_panel_is_right_angled_terminal(game_page: Page, game_url: str) -> None:
    """节点详情、补给站卡片、荣耀殿堂卡片、冒险档案面板、设置对话框、实验室枢纽卡片与实验场景同为直角终端面板。"""
    open_fresh_map(game_page, game_url)
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    assert_glass_panel(game_page, ".zg-node-detail", "节点详情")
    game_page.get_by_role("button", name="补给站", exact=True).click()
    assert_glass_panel(game_page, ".zg-shop-item", "补给站")
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="荣耀殿堂", exact=True).click()
    assert_glass_panel(game_page, ".zg-achievement", "荣耀殿堂")
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    assert_glass_panel(game_page, ".zg-archive-panel", "冒险档案")
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="设置", exact=True).click()
    assert_glass_panel(game_page, ".zg-dialog", "设置")
    game_page.get_by_role("button", name="完成", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    game_page.get_by_role("button", name="实验室", exact=True).click()
    assert_glass_panel(game_page, ".zg-lab-card", "实验室枢纽")
    game_page.locator("[data-lab-id='file-signatures'] [data-scene-id='sig-pe-as-jpg']").click()
    assert_glass_panel(game_page, ".zg-lab-challenge", "实验场景")


def test_rift_and_anomaly_panels_are_right_angled_terminal(game_page: Page, game_url: str) -> None:
    """裂隙芯片选择框、裂隙结算摘要、异常简报与异常奖励框同为直角终端面板。"""
    open_fresh_map(game_page, game_url)
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(game_page, answer_key(), correct_answers=6)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="进入裂隙模式", exact=True).click()
    assert_glass_panel(game_page, ".zg-rift-chip-box", "裂隙芯片")
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    answer_current_rift(game_page, answer_key())
    game_page.get_by_role("button", name="提交裂隙", exact=True).click()
    assert_glass_panel(game_page, ".zg-rift-result-summary", "裂隙结算")

    # 异常信号的种子流程从全新档案起算：先清掉刚才的裂隙存档。
    game_page.evaluate("localStorage.clear()")
    spawn_and_enter(game_page, game_url, kind_index=0)
    assert_glass_panel(game_page, ".zg-anomaly-brief", "异常简报")
    solve_cache(game_page)
    assert_glass_panel(game_page, ".zg-anomaly-reward", "异常奖励")


BUTTON_STYLE_JS = """
node => {
  const style = getComputedStyle(node);
  const glass = style.backgroundColor.match(/rgba?\\(([^)]+)\\)/);
  const channels = glass ? glass[1].split(/[,\\s/]+/).filter(Boolean).map(Number) : [];
  return {
    height: node.offsetHeight,
    borderWidth: style.borderTopWidth,
    borderStyle: style.borderTopStyle,
    opaque: channels.length === 4 && channels[3] >= 0.999,
    clip: style.clipPath,
    transition: style.transitionDuration.split(",").map((part) => part.trim()),
    scan: getComputedStyle(node, "::after").animationName,
    shadow: style.boxShadow,
    transform: style.transform,
  };
}
"""


def assert_outline_button(page: Page, locator, label: str, *, primary: bool = False, press: bool = True, hover: bool = True, chamfered: bool = False) -> None:
    """1px 霓虹描边代替实心色块：高 36–40px（主按钮可到 44px）、半透明底。
    终端层按钮直角（ADR-0004），过渡约 150ms：悬停描边转青并在左侧亮起色条，按压有 1px 位移；
    世界层的区域视图条（chamfered=True）保留切角、约 120ms 的位移与悬停扫描线。
    不可用的按钮按设计没有悬停与按压反馈，只核对静态样式。"""
    style = locator.evaluate(BUTTON_STYLE_JS)
    context = f"{label}：{style}"
    upper = 44 if primary else 40
    assert 36 <= style["height"] <= upper, f"{context} 高度应在 36–{upper}px"
    assert style["borderWidth"] == "1px" and style["borderStyle"] == "solid", f"{context} 不是 1px 描边"
    assert not style["opaque"], f"{context} 仍是实心色块"
    assert style["clip"].startswith("polygon(") if chamfered else style["clip"] == "none", f"{context} 切角与层不符：{style['clip']}"
    assert ("0.12s" if chamfered else "0.15s") in style["transition"], f"{context} 过渡时长与层不符"
    if not hover:
        return
    locator.hover()
    if chamfered:
        assert locator.evaluate(BUTTON_STYLE_JS)["scan"] == "zg-scan", f"{label} 悬停后没有扫描线"
    else:
        # 描边与色条约 150ms 过渡：等两者都落定为青色再读（色条是 3px 宽的内侧阴影）。
        expect(locator).to_have_css("border-top-color", "rgb(84, 244, 255)")
        expect(locator).to_have_css("box-shadow", "rgb(84, 244, 255) 3px 0px 0px 0px inset")
    if not press:
        return
    box = locator.bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    pressed = locator.evaluate(BUTTON_STYLE_JS)
    page.mouse.up()
    assert pressed["transform"] not in ("none", ""), f"{label} 按下后没有位移"


def test_buttons_are_outline_style_with_color_bar_and_press(game_page: Page, game_url: str) -> None:
    """主菜单、顶栏、节点详情、对话框与补给站上的按钮统一为直角描边按钮，悬停在左侧亮起青色色条；
    地图区域条保留切角与扫描线（世界层）；主按钮可到 44px。"""
    open_game(game_page, game_url)
    menu = game_page.locator(".zg-menu-actions")
    assert_outline_button(game_page, menu.get_by_role("button", name="开始游戏", exact=True), "主按钮「开始游戏」", primary=True, press=False)
    assert_outline_button(game_page, menu.get_by_role("button", name="设置", exact=True), "「设置」")
    dialog = game_page.get_by_role("dialog", name="设置", exact=True)
    expect(dialog).to_be_visible()
    assert_outline_button(game_page, dialog.get_by_role("button", name="完成", exact=True), "对话框「完成」", primary=True)
    expect(dialog).to_have_count(0)

    open_fresh_map(game_page, game_url)
    map_region = game_page.get_by_role("region", name="世界地图", exact=True)
    assert_outline_button(game_page, map_region.get_by_role("button", name="补给站", exact=True), "顶栏「补给站」", press=False)
    assert_outline_button(game_page, map_region.get_by_role("button", name="地图总览", exact=True), "区域条「地图总览」", press=False, chamfered=True)
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    assert_outline_button(game_page, details.get_by_role("button", name="进入情报站", exact=True), "详情「进入情报站」", primary=True)
    game_page.keyboard.press("Escape")
    game_page.get_by_role("button", name="补给站", exact=True).click()
    shop = game_page.get_by_role("region", name="补给站", exact=True)
    # 全新档案没有金币，「购买」不可用：只核对静态样式；色条与按压在「返回地图」上核对。
    assert_outline_button(game_page, shop.get_by_role("button", name=re.compile(r"^购买 线索卡")), "补给站「购买」", primary=True, hover=False)
    assert_outline_button(game_page, shop.get_by_role("button", name="返回地图", exact=True), "补给站「返回地图」")


FONT_AUDIT_JS = """
async () => {
  await document.fonts.ready;
  const faces = [...document.fonts]
    .filter((face) => face.family.replace(/["']/g, "") === "Rajdhani")
    .map((face) => ({ weight: face.weight, status: face.status }));
  const loaded = performance.getEntriesByType("resource")
    .filter((entry) => /rajdhani/i.test(entry.name))
    .map((entry) => entry.name);
  return {
    faces,
    loaded,
    sameOrigin: loaded.length > 0 && loaded.every((url) => url.startsWith(location.origin)),
    digits: getComputedStyle(document.querySelector(".zg-hud-item b")).fontFamily,
    brand: getComputedStyle(document.querySelector(".zg-brand-small")).fontFamily,
    title: getComputedStyle(document.querySelector(".zg-map-title")).fontFamily,
  };
}
"""


def test_topbar_is_a_thin_band_with_icon_hud_in_local_rajdhani(game_page: Page, game_url: str) -> None:
    """顶栏收成细带并带金币 / 星级 / 道具三格图标 HUD；数字与英文标签用本地化的 Rajdhani 500 / 700，中文仍走站内黑体，字体不经 CDN。"""
    open_fresh_map(game_page, game_url)
    bar = game_page.locator(".zg-topbar")
    assert bar.evaluate("node => node.offsetHeight") <= 48, "顶栏应收成细带"
    hud = bar.locator(".zg-hud")
    expect(hud).to_be_visible()
    for key in ("coins", "stars", "items"):
        expect(hud.locator(f"[data-hud-{key}] svg")).to_have_count(1)
        expect(hud.locator(f"[data-hud-{key}] b")).to_have_text("0")
    audit = game_page.evaluate(FONT_AUDIT_JS)
    assert sorted(face["weight"] for face in audit["faces"]) == ["500", "700"], audit
    assert all(face["status"] == "loaded" for face in audit["faces"]), audit
    assert audit["sameOrigin"] and audit["loaded"], f"Rajdhani 应从本站加载：{audit}"
    assert re.match(r'^"?Rajdhani"?, ', audit["digits"]), f"HUD 数字应用 Rajdhani：{audit['digits']}"
    assert "Noto Sans SC" in audit["digits"], "拉丁字体栈之后应回退到站内黑体"
    assert re.match(r'^"?Rajdhani"?, ', audit["brand"]) and "Noto Sans SC" in audit["brand"], audit["brand"]
    assert "Rajdhani" not in audit["title"], f"中文标题不应套 Rajdhani：{audit['title']}"


# ---------- 五级反馈 ----------

def deliver(page: Page, name: str) -> None:
    """SCREENSHOT_RECORD=delivered 时把 1366×768 的关键帧写入 screenshots/delivered/ 作为交付凭证。"""
    if os.environ.get("SCREENSHOT_RECORD") != "delivered":
        return
    DELIVERED_DIR.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(DELIVERED_DIR / f"{name}-1366x768.png"), full_page=True)


def test_achievement_unlock_plays_fullscreen_celebration_for_about_2500ms(game_page: Page, game_url: str) -> None:
    """首次进入情报站解锁成就：舞台出现全屏庆祝层（暗化 + 徽章 3D 翻出 + 金色粒子 + 光环扩散），带成就名与徽章，
    约 2.5 秒后自行撤下；既有的成就提示行原样保留。"""
    open_fresh_map(game_page, game_url)
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="进入情报站", exact=True).click()
    browse_all_intel_pages(game_page)
    game_page.get_by_role("button", name="完成破译", exact=True).click()
    notice = game_page.locator(".zg-achievement-notice")
    expect(notice).to_contain_text("成就解锁：初次破译")

    overlay = game_page.locator("[data-game-stage] .zg-celebration[data-feedback='achievement']")
    expect(overlay).to_be_visible()
    expect(overlay).to_have_attribute("data-duration", "2500")
    expect(overlay).to_have_attribute("aria-hidden", "true")
    expect(overlay.locator(".zg-celebration-name")).to_have_text("初次破译")
    expect(overlay.locator(".zg-celebration-badge")).to_have_text("✦")
    expect(overlay.locator(".zg-celebration-halo")).to_have_count(1)
    assert overlay.locator(".zg-celebration-particle").count() >= 16, "金色粒子爆发应有一簇粒子"
    assert "blur" in overlay.evaluate("node => getComputedStyle(node).backdropFilter"), "全屏暗化层应有毛玻璃"
    badge = overlay.locator(".zg-celebration-badge").evaluate("node => getComputedStyle(node).animationName")
    assert badge == "zg-badge-flip", f"徽章应从中心 3D 翻出：{badge}"
    halo = overlay.locator(".zg-celebration-halo").evaluate("node => getComputedStyle(node).animationName")
    assert halo == "zg-halo", f"光环应向外扩散：{halo}"
    particle = overlay.locator(".zg-celebration-particle").first.evaluate("node => getComputedStyle(node).animationName")
    assert particle == "zg-particle", f"粒子应向外爆发：{particle}"
    # 徽章翻到正面时留一张关键帧（约 0.8s）；随后庆祝层自行撤下，文字提示仍在。
    game_page.wait_for_timeout(800)
    deliver(game_page, "achievement-unlock")
    expect(overlay).to_have_count(0, timeout=4000)
    expect(notice).to_be_visible()


def test_trial_result_lights_three_stars_in_sequence_for_about_1800ms(game_page: Page, game_url: str) -> None:
    """结算页三颗星依次从灰到亮点亮、每颗带一圈冲击波，全程约 1.8 秒；「原始星级：N 星（★★★）」文案一字不变。"""
    open_fresh_map(game_page, game_url)
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(game_page, answer_key(), correct_answers=9)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    stars = result.locator(".zg-result-stars")
    expect(stars).to_have_attribute("data-duration", "1800")
    expect(stars).to_have_attribute("data-stars", "3")
    expect(stars.locator(".zg-star")).to_have_count(3)
    expect(stars).to_have_text("原始星级：3 星（★★★）")
    assert stars.locator(".zg-star.is-lit").count() < 3, "三颗星应依次点亮，而不是同时亮起"
    first = stars.locator(".zg-star.is-lit")
    first.first.wait_for(state="visible")
    wave = first.first.evaluate("node => getComputedStyle(node, '::after').animationName")
    assert wave == "zg-star-wave", f"点亮的星应带冲击波：{wave}"
    expect(first.first).to_have_css("color", "rgb(255, 211, 106)")
    expect(stars.locator(".zg-star.is-lit")).to_have_count(3, timeout=4000)

    # 固定机位交付截图取自再次挑战：首通会同时弹出成就庆祝层盖住结算页，重挑战不再解锁成就，升星瞬间清晰可见。
    game_page.wait_for_timeout(2600)
    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    answer_trial(game_page, answer_key(), correct_answers=9)
    expect(game_page.locator(".zg-celebration")).to_have_count(0)
    expect(stars).to_have_attribute("data-stars", "3")
    assert stars.locator(".zg-star.is-lit").count() < 3, "重挑战的三颗星同样应依次点亮"
    game_page.wait_for_timeout(600)
    deliver(game_page, "star-reveal")
    expect(stars.locator(".zg-star.is-lit")).to_have_count(3, timeout=4000)


QUALITY_COLORS = {"": "rgb(213, 247, 255)", "I": "rgb(154, 216, 255)", "II": "rgb(201, 156, 255)", "III": "rgb(255, 211, 106)"}


def assert_drop_reveal(page: Page, panel, label: str) -> None:
    """掉落面板带 1.5s 的揭示层：光柱从天而降、道具悬浮旋转、品质色描边；道具名与品级作为公开结果写在面板上。"""
    expect(panel).to_have_class(re.compile(r"\bzg-drop-reveal\b"))
    expect(panel).to_have_attribute("data-duration", "1500")
    item = panel.locator(".zg-drop-item")
    expect(item).to_have_count(1)
    expect(item.locator(".zg-drop-beam")).to_have_count(1)
    assert item.locator(".zg-drop-beam").evaluate("node => getComputedStyle(node).animationName") == "zg-drop-beam", f"{label} 缺少光柱"
    assert item.locator(".zg-drop-glyph").evaluate("node => getComputedStyle(node).animationName") == "zg-drop-float", f"{label} 道具应悬浮旋转"
    grade = item.get_attribute("data-grade") or ""
    assert grade in QUALITY_COLORS, f"{label} 品级应为 I/II/III 或固定：{grade}"
    expect(item).to_have_css("border-top-color", QUALITY_COLORS[grade])
    expect(item.locator(".zg-drop-item-name")).not_to_be_empty()
    expect(panel.locator(".zg-drop-outcome")).to_contain_text(item.locator(".zg-drop-item-name").inner_text().split(" ")[0])


def test_item_drop_reveals_beam_floating_item_and_quality_edge(game_page: Page, game_url: str) -> None:
    """主线首通必掉一件：结算页的掉落面板出现光柱、悬浮道具与品质色描边（约 1.5s）；异常信号的道具奖励同样揭示。"""
    open_fresh_map(game_page, game_url)
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(game_page, answer_key(), correct_answers=6)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result.locator(".zg-drop-outcome")).to_have_class(re.compile(r"\bis-(inventory|pending)\b"))
    assert_drop_reveal(game_page, result.locator(".zg-drop-result"), "试炼结算")
    game_page.wait_for_timeout(400)
    deliver(game_page, "drop-reveal")

    game_page.evaluate("localStorage.clear()")
    spawn_and_enter(game_page, game_url, kind_index=1, coin_share=False)
    solve_log(game_page)
    reward = game_page.get_by_role("region", name="异常信号", exact=True).locator(".zg-anomaly-reward")
    expect(reward).to_contain_text("获得道具：")
    assert_drop_reveal(game_page, reward, "异常奖励")


def test_anomaly_drop_reveal_shows_exactly_the_granted_item(game_page: Page, game_url: str) -> None:
    """异常奖励的揭示层直接拿掉落结果对象：悬浮道具名就是奖励文字里宣布的道具名（品级写在 data-grade），
    公开结果行按去向写成「<道具名>已放入库存。」。此前从面板文字反推道具名，而奖励面板上「获得道具：线索卡」
    后面紧跟着去向说明，整句说明都被当成了道具名（悬浮着「线索卡已放入库存。」）。"""
    spawn_and_enter(game_page, game_url, kind_index=1, coin_share=False)
    solve_log(game_page)
    reward = game_page.get_by_role("region", name="异常信号", exact=True).locator(".zg-anomaly-reward")
    announced = reward.get_by_text(re.compile(r"^获得道具：")).inner_text()
    assert announced.startswith("获得道具："), announced
    name = announced.removeprefix("获得道具：")
    item = reward.locator(".zg-drop-item")
    expect(item.locator(".zg-drop-item-name")).to_have_text(name)
    graded = re.match(r"(I{1,3}) 级", name)
    expect(item).to_have_attribute("data-grade", graded.group(1) if graded else "")
    expect(reward.locator(".zg-drop-outcome")).to_have_text(name + "已放入库存。")
