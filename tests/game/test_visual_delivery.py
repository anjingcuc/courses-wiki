"""视觉第三轮 T05（工单 #91 §4）：交付截图采齐——试玩者逐张核对的凭证。

固定机位截图只走真实界面：主菜单、节点详情、补给站、荣耀殿堂、试炼面板、成就解锁与升星的关键帧，在 1366×768 与 1920×1080
各采一张；三区总览、地图总览与每个地标近景由 test_visual_region / test_visual_system_region / test_visual_abyss_region 在同一次
SCREENSHOT_RECORD=delivered 的运行里采齐。SCREENSHOT_RECORD=delivered 时写入 screenshots/delivered/（不入库）；
不设置时用例照常走一遍并核对界面可见，只是不落盘。不读取任何私有函数。
"""

from __future__ import annotations

import os
import re

import pytest
from playwright.sync_api import Page, expect

from conftest import DELIVERED_DIR
from test_t01_expedition import answer_key
from test_t02_economy import answer_trial, browse_all_intel_pages
from test_t04_rift import open_terminal_details
from test_t15_finale import callout, open_game


pytestmark = pytest.mark.game

VIEWS = ((1366, 768), (1920, 1080))
# 面板与遮罩的切入动画约 200ms，庆祝层的徽章约 0.8s 翻到正面：落盘前等动画走完。
SETTLE_MS = 450


def deliver(page: Page, name: str, width: int, height: int) -> None:
    if os.environ.get("SCREENSHOT_RECORD") != "delivered":
        return
    DELIVERED_DIR.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(DELIVERED_DIR / f"{name}-{width}x{height}.png"), full_page=True)


def use_view(page: Page, width: int, height: int) -> None:
    page.set_viewport_size({"width": width, "height": height})
    page.wait_for_timeout(SETTLE_MS)


def trial_entry(scope):
    """详情面板里的试炼入口：没有草稿时是「开始试炼」，中途退出留有草稿后是「继续试炼」。"""
    return scope.get_by_role("button", name=re.compile(r"^(开始|继续)试炼$"))


def test_terminal_layer_screens_are_delivered_at_both_viewports(game_page: Page, game_url: str) -> None:
    """主菜单（已有冒险档案）、节点详情、补给站、荣耀殿堂与试炼面板（题目卡）在两种分辨率下各采一张；
    每个界面都先核对它真的可见、可操作。"""
    open_game(game_page, game_url)
    game_page.get_by_role("button", name="开始游戏", exact=True).click()
    map_region = game_page.get_by_role("region", name="世界地图", exact=True)
    expect(map_region).to_be_visible()
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    game_page.evaluate("document.fonts.ready")

    # 主菜单：有一份冒险档案时的四个入口（继续远征 / 新的远征 / 设置 / 冒险档案）。
    map_region.get_by_role("button", name="返回主菜单", exact=True).click()
    menu = game_page.get_by_role("main", name="主菜单", exact=True)
    for width, height in VIEWS:
        use_view(game_page, width, height)
        expect(menu.get_by_role("button", name="继续远征", exact=True)).to_be_visible()
        deliver(game_page, "menu", width, height)
    menu.get_by_role("button", name="继续远征", exact=True).click()
    expect(map_region).to_be_visible()

    for width, height in VIEWS:
        use_view(game_page, width, height)
        # 节点详情：下一可玩地标的面板（含章节与进度两行分舱字段）。
        open_terminal_details(game_page)
        details = map_region.get_by_role("complementary", name="节点详情", exact=True)
        game_page.wait_for_timeout(SETTLE_MS)
        expect(trial_entry(details)).to_be_visible()
        deliver(game_page, "node-detail", width, height)
        # 试炼面板：题目卡与四个选项。
        trial_entry(details).click()
        question = game_page.get_by_role("group", name="当前题目", exact=True)
        expect(question).to_be_visible()
        game_page.wait_for_timeout(SETTLE_MS)
        deliver(game_page, "trial-panel", width, height)
        game_page.keyboard.press("Escape")
        expect(map_region).to_be_visible()
        # 补给站：余额、道具卡与价格。
        map_region.get_by_role("button", name="补给站", exact=True).click()
        shop = game_page.get_by_role("region", name="补给站", exact=True)
        expect(shop).to_be_visible()
        game_page.wait_for_timeout(SETTLE_MS)
        expect(shop.locator(".zg-shop-item").first).to_be_visible()
        deliver(game_page, "shop", width, height)
        shop.get_by_role("button", name="返回地图", exact=True).click()
        expect(map_region).to_be_visible()
        # 荣耀殿堂：成就卡与汇总。
        map_region.get_by_role("button", name="荣耀殿堂", exact=True).click()
        hall = game_page.get_by_role("region", name="荣耀殿堂", exact=True)
        expect(hall).to_be_visible()
        game_page.wait_for_timeout(SETTLE_MS)
        expect(hall.locator(".zg-achievement").first).to_be_visible()
        deliver(game_page, "hall-of-fame", width, height)
        hall.get_by_role("button", name="返回地图", exact=True).click()
        expect(map_region).to_be_visible()
        game_page.keyboard.press("Escape")


def test_celebration_keyframes_are_delivered_at_both_viewports(game_page: Page, game_url: str) -> None:
    """成就解锁（徽章翻到正面、金色粒子爆发）与升星（三颗星依次点亮、带冲击波）的关键帧在两种分辨率下各采一张：
    每种分辨率都从一份全新档案出发，采到的是同一组成就与同一次升星。"""
    for width, height in VIEWS:
        game_page.goto(game_url)
        game_page.wait_for_load_state("networkidle")
        game_page.evaluate("localStorage.clear()")
        game_page.reload()
        game_page.wait_for_load_state("networkidle")
        use_view(game_page, width, height)
        game_page.get_by_role("button", name="开始游戏", exact=True).click()
        map_region = game_page.get_by_role("region", name="世界地图", exact=True)
        expect(map_region).to_be_visible()
        callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
        game_page.evaluate("document.fonts.ready")

        # 首次完成情报站破译解锁「初次破译」：全屏庆祝层约 2.5 秒，徽章约 0.8 秒翻到正面时留帧。
        map_region.get_by_role("button", name="终端裂谷", exact=True).click()
        map_region.get_by_role("button", name="进入情报站", exact=True).click()
        browse_all_intel_pages(game_page)
        game_page.get_by_role("button", name="完成破译", exact=True).click()
        overlay = game_page.locator("[data-game-stage] .zg-celebration[data-feedback='achievement']")
        expect(overlay).to_be_visible()
        expect(overlay.locator(".zg-celebration-name")).to_have_text("初次破译")
        game_page.wait_for_timeout(800)
        deliver(game_page, "achievement-unlock", width, height)
        expect(overlay).to_have_count(0, timeout=4000)
        game_page.get_by_role("button", name="返回地图", exact=True).click()
        expect(map_region).to_be_visible()

        # 升星：首通会同时弹出成就庆祝层盖住结算页，重挑战不再解锁成就，升星瞬间清晰可见。
        open_terminal_details(game_page)
        trial_entry(map_region).click()
        answer_trial(game_page, answer_key(), correct_answers=10)
        result = game_page.get_by_role("region", name="试炼结算", exact=True)
        expect(result).to_be_visible()
        expect(game_page.locator(".zg-celebration")).to_have_count(0, timeout=4000)
        game_page.wait_for_timeout(2600)
        result.get_by_role("button", name="再次挑战", exact=True).click()
        answer_trial(game_page, answer_key(), correct_answers=10)
        stars = result.locator(".zg-result-stars")
        expect(stars).to_have_attribute("data-stars", "3")
        game_page.wait_for_timeout(600)
        deliver(game_page, "star-reveal", width, height)
        expect(stars.locator(".zg-star.is-lit")).to_have_count(3, timeout=4000)
        game_page.get_by_role("button", name="返回地图", exact=True).click()
        expect(map_region).to_be_visible()
