"""评审修复：情报正文逐字保留、损坏存档可恢复、裂隙道具入口与成就解锁时机。"""

from __future__ import annotations

import json
from pathlib import Path

from playwright.sync_api import Page, expect
import pytest

from test_t01_expedition import answer_key, current_question, enter_terminal_intel, open_game
from test_t02_economy import read_archive, write_archive
from test_t14_achievements import card as achievement_card
from test_t04_rift import (
    answer_current_rift,
    assert_remaining_matches_deadline,
    completed_normal_archive,
    enter_terminal_rift_setup,
    import_archive_and_continue,
    remaining_seconds,
    settled_drop_is_consistent,
)
from test_t07_dawn_expansion import open_fresh_map


pytestmark = pytest.mark.game

ARCHIVE_KEY = "zhiyu-watch:archive:v1"

BROKEN_JSON = '{"version": 1, "coins": 5, "levels": {"terminal-rift": {"best": {"correct": 7'

FUTURE_VERSION = json.dumps({"version": 99, "coins": 5, "levels": {}, "futureField": "x"})


def raw_archive(page: Page) -> str | None:
    return page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')")


def open_with_stored_archive(page: Page, game_url: str, raw: str) -> None:
    """模拟「本机存档已损坏」的真实场景：存储先于游戏启动存在，随后正常打开课程主页。"""
    open_game(page, game_url)
    page.evaluate(f"localStorage.setItem('{ARCHIVE_KEY}', {json.dumps(raw)})")
    page.reload()
    page.wait_for_load_state("networkidle")


def recovery_prompt(page: Page):
    return page.get_by_role("alert", name="存档无法读取", exact=True)


def test_corrupted_local_archive_shows_recoverable_prompt_and_is_never_overwritten_silently(
    game_page: Page,
    game_url: str,
) -> None:
    """规格 §13：损坏存档进入可恢复的提示界面——不黑屏、不静默清零；导出得到原始字节，确认重新开始后才新建档案。"""
    open_with_stored_archive(game_page, game_url, BROKEN_JSON)

    expect(game_page.get_by_role("heading", name="智域守望", exact=True)).to_be_visible()
    prompt = recovery_prompt(game_page)
    expect(prompt).to_be_visible()
    expect(prompt).to_contain_text("无法读取")
    expect(prompt).to_contain_text("原始数据仍保留在本机")
    # 没有任何隐式覆盖入口：普通菜单的「开始游戏」不出现，取而代之的是两个明确动作。
    expect(game_page.get_by_role("button", name="开始游戏", exact=True)).to_have_count(0)
    expect(game_page.get_by_role("button", name="继续远征", exact=True)).to_have_count(0)
    expect(game_page.get_by_role("button", name="导出原始存档", exact=True)).to_be_visible()
    expect(game_page.get_by_role("button", name="重新开始", exact=True)).to_be_visible()
    assert raw_archive(game_page) == BROKEN_JSON

    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出原始存档", exact=True).click()
    exported = Path(download_info.value.path()).read_bytes()
    assert exported == BROKEN_JSON.encode("utf-8")
    assert raw_archive(game_page) == BROKEN_JSON

    # 「重新开始」先二次确认；确认前原始存档依旧原样保留。
    game_page.get_by_role("button", name="重新开始", exact=True).click()
    dialog = game_page.get_by_role("dialog", name="重新开始", exact=True)
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("导出原始存档")
    assert raw_archive(game_page) == BROKEN_JSON
    game_page.get_by_role("button", name="保留原始存档", exact=True).click()
    expect(dialog).to_have_count(0)
    expect(prompt).to_be_visible()
    assert raw_archive(game_page) == BROKEN_JSON

    game_page.get_by_role("button", name="重新开始", exact=True).click()
    game_page.get_by_role("button", name="确认重新开始", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    rebuilt = json.loads(raw_archive(game_page))
    assert rebuilt["version"] == 1
    assert rebuilt["coins"] == 0
    assert "terminal-rift" in rebuilt["levels"]
    expect(recovery_prompt(game_page)).to_have_count(0)


def test_incompatible_local_archive_version_is_kept_until_player_restarts(
    game_page: Page,
    game_url: str,
) -> None:
    """未知版本的存档同样不被静默清零：提示说明版本不兼容，原始数据保留到玩家确认重新开始。"""
    open_with_stored_archive(game_page, game_url, FUTURE_VERSION)

    prompt = recovery_prompt(game_page)
    expect(prompt).to_be_visible()
    expect(prompt).to_contain_text("版本")
    expect(game_page.get_by_role("button", name="开始游戏", exact=True)).to_have_count(0)
    assert raw_archive(game_page) == FUTURE_VERSION

    game_page.get_by_role("button", name="重新开始", exact=True).click()
    game_page.get_by_role("button", name="确认重新开始", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    assert json.loads(raw_archive(game_page))["version"] == 1


def test_rift_offers_clue_and_solution_cards_marks_assisted_and_leaves_mainline_best_untouched(
    game_page: Page,
    game_url: str,
) -> None:
    """规格 §9：裂隙中仍可使用解题卡或线索卡并记录协助标记——库存真实扣减、倒计时不停、主线成绩不受影响。"""
    game_page.clock.install(time="2026-01-01T00:00:00Z")
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"]["clue"] = 2
    archive["inventory"]["solution"]["I"] = 1
    normal_best = archive["levels"]["terminal-rift"]["best"].copy()
    import_archive_and_continue(game_page, archive)
    enter_terminal_rift_setup(game_page)
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    timer = game_page.get_by_role("status", name="裂隙倒计时", exact=True)
    expect(timer).to_contain_text("02:00")
    draft = read_archive(game_page)["levels"]["terminal-rift"]["rift"]["draft"]
    assert draft["assisted"] is False
    deadline = draft["deadline"]
    first_question = current_question(game_page)

    clue = game_page.get_by_role("button", name="使用线索卡（剩余 2）", exact=True)
    expect(clue).to_be_enabled()
    clue.click()
    expect(game_page.get_by_role("note", name="原理提示", exact=True)).to_be_visible()
    after_clue = read_archive(game_page)
    rift = after_clue["levels"]["terminal-rift"]["rift"]
    assert after_clue["inventory"]["clue"] == 1
    assert rift["draft"]["assisted"] is True
    assert rift["draft"]["clues"] == {draft["questionOrder"][0]: rift["draft"]["clues"][draft["questionOrder"][0]]}
    assert rift["draft"]["deadline"] == deadline
    expect(game_page.get_by_role("button", name="本题线索已显示", exact=True)).to_be_disabled()
    expect(game_page.get_by_text("本次将记录协助通关", exact=True)).to_be_visible()

    solution = game_page.get_by_role("button", name="使用 I 级解题卡（剩余 1）", exact=True)
    expect(solution).to_be_enabled()
    solution.click()
    after_solution = read_archive(game_page)
    assert after_solution["inventory"]["solution"]["I"] == 0
    hidden = after_solution["levels"]["terminal-rift"]["rift"]["draft"]["hiddenOptions"]
    assert len(hidden[draft["questionOrder"][0]]) == 1
    expect(game_page.get_by_role("button", name="本题已隐藏 1 个错误项", exact=True)).to_be_disabled()
    expect(game_page.get_by_role("group", name="当前题目", exact=True).get_by_role("radio")).to_have_count(3)
    assert current_question(game_page) == first_question

    # 道具使用不暂停绝对倒计时：推进 5 秒后剩余时间相应减少，截止时间原样不变。
    # install() 的时钟随真实时间继续走，显示按秒向上取整且每 250ms 刷新：拿显示值对照 deadline 核对，而不是两次显示值相减。
    remaining_before = remaining_seconds(timer)
    game_page.clock.run_for(5_000)
    assert remaining_before - remaining_seconds(timer) >= 5, "快进的 5 秒应已从倒计时里走掉"
    assert_remaining_matches_deadline(game_page, timer, deadline)
    assert read_archive(game_page)["levels"]["terminal-rift"]["rift"]["draft"]["deadline"] == deadline

    answer_current_rift(game_page, answer_key())
    game_page.get_by_role("button", name="提交裂隙", exact=True).click()
    result = game_page.get_by_role("region", name="裂隙结算", exact=True)
    expect(result).to_be_visible()
    expect(result).to_contain_text("裂隙完成")
    expect(result.get_by_text("协助记录", exact=True)).to_be_visible()
    settled = read_archive(game_page)
    terminal = settled["levels"]["terminal-rift"]
    assert terminal["rift"]["completed"] is True
    assert terminal["rift"]["lastResult"]["assisted"] is True
    assert terminal["best"] == normal_best
    assert settled["best"] == normal_best
    assert terminal["draft"] is None
    assert terminal["settledAttempts"] == archive["levels"]["terminal-rift"]["settledAttempts"]
    # 结算后库存只可能因裂隙自身 60% 掉落而变化，必须与掉落结果一致；道具扣减已在上面即时断言。
    settled_drop_is_consistent(settled, terminal["rift"]["lastResult"])

# 受控情报正文：刻意放入规格 §1 禁止出现在“游戏界面文案”里的词，验证它们作为原章节资料时逐字保留。
PRESERVED_INTEL = r"""# 机器学习与深度学习

机器学习与深度学习模型都依赖数据；学习成本较高时先看课件，再按刷题计划练习。

reveal 讲稿里的转义 \$MFT 与 \$Root 只还原为 $，不做其它改写。

--

### 课件下方页面

课件下方页面给出学习与刷题的对照表。
"""


def test_intel_preserves_original_course_text_verbatim(game_page: Page, game_url: str) -> None:
    """规格 §4 / US14：情报正文继续来自原章节资料——受控正文逐字进入界面，不做任何词汇替换；只做 \\$ 转义。"""
    game_page.route(
        "**/courses-wiki/aissop/cli-to-agent/slide.txt",
        lambda route: route.fulfill(
            status=200,
            content_type="text/plain; charset=utf-8",
            body=PRESERVED_INTEL,
        ),
    )
    enter_terminal_intel(game_page, game_url)
    article = game_page.get_by_role("region", name="终端裂谷情报站", exact=True).locator("article")

    expect(article.get_by_role("heading", name="机器学习与深度学习", exact=True)).to_be_visible()
    expect(article).to_contain_text("机器学习与深度学习模型都依赖数据")
    expect(article).to_contain_text("学习成本较高时先看课件")
    expect(article).to_contain_text("刷题计划")
    expect(article).to_contain_text("$MFT")
    expect(article).to_contain_text("$Root")
    expect(article).not_to_contain_text("\\$")
    for substituted in ("机器探索", "深度探索", "上手成本", "原始资料", "重复挑战"):
        expect(article).not_to_contain_text(substituted)

    game_page.get_by_role("button", name="下一页", exact=True).click()
    expect(article).to_contain_text("课件下方页面")
    expect(article).to_contain_text("学习与刷题的对照表")
    expect(article).not_to_contain_text("探索")

# ---------- 成就解锁时机（FIX-6）：解锁只在明确的状态变更点派生，归一化本身不再产生副作用 ----------

LEGACY_PERFECT_BEST = {
    "correct": 10,
    "stars": 3,
    "perfect": True,
    "attempts": 1,
    "unassistedCorrect": 10,
    "unassistedStars": 3,
    "displayStars": 3,
    "starBoosted": False,
    "assisted": False,
}

# 终端裂谷一次无协助完美试炼 + 情报已破译所能派生的全部成就；不含需要十处主线的「智域守望者」。
DERIVED_FROM_LEGACY_PERFECT = {"first-decipher", "terminal-awakening", "spark-first", "perfect-sync", "pure-protocol"}


def legacy_archive_with_real_progress(page: Page, game_url: str) -> dict:
    """T13 之前的档案：有真实远征进度，却没有成就与探索字段。"""
    open_fresh_map(page, game_url)
    archive = read_archive(page)
    archive.pop("achievements")
    archive.pop("exploration")
    archive["best"] = LEGACY_PERFECT_BEST.copy()
    archive["settledAttempts"] = ["legacy-perfect"]
    terminal = archive["levels"]["terminal-rift"]
    terminal["best"] = LEGACY_PERFECT_BEST.copy()
    terminal["settledAttempts"] = ["legacy-perfect"]
    terminal["intel"] = {"completed": True, "rewardClaimed": True, "visited": []}
    return archive


def assert_legacy_progress_derived(page: Page, coins: int) -> None:
    restored = read_archive(page)
    assert set(restored["achievements"]["unlocked"]) == DERIVED_FROM_LEGACY_PERFECT
    assert restored["achievements"]["claimed"] == []
    assert restored["coins"] == coins


def test_importing_legacy_archive_with_real_progress_derives_achievements_at_the_import_point(
    game_page: Page,
    game_url: str,
) -> None:
    """导入是明确的状态变更点：真实进度立即派生成就（待领取、不发币），之后打开荣耀殿堂只是展示，不再偷偷改状态。"""
    archive = legacy_archive_with_real_progress(game_page, game_url)
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    records = game_page.get_by_role("region", name="冒险档案", exact=True)
    game_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "t16-legacy-progress.json", "mimeType": "application/json", "buffer": json.dumps(archive).encode(),
    })
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(records.get_by_role("status")).to_contain_text("导入完成")
    assert_legacy_progress_derived(game_page, archive["coins"])

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="荣耀殿堂", exact=True).click()
    hall = game_page.get_by_role("region", name="荣耀殿堂", exact=True)
    expect(hall).to_be_visible()
    for achievement_id in DERIVED_FROM_LEGACY_PERFECT:
        expect(achievement_card(game_page, achievement_id)).to_have_attribute("data-achievement-state", "unlocked")
    before_view = read_archive(game_page)
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    assert read_archive(game_page) == before_view


def test_booting_with_legacy_archive_derives_achievements_once_without_menu_notice(
    game_page: Page,
    game_url: str,
) -> None:
    """打开游戏是另一个明确的状态变更点：旧档案的进度在进入主菜单时补记成就；主菜单照旧不承接解锁提示。"""
    archive = legacy_archive_with_real_progress(game_page, game_url)
    write_archive(game_page, archive)
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    expect(game_page.get_by_role("button", name="继续远征", exact=True)).to_be_visible()
    assert_legacy_progress_derived(game_page, archive["coins"])
    expect(game_page.locator(".zg-achievement-notice")).to_have_count(0)

    game_page.get_by_role("button", name="荣耀殿堂", exact=True).click()
    hall = game_page.get_by_role("region", name="荣耀殿堂", exact=True)
    expect(hall).to_contain_text("已解锁 5 / 16")
    expect(achievement_card(game_page, "perfect-sync")).to_have_attribute("data-achievement-state", "unlocked")
    assert read_archive(game_page)["achievements"]["unlocked"].count("perfect-sync") == 1
