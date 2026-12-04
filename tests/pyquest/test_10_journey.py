"""T10 · 课程旅程渲染器 + W01 内容：关卡面板「进入」课程旅程后按序呈现节拍
（小蟒旁白 / 要点 / 代码 / 嵌入演示 / 理解检查 / 课堂实录 / 地区过场 / 运行场宿主页），
进度 n/N，「返回地图」保存已看节拍；看过 ≥80% 且答完全部理解检查即完成，首次 +20 金币；
理解检查不计金币不计星级。

接缝（seam 1）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动。
断言玩家可见的 UI；PyQuestCore.validateArchive / PyQuestMap.displayStars 是工单明文
公开给后续工单的接口，也算接缝。
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path

import pytest
from playwright.sync_api import Locator, Page, expect


pytestmark = pytest.mark.pyquest

ARCHIVE_KEY = "pyquest:archive:v1"
GAME = "[data-pyquest-game]"
FIXTURES = Path(__file__).parent / "fixtures"
W01_JOURNEY = Path(__file__).resolve().parents[2] / "docs" / "pyquest" / "game" / "w01.journey.json"


# ---------------------------------------------------------------- 驱动小工具


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def start_game(page: Page, pyquest_url: str) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def node(page: Page, level: str) -> Locator:
    return page.locator(f"{GAME} .pq-node[data-pq-level='{level}']")


def import_fixture_and_continue(page: Page, pyquest_url: str, name: str) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="冒险档案", exact=True).click()
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files(
        {"name": name, "mimeType": "application/json", "buffer": (FIXTURES / name).read_bytes()}
    )
    dialog = page.get_by_role("dialog", name="导入冒险档案", exact=True)
    expect(dialog).to_be_visible()
    page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(page.get_by_role("region", name="冒险档案", exact=True).get_by_role("status")).to_contain_text("导入完成")
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def wait_view_settled(page: Page) -> None:
    """等地图镜头动画落定（data-pq-anim 在动画进行中出现、落定后移除）。"""
    page.wait_for_function("selector => !document.querySelector(selector).hasAttribute('data-pq-anim')", arg=f"{GAME} .pq-map")
    page.wait_for_timeout(50)


def open_level_panel(page: Page, level: str, title: str) -> Locator:
    panel = page.get_by_role("dialog", name=f"{level.upper()} · {title}", exact=True)
    # 地图默认对准前沿；离屏节点先经公开接缝把视口平移过去（等价于用户拖拽 / 滚轮）
    wait_view_settled(page)
    on_stage = node(page, level).evaluate("el => { const r = el.getBoundingClientRect(); const s = document.querySelector('[data-pq-stage]').getBoundingClientRect(); return r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom; }")
    if not on_stage:
        page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id, { instant: true })", level)
    node(page, level).click()
    expect(panel).to_be_visible()
    return panel


def site_root(pyquest_url: str) -> str:
    """挂载页地址 …/courses-wiki/pyquest/ → 站点根 …/courses-wiki/"""
    assert pyquest_url.endswith("pyquest/")
    return pyquest_url[: -len("pyquest/")]


def open_journey(page: Page, level: str, title: str) -> Locator:
    panel = open_level_panel(page, level, title)
    panel.locator("[data-pq-action='journey']").click()
    region = page.get_by_role("region", name=f"课程旅程 {level.upper()} · {title}", exact=True)
    expect(region).to_be_visible()
    expect(region).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    return region


def journey(region: Locator) -> dict:
    raw = region.get_attribute("data-pq-progress")
    assert raw, "课程旅程必须暴露进度 data-pq-progress=\"n,N\""
    n, total = (int(part) for part in raw.split(","))
    return {"n": n, "total": total, "beat": region.locator("[data-pq-beat-kind]").get_attribute("data-pq-beat")}


def beat(region: Locator) -> Locator:
    return region.locator("[data-pq-beat-kind]")


def next_beat(page: Page, region: Locator) -> None:
    page.get_by_role("button", name="下一节拍", exact=True).click()


def prev_beat(page: Page, region: Locator) -> None:
    page.get_by_role("button", name="上一节拍", exact=True).click()


def jump_to(page: Page, region: Locator, index: int) -> None:
    region.locator("[data-pq-journey-tick]").nth(index).click()


def coins(page: Page) -> int:
    return int(page.locator(f"{GAME} [data-pq-coin-value]").inner_text())


def stored_archive(page: Page) -> dict:
    return page.evaluate("key => JSON.parse(localStorage.getItem(key))", ARCHIVE_KEY)


def w01_beats() -> list[dict]:
    return json.loads(W01_JOURNEY.read_text(encoding="utf-8"))["beats"]


def w01_first(kind: str) -> int:
    return next(i for i, b in enumerate(w01_beats()) if b["kind"] == kind)


# ---------------------------------------------------------------- 进入课程旅程


def test_fresh_archive_opens_w01_journey_from_level_panel(pyquest_page: Page, pyquest_url: str) -> None:
    """新档案：W01 面板的「课程旅程」可进入；旅程以小蟒旁白开场，进度 1/N，顶部有「返回地图」
    与可用的「完整课件」（#54：游戏内弹层打开周课件，见 test_16_deck），地区强调色与关卡标题进入旅程。"""
    start_game(pyquest_page, pyquest_url)
    panel = open_level_panel(pyquest_page, "w01", "导论 · AI 时代为什么学编程")
    entry = panel.locator("[data-pq-action='journey']")
    expect(entry).to_be_enabled()
    expect(entry).to_have_attribute("aria-describedby", "pq-action-hint-journey")
    expect(panel.locator("#pq-action-hint-journey")).to_contain_text("节拍")

    entry.click()
    region = pyquest_page.get_by_role("region", name="课程旅程 W01 · 导论 · AI 时代为什么学编程", exact=True)
    expect(region).to_be_visible()
    expect(region).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)

    beats = w01_beats()
    assert beats[0]["kind"] == "narration", "W01 旅程以旁白开场"
    progress = journey(region)
    assert progress == {"n": 1, "total": len(beats), "beat": beats[0]["id"]}
    expect(region.get_by_role("progressbar")).to_have_attribute("aria-valuenow", "1")
    expect(region.get_by_role("progressbar")).to_have_attribute("aria-valuemax", str(len(beats)))

    first = beat(region)
    expect(first).to_have_attribute("data-pq-beat-kind", "narration")
    expect(first.locator(".pq-beat__speaker")).to_have_text(beats[0].get("speaker", "小蟒"))
    expect(first.locator(".pq-beat__text")).to_contain_text(beats[0]["text"][:24])
    expect(first.locator(".pq-beat__avatar")).to_have_attribute("aria-hidden", "true")

    expect(region.get_by_role("button", name="返回地图", exact=True)).to_be_visible()
    deck = region.get_by_role("button", name="完整课件", exact=True)
    expect(deck).to_be_enabled()  # #54：完整课件在游戏内弹层打开
    expect(deck).to_have_attribute("aria-describedby", "pq-journey-deck-hint")
    expect(region.locator("#pq-journey-deck-hint")).not_to_have_text("即将开放")
    expect(region.locator("[data-pq-journey-tab]")).to_have_count(0), "单课件周不渲染课件切换"
    expect(region.locator(".pq-journey__eyebrow")).to_contain_text("启程营地")
    expect(region.locator(".pq-journey__title")).to_have_text("导论 · AI 时代为什么学编程")
    assert region.evaluate("el => el.style.getPropertyValue('--pq-accent').trim()") == "#e07a2f"

    # 节拍访问是合并落盘（去抖）：等档案里出现首拍再断言完整形状
    pyquest_page.wait_for_function(
        "key => { const a = JSON.parse(localStorage.getItem(key)); return !!(a.levels.w01 && a.levels.w01.journey.visited.includes('w01-b01')); }",
        arg=ARCHIVE_KEY,
    )
    archive = stored_archive(pyquest_page)
    assert archive["levelId"] == "w01", "进入某关的模块要设置 archive.levelId"
    assert archive["levels"]["w01"]["journey"] == {"visited": [beats[0]["id"]], "completed": False, "rewarded": False}
    text = region.inner_text()
    assert "成绩构成" not in text and "考核方式" not in text and "评分比例" not in text


# ---------------------------------------------------------------- 走完全程：完成与奖励


def check_index(beats: list[dict], n: int) -> int:
    return [i for i, b in enumerate(beats) if b["kind"] == "check"][n]


def answer(page: Page, region: Locator, beat: dict, option: int) -> None:
    region.locator(f"[data-pq-beat='{beat['id']}'] [data-pq-option='{option}']").click()


def test_stepping_through_all_beats_and_answering_checks_completes_once_for_20_coins(pyquest_page: Page, pyquest_url: str) -> None:
    """逐拍走完 W01 并答对两道理解检查：看过 ≥80%（13 拍即第 11 拍）且全部 check 已答 → 完成，
    金币恰好 +20 且仅首次；理解检查本身不发金币；试炼星级记录不动；重开不再发放。"""
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", "导论 · AI 时代为什么学编程")
    beats = w01_beats()
    checks = [b for b in beats if b["kind"] == "check"]
    assert len(checks) == 2
    threshold = math.ceil(len(beats) * 0.8)  # 看过 ≥80% 节拍

    # 每种节拍都渲染出对应的卡
    for index, b in enumerate(beats):
        assert journey(region)["n"] == index + 1
        card = beat(region)
        expect(card).to_have_attribute("data-pq-beat", b["id"])
        expect(card).to_have_attribute("data-pq-beat-kind", b["kind"])
        if b["kind"] == "point":
            expect(card.locator("h3")).to_have_text(b["title"])
            expect(card.locator(".pq-beat__body")).to_contain_text(b["body"].replace("`", "")[:30])
            if "`" in b["body"]:
                expect(card.locator(".pq-beat__body code").first).to_have_text(b["body"].split("`")[1]), "行内反引号 → <code>"
            assert card.locator(".pq-beat__body *").evaluate_all("els => els.every(e => e.tagName === 'P' || e.tagName === 'CODE')"), "正文只允许 p 与行内 code"
            if b.get("code"):
                expect(card.locator("pre.pq-beat__code")).to_have_text(b["code"])
        elif b["kind"] == "code":
            expect(card.locator("pre.pq-beat__code")).to_have_text(b["code"])
            expect(card.locator(".pq-beat__note")).to_contain_text(b["note"][:20])
        elif b["kind"] == "playground":
            # #54：占位卡换成运行场宿主页 iframe（只读代码保留为复制源）
            expect(card.locator("pre.pq-beat__code")).to_have_text(b["code"])
            expect(card.locator("iframe[data-pq-playground-host]")).to_have_attribute(
                "src", re.compile(r"/pyquest/lab/playground\.html\?id=" + re.escape(b["id"]) + r"$")
            )
        elif b["kind"] == "demo":
            # #84：W01 的解释器演示节拍改为原生演示（native=interpreter-pipeline）——不再建 iframe；标题条写节拍标题，提示照旧
            assert b["native"] == "interpreter-pipeline" and "src" not in b, "W01 的演示节拍是原生演示（#84）"
            expect(card.locator("iframe")).to_have_count(0)
            expect(card.locator("[data-pq-native='interpreter-pipeline']")).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
            expect(card.locator(".pq-native__bar .pq-native__title")).to_have_text(b["title"])
            expect(card.locator(".pq-beat__hint")).to_contain_text(b["hint"][:20])
        elif b["kind"] == "scene":
            expect(card.locator(".pq-beat__art svg")).to_have_attribute("aria-hidden", "true")
            expect(card.locator("figcaption")).to_have_text(b["caption"])
            art, box = card.locator(".pq-beat__art").bounding_box(), card.bounding_box()
            assert art and box and art["width"] >= box["width"] * 0.9, "插画卡撑满节拍卡（Material 的 figure 固定宽度不得渗入）"
            assert card.locator(".pq-beat__art").evaluate("el => el.style.getPropertyValue('--pq-accent') || getComputedStyle(el).getPropertyValue('--pq-accent')").strip() == "#e07a2f"
        elif b["kind"] == "check":
            options = card.locator("[data-pq-option]")
            expect(options).to_have_count(4)
            for i, opt in enumerate(b["opts"]):
                expect(options.nth(i)).to_contain_text(opt[:12])
            feedback = card.locator("[role='status'].pq-beat__feedback")
            expect(feedback).to_be_hidden()
            answer(pyquest_page, region, b, b["a"])
            expect(feedback).to_be_visible()
            expect(feedback.locator(".pq-beat__verdict")).to_have_text("答对了")
            expect(feedback.locator(".pq-beat__explain")).to_contain_text(b["explain"][:20])
            expect(card.locator(f"[data-pq-option='{b['a']}']")).to_have_class(re.compile(r"\bis-correct\b"))
            for i in range(4):
                expect(options.nth(i)).to_be_disabled(), "作答后锁定"
            expect(feedback).to_have_attribute("aria-live", "polite")
            assert coins(pyquest_page) == 0, "理解检查不计金币"
        if index + 1 < threshold:
            assert region.get_attribute("data-pq-journey-completed") == "false", f"第 {index + 1} 拍还未到 80%"
        if index + 1 == threshold - 1:
            assert coins(pyquest_page) == 0, "80% 之前不发奖励"
        if index + 1 == threshold:
            assert region.get_attribute("data-pq-journey-completed") == "true", f"第 {threshold} 拍（≥80%）即完成"
            card_completion = region.locator(".pq-journey__completion")
            expect(card_completion).to_be_visible()
            expect(card_completion).to_contain_text("课程旅程完成")
            expect(card_completion).to_contain_text("+20")
            expect(region.locator(".pq-journey__done")).to_have_text("已完成")
            assert coins(pyquest_page) == 20
        if index + 1 < len(beats):
            next_beat(pyquest_page, region)
    assert coins(pyquest_page) == 20
    expect(region.locator(".pq-journey__done")).to_have_text("已完成")
    expect(pyquest_page.get_by_role("button", name="下一节拍", exact=True)).to_be_disabled()

    pyquest_page.wait_for_function(
        "key => { const j = JSON.parse(localStorage.getItem(key)).levels.w01.journey; return j.completed && j.rewarded && j.visited.length === 13; }",
        arg=ARCHIVE_KEY,
    )
    archive = stored_archive(pyquest_page)
    assert archive["coins"] == 20
    assert archive["levels"]["w01"]["journey"]["visited"] == [b["id"] for b in beats]
    assert archive["levels"]["w01"]["trial"]["best"]["attempts"] == 0, "课程旅程不写试炼记录"
    assert archive["levels"]["w01"]["trial"]["best"]["stars"] == 0
    assert pyquest_page.evaluate("PyQuestMap.displayStars(PyQuestGame.active.state, 'w01')") == 0

    # 重开：不再发放、无完成卡、已完成徽记；关卡面板提示随之更新
    region.get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert stored_archive(pyquest_page)["coins"] == 20
    panel = open_level_panel(pyquest_page, "w01", "导论 · AI 时代为什么学编程")
    expect(panel.locator("#pq-action-hint-journey")).to_have_text("已完成 · 可重温")
    expect(panel.locator("[data-pq-action='journey']")).to_have_text("重温")
    panel.locator("[data-pq-action='journey']").click()
    region = pyquest_page.get_by_role("region", name="课程旅程 W01 · 导论 · AI 时代为什么学编程", exact=True)
    expect(region).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    assert journey(region) == {"n": len(beats), "total": len(beats), "beat": beats[-1]["id"]}, "重开停在最远看过的节拍"
    expect(region.locator(".pq-journey__completion")).to_have_count(0)
    expect(region.locator(".pq-journey__done")).to_have_text("已完成")
    assert coins(pyquest_page) == 20
    jump_to(pyquest_page, region, check_index(beats, 0))
    card = beat(region)
    expect(card.locator("[data-pq-option]").first).to_be_disabled(), "答过的检查保持锁定"
    expect(card.locator(f"[data-pq-option='{checks[0]['a']}']")).to_have_class(re.compile(r"\bis-correct\b"))
    expect(card.locator(".pq-beat__feedback")).to_contain_text(checks[0]["explain"][:20])
    assert coins(pyquest_page) == 20
    pyquest_page.wait_for_timeout(400)
    assert stored_archive(pyquest_page)["coins"] == 20 and stored_archive(pyquest_page)["levels"]["w01"]["journey"]["rewarded"] is True


# ---------------------------------------------------------------- 中途离开：续看


def test_leaving_at_beat_3_and_returning_resumes_at_beat_3(pyquest_page: Page, pyquest_url: str) -> None:
    """走到第 3 拍点「返回地图」：已看节拍落盘；再进面板提示「已看 3 / 13」，进入后停在第 3 拍；
    刷新页面后依然从第 3 拍续看；看过的拍在节拍轨上有标记。"""
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", "导论 · AI 时代为什么学编程")
    beats = w01_beats()
    next_beat(pyquest_page, region)
    next_beat(pyquest_page, region)
    assert journey(region) == {"n": 3, "total": 13, "beat": "w01-b03"}
    expect(region.locator("[data-pq-journey-tick]").nth(0)).to_have_class(re.compile(r"\bis-visited\b"))
    expect(region.locator("[data-pq-journey-tick]").nth(2)).to_have_attribute("aria-current", "step")

    region.get_by_role("button", name="返回地图", exact=True).click()
    map_region = pyquest_page.get_by_role("region", name="地图", exact=True)
    expect(map_region).to_be_visible()
    assert stored_archive(pyquest_page)["levels"]["w01"]["journey"]["visited"] == ["w01-b01", "w01-b02", "w01-b03"], "返回地图立即写出已看节拍"
    expect(map_region.locator("[data-pq-avatar]")).to_have_attribute("data-pq-level", "w01")

    panel = open_level_panel(pyquest_page, "w01", "导论 · AI 时代为什么学编程")
    expect(panel.locator("#pq-action-hint-journey")).to_have_text("已看 3 / 13 个节拍 · 继续")
    expect(panel.locator("[data-pq-action='journey']")).to_have_text("继续")
    panel.locator("[data-pq-action='journey']").click()
    region = pyquest_page.get_by_role("region", name="课程旅程 W01 · 导论 · AI 时代为什么学编程", exact=True)
    expect(region).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    assert journey(region) == {"n": 3, "total": 13, "beat": "w01-b03"}
    expect(region.locator(".pq-journey__done")).to_have_text("进行中")
    assert coins(pyquest_page) == 0

    # 刷新（模拟关掉页面再打开）：续看位置来自档案
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    region = open_journey(pyquest_page, "w01", "导论 · AI 时代为什么学编程")
    assert journey(region)["n"] == 3

    # 上一节拍 / 下一节拍 / 节拍轨跳转 / 方向键
    prev_beat(pyquest_page, region)
    assert journey(region)["n"] == 2
    pyquest_page.keyboard.press("ArrowRight")
    assert journey(region)["n"] == 3
    pyquest_page.keyboard.press("ArrowRight")
    assert journey(region)["n"] == 4, "方向键 → 下一拍"
    jump_to(pyquest_page, region, 12)
    assert journey(region) == {"n": 13, "total": 13, "beat": "w01-b13"}
    expect(pyquest_page.get_by_role("button", name="下一节拍", exact=True)).to_be_disabled()
    assert region.get_attribute("data-pq-journey-completed") == "false", "跳到末尾但未答检查、不足 80%：不算完成"
    assert coins(pyquest_page) == 0


# ---------------------------------------------------------------- 理解检查：不计金币不计星级


def test_check_answers_never_change_stars_or_coins(pyquest_page: Page, pyquest_url: str) -> None:
    """答错再答对：反馈分别为「答错了」「答对了」并锁定；全程金币 0、关卡星级 0、试炼记录不动。"""
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", "导论 · AI 时代为什么学编程")
    beats = w01_beats()
    check = beats[check_index(beats, 0)]
    jump_to(pyquest_page, region, check_index(beats, 0))
    card = beat(region)
    wrong = (check["a"] + 1) % 4
    answer(pyquest_page, region, check, wrong)
    feedback = card.locator(".pq-beat__feedback")
    expect(feedback.locator(".pq-beat__verdict")).to_have_text("答错了")
    expect(card.locator(f"[data-pq-option='{wrong}']")).to_have_class(re.compile(r"\bis-wrong\b"))
    expect(card.locator(f"[data-pq-option='{check['a']}']")).to_have_class(re.compile(r"\bis-correct\b"))
    for i in range(4):
        expect(card.locator(f"[data-pq-option='{i}']")).to_be_disabled(), "答错也锁定，不可改选"
    assert coins(pyquest_page) == 0
    assert pyquest_page.evaluate("PyQuestMap.displayStars(PyQuestGame.active.state, 'w01')") == 0

    jump_to(pyquest_page, region, check_index(beats, 1))
    check2 = beats[check_index(beats, 1)]
    answer(pyquest_page, region, check2, check2["a"])
    expect(beat(region).locator(".pq-beat__verdict")).to_have_text("答对了")
    assert coins(pyquest_page) == 0
    pyquest_page.wait_for_function(
        "key => JSON.parse(localStorage.getItem(key)).levels.w01.journey.visited.length === 3",
        arg=ARCHIVE_KEY,
    )
    archive = stored_archive(pyquest_page)
    assert archive["coins"] == 0
    # b01 在打开时计入已看；两道检查各在作答后计入
    assert archive["levels"]["w01"]["journey"] == {"visited": [beats[0]["id"], check["id"], check2["id"]], "completed": False, "rewarded": False}
    assert archive["levels"]["w01"]["trial"] == {
        "best": {"correct": 0, "total": 0, "stars": 0, "perfect": False, "unassistedStars": 0,
                 "displayStars": 0, "starBoosted": False, "assisted": False, "attempts": 0},
        "draft": None, "lastOrder": [],
    }, "理解检查不碰试炼记录"
    assert pyquest_page.evaluate("[PyQuestMap.displayStars(PyQuestGame.active.state, 'w01'), PyQuestMap.stateOf(PyQuestGame.active.state, 'w01')]") == [0, "available"]


# ---------------------------------------------------------------- 其他周的旅程 JSON（导入驱动）


def test_w02_journey_renders_interpreter_demo_natively(pyquest_page: Page, pyquest_url: str) -> None:
    """W01 已通关的档案：W02 旅程可进入；第 13 拍带 native=interpreter-pipeline（#81），不建 iframe：
    容器 div.pq-native[data-pq-native=interpreter-pipeline] 就绪、标题条写节拍标题；演示在旅程里可交互
    （下一步改变步数，步数按原件 0 / 7 起算）；全程不发金币。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-cleared.json")
    region = open_journey(pyquest_page, "w02", "环境与工具链")
    w02 = json.loads((Path(__file__).resolve().parents[2] / "docs" / "pyquest" / "game" / "w02.journey.json").read_text(encoding="utf-8"))
    demo = next(i for i, b in enumerate(w02["beats"]) if b["kind"] == "demo")
    assert w02["beats"][demo]["native"] == "interpreter-pipeline" and "src" not in w02["beats"][demo], "W02 的解释器演示改为原生演示（#81）"
    expect(region.locator(".pq-journey__eyebrow")).to_contain_text("工匠镇")
    jump_to(pyquest_page, region, demo)
    card = beat(region)
    expect(card).to_have_attribute("data-pq-beat-kind", "demo")
    expect(card.locator("iframe")).to_have_count(0), "原生演示不含 iframe"
    host = card.locator("[data-pq-native='interpreter-pipeline']")
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    expect(host.locator(".pq-native__bar .pq-native__title")).to_have_text(w02["beats"][demo]["title"])
    root = host.locator("[data-pq-ip]")
    expect(root.locator("[data-pq-ip-stepno]")).to_have_text("0 / 7")
    root.locator("[data-pq-ip-next]").click()
    expect(root.locator("[data-pq-ip-stepno]")).to_have_text("1 / 7")
    assert coins(pyquest_page) == 90, "看演示不发金币"


def test_w03_journey_renders_fieldnote_cards_and_w07_deck_tabs(pyquest_page: Page, pyquest_url: str) -> None:
    """W01–W02 已通关的档案：W03 旅程的课堂实录卡清楚标注「课堂实录」、安老师与授课日期（2026-09-23）、
    场景注脚；W07（两份课件）渲染两个可用的课件切换 tab 与两个完整课件按钮（#54 接线），标签来自 deckTabs。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    region = open_journey(pyquest_page, "w03", "类型与数据结构")
    w03 = json.loads((Path(__file__).resolve().parents[2] / "docs" / "pyquest" / "game" / "w03.journey.json").read_text(encoding="utf-8"))
    notes = [i for i, b in enumerate(w03["beats"]) if b["kind"] == "fieldnote"]
    assert len(notes) == 3
    for i in notes:
        jump_to(pyquest_page, region, i)
        card = beat(region)
        note = w03["beats"][i]
        expect(card).to_have_attribute("data-pq-beat-kind", "fieldnote")
        expect(card.locator(".pq-beat__fieldlabel")).to_have_text("课堂实录")
        expect(card.locator("time")).to_have_attribute("datetime", note["date"])
        expect(card.locator("time")).to_have_text(note["date"])
        expect(card.locator("blockquote.pq-beat__quote")).to_have_text(note["text"])
        expect(card.locator("footer.pq-beat__context strong")).to_have_text("安老师")
        expect(card.locator("footer.pq-beat__context")).to_contain_text(note["context"])
    # W03 还含运行场宿主与 3D 演示：同样可读
    playground = next(i for i, b in enumerate(w03["beats"]) if b["kind"] == "playground")
    jump_to(pyquest_page, region, playground)
    expect(beat(region).locator("iframe[data-pq-playground-host]")).to_have_attribute(
        "data-pq-playground-host", w03["beats"][playground]["id"]
    )
    scene = next(i for i, b in enumerate(w03["beats"]) if b["kind"] == "scene")
    jump_to(pyquest_page, region, scene)
    expect(beat(region).locator("figure.pq-beat__scene")).to_have_attribute("data-pq-art", w03["beats"][scene]["art"])
    expect(beat(region).locator("figcaption")).to_have_text(w03["beats"][scene]["caption"])

    region.get_by_role("button", name="返回地图", exact=True).click()
    region = open_journey(pyquest_page, "w07", "数据可视化与虚拟环境")
    tabs = region.locator("[data-pq-journey-tab]")
    expect(tabs).to_have_count(2)
    expect(tabs.nth(0)).to_have_text("A 段 · 数据可视化")
    expect(tabs.nth(1)).to_have_text("B 段 · 虚拟环境与依赖管理")
    for i in range(2):
        expect(tabs.nth(i)).to_have_attribute("role", "tab")
        expect(tabs.nth(i)).to_have_attribute("aria-selected", "false")  # 弹层未开：无选中 tab
        expect(tabs.nth(i)).to_be_enabled()
    decks = region.locator("[data-pq-journey-deck]")
    expect(decks).to_have_count(2)
    expect(decks.nth(0)).to_have_attribute("data-pq-journey-deck", "w07.html")
    expect(decks.nth(1)).to_have_attribute("data-pq-journey-deck", "w07-venv.html")
    for i in range(2):
        expect(decks.nth(i)).to_be_enabled()
        expect(decks.nth(i)).to_have_attribute("aria-describedby", "pq-journey-deck-hint")


# ---------------------------------------------------------------- 窄屏与动效减弱


def test_narrow_viewport_reflows_journey_into_a_scrolling_column(pyquest_page: Page, pyquest_url: str) -> None:
    """390px：旅程占满舞台、顶栏折成多行、无横向溢出；旁白卡收成小头像 + 气泡一行；
    代码块在卡内横向滚动而不是撑破页面；原生演示容器不超过 390px；翻到底部能点「下一节拍」。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", "导论 · AI 时代为什么学编程")
    beats = w01_beats()
    expect(pyquest_page.get_by_text("横屏体验更佳", exact=True)).to_be_visible()
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "页面无横向滚动"
    first = beat(region)
    avatar = first.locator(".pq-beat__avatar").bounding_box()
    bubble = first.locator(".pq-beat__bubble").bounding_box()
    card = first.bounding_box()
    assert avatar and bubble and card and avatar["width"] <= 60 and bubble["x"] > avatar["x"] and abs(bubble["y"] - avatar["y"]) < 40, "窄屏旁白：小头像与气泡并排"
    assert bubble["x"] + bubble["width"] <= card["x"] + card["width"] + 1, "气泡不撑出节拍卡"
    assert pyquest_page.evaluate("() => { const h = document.querySelector('[data-pq-screen]'); return h.scrollWidth <= h.clientWidth; }"), "舞台宿主无横向滚动"

    code = next(i for i, b in enumerate(beats) if b["kind"] == "code")
    jump_to(pyquest_page, region, code)
    pre = beat(region).locator("pre.pq-beat__code")
    assert pre.evaluate("el => el.scrollWidth >= el.clientWidth"), "长代码在卡内滚动"
    box = pre.bounding_box()
    assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, "代码块不横向溢出"
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    demo = next(i for i, b in enumerate(beats) if b["kind"] == "demo")
    jump_to(pyquest_page, region, demo)
    native = beat(region).locator("[data-pq-native='interpreter-pipeline']")  # #84 起是原生演示容器，不是 iframe
    expect(native).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    box = native.bounding_box()
    assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, "原生演示容器完整落在 390px 内"
    assert native.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), "原生演示内部无横向溢出"

    check = check_index(beats, 0)
    jump_to(pyquest_page, region, check)
    options = beat(region).locator("[data-pq-option]")
    boxes = [options.nth(i).bounding_box() for i in range(4)]
    assert all(b and b["x"] >= 0 and b["x"] + b["width"] <= 390 for b in boxes), "选项单列不横向溢出"
    assert boxes[1]["y"] >= boxes[0]["y"] + boxes[0]["height"] - 1, "选项纵向排列"

    pyquest_page.get_by_role("button", name="下一节拍", exact=True).click()
    assert journey(region)["n"] == check + 2
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    region.get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def test_reduced_motion_removes_beat_animation_and_transition(pyquest_page: Page, pyquest_url: str) -> None:
    """prefers-reduced-motion：节拍卡无入场动画、进度条无过渡，翻拍仍即时生效；
    常规动效下节拍卡有 pq-beat-in 入场动画（证明减弱开关真的关掉了什么）。"""
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", "导论 · AI 时代为什么学编程")
    assert beat(region).evaluate("el => getComputedStyle(el).animationName") == "pq-beat-in", "常规：有入场动画"
    fill = region.locator(".pq-journey__progress-fill")
    assert fill.evaluate("el => getComputedStyle(el).transitionDuration") != "0s", "常规：进度条有过渡"
    next_beat(pyquest_page, region)
    assert journey(region)["n"] == 2

    pyquest_page.emulate_media(reduced_motion="reduce")
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    region = open_journey(pyquest_page, "w01", "导论 · AI 时代为什么学编程")
    assert journey(region)["n"] == 2, "刷新后从第 2 拍续看"
    article = beat(region)
    assert article.evaluate("el => getComputedStyle(el).animationName") == "none", "动效减弱：无入场动画"
    assert fill.evaluate("el => getComputedStyle(el).transitionDuration") == "0s", "动效减弱：进度条无过渡"
    next_beat(pyquest_page, region)
    assert journey(region)["n"] == 3
    # 无过渡：点击后立刻就是 3/13 的填充宽度
    track = region.locator(".pq-journey__progress").evaluate("el => el.clientWidth")
    width = float(region.locator(".pq-journey__progress-fill").evaluate("el => getComputedStyle(el).width").rstrip("px"))
    assert width == pytest.approx(track * 3 / 13, abs=2)
