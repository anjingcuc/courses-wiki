"""T05：通过真实构建后 UI 与冒险档案中的固定随机状态验收随机掉落闭环。"""

from __future__ import annotations

import json
from pathlib import Path

from playwright.sync_api import Locator, Page, expect
import pytest

from test_t01_expedition import answer_key, choose_answer, open_game
from test_t02_economy import answer_trial, read_archive, write_archive
from test_t04_rift import (
    answer_current_rift,
    completed_normal_archive,
    import_archive_and_continue,
    open_terminal_details,
)
from test_t08_system_expansion import completed_level_state, system_answer_key


pytestmark = pytest.mark.game


# 规格公开的概率表：测试用它选择随机状态，断言只看玩家可见结果。
CHANCE = {"progress": 0.6, "replay": 0.2, "rift": 0.6}
FAMILY_BOUNDS = {"clue": 0.30, "timeChip": 0.55, "solution": 0.80, "doubleCore": 0.95}
GRADE_BOUNDS = {"I": 0.65, "II": 0.92}
PERFECT_GRADE_SPLIT = 27 / 35
REDRAW_BOUNDS = {"timeChip": 25 / 70, "solution": 50 / 70, "doubleCore": 65 / 70}

ITEM_NAMES = {
    "clue": "线索卡",
    "timeChip": "延时芯片",
    "solution": "解题卡",
    "doubleCore": "双倍核心",
    "starboost": "加星卡",
}


def _xorshift(state: int) -> int:
    """冒险档案 rngState 的公开确定性伪随机契约（xorshift32），不涉及任何游戏内部接口。"""
    state = (state or 1831565813) & 0xFFFFFFFF
    state ^= (state << 13) & 0xFFFFFFFF
    state ^= state >> 17
    state ^= (state << 5) & 0xFFFFFFFF
    return state & 0xFFFFFFFF


def rolls(seed: int, count: int) -> list[float]:
    values = []
    for _ in range(count):
        seed = _xorshift(seed)
        values.append(seed / 4294967296)
    return values


def advance(seed: int, steps: int) -> int:
    for _ in range(steps):
        seed = _xorshift(seed)
    return seed


def settlement_rng(state_after_drop: int, before: dict, after: dict) -> int:
    """T06 接入异常信号后，普通试炼或完成裂隙的结算在掉落之后还会消耗判定随机数：
    已有活动异常时整体跳过；否则先消耗 1 个 30% 判定，生成时再消耗 4 个（道具）或 5 个（金币，多一个数额）。"""
    if before["anomaly"]["active"] is not None:
        return state_after_drop
    state = advance(state_after_drop, 1)
    active = after["anomaly"]["active"]
    if active is not None:
        state = advance(state, 4 if active["reward"]["type"] == "item" else 5)
    return state


def seed_for(*buckets: tuple[float, float]) -> int:
    """找出首个随机数依次落入给定区间的 rngState；区间来自规格表。"""
    for candidate in range(1, 20_000_000):
        if all(low <= value < high for value, (low, high) in zip(rolls(candidate, len(buckets)), buckets)):
            return candidate
    raise AssertionError("未找到符合条件的随机状态")


def family_bounds(family: str) -> tuple[float, float]:
    order = list(FAMILY_BOUNDS) + ["starboost"]
    index = order.index(family)
    low = 0.0 if index == 0 else FAMILY_BOUNDS[order[index - 1]]
    return low, FAMILY_BOUNDS.get(family, 1.0)


def grade_bounds(grade: str) -> tuple[float, float]:
    if grade == "I":
        return 0.0, GRADE_BOUNDS["I"]
    if grade == "II":
        return GRADE_BOUNDS["I"], GRADE_BOUNDS["II"]
    return GRADE_BOUNDS["II"], 1.0


def open_fresh_map(page: Page, game_url: str) -> None:
    open_game(page, game_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def start_terminal_trial(page: Page) -> None:
    open_terminal_details(page)
    page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(page.get_by_role("region", name="终端裂谷试炼", exact=True)).to_be_visible()


def import_fixed_rng_and_resume(page: Page, seed: int, level_id: str = "terminal-rift", region: str = "终端裂谷试炼") -> None:
    """试炼草稿已消耗过洗牌随机数；经公开导入接缝替换随机状态后继续同一草稿。"""
    expect(page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    archive = read_archive(page)
    assert archive["levels"][level_id]["draft"] is not None or archive["levels"][level_id]["rift"]["draft"] is not None
    archive["rngState"] = seed
    page.get_by_role("button", name="返回地图", exact=True).click()
    page.get_by_role("button", name="冒险档案", exact=True).click()
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "t05-fixed-rng.json",
        "mimeType": "application/json",
        "buffer": json.dumps(archive).encode(),
    })
    page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(page.get_by_role("status")).to_contain_text("导入完成")
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续远征", exact=True).click()
    expect(page.get_by_role("region", name=region, exact=True)).to_be_visible()


def drop_panel(result: Locator) -> Locator:
    return result.get_by_role("group", name="道具掉落", exact=True)


def start_seeded_terminal_trial(page: Page, archive: dict) -> None:
    import_archive_and_continue(page, archive)
    start_terminal_trial(page)


def start_rift_with_fixed_rng(page: Page, archive: dict, seed: int) -> None:
    import_archive_and_continue(page, archive)
    open_terminal_details(page)
    page.get_by_role("button", name="进入裂隙模式", exact=True).click()
    page.get_by_role("button", name="启动裂隙", exact=True).click()
    expect(page.get_by_role("status", name="裂隙倒计时", exact=True)).to_be_visible()
    import_fixed_rng_and_resume(page, seed, region="终端裂谷裂隙模式")


def settled_rift(page: Page) -> Locator:
    page.get_by_role("button", name="提交裂隙", exact=True).click()
    result = page.get_by_role("region", name="裂隙结算", exact=True)
    expect(result).to_be_visible()
    return result


def test_first_mainline_completion_drops_even_when_the_roll_would_miss(game_page: Page, game_url: str) -> None:
    """首次完成主线试炼必掉一件：随机数落在任何掉率之外仍然掉落加星卡，并重置保底计数。"""
    open_fresh_map(game_page, game_url)
    start_terminal_trial(game_page)
    seed = seed_for((FAMILY_BOUNDS["doubleCore"], 1.0))
    import_fixed_rng_and_resume(game_page, seed)
    before = read_archive(game_page)
    answer_trial(game_page, answer_key(), correct_answers=6)

    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    panel = drop_panel(result)
    expect(panel).to_be_visible()
    expect(panel).to_contain_text("首次完成主线试炼")
    expect(panel).to_contain_text("必掉一件")
    expect(panel).to_contain_text("加星卡")
    expect(panel).to_contain_text("已入库存")
    expect(panel).to_contain_text("0 / 3")

    archive = read_archive(game_page)
    assert archive["inventory"]["starboost"] == 1
    assert archive["inventory"]["clue"] == 0
    assert archive["dropMisses"] == 0
    assert archive["pendingDrops"] == []
    # 必掉不掷掉率，只为类型消耗一个随机数；新的随机状态随档案持久化（其后是异常信号判定）。
    assert archive["rngState"] == settlement_rng(_xorshift(seed), before, archive)

def trial_result(page: Page) -> Locator:
    result = page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_be_visible()
    return result


def inventory_total(archive: dict) -> int:
    inventory = archive["inventory"]
    return sum(
        sum(grade.values()) if isinstance(grade, dict) else grade
        for grade in inventory.values()
    )


@pytest.mark.parametrize(
    ("roll_bucket", "dropped"),
    [((0.0, CHANCE["progress"]), True), ((CHANCE["progress"], 1.0), False)],
)
def test_refreshing_best_original_accuracy_rolls_sixty_percent(
    game_page: Page, game_url: str, roll_bucket: tuple[float, float], dropped: bool
) -> None:
    """历史 6/10 后取得 9/10：60% 判定；随机数落在 0.6 之内掉线索卡，之外则累计一次未掉落。"""
    archive = completed_normal_archive(game_page, game_url)
    start_seeded_terminal_trial(game_page, archive)
    buckets = [roll_bucket] + ([family_bounds("clue")] if dropped else [])
    seed = seed_for(*buckets)
    import_fixed_rng_and_resume(game_page, seed)
    before = read_archive(game_page)
    answer_trial(game_page, answer_key(), correct_answers=9)

    panel = drop_panel(trial_result(game_page))
    expect(panel).to_contain_text("刷新历史最高原始正确率 · 60%")
    archive = read_archive(game_page)
    assert archive["levels"]["terminal-rift"]["best"]["correct"] == 9
    if dropped:
        expect(panel).to_contain_text("线索卡")
        expect(panel).to_contain_text("已入库存")
        expect(panel).to_contain_text("0 / 3")
        assert archive["inventory"]["clue"] == 1
        assert inventory_total(archive) == 1
        assert archive["dropMisses"] == 0
        assert archive["rngState"] == settlement_rng(advance(seed, 2), before, archive)
    else:
        expect(panel).to_contain_text("本次未掉落道具")
        expect(panel).to_contain_text("1 / 3")
        assert inventory_total(archive) == 0
        assert archive["dropMisses"] == 1
        assert archive["rngState"] == settlement_rng(advance(seed, 1), before, archive)


@pytest.mark.parametrize(
    ("roll_bucket", "dropped"),
    [((0.0, CHANCE["replay"]), True), ((CHANCE["replay"], CHANCE["progress"]), False)],
)
def test_no_progress_replay_rolls_twenty_percent(
    game_page: Page, game_url: str, roll_bucket: tuple[float, float], dropped: bool
) -> None:
    """历史 6/10 再得 6/10：20% 判定；落在 0.2–0.6 之间的随机数对重玩仍是未掉落。"""
    archive = completed_normal_archive(game_page, game_url)
    start_seeded_terminal_trial(game_page, archive)
    seed = seed_for(*([roll_bucket] + ([family_bounds("doubleCore")] if dropped else [])))
    import_fixed_rng_and_resume(game_page, seed)
    answer_trial(game_page, answer_key(), correct_answers=6)

    panel = drop_panel(trial_result(game_page))
    expect(panel).to_contain_text("无进步重玩 · 20%")
    archive = read_archive(game_page)
    assert archive["coins"] == 240
    assert archive["doubleCorePending"] is True
    if dropped:
        expect(panel).to_contain_text("双倍核心")
        expect(panel).to_contain_text("已入库存")
        assert archive["inventory"]["doubleCore"] == 1
        assert archive["dropMisses"] == 0
    else:
        expect(panel).to_contain_text("本次未掉落道具")
        assert inventory_total(archive) == 0
        assert archive["dropMisses"] == 1


@pytest.mark.parametrize(
    ("family", "grade"),
    [
        ("clue", None),
        ("timeChip", "I"),
        ("timeChip", "III"),
        ("solution", "I"),
        ("solution", "II"),
        ("solution", "III"),
        ("doubleCore", None),
        ("starboost", None),
    ],
)
def test_normal_drop_follows_published_type_and_grade_weights(
    game_page: Page, game_url: str, family: str, grade: str | None
) -> None:
    """类型权重 30/25/25/15/5 与品质 65/27/8：固定随机状态分别命中五种道具与 I/II/III 级。"""
    archive = completed_normal_archive(game_page, game_url)
    start_seeded_terminal_trial(game_page, archive)
    buckets = [(0.0, CHANCE["progress"]), family_bounds(family)] + ([grade_bounds(grade)] if grade else [])
    seed = seed_for(*buckets)
    import_fixed_rng_and_resume(game_page, seed)
    before = read_archive(game_page)
    answer_trial(game_page, answer_key(), correct_answers=9)

    expected_name = ITEM_NAMES[family] if grade is None else f"{grade} 级{ITEM_NAMES[family]}"
    expect(drop_panel(trial_result(game_page))).to_contain_text(expected_name)
    archive = read_archive(game_page)
    expected_inventory = {
        "clue": 0,
        "timeChip": {"I": 0, "II": 0, "III": 0},
        "solution": {"I": 0, "II": 0, "III": 0},
        "doubleCore": 0,
        "starboost": 0,
    }
    if grade is None:
        expected_inventory[family] = 1
    else:
        expected_inventory[family][grade] = 1
    assert archive["inventory"] == expected_inventory
    assert archive["rngState"] == settlement_rng(advance(seed, 3 if grade else 2), before, archive)


@pytest.mark.parametrize(
    ("roll_bucket", "dropped"),
    [((0.0, CHANCE["rift"]), True), ((CHANCE["rift"], 1.0), False)],
)
def test_completed_rift_rolls_sixty_percent_and_never_mints_coins(
    game_page: Page, game_url: str, roll_bucket: tuple[float, float], dropped: bool
) -> None:
    """裂隙完成走 60% 判定：掉落进入同一库存与保底计数，金币与待发双倍核心保持不变。"""
    game_page.clock.install(time="2026-01-01T00:00:00Z")
    archive = completed_normal_archive(game_page, game_url)
    start_rift_with_fixed_rng(game_page, archive, seed_for(*([roll_bucket] + ([family_bounds("timeChip")] if dropped else []))))
    answer_current_rift(game_page, answer_key())
    result = settled_rift(game_page)

    panel = drop_panel(result)
    expect(panel).to_contain_text("完成裂隙模式 · 60%")
    archive = read_archive(game_page)
    rift = archive["levels"]["terminal-rift"]["rift"]
    assert rift["lastResult"]["dropRule"] == "rift"
    assert archive["coins"] == 240
    assert archive["doubleCorePending"] is True
    if dropped:
        assert rift["lastResult"]["dropStatus"] == "inventory"
        assert archive["inventory"]["timeChip"] == {"I": 1, "II": 0, "III": 0}
        assert archive["dropMisses"] == 0
    else:
        assert rift["lastResult"]["dropStatus"] == "none"
        assert inventory_total(archive) == 0
        assert archive["dropMisses"] == 1


def test_abandoned_rift_is_not_eligible_and_leaves_pity_and_random_state_untouched(
    game_page: Page, game_url: str
) -> None:
    """未完成的裂隙不符合掉落条件：不消耗随机数，也不推进或清零保底计数。"""
    game_page.clock.install(time="2026-01-01T00:00:00Z")
    archive = completed_normal_archive(game_page, game_url)
    archive["dropMisses"] = 2
    seed = seed_for((0.0, CHANCE["rift"]), family_bounds("clue"))
    start_rift_with_fixed_rng(game_page, archive, seed)
    choose_answer(game_page, answer_key())
    game_page.get_by_role("button", name="放弃裂隙", exact=True).click()
    game_page.get_by_role("button", name="确认放弃裂隙", exact=True).click()
    result = game_page.get_by_role("region", name="裂隙结算", exact=True)
    expect(drop_panel(result)).to_contain_text("本次不满足掉落条件")
    expect(drop_panel(result)).not_to_contain_text("保底进度")

    archive = read_archive(game_page)
    assert archive["levels"]["terminal-rift"]["rift"]["lastResult"]["dropStatus"] == "not-eligible"
    assert archive["levels"]["terminal-rift"]["rift"]["lastResult"]["drop"] is None
    assert archive["dropMisses"] == 2
    assert archive["rngState"] == seed
    assert inventory_total(archive) == 0


@pytest.mark.parametrize(
    ("roll_bucket", "dropped"),
    [((CHANCE["progress"], 1.0), False), ((0.0, CHANCE["progress"]), True)],
)
def test_side_quest_first_clear_is_not_guaranteed_and_uses_progress_rule(
    game_page: Page, game_url: str, roll_bucket: tuple[float, float], dropped: bool
) -> None:
    """支线首次完成不享受主线首通必掉：随机数落在 60% 之外时首通也不掉落。"""
    open_fresh_map(game_page, game_url)
    archive = read_archive(game_page)
    for level_id in ("zero-gate", "core-district", "data-repair", "pipeline-foundry"):
        archive["levels"][level_id] = completed_level_state(6)
    import_archive_and_continue(game_page, archive)
    game_page.get_by_role("button", name="自动化工坊", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(game_page.get_by_role("region", name="自动化工坊试炼", exact=True)).to_be_visible()
    answers, _ = system_answer_key("automation-workshop")
    seed = seed_for(*([roll_bucket] + ([family_bounds("clue")] if dropped else [])))
    import_fixed_rng_and_resume(game_page, seed, "automation-workshop", "自动化工坊试炼")
    answer_trial(game_page, answers, correct_answers=7)

    panel = drop_panel(trial_result(game_page))
    expect(panel).not_to_contain_text("首次完成主线试炼")
    expect(panel).to_contain_text("刷新历史最高原始正确率 · 60%")
    archive = read_archive(game_page)
    assert archive["levels"]["automation-workshop"]["best"]["attempts"] == 1
    assert archive["levels"]["automation-workshop"]["best"]["correct"] == 7
    if dropped:
        assert archive["inventory"]["clue"] == 1
        assert archive["dropMisses"] == 0
    else:
        expect(panel).to_contain_text("本次未掉落道具")
        assert inventory_total(archive) == 0
        assert archive["dropMisses"] == 1

PERFECT_LABEL = "完美通关 · 必掉至少 II 级分级道具"


def perfect_seed(family: str, grade: str) -> int:
    family_bucket = (0.0, 0.5) if family == "solution" else (0.5, 1.0)
    grade_bucket = (0.0, PERFECT_GRADE_SPLIT) if grade == "II" else (PERFECT_GRADE_SPLIT, 1.0)
    return seed_for(family_bucket, grade_bucket)


@pytest.mark.parametrize(
    ("family", "grade"),
    [("solution", "II"), ("solution", "III"), ("timeChip", "II"), ("timeChip", "III")],
)
def test_perfect_clear_overrides_normal_roll_with_graded_item_of_at_least_grade_two(
    game_page: Page, game_url: str, family: str, grade: str
) -> None:
    """完美通关覆盖普通判定：解题卡/延时芯片等概率，II／III 按 27:8，永不掉 I 级或固定道具。"""
    archive = completed_normal_archive(game_page, game_url)
    start_seeded_terminal_trial(game_page, archive)
    seed = perfect_seed(family, grade)
    import_fixed_rng_and_resume(game_page, seed)
    answer_trial(game_page, answer_key(), correct_answers=10)

    panel = drop_panel(trial_result(game_page))
    expect(panel).to_contain_text(PERFECT_LABEL)
    expect(panel).to_contain_text(f"{grade} 级{ITEM_NAMES[family]}")
    expect(panel).to_contain_text("已入库存")
    archive = read_archive(game_page)
    assert archive["levels"]["terminal-rift"]["best"]["perfect"] is True
    assert archive["inventory"][family][grade] == 1
    assert sum(archive["inventory"][family].values()) == 1
    assert inventory_total(archive) == 1
    assert archive["dropMisses"] == 0
    assert archive["pendingDrops"] == []


def test_first_clear_perfect_uses_the_graded_pool_instead_of_the_normal_pool(game_page: Page, game_url: str) -> None:
    """首通同时完美时仍按完美规则：只从两种分级道具中产生至少 II 级。"""
    open_fresh_map(game_page, game_url)
    start_terminal_trial(game_page)
    import_fixed_rng_and_resume(game_page, perfect_seed("timeChip", "III"))
    answer_trial(game_page, answer_key(), correct_answers=10)

    panel = drop_panel(trial_result(game_page))
    expect(panel).to_contain_text(PERFECT_LABEL)
    expect(panel).not_to_contain_text("首次完成主线试炼")
    archive = read_archive(game_page)
    assert archive["inventory"]["timeChip"] == {"I": 0, "II": 0, "III": 1}
    assert inventory_total(archive) == 1


@pytest.mark.parametrize("full_family", ["solution", "timeChip"])
def test_perfect_rerolls_only_between_the_two_graded_families(
    game_page: Page, game_url: str, full_family: str
) -> None:
    """拟选分级品类已满时改掉另一种分级道具并保留等级，绝不降级为线索卡、双倍核心或加星卡。"""
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"][full_family] = {"I": 9, "II": 0, "III": 0}
    start_seeded_terminal_trial(game_page, archive)
    other = "timeChip" if full_family == "solution" else "solution"
    import_fixed_rng_and_resume(game_page, perfect_seed(full_family, "II"))
    answer_trial(game_page, answer_key(), correct_answers=10)

    panel = drop_panel(trial_result(game_page))
    expect(panel).to_contain_text(PERFECT_LABEL)
    expect(panel).to_contain_text(f"II 级{ITEM_NAMES[other]}")
    expect(panel).to_contain_text("已重抽")
    archive = read_archive(game_page)
    assert archive["inventory"][full_family] == {"I": 9, "II": 0, "III": 0}
    assert archive["inventory"][other]["II"] == 1
    assert archive["inventory"]["clue"] == 0
    assert archive["inventory"]["doubleCore"] == 0
    assert archive["inventory"]["starboost"] == 0
    assert archive["pendingDrops"] == []


def test_perfect_with_both_graded_families_full_keeps_the_graded_item_pending(game_page: Page, game_url: str) -> None:
    """两种分级道具均满：原结果以 II／III 级分级道具进入待领取列表，不转换金币、不吞必掉。"""
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"]["solution"] = {"I": 5, "II": 4, "III": 0}
    archive["inventory"]["timeChip"] = {"I": 9, "II": 0, "III": 0}
    archive["dropMisses"] = 2
    start_seeded_terminal_trial(game_page, archive)
    import_fixed_rng_and_resume(game_page, perfect_seed("solution", "III"))
    answer_trial(game_page, answer_key(), correct_answers=10)

    panel = drop_panel(trial_result(game_page))
    expect(panel).to_contain_text(PERFECT_LABEL)
    expect(panel).to_contain_text("III 级解题卡")
    expect(panel).to_contain_text("进入待领取列表")
    archive = read_archive(game_page)
    assert archive["inventory"]["solution"] == {"I": 5, "II": 4, "III": 0}
    assert archive["inventory"]["timeChip"] == {"I": 9, "II": 0, "III": 0}
    assert archive["inventory"]["clue"] == 0
    # 待领取实物不转换金币：240 + 进步 20 + 二星 30 + 三星 60 + 完美 40，再由待发双倍核心翻倍一次。
    assert archive["coins"] == 240 + 150 * 2
    attempt_id = archive["levels"]["terminal-rift"]["settledAttempts"][-1]
    assert len(archive["pendingDrops"]) == 1
    pending = archive["pendingDrops"][0]
    assert pending["id"] == "pending-" + attempt_id
    assert pending["attemptId"] == attempt_id
    assert (pending["family"], pending["grade"], pending["name"], pending["source"]) == ("solution", "III", "III 级解题卡", "perfect")
    assert isinstance(pending["at"], int)
    assert archive["dropMisses"] == 0

def redraw_bounds(candidate: str) -> tuple[float, float]:
    order = list(REDRAW_BOUNDS) + ["starboost"]
    index = order.index(candidate)
    low = 0.0 if index == 0 else REDRAW_BOUNDS[order[index - 1]]
    return low, REDRAW_BOUNDS.get(candidate, 1.0)


FULL_INVENTORY = {
    "clue": 9,
    "timeChip": {"I": 9, "II": 0, "III": 0},
    "solution": {"I": 9, "II": 0, "III": 0},
    "doubleCore": 9,
    "starboost": 9,
}


@pytest.mark.parametrize(
    ("candidate", "grade"),
    [("timeChip", "I"), ("solution", "III"), ("doubleCore", None), ("starboost", None)],
)
def test_full_family_is_redrawn_by_remaining_weight_among_other_families(
    game_page: Page, game_url: str, candidate: str, grade: str | None
) -> None:
    """线索卡已满时按其余 25/25/15/5 剩余权重重抽；线索卡保持 9 件，新道具入库存。"""
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"]["clue"] = 9
    start_seeded_terminal_trial(game_page, archive)
    buckets = [(0.0, CHANCE["progress"]), family_bounds("clue"), redraw_bounds(candidate)]
    if grade:
        buckets.append(grade_bounds(grade))
    seed = seed_for(*buckets)
    import_fixed_rng_and_resume(game_page, seed)
    before = read_archive(game_page)
    answer_trial(game_page, answer_key(), correct_answers=9)

    expected_name = ITEM_NAMES[candidate] if grade is None else f"{grade} 级{ITEM_NAMES[candidate]}"
    panel = drop_panel(trial_result(game_page))
    expect(panel).to_contain_text(expected_name)
    expect(panel).to_contain_text("已重抽")
    archive = read_archive(game_page)
    assert archive["inventory"]["clue"] == 9
    if grade is None:
        assert archive["inventory"][candidate] == 1
    else:
        assert archive["inventory"][candidate][grade] == 1
    assert inventory_total(archive) == 10
    assert archive["pendingDrops"] == []
    assert archive["dropMisses"] == 0
    assert archive["rngState"] == settlement_rng(advance(seed, 4 if grade else 3), before, archive)


def test_all_families_full_sends_the_drawn_item_to_the_pending_list_without_coins(
    game_page: Page, game_url: str
) -> None:
    """全满时原结果进入持久待领取列表：不转换金币、重置保底，并在补给站与冒险档案持续可见。"""
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"] = json.loads(json.dumps(FULL_INVENTORY))
    archive["dropMisses"] = 2
    start_seeded_terminal_trial(game_page, archive)
    seed = seed_for((0.0, CHANCE["progress"]), family_bounds("solution"), grade_bounds("II"))
    import_fixed_rng_and_resume(game_page, seed)
    answer_trial(game_page, answer_key(), correct_answers=9)

    panel = drop_panel(trial_result(game_page))
    expect(panel).to_contain_text("II 级解题卡")
    expect(panel).to_contain_text("进入待领取列表")
    archive = read_archive(game_page)
    assert archive["inventory"] == FULL_INVENTORY
    assert archive["coins"] == 240 + (15 + 30 + 60) * 2
    assert len(archive["pendingDrops"]) == 1
    assert (archive["pendingDrops"][0]["family"], archive["pendingDrops"][0]["grade"]) == ("solution", "II")
    assert archive["dropMisses"] == 0

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="补给站", exact=True).click()
    pending_list = game_page.get_by_role("region", name="补给站", exact=True).get_by_role("region", name="待领取列表", exact=True)
    expect(pending_list).to_contain_text("II 级解题卡")
    expect(pending_list).to_contain_text("库存已满，需先腾出空间")
    expect(pending_list.get_by_role("button", name="库存已满，需先腾出空间", exact=True)).to_be_disabled()
    expect(pending_list.get_by_role("button", name="领取 II 级解题卡", exact=True)).to_have_count(0)
    expect(pending_list).to_contain_text("掉落保底：连续 0 / 3 次未掉落")
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    archive_panel = game_page.get_by_role("region", name="冒险档案", exact=True)
    expect(archive_panel).to_contain_text("掉落保底：连续 0 / 3 次未掉落 · 待领取 1 件")
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    game_page.get_by_role("button", name="补给站", exact=True).click()
    expect(game_page.get_by_role("region", name="待领取列表", exact=True)).to_contain_text("II 级解题卡")


def test_pending_claim_requires_free_space_and_then_moves_the_item_into_inventory(
    game_page: Page, game_url: str
) -> None:
    """待领取的线索卡在品类仍满时不能领取；在线索卡消耗一件后可领取，金币不变。"""
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"] = json.loads(json.dumps(FULL_INVENTORY))
    start_seeded_terminal_trial(game_page, archive)
    seed = seed_for((0.0, CHANCE["progress"]), family_bounds("clue"))
    import_fixed_rng_and_resume(game_page, seed)
    answer_trial(game_page, answer_key(), correct_answers=9)
    assert [entry["family"] for entry in read_archive(game_page)["pendingDrops"]] == ["clue"]

    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    game_page.get_by_role("button", name="使用线索卡（剩余 9）", exact=True).click()
    import_fixed_rng_and_resume(game_page, seed_for((0.9, 1.0)))
    answer_trial(game_page, answer_key(), correct_answers=6)
    archive = read_archive(game_page)
    assert archive["inventory"]["clue"] == 8
    assert len(archive["pendingDrops"]) == 1

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="补给站", exact=True).click()
    pending_list = game_page.get_by_role("region", name="待领取列表", exact=True)
    coins_before = read_archive(game_page)["coins"]
    claim = pending_list.get_by_role("button", name="领取 线索卡", exact=True)
    expect(claim).to_be_enabled()
    claim.click()
    expect(pending_list).to_contain_text("暂无待领取道具")
    archive = read_archive(game_page)
    assert archive["inventory"]["clue"] == 9
    assert archive["pendingDrops"] == []
    assert archive["coins"] == coins_before


def test_first_clear_guarantee_is_not_swallowed_by_a_full_inventory(
    game_page: Page, game_url: str
) -> None:
    """首通必掉遇到全库存：承诺以待领取实物兑现，后续试炼照常判定且保底不暂停。"""
    open_fresh_map(game_page, game_url)
    archive = read_archive(game_page)
    archive["inventory"] = json.loads(json.dumps(FULL_INVENTORY))
    write_archive(game_page, archive)
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    start_terminal_trial(game_page)
    seed = seed_for(family_bounds("doubleCore"))
    import_fixed_rng_and_resume(game_page, seed)
    answer_trial(game_page, answer_key(), correct_answers=6)

    panel = drop_panel(trial_result(game_page))
    expect(panel).to_contain_text("首次完成主线试炼")
    expect(panel).to_contain_text("双倍核心")
    expect(panel).to_contain_text("进入待领取列表")
    archive = read_archive(game_page)
    assert archive["inventory"] == FULL_INVENTORY
    assert [(entry["family"], entry["source"]) for entry in archive["pendingDrops"]] == [("doubleCore", "first-clear")]

    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    import_fixed_rng_and_resume(game_page, seed_for((0.0, CHANCE["replay"]), family_bounds("starboost")))
    answer_trial(game_page, answer_key(), correct_answers=6)
    panel = drop_panel(trial_result(game_page))
    expect(panel).to_contain_text("加星卡")
    expect(panel).to_contain_text("进入待领取列表")
    archive = read_archive(game_page)
    assert [entry["family"] for entry in archive["pendingDrops"]] == ["doubleCore", "starboost"]
    assert archive["dropMisses"] == 0

def replay_trial_with_fixed_rng(page: Page, seed: int, correct: int = 6) -> Locator:
    """从结算页「再次挑战」进入新草稿，固定随机状态后作答并交卷。"""
    page.get_by_role("button", name="再次挑战", exact=True).click()
    expect(page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    import_fixed_rng_and_resume(page, seed)
    answer_trial(page, answer_key(), correct_answers=correct)
    return trial_result(page)


def test_three_consecutive_misses_force_the_next_eligible_trial_to_drop(game_page: Page, game_url: str) -> None:
    """连续三次符合条件却未掉落后，第四次即使随机数落在掉率之外也必掉，并重置计数。"""
    archive = completed_normal_archive(game_page, game_url)
    start_seeded_terminal_trial(game_page, archive)
    miss_seed = seed_for((CHANCE["replay"], 1.0))
    for expected_misses in (1, 2, 3):
        if expected_misses == 1:
            import_fixed_rng_and_resume(game_page, miss_seed)
            answer_trial(game_page, answer_key(), correct_answers=6)
            panel = drop_panel(trial_result(game_page))
        else:
            panel = drop_panel(replay_trial_with_fixed_rng(game_page, miss_seed))
        expect(panel).to_contain_text(f"{expected_misses} / 3")
        archive = read_archive(game_page)
        assert archive["dropMisses"] == expected_misses
        assert inventory_total(archive) == 0

    forced_seed = seed_for((CHANCE["replay"], 1.0), family_bounds("clue"))
    before_forced = read_archive(game_page)
    panel = drop_panel(replay_trial_with_fixed_rng(game_page, forced_seed))
    expect(panel).to_contain_text("保底必掉已触发")
    expect(panel).to_contain_text("线索卡")
    expect(panel).to_contain_text("已入库存")
    expect(panel).to_contain_text("0 / 3")
    archive = read_archive(game_page)
    assert archive["inventory"]["clue"] == 1
    assert archive["dropMisses"] == 0
    # 保底必掉同样不掷掉率：只为类型消耗一个随机数。
    assert archive["rngState"] == settlement_rng(advance(forced_seed, 1), before_forced, archive)

    # 保底兑现后的下一次试炼回到普通判定：同样的随机数再次成为未掉落。
    panel = drop_panel(replay_trial_with_fixed_rng(game_page, miss_seed))
    expect(panel).to_contain_text("本次未掉落道具")
    assert read_archive(game_page)["dropMisses"] == 1


def test_double_submit_settles_one_drop_and_reload_keeps_it(game_page: Page, game_url: str) -> None:
    """同一尝试重复交卷只入账一次掉落；刷新后库存、保底与随机状态保持不变。"""
    open_fresh_map(game_page, game_url)
    start_terminal_trial(game_page)
    seed = seed_for(family_bounds("clue"))
    import_fixed_rng_and_resume(game_page, seed)
    before = read_archive(game_page)
    answers = answer_key()
    for position in range(1, 11):
        choose_answer(game_page, answers, correct=position <= 6)
        if position < 10:
            game_page.get_by_role("button", name="下一题", exact=True).click()
    game_page.get_by_role("button", name="提交试炼", exact=True).evaluate("button => { button.click(); button.click(); }")
    result = trial_result(game_page)
    expect(drop_panel(result)).to_contain_text("线索卡")
    archive = read_archive(game_page)
    assert len(archive["levels"]["terminal-rift"]["settledAttempts"]) == 1
    assert archive["inventory"]["clue"] == 1
    assert archive["dropMisses"] == 0
    assert archive["rngState"] == settlement_rng(advance(seed, 1), before, archive)

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    after = read_archive(game_page)
    assert after["inventory"] == archive["inventory"]
    assert after["dropMisses"] == 0
    assert after["rngState"] == archive["rngState"]
    assert after["pendingDrops"] == []


def test_pending_list_pity_and_random_state_migrate_through_export_and_import(game_page: Page, game_url: str) -> None:
    """待领取列表、保底计数与随机状态随冒险档案导出导入，不因迁移丢失或重置。"""
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"] = json.loads(json.dumps(FULL_INVENTORY))
    archive["dropMisses"] = 2
    start_seeded_terminal_trial(game_page, archive)
    seed = seed_for((0.0, CHANCE["progress"]), family_bounds("timeChip"), grade_bounds("III"))
    import_fixed_rng_and_resume(game_page, seed)
    before = read_archive(game_page)
    answer_trial(game_page, answer_key(), correct_answers=9)
    settled = read_archive(game_page)
    assert [(entry["family"], entry["grade"]) for entry in settled["pendingDrops"]] == [("timeChip", "III")]
    assert settled["dropMisses"] == 0
    assert settled["rngState"] == settlement_rng(advance(seed, 3), before, settled)
    # 经公开存储接缝把保底计数置于 2，再刷新让游戏读取，随后只走真实导出导入。
    settled["dropMisses"] = 2
    write_archive(game_page, settled)
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    exported = json.loads(Path(download_info.value.path()).read_bytes())

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    assert read_archive(game_page) is None
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    game_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "t05-migration.json",
        "mimeType": "application/json",
        "buffer": json.dumps(exported).encode(),
    })
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(game_page.get_by_role("status")).to_contain_text("导入完成")
    imported = read_archive(game_page)
    assert imported["pendingDrops"] == exported["pendingDrops"]
    assert imported["dropMisses"] == 2
    assert imported["rngState"] == exported["rngState"]
    expect(game_page.get_by_role("region", name="冒险档案", exact=True)).to_contain_text("连续 2 / 3 次未掉落 · 待领取 1 件")


@pytest.mark.parametrize(
    ("corruption", "message"),
    [
        (lambda archive: archive.update({"dropMisses": -1}), "掉落保底计数无效"),
        (lambda archive: archive.update({"dropMisses": "two"}), "掉落保底计数无效"),
        (lambda archive: archive.update({"pendingDrops": "none"}), "待领取列表无效"),
        (lambda archive: archive["pendingDrops"].append({"id": "pending-x", "family": "rocket", "grade": None, "attemptId": "x", "source": "trial"}), "待领取道具无效"),
        (lambda archive: archive["pendingDrops"].extend([
            {"id": "pending-x", "family": "clue", "grade": None, "attemptId": "x", "source": "trial"},
            {"id": "pending-x", "family": "clue", "grade": None, "attemptId": "y", "source": "trial"},
        ]), "待领取道具重复"),
    ],
)
def test_invalid_drop_fields_are_rejected_without_touching_current_progress(
    game_page: Page, game_url: str, corruption, message: str
) -> None:
    """导入损坏的保底或待领取数据被明确拒绝，现有进度保持不变。"""
    archive = completed_normal_archive(game_page, game_url)
    import_archive_and_continue(game_page, archive)
    before = read_archive(game_page)
    broken = json.loads(json.dumps(before))
    corruption(broken)
    broken["coins"] = 999
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    game_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "t05-broken.json",
        "mimeType": "application/json",
        "buffer": json.dumps(broken).encode(),
    })
    alert = game_page.get_by_role("alert")
    expect(alert).to_contain_text(message)
    expect(game_page.get_by_role("dialog", name="导入冒险档案", exact=True)).to_have_count(0)
    assert read_archive(game_page) == before


def test_shop_publishes_drop_rules_and_current_pity_progress(game_page: Page, game_url: str) -> None:
    """掉率、等级概率与保底进度在补给站规则说明中公开可见，不存在隐性调率。"""
    archive = completed_normal_archive(game_page, game_url)
    archive["dropMisses"] = 2
    import_archive_and_continue(game_page, archive)
    game_page.get_by_role("button", name="补给站", exact=True).click()
    pending_list = game_page.get_by_role("region", name="待领取列表", exact=True)
    expect(pending_list).to_contain_text("掉落保底：连续 2 / 3 次未掉落")
    rules = pending_list.locator("details.zg-drop-rules")
    rules.locator("summary").click()
    text = rules.inner_text()
    for published in ("首次完成主线试炼必掉一件", "60%", "20%", "30%", "25%", "15%", "5%", "65%", "27%", "8%", "27:8", "连续 3 次", "不转换金币"):
        assert published in text
