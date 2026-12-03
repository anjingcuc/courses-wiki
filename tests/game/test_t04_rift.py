"""T04：通过真实构建后 UI 与浏览器时钟验收裂隙模式。"""

from __future__ import annotations

import json
import re

from playwright.sync_api import Locator, Page, expect
import pytest

from test_t01_expedition import answer_key, choose_answer, open_game
from test_t02_economy import answer_trial, read_archive


pytestmark = pytest.mark.game


def remaining_seconds(timer: Locator) -> int:
    """读取「剩余 MM:SS」；install 模式的时钟在 reload 后按真实时间继续走，故只做边界断言。"""
    match = re.fullmatch(r"剩余 (\d{2}):(\d{2})", timer.inner_text().strip())
    assert match is not None
    return int(match.group(1)) * 60 + int(match.group(2))


def assert_remaining_matches_deadline(page: Page, timer: Locator, deadline: int) -> None:
    """对照档案里的绝对截止时间核对「剩余 MM:SS」。

    clock.install() 不暂停时钟：多步 UI 操作期间真实时间照常流逝，从测试侧无法精确得知两次读数之间过了几秒，
    所以不拿两次显示值相减，而是拿显示值对照 deadline 算出的真实剩余量。显示按秒向上取整、每 250ms 刷新一次，
    先读显示再读时钟（读数时刻不早于最近一次刷新），显示值应落在真实剩余量之上且不到 1.5 秒。"""
    shown = remaining_seconds(timer)
    now = page.evaluate("Date.now()")
    gap = shown - (deadline - now) / 1000
    assert 0 <= gap < 1.5, f"显示的剩余 {shown}s 与按截止时间算出的剩余 {(deadline - now) / 1000:.1f}s 不符"


def open_fresh_map(page: Page, game_url: str) -> None:
    open_game(page, game_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def open_terminal_details(page: Page) -> None:
    page.get_by_role("button", name="终端裂谷", exact=True).click()
    expect(page.get_by_role("complementary", name="节点详情", exact=True)).to_be_visible()


def answer_current_rift(page: Page, answers: dict[str, str], count: int = 10) -> None:
    for position in range(1, count + 1):
        choose_answer(page, answers)
        if position < 10:
            page.get_by_role("button", name="下一题", exact=True).click()


def settled_drop_is_consistent(archive: dict, result: dict) -> None:
    """T05 接入真实掉落后，完成裂隙按 60% 判定：无论掉落与否，结果都必须与库存或待领取列表一致。"""
    assert result["dropStatus"] in ("inventory", "pending", "none")
    if result["dropStatus"] == "none":
        assert result["drop"] is None
        return
    drop = result["drop"]
    inventory = archive["inventory"]
    if result["dropStatus"] == "pending":
        assert any(entry["family"] == drop["family"] and entry["grade"] == drop["grade"] for entry in archive["pendingDrops"])
    elif drop["grade"] is None:
        assert inventory[drop["family"]] >= 1
    else:
        assert inventory[drop["family"]][drop["grade"]] >= 1


def test_rift_unlocks_after_normal_trial_and_manual_completion_is_independent(
    game_page: Page,
    game_url: str,
) -> None:
    """普通通关只开放可选裂隙；裂隙徽记、金币和主线记录是独立状态轴。"""
    open_fresh_map(game_page, game_url)
    open_terminal_details(game_page)
    locked_entry = game_page.get_by_role(
        "button",
        name="裂隙模式（完成普通试炼后开放）",
        exact=True,
    )
    expect(locked_entry).to_be_disabled()

    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(game_page, answer_key(), correct_answers=6)
    before = read_archive(game_page)
    assert before["doubleCorePending"] is False
    normal_best = before["levels"]["terminal-rift"]["best"].copy()
    normal_order = before["levels"]["terminal-rift"]["lastQuestionOrder"].copy()

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="进入裂隙模式", exact=True).click()
    rift_screen = game_page.get_by_role("region", name="终端裂谷裂隙模式", exact=True)
    expect(rift_screen).to_be_visible()
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    expect(game_page.get_by_role("status", name="裂隙倒计时", exact=True)).to_contain_text("02:00")

    started = read_archive(game_page)
    rift_draft = started["levels"]["terminal-rift"]["rift"]["draft"]
    assert len(rift_draft["questionOrder"]) == 10
    assert rift_draft["questionOrder"] != normal_order
    assert any(order != [0, 1, 2, 3] for order in rift_draft["optionOrder"].values())
    assert started["levels"]["terminal-rift"]["best"] == normal_best

    answer_current_rift(game_page, answer_key())
    game_page.get_by_role("button", name="提交裂隙", exact=True).click()
    result = game_page.get_by_role("region", name="裂隙结算", exact=True)
    expect(result).to_be_visible()
    expect(result).to_contain_text("裂隙完成")
    expect(result).to_contain_text("裂隙徽记")
    expect(result).to_contain_text("本次金币 +0")
    expect(result).to_contain_text("正确 10 / 10")
    expect(result.locator("details")).to_have_count(10)

    completed = read_archive(game_page)
    terminal = completed["levels"]["terminal-rift"]
    assert completed["coins"] == before["coins"]
    assert completed["doubleCorePending"] is False
    assert terminal["best"] == normal_best
    assert completed["best"] == normal_best
    assert terminal["settledAttempts"] == before["levels"]["terminal-rift"]["settledAttempts"]
    assert terminal["rift"]["completed"] is True
    assert terminal["rift"]["completions"] == 1
    assert terminal["rift"]["bestCorrect"] == 10
    assert terminal["rift"]["draft"] is None
    assert terminal["rift"]["lastResult"]["dropEligible"] is True
    settled_drop_is_consistent(completed, terminal["rift"]["lastResult"])

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.locator("[data-level-id='terminal-rift'] .zg-rift-node-badge")).to_be_visible()
    expect(game_page.get_by_text("历史最高 6 / 10 · 原始 1 星", exact=True)).to_be_visible()


def completed_normal_archive(page: Page, game_url: str, *, coins: int = 240) -> dict:
    """从真实新档案构造可公开导入的普通通关前置，不调用任何内部接口。"""
    open_fresh_map(page, game_url)
    archive = read_archive(page)
    best = {
        "correct": 6,
        "stars": 1,
        "perfect": False,
        "attempts": 1,
        "unassistedCorrect": 6,
        "unassistedStars": 1,
        # T03 双重星级记录：导入后档案会被归一化补齐这三轴，夹具需与之同形才能严格比对。
        "displayStars": 1,
        "starBoosted": False,
        "assisted": False,
    }
    archive["best"] = best.copy()
    archive["levels"]["terminal-rift"]["best"] = best.copy()
    archive["settledAttempts"] = ["normal-setup"]
    archive["levels"]["terminal-rift"]["settledAttempts"] = ["normal-setup"]
    archive["coins"] = coins
    archive["doubleCorePending"] = True
    return archive


def import_archive_and_continue(page: Page, archive: dict) -> None:
    page.get_by_role("button", name="冒险档案", exact=True).click()
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "t04-public-archive.json",
        "mimeType": "application/json",
        "buffer": json.dumps(archive).encode(),
    })
    page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(page.get_by_role("status")).to_contain_text("导入完成")
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续远征", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def enter_terminal_rift_setup(page: Page) -> None:
    open_terminal_details(page)
    page.get_by_role("button", name="进入裂隙模式", exact=True).click()
    expect(page.get_by_role("region", name="终端裂谷裂隙模式", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="启动裂隙", exact=True)).to_be_visible()


def test_first_grade_chip_is_sold_for_sixty_and_extends_to_135_seconds(
    game_page: Page,
    game_url: str,
) -> None:
    """补给站只卖 I 级；购买与开局使用都走真实 UI，待发双倍核心不动。"""
    archive = completed_normal_archive(game_page, game_url, coins=60)
    import_archive_and_continue(game_page, archive)
    game_page.get_by_role("button", name="补给站", exact=True).click()
    shop = game_page.get_by_role("region", name="补给站", exact=True)
    expect(shop).to_contain_text("I 级延时芯片")
    expect(shop).to_contain_text("60 金币")
    expect(shop).not_to_contain_text("II 级延时芯片")
    expect(shop).not_to_contain_text("III 级延时芯片")
    game_page.get_by_role("button", name="购买 I 级延时芯片 · 60 金币", exact=True).click()
    purchased = read_archive(game_page)
    assert purchased["coins"] == 0
    assert purchased["inventory"]["timeChip"] == {"I": 1, "II": 0, "III": 0}
    assert purchased["doubleCorePending"] is True

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    enter_terminal_rift_setup(game_page)
    chip = game_page.locator("input[name='rift-chip'][value='I']")
    expect(chip).to_be_enabled()
    chip.check()
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    expect(game_page.get_by_role("status", name="裂隙倒计时", exact=True)).to_contain_text("02:15")
    started = read_archive(game_page)
    draft = started["levels"]["terminal-rift"]["rift"]["draft"]
    assert draft["chip"] == "I"
    assert draft["bonusSeconds"] == 15
    assert draft["deadline"] - draft["startedAt"] == 135_000
    assert started["inventory"]["timeChip"] == {"I": 0, "II": 0, "III": 0}
    assert started["coins"] == 0
    assert started["doubleCorePending"] is True


@pytest.mark.parametrize(
    ("grade", "initial", "bonus_seconds", "elapsed_ms"),
    [("II", "02:30", 30, 30_000), ("III", "02:45", 45, 45_000)],
)
def test_imported_high_grade_chips_apply_real_browser_clock_extension_and_only_one_is_used(
    game_page: Page,
    game_url: str,
    grade: str,
    initial: str,
    bonus_seconds: int,
    elapsed_ms: int,
) -> None:
    """II／III 不建调试入口：公开档案导入后，在开局前单选并推进浏览器时钟。"""
    game_page.clock.install(time="2026-01-01T00:00:00Z")
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"]["timeChip"] = {"I": 1, "II": 1, "III": 1}
    original_coins = archive["coins"]
    import_archive_and_continue(game_page, archive)
    enter_terminal_rift_setup(game_page)

    game_page.locator("input[name='rift-chip'][value='I']").check()
    selected = game_page.locator(f"input[name='rift-chip'][value='{grade}']")
    expect(selected).to_be_enabled()
    selected.check()
    expect(game_page.locator("input[name='rift-chip']:checked")).to_have_count(1)
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    timer = game_page.get_by_role("status", name="裂隙倒计时", exact=True)
    expect(timer).to_contain_text(initial)
    expect(game_page.locator("input[name='rift-chip']")).to_have_count(0)

    started = read_archive(game_page)
    draft = started["levels"]["terminal-rift"]["rift"]["draft"]
    assert draft["chip"] == grade
    assert draft["bonusSeconds"] == bonus_seconds
    assert draft["deadline"] - draft["startedAt"] == 120_000 + bonus_seconds * 1000
    expected_inventory = {"I": 1, "II": 1, "III": 1}
    expected_inventory[grade] = 0
    assert started["inventory"]["timeChip"] == expected_inventory
    assert started["coins"] == original_coins
    assert started["doubleCorePending"] is True

    game_page.clock.fast_forward(elapsed_ms)
    expect(timer).to_contain_text("02:00")
    resumed = read_archive(game_page)
    assert resumed["levels"]["terminal-rift"]["rift"]["draft"]["deadline"] == draft["deadline"]


def prepare_default_rift_with_clock(game_page: Page, game_url: str) -> dict:
    game_page.clock.install(time="2026-01-01T00:00:00Z")
    archive = completed_normal_archive(game_page, game_url)
    original_coins = archive["coins"]
    import_archive_and_continue(game_page, archive)
    enter_terminal_rift_setup(game_page)
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    return {"coins": original_coins, "best": archive["levels"]["terminal-rift"]["best"]}


@pytest.mark.parametrize("answered", [5, 10])
def test_timeout_completes_only_when_all_ten_questions_are_answered(
    game_page: Page,
    game_url: str,
    answered: int,
) -> None:
    original = prepare_default_rift_with_clock(game_page, game_url)
    answer_current_rift(game_page, answer_key(), count=answered)
    game_page.clock.run_for(120_000)

    result = game_page.get_by_role("region", name="裂隙结算", exact=True)
    expect(result).to_be_visible()
    expect(result.locator("details")).to_have_count(10)
    archive = read_archive(game_page)
    terminal = archive["levels"]["terminal-rift"]
    rift = terminal["rift"]
    assert archive["coins"] == original["coins"]
    assert archive["doubleCorePending"] is True
    assert terminal["best"] == original["best"]
    assert rift["draft"] is None
    assert rift["attempts"] == 1
    assert rift["lastResult"]["answered"] == answered
    assert rift["lastResult"]["reason"] == "timeout"
    if answered == 10:
        expect(result).to_contain_text("裂隙完成")
        expect(result).to_contain_text("裂隙徽记已获得")
        assert rift["completed"] is True
        assert rift["completions"] == 1
        assert rift["lastResult"]["dropEligible"] is True
        settled_drop_is_consistent(archive, rift["lastResult"])
    else:
        expect(result).to_contain_text("信号中断 · 裂隙未完成")
        expect(result.get_by_text("裂隙徽记已获得", exact=True)).to_have_count(0)
        assert rift["completed"] is False
        assert rift["completions"] == 0
        assert rift["lastResult"]["dropEligible"] is False
        assert rift["lastResult"]["drop"] is None


def test_zero_answer_timeout_at_exact_absolute_deadline_has_no_badge_or_rewards(
    game_page: Page,
    game_url: str,
) -> None:
    original = prepare_default_rift_with_clock(game_page, game_url)
    started = read_archive(game_page)
    deadline = started["levels"]["terminal-rift"]["rift"]["draft"]["deadline"]
    game_page.clock.pause_at((deadline - 1) / 1000)
    before_deadline = read_archive(game_page)["levels"]["terminal-rift"]["rift"]
    assert before_deadline["draft"] is not None
    expect(game_page.get_by_role("region", name="终端裂谷裂隙模式", exact=True)).to_be_visible()
    expect(game_page.get_by_role("status", name="裂隙倒计时", exact=True)).to_contain_text("00:01")
    assert read_archive(game_page)["levels"]["terminal-rift"]["rift"]["draft"]["deadline"] == deadline

    game_page.clock.run_for(1)
    result = game_page.get_by_role("region", name="裂隙结算", exact=True)
    expect(result).to_be_visible()
    expect(result).to_contain_text("信号中断 · 裂隙未完成")
    expect(result).to_contain_text("已作答 0 / 10")
    archive = read_archive(game_page)
    rift = archive["levels"]["terminal-rift"]["rift"]
    assert archive["coins"] == original["coins"]
    assert archive["doubleCorePending"] is True
    assert rift["completed"] is False
    assert rift["completions"] == 0
    assert rift["lastResult"]["dropEligible"] is False
    assert rift["lastResult"]["drop"] is None
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.locator("[data-level-id='terminal-rift'] .zg-rift-node-badge")).to_have_count(0)


def test_abandon_does_not_complete_or_refund_chip_and_never_touches_coins_or_core(
    game_page: Page,
    game_url: str,
) -> None:
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"]["timeChip"] = {"I": 1, "II": 0, "III": 0}
    original_coins = archive["coins"]
    normal_best = archive["levels"]["terminal-rift"]["best"].copy()
    import_archive_and_continue(game_page, archive)
    enter_terminal_rift_setup(game_page)
    game_page.locator("input[name='rift-chip'][value='I']").check()
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    choose_answer(game_page, answer_key())
    assert read_archive(game_page)["inventory"]["timeChip"]["I"] == 0

    game_page.get_by_role("button", name="放弃裂隙", exact=True).click()
    dialog = game_page.get_by_role("dialog", name="放弃裂隙", exact=True)
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("已使用道具不返还")
    game_page.get_by_role("button", name="确认放弃裂隙", exact=True).click()
    result = game_page.get_by_role("region", name="裂隙结算", exact=True)
    expect(result).to_contain_text("已放弃 · 裂隙未完成")
    expect(result).to_contain_text("已作答 1 / 10")
    expect(result.get_by_text("裂隙徽记已获得", exact=True)).to_have_count(0)

    settled = read_archive(game_page)
    terminal = settled["levels"]["terminal-rift"]
    assert settled["coins"] == original_coins
    assert settled["doubleCorePending"] is True
    assert settled["inventory"]["timeChip"] == {"I": 0, "II": 0, "III": 0}
    assert terminal["best"] == normal_best
    assert terminal["rift"]["completed"] is False
    assert terminal["rift"]["completions"] == 0
    assert terminal["rift"]["lastResult"]["reason"] == "abandoned"
    assert terminal["rift"]["lastResult"]["dropEligible"] is False
    assert terminal["rift"]["lastResult"]["drop"] is None


def test_reload_and_scene_switch_keep_absolute_deadline_and_rift_resume_spares_normal_draft(
    game_page: Page,
    game_url: str,
) -> None:
    """返回地图与刷新都不暂停绝对倒计时；「继续远征」优先恢复裂隙且不改普通试炼草稿。"""
    game_page.clock.install(time="2026-01-01T00:00:00Z")
    archive = completed_normal_archive(game_page, game_url)
    import_archive_and_continue(game_page, archive)

    # 在已解锁的下一节点留下一条普通试炼草稿（任意作答即可），验证两种恢复互不混淆。
    game_page.get_by_role("button", name="零号城门", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(game_page.get_by_role("region", name="零号城门试炼", exact=True)).to_be_visible()
    game_page.get_by_role("group", name="当前题目", exact=True).get_by_role("radio").first.check()
    normal_answers = read_archive(game_page)["levels"]["zero-gate"]["draft"]["answers"]
    assert len(normal_answers) == 1
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    enter_terminal_rift_setup(game_page)
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    timer = game_page.get_by_role("status", name="裂隙倒计时", exact=True)
    expect(timer).to_contain_text("02:00")
    rift_draft = read_archive(game_page)["levels"]["terminal-rift"]["rift"]["draft"]
    assert rift_draft["deadline"] - rift_draft["startedAt"] == 120_000

    # 切换场景：返回地图期间倒计时继续走，重入后既不重置也不重建草稿。
    game_page.clock.run_for(30_000)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.clock.run_for(10_000)
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="继续裂隙模式", exact=True).click()
    expect(timer).to_be_visible()
    assert 0 < remaining_seconds(timer) <= 80
    after_scene_switch = read_archive(game_page)["levels"]["terminal-rift"]["rift"]["draft"]
    assert after_scene_switch["id"] == rift_draft["id"]
    assert after_scene_switch["deadline"] == rift_draft["deadline"]

    # 刷新：主菜单「继续远征」恢复裂隙而非普通试炼草稿，绝对截止时间原样保留且未暂停。
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("region", name="终端裂谷裂隙模式", exact=True)).to_be_visible()
    expect(timer).to_be_visible()
    assert 0 < remaining_seconds(timer) <= 80
    resumed = read_archive(game_page)
    assert resumed["levels"]["terminal-rift"]["rift"]["draft"]["deadline"] == rift_draft["deadline"]
    assert resumed["levels"]["zero-gate"]["draft"]["answers"] == normal_answers

    # 若刷新曾暂停或顺延倒计时，推进 80 秒不会越过截止；此处必须以超时结算收尾。
    game_page.clock.run_for(80_000)
    result = game_page.get_by_role("region", name="裂隙结算", exact=True)
    expect(result).to_be_visible()
    expect(result).to_contain_text("信号中断 · 裂隙未完成")
    expect(result).to_contain_text("已作答 0 / 10")
    settled = read_archive(game_page)
    terminal = settled["levels"]["terminal-rift"]
    assert terminal["rift"]["draft"] is None
    assert terminal["rift"]["attempts"] == 1
    assert terminal["rift"]["completed"] is False
    assert terminal["rift"]["lastResult"]["reason"] == "timeout"
    assert settled["coins"] == archive["coins"]
    assert settled["doubleCorePending"] is True
    assert settled["levels"]["zero-gate"]["draft"]["answers"] == normal_answers

    # 裂隙结清后，「继续远征」才轮到普通试炼草稿。
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("region", name="零号城门试炼", exact=True)).to_be_visible()
    expect(game_page.get_by_role("status", name="试炼进度", exact=True)).to_contain_text("已作答 1 / 10")
