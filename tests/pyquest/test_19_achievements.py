"""T19 · 荣耀殿堂（GDD §12 / §13）：28 条成就全部由真实档案状态推导（不预存解锁），公开成就显示进度、
隐藏成就解锁前只留悬念；金币按档位（入门 30 / 阶段 50 / 实验 50 / 精通 80）在殿堂领取一次；称号随最近解锁的成就；
解锁通知排队逐条弹出并可关闭、刷新不丢；导入存档若声称未满足的成就即拒绝；集市上架迷雾罗盘（80），
使用后揭示一条随机隐藏成就的线索并消耗；地图角落的小蟒是彩蛋入口。

接缝（seam 1）：对构建后的 site/ 在真实浏览器中驱动荣耀殿堂 / 集市 / 地图 / 试炼结算；
PyQuestAchievements / PyQuestCore.hooks / PyQuestTrial.onResult / PyQuestRift.onSettle 是工单明文公开的接口。
期望值不靠被测代码算：28 条成就的 id / 名称 / 分档按 GDD §12 表逐条写死在这里。
"""

from __future__ import annotations

import json
import re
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

WEEKS = [f"w{i:02d}" for i in range(1, 17)]
# GDD §12 表（id, 名称, 展示分组）—— 隐藏 4 条在 GDD 里档位是「阶段」，殿堂里单独成组
GDD_ACHIEVEMENTS = [
    ("first-step", "启程", "入门"), ("first-perfect", "完美首战", "入门"), ("first-drop", "意外之喜", "入门"), ("first-lab", "动手派", "入门"),
    ("toolchain", "工具齐全", "阶段"), ("type-whisperer", "看数据先看类型", "阶段"), ("loop-slayer", "循环杀手克星", "阶段"),
    ("exception-proof", "扛得住", "阶段"), ("ethics-three", "伦理三问", "阶段"), ("honest-chart", "不说谎的图", "阶段"),
    ("review-three-step", "审查三步法", "阶段"), ("engine-hood", "拧开引擎盖", "阶段"), ("machine-talk", "机器话", "阶段"),
    ("react-human", "人肉 ReAct", "阶段"), ("three-pits", "联调三坑", "阶段"), ("defense-three", "答辩三问", "阶段"),
    ("rift-walker", "裂隙行者", "阶段"), ("all-journeys", "课堂常客", "阶段"),
    ("rag-handmade", "手搓 RAG", "实验"), ("venv-doctor", "环境医生", "实验"), ("all-labs", "实验全能", "实验"),
    ("full-clear", "全蟒通关", "精通"), ("all-stars", "群星归位", "精通"), ("pure-three-star", "无道具三星", "精通"),
    ("comeback", "逆风翻盘", "隐藏"), ("speed-runner", "速通者", "隐藏"), ("collector", "收藏家", "隐藏"), ("easter-egg", "蟒蛇彩蛋", "隐藏"),
]
GROUP_ORDER = ["入门", "阶段", "实验", "精通", "隐藏"]
GROUP_SIZES = {"入门": 4, "阶段": 14, "实验": 3, "精通": 3, "隐藏": 4}
TIER_REWARDS = {"入门": 30, "阶段": 50, "实验": 50, "精通": 80}
SHOP_SKINS = ["peach", "jade", "ember", "glacier", "ink", "void", "sunburst"]
ALL_SCENES = {  # 注册表里全部场景（lab-wrapped.js / lab-*.js）
    "lab-m0": ["m0-prompt-build", "m0-prompt-diagnose"], "lab-m1": ["m1-interpreter"],
    "lab-m2": ["m2-objects", "m2-base64"], "lab-m3": ["m3-selectors", "m3-pipeline"], "lab-m4": ["m4-venv-conflict", "m4-review-spot"],
    "lab-m5": ["m5-rag-retrieval", "m5-react-walkthrough"], "lab-m6": ["m6-integration-pits"], "lab-m7": ["m7-ability-model"],
}


# ---------------------------------------------------------------- 档案夹具（GDD §13 形状，全部通过 validateArchive）


def best(correct: int = 0, *, total: int = 10, attempts: int = 1, perfect: bool = False, assisted: bool = False,
         boosted: bool = False) -> dict:
    """按 GDD §8 规则算星级：完成 1 星、≥70% 2 星、≥90% 3 星；完美 = 满分且未协助；补星只允许原始 2 星。"""
    stars = 0 if total == 0 else 3 if correct >= -(-total * 9 // 10) else 2 if correct >= -(-total * 7 // 10) else 1
    assert not perfect or (correct == total and not assisted)
    assert not boosted or stars == 2
    return {"correct": correct, "total": total, "stars": stars, "perfect": perfect, "unassistedStars": 0 if assisted else stars,
            "displayStars": 3 if boosted else stars, "starBoosted": boosted, "assisted": assisted, "attempts": attempts}


def level_entry(best_record: dict | None = None, *, journey: bool = False, rift: int = 0) -> dict:
    return {
        "journey": {"visited": [], "completed": journey, "rewarded": journey},
        "trial": {"best": dict(best_record or best(correct=0, attempts=0)), "draft": None, "lastOrder": []},
        "rift": {"completed": rift > 0, "completions": rift, "bestCorrect": 0, "draft": None},
    }


def lab_entry(lab_id: str, done: list[str]) -> dict:
    return {"scenes": {s: {"done": s in done, "attempts": 1 if s in done else 0} for s in ALL_SCENES[lab_id]},
            "rewarded": list(done), "drafts": {}}


def base_archive(levels: dict | None = None, labs: dict | None = None, **overrides) -> dict:
    archive = {
        "version": 1, "levelId": "w01",
        "settings": {"reducedMotion": False, "sfx": True, "music": True},
        "coins": 1000, "rngState": 1831565813,
        "inventory": {}, "skins": ["default"], "activeSkin": "default", "doubleArmed": False,
        "levels": {} if levels is None else levels, "labs": {} if labs is None else labs,
        "achievements": {"claimed": []},
        "drops": {"misses": 0, "pending": []},
        "createdAt": "2026-11-01T08:00:00.000Z", "updatedAt": "2026-11-20T08:00:00.000Z",
    }
    archive.update(overrides)
    return archive


def cleared(correct: int = 10, *, journey: bool = False, **kw) -> dict:
    return level_entry(best(correct=correct, **kw), journey=journey)


# ---------------------------------------------------------------- 小工具


def strip_ticks(text: str) -> str:
    return text.replace("`", "")


@lru_cache(maxsize=1)
def w01_answers() -> dict[str, str]:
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


def open_game(page: Page, pyquest_url: str) -> None:
    page.emulate_media(reduced_motion="reduce")
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def load_archive(page: Page, pyquest_url: str, archive: dict) -> None:
    """走真实导入路径之外的「本机已有档案」路径：写入唯一存储键后重载，再点「继续游戏」进地图。"""
    open_game(page, pyquest_url)
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive])
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def import_archive(page: Page, pyquest_url: str, archive: dict) -> None:
    """真实导入路径：冒险档案 → 选择文件 → 确认导入并替换。"""
    open_game(page, pyquest_url)
    page.get_by_role("button", name="冒险档案", exact=True).click()
    screen = page.get_by_role("region", name="冒险档案", exact=True)
    screen.locator("#pq-import-input").set_input_files({"name": "pyquest-archive-v1.json", "mimeType": "application/json",
                                                        "buffer": json.dumps(archive).encode("utf-8")})
    page.get_by_role("dialog", name="导入冒险档案", exact=True).get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(screen.get_by_role("status")).to_contain_text("导入完成")


def read_archive(page: Page) -> dict | None:
    raw = page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY)
    return None if raw is None else json.loads(raw)


def validate_in_browser(page: Page, archive: dict) -> str:
    return page.evaluate("a => { try { PyQuestCore.validateArchive(a); return 'ok'; } catch (e) { return e.message; } }", archive)


def hall(page: Page):
    return page.get_by_role("region", name="荣耀殿堂", exact=True)


def open_hall_from_map(page: Page):
    page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="荣耀殿堂", exact=True).click()
    region = hall(page)
    expect(region).to_be_visible()
    return region


def item(page: Page, achievement: str):
    return hall(page).locator(f"[data-pq-ach='{achievement}']")


def claim_button(page: Page, achievement: str):
    return item(page, achievement).get_by_role("button", name=re.compile("^领取"))


def toasts(page: Page):
    return page.locator(f"{GAME} .pq-notice")


def option_texts(section, count: int = 4) -> list[str]:
    options = section.locator("button[data-pq-option]")
    return [strip_ticks(options.nth(i).locator(".pq-trial__option-text").text_content().strip()) for i in range(count)]


def click_option(section, text: str) -> None:
    section.locator("button[data-pq-option]").nth(option_texts(section).index(text)).click()


def open_panel(page: Page, level: str = "w01"):
    page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id, { instant: true })", level)
    page.locator(f"{GAME} .pq-node[data-pq-level='{level}']").click()
    title = page.evaluate("id => { const l = PyQuestCampaign.levelById(id); return PyQuestCampaign.weekLabel(l) + ' · ' + l.title; }", level)
    panel = page.get_by_role("dialog", name=title, exact=True)
    expect(panel).to_be_visible()
    return panel


def run_w01_trial(page: Page, plan: list[bool]):
    """W01 试炼从第一题答到结算页，返回结算区域。"""
    panel = open_panel(page)
    btn = panel.locator("[data-pq-action='trial']")
    expect(btn).to_be_enabled()
    btn.click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    section = page.get_by_role("region", name="试炼", exact=True)
    section.locator("[data-pq-question]").first.wait_for(timeout=15_000)
    for correct in plan:
        right = w01_answers()[section.locator("[data-pq-question]").text_content().strip()]
        texts = option_texts(section)
        click_option(section, right if correct else next(t for t in texts if t != right))
        section.locator("[data-pq-action='next']").click()
    result = page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_be_visible()
    return result


def tab_until(page: Page, selector: str, limit: int = 60) -> None:
    for _ in range(limit):
        if page.evaluate("sel => document.activeElement && document.activeElement.matches(sel)", selector):
            return
        page.keyboard.press("Tab")
    raise AssertionError(f"Tab 未到达 {selector}")


# ---------------------------------------------------------------- 殿堂：28 条成就、分档与公开进度


def test_hall_lists_all_28_achievements_grouped_by_tier_with_public_progress(pyquest_page: Page, pyquest_url: str) -> None:
    """主菜单与地图工具条都能进荣耀殿堂；殿堂按 入门 / 阶段 / 实验 / 精通 / 隐藏 分组列出 GDD §12 的 28 条，
    id、名称、分组与表一致；公开成就显示进度（裂隙行者 3 / 5、全蟒通关 7 / 16、课堂常客 2 / 16），
    隐藏成就解锁前只显示「？？？ · 继续探索」；evaluate 只读档案推导解锁集合。"""
    # 偶数下标 8/10（2 星）、奇数下标满分且完美
    levels = {week: cleared(10, perfect=True) if i % 2 else cleared(8) for i, week in enumerate(WEEKS[:7])}
    for week in WEEKS[:3]:
        levels[week]["rift"] = {"completed": True, "completions": 1, "bestCorrect": 0, "draft": None}
    for week in ("w01", "w02"):
        levels[week]["journey"] = {"visited": [], "completed": True, "rewarded": True}
    archive = base_archive(levels)
    load_archive(pyquest_page, pyquest_url, archive)

    region = open_hall_from_map(pyquest_page)
    assert region.get_attribute("data-pq-hall") is not None
    groups = region.locator(".pq-hall__group")
    assert groups.count() == 5
    assert [groups.nth(i).locator("h3 span").first.text_content().strip() for i in range(5)] == [g + "成就" for g in GROUP_ORDER]
    assert [groups.nth(i).locator("[data-pq-ach]").count() for i in range(5)] == [GROUP_SIZES[g] for g in GROUP_ORDER]
    assert region.locator("[data-pq-ach]").count() == 28, "28 条成就全部列出"
    ids = region.locator("[data-pq-ach]").evaluate_all("els => els.map(e => e.getAttribute('data-pq-ach'))")
    assert set(ids) == {a[0] for a in GDD_ACHIEVEMENTS} and len(ids) == len(set(ids)), "id 与 GDD §12 表一致且不重复"

    # id、名称、分组逐条对照 GDD 表（隐藏未解锁的不露名称）；
    # 夹具里 W01–W07 有试炼记录、偶数下标 2 星 / 奇数下标满分 → 按 GDD §12 只有这 5 条已解锁
    expected_unlocked = {"first-step", "first-perfect", "toolchain", "loop-slayer", "ethics-three"}
    for achievement_id, name, group_name in GDD_ACHIEVEMENTS:
        row = item(pyquest_page, achievement_id)
        expect(row).to_have_count(1)
        expect(row).to_have_attribute("data-pq-state", "unlocked" if achievement_id in expected_unlocked else "locked")
        row_group = row.evaluate("el => el.closest('.pq-hall__group').querySelector('h3 span').textContent.trim()")
        assert row_group == group_name + "成就", achievement_id
        if group_name == "隐藏":
            expect(row).to_contain_text("？？？")
            expect(row).to_contain_text("继续探索")
            assert name not in row.text_content(), "隐藏成就解锁前不露名称"
        else:
            expect(row.locator(".pq-hall__name")).to_have_text(name)

    # 公开进度
    expect(item(pyquest_page, "rift-walker").locator("[data-pq-progress]")).to_have_text("3 / 5")
    expect(item(pyquest_page, "full-clear").locator("[data-pq-progress]")).to_have_text("7 / 16")
    expect(item(pyquest_page, "all-journeys").locator("[data-pq-progress]")).to_have_text("2 / 16")

    # 主菜单入口（从地图进来的殿堂有「返回地图」与「返回主菜单」）
    expect(region.get_by_role("button", name="返回地图", exact=True)).to_be_visible()
    region.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.get_by_role("region", name="主菜单", exact=True).get_by_role("button", name="荣耀殿堂", exact=True).click()
    expect(hall(pyquest_page)).to_be_visible()
    expect(hall(pyquest_page).get_by_role("button", name="返回地图", exact=True)).to_have_count(0), "从主菜单进来只回主菜单"
    assert "showHall" in pyquest_page.evaluate("PyQuestCore.SCREEN_NAMES"), "屏幕名登记在 SCREEN_NAMES"


# ---------------------------------------------------------------- 领取：一次、按档位、落盘


def test_w06_perfect_unlocks_ethics_three_and_claim_pays_the_tier_reward_once(pyquest_page: Page, pyquest_url: str) -> None:
    """W06 完美通关（无协助满分）→ 伦理三问 解锁（阶段档 50 金币）；「领取 50 金币」只发一次：
    金币 100 → 150、achievements.claimed 落盘、条目变「已领取」且按钮消失、状态区播报；
    刷新后仍是已领取；再调 PyQuestAchievements.claim 返回 0 不改档。旧档案没有解锁顺序时称号退回表里最后一条已解锁的。"""
    levels = {"w01": cleared(8), "w06": cleared(10, perfect=True)}
    load_archive(pyquest_page, pyquest_url, base_archive(levels, coins=100))
    assert pyquest_page.evaluate("PyQuestAchievements.unlocked(PyQuestGame.active.state)") == ["first-step", "first-perfect", "ethics-three"]
    region = open_hall_from_map(pyquest_page)
    expect(region.locator("[data-pq-title]")).to_have_text("伦理三问")
    expect(region.locator("[data-pq-hall-summary]")).to_have_text("已解锁 3 / 28 项成就 · 3 项可领取金币")

    row = item(pyquest_page, "ethics-three")
    expect(row).to_have_attribute("data-pq-state", "unlocked")
    row.get_by_role("button", name="领取 50 金币", exact=True).click()
    expect(row).to_have_attribute("data-pq-state", "claimed")
    expect(row).to_contain_text("已领取")
    expect(row.get_by_role("button")).to_have_count(0)
    expect(region.locator("[data-pq-status]")).to_contain_text("已领取「伦理三问」")
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text("150")
    expect(region.locator("[data-pq-hall-summary]")).to_have_text("已解锁 3 / 28 项成就 · 2 项可领取金币")
    archive = read_archive(pyquest_page)
    assert archive["coins"] == 150 and archive["achievements"]["claimed"] == ["ethics-three"]
    assert validate_in_browser(pyquest_page, archive) == "ok"
    assert claim_button(pyquest_page, "first-step").inner_text().startswith("领取 30"), "入门档 30 金币，其它已解锁的仍可领"

    again = pyquest_page.evaluate("PyQuestAchievements.claim(PyQuestGame.active.state, 'ethics-three')")
    assert again == {"ok": False, "reason": "claimed", "coins": 0, "message": again["message"]} and again["message"]
    locked = pyquest_page.evaluate("PyQuestAchievements.claim(PyQuestGame.active.state, 'all-stars')")
    assert locked["ok"] is False and locked["reason"] == "locked" and locked["coins"] == 0
    assert read_archive(pyquest_page)["coins"] == 150 and read_archive(pyquest_page)["achievements"]["claimed"] == ["ethics-three"]

    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(open_hall_from_map(pyquest_page).locator("[data-pq-ach='ethics-three']")).to_have_attribute("data-pq-state", "claimed")
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text("150")


# ---------------------------------------------------------------- 单周 3 星成就：只认原始成绩，补星不算


def test_per_week_three_star_achievements_count_original_stars_not_star_boosts(pyquest_page: Page, pyquest_url: str) -> None:
    """W02 原始 2 星、用加星卡把地图补到 3 星：「工具齐全」（W02 3★）不解锁，殿堂进度仍是 ★ 2 / 3，补星后也不弹通知；
    只有「群星归位」按地图星级算进度（含补星：1 / 16）。真实 UI 路径：关卡面板里用加星卡 → 地图节点 3 星、成就不动；
    把 W02 刷到原始 3 星（哪怕是协助通关）→ 工具齐全 解锁。"""
    levels = {"w01": cleared(10, perfect=True), "w02": cleared(8)}
    load_archive(pyquest_page, pyquest_url, base_archive(levels, inventory={"star-boost": 1}))
    game = "PyQuestGame.active"
    ids = pyquest_page.evaluate(f"PyQuestAchievements.unlocked({game}.state)")
    assert "first-step" in ids and "first-perfect" in ids and "toolchain" not in ids, ids
    progress = pyquest_page.evaluate(f"PyQuestAchievements.evaluate({game}.state).progress")
    assert progress["toolchain"] == {"done": 2, "total": 3, "unit": "star"}
    assert progress["all-stars"] == {"done": 1, "total": 16}, "群星归位此刻只数到 W01 的地图 3 星"

    # 关卡面板：用加星卡 → 地图 3 星（displayStars=3，stars 仍 2）
    panel = open_panel(pyquest_page, "w02")
    panel.locator("button[data-pq-item='star-boost']").click()
    expect(panel.locator("#pq-star-boost-hint")).to_contain_text("已补到 3 星")
    assert pyquest_page.evaluate(f"PyQuestMap.displayStars({game}.state, 'w02')") == 3
    assert pyquest_page.evaluate(f"{game}.state.levels.w02.trial.best.stars") == 2
    expect(toasts(pyquest_page)).to_have_count(0), "补星不是「达到 3 星」：不弹成就通知"
    assert "toolchain" not in pyquest_page.evaluate(f"PyQuestAchievements.unlocked({game}.state)")
    progress = pyquest_page.evaluate(f"PyQuestAchievements.evaluate({game}.state).progress")
    assert progress["toolchain"] == {"done": 2, "total": 3, "unit": "star"}, "单周 3 星成就的进度只认原始星级"
    assert progress["all-stars"] == {"done": 2, "total": 16}, "群星归位才数地图星级（含补星：W01 + W02）"
    panel.get_by_role("button", name="关闭", exact=True).click()
    expect(page_node(pyquest_page, "w02")).to_have_class(re.compile(r"\bis-mastered\b"))

    region = open_hall_from_map(pyquest_page)
    expect(item(pyquest_page, "toolchain")).to_have_attribute("data-pq-state", "locked")
    expect(item(pyquest_page, "toolchain").locator("[data-pq-progress]")).to_have_text("★ 2 / 3")
    expect(item(pyquest_page, "toolchain").locator(".pq-hall__cond")).to_have_text("W02 试炼拿到 3 星（加星卡不算）")
    expect(item(pyquest_page, "all-stars").locator("[data-pq-progress]")).to_have_text("2 / 16")

    # 原始 3 星（协助通关也算「达到 3 星」，与 GDD §12 一致）→ 重开殿堂重新推导：解锁并弹通知
    pyquest_page.evaluate(f"""() => {{ const s = {game}.state; s.levels.w02.trial.best = {json.dumps(best(10, assisted=True))};
                                    PyQuestCore.saveArchive(s); {game}.showHall('map'); }}""")
    ids = pyquest_page.evaluate(f"PyQuestAchievements.unlocked({game}.state)")
    assert "toolchain" in ids and "pure-three-star" not in ids, ids
    expect(item(pyquest_page, "toolchain")).to_have_attribute("data-pq-state", "unlocked")
    expect(toasts(pyquest_page).first).to_have_attribute("data-pq-notice", "toolchain")


def page_node(page: Page, level: str):
    return page.locator(f"{GAME} .pq-node[data-pq-level='{level}']")


# ---------------------------------------------------------------- 表里的聚合条件：裂隙 / 旅程 / 皮肤 / 实验室


def test_rift_walker_all_journeys_and_collector_follow_the_gdd_table(pyquest_page: Page, pyquest_url: str) -> None:
    """5 关裂隙完成 → 裂隙行者；16 个课程旅程完成 → 课堂常客；集齐 7 款集市皮肤 → 收藏家（隐藏：解锁后才显示名称与条件）；
    工匠诊所的虚拟环境诊所场景完成 → 环境医生；RAG 检索台场景未完成 → 手搓 RAG 显示 0 / 1（#59 已落地该场景）。
    期望集按 GDD §12 在这里用 Python 从夹具独立推出。"""
    levels = {week: cleared(8, journey=True) for week in WEEKS}
    for week in WEEKS[:5]:
        levels[week]["rift"] = {"completed": True, "completions": 1, "bestCorrect": 0, "draft": None}
    labs = {"lab-m4": lab_entry("lab-m4", ["m4-venv-conflict"]), "lab-m2": lab_entry("lab-m2", ["m2-objects", "m2-base64"])}
    load_archive(pyquest_page, pyquest_url, base_archive(levels, labs, skins=["default", *SHOP_SKINS[:6]]))

    # 16 关都有试炼记录：first-step / full-clear / 答辩三问（W16 有记录）+ 课堂常客 + 裂隙行者 + 动手派 + 环境医生
    expected = {"first-step", "full-clear", "defense-three", "all-journeys", "rift-walker", "first-lab", "venv-doctor"}
    ids = pyquest_page.evaluate("PyQuestAchievements.unlocked(PyQuestGame.active.state)")
    assert set(ids) == expected, ids
    assert ids == [a[0] for a in GDD_ACHIEVEMENTS if a[0] in expected], "evaluate 按表序返回"
    assert pyquest_page.evaluate("PyQuestAchievements.evaluate(PyQuestGame.active.state).progress['collector']") == {"done": 6, "total": 7}
    region = open_hall_from_map(pyquest_page)
    expect(item(pyquest_page, "rift-walker")).to_have_attribute("data-pq-state", "unlocked")
    expect(item(pyquest_page, "rift-walker").locator("[data-pq-progress]")).to_have_text("5 / 5")
    expect(item(pyquest_page, "all-journeys")).to_have_attribute("data-pq-state", "unlocked")
    expect(item(pyquest_page, "all-stars").locator("[data-pq-progress]")).to_have_text("0 / 16"), "2 星不算 3 星"
    hidden = item(pyquest_page, "collector")
    expect(hidden).to_have_attribute("data-pq-state", "locked")
    assert "收藏家" not in hidden.text_content() and "皮肤" not in hidden.text_content()
    expect(item(pyquest_page, "rag-handmade").locator("[data-pq-progress]")).to_have_text("0 / 1")
    expect(item(pyquest_page, "rag-handmade")).to_have_attribute("data-pq-state", "locked")
    expect(item(pyquest_page, "all-labs").locator("[data-pq-progress]")).to_have_text("3 / 13"), "注册表共 13 个场景"

    # 补齐第 7 款皮肤 → 收藏家 解锁：隐藏组里露出名称与条件，可领取 50 金币（隐藏成就档位 = 阶段）
    pyquest_page.evaluate("() => { PyQuestGame.active.state.skins.push('sunburst'); PyQuestCore.saveArchive(PyQuestGame.active.state); PyQuestGame.active.showHall('map'); }")
    hidden = item(pyquest_page, "collector")
    expect(hidden).to_have_attribute("data-pq-state", "unlocked")
    expect(hidden.locator(".pq-hall__name")).to_have_text("收藏家")
    expect(hidden.locator(".pq-hall__cond")).to_have_text("集齐集市全部皮肤")
    expect(hidden.get_by_role("button", name="领取 50 金币", exact=True)).to_be_visible()


# ---------------------------------------------------------------- 称号：最近一次解锁


def start_new_game(page: Page, pyquest_url: str) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def test_title_follows_the_most_recent_unlock_and_shows_on_the_archive_screen(pyquest_page: Page, pyquest_url: str) -> None:
    """新档案：殿堂里 28 条全未解锁、称号「尚无称号」。地图角落藏着一只小蟒（aria-label「一只小蟒」的按钮，
    键盘 Tab 可达）：Enter 点它 → 蟒蛇彩蛋 解锁、stats.easterEgg / lastUnlock 落盘、称号变「蟒蛇彩蛋」；
    冒险档案页也显示当前称号。已有档案第一次打开不弹通知（没有「新」解锁可言）。"""
    start_new_game(pyquest_page, pyquest_url)
    region = open_hall_from_map(pyquest_page)
    expect(region.locator("[data-pq-title]")).to_have_text("尚无称号")
    expect(region.locator("[data-pq-hall-summary]")).to_have_text("已解锁 0 / 28 项成就")
    assert region.locator("[data-pq-claim-ach]").count() == 0
    region.get_by_role("button", name="返回地图", exact=True).click()

    egg = pyquest_page.get_by_role("button", name="一只小蟒", exact=True)
    expect(egg).to_have_count(1)
    tab_until(pyquest_page, "[data-pq-easter-egg]")
    expect(egg).to_be_focused()
    pyquest_page.keyboard.press("Enter")
    expect(pyquest_page.locator(f"{GAME} [data-pq-map-status]")).to_contain_text("蟒蛇彩蛋")
    archive = read_archive(pyquest_page)
    assert archive["achievements"]["stats"]["easterEgg"] is True
    assert archive["achievements"]["stats"]["lastUnlock"] == "easter-egg"
    expect(pyquest_page.get_by_role("button", name="一只小蟒", exact=True)).to_have_attribute("aria-pressed", "true")

    region = open_hall_from_map(pyquest_page)
    expect(region.locator("[data-pq-title]")).to_have_text("蟒蛇彩蛋")
    expect(item(pyquest_page, "easter-egg")).to_have_attribute("data-pq-state", "unlocked")
    expect(item(pyquest_page, "easter-egg").locator(".pq-hall__name")).to_have_text("蟒蛇彩蛋")
    region.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.get_by_role("region", name="主菜单", exact=True).get_by_role("button", name="冒险档案", exact=True).click()
    archive_screen = pyquest_page.get_by_role("region", name="冒险档案", exact=True)
    expect(archive_screen.locator(".pq-archive__facts")).to_contain_text("称号")
    expect(archive_screen.locator(".pq-archive__facts")).to_contain_text("蟒蛇彩蛋")
    assert read_archive(pyquest_page)["achievements"] == archive["achievements"], "打开档案页不得改写档案"


# ---------------------------------------------------------------- 解锁通知：排队、逐条、可关闭、刷新不丢


def test_unlock_notices_appear_one_at_a_time_and_survive_a_reload(pyquest_page: Page, pyquest_url: str) -> None:
    """新档案 W01 首试全对：同时解锁 启程 / 完美首战 / 意外之喜（完美必掉）三条。通知走队列：同一时刻只弹一条
    （role=status，成就小号音效），「知道啦」关闭后下一条才出现；未关闭的通知随档案持久化，刷新后仍在；
    全部关闭后 achievements.queue 为空且已落盘；称号是最后解锁的那条。"""
    start_new_game(pyquest_page, pyquest_url)
    expect(toasts(pyquest_page)).to_have_count(0)
    run_w01_trial(pyquest_page, [True] * 10)

    first = toasts(pyquest_page)
    expect(first).to_have_count(1)
    expect(first).to_have_attribute("data-pq-notice", "first-step")
    expect(page_status_region(pyquest_page)).to_contain_text("成就解锁 · 启程")
    assert read_archive(pyquest_page)["achievements"]["queue"] == ["first-step", "first-perfect", "first-drop"]

    first.get_by_role("button", name="知道啦", exact=True).click()
    second = toasts(pyquest_page)
    expect(second).to_have_count(1)
    expect(second).to_have_attribute("data-pq-notice", "first-perfect")
    assert read_archive(pyquest_page)["achievements"]["queue"] == ["first-perfect", "first-drop"], "关闭一条才出队一条"

    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    # 挂载即恢复未关闭的通知（主菜单上就弹）
    expect(toasts(pyquest_page)).to_have_attribute("data-pq-notice", "first-perfect")
    expect(toasts(pyquest_page)).to_have_count(1)
    pyquest_page.keyboard.press("Escape")  # Esc 也可关闭
    third = toasts(pyquest_page)
    expect(third).to_have_attribute("data-pq-notice", "first-drop")
    third.get_by_role("button", name="知道啦", exact=True).click()
    expect(toasts(pyquest_page)).to_have_count(0)
    archive = read_archive(pyquest_page)
    assert archive["achievements"]["queue"] == [] and archive["achievements"]["stats"]["lastUnlock"] == "first-drop"
    assert archive["achievements"]["stats"]["drops"] == 1, "完美必掉：掉落次数计入 stats.drops"
    assert validate_in_browser(pyquest_page, archive) == "ok"
    # 刷新后不再重弹
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    expect(toasts(pyquest_page)).to_have_count(0)


def page_status_region(page: Page):
    return page.locator(f"{GAME} [data-pq-notice-host][role='status']")


# ---------------------------------------------------------------- 导入：声称未满足的成就即拒绝


def test_import_rejects_claimed_but_unsatisfied_achievements_and_malformed_stats(pyquest_page: Page, pyquest_url: str) -> None:
    """validateArchive：achievements.claimed 必须是当前已满足 id 的子集（声称未满足 / 未知 / 重复 → 拒绝）；
    stats 形状不对（负数、翻盘 2 却非 3 星、速通却没有裂隙完成、线索指向非隐藏成就、未知字段）与 queue 含未达成 id → 拒绝；
    旧档案没有 stats / queue 照常合法。真实导入路径：坏档案弹 role=alert 且进度不变。"""
    open_game(pyquest_page, pyquest_url)
    levels = {"w01": cleared(8), "w02": {**cleared(8), "rift": {"completed": True, "completions": 1, "bestCorrect": 5, "draft": None}}}
    stats = {"drops": 2, "comeback": {"w02": 1}, "speedRun": {"w02": True}, "easterEgg": False, "lastUnlock": "first-step", "hints": {"collector": True}}
    good = base_archive(levels, achievements={"claimed": ["first-step"], "stats": stats, "queue": []})
    assert validate_in_browser(pyquest_page, good) == "ok"
    legacy = base_archive(levels, achievements={"claimed": []})
    assert validate_in_browser(pyquest_page, legacy) == "ok", "旧档案没有 stats / queue：合法"

    def ach(**override):
        return base_archive(levels, achievements={"claimed": [], "stats": dict(stats), "queue": [], **override})

    def verdict(archive: dict) -> str:
        return validate_in_browser(pyquest_page, archive)

    assert "「群星归位」声称已领取，但当前进度尚未达成" in verdict(ach(claimed=["all-stars"]))
    assert "「nope」不是已定义的成就" in verdict(ach(claimed=["nope"]))
    assert "「启程」重复出现在领取记录中" in verdict(ach(claimed=["first-step", "first-step"]))
    assert "掉落次数必须是非负整数" in verdict(ach(stats={**stats, "drops": -1}))
    assert "「逆风翻盘」声称已达成，但 w01 并非 3 星" in verdict(ach(stats={**stats, "comeback": {"w01": 2}}))
    assert "「速通者」声称已达成，但 w01 没有裂隙完成记录" in verdict(ach(stats={**stats, "speedRun": {"w01": True}}))
    assert "线索指向的不是隐藏成就：first-step" in verdict(ach(stats={**stats, "hints": {"first-step": True}}))
    assert "统计含未知字段：boosted" in verdict(ach(stats={**stats, "boosted": 1}))
    assert "通知队列里的成就尚未达成：all-stars" in verdict(ach(queue=["all-stars"]))
    assert "最近解锁的成就未知：nope" in verdict(ach(stats={**stats, "lastUnlock": "nope"}))
    three_star = base_archive({**levels, "w02": {**cleared(10, perfect=True), "rift": levels["w02"]["rift"]}},
                              achievements={"claimed": [], "stats": {**stats, "comeback": {"w02": 2}, "lastUnlock": "comeback"}, "queue": []})
    assert verdict(three_star) == "ok", "W02 1★→3★ 翻盘记录合法"

    # 真实导入：坏档案被拒、进度不变
    load_archive(pyquest_page, pyquest_url, base_archive(levels, coins=100))
    before = read_archive(pyquest_page)
    pyquest_page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.get_by_role("button", name="冒险档案", exact=True).click()
    alert = pyquest_page.get_by_role("alert")
    bad = ach(claimed=["all-stars"], coins=999)
    pyquest_page.locator("#pq-import-input").set_input_files({"name": "pyquest-archive-v1.json", "mimeType": "application/json", "buffer": json.dumps(bad).encode("utf-8")})
    expect(alert).to_contain_text("声称已领取，但当前进度尚未达成")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    assert read_archive(pyquest_page)["coins"] == 100 and read_archive(pyquest_page)["achievements"] == before["achievements"]


# ---------------------------------------------------------------- 迷雾罗盘：上架、揭示线索、消耗


class Rng:
    """archive.rngState 的 xorshift32（与 core.js 同一条序列，独立实现）：预言罗盘选中哪一条。"""

    def __init__(self, seed: int) -> None:
        self.state = (seed & 0xFFFFFFFF) or 0x9E3779B9

    def random(self) -> float:
        x = self.state
        x = (x ^ ((x << 13) & 0xFFFFFFFF)) & 0xFFFFFFFF
        x ^= x >> 17
        x = (x ^ ((x << 5) & 0xFFFFFFFF)) & 0xFFFFFFFF
        self.state = x
        return x / 4294967296


HIDDEN_IDS = [a[0] for a in GDD_ACHIEVEMENTS if a[2] == "隐藏"]
HIDDEN_NAMES = {a[0]: a[1] for a in GDD_ACHIEVEMENTS if a[2] == "隐藏"}


def test_compass_is_buyable_reveals_a_hidden_hint_and_is_consumed(pyquest_page: Page, pyquest_url: str) -> None:
    """集市：迷雾罗盘 80 金币已开卖（卡片 data-pq-available=true、有购买按钮）→ 购买扣 80、持有 1。
    殿堂：「使用迷雾罗盘」可用 → 点一下：消耗一张、按档案种子随机揭示一条仍未解锁的隐藏成就线索（rngState 前进），
    隐藏组里该条从「？？？ · 继续探索」变成真实名称 + 条件（仍未解锁），stats.hints 落盘；
    没有罗盘时按钮 disabled 并说明；4 条都揭示过后也 disabled 且不消耗。"""
    seed = 1831565813
    load_archive(pyquest_page, pyquest_url, base_archive({}, coins=1000, rngState=seed))
    pyquest_page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="集市", exact=True).click()
    card = pyquest_page.locator("[data-pq-item='compass']")
    expect(card).to_have_attribute("data-pq-available", "true")
    card.locator("[data-pq-buy]").click()
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text("920")
    assert read_archive(pyquest_page)["inventory"] == {"compass": 1}

    pyquest_page.get_by_role("region", name="集市", exact=True).get_by_role("button", name="返回地图", exact=True).click()
    region = open_hall_from_map(pyquest_page)
    use = region.get_by_role("button", name="使用迷雾罗盘", exact=True)
    expect(use).to_be_enabled()
    expect(use).to_have_accessible_description(re.compile(r"持有 1"))
    for achievement_id in HIDDEN_IDS:
        expect(item(pyquest_page, achievement_id).locator(".pq-hall__name")).to_have_text("？？？")

    rng = Rng(seed)
    order = HIDDEN_IDS[:]
    revealed = []
    for round_index in range(4):
        if round_index:
            pyquest_page.evaluate("() => { PyQuestEconomy.addItem(PyQuestGame.active.state, 'compass', 1); PyQuestGame.active.showHall('map'); }")
        expected_id = order[int(rng.random() * len(order))]
        region.get_by_role("button", name="使用迷雾罗盘", exact=True).click()
        revealed.append(expected_id)
        order.remove(expected_id)
        archive = read_archive(pyquest_page)
        assert archive["achievements"]["stats"]["hints"] == {a: True for a in revealed}
        assert archive["inventory"].get("compass", 0) == 0, "每次消耗一张"
        assert archive["rngState"] == rng.state, "随机数来自 PyQuestCore.random（档案种子）"
        expect(item(pyquest_page, expected_id).locator(".pq-hall__name")).to_have_text(HIDDEN_NAMES[expected_id])
        expect(item(pyquest_page, expected_id)).to_have_attribute("data-pq-state", "locked"), "揭示线索不等于解锁"
        expect(region.locator("[data-pq-status]")).to_contain_text("迷雾罗盘指向：「" + HIDDEN_NAMES[expected_id] + "」")
    for achievement_id in HIDDEN_IDS:
        expect(item(pyquest_page, achievement_id)).to_contain_text(HIDDEN_NAMES[achievement_id])
    use = region.get_by_role("button", name="使用迷雾罗盘", exact=True)
    expect(use).to_be_disabled()
    expect(use).to_have_accessible_description(re.compile(r"没有迷雾罗盘"))
    pyquest_page.evaluate("() => { PyQuestEconomy.addItem(PyQuestGame.active.state, 'compass', 1); PyQuestGame.active.showHall('map'); }")
    expect(region.get_by_role("button", name="使用迷雾罗盘", exact=True)).to_be_disabled()
    expect(region.get_by_role("button", name="使用迷雾罗盘", exact=True)).to_have_accessible_description(re.compile(r"没有可揭示"))
    assert read_archive(pyquest_page)["inventory"]["compass"] == 1, "没有可揭示的线索时不消耗"


# ---------------------------------------------------------------- 历史计数：逆风翻盘 / 速通者


def run_w01_rift_all_correct(page: Page):
    """面板 → 裂隙 → 10 题全对 → 立即提交，返回结算区域。"""
    panel = open_panel(page)
    panel.locator("[data-pq-action='rift']").click()
    section = page.get_by_role("region", name="裂隙", exact=True)
    expect(section.locator("[data-pq-action='start']")).to_be_enabled(timeout=15_000)
    section.locator("[data-pq-action='start']").click()
    section = page.get_by_role("region", name="裂隙", exact=True)
    section.locator("[data-pq-question]").first.wait_for(timeout=15_000)
    for i in range(10):
        right = w01_answers()[section.locator("[data-pq-question]").text_content().strip()]
        click_option(section, right)
        section.locator("[data-pq-action='next']" if i < 9 else "[data-pq-action='submit']").click()
    result = page.get_by_role("region", name="裂隙结算", exact=True)
    expect(result).to_be_visible()
    return result


def test_comeback_from_one_star_to_three_stars_and_rift_speed_run_unlock_hidden_achievements(pyquest_page: Page, pyquest_url: str) -> None:
    """逆风翻盘：W01 先 1★（夹具 4/10）→ 真实试炼 10/10 → 结算后解锁，stats.comeback.w01 = 2，通知弹出，殿堂里可领取 50；
    首试直接拿 3★ 不算翻盘（新档案 W01 全对不解锁 comeback）。速通者：裂隙全对立即提交（剩余 ≥30 秒）→ 解锁、
    stats.speedRun.w01 = true；导出档案校验通过。"""
    start_new_game(pyquest_page, pyquest_url)
    run_w01_trial(pyquest_page, [True] * 10)
    assert "comeback" not in pyquest_page.evaluate("PyQuestAchievements.unlocked(PyQuestGame.active.state)"), "首试 3★ 不算逆风翻盘"

    load_archive(pyquest_page, pyquest_url, base_archive({"w01": cleared(4)}, coins=0))
    assert "comeback" not in pyquest_page.evaluate("PyQuestAchievements.unlocked(PyQuestGame.active.state)")
    result = run_w01_trial(pyquest_page, [True] * 10)
    expect(result.locator("[data-pq-stars]")).to_have_attribute("data-pq-stars", "3")
    ids = pyquest_page.evaluate("PyQuestAchievements.unlocked(PyQuestGame.active.state)")
    assert {"first-step", "first-perfect", "first-drop", "comeback"} <= set(ids), ids
    archive = read_archive(pyquest_page)
    assert archive["achievements"]["stats"]["comeback"] == {"w01": 2}
    assert archive["achievements"]["queue"][-1] == "comeback" and archive["achievements"]["stats"]["lastUnlock"] == "comeback"
    assert validate_in_browser(pyquest_page, archive) == "ok"

    result.get_by_role("button", name="返回地图", exact=True).click()
    region = open_hall_from_map(pyquest_page)
    expect(region.locator("[data-pq-title]")).to_have_text("逆风翻盘")
    expect(item(pyquest_page, "comeback")).to_have_attribute("data-pq-state", "unlocked")
    expect(item(pyquest_page, "comeback").get_by_role("button", name="领取 50 金币", exact=True)).to_be_visible()
    region.get_by_role("button", name="返回地图", exact=True).click()

    run_w01_rift_all_correct(pyquest_page)
    archive = read_archive(pyquest_page)
    assert archive["achievements"]["stats"]["speedRun"] == {"w01": True}
    assert "speed-runner" in pyquest_page.evaluate("PyQuestAchievements.unlocked(PyQuestGame.active.state)")
    assert archive["achievements"]["stats"]["lastUnlock"] == "speed-runner"
    assert validate_in_browser(pyquest_page, archive) == "ok"


# ---------------------------------------------------------------- 键盘可达 · 390px 窄屏


def within(page: Page, selector: str, width: int = 390) -> bool:
    boxes = page.locator(selector).evaluate_all("els => els.map(e => e.getBoundingClientRect().toJSON())")
    return all(b and b["x"] >= 0 and b["x"] + b["width"] <= width for b in boxes) and len(boxes) > 0


def test_hall_is_keyboard_only_reachable_and_stacks_at_390px_without_overflow(pyquest_page: Page, pyquest_url: str) -> None:
    """只用键盘：地图工具条 Tab 到「荣耀殿堂」→ Enter；Tab 到 伦理三问 的「领取 50 金币」→ Enter：状态区播报、
    金币 +50、焦点移到下一条可领取的按钮；Esc 离不开殿堂（没有弹窗时 Esc 只关通知）。390×844：成就单列纵向堆叠、
    全部落在 390px 内、无横向滚动；通知 toast 也不横向溢出。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    load_archive(pyquest_page, pyquest_url, base_archive({"w01": cleared(8), "w06": cleared(10, perfect=True)}, coins=100))
    expect(pyquest_page.get_by_text("横屏体验更佳", exact=True)).to_be_visible()
    tab_until(pyquest_page, "[data-pq-hall-entry]")
    pyquest_page.keyboard.press("Enter")
    region = hall(pyquest_page)
    expect(region).to_be_visible()
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert within(pyquest_page, "[data-pq-ach]"), "成就条目全部落在 390px 内"
    assert region.locator(".pq-hall__list").first.evaluate("el => getComputedStyle(el).gridTemplateColumns.split(' ').length") == 1

    tab_until(pyquest_page, "[data-pq-claim-ach='ethics-three']")
    pyquest_page.keyboard.press("Enter")
    expect(region.locator("[data-pq-status]")).to_contain_text("已领取「伦理三问」")
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text("150")
    expect(region.locator("[data-pq-claim-ach='first-step']")).to_be_focused(), "焦点移到下一条可领取的按钮"
    assert read_archive(pyquest_page)["achievements"]["claimed"] == ["ethics-three"]

    region.get_by_role("button", name="返回地图", exact=True).click()
    tab_until(pyquest_page, "[data-pq-easter-egg]")
    pyquest_page.keyboard.press("Enter")
    expect(toasts(pyquest_page)).to_have_count(1)
    assert within(pyquest_page, ".pq-notice"), "通知不横向溢出"
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    toasts(pyquest_page).get_by_role("button", name="知道啦", exact=True).click()
    expect(toasts(pyquest_page)).to_have_count(0)
