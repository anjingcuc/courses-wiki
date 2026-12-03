"""T18 · 裂隙模式（GDD §9）：关卡面板「裂隙」在有试炼记录后开放 → 开始前可选 时间沙漏（+30 秒，放弃不退）与
护盾启用（只在抵挡时消耗）→ 120 秒绝对倒计时（role=timer，最后 10 秒滴答音）→ 与上次试炼同一组 10 题重洗、
选择即锁定、答完才能手动提交、超时自动结算 → 「完成」= 全部作答（不论对错）：独立裂隙徽记与完成次数，
不发金币、不改星级、不吃双倍；放弃不保存。

接缝（seam 1）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动，断言玩家可见的 UI 与冒险档案
（localStorage）；PyQuestRift / PyQuestDrop / PyQuestEconomy 是工单明文公开给 #56 / #58 的接口。
倒计时不真实等待：进入裂隙前 page.clock.install()，再用 fast_forward 推进假时钟。
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site"
GAME = "[data-pyquest-game]"
ARCHIVE_KEY = "pyquest:archive:v1"
QUIZ_SCRIPT = re.compile(r'<script type="application/json" class="quiz-data">\s*(.*?)\s*</script>', re.S)

GDD_LEVEL_SHAPE = {
    "journey": {"visited": [], "completed": False, "rewarded": False},
    "trial": {
        "best": {
            "correct": 0, "total": 0, "stars": 0, "perfect": False, "unassistedStars": 0,
            "displayStars": 0, "starBoosted": False, "assisted": False, "attempts": 0,
        },
        "draft": None,
        "lastOrder": [],
    },
    "rift": {"completed": False, "completions": 0, "bestCorrect": 0, "draft": None},
}

TWO_STAR_BEST = {
    "correct": 8, "total": 10, "stars": 2, "perfect": False, "unassistedStars": 2,
    "displayStars": 2, "starBoosted": False, "assisted": False, "attempts": 1,
}


# ---------------------------------------------------------------- 小工具


def strip_ticks(text: str) -> str:
    """行内 `code` 渲染成 <code> 后 textContent 不再含反引号。"""
    return text.replace("`", "")


@lru_cache(maxsize=1)
def w01_answers() -> dict[str, str]:
    """W01 真实题池：题干 → 正确选项文本。来源与浏览器相同：周课件、模块页、补充题库的构建产物。"""
    answers: dict[str, str] = {}

    def take_quiz(html: str) -> None:
        for match in QUIZ_SCRIPT.finditer(html):
            for question in json.loads(match.group(1))["questions"]:
                answers[strip_ticks(question["q"]).strip()] = strip_ticks(question["opts"][question["a"]])

    take_quiz((SITE / "python/v2/slides/w01.html").read_text(encoding="utf-8"))
    take_quiz((SITE / "python/v2/m0/index.html").read_text(encoding="utf-8"))
    supplement = json.loads((SITE / "pyquest/game/w01.supplement.json").read_text(encoding="utf-8"))
    for question in supplement["questions"]:
        answers[strip_ticks(question["q"]).strip()] = strip_ticks(question["opts"][question["a"]])
    return answers


def open_game(page: Page, pyquest_url: str, reduced_motion: bool = True) -> None:
    if reduced_motion:
        page.emulate_media(reduced_motion="reduce")  # 动效减弱：没有倒计时动画，结算一步到位
    # Material 外壳脚本的任务队列在 Playwright 假时钟下会抛「executing a cancelled action」（与游戏无关）；
    # 游戏不依赖它（挂载、样式隐藏都独立），本文件的倒计时测试把这份 bundle 换成空脚本。
    page.route(re.compile(r"/assets/javascripts/bundle\.[0-9a-f]+\.min\.js$"), lambda route: route.fulfill(status=200, content_type="application/javascript", body=""))
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def start_game(page: Page, pyquest_url: str, reduced_motion: bool = True) -> None:
    open_game(page, pyquest_url, reduced_motion)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def base_archive(levels: dict | None = None, **overrides) -> dict:
    archive = {
        "version": 1,
        "levelId": "w01",
        "settings": {"reducedMotion": False, "sfx": True, "music": True},
        "coins": 90,
        "rngState": 1831565813,
        "inventory": {},
        "skins": ["default"],
        "activeSkin": "default",
        "doubleArmed": False,
        "levels": {} if levels is None else levels,
        "labs": {},
        "achievements": {"claimed": []},
        "drops": {"misses": 0, "pending": []},
        "createdAt": "2026-11-01T08:00:00.000Z",
        "updatedAt": "2026-11-20T08:00:00.000Z",
    }
    archive.update(overrides)
    return archive


def level_entry(best: dict | None = None, rift: dict | None = None, last_order: list[str] | None = None) -> dict:
    return {
        "journey": {"visited": [], "completed": False, "rewarded": False},
        "trial": {"best": dict(TWO_STAR_BEST if best is None else best), "draft": None,
                  "lastOrder": [] if last_order is None else last_order},
        "rift": dict(GDD_LEVEL_SHAPE["rift"] if rift is None else rift),
    }


def continue_with_archive(page: Page, pyquest_url: str, archive: dict, reduced_motion: bool = True) -> None:
    """先打开游戏页（localStorage 需要同源文档）→ 写入档案 → 重载 → 「继续游戏」进入地图。"""
    open_game(page, pyquest_url, reduced_motion)
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive])
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def read_archive(page: Page) -> dict | None:
    raw = page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY)
    return None if raw is None else json.loads(raw)


def coins_hud(page: Page):
    return page.locator(f"{GAME} [data-pq-coin-value]")


def record_sfx(page: Page) -> None:
    """从平台侧包一层 PyQuestAudio.play，记录裂隙期间播放的音效名（不动模块内部）。"""
    page.evaluate(
        """() => { const orig = PyQuestAudio.play.bind(PyQuestAudio); window.__pqSfx = [];
            PyQuestAudio.play = name => { window.__pqSfx.push(name); return orig(name); }; }"""
    )


def sfx_played(page: Page) -> list[str]:
    return list(page.evaluate("window.__pqSfx"))


def node(page: Page, level: str):
    return page.locator(f"{GAME} .pq-node[data-pq-level='{level}']")


def open_panel(page: Page, level: str = "w01"):
    # 窄屏下前沿（W02）在视口里而 W01 在左侧视口外：先把镜头落到目标关（公开接口），再点节点
    page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id, { instant: true })", level)
    node(page, level).click()
    title = page.evaluate("id => { const l = PyQuestCampaign.levelById(id); return PyQuestCampaign.weekLabel(l) + ' · ' + l.title; }", level)
    panel = page.get_by_role("dialog", name=title, exact=True)
    expect(panel).to_be_visible()
    return panel


def rift_region(page: Page):
    return page.get_by_role("region", name="裂隙", exact=True)


def enter_rift_prep(page: Page, level: str = "w01"):
    """地图 → 关卡面板 → 裂隙 → 开始前准备页（题池就绪后「开始挑战」可用）。"""
    panel = open_panel(page, level)
    btn = panel.locator("[data-pq-action='rift']")
    expect(btn).to_be_enabled()
    btn.click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    section = rift_region(page)
    expect(section).to_have_attribute("data-pq-rift-stage", "prep")
    expect(section.locator("[data-pq-action='start']")).to_be_enabled(timeout=15_000)
    return section


FROZEN_NOW = datetime(2026, 11, 20, 8, 0, tzinfo=timezone.utc)  # 假时钟的冻结时刻（与夹具 updatedAt 同一时刻）


def freeze_clock(page: Page) -> None:
    """装上假时钟并冻结：此后 Date / 定时器只随 fast_forward 推进，作答期间真实耗时不会流逝游戏时间。
    安装后时钟仍随真实时间走一小段，所以暂停在冻结时刻 +1 s（pause_at 不能回到过去）。"""
    page.clock.install(time=FROZEN_NOW)
    page.clock.pause_at(FROZEN_NOW + timedelta(seconds=1))


def begin_rift(page: Page, level: str = "w01", install_clock: bool = True):
    """进入裂隙并按下「开始挑战」，返回裂隙区域（play 阶段）。默认在开始前冻结时钟。"""
    section = enter_rift_prep(page, level)
    if install_clock:
        freeze_clock(page)
    section.locator("[data-pq-action='start']").click()
    expect(section).to_have_attribute("data-pq-rift-stage", "play")
    section.locator("[data-pq-question]").first.wait_for(timeout=15_000)
    expect(section.locator("[data-pq-rift-timer]")).to_have_text("剩余 2:00")
    return section


def current_question(page: Page) -> str:
    return rift_region(page).locator("[data-pq-question]").text_content().strip()


def option_texts(page: Page) -> list[str]:
    options = rift_region(page).locator("button[data-pq-option]")
    return [strip_ticks(options.nth(i).locator(".pq-trial__option-text").text_content().strip()) for i in range(options.count())]


def answer(page: Page, correct: bool) -> None:
    """读当前题干，独立查到正确选项，点正确 / 一个错误选项，并等到反馈出现（选择即锁定）。"""
    question = current_question(page)
    assert question in w01_answers(), f"题干必须来自 W01 真实题池：{question!r}"
    right = w01_answers()[question]
    texts = option_texts(page)
    target = right if correct else next(text for text in texts if text != right)
    section = rift_region(page)
    section.locator("button[data-pq-option]").nth(texts.index(target)).click()
    expect(section.locator("[data-pq-feedback]")).to_be_visible()
    expect(section.locator("button[data-pq-option]:not([disabled])")).to_have_count(0), "选择后所有选项锁定"


def next_question(page: Page) -> None:
    rift_region(page).locator("[data-pq-action='next']").click()


def play(page: Page, plan: list[bool]) -> None:
    """按计划逐题作答并前进；答完最后一题停在反馈页（提交由玩家手动按下）。"""
    for i, correct in enumerate(plan):
        answer(page, correct)
        if i < len(plan) - 1:
            next_question(page)


def rift_result(page: Page):
    return page.get_by_role("region", name="裂隙结算", exact=True)


def back_to_map(page: Page) -> None:
    rift_result(page).get_by_role("button", name="返回地图", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


# ---------------------------------------------------------------- 解锁条件与徽记


def test_rift_is_locked_on_a_fresh_level_and_opens_after_a_trial_attempt(pyquest_page: Page, pyquest_url: str) -> None:
    """新档案：面板「裂隙」禁用、提示「完成试炼后开放」，PyQuestRift.start 不开屏，地图节点没有任何裂隙标记；
    有试炼记录（attempts=1）后启用，按钮与提示带徽记状态「未完成」；地图节点亮起「可挑战」线稿角标（data-pq-rift="available"，
    不是「done」的实心徽记）。"""
    start_game(pyquest_page, pyquest_url)
    panel = open_panel(pyquest_page, "w01")
    rift_btn = panel.locator("[data-pq-action='rift']")
    expect(rift_btn).to_be_disabled()
    expect(rift_btn).to_have_attribute("aria-describedby", "pq-action-hint-rift")
    expect(panel.locator("#pq-action-hint-rift")).to_have_text("完成试炼后开放")
    expect(panel.locator("[data-pq-rift='done']")).to_have_count(0)
    assert pyquest_page.evaluate("() => { PyQuestRift.start(PyQuestGame.active, 'w01'); return !!document.querySelector('[data-pq-rift]'); }") is False
    assert pyquest_page.evaluate("[PyQuestRift.isUnlocked(PyQuestGame.active.state, 'w01'), PyQuestRift.isUnlocked(PyQuestGame.active.state, 'w02')]") == [False, False]
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    expect(node(pyquest_page, "w01")).not_to_have_attribute("data-pq-rift", re.compile(r"^(available|done)$"))
    expect(node(pyquest_page, "w01").locator(".pq-node__rift")).to_be_hidden()

    continue_with_archive(pyquest_page, pyquest_url, base_archive({"w01": level_entry()}))
    assert pyquest_page.evaluate("PyQuestRift.isUnlocked(PyQuestGame.active.state, 'w01')") is True
    expect(node(pyquest_page, "w01")).to_have_attribute("data-pq-rift", "available")
    glyph = node(pyquest_page, "w01").locator(".pq-node__rift")
    expect(glyph).to_be_visible()
    expect(glyph).to_have_attribute("role", "img")
    expect(glyph).to_have_attribute("aria-label", "裂隙可挑战")
    expect(node(pyquest_page, "w01")).to_have_attribute("aria-label", re.compile("，裂隙可挑战$"))
    expect(node(pyquest_page, "w02"), "未打过试炼的节点没有裂隙标记").not_to_have_attribute("data-pq-rift", re.compile(r"^(available|done)$"))
    panel = open_panel(pyquest_page, "w01")
    rift_btn = panel.locator("[data-pq-action='rift']")
    expect(rift_btn).to_be_enabled()
    expect(rift_btn).to_have_text("进入裂隙")
    expect(panel.locator("#pq-action-hint-rift")).to_contain_text("未完成")
    expect(panel.locator("#pq-action-hint-rift")).to_contain_text("120 秒")
    expect(panel.locator("[data-pq-rift='done']")).to_have_count(0)
    assert "成绩构成" not in panel.inner_text() and "考核方式" not in panel.inner_text()


# ---------------------------------------------------------------- 进行：倒计时、手动提交、完成徽记


@lru_cache(maxsize=1)
def w01_supplement() -> list[dict]:
    return json.loads((SITE / "pyquest/game/w01.supplement.json").read_text(encoding="utf-8"))["questions"]


def assert_untouched_by_rift(archive: dict, before: dict) -> None:
    """裂隙不改星级、不发金币、不吃双倍：试炼记录 / 金币 / 双倍启用标记与开裂隙前完全一致。"""
    assert archive["levels"]["w01"]["trial"] == before["levels"]["w01"]["trial"], "试炼记录（星级 / 次数 / 草稿）不变"
    assert archive["coins"] == before["coins"] and archive["doubleArmed"] == before["doubleArmed"]
    assert archive["settings"] == before["settings"]


def test_rift_counts_down_reshuffles_the_same_ten_questions_and_completes_without_coins_or_star_changes(pyquest_page: Page, pyquest_url: str) -> None:
    """有试炼记录的 W01（上次试炼的 10 题 = 补充题库 w01-s01…s10）：进入裂隙 → 倒计时 role=timer 从「剩余 2:00」随假时钟
    递减；裂隙里恰好是上次那 10 题（顺序与选项序重洗）；「提交」答完 10 题前禁用；全部作答后手动提交 → 「裂隙完成」、
    徽记 +1（累计 1 次）、最佳答对 10；金币 / 星级 / 双倍启用标记与 HUD 不变；返回地图节点带裂隙徽记，面板显示「已完成 ×1」；
    启用了护盾但没有答错 → 护盾不消耗。"""
    last_order = [q["id"] for q in w01_supplement()[:10]]
    archive = base_archive({"w01": level_entry(rift=None, last_order=last_order)}, inventory={"shield": 1})
    continue_with_archive(pyquest_page, pyquest_url, archive)
    record_sfx(pyquest_page)
    expect(coins_hud(pyquest_page)).to_have_text("90")
    section = enter_rift_prep(pyquest_page)
    expect(section.locator("[data-pq-rift-record]")).to_have_text("裂隙徽记 · 未完成")
    expect(section.locator("[data-pq-item='shield']")).to_have_text("启用护盾（剩余 1）")
    section.locator("[data-pq-item='shield']").click()
    expect(section.locator("[data-pq-item='shield']")).to_have_attribute("aria-pressed", "true")
    assert read_archive(pyquest_page)["inventory"] == {"shield": 1}, "启用护盾不消耗，只在抵挡时消耗"
    freeze_clock(pyquest_page)
    section.locator("[data-pq-action='start']").click()

    section = rift_region(pyquest_page)
    expect(section).to_have_attribute("data-pq-rift-stage", "play")
    expect(section.locator("[data-pq-question]")).to_be_focused()
    timer = section.locator("[data-pq-rift-timer]")
    expect(timer).to_have_attribute("role", "timer")
    expect(timer).to_have_text("剩余 2:00")
    expect(timer).to_have_attribute("aria-label", "剩余 2 分 0 秒")
    expect(section.locator("[data-pq-action='submit']")).to_be_disabled()
    expect(section.locator("[data-pq-action='submit']")).to_have_attribute("aria-describedby", "pq-rift-submit-hint")
    expect(section.locator("#pq-rift-submit-hint")).to_have_text("答完全部 10 题后可提交")
    expect(section.locator("[data-pq-action='next']")).to_be_disabled()
    expect(section.locator("[data-pq-rift-shield]")).to_have_attribute("data-pq-rift-shield", "armed")
    expect(section.locator("[data-pq-rift-answered]")).to_have_attribute("data-pq-rift-answered", "0")
    pyquest_page.clock.run_for("00:05")
    expect(timer).to_have_text("剩余 1:55")
    expect(timer).to_have_attribute("aria-label", "剩余 1 分 55 秒")

    # 与上次试炼同一组 10 题（顺序重洗）
    expected = {strip_ticks(q["q"]).strip() for q in w01_supplement()[:10]}
    seen: list[str] = []
    for i in range(10):
        question = current_question(pyquest_page)
        assert question in expected, f"裂隙题目必须来自上次试炼的 10 题：{question!r}"
        seen.append(question)
        expect(section.locator("[data-pq-progress]")).to_have_text(f"第 {i + 1} / 10 题")
        answer(pyquest_page, True)
        expect(section.locator("[data-pq-rift-answered]")).to_have_attribute("data-pq-rift-answered", str(i + 1))
        if i < 9:
            expect(section.locator("[data-pq-action='submit']")).to_be_disabled(), "答完 10 题前不能提交"
            expect(section.locator("[data-pq-action='next']")).to_be_focused()
            next_question(pyquest_page)
    assert len(set(seen)) == 10
    pyquest_page.clock.run_for("00:20")
    expect(timer).to_have_text("剩余 1:35"), "手动提交前倒计时继续走"
    submit = section.locator("[data-pq-action='submit']")
    expect(submit).to_be_enabled()
    expect(submit).to_be_focused(), "答完最后一题焦点落到「提交」"
    expect(section.locator("[data-pq-action='next']")).to_be_hidden()
    submit.click()

    result = rift_result(pyquest_page)
    expect(result).to_be_visible()
    expect(result.get_by_role("button", name="返回地图", exact=True)).to_be_focused()
    expect(result).to_have_attribute("data-pq-rift-completed", "true")
    expect(result).to_have_attribute("data-pq-rift-correct", "10")
    expect(result).not_to_have_attribute("data-pq-rift-timedout", "true")
    expect(result.locator("h2")).to_have_text("裂隙完成")
    expect(result.locator(".pq-result__score")).to_have_text("答对 10 / 10 题")
    expect(result.locator(".pq-result__badge.is-perfect")).to_have_text("全部答对")
    expect(result.locator("[data-pq-rift-badge]")).to_have_attribute("data-pq-rift-badge", "earned")
    expect(result.locator("[data-pq-rift-badge]")).to_contain_text("裂隙徽记 +1 · 累计完成 1 次 · 最佳答对 10 题")
    expect(result.locator("[data-pq-drop] .pq-drop")).to_have_count(1), "裂隙完成的掉落判定渲染在结算页"
    expect(result.locator("[data-pq-tip]")).to_contain_text("不发金币")
    expect(coins_hud(pyquest_page)).to_have_text("90")
    assert "tick" not in sfx_played(pyquest_page) and "coin" not in sfx_played(pyquest_page), "前 110 秒没有滴答音；裂隙没有金币音"
    assert "成绩构成" not in result.inner_text() and "考核方式" not in result.inner_text()

    after = read_archive(pyquest_page)
    assert_untouched_by_rift(after, archive)
    assert after["levels"]["w01"]["rift"] == {**GDD_LEVEL_SHAPE["rift"], "completed": True, "completions": 1, "bestCorrect": 10}
    assert after["levelId"] == "w01" and after["inventory"]["shield"] == 1, "没有答错：护盾不消耗"
    assert after["rngState"] != archive["rngState"], "重洗与掉落判定推进了档案种子（可从导出复现）"
    assert PyQuestRift_result(pyquest_page) == {
        "levelId": "w01", "completed": True, "correct": 10, "total": 10, "answered": 10, "shieldUsed": False,
        "reason": "manual", "completions": 1, "bestCorrect": 10, "coins": 0,
    }

    back_to_map(pyquest_page)
    expect(node(pyquest_page, "w01")).to_have_attribute("data-pq-rift", "done")
    expect(node(pyquest_page, "w01").locator(".pq-node__rift .pq-node__rift-icon")).to_be_visible()
    expect(node(pyquest_page, "w01")).to_have_accessible_name(re.compile(r"裂隙徽记$"))
    expect(node(pyquest_page, "w01").locator(".pq-node__stars [data-pq-star='on']")).to_have_count(2), "地图星级不变"
    panel = open_panel(pyquest_page, "w01")
    expect(panel.locator("[data-pq-action='rift']")).to_have_text("再挑战")
    expect(panel.locator("#pq-action-hint-rift")).to_contain_text("已完成 ×1")
    expect(panel.locator("#pq-action-hint-rift")).to_contain_text("最佳答对 10 题")
    expect(panel.locator(".pq-rift-badge[data-pq-rift='done']")).to_have_text("裂隙徽记")
    panel.get_by_role("button", name="关闭", exact=True).click()

    # 再挑战一次：准备页显示已完成状态；Esc 直接回地图（没有消耗任何东西）
    panel = open_panel(pyquest_page, "w01")
    panel.locator("[data-pq-action='rift']").click()
    section = rift_region(pyquest_page)
    expect(section.locator("[data-pq-rift-record]")).to_have_attribute("data-pq-rift-record", "已完成 ×1")
    expect(section.locator("[data-pq-rift-record]")).to_contain_text("最佳答对 10 题")
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert read_archive(pyquest_page)["levels"]["w01"]["rift"]["completions"] == 1


def PyQuestRift_result(page: Page):
    # PyQuestRift.result 按实例身份判断当前会话：必须在页面内取 PyQuestGame.active（evaluate 序列化只给副本）
    return page.evaluate("() => PyQuestRift.result(PyQuestGame.active)")


def test_rift_timeout_auto_settles_partial_answers_without_completing(pyquest_page: Page, pyquest_url: str) -> None:
    """答 3 题后把假时钟推过期限：最后 10 秒每秒 tick 音、倒计时变红；到期自动结算已作答部分 → 「时间到」、
    未完成（徽记与次数不变、不判定掉落、不再推进种子），结算页标 data-pq-rift-timedout。"""
    archive = base_archive({"w01": level_entry()})
    continue_with_archive(pyquest_page, pyquest_url, archive)
    record_sfx(pyquest_page)
    section = begin_rift(pyquest_page)
    timer = section.locator("[data-pq-rift-timer]")
    play(pyquest_page, [True, False, True])  # 停在第 3 题的反馈页
    pyquest_page.clock.run_for("01:53")
    expect(timer).to_have_text("剩余 0:07")
    expect(timer).to_have_class(re.compile(r"\bis-urgent\b"))
    expect(timer).to_have_attribute("aria-label", "剩余 0 分 7 秒")
    assert sfx_played(pyquest_page).count("tick") >= 1, "最后 10 秒滴答音"
    before = read_archive(pyquest_page)

    pyquest_page.clock.run_for("00:10")
    result = rift_result(pyquest_page)
    expect(result).to_be_visible()
    expect(result).to_have_attribute("data-pq-rift-completed", "false")
    expect(result).to_have_attribute("data-pq-rift-timedout", "")
    expect(result.locator("h2")).to_have_text("时间到")
    expect(result.locator(".pq-result__score")).to_have_text("答对 2 / 10 题")
    expect(result.locator(".pq-result__badge").first).to_have_text("未答完 · 还差 7 题")
    expect(result.locator(".pq-result__badge.is-assisted")).to_have_text("超时自动结算")
    expect(result.locator("[data-pq-rift-badge]")).to_contain_text("本次不计完成 · 裂隙徽记 未完成")
    expect(result.locator("[data-pq-drop] .pq-drop")).to_have_attribute("data-pq-drop-result", "miss")
    expect(result.locator("[data-pq-drop]")).to_contain_text("完成裂隙后掉落概率 60%")
    expect(coins_hud(pyquest_page)).to_have_text("90")
    assert "error" in sfx_played(pyquest_page), "到期提示音"

    after = read_archive(pyquest_page)
    assert_untouched_by_rift(after, archive)
    assert after["levels"]["w01"]["rift"] == GDD_LEVEL_SHAPE["rift"], "未答完：不记完成"
    assert after["drops"] == before["drops"] and after["rngState"] == before["rngState"], "未完成的裂隙不判定掉落、不推进种子"
    assert PyQuestRift_result(pyquest_page)["reason"] == "timeout"
    back_to_map(pyquest_page)
    expect(node(pyquest_page, "w01")).to_have_attribute("data-pq-rift", "available"), "超时未完成：仍是「可挑战」线稿角标，不是「done」徽记"
    expect(node(pyquest_page, "w01").locator(".pq-node__rift")).to_have_attribute("aria-label", "裂隙可挑战")


# ---------------------------------------------------------------- 时间沙漏 / 护盾 / 放弃


def test_hourglass_extends_the_deadline_and_is_consumed_even_when_abandoned(pyquest_page: Page, pyquest_url: str) -> None:
    """没有沙漏时按钮禁用并提示；有 2 个：准备页点击立即消耗 1 个（档案马上变 1）、限时变 150 秒且按钮禁用；
    开始后倒计时从「剩余 2:30」起走（推 35 秒剩 1:55）；返回 / Esc 先二次确认（「继续挑战」回到裂隙，
    时钟没停），选「放弃」回地图：不退款、不记完成、不保存草稿。"""
    archive = base_archive({"w01": level_entry()}, inventory={"hourglass": 2, "shield": 1})
    continue_with_archive(pyquest_page, pyquest_url, archive)
    section = enter_rift_prep(pyquest_page)
    hourglass = section.locator("[data-pq-item='hourglass']")
    expect(hourglass).to_have_text("使用时间沙漏 · +30 秒（剩余 2）")
    expect(hourglass).to_have_attribute("aria-describedby", "pq-rift-hourglass-hint")
    expect(section.locator("#pq-rift-hourglass-hint")).to_contain_text("点击立即消耗 1 个")
    expect(section.locator("#pq-rift-start-hint")).to_have_text("限时 120 秒 · 答完后手动提交")
    hourglass.click()
    expect(hourglass).to_have_text("已用时间沙漏 · 限时 150 秒")
    expect(hourglass).to_be_disabled()
    expect(section.locator("#pq-rift-hourglass-hint")).to_have_text("已消耗 1 个时间沙漏；开始后放弃不退还")
    assert read_archive(pyquest_page)["inventory"] == {"hourglass": 1, "shield": 1}, "点击即消耗"
    expect(section.locator("#pq-rift-start-hint")).to_have_text("限时 150 秒（含时间沙漏 +30 秒） · 答完后手动提交")
    expect(section.locator("#pq-rift-hourglass-hint")).to_be_focused(), "按钮禁用后焦点移到说明上，键盘位置不丢"

    freeze_clock(pyquest_page)
    section.locator("[data-pq-action='start']").click()
    section = rift_region(pyquest_page)
    timer = section.locator("[data-pq-rift-timer]")
    expect(timer).to_have_text("剩余 2:30")
    expect(timer).to_have_attribute("aria-label", "剩余 2 分 30 秒")
    current = pyquest_page.evaluate("() => PyQuestRift.current(PyQuestGame.active)")
    assert current["limitSeconds"] == 150 and current["stage"] == "play" and current["total"] == 10 and current["shield"] is False
    pyquest_page.clock.run_for("00:35")
    expect(timer).to_have_text("剩余 1:55"), "+30 秒确实加在期限上"

    section.locator("[data-pq-action='back']").click()
    dialog = pyquest_page.get_by_role("dialog", name="放弃裂隙？", exact=True)
    expect(dialog).to_contain_text("已作答的题目不会保存")
    expect(dialog.get_by_role("button", name="继续挑战", exact=True)).to_be_focused()
    pyquest_page.keyboard.press("Enter")  # 继续挑战：回到裂隙，倒计时没有停
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(rift_region(pyquest_page)).to_have_attribute("data-pq-rift-stage", "play")
    pyquest_page.clock.run_for("00:10")
    expect(timer).to_have_text("剩余 1:45")

    play(pyquest_page, [True, False])  # 答两题再放弃：也不保存
    pyquest_page.keyboard.press("Escape")
    dialog = pyquest_page.get_by_role("dialog", name="放弃裂隙？", exact=True)
    dialog.get_by_role("button", name="放弃", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    expect(pyquest_page.locator(f"{GAME} section[data-pq-rift-stage]")).to_have_count(0), "裂隙屏幕已销毁"
    expect(node(pyquest_page, "w01")).to_have_attribute("data-pq-rift", "available"), "放弃不记完成：节点仍是「可挑战」线稿角标"
    after = read_archive(pyquest_page)
    assert_untouched_by_rift(after, archive)
    assert after["inventory"] == {"hourglass": 1, "shield": 1}, "放弃不退还时间沙漏，护盾未抵挡不消耗"
    assert after["levels"]["w01"]["rift"] == GDD_LEVEL_SHAPE["rift"], "放弃：不记完成、不保存草稿"
    assert pyquest_page.evaluate("() => PyQuestRift.current(PyQuestGame.active)") is None
    expect(node(pyquest_page, "w01")).not_to_have_attribute("data-pq-rift", "done")

    # 没有时间沙漏：按钮禁用并提示可在集市购买（准备页已用沙漏后离开也先确认）
    continue_with_archive(pyquest_page, pyquest_url, base_archive({"w01": level_entry()}))
    section = enter_rift_prep(pyquest_page)
    expect(section.locator("[data-pq-item='hourglass']")).to_be_disabled()
    expect(section.locator("#pq-rift-hourglass-hint")).to_have_text("没有时间沙漏（可在集市购买）")
    expect(section.locator("[data-pq-item='shield']")).to_be_disabled()
    expect(section.locator("#pq-rift-shield-hint")).to_have_text("没有护盾（可在集市购买）")
    assert read_archive(pyquest_page)["inventory"] == {}


def test_shield_absorbs_exactly_one_miss_counts_it_correct_and_is_consumed(pyquest_page: Page, pyquest_url: str) -> None:
    """启用护盾后进入裂隙：第一次答错显示「护盾抵挡」、选项标为被抵挡、护盾状态变 used、库存 −1；
    第二次答错就是普通答错（护盾只抵一次）；完成结算「答对 9 / 10」+「护盾抵挡 1 次」，bestCorrect = 9。"""
    archive = base_archive({"w01": level_entry()}, inventory={"shield": 1})
    continue_with_archive(pyquest_page, pyquest_url, archive)
    record_sfx(pyquest_page)
    section = enter_rift_prep(pyquest_page)
    shield = section.locator("[data-pq-item='shield']")
    expect(shield).to_have_text("启用护盾（剩余 1）")
    expect(shield).to_have_attribute("aria-describedby", "pq-rift-shield-hint")
    expect(section.locator("#pq-rift-shield-hint")).to_contain_text("只在抵挡时消耗")
    shield.click()
    expect(shield).to_have_text("已启用护盾")
    assert read_archive(pyquest_page)["inventory"] == {"shield": 1}, "启用不消耗"
    section.locator("[data-pq-item='shield']").click()
    expect(shield).to_have_attribute("aria-pressed", "false"), "再点一次取消启用"
    shield.click()
    freeze_clock(pyquest_page)
    section.locator("[data-pq-action='start']").click()

    section = rift_region(pyquest_page)
    expect(section.locator("[data-pq-rift-shield]")).to_have_attribute("data-pq-rift-shield", "armed")
    expect(section.locator("[data-pq-rift-shield]")).to_contain_text("护盾已启用")
    answer(pyquest_page, False)  # 第一次答错：护盾抵挡
    feedback = section.locator("[data-pq-feedback]")
    expect(feedback).to_contain_text("护盾抵挡")
    expect(feedback).to_contain_text("记为答对")
    expect(feedback).to_contain_text("正确答案：")
    expect(feedback).to_have_class(re.compile(r"\bis-notice\b"))
    expect(section.locator("button[data-pq-option].is-shielded")).to_have_count(1)
    expect(section.locator("button[data-pq-option].is-answer")).to_have_count(1)
    expect(section.locator("[data-pq-rift-shield]")).to_have_attribute("data-pq-rift-shield", "used")
    expect(section.locator("[data-pq-rift-shield]")).to_contain_text("护盾已抵挡一次")
    assert read_archive(pyquest_page)["inventory"] == {"shield": 0}, "抵挡时才消耗"
    next_question(pyquest_page)
    answer(pyquest_page, False)  # 第二次答错：普通答错，没有护盾了
    expect(section.locator("[data-pq-feedback]")).to_contain_text("回答错误")
    expect(section.locator("[data-pq-feedback]")).not_to_contain_text("护盾抵挡")
    expect(section.locator("[data-pq-feedback]")).to_have_class(re.compile(r"\bis-wrong\b"))
    expect(section.locator("button[data-pq-option].is-wrong")).to_have_count(1)
    next_question(pyquest_page)
    play(pyquest_page, [True] * 8)
    assert sfx_played(pyquest_page).count("unlock") == 1, "护盾抵挡一声解锁音；答错闷响两次"

    section.locator("[data-pq-action='submit']").click()
    result = rift_result(pyquest_page)
    expect(result).to_have_attribute("data-pq-rift-correct", "9")
    expect(result.locator(".pq-result__score")).to_have_text("答对 9 / 10 题")
    expect(result.locator(".pq-result__badge.is-shield")).to_have_text("护盾抵挡 1 次")
    expect(result.locator("[data-pq-rift-badge]")).to_contain_text("最佳答对 9 题")
    after = read_archive(pyquest_page)
    assert_untouched_by_rift(after, archive)
    assert after["levels"]["w01"]["rift"] == {**GDD_LEVEL_SHAPE["rift"], "completed": True, "completions": 1, "bestCorrect": 9}
    assert after["inventory"]["shield"] == 0, "护盾抵挡后消耗"
    assert set(after["inventory"]) - {"shield"} <= set(pyquest_page.evaluate("() => PyQuestDrop.pool().map(i => i.id)")), "多出来的只能是掉落"
    assert PyQuestRift_result(pyquest_page)["shieldUsed"] is True


# ---------------------------------------------------------------- 键盘 / 窄屏


def tab_until(page: Page, selector: str, within, limit: int = 30) -> None:
    for _ in range(limit):
        if page.evaluate("([sel, root]) => document.activeElement && root.querySelector(sel) === document.activeElement", [selector, within]):
            return
        page.keyboard.press("Tab")
    raise AssertionError(f"Tab 未到达 {selector}")


def test_keyboard_only_rift_from_map_to_result(pyquest_page: Page, pyquest_url: str) -> None:
    """只用键盘：Tab 到 W01 节点 → Enter 开面板 → Tab 到「进入裂隙」→ Enter → 准备页焦点在「开始挑战」→
    Shift+Tab 到沙漏 Enter 用掉（焦点落到说明）→ Tab 回「开始挑战」→ Enter →
    逐题 Tab 到正确选项 Enter（焦点落到下一题 / 提交）→ 提交 → 结算页焦点在「返回地图」→ Enter 回地图，节点带裂隙徽记。"""
    archive = base_archive({"w01": level_entry()}, inventory={"hourglass": 1})
    continue_with_archive(pyquest_page, pyquest_url, archive)
    page = pyquest_page
    focused = None
    for _ in range(12):
        page.keyboard.press("Tab")
        if page.evaluate("document.activeElement && document.activeElement.classList.contains('pq-node')"):
            focused = page.evaluate("document.activeElement.getAttribute('data-pq-level')")
            break
    assert focused is not None, "Tab 必须能到达关卡节点"
    if focused != "w01":
        page.keyboard.press("Home")
    page.keyboard.press("Enter")
    title = page.evaluate("() => { const l = PyQuestCampaign.levelById('w01'); return PyQuestCampaign.weekLabel(l) + ' · ' + l.title; }")
    panel = page.get_by_role("dialog", name=title, exact=True)
    expect(panel.locator("[data-pq-action='rift']")).to_be_enabled()
    for _ in range(8):
        if panel.locator("[data-pq-action='rift']").evaluate("el => el === document.activeElement"):
            break
        page.keyboard.press("Tab")
    expect(panel.locator("[data-pq-action='rift']")).to_be_focused()
    page.keyboard.press("Enter")
    section = rift_region(page)
    expect(section.locator("[data-pq-action='start']")).to_be_focused()
    page.keyboard.press("Shift+Tab")  # 没有护盾 → 护盾按钮禁用不进 Tab 序：直接到沙漏
    expect(section.locator("[data-pq-item='hourglass']")).to_be_focused()
    page.keyboard.press("Enter")
    expect(section.locator("#pq-rift-hourglass-hint")).to_be_focused()
    expect(section.locator("#pq-rift-hourglass-hint")).to_contain_text("已消耗")
    page.keyboard.press("Tab")
    expect(section.locator("[data-pq-action='start']")).to_be_focused()
    freeze_clock(page)
    page.keyboard.press("Enter")

    section = rift_region(page)
    expect(section.locator("[data-pq-question]")).to_be_focused()
    for i in range(10):
        page.keyboard.press("Tab")
        expect(section.locator("button[data-pq-option]").first).to_be_focused()
        position = option_texts(page).index(w01_answers()[current_question(page)])
        for _ in range(position):
            page.keyboard.press("Tab")
        page.keyboard.press("Enter")
        expect(section.locator("[data-pq-feedback]")).to_contain_text("回答正确")
        if i < 9:
            expect(section.locator("[data-pq-action='next']")).to_be_focused()
        else:
            expect(section.locator("[data-pq-action='submit']")).to_be_focused()
        page.keyboard.press("Enter")
    result = rift_result(page)
    expect(result).to_be_visible()
    expect(result.get_by_role("button", name="返回地图", exact=True)).to_be_focused()
    drop_item = result.locator("[data-pq-drop] .pq-drop").get_attribute("data-pq-drop-item")  # None = 本次无掉落
    page.keyboard.press("Enter")
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    expect(node(page, "w01")).to_have_attribute("data-pq-rift", "done")
    after = read_archive(page)
    assert after["levels"]["w01"]["rift"]["completions"] == 1
    assert after["inventory"] == ({"hourglass": 1} if drop_item == "hourglass" else {}), "沙漏已消耗；多出来的只能是掉落"
    assert_untouched_by_rift(after, archive)


def test_narrow_viewport_rift_screens_stack_without_horizontal_overflow(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：准备页的道具按钮纵向排列、选项纵向单列、下一题 / 提交完整可见；结算页各节拍落在 390px 内；无横向滚动。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    archive = base_archive({"w01": level_entry()}, inventory={"hourglass": 1, "shield": 1})
    continue_with_archive(pyquest_page, pyquest_url, archive)
    expect(pyquest_page.get_by_text("横屏体验更佳", exact=True)).to_be_visible()
    section = enter_rift_prep(pyquest_page)
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    hourglass = section.locator("[data-pq-item='hourglass']").bounding_box()
    shield = section.locator("[data-pq-item='shield']").bounding_box()
    assert hourglass and shield and shield["y"] >= hourglass["y"] + hourglass["height"] - 1, "道具按钮纵向堆叠"
    for selector in ("[data-pq-item='hourglass']", "[data-pq-item='shield']", "[data-pq-action='start']"):
        box = section.locator(selector).bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, selector
    section.locator("[data-pq-action='start']").click()
    section = rift_region(pyquest_page)
    section.locator("[data-pq-question]").first.wait_for(timeout=15_000)
    first = section.locator("button[data-pq-option]").nth(0).bounding_box()
    second = section.locator("button[data-pq-option]").nth(1).bounding_box()
    assert first and second and second["y"] >= first["y"] + first["height"] - 1, "选项纵向堆叠"
    assert first["x"] >= 0 and first["x"] + first["width"] <= 390
    for selector in ("[data-pq-rift-timer]", "[data-pq-action='submit']"):
        box = section.locator(selector).bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, selector
    play(pyquest_page, [True] * 10)
    section.locator("[data-pq-action='submit']").click()
    result = rift_result(pyquest_page)
    for selector in ("[data-pq-rift-badge]", "[data-pq-drop]", "[data-pq-tip]"):
        box = result.locator(selector).bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, selector
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
