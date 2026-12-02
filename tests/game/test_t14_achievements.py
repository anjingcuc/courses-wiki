"""T14：荣耀殿堂与 16 项成就的真实构建产物浏览器验收。

成就只能由真实远征行为触发；测试沿用既有接缝——真实 UI 操作 + 浏览器存档作为前置准备，
不调用任何游戏内部接口。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import Locator, Page, expect

from test_t01_expedition import answer_key, choose_answer, start_trial_from_fresh_game
from test_t02_economy import answer_trial, browse_all_intel_pages, read_archive, write_archive
import test_t05_drop as t05
import test_t06_anomaly as t06
import test_t11_labs as t11
import test_t12_labs as t12
import test_t13_analysis_labs as t13
from test_t04_rift import answer_current_rift
from test_t07_dawn_expansion import complete_with_one_star, open_fresh_map
from test_t08_system_expansion import completed_level_state
from test_t09_boot_tower_expansion import seed_completed_mainline
from test_t10_abyss_archive import ALL_MAINLINE, PREDECESSORS, abyss_answer_key


pytestmark = pytest.mark.game


ARCHIVE_KEY = "zhiyu-watch:archive:v1"
HALL = "荣耀殿堂"

PUBLIC_ACHIEVEMENTS = (
    ("first-decipher", "初次破译", "入门 · 30 金币"),
    ("terminal-awakening", "终端觉醒", "入门 · 30 金币"),
    ("domain-watcher", "智域守望者", "长期掌握 · 80 金币"),
    ("spark-first", "星火初燃", "入门 · 30 金币"),
    ("perfect-sync", "完美同步", "阶段 · 50 金币"),
    ("pure-protocol", "纯净协议", "入门 · 30 金币"),
    ("stars-aligned", "群星归位", "长期掌握 · 80 金币"),
    ("rift-walker", "裂隙行者", "阶段 · 50 金币"),
    ("file-examiner", "文件鉴伪师", "实验 · 50 金币"),
    ("pipeline-tuner", "管线调律师", "实验 · 50 金币"),
    ("mirror-guardian", "镜像守护者", "实验 · 50 金币"),
    ("sample-analyst", "样本剖析师", "实验 · 50 金币"),
)
HIDDEN_ACHIEVEMENTS = (
    ("process-hunter", "进程猎手"),
    ("anomaly-hunter", "异常猎手"),
    ("old-world-echo", "旧世回声"),
    ("stardust-secret", "星尘秘闻"),
)


def hall_entry(page: Page) -> Locator:
    return page.get_by_role("button", name=re.compile("^荣耀殿堂"))


def open_hall(page: Page) -> Locator:
    hall_entry(page).click()
    hall = page.get_by_role("region", name=HALL, exact=True)
    expect(hall).to_be_visible()
    return hall


def card(page: Page, achievement_id: str) -> Locator:
    return page.locator(f"[data-achievement-id='{achievement_id}']")


def overlaps(a: dict, b: dict) -> bool:
    return (
        a["x"] < b["x"] + b["width"] and b["x"] < a["x"] + a["width"]
        and a["y"] < b["y"] + b["height"] and b["y"] < a["y"] + a["height"]
    )


def test_hall_lists_sixteen_achievements_with_public_progress_and_hidden_suspense(game_page: Page, game_url: str) -> None:
    """荣耀殿堂从地图顶栏可达且不被详情面板遮挡；新远征 16 项全部锁定：公开成就显示进度与奖励层级，隐藏成就只留悬念。"""
    open_fresh_map(game_page, game_url)
    entry = hall_entry(game_page)
    expect(entry).to_be_visible()
    expect(entry).to_have_accessible_name("荣耀殿堂")

    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        game_page.get_by_role("button", name="终端裂谷", exact=True).click()
        panel = game_page.get_by_role("complementary", name="节点详情", exact=True)
        panel_box = panel.bounding_box()
        entry_box = entry.bounding_box()
        assert panel_box is not None and entry_box is not None
        assert not overlaps(entry_box, panel_box), f"详情面板盖住了荣耀殿堂入口（{width}×{height}）"
        assert entry_box["x"] >= 0 and entry_box["x"] + entry_box["width"] <= width
    game_page.set_viewport_size({"width": 1366, "height": 768})

    hall = open_hall(game_page)
    expect(hall.get_by_role("heading", name=HALL, exact=True)).to_be_visible()
    expect(hall.locator(".zg-achievement")).to_have_count(16)
    expect(hall.locator("[data-achievement-visibility='public']")).to_have_count(12)
    expect(hall.locator("[data-achievement-visibility='hidden']")).to_have_count(4)
    expect(hall.locator("[data-achievement-state='locked']")).to_have_count(16)
    expect(hall).to_contain_text("已解锁 0 / 16")
    expect(hall).to_contain_text("待领取 0 项")

    for achievement_id, name, reward in PUBLIC_ACHIEVEMENTS:
        public_card = card(game_page, achievement_id)
        expect(public_card).to_contain_text(name)
        expect(public_card).to_contain_text(reward)
        expect(public_card.get_by_role("button")).to_have_count(0)
    expect(card(game_page, "domain-watcher")).to_contain_text("0 / 10")
    expect(card(game_page, "stars-aligned")).to_contain_text("0 / 10")
    expect(card(game_page, "rift-walker")).to_contain_text("0 / 5")
    expect(card(game_page, "file-examiner")).to_contain_text("0 / 3")

    for achievement_id, name in HIDDEN_ACHIEVEMENTS:
        hidden_card = card(game_page, achievement_id)
        expect(hidden_card).to_contain_text("？？？")
        text = hidden_card.inner_text()
        for leaked in (name, "星尘", "地图", "侦查站", "实验室", "异常信号", "旧世界档案"):
            assert leaked not in text, f"隐藏成就 {achievement_id} 在解锁前泄露了「{leaked}」"
        expect(hidden_card.get_by_role("button")).to_have_count(0)
        expect(hidden_card.locator(".zg-achievement-progress")).to_have_count(0)

    # 公开成就是规格局限：没有重复答题、签到、在线时长或抽卡类条件。
    hall_text = hall.inner_text()
    for forbidden in ("签到", "在线时长", "抽卡", "答题次数", "每日"):
        assert forbidden not in hall_text

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()

# ---------- 公共工具 ----------


def reload_and_continue(page: Page) -> None:
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def archive_screen(page: Page) -> Locator:
    page.get_by_role("button", name="冒险档案", exact=True).click()
    screen = page.get_by_role("region", name="冒险档案", exact=True)
    expect(screen).to_be_visible()
    return screen


def export_archive(page: Page) -> bytes:
    with page.expect_download() as download_info:
        page.get_by_role("button", name="导出冒险档案", exact=True).click()
    return Path(download_info.value.path()).read_bytes()


def new_expedition_then_import(page: Page, payload: bytes, name: str) -> None:
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="新的远征", exact=True).click()
    page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    expect(page.get_by_role("button", name="开始游戏", exact=True)).to_be_visible()
    page.get_by_role("button", name="冒险档案", exact=True).click()
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": name, "mimeType": "application/json", "buffer": payload,
    })
    page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(page.get_by_role("status")).to_contain_text("导入完成")


def use_clue_card(page: Page) -> None:
    page.get_by_role("button", name=re.compile("^使用线索卡")).click()
    expect(page.get_by_role("note", name="原理提示", exact=True)).to_be_visible()


def notice(screen: Locator) -> Locator:
    return screen.locator(".zg-achievement-notice")


# ---------- 入门成就：初次破译 / 终端觉醒 ----------


def test_first_decipher_unlocks_on_real_intel_completion_and_pays_exactly_once(game_page: Page, game_url: str) -> None:
    """完成破译任一情报站即解锁初次破译：徽章与称号立刻生效，30 金币只在荣耀殿堂领取一次；刷新、重复破译、导出导入都不重复入账。"""
    open_fresh_map(game_page, game_url)
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="进入情报站", exact=True).click()
    intel = game_page.get_by_role("region", name="终端裂谷情报站", exact=True)
    browse_all_intel_pages(game_page)
    game_page.get_by_role("button", name="完成破译", exact=True).click()

    expect(notice(intel)).to_contain_text("成就解锁：初次破译（称号「破译新手」· 30 金币）")
    archive = read_archive(game_page)
    assert archive["achievements"] == {"unlocked": ["first-decipher"], "claimed": []}
    assert archive["coins"] == 20, "解锁本身不发金币，情报首通 20 金币保持原样"

    # 重复行为：再次进入已破译的情报站不会再次解锁或入账。
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(hall_entry(game_page)).to_have_accessible_name("荣耀殿堂 · 1 项待领取")
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="进入情报站", exact=True).click()
    expect(game_page.get_by_role("button", name="已完成破译", exact=True)).to_be_disabled()
    assert read_archive(game_page)["achievements"]["unlocked"] == ["first-decipher"]
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    hall = open_hall(game_page)
    first = card(game_page, "first-decipher")
    expect(first).to_have_attribute("data-achievement-state", "unlocked")
    expect(first).to_contain_text("称号「破译新手」")
    expect(hall).to_contain_text("已解锁 1 / 16 · 待领取 1 项")
    expect(hall).to_contain_text("当前称号「破译新手」")
    expect(card(game_page, "terminal-awakening")).to_have_attribute("data-achievement-state", "locked")
    expect(card(game_page, "first-decipher").get_by_role("button", name="领取 初次破译 · 30 金币", exact=True)).to_be_enabled()

    # 双击领取只入账一次。
    game_page.get_by_role("button", name="领取 初次破译 · 30 金币", exact=True).evaluate("button => { button.click(); button.click(); }")
    hall = game_page.get_by_role("region", name="荣耀殿堂", exact=True)
    expect(hall.get_by_role("status")).to_contain_text("已领取：初次破译 +30 金币")
    archive = read_archive(game_page)
    assert archive["coins"] == 50
    assert archive["achievements"] == {"unlocked": ["first-decipher"], "claimed": ["first-decipher"]}
    first = card(game_page, "first-decipher")
    expect(first).to_have_attribute("data-achievement-state", "claimed")
    expect(first).to_contain_text("已领取 30 金币")
    expect(first.get_by_role("button")).to_have_count(0)
    expect(hall).to_contain_text("已解锁 1 / 16 · 待领取 0 项")

    # 冒险档案与殿堂一致。
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    expect(game_page.get_by_role("button", name="荣耀殿堂", exact=True)).to_be_visible()
    records = archive_screen(game_page)
    expect(records).to_contain_text("成就：已解锁 1 / 16 · 待领取 0 项 · 已领取 1 项 · 称号「破译新手」")

    # 刷新后仍为已领取；导出再导入也不会重新发放。
    reload_and_continue(game_page)
    open_hall(game_page)
    expect(card(game_page, "first-decipher")).to_have_attribute("data-achievement-state", "claimed")
    assert read_archive(game_page)["coins"] == 50
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    archive_screen(game_page)
    exported = export_archive(game_page)
    assert json.loads(exported)["achievements"] == {"unlocked": ["first-decipher"], "claimed": ["first-decipher"]}
    new_expedition_then_import(game_page, exported, "t14-first-decipher.json")
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(hall_entry(game_page)).to_have_accessible_name("荣耀殿堂")
    open_hall(game_page)
    expect(card(game_page, "first-decipher")).to_have_attribute("data-achievement-state", "claimed")
    expect(card(game_page, "first-decipher").get_by_role("button")).to_have_count(0)
    assert read_archive(game_page)["coins"] == 50


def test_terminal_awakening_unlocks_from_the_first_real_trial(game_page: Page, game_url: str) -> None:
    """完成终端裂谷试炼（任意星级）即解锁终端觉醒；结算页给出提示，金币仍按试炼规则入账。"""
    start_trial_from_fresh_game(game_page, game_url)
    answer_trial(game_page, answer_key(), correct_answers=6)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(notice(result)).to_contain_text("成就解锁：终端觉醒（称号「终端守望者」· 30 金币）")
    archive = read_archive(game_page)
    assert archive["achievements"] == {"unlocked": ["terminal-awakening"], "claimed": []}
    assert archive["coins"] == 50, "试炼金币 50 不含成就奖励"
    expect(card(game_page, "domain-watcher")).to_have_count(0)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_hall(game_page)
    expect(card(game_page, "terminal-awakening")).to_have_attribute("data-achievement-state", "unlocked")
    expect(card(game_page, "domain-watcher")).to_contain_text("主线试炼 1 / 10")
    expect(card(game_page, "spark-first")).to_contain_text("原始 3 星关卡 0 / 11")
    expect(card(game_page, "pure-protocol")).to_contain_text("无协助原始 3 星关卡 0 / 11")
    game_page.get_by_role("button", name="领取 终端觉醒 · 30 金币", exact=True).click()
    assert read_archive(game_page)["coins"] == 80


# ---------- 原始 3 星 / 完美 / 无协助 3 星 三条状态轴 ----------


def test_spark_perfect_and_pure_protocol_distinguish_assisted_and_unassisted_three_stars(game_page: Page, game_url: str) -> None:
    """协助通关的 10 / 10 只触发星火初燃；无协助 10 / 10 才触发完美同步与纯净协议。"""
    start_trial_from_fresh_game(game_page, game_url)
    # 通过公开浏览器存档给一张线索卡；使用线索卡仍走真实 UI。
    archive = read_archive(game_page)
    archive["inventory"]["clue"] = 1
    write_archive(game_page, archive)
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()

    use_clue_card(game_page)
    answers = answer_key()
    for position in range(1, 11):
        choose_answer(game_page, answers)
        if position < 10:
            game_page.get_by_role("button", name="下一题", exact=True).click()
        else:
            game_page.get_by_role("button", name="提交试炼", exact=True).click()
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_contain_text("协助通关")
    expect(result.get_by_text("完美通关", exact=True)).to_have_count(0)
    expect(notice(result)).to_contain_text("成就解锁：终端觉醒")
    expect(notice(result)).to_contain_text("星火初燃")
    expect(notice(result)).not_to_contain_text("完美同步")
    expect(notice(result)).not_to_contain_text("纯净协议")
    archive = read_archive(game_page)
    assert set(archive["achievements"]["unlocked"]) == {"terminal-awakening", "spark-first"}
    best = archive["levels"]["terminal-rift"]["best"]
    assert best["stars"] == 3 and best["assisted"] is True and best["unassistedStars"] == 0 and best["perfect"] is False

    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    answer_trial(game_page, answers, correct_answers=10)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result.get_by_text("完美通关", exact=True)).to_have_count(1)
    expect(notice(result)).to_contain_text("成就解锁：完美同步（称号「同步大师」· 50 金币）、纯净协议（称号「纯净协议者」· 30 金币）")
    archive = read_archive(game_page)
    assert set(archive["achievements"]["unlocked"]) == {"terminal-awakening", "spark-first", "perfect-sync", "pure-protocol"}
    assert archive["achievements"]["claimed"] == []
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(hall_entry(game_page)).to_have_accessible_name("荣耀殿堂 · 4 项待领取")
    open_hall(game_page)
    for achievement_id in ("terminal-awakening", "spark-first", "perfect-sync", "pure-protocol"):
        expect(card(game_page, achievement_id)).to_have_attribute("data-achievement-state", "unlocked")
    expect(card(game_page, "perfect-sync")).to_contain_text("阶段 · 50 金币")


# ---------- 长期掌握：智域守望者 / 群星归位 ----------


def test_domain_watcher_unlocks_from_the_last_mainline_trial_and_old_world_echo_from_viewing_the_archive(game_page: Page, game_url: str) -> None:
    """九处主线已有记录时完成最后一处试炼即解锁智域守望者；随后查阅旧世界档案解锁隐藏成就旧世回声。"""
    seed_completed_mainline(game_page, game_url, PREDECESSORS + ("plague-zone",))
    expect(hall_entry(game_page)).to_have_accessible_name("荣耀殿堂 · 1 项待领取")
    game_page.get_by_role("button", name="猎手核心", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(game_page.get_by_role("region", name="猎手核心试炼", exact=True)).to_be_visible()
    answers, _ = abyss_answer_key("hunter-core")
    complete_with_one_star(game_page, answers)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(notice(result)).to_contain_text("成就解锁：智域守望者（称号「智域守望者」· 80 金币）")
    archive = read_archive(game_page)
    assert set(archive["achievements"]["unlocked"]) == {"terminal-awakening", "domain-watcher"}
    assert archive["achievements"]["claimed"] == []
    assert archive["legacyArchive"] == {"viewed": False}

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.locator("[data-level-id='old-world-archive']").click()
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details.locator("button")).to_have_count(1)
    details.get_by_role("button", name="查阅旧世界档案", exact=True).click()
    archive_view = game_page.get_by_role("region", name="旧世界档案", exact=True)
    expect(notice(archive_view)).to_contain_text("成就解锁：旧世回声（称号「旧世回声」· 50 金币）")
    archive = read_archive(game_page)
    assert archive["legacyArchive"] == {"viewed": True}
    assert set(archive["achievements"]["unlocked"]) == {"terminal-awakening", "domain-watcher", "old-world-echo"}

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_hall(game_page)
    echo = card(game_page, "old-world-echo")
    expect(echo).to_have_attribute("data-achievement-visibility", "hidden")
    expect(echo).to_have_attribute("data-achievement-state", "unlocked")
    expect(echo).to_contain_text("旧世回声")
    expect(echo).to_contain_text("解锁并查看旧世界档案")
    expect(echo).to_contain_text("称号「旧世回声」")
    expect(echo).to_contain_text("隐藏成就 · 阶段 · 50 金币")
    expect(card(game_page, "stardust-secret")).to_contain_text("？？？")
    echo.get_by_role("button", name="领取 旧世回声 · 50 金币", exact=True).click()
    game_page.get_by_role("button", name="领取 智域守望者 · 80 金币", exact=True).click()
    archive = read_archive(game_page)
    assert archive["achievements"]["claimed"] == ["old-world-echo", "domain-watcher"]
    assert archive["achievements"]["unlocked"] == ["terminal-awakening", "domain-watcher", "old-world-echo"]
    # 再次查阅档案不重复解锁。
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.locator("[data-level-id='old-world-archive']").click()
    game_page.get_by_role("button", name="查阅旧世界档案", exact=True).click()
    expect(game_page.get_by_role("region", name="旧世界档案", exact=True)).to_be_visible()
    assert read_archive(game_page)["achievements"]["unlocked"].count("old-world-echo") == 1


def boosted_two_star_state() -> dict:
    """原始 2 星且已道具补星：地图展示 3 星，原始与无协助记录仍是 2 星。"""
    state = completed_level_state(7)
    state["best"].update({"stars": 2, "unassistedStars": 2, "displayStars": 3, "starBoosted": True, "assisted": False})
    return state


def two_star_state() -> dict:
    """原始 2 星、尚未补星：满足加星卡使用条件。"""
    state = completed_level_state(7)
    state["best"].update({"stars": 2, "unassistedStars": 2, "displayStars": 2, "starBoosted": False, "assisted": False})
    return state


def test_stars_aligned_counts_starboost_while_spark_and_pure_protocol_require_original_three_stars(game_page: Page, game_url: str) -> None:
    """九处补星关卡计入群星归位进度，却不能触发星火初燃或纯净协议；真实补星与真实原始 3 星分别解锁对应成就。"""
    open_fresh_map(game_page, game_url)
    archive = read_archive(game_page)
    for level_id in ALL_MAINLINE[1:]:
        archive["levels"][level_id] = boosted_two_star_state()
    archive["levels"]["terminal-rift"] = two_star_state()
    archive["levelId"] = ALL_MAINLINE[-1]
    archive["best"] = archive["levels"][ALL_MAINLINE[1]]["best"]
    archive["settledAttempts"] = archive["levels"][ALL_MAINLINE[1]]["settledAttempts"]
    archive["inventory"]["starboost"] = 1
    write_archive(game_page, archive)
    reload_and_continue(game_page)
    expect(game_page.locator("[data-level-id='zero-gate']")).to_have_attribute("data-state", "mastered")

    # 旧档案接入了 9 处展示 3 星与 10 处主线通关：终端觉醒与智域守望者随读取被识别，但补星不是原始 3 星。
    expect(hall_entry(game_page)).to_have_accessible_name("荣耀殿堂 · 2 项待领取")
    open_hall(game_page)
    expect(card(game_page, "stars-aligned")).to_contain_text("地图展示 3 星主线 9 / 10")
    expect(card(game_page, "stars-aligned")).to_have_attribute("data-achievement-state", "locked")
    expect(card(game_page, "spark-first")).to_contain_text("原始 3 星关卡 0 / 11")
    expect(card(game_page, "spark-first")).to_have_attribute("data-achievement-state", "locked")
    expect(card(game_page, "pure-protocol")).to_contain_text("无协助原始 3 星关卡 0 / 11")
    expect(card(game_page, "pure-protocol")).to_have_attribute("data-achievement-state", "locked")
    assert set(read_archive(game_page)["achievements"]["unlocked"]) == {"terminal-awakening", "domain-watcher"}
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    # 真实补星：第十处展示 3 星 → 群星归位；原始 3 星类成就仍不动。
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details).to_contain_text("原始 2 星")
    details.get_by_role("button", name="使用加星卡补至 3 星（持有 1）", exact=True).click()
    game_page.get_by_role("button", name="确认使用加星卡", exact=True).click()
    world = game_page.get_by_role("region", name="世界地图", exact=True)
    expect(notice(world)).to_contain_text("成就解锁：群星归位（称号「群星归位者」· 80 金币）")
    archive = read_archive(game_page)
    assert "stars-aligned" in archive["achievements"]["unlocked"]
    assert "spark-first" not in archive["achievements"]["unlocked"]
    assert "pure-protocol" not in archive["achievements"]["unlocked"]
    open_hall(game_page)
    expect(card(game_page, "stars-aligned")).to_have_attribute("data-achievement-state", "unlocked")
    expect(card(game_page, "spark-first")).to_have_attribute("data-achievement-state", "locked")

    # 真实原始 3 星（无协助 9 / 10）才触发星火初燃与纯净协议。
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(game_page, answer_key(), correct_answers=9)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(notice(result)).to_contain_text("星火初燃")
    expect(notice(result)).to_contain_text("纯净协议")
    archive = read_archive(game_page)
    assert {"stars-aligned", "spark-first", "pure-protocol"} <= set(archive["achievements"]["unlocked"])
    assert "perfect-sync" not in archive["achievements"]["unlocked"]


# ---------- 裂隙行者 ----------


def test_rift_walker_unlocks_on_the_fifth_real_rift_completion(game_page: Page, game_url: str) -> None:
    """四处裂隙已有记录时，通过真实 UI 完成第五处裂隙即解锁裂隙行者；裂隙本身仍不发金币。"""
    open_fresh_map(game_page, game_url)
    archive = read_archive(game_page)
    for level_id in ("zero-gate", "core-district", "data-repair", "pipeline-foundry"):
        archive["levels"][level_id] = completed_level_state(6)
        archive["levels"][level_id]["rift"] = {"completed": True, "completions": 1, "attempts": 1, "bestCorrect": 6}
    archive["levels"]["terminal-rift"] = completed_level_state(6)
    write_archive(game_page, archive)
    reload_and_continue(game_page)
    open_hall(game_page)
    expect(card(game_page, "rift-walker")).to_contain_text("已完成裂隙的主线 4 / 5")
    expect(card(game_page, "rift-walker")).to_have_attribute("data-achievement-state", "locked")
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="进入裂隙模式", exact=True).click()
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    expect(game_page.get_by_role("status", name="裂隙倒计时", exact=True)).to_be_visible()
    answer_current_rift(game_page, answer_key())
    game_page.get_by_role("button", name="提交裂隙", exact=True).click()
    result = game_page.get_by_role("region", name="裂隙结算", exact=True)
    expect(result).to_contain_text("裂隙完成")
    expect(notice(result)).to_contain_text("成就解锁：裂隙行者（称号「裂隙行者」· 50 金币）")
    archive = read_archive(game_page)
    assert archive["levels"]["terminal-rift"]["rift"]["completed"] is True
    assert "rift-walker" in archive["achievements"]["unlocked"]
    assert archive["achievements"]["claimed"] == []
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_hall(game_page)
    expect(card(game_page, "rift-walker")).to_contain_text("已完成裂隙的主线 5 / 5")
    game_page.get_by_role("button", name="领取 裂隙行者 · 50 金币", exact=True).click()
    assert read_archive(game_page)["achievements"]["claimed"] == ["rift-walker"]

# ---------- 实验成就：五个实验室全部经真实 UI 完成 ----------


def open_hub(page: Page) -> Locator:
    page.get_by_role("button", name="实验室", exact=True).click()
    hub = page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub).to_be_visible()
    return hub


def back_to_hall_from_hub(page: Page) -> None:
    page.get_by_role("button", name="返回地图", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    open_hall(page)


def assert_lab_achievement(game_page: Page, achievement_id: str, name: str, lab_id: str, scenes: tuple[str, ...]) -> None:
    archive = read_archive(game_page)
    assert archive["labs"][lab_id]["completedScenes"] == list(scenes)
    assert achievement_id in archive["achievements"]["unlocked"]
    assert archive["achievements"]["claimed"] == []
    back_to_hall_from_hub(game_page)
    unlocked = card(game_page, achievement_id)
    expect(unlocked).to_have_attribute("data-achievement-state", "unlocked")
    expect(unlocked).to_contain_text("已完成场景 3 / 3")
    expect(unlocked).to_contain_text("实验 · 50 金币")
    coins_before = read_archive(game_page)["coins"]
    unlocked.get_by_role("button", name=f"领取 {name} · 50 金币", exact=True).click()
    assert read_archive(game_page)["coins"] == coins_before + 50
    assert read_archive(game_page)["achievements"]["claimed"] == [achievement_id]


def test_file_examiner_unlocks_after_the_last_real_signature_scene(game_page: Page, game_url: str) -> None:
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    signature = game_page.get_by_role("region", name="文件签名鉴定所", exact=True)
    lab_scene = t11.enter_scene

    lab_scene(game_page, "sig-pe-as-jpg")
    signature.get_by_role("button", name="正常的 JPEG 图片", exact=True).click()
    expect(signature.get_by_role("alert")).to_contain_text("鉴定未通过")
    signature.get_by_role("button", name="PE 可执行文件伪装成图片", exact=True).click()
    expect(notice(signature)).to_have_count(0)
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    lab_scene(game_page, "sig-zip-as-7z")
    signature.get_by_role("button", name="ZIP 压缩包", exact=True).click()
    expect(notice(signature)).to_have_count(0)
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    lab_scene(game_page, "sig-pe-driver-sys")
    signature.get_by_role("button", name="正常情况：.sys 与 .exe 同为 PE 格式", exact=True).click()
    expect(notice(signature)).to_contain_text("成就解锁：文件鉴伪师（称号「文件鉴伪师」· 50 金币）")
    assert read_archive(game_page)["coins"] == 80, "场景金币 80 不含成就奖励"
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    assert_lab_achievement(game_page, "file-examiner", "文件鉴伪师", "file-signatures", ("sig-pe-as-jpg", "sig-zip-as-7z", "sig-pe-driver-sys"))


def test_pipeline_tuner_unlocks_after_the_last_real_pipeline_scene(game_page: Page, game_url: str) -> None:
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    t12.enter_scene(game_page, "powershell-pipeline", "ps-filter-names")
    t12.click_add(game_page, "ps-filter-names", "gci-name", "select-string-log", "expand-line")
    t12.run_pipeline(game_page, "ps-filter-names")
    scene = t12.pipeline_scene(game_page, "ps-filter-names")
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    expect(notice(scene)).to_have_count(0)
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    t12.enter_scene(game_page, "powershell-pipeline", "ps-redirect-append")
    t12.click_add(game_page, "ps-redirect-append", "get-content", "redirect-append")
    t12.run_pipeline(game_page, "ps-redirect-append")
    scene = t12.pipeline_scene(game_page, "ps-redirect-append")
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    expect(notice(scene)).to_have_count(0)
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    t12.enter_scene(game_page, "powershell-pipeline", "ps-merge-stderr")
    for card_id in ("gci-recurse", "merge-stderr", "redirect-scan"):
        t12.click_add(game_page, "ps-merge-stderr", card_id)
    t12.run_pipeline(game_page, "ps-merge-stderr")
    scene = t12.pipeline_scene(game_page, "ps-merge-stderr")
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    expect(notice(scene)).to_contain_text("成就解锁：管线调律师（称号「管线调律师」· 50 金币）")
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    assert_lab_achievement(game_page, "pipeline-tuner", "管线调律师", "powershell-pipeline", ("ps-filter-names", "ps-redirect-append", "ps-merge-stderr"))


def test_mirror_guardian_unlocks_after_the_last_real_network_scene(game_page: Page, game_url: str) -> None:
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    network = game_page.get_by_role("region", name="虚拟网络配置室", exact=True)
    t12.enter_scene(game_page, "virtual-network", "net-nat-outbound")
    network.get_by_role("radio", name="NAT", exact=True).check()
    t12.apply_network(game_page, "net-nat-outbound")
    expect(network.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    t12.enter_scene(game_page, "virtual-network", "net-host-only-lab")
    network.get_by_role("radio", name="仅主机（Host-Only）", exact=True).check()
    t12.apply_network(game_page, "net-host-only-lab")
    expect(network.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    expect(notice(network)).to_have_count(0)
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    t12.enter_scene(game_page, "virtual-network", "net-bridged-lan-peer")
    network.get_by_role("radio", name="桥接（Bridged）", exact=True).check()
    t12.apply_network(game_page, "net-bridged-lan-peer")
    expect(network.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    expect(notice(network)).to_contain_text("成就解锁：镜像守护者（称号「镜像守护者」· 50 金币）")
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    assert_lab_achievement(game_page, "mirror-guardian", "镜像守护者", "virtual-network", ("net-nat-outbound", "net-host-only-lab", "net-bridged-lan-peer"))


def test_sample_analyst_unlocks_after_the_last_real_static_analysis_scene(game_page: Page, game_url: str) -> None:
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    malware = game_page.get_by_role("region", name="恶意代码静态分析台", exact=True)
    toggle = t13.toggle

    t13.enter_scene(game_page, "恶意代码静态分析台", "mal-static-strings")
    for choice in ("runkey", "url", "firewall", "clues-not-proof"):
        toggle(game_page, choice)
    malware.get_by_role("button", name="提交分析结论", exact=True).click()
    expect(malware.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    game_page.get_by_role("button", name="返回实验室", exact=True).click()

    t13.enter_scene(game_page, "恶意代码静态分析台", "mal-autorun-run-keys")
    for choice in ("hkcu-helper", "hklm-rundll", "hkcu-user-hklm-admin"):
        toggle(game_page, choice)
    malware.get_by_role("button", name="提交分析结论", exact=True).click()
    expect(malware.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    expect(notice(malware)).to_have_count(0)
    game_page.get_by_role("button", name="返回实验室", exact=True).click()

    t13.enter_scene(game_page, "恶意代码静态分析台", "mal-behavior-chain")
    t13.move_event(game_page, "上移", "e1", times=2)
    t13.move_event(game_page, "上移", "e3", times=2)
    toggle(game_page, "e3")
    malware.get_by_role("button", name="提交分析结论", exact=True).click()
    expect(malware.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    expect(notice(malware)).to_contain_text("成就解锁：样本剖析师（称号「样本剖析师」· 50 金币）")
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    assert_lab_achievement(game_page, "sample-analyst", "样本剖析师", "malware-static", ("mal-static-strings", "mal-autorun-run-keys", "mal-behavior-chain"))


def test_hidden_process_hunter_unlocks_after_the_last_real_investigation_scene(game_page: Page, game_url: str) -> None:
    """隐藏成就进程猎手解锁前只显示悬念；三处侦查场景全部经真实提交完成后解锁为实名。"""
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    process = game_page.get_by_role("region", name="进程异常侦查站", exact=True)
    submit = process.get_by_role("button", name="提交侦查结论", exact=True)
    toggle = t13.toggle

    t13.enter_scene(game_page, "进程异常侦查站", "proc-parent-child")
    toggle(game_page, "svchost-896")
    submit.click()
    expect(process.get_by_role("alert")).to_contain_text("侦查未通过")
    toggle(game_page, "svchost-896")
    for choice in ("updater-5240", "parent", "path", "runkey"):
        toggle(game_page, choice)
    submit.click()
    expect(process.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    game_page.get_by_role("button", name="返回实验室", exact=True).click()

    t13.enter_scene(game_page, "进程异常侦查站", "proc-file-write")
    for choice in ("img0142", "create-write", "writefile"):
        toggle(game_page, choice)
    submit.click()
    expect(process.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    expect(notice(process)).to_have_count(0)
    game_page.get_by_role("button", name="返回实验室", exact=True).click()

    back_to_hall_from_hub(game_page)
    veiled = card(game_page, "process-hunter")
    expect(veiled).to_contain_text("？？？")
    assert "进程" not in veiled.inner_text()
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_hub(game_page)

    t13.enter_scene(game_page, "进程异常侦查站", "proc-privilege-diff")
    for choice in ("hklm", "system32", "service", "hkcu-no-admin"):
        toggle(game_page, choice)
    submit.click()
    expect(process.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    expect(notice(process)).to_contain_text("成就解锁：进程猎手（称号「进程猎手」· 50 金币）")
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    assert_lab_achievement(game_page, "process-hunter", "进程猎手", "process-anomaly", ("proc-parent-child", "proc-file-write", "proc-privilege-diff"))
    revealed = card(game_page, "process-hunter")
    expect(revealed).to_have_attribute("data-achievement-visibility", "hidden")
    expect(revealed).to_contain_text("完成进程异常侦查站的全部场景")
    expect(revealed).to_contain_text("已领取 50 金币")


# ---------- 异常猎手 ----------


def test_anomaly_hunter_unlocks_on_the_fifth_real_anomaly_signal(game_page: Page, game_url: str) -> None:
    """四处异常已平复的档案里，通过真实 UI 平复第五个异常信号即解锁异常猎手；异常奖励金币照常、解锁不额外发币。"""
    archive = t06.completed_levels_archive(game_page, game_url, 2)
    archive["anomaly"] = {"active": None, "completed": ["anm-1-a", "anm-2-b", "anm-3-c", "anm-4-d"], "counter": 4}
    t05.start_seeded_terminal_trial(game_page, archive)
    t05.import_fixed_rng_and_resume(game_page, t06.spawn_seed(kind_index=0))
    answer_trial(game_page, answer_key(), correct_answers=6)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_hall(game_page)
    expect(card(game_page, "anomaly-hunter")).to_contain_text("？？？")
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    spawned = read_archive(game_page)
    t06.anomaly_entry(game_page).click()
    t06.solve_cache(game_page)
    settled = game_page.get_by_role("region", name="异常信号", exact=True)
    expect(settled.get_by_role("status")).to_contain_text("异常已平复")
    expect(notice(settled)).to_contain_text("成就解锁：异常猎手（称号「异常猎手」· 50 金币）")
    archive = read_archive(game_page)
    assert archive["anomaly"]["completed"][:4] == ["anm-1-a", "anm-2-b", "anm-3-c", "anm-4-d"]
    assert len(archive["anomaly"]["completed"]) == 5
    assert "anomaly-hunter" in archive["achievements"]["unlocked"]
    assert archive["coins"] == spawned["coins"] + spawned["anomaly"]["active"]["reward"]["amount"]
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_hall(game_page)
    hunter = card(game_page, "anomaly-hunter")
    expect(hunter).to_have_attribute("data-achievement-state", "unlocked")
    expect(hunter).to_contain_text("已平复异常信号 5 / 5")
    hunter.get_by_role("button", name="领取 异常猎手 · 50 金币", exact=True).click()
    assert read_archive(game_page)["coins"] == archive["coins"] + 50


# ---------- 星尘秘闻：地图原创彩蛋 ----------


def stardust(page: Page) -> Locator:
    return page.get_by_role("button", name="微弱的星尘光点", exact=True)


def test_stardust_secret_is_discoverable_on_the_map_and_unlocks_once(game_page: Page, game_url: str) -> None:
    """三点微光在数据维修带右侧的天空空隙可被鼠标与键盘发现；收下秘闻即解锁，重复查看、刷新、SVG 与窄屏都不重复入账。"""
    open_fresh_map(game_page, game_url)
    egg = stardust(game_page)
    expect(egg).to_be_visible()
    expect(egg).to_have_attribute("data-stardust", "unfound")
    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        # 三维模式下星尘同样投影到空中（data-anchor-x/y），位置随取景变化，只核对它与周围元素的关系。
        expect(egg).to_have_attribute("data-anchor-x", re.compile(r"^-?\d"))
        egg.click(trial=True)
        box = egg.bounding_box()
        assert box is not None and box["x"] >= 0 and box["y"] >= 0
        assert box["x"] + box["width"] <= width and box["y"] + box["height"] <= height
        game_page.get_by_role("button", name="终端裂谷", exact=True).click()
        panel = game_page.get_by_role("complementary", name="节点详情", exact=True)
        assert not overlaps(box, panel.bounding_box()), "详情面板盖住了星尘光点"
        for level_id in ("data-repair", "pipeline-foundry", "core-district"):
            game_page.locator(f"[data-level-id='{level_id}']").click()
            node_box = game_page.locator(f"[data-level-id='{level_id}']").bounding_box()
            assert not overlaps(box, node_box), f"星尘光点与节点卡片 {level_id} 重叠"
            assert not overlaps(box, panel.bounding_box()), "详情面板盖住了星尘光点"
    game_page.set_viewport_size({"width": 1366, "height": 768})
    egg.focus()
    expect(egg).to_be_focused()
    game_page.keyboard.press("Enter")
    dialog = game_page.get_by_role("dialog", name="星尘秘闻", exact=True)
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("三枚未能寄出的信号石")
    game_page.get_by_role("button", name="收下这段秘闻", exact=True).click()
    world = game_page.get_by_role("region", name="世界地图", exact=True)
    expect(notice(world)).to_contain_text("成就解锁：星尘秘闻（称号「星尘旅人」· 50 金币）")
    archive = read_archive(game_page)
    assert archive["exploration"] == {"stardust": True}
    assert archive["achievements"] == {"unlocked": ["stardust-secret"], "claimed": []}
    assert archive["coins"] == 0
    expect(stardust(game_page)).to_have_attribute("data-stardust", "found")

    # 重复查看：秘闻已收录，不再解锁也不再发币。
    stardust(game_page).click()
    dialog = game_page.get_by_role("dialog", name="星尘秘闻", exact=True)
    expect(dialog.get_by_role("button", name="秘闻已收录", exact=True)).to_be_disabled()
    game_page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    assert read_archive(game_page)["achievements"] == {"unlocked": ["stardust-secret"], "claimed": []}

    reload_and_continue(game_page)
    expect(stardust(game_page)).to_have_attribute("data-stardust", "found")
    open_hall(game_page)
    secret = card(game_page, "stardust-secret")
    expect(secret).to_have_attribute("data-achievement-visibility", "hidden")
    expect(secret).to_have_attribute("data-achievement-state", "unlocked")
    expect(secret).to_contain_text("星尘秘闻")
    expect(secret).to_contain_text("称号「星尘旅人」")

    # 窄屏：殿堂单列可滚动，领取按钮可键盘操作。
    game_page.set_viewport_size({"width": 390, "height": 844})
    claim = secret.get_by_role("button", name="领取 星尘秘闻 · 50 金币", exact=True)
    claim.scroll_into_view_if_needed()
    claim.focus()
    game_page.keyboard.press("Enter")
    expect(game_page.get_by_role("region", name="荣耀殿堂", exact=True).get_by_role("status")).to_contain_text("已领取：星尘秘闻 +50 金币")
    assert read_archive(game_page)["coins"] == 50
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    egg = stardust(game_page)
    egg.scroll_into_view_if_needed()
    box = egg.bounding_box()
    assert box is not None and box["x"] >= 0 and box["x"] + box["width"] <= 390
    egg.click()
    expect(game_page.get_by_role("dialog", name="星尘秘闻", exact=True)).to_be_visible()
    game_page.get_by_role("button", name="稍后再看", exact=True).click()
    assert read_archive(game_page)["coins"] == 50

    # WebGL 不可用：SVG 地图上同样可发现。
    game_page.set_viewport_size({"width": 1366, "height": 768})
    game_page.add_init_script(
        """
        const originalGetContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          if (String(type).includes('webgl')) return null;
          return originalGetContext.call(this, type, ...args);
        };
        """
    )
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("img", name="浮空大陆矢量地图", exact=True)).to_be_visible()
    expect(stardust(game_page)).to_be_visible()
    stardust(game_page).click()
    expect(game_page.get_by_role("dialog", name="星尘秘闻", exact=True)).to_contain_text("秘闻已收录")
    assert read_archive(game_page)["coins"] == 50


# ---------- 冒险档案校验 ----------


@pytest.mark.parametrize(
    ("corruption", "section", "exploration"),
    [
        ("claimed-not-unlocked", {"unlocked": [], "claimed": ["first-decipher"]}, {"stardust": False}),
        ("unknown-id", {"unlocked": ["not-an-achievement"], "claimed": []}, {"stardust": False}),
        ("ineligible-unlock", {"unlocked": ["domain-watcher"], "claimed": []}, {"stardust": False}),
        ("duplicate", {"unlocked": ["terminal-awakening", "terminal-awakening"], "claimed": []}, {"stardust": False}),
        ("exploration-type", {"unlocked": [], "claimed": []}, {"stardust": "yes"}),
    ],
)
def test_import_rejects_inconsistent_achievement_records_without_touching_progress(
    game_page: Page, game_url: str, corruption: str, section: dict, exploration: dict
) -> None:
    open_fresh_map(game_page, game_url)
    archive = read_archive(game_page)
    archive["achievements"] = section
    archive["exploration"] = exploration
    before = game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')")
    records = archive_screen(game_page)
    game_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": f"t14-{corruption}.json", "mimeType": "application/json", "buffer": json.dumps(archive).encode(),
    })
    expect(records.get_by_role("alert")).to_contain_text("未修改当前进度")
    assert game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')") == before


def test_legacy_archive_without_achievement_records_imports_and_gains_empty_sections(game_page: Page, game_url: str) -> None:
    """T13 及更早的档案没有成就与探索字段：导入成功，补齐空记录，不凭空解锁或发币。"""
    open_fresh_map(game_page, game_url)
    archive = read_archive(game_page)
    archive.pop("achievements")
    archive.pop("exploration")
    records = archive_screen(game_page)
    game_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "t14-legacy.json", "mimeType": "application/json", "buffer": json.dumps(archive).encode(),
    })
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(records.get_by_role("status")).to_contain_text("导入完成")
    restored = read_archive(game_page)
    assert restored["achievements"] == {"unlocked": [], "claimed": []}
    assert restored["exploration"] == {"stardust": False}
    assert restored["coins"] == archive["coins"]
