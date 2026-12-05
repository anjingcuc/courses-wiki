"""视觉 T08：WebGL 不可用时的等距插画降级。

此前 WebGL 不可用时退回一张平面图元地图；本票之后退回一张手工绘制的等距插画——SVG 里三大区域各一个 <g>
（曙光港区港口、系统中枢工业平台、暗潮深渊坑洞）与十二处地标的剪影路径，一次绘制；名称标签、面板与
反馈动效沿用三维模式同一套玻璃标签与面板，只有地图本身退化为静态。
测试只走公开结果：SVG 的 role / aria-label / data-region / data-level-id 剪影与锚点、标签的 data-anchor-x/y、
计算样式与既有的投影对位助手；不硬编码像素位置。
"""

from __future__ import annotations

import os
import re
from pathlib import Path

from playwright.sync_api import Page, expect
import pytest

from conftest import (
    DELIVERED_DIR,
    assert_detail_panel_does_not_cover,
    assert_label_is_clickable,
    landmark_geometry,
)
from test_t01_expedition import answer_key
from test_t02_economy import answer_trial, browse_all_intel_pages
from test_t04_rift import open_terminal_details
from test_t15_finale import WEBGL_OFF, callout, open_fresh_map


pytestmark = pytest.mark.game

REGIONS = ("dawn", "system", "abyss")
LANDMARKS = (
    "terminal-rift", "zero-gate", "core-district", "data-repair",
    "pipeline-foundry", "mirror-isle", "boot-gate", "process-tower",
    "plague-zone", "hunter-core", "automation-workshop", "old-world-archive",
)
MAX_ILLUSTRATION_BYTES = 30 * 1024
VIEWBOX = (1468, 620)  # the map field's content box at every desktop viewport


def open_illustrated_map(page: Page, game_url: str, fresh: bool = True) -> None:
    """WebGL 不可用：进入地图即等距插画（没有画布）。fresh 为假时保留既有存档（例如已全通主线的档案）。"""
    page.add_init_script(WEBGL_OFF)
    page.goto(game_url)
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="开始游戏" if fresh else "继续远征", exact=True).click()
    expect(page.get_by_role("img", name="浮空大陆矢量地图", exact=True)).to_be_visible()
    expect(page.locator("canvas")).to_have_count(0)


def illustration(page: Page):
    return page.locator(".zg-render-host svg[data-map='illustration']")


def silhouette(page: Page, level_id: str):
    return page.locator(f".zg-render-host svg path.zg-iso-landmark[data-landmark='{level_id}']")


def test_webgl_unavailable_draws_one_isometric_illustration_with_three_regions_and_twelve_silhouettes(game_page: Page, game_url: str) -> None:
    """WebGL 不可用时不再是旧平面图：一张 SVG 等距插画，三大区域各一个 <g>，十二处地标各一条剪影路径，
    一次绘制约 30KB 以内；旧世界档案在全通主线前被迷雾封住。"""
    open_illustrated_map(game_page, game_url)
    svg = illustration(game_page)
    expect(svg).to_have_attribute("viewBox", f"0 0 {VIEWBOX[0]} {VIEWBOX[1]}")
    for region in REGIONS:
        expect(svg.locator(f"g[data-region='{region}']")).to_have_count(1)
    for level_id in LANDMARKS:
        expect(silhouette(game_page, level_id)).to_have_count(1)
    expect(svg.locator("path.zg-iso-landmark")).to_have_count(12)
    size = svg.evaluate("node => new TextEncoder().encode(node.outerHTML).length")
    assert size <= MAX_ILLUSTRATION_BYTES, f"等距插画一次绘制应 ≤30KB，实际 {size} 字节"
    expect(svg).to_have_attribute("data-archive-sealed", "true")
    expect(game_page.locator(".zg-map-field")).to_have_class(re.compile(r"\bis-illustrated\b"))


def test_illustration_labels_are_the_same_chips_sitting_above_their_silhouettes(game_page: Page, game_url: str) -> None:
    """降级版的名称标签复用三维模式的紧凑玻璃标签：底边中点落在剪影顶部的锚点上（data-anchor-x/y），
    可点击、不被详情面板盖住；剪影的 data-state 与标签一致；选中后剪影同步高亮。"""
    open_illustrated_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        game_page.wait_for_timeout(300)
        expect(game_page.locator(".zg-node")).to_have_count(11)
        for level_id in LANDMARKS[:-1]:
            node = game_page.locator(f"[data-level-id='{level_id}']")
            expect(node).to_be_visible()
            geometry = landmark_geometry(game_page, level_id)
            assert geometry["anchor"] is not None, f"{level_id} 的标签没有锚点"
            box = geometry["label"]
            center_x = box["x"] + box["width"] / 2
            bottom = box["y"] + box["height"]
            assert abs(center_x - geometry["anchor"]["x"]) <= 3, f"{level_id}（{width}×{height}）标签水平偏离剪影：{center_x:.1f} vs {geometry['anchor']['x']:.1f}"
            assert abs(bottom - geometry["anchor"]["y"]) <= 3, f"{level_id}（{width}×{height}）标签没有贴在剪影上方：{bottom:.1f} vs {geometry['anchor']['y']:.1f}"
            anchor_on_path = silhouette(game_page, level_id).evaluate("node => [node.dataset.anchorX, node.dataset.anchorY]")
            assert [float(anchor_on_path[0]), float(anchor_on_path[1])] == landmark_data_anchor(game_page, level_id), level_id
            assert silhouette(game_page, level_id).get_attribute("data-state") == node.get_attribute("data-state")
            assert_label_is_clickable(game_page, level_id)

    game_page.set_viewport_size({"width": 1366, "height": 768})
    game_page.wait_for_timeout(300)
    # 紧凑标签与三维模式同一配方：140px 宽、28px 徽标、16px 名称。
    node = game_page.locator("[data-level-id='terminal-rift']")
    assert node.evaluate("node => node.getBoundingClientRect().width / (node.closest('.zg-map-field').getBoundingClientRect().width / node.closest('.zg-map-field').offsetWidth)") == pytest.approx(140, abs=1)
    assert node.locator(".zg-node-name").evaluate("node => getComputedStyle(node).fontSize") == "16px"
    assert node.locator(".zg-node-marker").evaluate("node => getComputedStyle(node).fontSize") == "11px"
    assert game_page.get_by_role("complementary", name="节点详情", exact=True).count() == 0
    node.click()
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details.get_by_role("heading", name="终端裂谷", exact=True)).to_be_visible()
    assert silhouette(game_page, "terminal-rift").evaluate("node => node.classList.contains('is-selected')") is True
    assert_detail_panel_does_not_cover(game_page, "terminal-rift", "插画 1366×768")
    game_page.keyboard.press("Escape")
    expect(details).to_have_count(0)
    assert silhouette(game_page, "terminal-rift").evaluate("node => node.classList.contains('is-selected')") is False


def landmark_data_anchor(page: Page, level_id: str) -> list[float]:
    data = page.locator(f"[data-level-id='{level_id}']").evaluate("node => [node.dataset.anchorX, node.dataset.anchorY]")
    return [float(data[0]), float(data[1])]


def test_illustration_feedback_and_panels_match_the_three_dimensional_map(game_page: Page, game_url: str) -> None:
    """降级版复用同一套反馈动效：升星仍是三颗星依次点亮（约 1.8s），成就解锁仍有全屏庆祝层（约 2.5s）；
    节点详情与三维模式同为直角终端面板（ADR-0004）。"""
    open_illustrated_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    open_terminal_details(game_page)
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    style = details.evaluate(
        "node => { const s = getComputedStyle(node); return { clip: s.clipPath, blur: s.backdropFilter || s.webkitBackdropFilter || '', edge: s.borderTopWidth, animation: s.animationName }; }"
    )
    assert style["clip"] == "none" and "blur" not in style["blur"] and style["edge"] == "1px" and style["animation"] == "zg-panel-open", style
    game_page.get_by_role("button", name="进入情报站", exact=True).click()
    browse_all_intel_pages(game_page)
    game_page.get_by_role("button", name="完成破译", exact=True).click()
    overlay = game_page.locator("[data-game-stage] .zg-celebration[data-feedback='achievement']")
    expect(overlay).to_be_visible()
    expect(overlay).to_have_attribute("data-duration", "2500")
    game_page.get_by_role("button", name="前往试炼", exact=True).click()
    answer_trial(game_page, answer_key(), correct_answers=10)
    stars = game_page.get_by_role("region", name="试炼结算", exact=True).locator(".zg-result-stars")
    expect(stars).to_have_attribute("data-duration", "1800")
    expect(stars.locator(".zg-star.is-lit")).to_have_count(3, timeout=4000)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(illustration(game_page)).to_be_visible()
    expect(game_page.locator("[data-level-id='terminal-rift']")).to_have_attribute("data-state", "mastered")


def test_archive_silhouette_is_sealed_until_mainline_is_complete(game_page: Page, game_url: str) -> None:
    """全通主线前旧世界档案的剪影被迷雾封住（SVG 的 data-archive-sealed，剪影 is-sealed 且没有标签）；
    全通后解封、标签出现且同样贴在剪影上方。"""
    open_illustrated_map(game_page, game_url)
    expect(game_page.locator("[data-level-id='old-world-archive']")).to_have_count(0)
    expect(silhouette(game_page, "old-world-archive")).to_have_class(re.compile(r"\bis-sealed\b"))
    game_page.evaluate(
        """() => {
          const key = 'zhiyu-watch:archive:v1';
          const archive = JSON.parse(localStorage.getItem(key));
          for (const id of ZhiyuCampaign.order) {
            archive.levels[id] = { best: { correct: 0, stars: 1, perfect: false, attempts: 1, unassistedCorrect: 0, unassistedStars: 1 }, draft: null, lastQuestionOrder: [], settledAttempts: ['s'], intel: { visited: [], completed: false, rewardClaimed: false } };
          }
          localStorage.setItem(key, JSON.stringify(archive));
        }"""
    )
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(illustration(game_page)).to_have_attribute("data-archive-sealed", "false")
    expect(silhouette(game_page, "old-world-archive")).not_to_have_class(re.compile(r"\bis-sealed\b"))
    node = game_page.locator("[data-level-id='old-world-archive']")
    expect(node).to_be_visible()
    geometry = landmark_geometry(game_page, "old-world-archive")
    assert geometry["anchor"] is not None
    box = geometry["label"]
    assert abs(box["x"] + box["width"] / 2 - geometry["anchor"]["x"]) <= 3
    assert abs(box["y"] + box["height"] - geometry["anchor"]["y"]) <= 3
    node.click()
    assert_detail_panel_does_not_cover(game_page, "old-world-archive", "插画档案 1366×768")
    expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_contain_text("档案已开放")


def test_illustrated_map_views_are_delivered_at_1366(game_page: Page, game_url: str) -> None:
    """固定机位交付截图：等距插画地图总览与打开节点详情的瞬间（1366×768）；SCREENSHOT_RECORD=delivered 时写入 screenshots/delivered/。"""
    record = os.environ.get("SCREENSHOT_RECORD")
    open_illustrated_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    game_page.evaluate("document.fonts.ready")
    if record == "delivered":
        DELIVERED_DIR.mkdir(parents=True, exist_ok=True)
        game_page.screenshot(path=str(DELIVERED_DIR / "svg-map-1366x768.png"), full_page=True)
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_be_visible()
    if record == "delivered":
        game_page.screenshot(path=str(DELIVERED_DIR / "svg-map-detail-1366x768.png"), full_page=True)
