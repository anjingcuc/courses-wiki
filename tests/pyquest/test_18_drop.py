"""T18 · 掉落（GDD §9）：PyQuestDrop 在每次试炼 / 裂隙结算判定一次 —— 首通 / 完美必掉、刷新最佳 60%、重打 20%、
裂隙完成 60%；权重 解题卡 30 / 时间沙漏 25 / 双倍 15 / 知识卷轴 15 / 护盾 10 /（迷雾罗盘 5，开卖后自动加入）；
同类上限 9 满则重抽其他类，全满进「待领取」（永不折算金币）；连续 3 次未掉后第 4 次必掉。

接缝（seam 1）：对构建后的 site/ 在真实浏览器中驱动试炼 / 裂隙结算页与地图「待领取」弹窗；
PyQuestDrop / PyQuestEconomy / PyQuestTrial.onResult 是工单明文公开给 #56 / #58 的接口。
期望值不靠被测代码算：测试用 Python 独立实现同一条 xorshift32 序列（种子 → 随机数 → 累加权重），
按 GDD 的概率与权重推出该掉什么，再与浏览器里的结果对照；并验证导出的档案逐位复现同一序列。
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

GDD_WEIGHTS = {"solve-card": 30, "hourglass": 25, "double-coin": 15, "scroll": 15, "shield": 10, "compass": 5}
ITEM_NAMES = {"solve-card": "解题卡", "hourglass": "时间沙漏", "double-coin": "双倍金币卡", "scroll": "知识卷轴", "shield": "护盾", "compass": "迷雾罗盘"}
PITY = 3
CAP = 9
# 试炼开局在掉落判定前消耗的随机数：17 题题池洗牌 16 次 + 10 题选项序各 3 次（课堂小贴士在结算页建好之后才抽）
TRIAL_DRAW_RANDOMS = 16 + 30
# 裂隙重洗：10 题题序 9 次 + 10 题选项序各 3 次
RIFT_DRAW_RANDOMS = 9 + 30

TWO_STAR_BEST = {
    "correct": 8, "total": 10, "stars": 2, "perfect": False, "unassistedStars": 2,
    "displayStars": 2, "starBoosted": False, "assisted": False, "attempts": 1,
}
PERFECT_BEST = {
    "correct": 10, "total": 10, "stars": 3, "perfect": True, "unassistedStars": 3,
    "displayStars": 3, "starBoosted": False, "assisted": False, "attempts": 1,
}
RIFT_SHAPE = {"completed": False, "completions": 0, "bestCorrect": 0, "draft": None}


# ---------------------------------------------------------------- xorshift32 预言机（与 core.js 同一条序列，独立实现）


class Rng:
    """archive.rngState 的 xorshift32：random() 返回 [0,1) 并推进状态。"""

    def __init__(self, seed: int, skip: int = 0) -> None:
        self.state = (seed & 0xFFFFFFFF) or 0x9E3779B9
        for _ in range(skip):
            self.random()

    def random(self) -> float:
        x = self.state
        x = (x ^ ((x << 13) & 0xFFFFFFFF)) & 0xFFFFFFFF
        x ^= x >> 17
        x = (x ^ ((x << 5) & 0xFFFFFFFF)) & 0xFFFFFFFF
        self.state = x
        return x / 4294967296


def rng_after(seed: int, n: int) -> int:
    return Rng(seed, skip=n).state


def pool(inventory: dict | None = None, ids: list[str] | None = None) -> list[tuple[str, int]]:
    """累加权重的抽取池：按 GDD 权重表顺序（迷雾罗盘已由 #58 开卖，权重 5 在池里）；可选只保留未满的类。"""
    items = [(i, GDD_WEIGHTS[i]) for i in (ids or list(GDD_WEIGHTS))]
    if inventory is not None:
        items = [(i, w) for i, w in items if inventory.get(i, 0) < CAP]
    return items


def weighted_pick(rng: Rng, items: list[tuple[str, int]]) -> str:
    total = sum(w for _, w in items)
    r = rng.random() * total
    for item_id, weight in items:
        r -= weight
        if r < 0:
            return item_id
    return items[-1][0]


def expected_roll(rng: Rng, chance: float | None, *, misses: int = 0, inventory: dict | None = None, items: list[str] | None = None) -> dict:
    """GDD §9 的判定（rng 已 positioned 在判定前的种子状态）：chance=None 表示不判定（不消耗随机数、不动保底计数）；
    概率 ≥ 1 或连续 3 次未掉 → 不掷概率直接抽；否则掷一次概率；掉落则按权重抽 1 件，满则未满的类里重抽 1 次，全满进待领取。"""
    if chance is None:
        return {"eligible": False, "misses": misses, "rngState": rng.state}
    forced = misses >= PITY
    hit = chance >= 1 or forced or rng.random() < chance
    if not hit:
        return {"eligible": True, "dropped": False, "forced": False, "misses": misses + 1, "rngState": rng.state}
    item = weighted_pick(rng, pool(ids=items))
    out = {"eligible": True, "dropped": True, "forced": forced and chance < 1, "misses": 0, "item": item,
           "first": None, "rerolled": False, "pending": False, "rngState": rng.state}
    if inventory is not None and inventory.get(item, 0) >= CAP:
        open_items = pool(inventory, items)
        if open_items:
            out.update(first=item, rerolled=True, item=weighted_pick(rng, open_items), rngState=rng.state)
        else:
            out.update(pending=True)
    return out


def expected_sequence(seed: int, chance: float, n: int) -> list[list]:
    """同一档案连续 n 次 roll：每次判定接着上一次的随机数状态继续。"""
    rng = Rng(seed)
    out = []
    misses = 0
    for _ in range(n):
        r = expected_roll(rng, chance, misses=misses)
        misses = r["misses"]
        out.append([r["dropped"], r.get("item"), r["rngState"]])
    return out


def find_seed(predicate, *, skip: int = 0, start: int = 1) -> int:
    """找一个让第 (skip+1) 个随机数满足条件的档案种子（skip 模拟抽题等前置消耗）。"""
    seed = start
    while True:
        if predicate(Rng(seed, skip=skip).random()):
            return seed
        seed += 1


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
        "rift": dict(RIFT_SHAPE if rift is None else rift),
    }


def continue_with_archive(page: Page, pyquest_url: str, archive: dict) -> None:
    open_game(page, pyquest_url)
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive])
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def read_archive(page: Page) -> dict | None:
    raw = page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY)
    return None if raw is None else json.loads(raw)


def validate_in_browser(page: Page, archive: dict) -> str:
    return page.evaluate("a => { try { PyQuestCore.validateArchive(a); return 'ok'; } catch (e) { return e.message; } }", archive)


def node(page: Page, level: str):
    return page.locator(f"{GAME} .pq-node[data-pq-level='{level}']")


def open_panel(page: Page, level: str = "w01"):
    page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id, { instant: true })", level)
    node(page, level).click()
    title = page.evaluate("id => { const l = PyQuestCampaign.levelById(id); return PyQuestCampaign.weekLabel(l) + ' · ' + l.title; }", level)
    panel = page.get_by_role("dialog", name=title, exact=True)
    expect(panel).to_be_visible()
    return panel


def option_texts(section, count: int = 4) -> list[str]:
    options = section.locator("button[data-pq-option]")
    return [strip_ticks(options.nth(i).locator(".pq-trial__option-text").text_content().strip()) for i in range(count)]


def click_option(section, text: str) -> None:
    section.locator("button[data-pq-option]").nth(option_texts(section).index(text)).click()


def trial_region(page: Page):
    return page.get_by_role("region", name="试炼", exact=True)


def enter_trial(page: Page, level: str = "w01"):
    panel = open_panel(page, level)
    btn = panel.locator("[data-pq-action='trial']")
    expect(btn).to_be_enabled()
    btn.click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    section = trial_region(page)
    section.locator("[data-pq-question]").first.wait_for(timeout=15_000)
    return section


def run_trial(page: Page, plan: list[bool]):
    """从第一题答到结算页，返回结算区域（[data-pq-drop] 挂载点在里面）。"""
    section = enter_trial(page)
    for correct in plan:
        right = w01_answers()[section.locator("[data-pq-question]").text_content().strip()]
        texts = option_texts(section)
        click_option(section, right if correct else next(t for t in texts if t != right))
        expect(section.locator("[data-pq-feedback]")).to_contain_text("回答正确" if correct else "回答错误")
        section.locator("[data-pq-action='next']").click()
    result = page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_be_visible()
    return result


def run_rift_all_correct(page: Page):
    """面板 → 裂隙 → 10 题全对 → 提交，返回结算区域。"""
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
        expect(section.locator("[data-pq-feedback]")).to_contain_text("回答正确")
        section.locator("[data-pq-action='next']" if i < 9 else "[data-pq-action='submit']").click()
    result = page.get_by_role("region", name="裂隙结算", exact=True)
    expect(result).to_be_visible()
    return result


def drop_card(result):
    return result.locator("[data-pq-drop] .pq-drop")


# ---------------------------------------------------------------- 模块接口：规则、随机序列与复现


def test_drop_rules_follow_the_xorshift_oracle_and_reproduce_from_an_exported_archive(pyquest_page: Page, pyquest_url: str) -> None:
    """PyQuestDrop 常量与 GDD 一致；对给定种子与标记，roll 的每一步（概率 → 权重抽取）都与 Python 独立算出的
    xorshift32 序列一致；不判定（裂隙未完成）不消耗随机数也不动保底计数；导出的档案重新导入后连续三次 roll
    得到同一序列。"""
    open_game(pyquest_page, pyquest_url)
    seeds = [1831565813, find_seed(lambda r: r < 0.6), find_seed(lambda r: r >= 0.6),
             find_seed(lambda r: r < 0.2), find_seed(lambda r: r >= 0.2)]
    out = pyquest_page.evaluate(
        """(seeds) => {
            const fresh = seed => { const s = PyQuestCore.ensureArchiveShape(PyQuestCore.createArchive()); s.rngState = seed; return s; };
            const run = (seed, flags, extra) => { const s = Object.assign(fresh(seed), extra || {});
                const o = PyQuestDrop.roll(s, flags);
                return { o, rngState: s.rngState, drops: JSON.parse(JSON.stringify(s.drops)), inventory: JSON.parse(JSON.stringify(s.inventory)) }; };
            const trim = r => ({ dropped: r.o.dropped, item: r.o.item, first: r.o.first, rerolled: r.o.rerolled, pending: r.o.pending,
                                 forced: r.o.forced, eligible: r.o.eligible, rule: r.o.rule, chance: r.o.chance, misses: r.o.misses,
                                 rngState: r.rngState, drops: r.drops, inventory: r.inventory });
            const out = { constants: { weights: PyQuestDrop.WEIGHTS, chance: PyQuestDrop.CHANCE, pity: PyQuestDrop.PITY },
                          pool: PyQuestDrop.pool().map(i => i.id) };
            out.first = trim(run(seeds[0], { source: 'trial', firstAttempt: true }));
            out.perfect = trim(run(seeds[0], { source: 'trial', firstAttempt: true, perfect: true }));
            out.improvedHit = trim(run(seeds[1], { source: 'trial', improved: true }));
            out.improvedMiss = trim(run(seeds[2], { source: 'trial', improved: true }));
            out.replayHit = trim(run(seeds[3], { source: 'trial' }));
            out.replayMiss = trim(run(seeds[4], { source: 'trial' }));
            out.riftDone = trim(run(seeds[1], { source: 'rift', rift: true }));
            out.riftIncomplete = trim(run(seeds[0], { source: 'rift', rift: false }, { drops: { misses: 2, pending: [] } }));
            // 导出 → 重新导入 → 同一序列连续三次
            const a = fresh(seeds[1]);
            let b, importError = null;
            try { b = PyQuestCore.parseArchive(JSON.stringify(a)); } catch (e) { importError = e.message; }
            const roll3 = s => [0, 1, 2].map(() => { const o = PyQuestDrop.roll(s, { source: 'trial' }); return [o.dropped, o.item, s.rngState]; });
            out.sequence = { importError, a: roll3(a), b: b ? roll3(b) : null };
            return out;
        }""",
        seeds,
    )
    assert out["constants"] == {
        "weights": GDD_WEIGHTS,
        "chance": {"firstAttempt": 1, "perfect": 1, "improved": 0.6, "rift": 0.6, "replay": 0.2},
        "pity": PITY,
    }
    assert out["pool"] == ["solve-card", "hourglass", "double-coin", "scroll", "shield", "compass"], "六类可掉落道具全在池里（迷雾罗盘 #58 开卖）"
    cases = {
        "first": (seeds[0], 1), "perfect": (seeds[0], 1), "improvedHit": (seeds[1], 0.6), "improvedMiss": (seeds[2], 0.6),
        "replayHit": (seeds[3], 0.2), "replayMiss": (seeds[4], 0.2), "riftDone": (seeds[1], 0.6),
    }
    for key, (seed, chance) in cases.items():
        r = expected_roll(Rng(seed), chance)
        expected = {"dropped": r["dropped"], "item": r.get("item"), "first": r.get("first"), "rerolled": r.get("rerolled", False),
                    "pending": r.get("pending", False), "forced": r.get("forced", False), "eligible": True, "chance": chance,
                    "misses": r["misses"], "rngState": r["rngState"],
                    "drops": {"misses": r["misses"], "pending": []},
                    "inventory": ({r["item"]: 1} if r["dropped"] else {})}
        assert out[key] == {**expected, "rule": out[key]["rule"]}, key
    assert out["perfect"]["rule"] == "perfect" and out["first"]["rule"] == "firstAttempt"
    assert out["riftDone"]["rule"] == "rift" and out["replayHit"]["rule"] == "replay" and out["improvedHit"]["rule"] == "improved"
    assert out["replayMiss"]["drops"]["misses"] == 1 and out["improvedMiss"]["drops"]["misses"] == 1, "可判定却没掉：保底计数 +1"
    assert out["riftIncomplete"] == {
        "dropped": False, "item": None, "first": None, "rerolled": False, "pending": False, "forced": False, "eligible": False,
        "rule": "rift", "chance": 0.6, "misses": 2, "rngState": seeds[0], "drops": {"misses": 2, "pending": []}, "inventory": {},
    }, "裂隙未完成：不判定、不消耗随机数、不动保底计数"
    assert out["sequence"]["a"] == out["sequence"]["b"] == expected_sequence(seeds[1], 0.2, 3), "导出的档案逐位复现同一序列（含保底）"


def test_pity_forces_a_drop_on_the_fourth_miss_and_compass_joins_once_available(pyquest_page: Page, pyquest_url: str) -> None:
    """从 0 开始用「必不中」的种子连续重打四次：前三次 misses 1→3，第四次必掉（不掷概率、forced、计数清零）；
    drops.misses=3 时再重打：必掉；迷雾罗盘 available 时自动进池（权重 5，#58 已翻开），关掉 available 就退出。"""
    open_game(pyquest_page, pyquest_url)
    miss_seed = find_seed(lambda r: r >= 0.2)
    forced_item = expected_roll(Rng(miss_seed), 0.2, misses=3)["item"]
    streak_rng = Rng(miss_seed)
    streak_expected = []
    for _ in range(4):
        r = expected_roll(streak_rng, 0.2, misses=len(streak_expected))
        streak_expected.append([r["dropped"], r["forced"], r["misses"], r["rngState"], {r["item"]: 1} if r["dropped"] else {}])
    out = pyquest_page.evaluate(
        """(missSeed) => {
            const fresh = () => { const s = PyQuestCore.ensureArchiveShape(PyQuestCore.createArchive()); s.rngState = missSeed; return s; };
            const s = fresh();
            const streak = [0, 1, 2, 3].map(() => { const o = PyQuestDrop.roll(s, { source: 'trial' });
                return [o.dropped, o.forced, s.drops.misses, s.rngState, JSON.parse(JSON.stringify(s.inventory))]; });
            const forcedState = Object.assign(fresh(), { drops: { misses: 3, pending: [] } });
            const f = PyQuestDrop.roll(forcedState, { source: 'trial' });
            const forced = [f.dropped, f.forced, f.rule, forcedState.drops.misses, forcedState.rngState, forcedState.inventory];
            // 迷雾罗盘：#58 已翻成 available → 自动进池（权重 5）；关掉 available 应退出，不用改 drop.js
            const compass = PyQuestEconomy.itemById('compass');
            const before = compass.available;
            compass.available = true;
            const poolWithCompass = PyQuestDrop.pool().map(i => [i.id, PyQuestDrop.WEIGHTS[i.id]]);
            const c = PyQuestDrop.roll(Object.assign(fresh(), { rngState: 1831565813 }), { source: 'trial', firstAttempt: true });
            compass.available = false;
            const poolWithout = PyQuestDrop.pool().map(i => i.id);
            compass.available = before;
            return { streak, forced, poolWithCompass, poolWithout, compassRoll: [c.dropped, c.item, compass.available] };
        }""",
        miss_seed,
    )
    assert out["streak"] == streak_expected
    assert out["streak"][3][0:3] == [True, True, 0], "第四次必掉、计数清零"
    assert out["streak"][3][4] == streak_expected[3][4]
    assert out["forced"] == [True, True, "replay", 0, rng_after(miss_seed, 1), {forced_item: 1}], "保底不掷概率：只消耗抽取的 1 个随机数"
    assert out["poolWithCompass"] == [[k, GDD_WEIGHTS[k]] for k in GDD_WEIGHTS]
    assert out["poolWithout"] == [k for k in GDD_WEIGHTS if k != "compass"], "available:false 的道具退出掉落池"
    assert out["compassRoll"] == [True, expected_roll(Rng(1831565813), 1, items=list(GDD_WEIGHTS))["item"], True], "罗盘进池后按 5/120 抽，之后恢复为开卖"


# ---------------------------------------------------------------- 试炼结算：首通必掉 / 完美必掉 / 重打 20% / 保底


def test_first_clear_and_perfect_trial_guarantee_a_drop_card_and_inventory_entry(pyquest_page: Page, pyquest_url: str) -> None:
    """新档案 W01 首试全对（首通 + 完美）：结算页掉落卡「完美通关 · 必掉」、图标与道具名；道具栏恰好多出这一件、
    保底计数 0；金币照旧 200。同一档案从同一种子重跑一遍，掉落与种子逐位一致（导出可复现）。"""
    open_game(pyquest_page, pyquest_url)
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    seed = read_archive(pyquest_page)["rngState"]
    expected = expected_roll(Rng(seed, skip=TRIAL_DRAW_RANDOMS), 1)
    result = run_trial(pyquest_page, [True] * 10)
    card = drop_card(result)
    expect(card).to_have_attribute("data-pq-drop-result", "hit")
    item = card.get_attribute("data-pq-drop-item")
    assert item == expected["item"]
    expect(card.locator(".pq-drop__title")).to_have_text("掉落 · " + ITEM_NAMES[item] + " ×1")
    expect(card.locator(".pq-drop__source")).to_have_text("完美通关 · 必掉")
    expect(card.locator(".pq-drop__note")).to_contain_text("已放入道具栏 · 持有 1 / 9")
    expect(card.locator("svg.pq-drop__icon")).to_have_count(1)
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "200")
    first = read_archive(pyquest_page)
    assert first["inventory"] == {item: 1} and first["drops"] == {"misses": 0, "pending": []} and first["coins"] == 200
    assert first["rngState"] == expected["rngState"], "抽题 46 次 + 抽取 1 次：种子终态与预言机一致"
    assert validate_in_browser(pyquest_page, first) == "ok"

    # 同一种子重跑：同样的题序、同样的掉落、同样的种子终态
    continue_with_archive(pyquest_page, pyquest_url, base_archive(rngState=seed))
    again = run_trial(pyquest_page, [True] * 10)
    expect(drop_card(again)).to_have_attribute("data-pq-drop-item", item)
    second = read_archive(pyquest_page)
    assert second["inventory"] == first["inventory"] and second["rngState"] == first["rngState"] and second["drops"] == first["drops"]


def test_replay_without_improvement_rolls_twenty_percent_both_ways_and_pity_forces_the_fourth(pyquest_page: Page, pyquest_url: str) -> None:
    """W01 已是 3 星完美：重打 9/10（没有进步、不是完美）→ 走 20% 分支。按种子分别造出「中」与「不中」：
    中 → 卡片「重打 · 概率 20%」+ 道具栏 +1；不中 → 「本次无掉落 · 掉落概率 20% · 连续未掉 1 次，再 2 次必掉」，
    drops.misses 1；金币 0。drops.misses=3 时再重打：必掉，卡片「保底 · 连续 3 次未掉后必掉」，计数清零。"""
    plan = [True] * 9 + [False]
    hit_seed = find_seed(lambda r: r < 0.2, skip=TRIAL_DRAW_RANDOMS)
    miss_seed = find_seed(lambda r: r >= 0.2, skip=TRIAL_DRAW_RANDOMS)
    for label, seed in (("hit", hit_seed), ("miss", miss_seed)):
        expected = expected_roll(Rng(seed, skip=TRIAL_DRAW_RANDOMS), 0.2)
        continue_with_archive(pyquest_page, pyquest_url, base_archive({"w01": level_entry(PERFECT_BEST)}, rngState=seed))
        result = run_trial(pyquest_page, plan)
        expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "0")
        expect(result.locator(".pq-result__badge.is-perfect")).to_have_count(0), "9/10 不是完美通关"
        expect(drop_card(result).locator(".pq-drop__source")).to_have_text("重打 · 概率 20%")
        archive = read_archive(pyquest_page)
        if expected["dropped"]:
            expect(drop_card(result)).to_have_attribute("data-pq-drop-result", "hit")
            assert archive["inventory"] == {expected["item"]: 1} and archive["drops"]["misses"] == 0, label
        else:
            expect(drop_card(result)).to_have_attribute("data-pq-drop-result", "miss")
            expect(drop_card(result).locator(".pq-drop__title")).to_have_text("本次无掉落")
            expect(drop_card(result).locator(".pq-drop__note")).to_have_text("掉落概率 20% · 连续未掉 1 次，再 2 次必掉")
            assert archive["inventory"] == {} and archive["drops"]["misses"] == 1, label
        assert archive["rngState"] == expected["rngState"], "结算后种子与预言机一致（抽题消耗一致）"
        assert label == ("hit" if expected["dropped"] else "miss")

    forced = expected_roll(Rng(miss_seed, skip=TRIAL_DRAW_RANDOMS), 0.2, misses=3)
    continue_with_archive(pyquest_page, pyquest_url, base_archive({"w01": level_entry(PERFECT_BEST)}, rngState=miss_seed,
                                                                  drops={"misses": 3, "pending": []}))
    result = run_trial(pyquest_page, plan)
    expect(drop_card(result)).to_have_attribute("data-pq-drop-result", "hit")
    expect(drop_card(result).locator(".pq-drop__source")).to_have_text("保底 · 连续 3 次未掉后必掉")
    archive = read_archive(pyquest_page)
    assert archive["drops"]["misses"] == 0 and archive["inventory"] == {forced["item"]: 1} and archive["rngState"] == forced["rngState"]


# ---------------------------------------------------------------- 裂隙完成 60%（种子）


def test_rift_completion_rolls_sixty_percent_from_the_archive_seed(pyquest_page: Page, pyquest_url: str) -> None:
    """裂隙重洗消耗 39 个随机数后判定 60%：按种子分别造出「中」与「不中」，裂隙结算页掉落卡、道具栏、drops.misses
    与预言机一致；金币与星级不变。"""
    last_order = [f"w01-s{i:02d}" for i in range(1, 11)]
    for label, seed in (("hit", find_seed(lambda r: r < 0.6, skip=RIFT_DRAW_RANDOMS)),
                        ("miss", find_seed(lambda r: r >= 0.6, skip=RIFT_DRAW_RANDOMS))):
        expected = expected_roll(Rng(seed, skip=RIFT_DRAW_RANDOMS), 0.6)
        archive = base_archive({"w01": level_entry(TWO_STAR_BEST, last_order=last_order)}, rngState=seed)
        continue_with_archive(pyquest_page, pyquest_url, archive)
        result = run_rift_all_correct(pyquest_page)
        card = drop_card(result)
        expect(card).to_have_attribute("data-pq-drop-result", "hit" if expected["dropped"] else "miss")
        after = read_archive(pyquest_page)
        assert after["rngState"] == expected["rngState"], "重洗 39 次 + 判定：种子终态与预言机一致"
        if expected["dropped"]:
            expect(card.locator(".pq-drop__source")).to_have_text("裂隙完成 · 概率 60%")
            assert after["inventory"] == {expected["item"]: 1} and after["drops"]["misses"] == 0
        else:
            expect(card.locator(".pq-drop__note")).to_have_text("掉落概率 60% · 连续未掉 1 次，再 2 次必掉")
            assert after["inventory"] == {} and after["drops"]["misses"] == 1
        assert after["coins"] == 90 and after["levels"]["w01"]["trial"]["best"] == TWO_STAR_BEST
        assert after["levels"]["w01"]["rift"] == {**RIFT_SHAPE, "completed": True, "completions": 1, "bestCorrect": 10}
        assert label == ("hit" if expected["dropped"] else "miss")


# ---------------------------------------------------------------- 上限 → 重抽 → 待领取 → 领取


def test_full_family_rerolls_and_a_full_inventory_goes_to_the_pending_list(pyquest_page: Page, pyquest_url: str) -> None:
    """解题卡已满 9、种子让首抽落在解题卡：重抽只在未满的类里按权重进行（rerolled=true, first=solve-card）；
    全部六类都满：不重抽，直接进 drops.pending（永不折算金币：金币不变），卡片说明「已放入待领取」。"""
    open_game(pyquest_page, pyquest_url)
    total_weight = sum(GDD_WEIGHTS.values())  # 六类全在池里（含 #58 开卖的迷雾罗盘）
    seed = find_seed(lambda r: r * total_weight < 30)  # 首抽落在解题卡：random(seed)*Σ权重 < 30
    full_solve = {"solve-card": 9}
    everything = {k: 9 for k in GDD_WEIGHTS}
    reroll_expected = expected_roll(Rng(seed), 1, inventory=full_solve)
    pending_expected = expected_roll(Rng(seed), 1, inventory=everything)
    out = pyquest_page.evaluate(
        """([seed, fullSolve, everything]) => {
            const fresh = () => { const s = PyQuestCore.ensureArchiveShape(PyQuestCore.createArchive()); s.rngState = seed; s.coins = 90; return s; };
            const a = Object.assign(fresh(), { inventory: Object.assign({}, fullSolve) });
            const ra = PyQuestDrop.roll(a, { source: 'trial', firstAttempt: true });
            const reroll = { dropped: ra.dropped, item: ra.item, first: ra.first, rerolled: ra.rerolled, pending: ra.pending, owned: ra.owned,
                             inventory: a.inventory, rngState: a.rngState, drops: a.drops };
            const b = Object.assign(fresh(), { inventory: Object.assign({}, everything) });
            const rb = PyQuestDrop.roll(b, { source: 'trial', firstAttempt: true });
            const host = document.createElement('div');
            PyQuestDrop.render(host, rb);
            const pending = { dropped: rb.dropped, item: rb.item, pending: rb.pending, rerolled: rb.rerolled,
                              inventory: b.inventory, coins: b.coins, drops: b.drops, rngState: b.rngState,
                              card: [host.querySelector('.pq-drop').getAttribute('data-pq-drop-result'), host.querySelector('.pq-drop__note').textContent] };
            // grantItem：直接给一件（不重抽）→ 满则待领取
            const c = Object.assign(fresh(), { inventory: Object.assign({}, fullSolve) });
            const direct = PyQuestDrop.grantItem(c, 'solve-card', { reroll: false });
            const directOut = { item: direct.item, added: direct.added, pending: c.drops.pending.slice() };
            return { reroll, pending, directOut };
        }""",
        [seed, full_solve, everything],
    )
    assert out["reroll"] == {
        "dropped": True, "item": reroll_expected["item"], "first": "solve-card", "rerolled": True,
        "pending": False, "owned": 1, "inventory": {**full_solve, reroll_expected["item"]: 1},
        "rngState": reroll_expected["rngState"], "drops": {"misses": 0, "pending": []},
    }
    pending = out["pending"]
    assert pending["dropped"] is True and pending["pending"] is True and pending["rerolled"] is False
    assert pending["item"] == pending_expected["item"] == pending["drops"]["pending"][0]["id"]
    assert pending["inventory"] == everything and pending["coins"] == 90 and pending["drops"]["misses"] == 0
    assert pending["rngState"] == pending_expected["rngState"], "全满：不重抽，只消耗抽取的 1 个随机数"
    assert pending["card"] == ["hit", "道具栏已满，已放入「待领取」（地图工具条可领取）"]
    assert out["directOut"]["item"] == "solve-card" and out["directOut"]["added"] == 0
    assert out["directOut"]["pending"] == [{"id": "solve-card", "at": out["directOut"]["pending"][0]["at"]}]


def test_pending_drops_are_listed_on_the_map_bar_and_claimed_when_there_is_room(pyquest_page: Page, pyquest_url: str) -> None:
    """档案里待领取 2 件（知识卷轴已满 9 / 护盾 0）：地图工具条出现「待领取 2」→ 弹窗逐件列出；护盾可领取
    （入库 +1、列表 −1、焦点落到下一件），知识卷轴按钮 aria-disabled 并说明已满、按下给 role=alert 且不改档；
    关闭后计数变 1；键盘 Tab 到入口 Enter 也能打开、Esc 关闭并归还焦点。校验：未知 / 不可掉落的待领取 id 导入被拒，
    字符串条目合法并在读档时规范成对象。"""
    pending = [{"id": "scroll", "at": "2026-11-20T08:00:00.000Z"}, {"id": "shield", "at": "2026-11-20T08:00:00.000Z"}]
    archive = base_archive(drops={"misses": 0, "pending": pending}, inventory={"scroll": 9})
    continue_with_archive(pyquest_page, pyquest_url, archive)
    region = pyquest_page.get_by_role("region", name="地图", exact=True)
    entry = region.locator("[data-pq-drops-entry]")
    expect(entry).to_be_visible()
    expect(entry).to_have_attribute("aria-label", "待领取的掉落 2 件")
    expect(entry.locator("[data-pq-pending-count]")).to_have_text("2")
    expect(region.locator(".pq-map__bar .pq-btn .pq-icon")).to_have_count(2), "工具条图标数量不变（返回主菜单 · 总览）"
    entry.click()
    dialog = pyquest_page.get_by_role("dialog", name="待领取的掉落", exact=True)
    expect(dialog).to_be_visible()
    expect(dialog.locator("[data-pq-pending-list] li")).to_have_count(2)
    scroll_row = dialog.locator("li[data-pq-pending='scroll']")
    shield_row = dialog.locator("li[data-pq-pending='shield']")
    expect(scroll_row.locator(".pq-drops__item-owned")).to_have_text("持有 9 / 9 · 已满，先腾出空间")
    expect(scroll_row.locator("[data-pq-claim='scroll']")).to_have_attribute("aria-disabled", "true")
    expect(shield_row.locator(".pq-drops__item-owned")).to_have_text("持有 0 / 9")
    expect(shield_row.locator("[data-pq-claim='shield']")).to_have_attribute("aria-disabled", "false")
    expect(shield_row.locator("[data-pq-claim='shield']")).to_have_attribute("aria-label", "领取 护盾")
    expect(scroll_row.locator("[data-pq-claim='scroll']")).to_have_attribute("aria-describedby", re.compile(r"^pq-drops-owned-\d+$"))
    expect(dialog.locator("#" + scroll_row.locator("[data-pq-claim='scroll']").get_attribute("aria-describedby"))).to_contain_text("持有 9 / 9")
    expect(scroll_row.locator("svg.pq-drops__item-icon")).to_have_count(1)

    shield_row.locator("[data-pq-claim='shield']").click()
    expect(dialog.locator("[data-pq-status]")).to_have_text("已领取 护盾，放入道具栏")
    expect(dialog.locator("li[data-pq-pending]")).to_have_count(1)
    expect(dialog.locator("[data-pq-claim='scroll']")).to_be_focused(), "领走一行后焦点落到下一件"
    after = read_archive(pyquest_page)
    assert after["inventory"] == {"scroll": 9, "shield": 1} and after["drops"]["pending"] == [pending[0]]
    assert validate_in_browser(pyquest_page, after) == "ok"

    # 已满的领取按钮是 aria-disabled（键盘仍可聚焦）：按下只给提示，不改档
    scroll_row.locator("[data-pq-claim='scroll']").focus()
    pyquest_page.keyboard.press("Enter")
    expect(dialog.locator("[data-pq-alert]")).to_contain_text("知识卷轴已满（持有上限 9）")
    assert read_archive(pyquest_page)["drops"]["pending"] == [pending[0]], "没空间：留在列表"
    dialog.get_by_role("button", name="关闭", exact=True).click()
    expect(entry).to_have_attribute("aria-label", "待领取的掉落 1 件")
    expect(entry.locator("[data-pq-pending-count]")).to_have_text("1")
    assert "成绩构成" not in region.inner_text() and "考核方式" not in region.inner_text()

    # 键盘：Tab 到「待领取」→ Enter 打开；Esc 关闭并归还焦点
    for _ in range(12):
        if entry.evaluate("el => el === document.activeElement"):
            break
        pyquest_page.keyboard.press("Tab")
    expect(entry).to_be_focused()
    pyquest_page.keyboard.press("Enter")
    dialog = pyquest_page.get_by_role("dialog", name="待领取的掉落", exact=True)
    expect(dialog).to_be_visible()
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(entry).to_be_focused(), "关闭后焦点归还入口"

    # 校验：未知道具 / 加星卡 / 皮肤进待领取 → 拒绝；字符串条目合法并在读档时规范成对象
    bad = {
        "unknown": {"drops": {"misses": 0, "pending": [{"id": "magic-wand", "at": ""}]}},
        "starBoost": {"drops": {"misses": 0, "pending": ["star-boost"]}},
        "skin": {"drops": {"misses": 0, "pending": [{"id": "skin-jade", "at": ""}]}},
        "negative": {"drops": {"misses": -1, "pending": []}},
        "fraction": {"drops": {"misses": 1.5, "pending": []}},
    }
    for label, overrides in bad.items():
        assert validate_in_browser(pyquest_page, base_archive(**overrides)) != "ok", label
    strings_ok = base_archive(drops={"misses": 2, "pending": ["shield", {"id": "scroll", "at": "x"}]})
    assert validate_in_browser(pyquest_page, strings_ok) == "ok"
    normalized = pyquest_page.evaluate("a => { const s = PyQuestCore.ensureArchiveShape(a); return s.drops; }", strings_ok)
    assert normalized == {"misses": 2, "pending": [{"id": "shield", "at": ""}, {"id": "scroll", "at": "x"}]}
