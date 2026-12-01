"""T03：通过真实构建后 UI 验证受约束的道具补星与双重星级记录。"""

from __future__ import annotations

import json
from pathlib import Path

from playwright.sync_api import Page, expect
import pytest

from test_t01_expedition import answer_key, open_game, start_trial_from_fresh_game
from test_t02_economy import answer_trial, read_archive, write_archive


pytestmark = pytest.mark.game


def open_terminal_details_from_map(page: Page) -> None:
    page.get_by_role("button", name="终端裂谷", exact=True).click()
    expect(page.get_by_role("complementary", name="节点详情", exact=True)).to_be_visible()


def reload_and_continue(page: Page) -> None:
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()


def test_two_star_level_can_buy_and_use_one_starboost_without_rewriting_original_history(
    game_page: Page, game_url: str
) -> None:
    """原始 7/10 补星后仅展示升三星，原始、无协助、完美和协助轴保持独立。"""
    start_trial_from_fresh_game(game_page, game_url)
    answer_trial(game_page, answer_key(), correct_answers=7)
    archive = read_archive(game_page)
    assert archive["coins"] == 85
    original = dict(archive["levels"]["terminal-rift"]["best"])

    # 通过公开浏览器存档接缝补足购买余额；购买与补星仍全部走真实 UI。
    archive["coins"] = 285
    write_archive(game_page, archive)
    reload_and_continue(game_page)
    game_page.get_by_role("button", name="补给站", exact=True).click()
    shop = game_page.get_by_role("region", name="补给站", exact=True)
    expect(shop).to_contain_text("加星卡")
    expect(shop).to_contain_text("200 金币")
    game_page.get_by_role("button", name="购买 加星卡 · 200 金币", exact=True).click()
    assert read_archive(game_page)["coins"] == 85
    assert read_archive(game_page)["inventory"]["starboost"] == 1

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_terminal_details_from_map(game_page)
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details).to_contain_text("地图展示：2 星")
    game_page.get_by_role("button", name="使用加星卡补至 3 星（持有 1）", exact=True).click()
    dialog = game_page.get_by_role("dialog", name="道具补星", exact=True)
    expect(dialog).to_contain_text("原始成绩与无协助记录不变")
    expect(dialog).to_contain_text("已消耗的加星卡不返还")
    expect(dialog).to_contain_text("不触发完美通关或纯净协议")
    game_page.get_by_role("button", name="确认使用加星卡", exact=True).click()

    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    node = game_page.locator("[data-level-id='terminal-rift']")
    expect(node).to_have_attribute("data-state", "mastered")
    expect(node).to_contain_text("展示 ★★★")
    expect(node).to_contain_text("原始 ★★☆")
    expect(node).to_contain_text("道具补星")
    expect(node).not_to_contain_text("完美通关")
    open_terminal_details_from_map(game_page)
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details).to_contain_text("历史最高 7 / 10 · 原始 2 星")
    expect(details).to_contain_text("地图展示：3 星")
    expect(details).to_contain_text("最高无协助：7 / 10 · 无协助 2 星")
    expect(details).to_contain_text("道具补星：已使用")
    expect(details).to_contain_text("完美通关：未获得")
    expect(details).to_contain_text("协助通关记录：无")

    boosted = read_archive(game_page)
    best = boosted["levels"]["terminal-rift"]["best"]
    assert best["correct"] == original["correct"] == 7
    assert best["stars"] == original["stars"] == 2
    assert best["unassistedCorrect"] == original["unassistedCorrect"] == 7
    assert best["unassistedStars"] == original["unassistedStars"] == 2
    assert best["perfect"] is False
    assert best["assisted"] is False
    assert best["displayStars"] == 3
    assert best["starBoosted"] is True
    assert boosted["inventory"]["starboost"] == 0
    assert boosted["coins"] == 85


def boost_current_two_star_level(page: Page, count: int = 1) -> None:
    """用公开存档准备库存，再从节点详情完成真实确认消费。"""
    archive = read_archive(page)
    assert archive["levels"]["terminal-rift"]["best"]["stars"] == 2
    archive["inventory"]["starboost"] = count
    write_archive(page, archive)
    reload_and_continue(page)
    open_terminal_details_from_map(page)
    page.get_by_role("button", name=f"使用加星卡补至 3 星（持有 {count}）", exact=True).click()
    page.get_by_role("button", name="确认使用加星卡", exact=True).click()
    expect(page.get_by_role("complementary", name="节点详情", exact=True)).to_contain_text("地图展示：3 星")


def test_lower_retry_keeps_boost_and_real_three_stars_still_award_progress_and_later_perfect(
    game_page: Page, game_url: str
) -> None:
    start_trial_from_fresh_game(game_page, game_url)
    answers = answer_key()
    answer_trial(game_page, answers, correct_answers=7)
    boost_current_two_star_level(game_page)

    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(game_page, answers, correct_answers=6)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_contain_text("原始星级：1 星")
    expect(result).to_contain_text("地图展示星级：3 星")
    expect(result).to_contain_text("历史最佳：7 / 10 · 原始 2 星")
    expect(result).to_contain_text("最高无协助：7 / 10 · 无协助 2 星")
    expect(result).to_contain_text("完美徽记：未获得")
    expect(result).to_contain_text("道具补星")
    expect(result).to_contain_text("本次金币 +0")
    assert result.get_by_text("完美通关", exact=True).count() == 0
    lower = read_archive(game_page)
    assert lower["coins"] == 85
    assert lower["levels"]["terminal-rift"]["best"]["correct"] == 7
    assert lower["levels"]["terminal-rift"]["best"]["stars"] == 2

    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    answer_trial(game_page, answers, correct_answers=9)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_contain_text("原始星级：3 星")
    expect(result).to_contain_text("地图展示星级：3 星")
    expect(result).to_contain_text("本次金币 +70")
    expect(result).to_contain_text("最高无协助：9 / 10 · 无协助 3 星")
    real_three = read_archive(game_page)
    best = real_three["levels"]["terminal-rift"]["best"]
    assert real_three["coins"] == 155
    assert real_three["inventory"]["starboost"] == 0
    assert best["correct"] == 9
    assert best["stars"] == 3
    assert best["displayStars"] == 3
    assert best["starBoosted"] is True
    assert best["unassistedCorrect"] == 9
    assert best["unassistedStars"] == 3
    assert best["perfect"] is False

    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    answer_trial(game_page, answers, correct_answers=10)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result.get_by_text("完美通关", exact=True)).to_be_visible()
    expect(result).to_contain_text("本次金币 +45")
    expect(result).to_contain_text("完美徽记：已获得")
    final = read_archive(game_page)
    assert final["coins"] == 200
    assert final["levels"]["terminal-rift"]["best"]["perfect"] is True
    assert final["levels"]["terminal-rift"]["best"]["starBoosted"] is True
    assert final["levels"]["terminal-rift"]["best"]["unassistedCorrect"] == 10


def seed_terminal_best(page: Page, game_url: str, **changes) -> dict:
    """经公开 localStorage 接缝准备边界档案，不改用内部结算接口。"""
    open_game(page, game_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    archive = read_archive(page)
    best = archive["levels"]["terminal-rift"]["best"]
    best.update({
        "correct": 6,
        "stars": 1,
        "perfect": False,
        "attempts": 1,
        "unassistedCorrect": 6,
        "unassistedStars": 1,
        "displayStars": 1,
        "starBoosted": False,
        "assisted": False,
    })
    best.update(changes)
    archive["levels"]["terminal-rift"]["settledAttempts"] = ["seeded-attempt"]
    archive["settledAttempts"] = ["seeded-attempt"]
    write_archive(page, archive)
    reload_and_continue(page)
    open_terminal_details_from_map(page)
    return archive


def test_one_star_original_three_and_duplicate_boost_are_all_rejected_without_extra_consumption(
    game_page: Page, game_url: str
) -> None:
    archive = seed_terminal_best(game_page, game_url)
    archive["inventory"]["starboost"] = 2
    write_archive(game_page, archive)
    reload_and_continue(game_page)
    open_terminal_details_from_map(game_page)
    one_star_button = game_page.get_by_role("button", name="使用加星卡（仅限原始 2 星）", exact=True)
    expect(one_star_button).to_be_disabled()
    assert "只有最高原始成绩为 2 星" in one_star_button.get_attribute("title")
    assert read_archive(game_page)["inventory"]["starboost"] == 2

    archive = read_archive(game_page)
    archive["levels"]["terminal-rift"]["best"].update({
        "correct": 7,
        "stars": 2,
        "unassistedCorrect": 7,
        "unassistedStars": 2,
        "displayStars": 2,
    })
    write_archive(game_page, archive)
    reload_and_continue(game_page)
    open_terminal_details_from_map(game_page)
    game_page.get_by_role("button", name="使用加星卡补至 3 星（持有 2）", exact=True).click()
    confirm = game_page.get_by_role("button", name="确认使用加星卡", exact=True)
    confirm.evaluate("button => { button.click(); button.click(); }")
    boosted = read_archive(game_page)
    assert boosted["inventory"]["starboost"] == 1
    assert boosted["levels"]["terminal-rift"]["best"]["starBoosted"] is True
    repeat = game_page.get_by_role("button", name="本关已完成道具补星", exact=True)
    expect(repeat).to_be_disabled()
    assert "每关最多一次" in repeat.get_attribute("title")

    archive = read_archive(game_page)
    archive["levels"]["terminal-rift"]["best"].update({
        "correct": 9,
        "stars": 3,
        "unassistedCorrect": 9,
        "unassistedStars": 3,
        "displayStars": 3,
        "starBoosted": False,
    })
    write_archive(game_page, archive)
    reload_and_continue(game_page)
    open_terminal_details_from_map(game_page)
    original_three = game_page.get_by_role("button", name="原始 3 星无需补星", exact=True)
    expect(original_three).to_be_disabled()
    assert "原始 3 星" in original_three.get_attribute("title")
    assert read_archive(game_page)["inventory"]["starboost"] == 1


def test_assisted_boost_export_import_preserves_all_independent_statuses(
    game_page: Page, game_url: str
) -> None:
    archive = seed_terminal_best(
        game_page,
        game_url,
        correct=7,
        stars=2,
        unassistedCorrect=0,
        unassistedStars=0,
        displayStars=2,
        assisted=True,
    )
    archive["coins"] = 85
    archive["inventory"]["starboost"] = 1
    write_archive(game_page, archive)
    reload_and_continue(game_page)
    node = game_page.locator("[data-level-id='terminal-rift']")
    expect(node).to_contain_text("协助记录")
    expect(node).to_contain_text("原始 ★★☆")
    expect(node).not_to_contain_text("完美通关")
    open_terminal_details_from_map(game_page)
    game_page.get_by_role("button", name="使用加星卡补至 3 星（持有 1）", exact=True).click()
    game_page.get_by_role("button", name="确认使用加星卡", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    archive_screen = game_page.get_by_role("region", name="冒险档案", exact=True)
    expect(archive_screen).to_contain_text("历史最佳 7 / 10 · 原始 2 星")
    expect(archive_screen).to_contain_text("地图展示：3 星")
    expect(archive_screen).to_contain_text("最高无协助：0 / 10 · 无协助 0 星")
    expect(archive_screen).to_contain_text("道具补星：已使用")
    expect(archive_screen).to_contain_text("完美通关：未获得")
    expect(archive_screen).to_contain_text("协助通关记录：有")

    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    exported = json.loads(Path(download_info.value.path()).read_bytes())
    expected_best = exported["levels"]["terminal-rift"]["best"]
    assert expected_best["correct"] == 7
    assert expected_best["stars"] == 2
    assert expected_best["displayStars"] == 3
    assert expected_best["starBoosted"] is True
    assert expected_best["unassistedCorrect"] == 0
    assert expected_best["unassistedStars"] == 0
    assert expected_best["perfect"] is False
    assert expected_best["assisted"] is True
    assert exported["inventory"]["starboost"] == 0

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({
        "name": "t03-assisted-boost.json",
        "mimeType": "application/json",
        "buffer": json.dumps(exported).encode(),
    })
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(game_page.get_by_role("status")).to_contain_text("导入完成")
    imported = read_archive(game_page)
    assert imported["levels"]["terminal-rift"]["best"] == expected_best
    assert imported["inventory"]["starboost"] == 0
    assert imported["coins"] == 85
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    node = game_page.locator("[data-level-id='terminal-rift']")
    expect(node).to_have_attribute("data-state", "mastered")
    expect(node).to_contain_text("展示 ★★★")
    expect(node).to_contain_text("原始 ★★☆")
    expect(node).to_contain_text("道具补星")
    expect(node).to_contain_text("协助记录")
    expect(node).not_to_contain_text("完美通关")
    open_terminal_details_from_map(game_page)
    expect(game_page.get_by_role("button", name="本关已完成道具补星", exact=True)).to_be_disabled()
