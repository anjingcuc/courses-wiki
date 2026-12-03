"""FIX-8：解题卡三级差异（规格 §8）——I 隐藏 1 项、II 隐藏 2 项、III 隐藏 2 项并定位相关情报；普通试炼与裂隙同一份入口。"""

from __future__ import annotations

import json
import re
from pathlib import Path

from playwright.sync_api import Page, expect
import pytest

from test_t01_expedition import answer_key, current_question, open_game
from test_t02_economy import read_archive
from test_t04_rift import (
    assert_remaining_matches_deadline,
    completed_normal_archive,
    enter_terminal_rift_setup,
    import_archive_and_continue,
    open_terminal_details,
    remaining_seconds,
)


pytestmark = pytest.mark.game

NO_SOLUTION = {"I": 0, "II": 0, "III": 0}


def fresh_archive_with(page: Page, game_url: str, solution: dict[str, int]) -> dict:
    """从真实新档案出发，只改解题卡各级库存；其余字段与界面保持一致。"""
    open_game(page, game_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    archive = read_archive(page)
    archive["inventory"]["solution"] = dict(solution)
    return archive


def start_terminal_trial(page: Page) -> None:
    page.get_by_role("button", name="终端裂谷", exact=True).click()
    page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(page.get_by_role("region", name="终端裂谷试炼", exact=True)).to_be_visible()


def trial_draft(page: Page) -> dict:
    return read_archive(page)["levels"]["terminal-rift"]["draft"]


def located_titles(page: Page, question: str) -> list[str]:
    """通过公开配置与公开题库接口得到该题「相关情报」允许命中的页标题，不调用任何私有结算函数。"""
    intel_ref = page.evaluate(
        "q => window.ZhiyuIntel.loadQuestions('terminal-rift').then(list => list.find(item => item.q === q).intelRef)",
        question,
    )
    return page.evaluate("window.ZhiyuCampaign.get('terminal-rift').references")[intel_ref]


def assert_intel_page_matches(page: Page, titles: list[str]) -> None:
    intel = page.get_by_role("region", name="终端裂谷情报站", exact=True)
    expect(intel).to_be_visible()
    section = intel.locator(".zg-intel-heading p").inner_text().split(" · ")[0]
    first_heading = intel.locator("article h3").first.inner_text()
    assert section in titles or first_heading in titles, (section, first_heading, titles)


def test_grade_two_solution_card_hides_two_wrong_options_and_consumes_only_grade_two(
    game_page: Page,
    game_url: str,
) -> None:
    """II 级隐藏 2 个错误项、保留正确项与一个干扰项；只扣 II 级库存；库存为 0 的等级按钮禁用；刷新后既不重置也不复制。"""
    archive = fresh_archive_with(game_page, game_url, {"I": 0, "II": 1, "III": 0})
    import_archive_and_continue(game_page, archive)
    start_terminal_trial(game_page)
    right_answer = answer_key()[current_question(game_page)]

    expect(game_page.get_by_role("button", name="使用 I 级解题卡（剩余 0）", exact=True)).to_be_disabled()
    expect(game_page.get_by_role("button", name="使用 III 级解题卡（剩余 0）", exact=True)).to_be_disabled()
    game_page.get_by_role("button", name="使用 II 级解题卡（剩余 1）", exact=True).click()

    expect(game_page.get_by_role("radio")).to_have_count(2)
    expect(game_page.get_by_role("radio", name=right_answer, exact=True)).to_be_visible()
    used = game_page.get_by_role("button", name="本题已隐藏 2 个错误项", exact=True)
    expect(used).to_be_disabled()
    expect(game_page.get_by_role("button", name=re.compile("^使用 (?:I|II|III) 级解题卡"))).to_have_count(0)
    expect(game_page.get_by_text("本次将记录协助通关", exact=True)).to_be_visible()
    draft = trial_draft(game_page)
    assert len(draft["hiddenOptions"][draft["questionOrder"][0]]) == 2
    assert draft["assisted"] is True
    assert read_archive(game_page)["inventory"]["solution"] == NO_SOLUTION

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("radio")).to_have_count(2)
    expect(game_page.get_by_role("radio", name=right_answer, exact=True)).to_be_visible()
    expect(used).to_be_disabled()
    assert read_archive(game_page)["inventory"]["solution"] == NO_SOLUTION


def test_grade_three_solution_card_hides_two_and_locates_related_intel(
    game_page: Page,
    game_url: str,
) -> None:
    """III 级隐藏 2 项并给出「定位相关情报」入口：跳到该题关联的情报页，回到试炼后隐藏与库存原样保留。"""
    archive = fresh_archive_with(game_page, game_url, {"I": 1, "II": 1, "III": 1})
    import_archive_and_continue(game_page, archive)
    start_terminal_trial(game_page)
    question = current_question(game_page)
    titles = located_titles(game_page, question)

    game_page.get_by_role("button", name="使用 III 级解题卡（剩余 1）", exact=True).click()
    expect(game_page.get_by_role("radio")).to_have_count(2)
    expect(game_page.get_by_role("button", name="本题已隐藏 2 个错误项", exact=True)).to_be_disabled()
    assert read_archive(game_page)["inventory"]["solution"] == {"I": 1, "II": 1, "III": 0}
    draft = trial_draft(game_page)
    assert len(draft["hiddenOptions"][draft["questionOrder"][0]]) == 2
    assert draft["solutionGrade"][draft["questionOrder"][0]] == "III"

    locate = game_page.get_by_role("button", name=re.compile("^定位相关情报"))
    expect(locate).to_be_visible()
    locate.click()
    assert_intel_page_matches(game_page, titles)

    game_page.get_by_role("button", name="前往试炼", exact=True).click()
    expect(game_page.get_by_role("group", name="当前题目", exact=True).get_by_role("heading")).to_have_text(question)
    expect(game_page.get_by_role("radio")).to_have_count(2)
    expect(locate).to_be_visible()
    assert read_archive(game_page)["inventory"]["solution"] == {"I": 1, "II": 1, "III": 0}

    # I / II 级不定位：只有 III 级留下情报入口。
    game_page.get_by_role("button", name="下一题", exact=True).click()
    game_page.get_by_role("button", name="使用 I 级解题卡（剩余 1）", exact=True).click()
    expect(game_page.get_by_role("radio")).to_have_count(3)
    expect(game_page.get_by_role("button", name=re.compile("^定位相关情报"))).to_have_count(0)


def test_rift_solution_cards_use_grades_and_grade_three_locates_intel_without_pausing(
    game_page: Page,
    game_url: str,
) -> None:
    """裂隙与普通试炼同一份三级入口：II 级隐藏 2 项只扣 II 级；III 级定位情报期间绝对倒计时继续走，回来后隐藏仍在。"""
    game_page.clock.install(time="2026-01-01T00:00:00Z")
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"]["solution"] = {"I": 0, "II": 1, "III": 1}
    import_archive_and_continue(game_page, archive)
    enter_terminal_rift_setup(game_page)
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    timer = game_page.get_by_role("status", name="裂隙倒计时", exact=True)
    expect(timer).to_contain_text("02:00")

    expect(game_page.get_by_role("button", name="使用 I 级解题卡（剩余 0）", exact=True)).to_be_disabled()
    game_page.get_by_role("button", name="使用 II 级解题卡（剩余 1）", exact=True).click()
    expect(game_page.get_by_role("radio")).to_have_count(2)
    rift = read_archive(game_page)["levels"]["terminal-rift"]["rift"]
    assert len(rift["draft"]["hiddenOptions"][rift["draft"]["questionOrder"][0]]) == 2
    assert rift["draft"]["assisted"] is True
    assert read_archive(game_page)["inventory"]["solution"] == {"I": 0, "II": 0, "III": 1}

    game_page.get_by_role("button", name="下一题", exact=True).click()
    question = current_question(game_page)
    titles = located_titles(game_page, question)
    game_page.get_by_role("button", name="使用 III 级解题卡（剩余 1）", exact=True).click()
    expect(game_page.get_by_role("radio")).to_have_count(2)
    assert read_archive(game_page)["inventory"]["solution"] == NO_SOLUTION
    deadline = read_archive(game_page)["levels"]["terminal-rift"]["rift"]["draft"]["deadline"]

    remaining_before = remaining_seconds(timer)
    game_page.get_by_role("button", name=re.compile("^定位相关情报")).click()
    assert_intel_page_matches(game_page, titles)
    game_page.clock.run_for(5_000)

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="继续裂隙模式", exact=True).click()
    expect(timer).to_be_visible()
    # install() 的时钟随真实时间继续走：多步 UI 操作期间的流逝无法从测试侧精确得知，故不拿两次显示值相减，
    # 而是对照档案里的 deadline 核对显示的剩余量；快进的 5 秒必然已经走掉。
    assert remaining_before - remaining_seconds(timer) >= 5, "定位情报期间绝对倒计时应至少走掉快进的 5 秒"
    assert_remaining_matches_deadline(game_page, timer, deadline)
    after = read_archive(game_page)["levels"]["terminal-rift"]["rift"]["draft"]
    assert after["deadline"] == deadline
    assert len(after["hiddenOptions"][after["questionOrder"][1]]) == 2
    assert len(after["hiddenOptions"][after["questionOrder"][0]]) == 2
    expect(game_page.get_by_role("radio")).to_have_count(2)


def test_solution_card_grades_roundtrip_through_export_and_import(game_page: Page, game_url: str) -> None:
    """各级库存随冒险档案导出导入：II/III 只由游戏奖励获得，迁移后数量原样。"""
    archive = fresh_archive_with(game_page, game_url, {"I": 1, "II": 2, "III": 3})
    import_archive_and_continue(game_page, archive)
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    exported = Path(download_info.value.path()).read_bytes()
    assert json.loads(exported)["inventory"]["solution"] == {"I": 1, "II": 2, "III": 3}

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    game_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "t17-grades.json", "mimeType": "application/json", "buffer": exported,
    })
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(game_page.get_by_role("status")).to_contain_text("导入完成")
    assert read_archive(game_page)["inventory"]["solution"] == {"I": 1, "II": 2, "III": 3}
