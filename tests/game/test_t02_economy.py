"""T02：通过真实构建后 UI 验证金币经济与基础补给站。"""

from __future__ import annotations

import json
from pathlib import Path

from playwright.sync_api import Page, expect
import pytest

from test_t01_expedition import answer_key, choose_answer, open_game, start_trial_from_fresh_game


pytestmark = pytest.mark.game


ARCHIVE_KEY = "zhiyu-watch:archive:v1"


def read_archive(page: Page) -> dict:
    return page.evaluate(f"JSON.parse(localStorage.getItem('{ARCHIVE_KEY}'))")


def enter_intel(page: Page, game_url: str) -> None:
    open_game(page, game_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    page.get_by_role("button", name="终端裂谷", exact=True).click()
    page.get_by_role("button", name="进入情报站", exact=True).click()
    expect(page.get_by_role("region", name="终端裂谷情报站", exact=True)).to_be_visible()


def browse_all_intel_pages(page: Page) -> None:
    """T07 统一顶栏完成入口：必须真实浏览全部内容页才会启用。"""
    for _ in range(40):
        next_page = page.get_by_role("button", name="下一页", exact=True)
        if next_page.is_disabled():
            break
        next_page.click()
    else:
        raise AssertionError("情报页数量异常")


def test_intel_first_completion_awards_twenty_coins_only_once(game_page: Page, game_url: str) -> None:
    enter_intel(game_page, game_url)
    complete = game_page.get_by_role("button", name="完成破译", exact=True)
    expect(complete).to_be_visible()
    expect(complete).to_be_disabled()
    browse_all_intel_pages(game_page)

    expect(complete).to_be_enabled()
    complete.click()
    expect(game_page.get_by_text("情报首通 +20 金币", exact=True)).to_be_visible()
    archive = read_archive(game_page)
    assert archive["coins"] == 20
    assert archive["levels"]["terminal-rift"]["intel"]["rewardClaimed"] is True

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="进入情报站", exact=True).click()
    expect(game_page.get_by_role("button", name="已完成破译", exact=True)).to_be_disabled()
    assert read_archive(game_page)["coins"] == 20


def answer_trial(page: Page, answers: dict[str, str], correct_answers: int, double_submit: bool = False) -> None:
    for position in range(1, 11):
        choose_answer(page, answers, correct=position <= correct_answers)
        if position < 10:
            page.get_by_role("button", name="下一题", exact=True).click()
        elif double_submit:
            page.get_by_role("button", name="提交试炼", exact=True).evaluate(
                "button => { button.click(); button.click(); }"
            )
        else:
            page.get_by_role("button", name="提交试炼", exact=True).click()
    expect(page.get_by_role("region", name="试炼结算", exact=True)).to_be_visible()


def test_progression_example_awards_105_and_duplicate_submit_is_idempotent(game_page: Page, game_url: str) -> None:
    start_trial_from_fresh_game(game_page, game_url)
    answers = answer_key()
    answer_trial(game_page, answers, correct_answers=6)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_contain_text("本次金币 +50")
    assert read_archive(game_page)["coins"] == 50

    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    answer_trial(game_page, answers, correct_answers=9, double_submit=True)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_contain_text("本次金币 +105")
    archive = read_archive(game_page)
    assert archive["coins"] == 155
    assert archive["levels"]["terminal-rift"]["best"]["correct"] == 9
    assert archive["levels"]["terminal-rift"]["best"]["stars"] == 3
    assert archive["levels"]["terminal-rift"]["best"]["unassistedCorrect"] == 9
    assert len(archive["levels"]["terminal-rift"]["settledAttempts"]) == 2
    assert archive["best"] == archive["levels"]["terminal-rift"]["best"]

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    assert read_archive(game_page)["coins"] == 155


def write_archive(page: Page, archive: dict) -> None:
    page.evaluate(
        "archive => localStorage.setItem('zhiyu-watch:archive:v1', JSON.stringify(archive))",
        archive,
    )


def reopen_shop(page: Page) -> None:
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()
    page.get_by_role("button", name="补给站", exact=True).click()
    expect(page.get_by_role("region", name="补给站", exact=True)).to_be_visible()


def test_shop_prices_insufficient_funds_stock_cap_and_double_click(game_page: Page, game_url: str) -> None:
    open_game(game_page, game_url)
    game_page.get_by_role("button", name="开始游戏", exact=True).click()
    game_page.get_by_role("button", name="补给站", exact=True).click()
    shop = game_page.get_by_role("region", name="补给站", exact=True)
    expect(shop).to_be_visible()
    expect(shop).to_contain_text("线索卡")
    expect(shop).to_contain_text("40 金币")
    expect(shop).to_contain_text("I 级解题卡")
    expect(shop).to_contain_text("90 金币")
    expect(shop).to_contain_text("双倍核心")
    expect(shop).to_contain_text("120 金币")
    expect(game_page.get_by_role("button", name="购买 线索卡 · 40 金币", exact=True)).to_be_disabled()

    archive = read_archive(game_page)
    archive["coins"] = 40
    write_archive(game_page, archive)
    reopen_shop(game_page)
    buy_clue = game_page.get_by_role("button", name="购买 线索卡 · 40 金币", exact=True)
    buy_clue.evaluate("button => { button.click(); button.click(); }")
    archive = read_archive(game_page)
    assert archive["coins"] == 0
    assert archive["inventory"]["clue"] == 1
    expect(game_page.get_by_role("button", name="购买 线索卡 · 40 金币", exact=True)).to_be_disabled()

    archive["coins"] = 500
    archive["inventory"]["solution"] = {"I": 8, "II": 1, "III": 0}
    write_archive(game_page, archive)
    reopen_shop(game_page)
    expect(game_page.get_by_role("button", name="购买 I 级解题卡 · 90 金币", exact=True)).to_be_disabled()
    expect(shop).to_contain_text("持有 9 / 9")
    game_page.get_by_role("button", name="购买 双倍核心 · 120 金币", exact=True).click()
    archive = read_archive(game_page)
    assert archive["coins"] == 380
    assert archive["inventory"]["doubleCore"] == 1

    reopen_shop(game_page)
    expect(game_page.get_by_role("region", name="补给站", exact=True)).to_contain_text("金币：380")
    assert read_archive(game_page)["inventory"]["doubleCore"] == 1


def test_clue_and_solution_cards_record_assistance_without_blocking_stars(game_page: Page, game_url: str) -> None:
    open_game(game_page, game_url)
    game_page.get_by_role("button", name="开始游戏", exact=True).click()
    archive = read_archive(game_page)
    archive["coins"] = 130
    write_archive(game_page, archive)
    reopen_shop(game_page)
    game_page.get_by_role("button", name="购买 线索卡 · 40 金币", exact=True).click()
    game_page.get_by_role("button", name="购买 I 级解题卡 · 90 金币", exact=True).click()
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()

    answers = answer_key()
    question = game_page.get_by_role("group", name="当前题目", exact=True).get_by_role("heading").inner_text()
    right_answer = answers[question]
    game_page.get_by_role("button", name="使用线索卡（剩余 1）", exact=True).click()
    hint = game_page.get_by_role("note", name="原理提示", exact=True)
    expect(hint).to_be_visible()
    assert hint.inner_text().strip()
    assert right_answer not in hint.inner_text()
    solution = game_page.get_by_role("button", name="使用 I 级解题卡（剩余 1）", exact=True)
    solution.evaluate("button => { button.click(); button.click(); }")
    expect(game_page.get_by_role("radio")).to_have_count(3)
    expect(game_page.get_by_role("radio", name=right_answer, exact=True)).to_be_visible()
    archive = read_archive(game_page)
    inventory = archive["inventory"]
    assert inventory["clue"] == 0
    assert inventory["solution"] == {"I": 0, "II": 0, "III": 0}
    assert inventory["doubleCore"] == 0
    assert inventory["timeChip"] == {"I": 0, "II": 0, "III": 0}
    assert inventory["starboost"] == 0
    assert archive["levels"]["terminal-rift"]["draft"]["assisted"] is True

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("note", name="原理提示", exact=True)).to_be_visible()
    expect(game_page.get_by_role("radio")).to_have_count(3)
    assert read_archive(game_page)["inventory"]["solution"]["I"] == 0

    answer_trial(game_page, answers, correct_answers=10)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_contain_text("协助通关")
    expect(result).to_contain_text("本次金币 +160")
    expect(result.get_by_text("完美通关", exact=True)).to_have_count(0)
    archive = read_archive(game_page)
    best = archive["levels"]["terminal-rift"]["best"]
    assert best["stars"] == 3
    assert best["correct"] == 10
    assert best["perfect"] is False
    assert best["unassistedCorrect"] == 0
    assert archive["coins"] == 160

    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    answer_trial(game_page, answers, correct_answers=10)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_contain_text("本次金币 +40")
    expect(result.get_by_text("完美通关", exact=True)).to_be_visible()
    best = read_archive(game_page)["levels"]["terminal-rift"]["best"]
    assert best["perfect"] is True
    assert best["unassistedCorrect"] == 10
    assert read_archive(game_page)["coins"] == 200


def activate_double_core_from_map(page: Page) -> None:
    shop_entry = page.get_by_role("button", name="补给站", exact=True)
    if shop_entry.count():
        shop_entry.click()
    page.get_by_role("button", name="激活双倍核心", exact=True).click()
    expect(page.get_by_role("button", name="双倍核心待发", exact=True)).to_be_disabled()
    assert read_archive(page)["doubleCorePending"] is True
    assert read_archive(page)["inventory"]["doubleCore"] == 0


def test_double_core_waits_for_eligible_trial_and_doubles_merged_reward_once(game_page: Page, game_url: str) -> None:
    open_game(game_page, game_url)
    game_page.get_by_role("button", name="开始游戏", exact=True).click()
    archive = read_archive(game_page)
    archive["inventory"]["doubleCore"] = 1
    write_archive(game_page, archive)
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    activate_double_core_from_map(game_page)
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="进入情报站", exact=True).click()
    browse_all_intel_pages(game_page)
    complete = game_page.get_by_role("button", name="完成破译", exact=True)
    expect(complete).to_be_enabled()
    complete.click()
    assert read_archive(game_page)["coins"] == 20
    assert read_archive(game_page)["doubleCorePending"] is True

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answers = answer_key()
    answer_trial(game_page, answers, correct_answers=6)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_contain_text("本次金币 +100")
    expect(result).to_contain_text("双倍核心已生效")
    archive = read_archive(game_page)
    assert archive["coins"] == 120
    assert archive["doubleCorePending"] is False

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="补给站", exact=True).click()
    game_page.get_by_role("button", name="购买 双倍核心 · 120 金币", exact=True).click()
    activate_double_core_from_map(game_page)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(game_page, answers, correct_answers=6)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_contain_text("本次金币 +0")
    assert read_archive(game_page)["doubleCorePending"] is True
    assert read_archive(game_page)["coins"] == 0

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(game_page, answers, correct_answers=9)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_contain_text("本次金币 +210")
    expect(result).to_contain_text("双倍核心已生效")
    archive = read_archive(game_page)
    assert archive["coins"] == 210
    assert archive["doubleCorePending"] is False


def test_archive_roundtrip_preserves_level_history_inventory_and_pending_core(game_page: Page, game_url: str) -> None:
    start_trial_from_fresh_game(game_page, game_url)
    answer_trial(game_page, answer_key(), correct_answers=6)
    archive = read_archive(game_page)
    archive["inventory"]["clue"] = 3
    archive["inventory"]["solution"] = {"I": 2, "II": 1, "III": 0}
    archive["inventory"]["doubleCore"] = 1
    write_archive(game_page, archive)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    activate_double_core_from_map(game_page)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()

    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    exported = json.loads(Path(download_info.value.path()).read_bytes())
    assert exported["levels"]["terminal-rift"]["best"]["correct"] == 6
    assert exported["inventory"]["solution"] == {"I": 2, "II": 1, "III": 0}
    assert exported["doubleCorePending"] is True

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({
        "name": "t02-archive.json",
        "mimeType": "application/json",
        "buffer": json.dumps(exported).encode(),
    })
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    imported = read_archive(game_page)
    assert imported["levels"]["terminal-rift"]["best"]["correct"] == 6
    assert imported["inventory"] == exported["inventory"]
    assert imported["doubleCorePending"] is True
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_text("历史最高 6 / 10 · 原始 1 星", exact=True)).to_be_visible()


def test_t01_archive_migrates_to_level_state_without_losing_unassisted_best(game_page: Page, game_url: str) -> None:
    open_game(game_page, game_url)
    legacy = {
        "version": 1,
        "levelId": "terminal-rift",
        "settings": {"reducedMotion": False},
        "coins": 155,
        "best": {"correct": 9, "stars": 3, "perfect": False, "attempts": 2},
        "draft": None,
        "rngState": 1831565813,
        "lastQuestionOrder": [],
        "settledAttempts": ["legacy-first", "legacy-second"],
    }
    write_archive(game_page, legacy)
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    archive = read_archive(game_page)
    best = archive["levels"]["terminal-rift"]["best"]
    assert best["correct"] == 9
    assert best["stars"] == 3
    assert best["unassistedCorrect"] == 9
    assert best["unassistedStars"] == 3
    assert archive["coins"] == 155
    assert archive["settledAttempts"] == ["legacy-first", "legacy-second"]
