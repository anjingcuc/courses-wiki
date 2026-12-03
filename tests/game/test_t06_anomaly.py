"""T06：通过真实构建后 UI 与冒险档案中的固定随机状态验收异常信号地图事件。"""

from __future__ import annotations

import json
import re

from playwright.sync_api import Locator, Page, expect
import pytest

from test_t01_expedition import answer_key, choose_answer
from test_t02_economy import answer_trial, read_archive
from test_t04_rift import answer_current_rift, completed_normal_archive, import_archive_and_continue
from test_t05_drop import (
    CHANCE,
    advance,
    family_bounds,
    import_fixed_rng_and_resume,
    seed_for,
    settled_rift,
    start_rift_with_fixed_rng,
    start_seeded_terminal_trial,
    trial_result,
)
from test_t08_system_expansion import completed_level_state


pytestmark = pytest.mark.game


# 规格公开的异常信号概率：30% 生成；奖励 70% 为 15–30 金币、30% 为普通表道具。
SPAWN_CHANCE = 0.30
COIN_SHARE = 0.70
KIND_NAMES = ("数据缓存", "短日志谜题", "流氓进程事件")


def test_trial_settlement_spawns_one_anomaly_only_on_the_thirty_percent_branch(
    game_page: Page, game_url: str
) -> None:
    """普通试炼结算后：随机数落入 0.30 内在已解锁区域生成唯一异常入口；落入之外则地图保持安静。"""
    archive = completed_normal_archive(game_page, game_url)
    start_seeded_terminal_trial(game_page, archive)
    import_fixed_rng_and_resume(game_page, spawn_seed())
    answer_trial(game_page, answer_key(), correct_answers=6)

    expect(trial_result(game_page)).to_contain_text("异常信号")
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    entry = anomaly_entry(game_page)
    expect(entry).to_be_visible()
    assert entry.get_attribute("data-anomaly-kind") in ("cache", "log", "process")

    archive = read_archive(game_page)
    active = archive["anomaly"]["active"]
    assert active is not None
    assert active["id"].startswith("anm-1-")
    assert active["levelId"] in ("terminal-rift", "zero-gate")
    assert active["source"] == "trial"
    assert active["reward"]["type"] == "coins"
    assert 15 <= active["reward"]["amount"] <= 30
    assert isinstance(active["seed"], int)
    assert archive["anomaly"]["completed"] == []
    assert archive["anomaly"]["counter"] == 1

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    archive = completed_normal_archive(game_page, game_url)
    start_seeded_terminal_trial(game_page, archive)
    import_fixed_rng_and_resume(game_page, seed_for((CHANCE["replay"], 1.0), (SPAWN_CHANCE, 1.0)))
    answer_trial(game_page, answer_key(), correct_answers=6)

    expect(trial_result(game_page)).not_to_contain_text("异常信号")
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(anomaly_entry(game_page)).to_have_count(0)
    assert read_archive(game_page)["anomaly"]["active"] is None


def test_second_settlement_never_stacks_and_the_signal_never_expires(game_page: Page, game_url: str) -> None:
    """已有活动异常时再次结算不堆叠、不再掷判定；入口不随现实时间消失，刷新后仍在。"""
    seed = seed_for((CHANCE["replay"], 1.0), (0.0, SPAWN_CHANCE), (0.0, 1.0), (0.0, 1.0), (0.0, COIN_SHARE), (0.0, 1.0), (0.0, 1.0))
    archive = completed_normal_archive(game_page, game_url)
    start_seeded_terminal_trial(game_page, archive)
    import_fixed_rng_and_resume(game_page, seed)
    answer_trial(game_page, answer_key(), correct_answers=6)
    spawned = read_archive(game_page)
    assert spawned["anomaly"]["counter"] == 1
    # 一次掉落判定 + 五个异常判定（生成、类型、区域、奖励类型、金币数额）+ 事件种子。
    assert spawned["rngState"] == advance(seed, 7)
    first_id = spawned["anomaly"]["active"]["id"]

    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    second_seed = seed_for((CHANCE["replay"], 1.0))
    import_fixed_rng_and_resume(game_page, second_seed)
    answer_trial(game_page, answer_key(), correct_answers=6)
    settled = read_archive(game_page)
    assert settled["anomaly"]["active"]["id"] == first_id
    assert settled["anomaly"]["counter"] == 1
    # 第二次结算只消耗 20% 掉落判定的一个随机数；异常判定被整体跳过。
    assert settled["rngState"] == advance(second_seed, 1)

    game_page.clock.install(time="2026-03-01T00:00:00Z")
    game_page.clock.fast_forward(30 * 24 * 60 * 60 * 1000)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(anomaly_entry(game_page)).to_be_visible()
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(anomaly_entry(game_page)).to_be_visible()
    assert read_archive(game_page)["anomaly"]["active"]["id"] == first_id


def anomaly_entry(page: Page) -> Locator:
    return page.get_by_role("button", name=re.compile(r"^异常信号"))


def spawn_seed(
    *, kind_index: int | None = None, coin_share: bool = True, level_index: int | None = None, level_count: int = 2
) -> int:
    """无进步重玩路径：第 1 个随机数是 20% 掉落判定（未命中），随后才是异常信号判定。"""
    level_bucket = (0.0, 1.0) if level_index is None else (level_index / level_count, (level_index + 1) / level_count)
    buckets: list[tuple[float, float]] = [
        (CHANCE["replay"], 1.0),
        (0.0, SPAWN_CHANCE),
        (0.0, 1.0) if kind_index is None else (kind_index / 3, (kind_index + 1) / 3),
        level_bucket,
        (0.0, COIN_SHARE) if coin_share else (COIN_SHARE, 1.0),
    ]
    return seed_for(*buckets)


def completed_levels_archive(page: Page, game_url: str, unlocked_count: int) -> dict:
    """前 unlocked_count 个主线节点已有通关记录：解锁集合按主线顺序确定，不依赖任何内部接口。"""
    archive = completed_normal_archive(page, game_url)
    order = ["zero-gate", "core-district", "data-repair", "pipeline-foundry", "mirror-isle", "boot-gate", "process-tower"]
    # 终端裂谷已通关再解锁零号城门；每多通一关再解锁下一关，故额外完成 unlocked_count - 2 关。
    for level_id in order[: unlocked_count - 2]:
        archive["levels"][level_id] = completed_level_state(6)
    return archive


def overlaps(a: dict, b: dict) -> bool:
    return (
        a["x"] < b["x"] + b["width"] and b["x"] < a["x"] + a["width"]
        and a["y"] < b["y"] + b["height"] and b["y"] < a["y"] + a["height"]
    )


@pytest.mark.parametrize(("extra_completed", "level_index", "unlocked_nodes", "expected_level"), [
    (0, 0, 2, "terminal-rift"),
    (0, 1, 2, "zero-gate"),
    # 最右一列（数据维修带）紧邻右侧详情面板，是入口最容易被遮挡的位置。
    (2, 3, 4, "data-repair"),
    (3, 4, 5, "pipeline-foundry"),
    # 管线铸厂通关后自动化工坊支线也已解锁，已解锁区域按节点顺序含支线共 8 个；旧世界档案未全通主线不算已解锁。
    (5, 6, 8, "boot-gate"),
])
def test_map_entry_is_keyboard_operable_and_clear_of_nodes_and_details(
    game_page: Page, game_url: str, extra_completed: int, level_index: int, unlocked_nodes: int, expected_level: str
) -> None:
    """异常入口在每一行网格下都不与节点卡片或右侧详情面板重叠；Tab 可达、焦点环可见、回车进入。"""
    archive = completed_levels_archive(game_page, game_url, extra_completed + 2)
    start_seeded_terminal_trial(game_page, archive)
    import_fixed_rng_and_resume(game_page, spawn_seed(kind_index=0, level_index=level_index, level_count=unlocked_nodes))
    answer_trial(game_page, answer_key(), correct_answers=6)
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    entry = anomaly_entry(game_page)
    expect(entry).to_have_attribute("data-anomaly-level", expected_level)
    # 异常只会落在当前已解锁（非锁定）的节点上；主线未全通时旧世界档案完全隐藏，自然不在候选区域内。
    assert game_page.locator(f"[data-level-id='{expected_level}']").get_attribute("data-state") != "locked"
    expect(game_page.locator("[data-level-id='old-world-archive']")).to_have_count(0)
    level_name = {"terminal-rift": "终端裂谷", "zero-gate": "零号城门", "data-repair": "数据维修带", "pipeline-foundry": "管线铸厂", "boot-gate": "引导之门"}[expected_level]
    expect(entry).to_have_accessible_name(f"异常信号 · {KIND_NAMES[0]} · {level_name}")
    # 三维模式下入口由投影贴在异常所属浮岛的正下方（data-anchor-x/y）：与该节点标签的锚点同一竖线、位于其之下；
    # 两个锚点在同一帧读取，镜头冲击期间也不受采样间隔影响。
    expect(entry).to_have_attribute("data-anchor-x", re.compile(r"^-?\d"))
    anchors = game_page.evaluate(
        """
        (levelId) => {
          const field = document.querySelector('.zg-map-field');
          const fb = field.getBoundingClientRect();
          const scale = fb.width / field.offsetWidth;
          const anchor = (el) => ({ x: fb.x + Number.parseFloat(el.dataset.anchorX) * scale, y: fb.y + Number.parseFloat(el.dataset.anchorY) * scale });
          return { entry: anchor(field.querySelector('.zg-anomaly-entry')), node: anchor(field.querySelector(`[data-level-id='${levelId}']`)) };
        }
        """,
        expected_level,
    )
    assert abs(anchors["entry"]["x"] - anchors["node"]["x"]) <= 3, "异常入口应投影在异常所属浮岛的竖直轴上"
    assert anchors["entry"]["y"] > anchors["node"]["y"], "异常入口应贴在浮岛之下，而不是压在名称标签上"

    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        # 投影贴附在尺寸变化后的下一帧由 ResizeObserver 重算；立刻读盒子会拿到上一视口的位置（T04 起总览取景变了，恰好会与标签重叠）。
        game_page.wait_for_timeout(600)
        box = entry.bounding_box()
        assert box is not None
        assert 0 <= box["x"] and 0 <= box["y"]
        assert box["x"] + box["width"] <= width and box["y"] + box["height"] <= height
        node_box = game_page.locator(f"[data-level-id='{expected_level}']").bounding_box()
        assert node_box is not None and not overlaps(box, node_box)
        game_page.get_by_role("button", name=level_name, exact=True).click()
        panel = game_page.get_by_role("complementary", name="节点详情", exact=True)
        panel_box = panel.bounding_box()
        assert panel_box is not None and not overlaps(box, panel_box)
        assert entry.evaluate("el => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return el === hit || el.contains(hit); }")
        game_page.keyboard.press("Tab")
        expect(entry).to_be_focused()
        assert entry.evaluate("el => el.matches(':focus-visible')")
        # 焦点环宽度按 CSS 像素读取：headed 模式在带显示缩放的桌面上会把 3px 换算成 2.4px 之类的小数，
        # 判据保持为“存在非零焦点环”，而不是某个机器相关的字面值。
        assert entry.evaluate("el => parseFloat(getComputedStyle(el).outlineWidth)") >= 1
        game_page.screenshot(path=f"test-results/t06-map-entry-{width}.png", full_page=True)

    game_page.keyboard.press("Enter")
    expect(game_page.get_by_role("region", name="异常信号", exact=True)).to_be_visible()
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.keyboard.press("Tab")
    expect(game_page.get_by_role("button", name="补给站", exact=True)).to_be_focused()


def spawn_and_enter(page: Page, game_url: str, kind_index: int, *, coin_share: bool = True) -> dict:
    archive = completed_normal_archive(page, game_url)
    start_seeded_terminal_trial(page, archive)
    import_fixed_rng_and_resume(page, spawn_seed(kind_index=kind_index, coin_share=coin_share))
    answer_trial(page, answer_key(), correct_answers=6)
    spawned = read_archive(page)
    assert spawned["anomaly"]["active"]["kind"] == ("cache", "log", "process")[kind_index]
    page.get_by_role("button", name="返回地图", exact=True).click()
    anomaly_entry(page).click()
    expect(page.get_by_role("region", name="异常信号", exact=True)).to_be_visible()
    return spawned


def submit(page: Page, label: str) -> Locator:
    page.get_by_role("button", name=label, exact=True).click()
    return page.get_by_role("region", name="异常信号", exact=True)


def solve_cache(page: Page, *, wrong: bool = False) -> None:
    """玩家可见规则：账号 user:12 的条目与到期 tick ≤ 960 的条目都必须清除；错误路径只勾第一条。"""
    boxes = page.get_by_role("checkbox")
    assert boxes.count() == 6
    for index in range(boxes.count()):
        row = boxes.nth(index)
        text = row.locator("xpath=..").inner_text()
        key = row.get_attribute("aria-label").replace("清除缓存 ", "")
        tick = int(re.search(r"到期 tick (\d+)", text).group(1))
        stale = key.startswith("user:12:") or tick <= 960
        if wrong:
            if index == 0:
                row.check()
            continue
        if stale != row.is_checked():
            row.set_checked(stale)
    submit(page, "清除所选缓存")


def solve_log(page: Page, *, wrong: bool = False) -> None:
    """玩家可见规则：攻击者地址 203.0.113.x 连续失败后的那次成功登录就是攻破点。"""
    lines = page.locator(".zg-anomaly-log-line")
    assert lines.count() == 8
    breach = None
    for index in range(lines.count()):
        line = lines.nth(index)
        if "203.0.113." in line.inner_text() and "登录成功" in line.inner_text():
            breach = line
    assert breach is not None
    account = breach.locator("b").inner_text()
    target_line = lines.nth(0) if wrong else breach
    target_line.get_by_role("radio").check()
    page.get_by_role("radio", name="wchen" if wrong else account, exact=True).check()
    submit(page, "提交判定")


def solve_process(page: Page, *, wrong: bool = False) -> None:
    """玩家可见规则：签名未验证、位于临时目录的进程是流氓进程；安全处置是隔离并保留日志。"""
    rows = page.locator(".zg-anomaly-process-table tbody tr")
    assert rows.count() == 8
    rogue = None
    for index in range(rows.count()):
        if "未验证" in rows.nth(index).inner_text():
            rogue = rows.nth(index)
    assert rogue is not None
    (rows.nth(0) if wrong else rogue).get_by_role("radio").check()
    page.get_by_role("radio", name="双击运行该文件以确认行为" if wrong else "隔离该进程并保留日志，不运行其文件", exact=True).check()
    submit(page, "执行处置")


SOLVERS = {"cache": solve_cache, "log": solve_log, "process": solve_process}


@pytest.mark.parametrize("kind_index", [0, 1, 2])
def test_each_anomaly_kind_requires_real_input_and_a_clear_completion_condition(game_page: Page, game_url: str, kind_index: int) -> None:
    """三类异常都有真实输入与明确完成条件：错误判定不平复、不发奖；正确判定平复并按存档中的奖励入账。"""
    kind = ("cache", "log", "process")[kind_index]
    spawned = spawn_and_enter(game_page, game_url, kind_index)
    active = spawned["anomaly"]["active"]
    screen = game_page.get_by_role("region", name="异常信号", exact=True)
    expect(screen.get_by_role("heading", name=KIND_NAMES[kind_index], exact=True)).to_be_visible()
    assert screen.get_by_role("group").count() >= 1
    assert screen.get_by_role("radio").count() + screen.get_by_role("checkbox").count() >= 6
    assert "模拟" in screen.inner_text()
    game_page.screenshot(path=f"test-results/t06-anomaly-{kind}.png", full_page=True)

    SOLVERS[kind](game_page, wrong=True)
    expect(screen.get_by_role("alert")).to_be_visible()
    assert read_archive(game_page)["anomaly"]["active"]["id"] == active["id"]
    assert read_archive(game_page)["coins"] == spawned["coins"]

    SOLVERS[kind](game_page)
    expect(screen.get_by_role("status")).to_contain_text("异常已平复")
    expect(screen).to_contain_text(f"金币 +{active['reward']['amount']}")
    settled = read_archive(game_page)
    assert settled["anomaly"]["active"] is None
    assert settled["anomaly"]["completed"] == [active["id"]]
    assert settled["coins"] == spawned["coins"] + active["reward"]["amount"]
    assert settled["dropMisses"] == spawned["dropMisses"]

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(anomaly_entry(game_page)).to_have_count(0)


def item_seed(family: str) -> int:
    """奖励类型落入 30% 道具分支；随后的类型随机数落在指定品类区间（规格权重表）。"""
    return seed_for(
        (CHANCE["replay"], 1.0), (0.0, SPAWN_CHANCE), (0.0, 1.0), (0.0, 1.0), (COIN_SHARE, 1.0), (0.0, 1.0),
        family_bounds(family),
    )


def inventory_total(archive: dict) -> int:
    return sum(
        sum(grade.values()) if isinstance(grade, dict) else grade
        for grade in archive["inventory"].values()
    )


def test_item_reward_goes_through_grant_item_reroll_and_pending_without_minting_coins(game_page: Page, game_url: str) -> None:
    """30% 道具分支经统一掉落接缝：有空间入库存；品类满时按剩余权重重抽；全满时进入待领取列表，始终不转金币。"""
    archive = completed_normal_archive(game_page, game_url)
    start_seeded_terminal_trial(game_page, archive)
    import_fixed_rng_and_resume(game_page, item_seed("clue"))
    answer_trial(game_page, answer_key(), correct_answers=6)
    spawned = read_archive(game_page)
    assert spawned["anomaly"]["active"]["reward"] == {"type": "item"}
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    anomaly_entry(game_page).click()
    SOLVERS[spawned["anomaly"]["active"]["kind"]](game_page)

    screen = game_page.get_by_role("region", name="异常信号", exact=True)
    expect(screen.get_by_role("group", name="异常奖励", exact=True)).to_contain_text("获得道具：线索卡")
    expect(screen).to_contain_text("已放入库存")
    settled = read_archive(game_page)
    assert settled["inventory"]["clue"] == 1
    assert inventory_total(settled) == 1
    assert settled["coins"] == spawned["coins"]
    assert settled["pendingDrops"] == []
    assert settled["doubleCorePending"] is True
    assert settled["dropMisses"] == spawned["dropMisses"]

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"]["clue"] = 9
    start_seeded_terminal_trial(game_page, archive)
    import_fixed_rng_and_resume(game_page, item_seed("clue"))
    answer_trial(game_page, answer_key(), correct_answers=6)
    spawned = read_archive(game_page)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    anomaly_entry(game_page).click()
    SOLVERS[spawned["anomaly"]["active"]["kind"]](game_page)

    screen = game_page.get_by_role("region", name="异常信号", exact=True)
    expect(screen).to_contain_text("已重抽")
    settled = read_archive(game_page)
    assert settled["inventory"]["clue"] == 9
    assert inventory_total(settled) == 10
    assert settled["coins"] == spawned["coins"]
    assert settled["pendingDrops"] == []

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    archive = completed_normal_archive(game_page, game_url)
    archive["inventory"] = {"clue": 9, "timeChip": {"I": 9, "II": 0, "III": 0}, "solution": {"I": 9, "II": 0, "III": 0}, "doubleCore": 9, "starboost": 9}
    start_seeded_terminal_trial(game_page, archive)
    import_fixed_rng_and_resume(game_page, item_seed("clue"))
    answer_trial(game_page, answer_key(), correct_answers=6)
    spawned = read_archive(game_page)
    anomaly_id = spawned["anomaly"]["active"]["id"]
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    anomaly_entry(game_page).click()
    SOLVERS[spawned["anomaly"]["active"]["kind"]](game_page)

    screen = game_page.get_by_role("region", name="异常信号", exact=True)
    expect(screen).to_contain_text("进入待领取列表")
    settled = read_archive(game_page)
    assert inventory_total(settled) == 45
    assert settled["coins"] == spawned["coins"]
    assert [entry["id"] for entry in settled["pendingDrops"]] == ["pending-anomaly-" + anomaly_id]
    assert settled["pendingDrops"][0]["attemptId"] == "anomaly-" + anomaly_id
    assert settled["pendingDrops"][0]["family"] == "clue"


def test_anomaly_pending_item_coexists_with_a_pending_trial_drop_across_export_import(game_page: Page, game_url: str) -> None:
    """库存全满时，试炼首通掉落与异常道具奖励都进入待领取；两者 id 命名空间独立，档案导出导入仍通过校验。"""
    full_inventory = {"clue": 9, "timeChip": {"I": 9, "II": 0, "III": 0}, "solution": {"I": 9, "II": 0, "III": 0}, "doubleCore": 9, "starboost": 9}
    archive = completed_normal_archive(game_page, game_url)
    # 首次完成主线试炼必掉一件：线索卡已满且无其他未满品类 → 进入待领取。
    archive["best"]["attempts"] = 0
    archive["levels"]["terminal-rift"]["best"]["attempts"] = 0
    archive["settledAttempts"] = []
    archive["levels"]["terminal-rift"]["settledAttempts"] = []
    archive["inventory"] = full_inventory
    start_seeded_terminal_trial(game_page, archive)
    import_fixed_rng_and_resume(game_page, seed_for(family_bounds("clue"), (0.0, SPAWN_CHANCE), (0.0, 1.0), (0.0, 1.0), (COIN_SHARE, 1.0), (0.0, 1.0), family_bounds("clue")))
    answer_trial(game_page, answer_key(), correct_answers=6)

    spawned = read_archive(game_page)
    trial_pending = [entry for entry in spawned["pendingDrops"] if entry["attemptId"].startswith("try-")]
    assert len(trial_pending) == 1 and trial_pending[0]["family"] == "clue"
    active = spawned["anomaly"]["active"]
    assert active["reward"] == {"type": "item"}
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    anomaly_entry(game_page).click()
    SOLVERS[active["kind"]](game_page)
    expect(game_page.get_by_role("region", name="异常信号", exact=True)).to_contain_text("进入待领取列表")

    settled = read_archive(game_page)
    ids = [entry["id"] for entry in settled["pendingDrops"]]
    assert len(ids) == 2 and len(set(ids)) == 2
    assert "pending-anomaly-" + active["id"] in ids
    assert any(entry["id"].startswith("pending-try-") for entry in settled["pendingDrops"])
    assert settled["coins"] == spawned["coins"]
    assert inventory_total(settled) == 45

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    exported = export_archive(game_page)
    assert exported["pendingDrops"] == settled["pendingDrops"]
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    import_archive_and_continue(game_page, exported)
    roundtrip = read_archive(game_page)
    assert roundtrip["pendingDrops"] == settled["pendingDrops"]
    assert roundtrip["anomaly"] == settled["anomaly"]
    game_page.get_by_role("button", name="补给站", exact=True).click()
    expect(game_page.get_by_role("region", name="补给站", exact=True)).to_contain_text("库存已满，需先腾出空间")
    assert settled["pendingDrops"][0]["family"] == "clue"


def export_archive(page: Page) -> dict:
    page.get_by_role("button", name="冒险档案", exact=True).click()
    with page.expect_download() as download_info:
        page.get_by_role("button", name="导出冒险档案", exact=True).click()
    with open(download_info.value.path(), encoding="utf-8") as handle:
        return json.load(handle)


def import_exported(page: Page, payload: dict) -> None:
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "t06-roundtrip.json",
        "mimeType": "application/json",
        "buffer": json.dumps(payload).encode(),
    })


def test_completion_is_idempotent_across_double_click_reload_and_export_import(game_page: Page, game_url: str) -> None:
    """重复点击、刷新、导出导入都不能重复领取；活动中的异常随档案往返后仍可平复一次。"""
    spawned = spawn_and_enter(game_page, game_url, kind_index=0)
    active = spawned["anomaly"]["active"]
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    exported_active = export_archive(game_page)
    assert exported_active["anomaly"]["active"] == active
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    anomaly_entry(game_page).click()

    solve_cache(game_page, wrong=True)
    boxes = game_page.get_by_role("checkbox")
    for index in range(boxes.count()):
        key = boxes.nth(index).get_attribute("aria-label").replace("清除缓存 ", "")
        tick = int(re.search(r"到期 tick (\d+)", boxes.nth(index).locator("xpath=..").inner_text()).group(1))
        boxes.nth(index).set_checked(key.startswith("user:12:") or tick <= 960)
    game_page.get_by_role("button", name="清除所选缓存", exact=True).evaluate("button => { button.click(); button.click(); }")
    screen = game_page.get_by_role("region", name="异常信号", exact=True)
    expect(screen.get_by_role("status")).to_contain_text("异常已平复")
    once = read_archive(game_page)
    assert once["coins"] == spawned["coins"] + active["reward"]["amount"]
    assert once["anomaly"]["completed"] == [active["id"]]

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(anomaly_entry(game_page)).to_have_count(0)
    assert read_archive(game_page)["coins"] == once["coins"]

    exported_done = export_archive(game_page)
    assert exported_done["anomaly"] == {"active": None, "completed": [active["id"]], "counter": 1}
    import_exported(game_page, exported_done)
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(game_page.get_by_role("status")).to_contain_text("导入完成")
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(anomaly_entry(game_page)).to_have_count(0)
    assert read_archive(game_page)["coins"] == once["coins"]

    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    import_exported(game_page, exported_active)
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(game_page.get_by_role("status")).to_contain_text("导入完成")
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    anomaly_entry(game_page).click()
    solve_cache(game_page)
    expect(screen.get_by_role("status")).to_contain_text("异常已平复")
    replayed = read_archive(game_page)
    assert replayed["anomaly"]["completed"] == [active["id"]]
    assert replayed["coins"] == exported_active["coins"] + active["reward"]["amount"]


def test_rift_completion_spawns_but_abandoned_or_interrupted_rift_does_not(game_page: Page, game_url: str) -> None:
    """完成裂隙同样走 30% 判定并记录来源；放弃或信号中断的裂隙没有真正结算，不生成异常。"""
    game_page.clock.install(time="2026-01-01T00:00:00Z")
    archive = completed_normal_archive(game_page, game_url)
    start_rift_with_fixed_rng(game_page, archive, seed_for((CHANCE["rift"], 1.0), (0.0, SPAWN_CHANCE), (0.0, 1.0), (0.0, 1.0), (0.0, COIN_SHARE)))
    answer_current_rift(game_page, answer_key())
    settled_rift(game_page)
    spawned = read_archive(game_page)
    assert spawned["anomaly"]["active"]["source"] == "rift"
    assert spawned["anomaly"]["active"]["reward"]["type"] == "coins"
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(anomaly_entry(game_page)).to_be_visible()

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    archive = completed_normal_archive(game_page, game_url)
    start_rift_with_fixed_rng(game_page, archive, seed_for((0.0, CHANCE["rift"]), family_bounds("clue")))
    choose_answer(game_page, answer_key())
    game_page.get_by_role("button", name="放弃裂隙", exact=True).click()
    game_page.get_by_role("button", name="确认放弃裂隙", exact=True).click()
    expect(game_page.get_by_role("region", name="裂隙结算", exact=True)).to_contain_text("已放弃")
    abandoned = read_archive(game_page)
    assert abandoned["anomaly"] == {"active": None, "completed": [], "counter": 0}
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(anomaly_entry(game_page)).to_have_count(0)

    # 信号中断（超时且未答满）同样没有结算成果：不掷异常判定，异常段落保持为空，地图没有入口。
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    archive = completed_normal_archive(game_page, game_url)
    start_rift_with_fixed_rng(game_page, archive, seed_for((0.0, CHANCE["rift"]), (0.0, SPAWN_CHANCE)))
    answer_current_rift(game_page, answer_key(), count=5)
    game_page.clock.run_for(120_000)
    expect(game_page.get_by_role("region", name="裂隙结算", exact=True)).to_contain_text("信号中断")
    interrupted = read_archive(game_page)
    assert interrupted["anomaly"] == {"active": None, "completed": [], "counter": 0}
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(anomaly_entry(game_page)).to_have_count(0)


@pytest.mark.parametrize("corruption", ["completed-id-reactivated", "unknown-kind", "coin-out-of-range", "unknown-level"])
def test_import_rejects_inconsistent_anomaly_records_without_touching_progress(game_page: Page, game_url: str, corruption: str) -> None:
    """导入校验：事件 ID 重复激活、未知类型、越界金币与未知区域都被拒绝，现有进度不变。"""
    archive = completed_normal_archive(game_page, game_url)
    archive["anomaly"] = {"active": {"id": "anm-1-k2", "kind": "cache", "levelId": "zero-gate", "source": "trial", "seed": 7, "reward": {"type": "coins", "amount": 20}}, "completed": [], "counter": 1}
    if corruption == "completed-id-reactivated":
        archive["anomaly"]["completed"] = ["anm-1-k2"]
    elif corruption == "unknown-kind":
        archive["anomaly"]["active"]["kind"] = "meteor"
    elif corruption == "coin-out-of-range":
        archive["anomaly"]["active"]["reward"]["amount"] = 31
    else:
        archive["anomaly"]["active"]["levelId"] = "atlantis"
    before = read_archive(game_page)
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    import_exported(game_page, archive)
    expect(game_page.get_by_role("alert")).to_contain_text("未修改当前进度")
    assert read_archive(game_page) == before
    expect(game_page.get_by_role("button", name="确认导入并替换", exact=True)).to_have_count(0)


def test_active_anomaly_does_not_change_continue_expedition_draft_priority(game_page: Page, game_url: str) -> None:
    """异常信号只是地图入口：有未交卷草稿时「继续远征」仍回到试炼，而不是异常或其它面板。"""
    archive = completed_normal_archive(game_page, game_url)
    start_seeded_terminal_trial(game_page, archive)
    import_fixed_rng_and_resume(game_page, spawn_seed())
    answer_trial(game_page, answer_key(), correct_answers=6)
    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    choose_answer(game_page, answer_key())
    assert read_archive(game_page)["levels"]["terminal-rift"]["draft"] is not None

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("region", name="终端裂谷试炼", exact=True)).to_be_visible()
    expect(game_page.get_by_role("region", name="异常信号", exact=True)).to_have_count(0)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(anomaly_entry(game_page)).to_be_visible()
