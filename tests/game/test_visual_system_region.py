"""视觉 T04：系统中枢工业平台与支线自动化工坊。

系统中枢四座主线地标改为程序化工业建筑（铸厂、浮岛、引导门、进程高塔），区域有了架空平台与楼梯、
密集管线与阀门、蒸汽与火花、工业色调的雾气；支线自动化工坊是管线铸厂旁一座有机械臂与传送带的装配车间，
完成管线铸厂后机械臂启动、灯光变化。测试仍只走公开接缝：名称标签的投影锚点与 data-state、轮廓环的 points、
视图条按钮的 aria-pressed、地图区域的 data-view，以及玩家真实操作（点建筑、点按钮、拖拽、滚轮）。
不硬编码像素位置，不断言几何体数量或材质参数；建筑是否「变了」只以玩家看得到的画面裁片来比对。
"""

from __future__ import annotations

import os
import re
from io import BytesIO
from pathlib import Path

import pytest
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import Page, expect

from conftest import (
    DELIVERED_DIR,
    assert_projected_label_is_operable,
    building_click_point,
)
from test_visual_projection import (
    REDUCED_ARCHIVE_JS,
    completed,
    seed_archive,
    wait_for_projection,
)
from test_visual_region import (
    anchors,
    canvas_point,
    distance,
    open_map,
    region_button,
    wait_for_stable_anchors,
    zoom_onto,
)


pytestmark = pytest.mark.game

SYSTEM = ("process-tower", "boot-gate", "mirror-isle", "pipeline-foundry")
HEADINGS = {
    "process-tower": "进程高塔",
    "boot-gate": "引导之门",
    "mirror-isle": "镜像浮岛",
    "pipeline-foundry": "管线铸厂",
    "automation-workshop": "自动化工坊",
}
WORKSHOP = "automation-workshop"
VIEWS = ((1366, 768), (1920, 1080))
FOUNDRY_CHAIN = ("terminal-rift", "zero-gate", "core-district", "data-repair", "pipeline-foundry")


def ring_of(page: Page, level_id: str):
    return page.locator(f".zg-focus-ring[data-ring-level='{level_id}']")


def details_panel(page: Page):
    return game_details(page)


def game_details(page: Page):
    return page.get_by_role("complementary", name="节点详情", exact=True)


def clip_mse(a: bytes, b: bytes) -> float:
    """两张同尺寸裁片的逐通道均方差（0–255 标度）。"""
    with Image.open(BytesIO(a)) as image:
        first = image.convert("RGB")
    with Image.open(BytesIO(b)) as image:
        second = image.convert("RGB")
    assert first.size == second.size
    diff = ImageChops.difference(first, second)
    return sum(value * value for value in ImageStat.Stat(diff).rms) / 3


def building_clip(page: Page, level_id: str, inset=(0.1, 0.3, 0.5, 0.6)) -> bytes:
    """建筑轮廓环内一块裁片（页面坐标）：默认取环的中下部——车间前的机械臂与传送带所在，
    避开顶上的标签、北侧接管的管廊桥（区域动态物，与本票的状态无关）与基座前缘。"""
    box = ring_of(page, level_id).bounding_box()
    assert box is not None and box["width"] > 0, f"{level_id} 没有地标轮廓环"
    x = box["x"] + box["width"] * inset[0]
    y = box["y"] + box["height"] * inset[1]
    return page.screenshot(clip={"x": x, "y": y, "width": box["width"] * inset[2], "height": box["height"] * inset[3]})


def settle(page: Page) -> None:
    """等镜头彻底停稳：运镜缓动末段锚点变化小于 0.1px 会被「稳定」判定放过，裁片比对前再留一段时间。"""
    wait_for_stable_anchors(page)
    page.wait_for_timeout(900)


def zoom_onto_workshop(page: Page) -> None:
    """在「暗潮深渊」区域视图里把滚轮对准自动化工坊向下滚，让车间占满画面中部。先等区域运镜停稳再滚轮。"""
    region_button(page, "暗潮深渊").click()
    expect(page.locator(".zg-map-field")).to_have_attribute("data-view", "abyss")
    wait_for_stable_anchors(page)
    if page.locator(".zg-node-detail").count():
        page.keyboard.press("Escape")
    zoom_onto(page, WORKSHOP, steps=5)
    page.wait_for_timeout(500)


def open_workshop_unlocked(page: Page, game_url: str, reduced: bool) -> None:
    """完成管线铸厂（及其前置主线）后进入地图：自动化工坊开放。reduced 决定是否按减少动态效果。"""
    def complete_foundry(archive: dict) -> None:
        for level_id in FOUNDRY_CHAIN:
            archive["levels"][level_id] = completed(1)

    seed_archive(page, game_url, complete_foundry)
    page.emulate_media(reduced_motion="reduce" if reduced else "no-preference")
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()
    wait_for_projection(page)


def test_workshop_is_a_grounded_hall_that_comes_alive_after_the_foundry(game_page: Page, game_url: str) -> None:
    """自动化工坊是一座落在平台上的装配车间而不是漂浮的图元岛：选中后轮廓环逐帧稳定、锁定时车间静止；
    完成管线铸厂后它在建筑上给出可见的状态变化，并且车间里的机械臂与传送带动起来。"""
    details = details_panel(game_page)
    ring = ring_of(game_page, WORKSHOP)

    # 锁定态（未完成管线铸厂）：车间是落地的静止建筑。
    open_map(game_page, game_url, reduced=False)
    zoom_onto_workshop(game_page)
    settle(game_page)
    expect(game_page.locator(f"[data-level-id='{WORKSHOP}']")).to_have_attribute("data-state", "locked")
    still_a = building_clip(game_page, WORKSHOP)
    game_page.wait_for_timeout(600)
    still_b = building_clip(game_page, WORKSHOP)
    assert clip_mse(still_a, still_b) < 4, "锁定态的车间应是静止的"
    # 选中它：轮廓环每帧重算，落地的建筑逐帧不应漂移（漂浮的图元岛会）。
    game_page.locator(f"[data-level-id='{WORKSHOP}']").click()
    expect(details.get_by_role("heading", name=HEADINGS[WORKSHOP], exact=True)).to_be_visible()
    settle(game_page)
    points = ring.get_attribute("points")
    game_page.wait_for_timeout(450)
    assert ring.get_attribute("points") == points, "装配车间应落在平台上，轮廓环不应逐帧漂移"
    game_page.keyboard.press("Escape")
    expect(details).to_have_count(0)

    # 减少动态效果下的两种状态：同一机位、同一裁片，锁定与开放的画面必须明显不同（灯光与机械臂姿态）。
    open_map(game_page, game_url, reduced=True)
    zoom_onto_workshop(game_page)
    settle(game_page)
    locked = building_clip(game_page, WORKSHOP)
    open_workshop_unlocked(game_page, game_url, reduced=True)
    zoom_onto_workshop(game_page)
    settle(game_page)
    expect(game_page.locator(f"[data-level-id='{WORKSHOP}']")).to_have_attribute("data-state", "available")
    available = building_clip(game_page, WORKSHOP)
    assert clip_mse(locked, available) > 10, "完成管线铸厂后，自动化工坊的建筑本身应有可见的状态变化"

    # 开放后车间动起来：机械臂关节旋转、传送带送料。
    open_workshop_unlocked(game_page, game_url, reduced=False)
    zoom_onto_workshop(game_page)
    settle(game_page)
    moving_a = building_clip(game_page, WORKSHOP)
    game_page.wait_for_timeout(600)
    moving_b = building_clip(game_page, WORKSHOP)
    assert clip_mse(moving_a, moving_b) > 12, "开放后的自动化工坊里机械臂与传送带应在运动"


def test_escape_keeps_closing_node_details_on_the_map(game_page: Page, game_url: str) -> None:
    """地图上的 Esc 反复可用：收起节点详情后再次打开详情，Esc 仍能收起并把焦点交还该节点。
    此前处理器是一次性的——第一次 Esc 之后地图上再按 Esc 没有任何反应（T04 的点击试探每座地标要按两次 Esc 才暴露）。"""
    open_map(game_page, game_url, reduced=True)
    details = details_panel(game_page)
    label = game_page.locator("[data-level-id='terminal-rift']")
    for _ in range(2):
        label.click()
        expect(details.get_by_role("heading", name="终端裂谷", exact=True)).to_be_visible()
        game_page.keyboard.press("Escape")
        expect(details).to_have_count(0)
        expect(label).to_be_focused()


@pytest.mark.parametrize("level_id", SYSTEM)
def test_system_landmarks_are_clickable_in_overview_and_region_view(game_page: Page, game_url: str, level_id: str) -> None:
    """系统中枢四座重建地标的建筑本身可点击：总览与区域视图里，点轮廓环右下方的可靠可见点都打开该地标详情；
    区域视图里四座地标的名称标签都贴在建筑上方、完整露出且不被详情面板盖住。"""
    open_map(game_page, game_url, reduced=True)
    details = details_panel(game_page)
    point = building_click_point(game_page, level_id)
    game_page.mouse.click(point["x"], point["y"])
    expect(details.get_by_role("heading", name=HEADINGS[level_id], exact=True)).to_be_visible()
    game_page.keyboard.press("Escape")
    expect(details).to_have_count(0)

    region_button(game_page, "系统中枢").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "system")
    expect(region_button(game_page, "系统中枢")).to_have_attribute("aria-pressed", "true")
    for other in SYSTEM:
        assert_projected_label_is_operable(game_page, other, "系统中枢视图")
    point = building_click_point(game_page, level_id)
    game_page.mouse.click(point["x"], point["y"])
    expect(details.get_by_role("heading", name=HEADINGS[level_id], exact=True)).to_be_visible()
    for other in SYSTEM:
        assert_projected_label_is_operable(game_page, other, "系统中枢视图·详情打开")


def test_flying_from_dawn_to_system_is_continuous_and_yields_to_drag(game_page: Page, game_url: str) -> None:
    """从曙光港区飞往系统中枢：镜头跨越两区地形连续运镜（既不瞬间到达，也不硬切），到站后四座地标可操作、港区标签淡出；
    运镜途中拖拽立即接管，镜头停在拖拽留下的位置。"""
    open_map(game_page, game_url, reduced=False)
    region_button(game_page, "曙光港区").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "dawn")
    wait_for_stable_anchors(game_page)
    before = anchors(game_page, SYSTEM)
    point = canvas_point(game_page)

    region_button(game_page, "系统中枢").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "system")
    immediate = anchors(game_page, SYSTEM)
    wait_for_stable_anchors(game_page)
    after = anchors(game_page, SYSTEM)
    moved = [distance(before[level_id], after[level_id]) for level_id in SYSTEM]
    assert max(moved) > 8, "切换到系统中枢后镜头应当移动"
    assert any(distance(immediate[level_id], after[level_id]) > 1 for level_id in SYSTEM), "跨区运镜应持续一段时间而不是硬切"
    for level_id in SYSTEM:
        assert_projected_label_is_operable(game_page, level_id, "系统中枢视图")
    faded = game_page.locator("[data-level-id='terminal-rift']").evaluate("el => Number.parseFloat(getComputedStyle(el).opacity)")
    assert faded < 0.6, "曙光港区的地标标签在系统中枢视图里应淡出"

    # 对照：再从港区飞往系统中枢，途中拖拽接管。接管后镜头只随指针平移：四座地标相对港区视图里的位置移动 (60, 30)。
    region_button(game_page, "曙光港区").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "dawn")
    wait_for_stable_anchors(game_page)
    from_dawn = anchors(game_page, SYSTEM)
    region_button(game_page, "系统中枢").click()
    game_page.mouse.move(point["x"], point["y"])
    game_page.mouse.down()
    game_page.mouse.move(point["x"] + 30, point["y"] + 15, steps=3)
    game_page.mouse.move(point["x"] + 60, point["y"] + 30, steps=3)
    game_page.mouse.up()
    wait_for_stable_anchors(game_page)
    settled = anchors(game_page, SYSTEM)
    for level_id in SYSTEM:
        dx = settled[level_id][0] - from_dawn[level_id][0]
        dy = settled[level_id][1] - from_dawn[level_id][1]
        assert abs(dx - 60) <= 10 and abs(dy - 30) <= 10, f"拖拽接管后 {level_id} 应只随指针移动 (60, 30)，实际 ({dx:.1f}, {dy:.1f})"
    assert distance(settled["pipeline-foundry"], after["pipeline-foundry"]) > 60, "对照：不接管的跨区运镜会飞到区域取景，与拖拽留下的位置相距很远"


def test_system_region_views_render_at_both_viewports(game_page: Page, game_url: str) -> None:
    """固定机位交付截图：两种分辩率的地图总览、系统中枢区域总览、四座地标近景与支线车间近景；
    SCREENSHOT_RECORD=delivered 时写入 screenshots/delivered/。"""
    record = os.environ.get("SCREENSHOT_RECORD")
    open_map(game_page, game_url, reduced=True)
    for width, height in VIEWS:
        game_page.set_viewport_size({"width": width, "height": height})
        game_page.wait_for_timeout(400)
        if record == "delivered":
            DELIVERED_DIR.mkdir(parents=True, exist_ok=True)
            game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"map-{width}x{height}.png"), full_page=True)
        region_button(game_page, "系统中枢").click()
        expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "system")
        for level_id in SYSTEM:
            assert_projected_label_is_operable(game_page, level_id, f"{width}×{height}")
        game_page.wait_for_timeout(400)
        if record == "delivered":
            game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"system-overview-{width}x{height}.png"), full_page=True)
        for level_id in SYSTEM:
            zoom_onto(game_page, level_id)
            ring = ring_of(game_page, level_id)
            expect(ring).to_have_attribute("points", re.compile(r"-?\d"))
            if record == "delivered":
                game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"system-{level_id}-{width}x{height}.png"), full_page=True)
            point = building_click_point(game_page, level_id)
            game_page.mouse.click(point["x"], point["y"])
            expect(game_details(game_page)).to_be_visible()
            game_page.keyboard.press("Escape")
            region_button(game_page, "系统中枢").click()
            expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "system")
        # 支线自动化工坊属暗潮深渊排，但由本票建成：在暗潮深渊视图里取近景。
        region_button(game_page, "暗潮深渊").click()
        expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "abyss")
        assert_projected_label_is_operable(game_page, WORKSHOP, f"{width}×{height}")
        zoom_onto(game_page, WORKSHOP)
        if record == "delivered":
            game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"system-{WORKSHOP}-{width}x{height}.png"), full_page=True)
        point = building_click_point(game_page, WORKSHOP)
        game_page.mouse.click(point["x"], point["y"])
        expect(game_details(game_page).get_by_role("heading", name=HEADINGS[WORKSHOP], exact=True)).to_be_visible()
        game_page.keyboard.press("Escape")
        region_button(game_page, "地图总览").click()
        expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "overview")
