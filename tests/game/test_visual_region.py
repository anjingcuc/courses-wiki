"""视觉 T03：曙光港区精细重建与运镜。

曙光港区四座地标改为程序化低多边形建筑，区域有了台地、配角建筑、发光道路、水面、雾气与动态物；
地图新增区域视图条（曙光港区 / 系统中枢 / 暗潮深渊 / 地图总览）与镜头控制（拖拽平移、滚轮缩放）。
测试仍只走公开接缝：名称标签的投影锚点（data-anchor-x/y）、轮廓环（.zg-focus-ring）、视图条按钮的
aria-pressed、地图区域的 data-view / data-focus-level，以及玩家真实操作（点建筑、点按钮、拖拽、滚轮）。
不硬编码像素位置。

运镜（规格 #61 §5）：进入地图时镜头聚焦下一可玩地标（data-view=focus）；解锁新地标后回到地图，镜头飞越地形
到新地标；点击地标时镜头以它为锚轻微推近再开详情。三者都受「拖拽立即让位」与「减少动态直切」约束。
"""

from __future__ import annotations

import math
import os
import re
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect

from conftest import (
    DELIVERED_DIR,
    assert_detail_panel_does_not_cover,
    assert_projected_label_is_operable,
    building_click_point,
    projected_anchors,
    projected_geometry,
)
from test_t01_expedition import answer_key
from test_t02_economy import answer_trial
from test_t04_rift import open_terminal_details
from test_visual_projection import ALL_MAINLINE, REDUCED_ARCHIVE_JS, completed, seed_archive, wait_for_projection


pytestmark = pytest.mark.game

DAWN = ("terminal-rift", "zero-gate", "core-district", "data-repair")
OTHER_REGIONS = ("process-tower", "hunter-core")
ALL_ANCHORED = DAWN + OTHER_REGIONS
VIEWS = ((1366, 768), (1920, 1080))

STABLE_JS = """
([ids]) => new Promise((resolve) => {
  const field = document.querySelector('.zg-map-field');
  const read = () => Array.from(field.querySelectorAll('.zg-node[data-anchor-x]'), (node) => node.dataset.anchorX + ',' + node.dataset.anchorY).join(';');
  const first = read();
  setTimeout(() => resolve(first === read() && first.length > 0), 180);
})
"""


def open_map(page: Page, game_url: str, reduced: bool) -> None:
    """以一份已完成首次引导的档案进入地图；reduced 决定是否按减少动态效果（运镜退化为直接切换）。"""
    if reduced:
        page.emulate_media(reduced_motion="reduce")
    page.add_init_script(REDUCED_ARCHIVE_JS)
    page.goto(game_url)
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()
    wait_for_projection(page)


def anchors(page: Page, ids=ALL_ANCHORED) -> dict:
    """各地标标签锚点的页面坐标（同一帧读取，换算见 conftest 的 projected_anchors）。"""
    return projected_anchors(page, {level_id: f"[data-level-id='{level_id}']" for level_id in ids})


def wait_for_stable_anchors(page: Page, timeout: int = 8000, lead_ms: int = 1700) -> dict:
    """等镜头停稳：运镜约 1.5 秒且缓入缓出（起步时几乎不动，不能只看两帧），先等过运镜时长，再核对相隔 180ms 两次读到的全部投影锚点一致。
    lead_ms 按运镜时长给出：区域运镜 1700，解锁飞越（约 1.8 秒）2000。"""
    page.wait_for_timeout(lead_ms)
    page.wait_for_function(STABLE_JS, arg=[list(ALL_ANCHORED)], timeout=timeout)
    return anchors(page)


def region_button(page: Page, name: str):
    return page.get_by_role("button", name=name, exact=True)


def show_overview(page: Page) -> dict:
    """从当前视图回到「地图总览」，等镜头停稳后返回全部锚点（总览取景是运镜比较的公共参照）。"""
    region_button(page, "地图总览").click()
    expect(page.locator(".zg-map-field")).to_have_attribute("data-view", "overview")
    return wait_for_stable_anchors(page)


def distance(a, b) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def canvas_point(page: Page) -> dict:
    """地图画布上没有被标签、面板盖住的一点（页面坐标），用来拖拽与滚轮。"""
    point = page.evaluate(
        """() => {
          const canvas = document.querySelector('canvas.zg-map-canvas');
          if (!canvas) return null;
          const r = canvas.getBoundingClientRect();
          for (let fy = 0.55; fy < 0.97; fy += 0.05) {
            for (let fx = 0.04; fx < 0.96; fx += 0.06) {
              const x = r.x + r.width * fx, y = r.y + r.height * fy;
              if (document.elementFromPoint(x, y) === canvas) return { x, y };
            }
          }
          return null;
        }"""
    )
    assert point is not None, "地图画布上找不到可操作的空位"
    return point


def test_region_buttons_switch_views_and_overview_returns(game_page: Page, game_url: str) -> None:
    """点「曙光港区」镜头运镜到港区：四座地标放大到可操作的大小，其余区域标签淡出；「地图总览」回到总览取景。"""
    open_map(game_page, game_url, reduced=False)
    # 进入地图时镜头聚焦下一可玩地标（见 test_map_opens_focused_on_the_next_playable_landmark）；运镜比较以总览为参照。
    before = show_overview(game_page)
    expect(region_button(game_page, "地图总览")).to_have_attribute("aria-pressed", "true")

    region_button(game_page, "曙光港区").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "dawn")
    expect(region_button(game_page, "曙光港区")).to_have_attribute("aria-pressed", "true")
    expect(region_button(game_page, "地图总览")).to_have_attribute("aria-pressed", "false")
    # 运镜进行中：点击后立刻读到的锚点既不是总览位置，也还没到终点。
    immediate = anchors(game_page, DAWN)
    after = wait_for_stable_anchors(game_page)
    moved = [distance(before[level_id], after[level_id]) for level_id in DAWN]
    assert max(moved) > 8, "进入区域后镜头应当移动"
    assert any(distance(immediate[level_id], after[level_id]) > 1 for level_id in DAWN), "运镜应持续一段时间而不是瞬间到达"
    spread_before = distance(before["terminal-rift"], before["data-repair"])
    spread_after = distance(after["terminal-rift"], after["data-repair"])
    assert spread_after > spread_before * 1.15, f"区域视图应比总览更近（跨度 {spread_before:.0f} → {spread_after:.0f}px）"
    for level_id in DAWN:
        assert_projected_label_is_operable(game_page, level_id, "曙光港区视图")
    faded = game_page.locator("[data-level-id='process-tower']").evaluate("el => Number.parseFloat(getComputedStyle(el).opacity)")
    assert faded < 0.6, "其它区域的地标标签在区域视图里应淡出"

    region_button(game_page, "地图总览").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "overview")
    expect(region_button(game_page, "地图总览")).to_have_attribute("aria-pressed", "true")
    returned = wait_for_stable_anchors(game_page)
    for level_id in ALL_ANCHORED:
        assert distance(before[level_id], returned[level_id]) <= 1.5, f"{level_id} 应回到总览时的位置"


def test_region_switch_is_a_direct_cut_under_reduced_motion(game_page: Page, game_url: str) -> None:
    """减少动态效果下没有运镜：点「曙光港区」后锚点立即落在终点，之后不再移动。"""
    open_map(game_page, game_url, reduced=True)
    before = anchors(game_page, DAWN)
    region_button(game_page, "曙光港区").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "dawn")
    immediate = anchors(game_page, DAWN)
    game_page.wait_for_timeout(1600)
    later = anchors(game_page, DAWN)
    for level_id in DAWN:
        assert distance(before[level_id], immediate[level_id]) > 8, "区域视图与总览取景不同"
        assert distance(immediate[level_id], later[level_id]) <= 0.5, f"{level_id} 在减少动态效果下不应再移动"


def test_drag_pans_and_wheel_zooms_then_overview_resets(game_page: Page, game_url: str) -> None:
    """拖拽平移：全部标签随指针平移同样的距离；滚轮：向指针处放大，地标间跨度变大；总览按钮复位。"""
    open_map(game_page, game_url, reduced=False)
    before = show_overview(game_page)
    point = canvas_point(game_page)
    game_page.mouse.move(point["x"], point["y"])
    game_page.mouse.down()
    game_page.mouse.move(point["x"] + 40, point["y"] + 20, steps=4)
    game_page.mouse.move(point["x"] + 80, point["y"] + 40, steps=4)
    game_page.mouse.up()
    panned = wait_for_stable_anchors(game_page)
    for level_id in ALL_ANCHORED:
        dx = panned[level_id][0] - before[level_id][0]
        dy = panned[level_id][1] - before[level_id][1]
        assert abs(dx - 80) <= 1.5 and abs(dy - 40) <= 1.5, f"拖拽后 {level_id} 应随指针平移 (80, 40)，实际 ({dx:.1f}, {dy:.1f})"
    expect(game_page.locator(".zg-node-detail")).to_have_count(0), "拖拽不是点击，不应打开详情"

    game_page.mouse.move(point["x"], point["y"])
    spread_before = distance(panned["terminal-rift"], panned["data-repair"])
    game_page.mouse.wheel(0, -600)
    zoomed = wait_for_stable_anchors(game_page)
    spread_after = distance(zoomed["terminal-rift"], zoomed["data-repair"])
    assert spread_after > spread_before * 1.5, f"滚轮应放大（跨度 {spread_before:.0f} → {spread_after:.0f}px）"

    region_button(game_page, "地图总览").click()
    returned = wait_for_stable_anchors(game_page)
    for level_id in ALL_ANCHORED:
        assert distance(before[level_id], returned[level_id]) <= 1.5, f"总览按钮应把 {level_id} 复位到进入时的位置"


def test_drag_takes_over_from_a_region_fly(game_page: Page, game_url: str) -> None:
    """运镜途中拖拽立即接管：拖拽结束后镜头停在拖拽留下的位置，不再继续飞向区域取景。
    容差 10px：按下之前运镜已缓入了几帧，接管点与总览相差几个像素。"""
    open_map(game_page, game_url, reduced=False)
    before = wait_for_stable_anchors(game_page)
    point = canvas_point(game_page)
    region_button(game_page, "曙光港区").click()
    game_page.mouse.move(point["x"], point["y"])
    game_page.mouse.down()
    game_page.mouse.move(point["x"] + 30, point["y"] + 15, steps=3)
    game_page.mouse.move(point["x"] + 60, point["y"] + 30, steps=3)
    game_page.mouse.up()
    settled = wait_for_stable_anchors(game_page)
    for level_id in DAWN:
        dx = settled[level_id][0] - before[level_id][0]
        dy = settled[level_id][1] - before[level_id][1]
        assert abs(dx - 60) <= 10 and abs(dy - 30) <= 10, f"拖拽接管后 {level_id} 应只随指针移动 (60, 30)，实际 ({dx:.1f}, {dy:.1f})"
    spread_before = distance(before["terminal-rift"], before["data-repair"])
    assert abs(distance(settled["terminal-rift"], settled["data-repair"]) - spread_before) <= 3, "接管后只是平移，缩放不应变化"
    # 对照：不接管的同一操作会飞到区域取景（跨度放大，位置也远得多）。
    region_button(game_page, "曙光港区").click()
    flown = wait_for_stable_anchors(game_page)
    assert distance(flown["terminal-rift"], flown["data-repair"]) > spread_before * 1.3, "对照：不接管的运镜会放大到区域取景"
    assert distance(flown["data-repair"], settled["data-repair"]) > 60, "对照：区域取景与拖拽留下的位置相距很远"


# ---------- 运镜（规格 #61 §5）：进入聚焦、解锁飞越、点击推近 ----------
# 三条运镜都只通过标签锚点与 data-view / data-focus-level 核对：聚焦 = 以该地标为锚的推近（地标间跨度变大、锚点几乎不动），
# 飞越 = 起点在总览附近、持续一段时间后停在终点，推近 = 点击后跨度放大约 10–15%；全部地标标签始终完整可见、不被面板遮挡。


def test_map_opens_focused_on_the_next_playable_landmark(game_page: Page, game_url: str) -> None:
    """进入地图时镜头聚焦下一可玩地标：data-view=focus、data-focus-level 指向它，取景以它为锚比总览更近；
    「地图总览」一键回到总览取景；没有下一可玩地标（主线全通且档案已查阅）时进入即总览。"""
    open_map(game_page, game_url, reduced=True)
    field = game_page.locator(".zg-map-field")
    expect(field).to_have_attribute("data-view", "focus")
    expect(field).to_have_attribute("data-focus-level", "terminal-rift")
    expect(region_button(game_page, "地图总览")).to_have_attribute("aria-pressed", "false")
    focused = anchors(game_page)
    for level_id in ALL_ANCHORED:
        assert_projected_label_is_operable(game_page, level_id, "进入地图·聚焦下一可玩")

    overview = show_overview(game_page)
    assert field.get_attribute("data-focus-level") is None, "总览不应再指向任何聚焦地标"
    closer = distance(focused["terminal-rift"], focused["data-repair"]) / distance(overview["terminal-rift"], overview["data-repair"])
    assert closer > 1.04, f"进入地图应比总览更靠近下一可玩地标（跨度比 {closer:.2f}）"
    # 推近以该地标为锚：它在两种取景间几乎不动，其它地标向外散开。
    assert distance(focused["terminal-rift"], overview["terminal-rift"]) + 1 < distance(focused["data-repair"], overview["data-repair"]), "推近应以下一可玩地标为锚"

    def complete_everything(archive: dict) -> None:
        for level_id in ALL_MAINLINE:
            archive["levels"][level_id] = completed(1)
        archive["legacyArchive"] = {"viewed": True}

    seed_archive(game_page, game_url, complete_everything)
    assert game_page.locator(".zg-node.is-next").count() == 0
    expect(field).to_have_attribute("data-view", "overview")
    assert field.get_attribute("data-focus-level") is None
    expect(region_button(game_page, "地图总览")).to_have_attribute("aria-pressed", "true")


def complete_first_trial_and_return(page: Page) -> None:
    """通关终端裂谷（首次完成即解锁零号城门）后回到地图。"""
    open_terminal_details(page)
    page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(page, answer_key(), correct_answers=6)
    page.get_by_role("button", name="返回地图", exact=True).click()
    wait_for_projection(page)


@pytest.mark.parametrize("reduced", [False, True])
def test_unlocking_a_landmark_flies_the_camera_over_the_terrain_to_it(game_page: Page, game_url: str, reduced: bool) -> None:
    """解锁新地标后回到地图：镜头从总览出发飞越地形到新解锁的地标（data-view=focus、data-focus-level 指向它），
    运镜持续一段时间而不是瞬间到达；减少动态效果下直接切到终点。"""
    open_map(game_page, game_url, reduced=reduced)
    complete_first_trial_and_return(game_page)
    field = game_page.locator(".zg-map-field")
    expect(field).to_have_attribute("data-view", "focus")
    expect(field).to_have_attribute("data-focus-level", "zero-gate")
    immediate = anchors(game_page, DAWN)
    after = wait_for_stable_anchors(game_page, lead_ms=2000)
    for level_id in DAWN:
        assert_projected_label_is_operable(game_page, level_id, "解锁飞越后")
    if reduced:
        for level_id in DAWN:
            assert distance(immediate[level_id], after[level_id]) <= 0.5, f"{level_id} 在减少动态效果下不应移动"
        return
    assert any(distance(immediate[level_id], after[level_id]) > 8 for level_id in DAWN), "解锁后镜头应飞到新地标"
    overview = show_overview(game_page)
    # 零号城门是聚焦的锚点，在总览与聚焦取景里几乎不动；其它地标的起点在总览附近、终点才散开。
    for level_id in ("terminal-rift", "core-district", "data-repair"):
        assert distance(immediate[level_id], overview[level_id]) < distance(after[level_id], overview[level_id]), f"{level_id} 的起点应在总览附近，终点才是新地标的取景"


def test_drag_takes_over_from_the_unlock_fly(game_page: Page, game_url: str) -> None:
    """解锁飞越途中拖拽立即接管：镜头停在总览加拖拽位移的位置，不再飞向新地标。容差 10px：按下之前运镜已缓入了几帧。
    判据是四座地标的位移完全一致——锚定推近会让各地标从锚点向外辐射出不同的位移向量。"""
    open_map(game_page, game_url, reduced=False)
    overview = show_overview(game_page)
    complete_first_trial_and_return(game_page)
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-focus-level", "zero-gate")
    point = canvas_point(game_page)
    game_page.mouse.move(point["x"], point["y"])
    game_page.mouse.down()
    game_page.mouse.move(point["x"] + 30, point["y"] + 15, steps=3)
    game_page.mouse.move(point["x"] + 60, point["y"] + 30, steps=3)
    game_page.mouse.up()
    settled = wait_for_stable_anchors(game_page, lead_ms=2000)
    for level_id in DAWN:
        dx = settled[level_id][0] - overview[level_id][0]
        dy = settled[level_id][1] - overview[level_id][1]
        assert abs(dx - 60) <= 10 and abs(dy - 30) <= 10, f"拖拽接管后 {level_id} 应只随指针移动 (60, 30)，实际 ({dx:.1f}, {dy:.1f})"


def test_clicking_a_landmark_pushes_the_camera_slightly_closer_and_opens_details(game_page: Page, game_url: str) -> None:
    """点击地标：镜头以它为锚轻微推近（约 10–15%）并打开详情（data-view=focus、data-focus-level 指向它）；
    全部地标标签仍完整可见且不被面板遮挡；Esc 收起面板后镜头留在原地。"""
    open_map(game_page, game_url, reduced=True)
    before = show_overview(game_page)
    game_page.get_by_role("button", name="零号城门", exact=True).click()
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details.get_by_role("heading", name="零号城门", exact=True)).to_be_visible()
    field = game_page.locator(".zg-map-field")
    expect(field).to_have_attribute("data-view", "focus")
    expect(field).to_have_attribute("data-focus-level", "zero-gate")
    after = anchors(game_page)
    ratio = distance(after["terminal-rift"], after["data-repair"]) / distance(before["terminal-rift"], before["data-repair"])
    assert 1.08 <= ratio <= 1.18, f"点击推近应约 10–15%，实测跨度比 {ratio:.2f}"
    for level_id in ALL_ANCHORED:
        assert_projected_label_is_operable(game_page, level_id, "点击推近·详情打开")
    game_page.keyboard.press("Escape")
    expect(details).to_have_count(0)
    for level_id in DAWN:
        assert distance(after[level_id], anchors(game_page, DAWN)[level_id]) <= 0.5, f"{level_id} 在收起面板后不应移动"


def test_click_push_in_is_animated(game_page: Page, game_url: str) -> None:
    """点击推近是一段短运镜（约 0.45 秒）而不是瞬间跳变：点击后立刻读到的锚点与终点不同（减少动态效果下的直切见上一条用例）。"""
    open_map(game_page, game_url, reduced=False)
    show_overview(game_page)
    game_page.get_by_role("button", name="零号城门", exact=True).click()
    expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_be_visible()
    immediate = anchors(game_page, DAWN)
    after = wait_for_stable_anchors(game_page, lead_ms=700)
    assert any(distance(immediate[level_id], after[level_id]) > 1 for level_id in DAWN), "点击推近应持续一段时间而不是瞬间到达"


@pytest.mark.parametrize("level_id", DAWN)
def test_dawn_harbor_buildings_are_clickable_in_overview_and_region_view(game_page: Page, game_url: str, level_id: str) -> None:
    """曙光港区四座重建地标的建筑本身可点击：总览与区域视图里，点轮廓环右下方的可靠可见点都打开该地标详情。"""
    open_map(game_page, game_url, reduced=True)
    heading = {"terminal-rift": "终端裂谷", "zero-gate": "零号城门", "core-district": "核心街区", "data-repair": "数据维修带"}[level_id]
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    point = building_click_point(game_page, level_id)
    game_page.mouse.click(point["x"], point["y"])
    expect(details.get_by_role("heading", name=heading, exact=True)).to_be_visible()
    assert_detail_panel_does_not_cover(game_page, level_id, "总览")
    game_page.keyboard.press("Escape")
    expect(details).to_have_count(0)

    region_button(game_page, "曙光港区").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "dawn")
    for other in DAWN:
        assert_projected_label_is_operable(game_page, other, "区域视图")
    point = building_click_point(game_page, level_id)
    game_page.mouse.click(point["x"], point["y"])
    expect(details.get_by_role("heading", name=heading, exact=True)).to_be_visible()
    for other in DAWN:
        assert_projected_label_is_operable(game_page, other, "区域视图·详情打开")


def zoom_onto(page: Page, level_id: str, steps: int = 4) -> None:
    """玩家看近景的真实操作：在区域视图里把滚轮对准地标（锚点下方 90px 处的建筑）向下滚。"""
    anchor = projected_geometry(page, page.locator(f"[data-level-id='{level_id}']"))["anchor"]
    assert anchor is not None, f"{level_id} 没有投影锚点"
    point = {"x": anchor["x"], "y": anchor["y"] + 90}
    page.mouse.move(point["x"], point["y"])
    for _ in range(steps):
        page.mouse.wheel(0, -400)
        page.wait_for_timeout(120)
    page.wait_for_timeout(400)


def test_dawn_harbor_views_render_at_both_viewports(game_page: Page, game_url: str) -> None:
    """固定机位交付截图：两种分辩率的区域总览与四座地标近景；SCREENSHOT_RECORD=delivered 时写入 screenshots/delivered/。"""
    record = os.environ.get("SCREENSHOT_RECORD")
    open_map(game_page, game_url, reduced=True)
    for width, height in VIEWS:
        game_page.set_viewport_size({"width": width, "height": height})
        game_page.wait_for_timeout(400)
        if record == "delivered":
            DELIVERED_DIR.mkdir(parents=True, exist_ok=True)
            game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"map-{width}x{height}.png"), full_page=True)
        region_button(game_page, "曙光港区").click()
        expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "dawn")
        for level_id in DAWN:
            assert_projected_label_is_operable(game_page, level_id, f"{width}×{height}")
        game_page.wait_for_timeout(400)
        if record == "delivered":
            game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"dawn-overview-{width}x{height}.png"), full_page=True)
        for level_id in DAWN:
            zoom_onto(game_page, level_id)
            ring = game_page.locator(f".zg-focus-ring[data-ring-level='{level_id}']")
            expect(ring).to_have_attribute("points", re.compile(r"-?\d"))
            if record == "delivered":
                game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"dawn-{level_id}-{width}x{height}.png"), full_page=True)
            point = building_click_point(game_page, level_id)
            game_page.mouse.click(point["x"], point["y"])
            expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_be_visible()
            game_page.keyboard.press("Escape")
            region_button(game_page, "曙光港区").click()
            expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "dawn")
