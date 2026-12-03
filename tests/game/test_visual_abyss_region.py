"""视觉 T05：暗潮深渊废弃坑洞与旧世界档案石碑。

暗潮疫区与猎手核心从图元浮岛重建为程序化建筑（隔离区、核心反应堆），区域有了下沉的坑洞、发红光的裂隙、
断裂的残骸、暗色水洼、红紫色的低垂浓雾与飘浮灰烬；旧世界档案是地图边缘一座半掩埋的古老石碑——全通主线前
被迷雾完全遮蔽且不可点击，通关后迷雾散去、露出全息铭文并可进入。
测试仍只走公开接缝：名称标签的投影锚点与 data-state、轮廓环的 points、视图条按钮的 aria-pressed、地图区域的
data-view，以及玩家真实操作（点建筑、点按钮、拖拽、滚轮）。不硬编码像素位置，不断言几何体数量或材质参数；
建筑是否「变了」「在动」只以玩家看得到的画面裁片来比对。
"""

from __future__ import annotations

from io import BytesIO

import pytest
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import Page, expect

import os
import re
from pathlib import Path

from conftest import DELIVERED_DIR, assert_projected_label_is_operable, building_click_point, wait_for_labels_settled
from test_visual_region import anchors, canvas_point, distance, open_map, region_button, wait_for_stable_anchors, zoom_onto
from test_visual_projection import ALL_MAINLINE, completed, seed_archive, wait_for_projection

pytestmark = pytest.mark.game

ABYSS = ("plague-zone", "hunter-core")
HEADINGS = {"plague-zone": "暗潮疫区", "hunter-core": "猎手核心", "old-world-archive": "旧世界档案"}
ARCHIVE = "old-world-archive"
VIEWS = ((1366, 768), (1920, 1080))


def complete_mainline(archive: dict) -> None:
    for level_id in ALL_MAINLINE:
        archive["levels"][level_id] = completed(1)


def open_map_with_mainline_complete(game_page: Page, game_url: str, reduced: bool) -> None:
    """全通十处主线后进入地图：旧世界档案解锁（标签出现、石碑可见可点）。reduced 决定是否按减少动态效果；
    seed_archive 自身按减少动态效果播种，之后要显式切回目标模式再重载。"""
    seed_archive(game_page, game_url, complete_mainline)
    game_page.emulate_media(reduced_motion="reduce" if reduced else "no-preference")
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    wait_for_projection(game_page)
    expect(game_page.locator(f"[data-level-id='{ARCHIVE}']")).to_be_visible()


def ring_of(page: Page, level_id: str):
    return page.locator(f".zg-focus-ring[data-ring-level='{level_id}']")


def details_panel(page: Page):
    return page.get_by_role("complementary", name="节点详情", exact=True)


@pytest.mark.parametrize("level_id", ABYSS)
def test_abyss_landmarks_are_grounded_buildings_clickable_in_overview_and_region_view(
    game_page: Page, game_url: str, level_id: str
) -> None:
    """暗潮疫区与猎手核心是落在坑洞地面上的建筑而不是漂浮的图元岛：选中后轮廓环逐帧稳定；
    总览与区域视图里点建筑本身都打开该地标详情，区域视图里两座地标的名称标签贴在建筑上方且可点击。"""
    open_map(game_page, game_url, reduced=False)
    details = details_panel(game_page)
    game_page.locator(f"[data-level-id='{level_id}']").click()
    expect(details.get_by_role("heading", name=HEADINGS[level_id], exact=True)).to_be_visible()
    # 点击会触发约 450ms 的推近运镜（规格 #61 §5）：运镜途中镜头在动、轮廓环跟着动，不是漂浮漂移。
    # 先等镜头停稳，再核对"两帧之间环不漂移"——这才是本断言要守的东西。
    wait_for_labels_settled(game_page)
    ring = ring_of(game_page, level_id)
    points = ring.get_attribute("points")
    game_page.wait_for_timeout(450)
    assert ring.get_attribute("points") == points, f"{level_id} 应落在坑洞地面上，轮廓环不应逐帧漂移"
    game_page.keyboard.press("Escape")
    expect(details).to_have_count(0)

    region_button(game_page, "暗潮深渊").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "abyss")
    expect(region_button(game_page, "暗潮深渊")).to_have_attribute("aria-pressed", "true")
    # 运镜途中标签按视差延迟滞后于锚点：等镜头停稳再核对对位。
    wait_for_stable_anchors(game_page)
    for other in ABYSS:
        assert_projected_label_is_operable(game_page, other, "暗潮深渊视图")
    point = building_click_point(game_page, level_id)
    game_page.mouse.click(point["x"], point["y"])
    expect(details.get_by_role("heading", name=HEADINGS[level_id], exact=True)).to_be_visible()
    wait_for_stable_anchors(game_page)
    for other in ABYSS:
        assert_projected_label_is_operable(game_page, other, "暗潮深渊视图·详情打开")
    game_page.keyboard.press("Escape")
    expect(details).to_have_count(0)


def test_abyss_landmarks_are_alive(game_page: Page, game_url: str) -> None:
    """疫区的孢子囊浮动、裂隙红光脉动，反应堆的准星环旋转、核心悬浮、能量束呼吸：减少动态效果下两座建筑静止，
    同一机位、同一裁片相隔 600ms 的画面一致；正常模式下裁片明显在变。"""
    open_map(game_page, game_url, reduced=True)
    region_button(game_page, "暗潮深渊").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "abyss")
    still = {}
    for level_id in ABYSS:
        zoom_onto(game_page, level_id)
        game_page.wait_for_timeout(500)
        still[level_id] = (upper_clip(game_page, level_id), upper_clip(game_page, level_id, delay=600))
        region_button(game_page, "暗潮深渊").click()
    for level_id in ABYSS:
        assert clip_mse(*still[level_id]) < 4, f"减少动态效果下 {level_id} 应是静止的"

    # open_map 只在 reduced 时设置媒体查询：上一段留下的 reduce 要显式复位，否则正常模式下也不动。
    game_page.emulate_media(reduced_motion="no-preference")
    open_map(game_page, game_url, reduced=False)
    region_button(game_page, "暗潮深渊").click()
    wait_for_stable_anchors(game_page)
    for level_id in ABYSS:
        zoom_onto(game_page, level_id)
        game_page.wait_for_timeout(500)
        moving = (upper_clip(game_page, level_id), upper_clip(game_page, level_id, delay=600))
        assert clip_mse(*moving) > 12, f"{level_id} 的悬浮件应在运动"
        region_button(game_page, "暗潮深渊").click()
    wait_for_stable_anchors(game_page)


def upper_clip(page: Page, level_id: str, delay: int = 0) -> bytes:
    """建筑轮廓环内上半部的裁片：孢子囊与准星环所在，避开顶上的标签与底下的基座。"""
    if delay:
        page.wait_for_timeout(delay)
    box = ring_of(page, level_id).bounding_box()
    assert box is not None and box["width"] > 0, f"{level_id} 没有地标轮廓环"
    return page.screenshot(clip={"x": box["x"] + box["width"] * 0.2, "y": box["y"] + box["height"] * 0.3, "width": box["width"] * 0.6, "height": box["height"] * 0.3})


def clip_mse(a: bytes, b: bytes) -> float:
    """两张同尺寸裁片的逐通道均方差（0–255 标度）。"""
    with Image.open(BytesIO(a)) as image:
        first = image.convert("RGB")
    with Image.open(BytesIO(b)) as image:
        second = image.convert("RGB")
    assert first.size == second.size
    diff = ImageChops.difference(first, second)
    return sum(value * value for value in ImageStat.Stat(diff).rms) / 3


def archive_spot(page: Page) -> dict:
    """旧世界档案应在的屏幕位置：与疫区、猎手核心同排同列距（档案在猎手核心右侧一列），不写死像素。"""
    where = anchors(page, ("plague-zone", "hunter-core"))
    plague, hunter = where["plague-zone"], where["hunter-core"]
    return {"x": hunter[0] + (hunter[0] - plague[0]), "y": hunter[1] + (hunter[1] - plague[1])}


def stele_clip(page: Page) -> bytes:
    """档案轮廓环内上半部的裁片：石碑与全息铭文所在（避开顶上的标签与底下的土丘）。"""
    box = ring_of(page, ARCHIVE).bounding_box()
    assert box is not None and box["width"] > 0, "旧世界档案没有地标轮廓环"
    return page.screenshot(clip={"x": box["x"] + box["width"] * 0.15, "y": box["y"] + box["height"] * 0.25, "width": box["width"] * 0.7, "height": box["height"] * 0.5})


def zoom_onto_point(page: Page, point: dict, steps: int = 4) -> None:
    """玩家看近景的真实操作：在区域视图里把滚轮对准地图上的一点向下滚（用于没有标签可对准的迷雾处）。"""
    page.mouse.move(point["x"], point["y"])
    for _ in range(steps):
        page.mouse.wheel(0, -400)
        page.wait_for_timeout(120)
    page.wait_for_timeout(400)


def test_archive_is_sealed_in_fog_until_mainline_is_complete(game_page: Page, game_url: str) -> None:
    """全通主线前：暗潮深渊里没有旧世界档案的标签与轮廓环，点它所在的位置什么也打不开（迷雾完全遮蔽且不可点击）；
       全通后同一位置出现可点选的石碑，且这一带的画面与迷雾笼罩时明显不同。"""
    details = details_panel(game_page)
    open_map(game_page, game_url, reduced=True)
    region_button(game_page, "暗潮深渊").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "abyss")
    expect(game_page.locator(f"[data-level-id='{ARCHIVE}']")).to_have_count(0)
    expect(game_page.locator(f".zg-focus-ring[data-ring-level='{ARCHIVE}']")).to_have_count(0)
    spot = archive_spot(game_page)
    game_page.mouse.click(spot["x"], spot["y"])
    game_page.wait_for_timeout(500)
    expect(details.get_by_role("heading", name=HEADINGS[ARCHIVE], exact=True)).to_have_count(0), "迷雾遮蔽的石碑不可点击"
    if details.count():
        game_page.keyboard.press("Escape")
        game_page.wait_for_timeout(500)
    fogged = fog_clip(game_page, spot)

    open_map_with_mainline_complete(game_page, game_url, reduced=True)
    region_button(game_page, "暗潮深渊").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "abyss")
    assert_projected_label_is_operable(game_page, ARCHIVE, "全通后·暗潮深渊视图")
    revealed = fog_clip(game_page, archive_spot(game_page))
    assert clip_mse(fogged, revealed) > 10, "全通后迷雾应散去，档案所在处的画面应明显变化"
    point = building_click_point(game_page, ARCHIVE)
    game_page.mouse.click(point["x"], point["y"])
    expect(details.get_by_role("heading", name=HEADINGS[ARCHIVE], exact=True)).to_be_visible()


def fog_clip(page: Page, spot: dict) -> bytes:
    """以档案所在位置为中心的一块裁片（页面坐标）。"""
    return page.screenshot(clip={"x": spot["x"] - 90, "y": spot["y"] - 40, "width": 180, "height": 160})


def test_archive_fog_clears_and_holographic_inscription_fades_in(game_page: Page, game_url: str) -> None:
    """全通后进入地图：迷雾在数秒内散去、全息铭文淡入——正常模式下石碑处的画面随时间变化；
       减少动态效果下直接呈现解锁后的终态（静止）。"""
    open_map_with_mainline_complete(game_page, game_url, reduced=False)
    region_button(game_page, "暗潮深渊").click()
    wait_for_stable_anchors(game_page)
    zoom_onto(game_page, ARCHIVE)
    game_page.wait_for_timeout(300)
    early = stele_clip(game_page)
    game_page.wait_for_timeout(3200)
    late = stele_clip(game_page)
    assert clip_mse(early, late) > 8, "迷雾散去、全息铭文淡入：石碑处的画面应在变化"

    open_map_with_mainline_complete(game_page, game_url, reduced=True)
    region_button(game_page, "暗潮深渊").click()
    zoom_onto(game_page, ARCHIVE)
    game_page.wait_for_timeout(300)
    still = stele_clip(game_page)
    game_page.wait_for_timeout(900)
    assert clip_mse(still, stele_clip(game_page)) < 4, "减少动态效果下石碑与全息铭文应是静止的终态"


def test_flying_between_regions_crosses_the_abyss_continuously(game_page: Page, game_url: str) -> None:
    """从系统中枢飞往暗潮深渊、再从深渊飞往曙光港区：镜头跨越地形连续运镜（既不瞬间到达也不硬切），
       到站后两区地标可操作；交界处的雾带随镜头一起移动而不是突然出现。"""
    open_map(game_page, game_url, reduced=False)
    region_button(game_page, "系统中枢").click()
    wait_for_stable_anchors(game_page)
    before = anchors(game_page, ABYSS)
    region_button(game_page, "暗潮深渊").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "abyss")
    immediate = anchors(game_page, ABYSS)
    wait_for_stable_anchors(game_page)
    after = anchors(game_page, ABYSS)
    assert max(distance(before[k], after[k]) for k in ABYSS) > 8, "切换到暗潮深渊后镜头应当移动"
    assert any(distance(immediate[k], after[k]) > 1 for k in ABYSS), "跨区运镜应持续一段时间而不是硬切"
    for level_id in ABYSS:
        assert_projected_label_is_operable(game_page, level_id, "暗潮深渊视图")

    region_button(game_page, "曙光港区").click()
    expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "dawn")
    immediate = anchors(game_page, ABYSS)
    wait_for_stable_anchors(game_page)
    settled = anchors(game_page, ABYSS)
    assert max(distance(after[k], settled[k]) for k in ABYSS) > 8, "从深渊飞往港区镜头应当移动"
    assert any(distance(immediate[k], settled[k]) > 1 for k in ABYSS), "回程跨区运镜同样应连续"


def test_abyss_views_render_at_both_viewports(game_page: Page, game_url: str) -> None:
    """固定机位交付截图：两种分辨率的地图总览（三区）、暗潮深渊区域总览、两座地标近景、档案石碑解锁前（迷雾）与解锁后的近景；
       SCREENSHOT_RECORD=delivered 时写入 screenshots/delivered/。"""
    record = os.environ.get("SCREENSHOT_RECORD")
    open_map(game_page, game_url, reduced=True)
    for width, height in VIEWS:
        game_page.set_viewport_size({"width": width, "height": height})
        game_page.wait_for_timeout(400)
        if record == "delivered":
            DELIVERED_DIR.mkdir(parents=True, exist_ok=True)
            game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"map-{width}x{height}.png"), full_page=True)
        region_button(game_page, "暗潮深渊").click()
        expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "abyss")
        for level_id in ABYSS:
            assert_projected_label_is_operable(game_page, level_id, f"{width}×{height}")
        game_page.wait_for_timeout(400)
        if record == "delivered":
            game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"abyss-overview-{width}x{height}.png"), full_page=True)
        for level_id in ABYSS:
            zoom_onto(game_page, level_id)
            expect(ring_of(game_page, level_id)).to_have_attribute("points", re.compile(r"-?\d"))
            if record == "delivered":
                game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"abyss-{level_id}-{width}x{height}.png"), full_page=True)
            point = building_click_point(game_page, level_id)
            game_page.mouse.click(point["x"], point["y"])
            expect(details_panel(game_page)).to_be_visible()
            game_page.keyboard.press("Escape")
            region_button(game_page, "暗潮深渊").click()
            expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "abyss")
        # 迷雾中的档案没有标签可对准：按同排同列距推算它应在的位置，对准那里滚轮放大取近景。
        spot = archive_spot(game_page)
        zoom_onto_point(game_page, spot)
        expect(game_page.locator(f"[data-level-id='{ARCHIVE}']")).to_have_count(0)
        if record == "delivered":
            game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"abyss-archive-sealed-{width}x{height}.png"), full_page=True)
        region_button(game_page, "地图总览").click()
        expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "overview")

    open_map_with_mainline_complete(game_page, game_url, reduced=True)
    for width, height in VIEWS:
        game_page.set_viewport_size({"width": width, "height": height})
        game_page.wait_for_timeout(400)
        region_button(game_page, "暗潮深渊").click()
        expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "abyss")
        assert_projected_label_is_operable(game_page, ARCHIVE, f"{width}×{height}")
        zoom_onto(game_page, ARCHIVE)
        if record == "delivered":
            game_page.screenshot(path=str(Path(DELIVERED_DIR) / f"abyss-archive-unlocked-{width}x{height}.png"), full_page=True)
        point = building_click_point(game_page, ARCHIVE)
        game_page.mouse.click(point["x"], point["y"])
        expect(details_panel(game_page).get_by_role("heading", name=HEADINGS[ARCHIVE], exact=True)).to_be_visible()
        game_page.keyboard.press("Escape")
        region_button(game_page, "地图总览").click()
        expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", "overview")
