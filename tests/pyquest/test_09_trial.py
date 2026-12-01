"""T09 · 试炼端到端：关卡面板「试炼」→ 从该周题池（周课件小测 JSON + 模块页小测归属题 + 补充题库）
按档案种子抽 10 题 → 一屏一题、选择即锁定、显示对错与解析、答对格式化一只 Bug 幻影 → 结算
（星级 / 完美通关 / 金币按 GDD §8 规则入账）→ 课堂小贴士 → 返回地图解锁下一关；草稿续答；解题卡。

接缝（seam 1，工单已约定）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动，
断言玩家可见的 UI 与冒险档案（localStorage）；PyQuestEconomy / PyQuestQuestions / PyQuestTrial
是工单明文公开给 #49 / #53 / #55 / #56 的接口，也算接缝。题目的正确答案独立取自构建产物中的
三个来源文件（与浏览器拿到的是同一份），不依赖洗牌顺序。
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
FIXTURES = Path(__file__).parent / "fixtures"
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
        page.emulate_media(reduced_motion="reduce")  # 结算动效一步到位；动画路径另有专门测试
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def start_game(page: Page, pyquest_url: str, reduced_motion: bool = True) -> None:
    open_game(page, pyquest_url, reduced_motion)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def seed_archive(page: Page, archive: dict) -> None:
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive])


def read_archive(page: Page) -> dict | None:
    raw = page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY)
    return None if raw is None else json.loads(raw)


def coins_hud(page: Page):
    """标题栏金币（HUD）。"""
    return page.locator(f"{GAME} [data-pq-coin-value]")


def base_archive(levels: dict | None = None, **overrides) -> dict:
    archive = {
        "version": 1,
        "levelId": "w01",
        "settings": {"reducedMotion": False, "sfx": True, "music": True},
        "coins": 0,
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


def node(page: Page, level: str):
    return page.locator(f"{GAME} .pq-node[data-pq-level='{level}']")


def open_panel(page: Page, level: str = "w01"):
    """从地图打开关卡面板，返回弹窗定位器。"""
    node(page, level).click()
    title = page.evaluate("id => { const l = PyQuestCampaign.levelById(id); return PyQuestCampaign.weekLabel(l) + ' · ' + l.title; }", level)
    panel = page.get_by_role("dialog", name=title, exact=True)
    expect(panel).to_be_visible()
    return panel


def enter_trial(page: Page, level: str = "w01"):
    """地图 → 关卡面板 → 试炼 → 等到第一题（或续答提示）出现，返回试炼区域。"""
    panel = open_panel(page, level)
    trial_btn = panel.locator("[data-pq-action='trial']")
    expect(trial_btn).to_be_enabled()
    trial_btn.click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    section = page.get_by_role("region", name="试炼", exact=True)
    expect(section.locator("[data-pq-question]")).to_be_visible()
    return section


def current_question(page: Page) -> str:
    return page.get_by_role("region", name="试炼", exact=True).locator("[data-pq-question]").text_content().strip()


def option_texts(page: Page) -> list[str]:
    """可见选项的正文（不含 A/B/C/D 字母徽章）。"""
    options = page.get_by_role("region", name="试炼", exact=True).locator("button[data-pq-option]")
    return [strip_ticks(options.nth(i).locator(".pq-trial__option-text").text_content().strip()) for i in range(options.count())]


def answer(page: Page, correct: bool) -> None:
    """读当前题干，独立查到正确选项，点正确 / 一个错误选项，并等到反馈出现。"""
    question = current_question(page)
    assert question in w01_answers(), f"题干必须来自 W01 真实题池：{question!r}"
    right = w01_answers()[question]
    texts = option_texts(page)
    assert right in texts, f"正确选项必须在选项中：{right!r} ∉ {texts}"
    target = right if correct else next(text for text in texts if text != right)
    section = page.get_by_role("region", name="试炼", exact=True)
    section.locator("button[data-pq-option]").nth(texts.index(target)).click()
    feedback = section.locator("[data-pq-feedback]")
    expect(feedback).to_contain_text("回答正确" if correct else "回答错误")
    expect(section.locator("button[data-pq-option]:not([disabled])")).to_have_count(0), "选择后所有选项锁定"


def next_question(page: Page) -> None:
    page.get_by_role("region", name="试炼", exact=True).locator("[data-pq-action='next']").click()


def play(page: Page, plan: list[bool], *, answer_last: bool = True) -> None:
    """按计划作答并逐题前进；默认答完最后一题停在反馈页（不进入结算）。"""
    for i, correct in enumerate(plan):
        answer(page, correct)
        last = i == len(plan) - 1
        if not last or not answer_last:
            next_question(page)
    if not answer_last:
        return


def settle(page: Page):
    """最后一题的「下一题」此时是「查看结算」：进入结算页并返回区域定位器。"""
    page.get_by_role("region", name="试炼", exact=True).locator("[data-pq-action='next']").click()
    result = page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_be_visible()
    return result


def back_to_map(page: Page) -> None:
    page.get_by_role("region", name="试炼结算", exact=True).get_by_role("button", name="返回地图", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


# ---------------------------------------------------------------- PyQuestEconomy（#49 / #51 / #53 / #56 依赖的接口）


def test_economy_settle_trial_follows_gdd_star_and_coin_rules(pyquest_page: Page, pyquest_url: str) -> None:
    """starsFor：完成 1 星、≥70% 2 星、≥90% 3 星（阈值取整，7/10 是 2 星不是 3 星）；首次 20+5×答对；
    重打只发正差 + 首达 2★/3★ + 首次完美；更差的重打不改最佳记录；双倍金币卡整次 ×2 并消耗；
    结算后档案通过 validateArchive。"""
    open_game(pyquest_page, pyquest_url)
    result = pyquest_page.evaluate(
        """() => {
            const s = PyQuestCore.ensureArchiveShape(PyQuestCore.createArchive());
            const out = {};
            out.stars = [[10,10],[9,10],[8,10],[7,10],[6,10],[1,10],[0,10],[0,0],[7,7],[3,3],[2,3],[3,4]]
              .map(([c, t]) => PyQuestEconomy.starsFor(c, t));
            const snap = o => JSON.parse(JSON.stringify(o)); // best 是活引用：后续结算会改它，先快照
            const first = PyQuestEconomy.settleTrial(s, 'w01', { correct: 7, total: 10, assisted: false });
            out.first = { coins: s.coins, stars: first.stars, perfect: first.perfect, first: first.firstAttempt,
                          breakdown: first.breakdown, best: snap(s.levels.w01.trial.best), levelId: s.levelId };
            const worse = PyQuestEconomy.settleTrial(s, 'w01', { correct: 3, total: 10, assisted: false });
            out.worse = { coins: s.coins, earned: worse.coins, best: snap(s.levels.w01.trial.best) };
            const better = PyQuestEconomy.settleTrial(s, 'w01', { correct: 10, total: 10, assisted: false });
            out.better = { coins: s.coins, earned: better.coins, breakdown: better.breakdown, best: snap(s.levels.w01.trial.best) };
            const again = PyQuestEconomy.settleTrial(s, 'w01', { correct: 10, total: 10, assisted: false });
            out.again = { coins: s.coins, earned: again.coins, attempts: s.levels.w01.trial.best.attempts };
            s.doubleArmed = true;
            const doubled = PyQuestEconomy.settleTrial(s, 'w02', { correct: 5, total: 10, assisted: true });
            out.doubled = { coins: s.coins, earned: doubled.coins, doubled: doubled.doubled, armed: s.doubleArmed,
                            best: snap(s.levels.w02.trial.best), levelId: s.levelId };
            const jump = PyQuestEconomy.settleTrial(s, 'w03', { correct: 2, total: 10, assisted: false });
            const jump2 = PyQuestEconomy.settleTrial(s, 'w03', { correct: 10, total: 10, assisted: false });
            out.jump = { coins: s.coins, earned: jump2.coins, breakdown: jump2.breakdown };
            out.valid = (() => { try { PyQuestCore.validateArchive(JSON.parse(JSON.stringify(s))); return 'ok'; } catch (e) { return e.message; } })();
            return out;
        }"""
    )
    assert result["stars"] == [3, 3, 2, 2, 1, 1, 1, 0, 3, 3, 1, 2]
    assert result["first"] == {
        "coins": 55, "stars": 2, "perfect": False, "first": True, "levelId": "w01",
        "breakdown": {"firstAttempt": 55, "improvement": 0, "twoStar": 0, "threeStar": 0, "perfect": 0},
        "best": {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 7, "total": 10, "stars": 2, "displayStars": 2, "unassistedStars": 2, "attempts": 1},
    }, "首通：20 + 5×7 = 55，不叠加首达星级 / 完美奖金"
    # 更差的重打：最佳记录不变、金币不变，只累计次数
    assert result["worse"] == {
        "coins": 55, "earned": 0,
        "best": {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 7, "total": 10, "stars": 2, "displayStars": 2, "unassistedStars": 2, "attempts": 2},
    }
    assert result["better"]["coins"] == 170 and result["better"]["earned"] == 115
    assert result["better"]["breakdown"] == {"firstAttempt": 0, "improvement": 15, "twoStar": 0, "threeStar": 60, "perfect": 40}
    assert result["better"]["best"] == {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 10, "total": 10, "stars": 3, "perfect": True, "displayStars": 3, "unassistedStars": 3, "attempts": 3}
    assert result["again"] == {"coins": 170, "earned": 0, "attempts": 4}, "无进步的重打不发金币"
    assert result["doubled"] == {
        "coins": 260, "earned": 90, "doubled": True, "armed": False, "levelId": "w02",
        "best": {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 5, "total": 10, "stars": 1, "displayStars": 1, "assisted": True, "attempts": 1},
    }
    assert result["jump"]["earned"] == 40 + 30 + 60 + 40 and result["jump"]["breakdown"] == {"firstAttempt": 0, "improvement": 40, "twoStar": 30, "threeStar": 60, "perfect": 40}, "1★ 直跳 3★ 完美：进步差 + 两档首达 + 首次完美"
    assert result["jump"]["coins"] == 260 + (20 + 2 * 5) + (40 + 30 + 60 + 40)
    assert result["valid"] == "ok"


def test_economy_journey_and_lab_helpers_grant_once(pyquest_page: Page, pyquest_url: str) -> None:
    """grantJourney +20 一次（guarded by journey.rewarded）；grantLabScene +50 每场景一次（rewarded 列表）；档案仍合法。"""
    open_game(pyquest_page, pyquest_url)
    result = pyquest_page.evaluate(
        """() => {
            const s = PyQuestCore.ensureArchiveShape(PyQuestCore.createArchive());
            const out = [PyQuestEconomy.grantJourney(s, 'w03'), PyQuestEconomy.grantJourney(s, 'w03'), s.coins];
            out.push(PyQuestEconomy.grantLabScene(s, 'm2', 'objects-1'), PyQuestEconomy.grantLabScene(s, 'm2', 'objects-1'),
                     PyQuestEconomy.grantLabScene(s, 'm2', 'objects-2'), s.coins, s.levels.w03.journey.rewarded, s.labs.m2);
            let valid; try { PyQuestCore.validateArchive(JSON.parse(JSON.stringify(s))); valid = 'ok'; } catch (e) { valid = e.message; }
            out.push(valid);
            return out;
        }"""
    )
    assert result == [20, 0, 20, 50, 0, 50, 120, True, {"scenes": {}, "rewarded": ["objects-1", "objects-2"]}, "ok"]


# ---------------------------------------------------------------- PyQuestQuestions（题源适配器）


def test_question_adapter_parses_quiz_json_and_builds_every_week_pool(pyquest_page: Page, pyquest_url: str) -> None:
    """parseQuizData 只收合法题（稳定 id 前缀 + 序号）；renderInline 行内反引号变 <code>；
    16 周题池各自由周课件（W07 两份）+ 模块页归属题 + 补充题库组成，全部 ≥10 题、id 唯一、无来源警告。"""
    open_game(pyquest_page, pyquest_url)
    result = pyquest_page.evaluate(
        """async () => {
            const html = '<div class="pyv2-quiz"><script type="application/json" class="quiz-data">' +
              JSON.stringify({ title: 'T', questions: [
                { q: 'A `x`?', opts: ['1', '2'], a: 0, explain: 'e' },
                { q: '', opts: ['1', '2'], a: 0 },
                { q: 'C', opts: ['1'], a: 0 },
                { q: 'D', opts: ['1', '2'], a: 5 } ] }) + '</script></div>';
            const parsed = PyQuestQuestions.parseQuizData(html, 'w99-deck-').map(q => [q.id, q.q, q.opts.length, q.explain]);
            const host = document.createElement('div');
            PyQuestQuestions.renderInline(host, 'a `b` <c>');
            const inline = [host.textContent, host.getElementsByTagName('code').length, host.childNodes.length, host.children.length];
            const pools = {};
            for (const level of PyQuestCampaign.LEVELS) {
              const r = await PyQuestQuestions.loadPool(level.id);
              pools[level.id] = { n: r.questions.length, dup: r.duplicates, warnings: r.warnings, ids: r.questions.map(q => q.id),
                                  kinds: [...new Set(r.questions.map(q => q.kind))].sort(), texts: r.questions.map(q => q.q + '|' + q.opts[q.a]) };
            }
            return { parsed, inline, pools, assignment: PyQuestQuestions.WEEK_ASSIGNMENT };
        }"""
    )
    assert result["parsed"] == [["w99-deck-1", "A `x`?", 2, "e"]]
    assert result["inline"] == ["a b <c>", 1, 3, 1], "行内反引号 → 一个 <code>，其余是文本节点（< 不被当作标签）"
    pools = result["pools"]
    for week in range(1, 17):
        pool = pools[f"w{week:02d}"]
        assert pool["n"] >= 10 and pool["warnings"] == [], f"W{week:02d} 题池 {pool['n']} 题，警告 {pool['warnings']}"
        assert len(set(pool["ids"])) == pool["n"], f"W{week:02d} id 必须唯一"
        assert len(set(pool["texts"])) == pool["n"], f"W{week:02d} 课件与模块页重复的同一道题只保留一份"
        assert {"deck", "supplement"} <= set(pool["kinds"]), f"W{week:02d} 来源 {pool['kinds']}"
    # W01 课件直接复用了 m0 小测的第 3 题：去重后 3 + 2 + 12 = 17
    assert pools["w01"]["n"] == 17 and pools["w01"]["dup"] == 1 and pools["w01"]["kinds"] == ["deck", "module", "supplement"]
    assert pools["w01"]["ids"][:5] == ["w01-deck-1", "w01-deck-2", "w01-deck-3", "w01-module-1", "w01-module-2"]
    assert "w07-deck-7" in pools["w07"]["ids"] and "w07-module-2" in pools["w07"]["ids"], "W07 两份课件连续编号 + m3/m4 各一题"
    assert "module" not in pools["w11"]["kinds"], "m5 的题按主题分给 W09/W10/W12/W13；W11 只有课件 + 补充题库"
    for module, count in (("m0", 3), ("m1", 4), ("m2", 5), ("m3", 4), ("m4", 3), ("m5", 5), ("m6", 3), ("m7", 3)):
        assigned = sum(len(src["indexes"]) for sources in result["assignment"].values() for src in sources if src["module"] == module)
        assert assigned == count, f"{module} 的 {count} 题必须全部分配出去"

# ---------------------------------------------------------------- 试炼端到端：真实题池全对 → 3★ 完美通关 → 下一关解锁


def test_w01_real_pool_all_correct_gives_three_stars_perfect_coins_and_unlocks_w02(pyquest_page: Page, pyquest_url: str) -> None:
    """新档案 W01：面板里「试炼」已启用 → 10 题全对（题干与答案取自真实题池）→ 每答对一题剩余 Bug 幻影减一 →
    结算 3 星 + 完美通关、金币 +70（20 + 5×10）、HUD 同步；返回地图 W01 精通三星、W02 可挑战。"""
    start_game(pyquest_page, pyquest_url)
    expect(coins_hud(pyquest_page)).to_have_text("0")
    panel = open_panel(pyquest_page, "w01")
    trial_btn = panel.locator("[data-pq-action='trial']")
    expect(trial_btn).to_be_enabled()
    expect(panel.locator("#pq-action-hint-trial")).to_contain_text("10 题")
    assert "成绩构成" not in panel.inner_text() and "考核方式" not in panel.inner_text()
    trial_btn.click()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)

    section = pyquest_page.get_by_role("region", name="试炼", exact=True)
    expect(section).to_have_attribute("data-pq-trial", "w01")
    expect(section.locator("[data-pq-question]")).to_be_visible()
    expect(section.locator("button[data-pq-option]")).to_have_count(4)
    for btn in section.locator("button[data-pq-option]").all():
        expect(btn).to_have_attribute("aria-pressed", "false")
    expect(section.locator("[data-pq-progress]")).to_have_text("第 1 / 10 题")
    expect(section.locator("[data-pq-bugs]")).to_have_attribute("data-pq-bugs", "10")
    expect(section.locator("[data-pq-item='solve-card']")).to_be_disabled(), "没有解题卡时按钮禁用"
    expect(section.locator("[data-pq-action='next']")).to_be_disabled(), "作答前不能跳题"
    expect(pyquest_page.locator(f"{GAME} [data-pq-level-panel]")).to_have_count(0)

    seen = set()
    for i in range(10):
        question = current_question(pyquest_page)
        assert question not in seen and question in w01_answers(), "不重复抽题，且全部来自 W01 真实题池"
        seen.add(question)
        answer(pyquest_page, True)
        expect(section.locator("[data-pq-bugs]")).to_have_attribute("data-pq-bugs", str(9 - i)), "答对格式化一只 Bug 幻影"
        expect(section.locator("[data-pq-bugs] .pq-bug:not(.is-formatted)")).to_have_count(9 - i)
        next_question(pyquest_page)
    expect(section.locator("[data-pq-question]")).to_have_count(0)

    result = pyquest_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_be_visible()
    expect(result).to_have_attribute("data-pq-result", "w01")
    expect(result.locator("[data-pq-stars]")).to_have_attribute("data-pq-stars", "3")
    expect(result.locator("[data-pq-stars] .pq-result__star[data-pq-star='on']")).to_have_count(3)
    expect(result).to_contain_text("完美通关")
    expect(result).to_contain_text("格式化了 10 只 Bug 幻影")
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "70")
    expect(result.locator("[data-pq-coin-count]")).to_have_text("+70")
    expect(result.locator("[data-pq-drop]")).to_have_count(1), "#55 掉落的挂载点"
    expect(result.locator("[data-pq-tip]")).to_be_visible()
    expect(result.locator("[data-pq-tip]")).to_contain_text("课堂小贴士")
    expect(coins_hud(pyquest_page)).to_have_text("70")
    assert "成绩构成" not in result.inner_text() and "评分比例" not in result.inner_text()

    archive = read_archive(pyquest_page)
    assert archive["coins"] == 70 and archive["levelId"] == "w01"
    best = archive["levels"]["w01"]["trial"]["best"]
    assert best == {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 10, "total": 10, "stars": 3, "perfect": True,
                    "displayStars": 3, "unassistedStars": 3, "attempts": 1}
    assert archive["levels"]["w01"]["trial"]["draft"] is None, "结算后草稿清空"
    last_order = archive["levels"]["w01"]["trial"]["lastOrder"]
    assert len(last_order) == len(set(last_order)) == 10, "结算后留下本题序（10 个不重复的稳定 id）"
    assert all(q.startswith("w01-") for q in last_order)

    back_to_map(pyquest_page)
    expect(node(pyquest_page, "w01")).to_have_class(re.compile(r"\bis-mastered\b"))
    expect(node(pyquest_page, "w01").locator(".pq-node__stars [data-pq-star='on']")).to_have_count(3)
    expect(node(pyquest_page, "w02")).to_have_class(re.compile(r"\bis-available\b"))
    expect(coins_hud(pyquest_page)).to_have_text("70")
