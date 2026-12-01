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


def continue_with_archive(page: Page, pyquest_url: str, archive: dict, reduced_motion: bool = True) -> None:
    """先打开游戏页（localStorage 需要同源文档）→ 写入档案 → 重载 → 「继续游戏」进入地图。"""
    open_game(page, pyquest_url, reduced_motion)
    seed_archive(page, archive)
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def read_archive(page: Page) -> dict | None:
    raw = page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY)
    return None if raw is None else json.loads(raw)


def coins_hud(page: Page):
    """标题栏金币（HUD）。"""
    return page.locator(f"{GAME} [data-pq-coin-value]")


def record_sfx(page: Page) -> None:
    """从平台侧包一层 PyQuestAudio.play，记录试炼期间播放的音效名（不动模块内部）。"""
    page.evaluate(
        """() => { const orig = PyQuestAudio.play.bind(PyQuestAudio); window.__pqSfx = [];
            PyQuestAudio.play = name => { window.__pqSfx.push(name); return orig(name); }; }"""
    )


def sfx_played(page: Page) -> set[str]:
    return set(page.evaluate("window.__pqSfx"))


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
    """地图 → 关卡面板 → 试炼 → 等到第一题（或续答提示）出现，返回试炼区域。
    第一题要等三个题源的请求，用显式等待（expect 的 5s 默认超时不受 page 默认超时影响）。"""
    panel = open_panel(page, level)
    trial_btn = panel.locator("[data-pq-action='trial']")
    expect(trial_btn).to_be_enabled()
    trial_btn.click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    section = page.get_by_role("region", name="试炼", exact=True)
    section.locator("[data-pq-question]").first.wait_for(timeout=15_000)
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
    """starsFor：完成 1 星、≥70% 2 星、≥90% 3 星（阈值取整，7/10 是 2 星不是 3 星）；基础：首次 20+5×答对、重打只发正差；
    里程碑 +30/+60/+40 首通与重打都在首次达成时发（1★ 直跳 3★ 两档都发）；更差的重打不改最佳记录；
    协助通关照发星级奖金、不发完美奖金；双倍金币卡整次 ×2 并消耗；结算后档案通过 validateArchive。"""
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
    # 首通 7/10 → 2 星：基础 20 + 5×7，加首达 2★ +30（首通与重打一视同仁）
    assert result["first"] == {
        "coins": 85, "stars": 2, "perfect": False, "first": True, "levelId": "w01",
        "breakdown": {"firstAttempt": 55, "improvement": 0, "twoStar": 30, "threeStar": 0, "perfect": 0},
        "best": {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 7, "total": 10, "stars": 2, "displayStars": 2, "unassistedStars": 2, "attempts": 1},
    }
    # 更差的重打：最佳记录不变、金币不变，只累计次数
    assert result["worse"] == {
        "coins": 85, "earned": 0,
        "best": {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 7, "total": 10, "stars": 2, "displayStars": 2, "unassistedStars": 2, "attempts": 2},
    }
    # 2★ 首通后重打全对：进步 (10−7)×5 + 首达 3★ +60 + 首次完美 +40
    assert result["better"]["coins"] == 200 and result["better"]["earned"] == 115
    assert result["better"]["breakdown"] == {"firstAttempt": 0, "improvement": 15, "twoStar": 0, "threeStar": 60, "perfect": 40}
    assert result["better"]["best"] == {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 10, "total": 10, "stars": 3, "perfect": True, "displayStars": 3, "unassistedStars": 3, "attempts": 3}
    assert result["again"] == {"coins": 200, "earned": 0, "attempts": 4}, "无进步的重打不发金币"
    # 协助通关 5/10 首通：基础 45，双倍卡整次 ×2 = 90；星级奖金按星级算、完美奖金只给无协助满分
    assert result["doubled"] == {
        "coins": 290, "earned": 90, "doubled": True, "armed": False, "levelId": "w02",
        "best": {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 5, "total": 10, "stars": 1, "displayStars": 1, "assisted": True, "attempts": 1},
    }
    # 1★ 首通 2/10（30）后直跳 3★ 完美：进步差 40 + 两档首达 90 + 首次完美 40 = 170
    assert result["jump"]["earned"] == 40 + 30 + 60 + 40 and result["jump"]["breakdown"] == {"firstAttempt": 0, "improvement": 40, "twoStar": 30, "threeStar": 60, "perfect": 40}
    assert result["jump"]["coins"] == 290 + (20 + 2 * 5) + (40 + 30 + 60 + 40)
    assert result["valid"] == "ok"


def test_economy_journey_and_lab_helpers_grant_once(pyquest_page: Page, pyquest_url: str) -> None:
    """grantJourney +20 一次（guarded by journey.rewarded）；grantLabScene 只对 labs 状态模块已注册且已完成的场景
    +50 一次，未完成 / 未知场景 / 未知实验室一律 0 且不改档；档案仍合法。"""
    open_game(pyquest_page, pyquest_url)
    result = pyquest_page.evaluate(
        """() => {
            const s = PyQuestCore.ensureArchiveShape(PyQuestCore.createArchive());
            const out = [PyQuestEconomy.grantJourney(s, 'w03'), PyQuestEconomy.grantJourney(s, 'w03'), s.coins];
            // 从真实注册表挑一个已注册场景（#51 lab-wrapped 注册的场景）
            let labId = null, sceneId = null;
            for (const [id, lab] of Object.entries(s.labs)) { const first = Object.keys(lab.scenes)[0]; if (first) { labId = id; sceneId = first; break; } }
            out.push(labId, sceneId, Object.keys(s.labs[labId].scenes).length);
            out.push(PyQuestEconomy.grantLabScene(s, labId, sceneId), s.coins, s.labs[labId].rewarded.slice()); // 未完成：不发
            const record = s.labs[labId].scenes[sceneId]; record.done = true; record.attempts = 1;
            out.push(PyQuestEconomy.grantLabScene(s, labId, sceneId), PyQuestEconomy.grantLabScene(s, labId, sceneId), s.coins);
            out.push(PyQuestEconomy.grantLabScene(s, labId, 'not-a-scene'), PyQuestEconomy.grantLabScene(s, 'm9', sceneId), s.coins);
            out.push(s.levels.w03.journey.rewarded, s.labs[labId].rewarded);
            let valid; try { PyQuestCore.validateArchive(JSON.parse(JSON.stringify(s))); valid = 'ok'; } catch (e) { valid = e.message; }
            out.push(valid);
            return out;
        }"""
    )
    assert result[:3] == [20, 0, 20], "旅程 +20 一次"
    lab_id, scene_id, scene_count = result[3], result[4], result[5]
    assert lab_id and scene_id and scene_count >= 1, "labs 状态模块必须已注册带场景的实验室"
    assert result[6:9] == [0, 20, []], "场景未完成：不发、不改档"
    assert result[9:12] == [50, 0, 70], "完成后 +50 一次，重复 0"
    assert result[12:15] == [0, 0, 70], "未知场景 / 未知实验室不发"
    assert result[15:17] == [True, [scene_id]] and result[17] == "ok"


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
    结算 3 星 + 完美通关、金币 +200（20 + 5×10 + 首达 3★ 60 + 首次完美 40）、HUD 同步；返回地图 W01 精通三星、W02 可挑战。"""
    start_game(pyquest_page, pyquest_url)
    record_sfx(pyquest_page)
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
    expect(result.locator(".pq-result__badge.is-perfect")).to_have_text("完美通关")
    expect(result).to_contain_text("格式化了 10 只 Bug 幻影")
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "200")
    expect(result.locator("[data-pq-coin-count]")).to_have_text("+200")
    expect(result.locator(".pq-result__breakdown")).to_have_text("首次试炼 70 · 首达 2 星 +30 · 首达 3 星 +60 · 首次完美通关 +40"), "0→3★ 两档首达都发：与先 2★ 再全对的 85 + 115 = 200 同酬"
    expect(result.locator("[data-pq-drop]")).to_have_count(1), "#55 掉落的挂载点"
    expect(result.locator("[data-pq-tip]")).to_be_visible()
    expect(result.locator("[data-pq-tip]")).to_contain_text("课堂小贴士")
    expect(coins_hud(pyquest_page)).to_have_text("200")
    assert {"correct", "star", "coin"} <= sfx_played(pyquest_page) and "wrong" not in sfx_played(pyquest_page), "音效：答对拨弦、星星琶音、金币叮"
    assert "成绩构成" not in result.inner_text() and "评分比例" not in result.inner_text()

    archive = read_archive(pyquest_page)
    assert archive["coins"] == 200 and archive["levelId"] == "w01"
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
    expect(coins_hud(pyquest_page)).to_have_text("200")


def run_trial(page: Page, plan: list[bool]):
    """按计划打完一整场并进入结算页，返回结算区域。"""
    play(page, plan)
    return settle(page)


# ---------------------------------------------------------------- 星级与金币规则（真实题池）


def test_three_wrong_gives_two_stars_then_replay_all_correct_pays_exact_improvement_and_bonuses(pyquest_page: Page, pyquest_url: str) -> None:
    """首战 7/10 → 2 星、金币 55 + 首达 2★ 30 = 85、W01 已通关两星、W02 开放；「再试一次」全对 → 进步 (10−7)×5 + 首达 3★ +60 + 首次完美 +40
    = +115，HUD 200；第三次全对无进步 → +0；W01 精通三星。"""
    start_game(pyquest_page, pyquest_url)
    record_sfx(pyquest_page)
    enter_trial(pyquest_page)
    result = run_trial(pyquest_page, [True] * 7 + [False] * 3)
    expect(result.locator("[data-pq-stars]")).to_have_attribute("data-pq-stars", "2")
    expect(result.locator("[data-pq-stars] .pq-result__star[data-pq-star='on']")).to_have_count(2)
    expect(result.locator(".pq-result__badge.is-perfect")).to_have_count(0)
    expect(result).to_contain_text("3 只溜走了")
    assert "wrong" in sfx_played(pyquest_page), "答错闷响"
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "85")
    expect(result.locator("[data-pq-coin-count]")).to_have_text("+85")
    expect(result.locator(".pq-result__breakdown")).to_have_text("首次试炼 55 · 首达 2 星 +30")
    expect(coins_hud(pyquest_page)).to_have_text("85")
    best = read_archive(pyquest_page)["levels"]["w01"]["trial"]["best"]
    assert best == {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 7, "total": 10, "stars": 2, "displayStars": 2, "unassistedStars": 2, "attempts": 1}

    back_to_map(pyquest_page)
    expect(node(pyquest_page, "w01")).to_have_class(re.compile(r"\bis-cleared\b"))
    expect(node(pyquest_page, "w01").locator(".pq-node__stars [data-pq-star='on']")).to_have_count(2)
    expect(node(pyquest_page, "w02")).to_have_class(re.compile(r"\bis-available\b"))

    enter_trial(pyquest_page)
    result = run_trial(pyquest_page, [True] * 10)
    expect(result.locator("[data-pq-stars]")).to_have_attribute("data-pq-stars", "3")
    expect(result.locator(".pq-result__badge.is-perfect")).to_have_text("完美通关")
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "115")
    expect(result.locator(".pq-result__breakdown")).to_have_text("刷新最佳 +15 · 首达 3 星 +60 · 首次完美通关 +40")
    expect(coins_hud(pyquest_page)).to_have_text("200"), "先考差再进步的学生与首战全对的学生最终同酬"
    best = read_archive(pyquest_page)["levels"]["w01"]["trial"]["best"]
    assert best == {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 10, "total": 10, "stars": 3, "perfect": True, "displayStars": 3, "unassistedStars": 3, "attempts": 2}

    # 再试一次（结算页按钮）：同样全对，没有进步就不发金币
    result.get_by_role("button", name="再试一次", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="试炼结算", exact=True)).to_have_count(0)
    result = run_trial(pyquest_page, [True] * 10)
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "0")
    expect(result.locator("[data-pq-coin-count]")).to_have_text("0")
    expect(result).to_contain_text("没有刷新最佳成绩")
    expect(coins_hud(pyquest_page)).to_have_text("200")
    assert read_archive(pyquest_page)["levels"]["w01"]["trial"]["best"]["attempts"] == 3

    back_to_map(pyquest_page)
    expect(node(pyquest_page, "w01")).to_have_class(re.compile(r"\bis-mastered\b"))
    expect(node(pyquest_page, "w01").locator(".pq-node__stars [data-pq-star='on']")).to_have_count(3)


def test_five_wrong_gives_one_star_and_still_unlocks_next_level(pyquest_page: Page, pyquest_url: str) -> None:
    """5/10 → 1 星，金币 20 + 25 = 45；主线解锁不看星级：W02 仍开放。"""
    start_game(pyquest_page, pyquest_url)
    enter_trial(pyquest_page)
    result = run_trial(pyquest_page, [False] * 5 + [True] * 5)
    expect(result.locator("[data-pq-stars]")).to_have_attribute("data-pq-stars", "1")
    expect(result).to_contain_text("答对 7 题可得 2 星")
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "45")
    expect(coins_hud(pyquest_page)).to_have_text("45")
    back_to_map(pyquest_page)
    expect(node(pyquest_page, "w01")).to_have_class(re.compile(r"\bis-cleared\b"))
    expect(node(pyquest_page, "w01").locator(".pq-node__stars [data-pq-star='on']")).to_have_count(1)
    expect(node(pyquest_page, "w02")).to_have_class(re.compile(r"\bis-available\b"))


def test_double_coin_card_doubles_whole_settlement_and_is_consumed_with_animated_result(pyquest_page: Page, pyquest_url: str) -> None:
    """档案里 doubleArmed：首战全对 (70 + 60 + 40)×2 = +400（结算页标出双倍），标记随后清掉；不模拟动效减弱——
    结算页按 幻影清场 → 星级 → 金币逐枚 的动画走到终值。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(doubleArmed=True), reduced_motion=False)
    enter_trial(pyquest_page)
    result = run_trial(pyquest_page, [True] * 10)
    expect(result).to_have_attribute("data-pq-doubled", "")
    expect(result.locator("[data-pq-coin-count]")).to_have_text("+400", timeout=10_000)
    expect(result.locator("[data-pq-stars] .pq-result__star[data-pq-star='on']")).to_have_count(3, timeout=10_000)
    expect(result.locator("[data-pq-beat='phantoms'] .pq-bug.is-formatted")).to_have_count(10)
    expect(result.locator("[data-pq-beat='tip']")).to_have_class(re.compile(r"\bis-in\b"), timeout=10_000)
    expect(coins_hud(pyquest_page)).to_have_text("400")
    archive = read_archive(pyquest_page)
    assert archive["doubleArmed"] is False and archive["coins"] == 400
    assert archive["levels"]["w01"]["trial"]["best"]["perfect"] is True


# ---------------------------------------------------------------- 草稿：中途离开 → 继续前次 / 重新开始


def test_leaving_mid_trial_saves_draft_and_continue_resumes_at_question_four(pyquest_page: Page, pyquest_url: str) -> None:
    """答 3 题后点「返回」→ 地图；档案里 draft 记录题序 / 选项序 / 已答 / index=3；面板按钮变「继续试炼」→
    「继续上次试炼？」→ 继续前次：从第 4 题开始，题目与已答的 3 题不重复，Bug 幻影剩余数扣掉已答；打完结算后草稿清空。"""
    start_game(pyquest_page, pyquest_url)
    section = enter_trial(pyquest_page)
    answered: list[str] = []
    for i in range(3):
        answered.append(current_question(pyquest_page))
        answer(pyquest_page, i % 2 == 0)
        if i < 2:
            next_question(pyquest_page)
    section.get_by_role("button", name="返回", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    draft = read_archive(pyquest_page)["levels"]["w01"]["trial"]["draft"]
    assert draft["levelId"] == "w01" and draft["index"] == 2 and draft["assisted"] is False, "index = 离开时显示的题（第 3 题，已作答未前进）"
    assert len(draft["questionOrder"]) == 10 and len(set(draft["questionOrder"])) == 10
    assert sorted(draft["answers"]) == sorted(draft["questionOrder"][:3]), "已答的正好是题序前 3 题"
    assert all(sorted(draft["optionOrder"][qid]) == [0, 1, 2, 3] for qid in draft["questionOrder"]), "选项序是 0–3 的排列"

    panel = open_panel(pyquest_page, "w01")
    trial_btn = panel.locator("[data-pq-action='trial']")
    expect(trial_btn).to_have_text("继续试炼")
    expect(panel.locator("#pq-action-hint-trial")).to_contain_text("可从第 4 题继续")
    trial_btn.click()
    dialog = pyquest_page.get_by_role("dialog", name="继续上次试炼？", exact=True)
    expect(dialog).to_contain_text("已作答 3 题，草稿已保存，将从第 4 题继续")
    dialog.get_by_role("button", name="继续前次", exact=True).click()
    expect(dialog).to_have_count(0)
    section = pyquest_page.get_by_role("region", name="试炼", exact=True)
    expect(section.locator("[data-pq-progress]")).to_have_text("第 4 / 10 题")
    expect(section.locator("[data-pq-bugs]")).to_have_attribute("data-pq-bugs", "7")
    assert current_question(pyquest_page) not in answered, "从第 4 题继续，不重复已答的题"
    resumed = read_archive(pyquest_page)["levels"]["w01"]["trial"]["draft"]
    assert resumed["questionOrder"] == draft["questionOrder"] and resumed["index"] == 3, "续答沿用原题序，index 落到第 4 题"

    result = run_trial(pyquest_page, [True] * 7)
    expect(result.locator("[data-pq-stars]")).to_have_attribute("data-pq-stars", "3"), "前 3 题对 2 + 后 7 题全对 = 9/10"
    assert read_archive(pyquest_page)["levels"]["w01"]["trial"]["draft"] is None


def test_escape_leaves_with_draft_and_restart_prompt_discards_it(pyquest_page: Page, pyquest_url: str) -> None:
    """Esc 离开试炼 → 地图且草稿保留；再进面板弹出续答提示，提示上按 Esc = 返回地图、草稿仍在；
    「重新开始」→ 第 1 / 10 题、草稿清空重抽、Bug 幻影回满。"""
    start_game(pyquest_page, pyquest_url)
    enter_trial(pyquest_page)
    answer(pyquest_page, True)
    next_question(pyquest_page)
    answer(pyquest_page, False)
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    draft = read_archive(pyquest_page)["levels"]["w01"]["trial"]["draft"]
    assert draft["index"] == 1 and len(draft["answers"]) == 2

    panel = open_panel(pyquest_page, "w01")
    panel.locator("[data-pq-action='trial']").click()
    dialog = pyquest_page.get_by_role("dialog", name="继续上次试炼？", exact=True)
    expect(dialog).to_be_visible()
    expect(dialog.get_by_role("button", name="继续前次", exact=True)).to_be_focused()
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert read_archive(pyquest_page)["levels"]["w01"]["trial"]["draft"]["index"] == 1, "提示上 Esc 不丢草稿"

    panel = open_panel(pyquest_page, "w01")
    panel.locator("[data-pq-action='trial']").click()
    pyquest_page.get_by_role("dialog", name="继续上次试炼？", exact=True).get_by_role("button", name="重新开始", exact=True).click()
    section = pyquest_page.get_by_role("region", name="试炼", exact=True)
    expect(section.locator("[data-pq-progress]")).to_have_text("第 1 / 10 题")
    expect(section.locator("[data-pq-bugs]")).to_have_attribute("data-pq-bugs", "10")
    draft = read_archive(pyquest_page)["levels"]["w01"]["trial"]["draft"]
    assert draft["index"] == 0 and draft["answers"] == {} and len(draft["questionOrder"]) == 10


# ---------------------------------------------------------------- 任一题源失败只记警告；解题卡；纯键盘


def test_aborting_the_deck_source_still_starts_the_trial_from_the_remaining_pool(pyquest_page: Page, pyquest_url: str) -> None:
    """拦截周课件请求 → 只记一条警告，试炼照常开始：抽到的 10 题全部来自模块页 + 补充题库，可正常作答到结算。"""
    pyquest_page.route(re.compile(r"/python/v2/slides/w01\.html$"), lambda route: route.abort())
    start_game(pyquest_page, pyquest_url)
    enter_trial(pyquest_page)
    pool = pyquest_page.evaluate("async () => { const r = await PyQuestQuestions.loadPool('w01'); return { n: r.questions.length, warnings: r.warnings, ids: r.questions.map(q => q.id) }; }")
    assert pool["n"] == 15 and len(pool["warnings"]) == 1 and "周课件小测" in pool["warnings"][0], pool
    draft = read_archive(pyquest_page)["levels"]["w01"]["trial"]["draft"]
    assert len(draft["questionOrder"]) == 10 and all(q.startswith(("w01-module-", "w01-s")) for q in draft["questionOrder"]), draft["questionOrder"]
    result = run_trial(pyquest_page, [True] * 10)
    expect(result.locator("[data-pq-stars]")).to_have_attribute("data-pq-stars", "3")
    pyquest_page.unroute(re.compile(r"/python/v2/slides/w01\.html$"))


def test_solve_card_hides_two_wrong_options_marks_assisted_and_blocks_perfect(pyquest_page: Page, pyquest_url: str) -> None:
    """档案里有 2 张解题卡：按钮可用 → 排除两个错误项（正确项仍在）、库存 −1、草稿 assisted；两张用完后按钮禁用；
    全对也只得 3 星 + 协助通关，不是完美通关；best.perfect=false / assisted=true / unassistedStars=0；
    金币 = 首通 70 + 首达 2★ 30 + 首达 3★ 60 = 160（星级奖金照发），没有完美奖金 40。"""
    continue_with_archive(pyquest_page, pyquest_url, json.loads((FIXTURES / "archive-w01-solve-card.json").read_text(encoding="utf-8")))
    section = enter_trial(pyquest_page)
    solve = section.locator("[data-pq-item='solve-card']")
    expect(solve).to_be_enabled()
    expect(solve).to_have_attribute("aria-label", re.compile("剩余 2 张"))
    expect(section.locator("#pq-solve-card-hint")).to_contain_text("剩余 2 张 · 使用后本次记为协助通关")
    expect(section.locator("button[data-pq-option]")).to_have_count(4)

    solve.click()
    expect(section.locator("button[data-pq-option]:visible")).to_have_count(2)
    expect(section.locator("button[data-pq-option][hidden]")).to_have_count(2)
    expect(section.locator("[data-pq-feedback]")).to_contain_text("解题卡排除了两个错误选项")
    expect(section.locator("[data-pq-feedback]")).to_contain_text("协助通关")
    expect(solve).to_be_disabled(), "同一题不能连用"
    draft = read_archive(pyquest_page)["levels"]["w01"]["trial"]["draft"]
    assert draft["assisted"] is True and len(draft["optionOrder"][draft["questionOrder"][0]]) == 2
    assert read_archive(pyquest_page)["inventory"] == {"solve-card": 1}
    answer(pyquest_page, True)  # 排除后正确选项仍可选
    next_question(pyquest_page)

    expect(solve).to_be_enabled()
    solve.click()
    expect(section.locator("button[data-pq-option]:visible")).to_have_count(2)
    assert read_archive(pyquest_page)["inventory"] == {"solve-card": 0}
    expect(solve).to_have_attribute("aria-label", re.compile("剩余 0 张"))
    answer(pyquest_page, True)
    next_question(pyquest_page)
    expect(solve).to_be_disabled(), "没有解题卡时按钮禁用"
    expect(section.locator("#pq-solve-card-hint")).to_contain_text("没有解题卡")
    expect(section.locator("button[data-pq-option]:visible")).to_have_count(4)

    result = run_trial(pyquest_page, [True] * 8)
    expect(result.locator("[data-pq-stars]")).to_have_attribute("data-pq-stars", "3")
    expect(result).to_have_attribute("data-pq-assisted", "")
    expect(result).not_to_have_attribute("data-pq-perfect", "")
    expect(result).to_contain_text("协助通关")
    expect(result.locator(".pq-result__badge.is-perfect")).to_have_count(0)
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "160")
    expect(result.locator(".pq-result__breakdown")).to_have_text("首次试炼 70 · 首达 2 星 +30 · 首达 3 星 +60")
    best = read_archive(pyquest_page)["levels"]["w01"]["trial"]["best"]
    assert best == {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": 10, "total": 10, "stars": 3, "perfect": False,
                    "displayStars": 3, "unassistedStars": 0, "assisted": True, "attempts": 1}
    # 首通必掉一件道具（#55 掉落挂在结算页 [data-pq-drop]）：两张解题卡都已用掉，道具栏里只可能是掉落
    drop_item = result.locator("[data-pq-drop] .pq-drop").get_attribute("data-pq-drop-item")
    expect(result.locator("[data-pq-drop] .pq-drop")).to_have_attribute("data-pq-drop-result", "hit")
    assert read_archive(pyquest_page)["inventory"] == ({drop_item: 1} if drop_item else {})


def test_keyboard_only_playthrough_from_map_to_result_with_hud_coins(pyquest_page: Page, pyquest_url: str) -> None:
    """只用键盘：Tab 到 W01 节点 → Enter 开面板（焦点在「开始试炼」）→ Enter 进试炼 → Tab 到选项 Enter 作答 →
    焦点自动落到「下一题」→ Enter … → 「查看结算」→ Enter → 结算页焦点在「返回地图」→ Enter 回地图；
    期间 HUD 金币从 0 变为本次所得。"""
    start_game(pyquest_page, pyquest_url)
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
        focused = page.evaluate("document.activeElement.getAttribute('data-pq-level')")
        assert focused == "w01"
    page.keyboard.press("Enter")
    panel = page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)
    expect(panel.locator("[data-pq-action='trial']")).to_be_enabled()
    # 焦点圈：Tab 直到「试炼」按钮（面板里还有对照章节、关闭等可用控件）
    for _ in range(8):
        if panel.locator("[data-pq-action='trial']").evaluate("el => el === document.activeElement"):
            break
        page.keyboard.press("Tab")
    expect(panel.locator("[data-pq-action='trial']")).to_be_focused()
    page.keyboard.press("Enter")
    section = page.get_by_role("region", name="试炼", exact=True)
    expect(section.locator("[data-pq-question]")).to_be_focused()

    for i in range(10):
        page.keyboard.press("Tab")
        expect(section.locator("button[data-pq-option]").first).to_be_focused()
        # 键盘也要选对：按 Tab 次数走到正确选项（A=1 次 …），此处按题干独立查出正确项的位置
        question = current_question(page)
        texts = option_texts(page)
        position = texts.index(w01_answers()[question])
        for _ in range(position):
            page.keyboard.press("Tab")
        expect(section.locator("button[data-pq-option]").nth(position)).to_be_focused()
        page.keyboard.press("Enter")
        expect(section.locator("[data-pq-feedback]")).to_contain_text("回答正确")
        expect(section.locator("[data-pq-action='next']")).to_be_focused()
        page.keyboard.press("Enter")
    result = page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_be_visible()
    expect(result.get_by_role("button", name="返回地图", exact=True)).to_be_focused()
    expect(coins_hud(page)).to_have_text("200")
    page.keyboard.press("Enter")
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    expect(coins_hud(page)).to_have_text("200")


def test_narrow_viewport_stacks_options_and_result_without_horizontal_overflow(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：选项纵向单列、题干 / 解题卡 / 下一题完整可见；结算页各节拍换行、无横向滚动。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    start_game(pyquest_page, pyquest_url)
    section = enter_trial(pyquest_page)
    expect(pyquest_page.get_by_text("横屏体验更佳", exact=True)).to_be_visible()
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    first = section.locator("button[data-pq-option]").nth(0).bounding_box()
    second = section.locator("button[data-pq-option]").nth(1).bounding_box()
    assert first and second and second["y"] >= first["y"] + first["height"] - 1, "选项纵向堆叠"
    assert first["x"] >= 0 and first["x"] + first["width"] <= 390
    result = run_trial(pyquest_page, [True] * 10)
    for beat in ("phantoms", "stars", "coins", "tip"):
            box = result.locator(f"[data-pq-beat='{beat}']").bounding_box()
            assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, beat
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
