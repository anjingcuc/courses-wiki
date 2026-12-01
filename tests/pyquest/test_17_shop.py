"""T17 · 集市与道具（GDD §10 / §13）：固定价格购买、持有上限、加星卡 / 双倍金币卡 / 知识卷轴 / 皮肤的效果，
以及档案里的 inventory / skins / activeSkin / doubleArmed 校验。

接缝（seam 1，工单已约定）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动，
断言玩家可见的 UI 与冒险档案（localStorage）；PyQuestEconomy / PyQuestCore 是工单明文公开给
#53 / #55 / #56 / #58 的接口，也算接缝。价格与上限直接取自 GDD §10 的表格，不由实现推导。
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
GAME = "[data-pyquest-game]"
ARCHIVE_KEY = "pyquest:archive:v1"
FIXTURES = Path(__file__).parent / "fixtures"

# GDD §10 支出表（价格 / 上限）；皮肤 150–300、各 1
GDD_ITEMS = {
    "solve-card": ("解题卡", 90, 9),
    "star-boost": ("加星卡", 200, 9),
    "double-coin": ("双倍金币卡", 120, 9),
    "hourglass": ("时间沙漏", 60, 9),
    "scroll": ("知识卷轴", 40, 9),
    "shield": ("护盾", 70, 9),
    "compass": ("迷雾罗盘", 80, 9),
}
# #53 开卖四种；#55 裂隙工单把时间沙漏 / 护盾翻开；#58 成就工单把迷雾罗盘翻开（货架已空）
AVAILABLE = {"solve-card", "star-boost", "double-coin", "scroll", "hourglass", "shield", "compass"}
SHELF: set[str] = set()

TWO_STAR_BEST = {
    "correct": 8, "total": 10, "stars": 2, "perfect": False, "unassistedStars": 2,
    "displayStars": 2, "starBoosted": False, "assisted": False, "attempts": 1,
}


# ---------------------------------------------------------------- 小工具


def open_game(page: Page, pyquest_url: str, reduced_motion: bool = True) -> None:
    if reduced_motion:
        page.emulate_media(reduced_motion="reduce")
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def base_archive(levels: dict | None = None, **overrides) -> dict:
    archive = {
        "version": 1,
        "levelId": "w01",
        "settings": {"reducedMotion": False, "sfx": True, "music": True},
        "coins": 1000,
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


def level_entry(best: dict | None = None) -> dict:
    return {
        "journey": {"visited": [], "completed": False, "rewarded": False},
        "trial": {"best": dict(TWO_STAR_BEST if best is None else best), "draft": None, "lastOrder": []},
        "rift": {"completed": False, "completions": 0, "bestCorrect": 0, "draft": None},
    }


def stars(best: dict, stars_value: int) -> dict:
    """把 2 星夹具改成 1 星 / 3 星（displayStars 跟随；1 星按 5/10、3 星全对完美，与星级规则一致）。"""
    out = dict(best, stars=stars_value, displayStars=stars_value, unassistedStars=stars_value)
    if stars_value == 3:
        out.update(correct=10, perfect=True)
    elif stars_value == 1:
        out.update(correct=5)
    return out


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


def validate_in_browser(page: Page, archive: dict) -> str:
    """PyQuestCore.parseArchive（导入入口）的裁决：合法返回 'ok'，否则返回错误信息。"""
    return page.evaluate(
        "text => { try { PyQuestCore.parseArchive(text); return 'ok'; } catch (e) { return e.message; } }",
        json.dumps(archive),
    )


def shop(page: Page):
    return page.get_by_role("region", name="集市", exact=True)


def item_card(page: Page, item: str):
    return shop(page).locator(f"[data-pq-item='{item}']")


def buy_button(page: Page, item: str):
    return item_card(page, item).locator(f"button[data-pq-buy='{item}']")


def coins_hud(page: Page):
    return page.locator(f"{GAME} [data-pq-coin-value]")


def open_shop_from_map(page: Page):
    page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="集市", exact=True).click()
    expect(shop(page)).to_be_visible()
    return shop(page)


def open_panel(page: Page, level: str = "w01"):
    """从地图打开关卡面板，返回弹窗定位器。地图默认对准前沿：离屏节点先经公开接缝把视口平移过去（等价于拖拽 / 滚轮）。"""
    page.wait_for_function("sel => !document.querySelector(sel).hasAttribute('data-pq-anim')", arg=f"{GAME} .pq-map")
    on_stage = page.locator(f"{GAME} .pq-node[data-pq-level='{level}']").evaluate(
        "el => { const r = el.getBoundingClientRect(); const s = document.querySelector('[data-pq-stage]').getBoundingClientRect();"
        " return r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom; }"
    )
    if not on_stage:
        page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id, { instant: true })", level)
    page.locator(f"{GAME} .pq-node[data-pq-level='{level}']").click()
    title = page.evaluate("id => { const l = PyQuestCampaign.levelById(id); return PyQuestCampaign.weekLabel(l) + ' · ' + l.title; }", level)
    panel = page.get_by_role("dialog", name=title, exact=True)
    expect(panel).to_be_visible()
    return panel


# ---------------------------------------------------------------- 目录（GDD §10）


def test_catalog_lists_every_gdd_item_with_fixed_price_and_cap_and_shelf(pyquest_page: Page, pyquest_url: str) -> None:
    """PyQuestEconomy.CATALOG 是八类道具的唯一来源：七种消耗品的价格 / 上限与 GDD §10 一致，
    皮肤 ×N（150–300、各 1）从 PyQuestArt.skinKeys 派生（default 不卖）；七种道具 + 皮肤 available
    （迷雾罗盘已由 #58 翻开）；只有解题卡标记 assisted。"""
    open_game(pyquest_page, pyquest_url)
    result = pyquest_page.evaluate(
        """() => ({
            items: PyQuestEconomy.CATALOG.map(i => ({ id: i.id, name: i.name, price: i.price, cap: i.cap,
                                                      available: i.available, assisted: !!i.assisted,
                                                      hasSummary: !!i.summary, hasNote: !!i.effectNote })),
            skinKeys: PyQuestArt.skinKeys,
            screenNames: PyQuestCore.SCREEN_NAMES,
        })"""
    )
    items = {item["id"]: item for item in result["items"]}
    for item_id, (name, price, cap) in GDD_ITEMS.items():
        assert items[item_id] == {"id": item_id, "name": name, "price": price, "cap": cap,
                                  "available": item_id in AVAILABLE, "assisted": item_id == "solve-card",
                                  "hasSummary": True, "hasNote": True}, item_id
    skin_items = [item for item in result["items"] if item["id"].startswith("skin-")]
    shop_skins = [key for key in result["skinKeys"] if key != "default"]
    assert sorted(item["id"] for item in skin_items) == sorted("skin-" + key for key in shop_skins)
    assert len(shop_skins) == 7, "美术门面提供 default + 7 款集市皮肤"
    for item in skin_items:
        assert item["cap"] == 1 and 150 <= item["price"] <= 300, item
        assert item["available"] is True and item["assisted"] is False and item["name"], item
    assert "showShop" in result["screenNames"], "集市屏幕名登记在 SCREEN_NAMES（钩子按方法名生效）"


# ---------------------------------------------------------------- PyQuestEconomy 买卖接口（#53 / #55 / #58 依赖）


def test_economy_buy_rules_helpers_and_archive_validation(pyquest_page: Page, pyquest_url: str) -> None:
    """canBuy 的拒绝原因；buy 扣款入库、已满 / 金币不足不改档；addItem 受上限约束；consume 不产生负数；
    armDouble 消耗一张并置标记、已启用 / 没卡时拒绝；wearSkin 只认已拥有的皮肤；applyStarBoost 四条规则
    （未完成试炼 / 每关一次 / 只认原始 2 星 / 没卡）且 stars / perfect / unassistedStars 不动；
    validateArchive 拒绝 未知道具 / 负数 / 非整数 / 超上限 / 皮肤 id 进道具栏 / 皮肤重复 / 未知皮肤。"""
    open_game(pyquest_page, pyquest_url)
    out = pyquest_page.evaluate(
        """() => {
            const fresh = () => PyQuestCore.ensureArchiveShape(PyQuestCore.createArchive());
            const snap = o => JSON.parse(JSON.stringify(o));
            const s = fresh(); s.coins = 1000;
            const out = {};
            // 货架已空：临时把迷雾罗盘标回 available:false，验证 canBuy 对未开卖道具的拒绝原因
            out.canBuy = { unknown: PyQuestEconomy.canBuy(s, 'nope'),
                           unavailable: (() => { const c = PyQuestEconomy.itemById('compass'); const saved = c.available; c.available = false;
                                                 const r = PyQuestEconomy.canBuy(s, 'compass'); c.available = saved; return r; })(),
                           coins: PyQuestEconomy.canBuy(fresh(), 'star-boost'), ok: PyQuestEconomy.canBuy(s, 'scroll') };
            out.buy = { r: PyQuestEconomy.buy(s, 'solve-card'), coins: s.coins, inv: snap(s.inventory) };
            PyQuestEconomy.addItem(s, 'solve-card', 7);
            out.toNine = { r: PyQuestEconomy.buy(s, 'solve-card'), owned: s.inventory['solve-card'], coins: s.coins };
            out.full = { r: PyQuestEconomy.buy(s, 'solve-card'), can: PyQuestEconomy.canBuy(s, 'solve-card'), coins: s.coins };
            out.addOver = { added: PyQuestEconomy.addItem(s, 'solve-card', 3), owned: s.inventory['solve-card'] };
            out.broke = (() => { const b = fresh(); return { r: PyQuestEconomy.buy(b, 'scroll'), coins: b.coins, inv: snap(b.inventory) }; })();
            out.consume = { none: PyQuestEconomy.consume(s, 'scroll'), ok: PyQuestEconomy.consume(s, 'solve-card'), left: s.inventory['solve-card'] };
            out.skin = { r: PyQuestEconomy.buy(s, 'skin-jade'), skins: snap(s.skins), count: PyQuestEconomy.countOf(s, 'skin-jade'), can: PyQuestEconomy.canBuy(s, 'skin-jade') };
            out.wear = { bad: PyQuestEconomy.wearSkin(s, 'ember'), good: PyQuestEconomy.wearSkin(s, 'jade'), active: s.activeSkin };
            s.inventory['double-coin'] = 1;
            out.arm1 = { r: PyQuestEconomy.armDouble(s), armed: s.doubleArmed, left: s.inventory['double-coin'] };
            out.arm2 = PyQuestEconomy.armDouble(s);
            s.doubleArmed = false;
            out.arm3 = PyQuestEconomy.armDouble(s);
            PyQuestEconomy.settleTrial(s, 'w01', { correct: 8, total: 10, assisted: false });
            PyQuestEconomy.settleTrial(s, 'w02', { correct: 5, total: 10, assisted: false });
            PyQuestEconomy.settleTrial(s, 'w03', { correct: 10, total: 10, assisted: false });
            PyQuestEconomy.settleTrial(s, 'w04', { correct: 8, total: 10, assisted: false });
            PyQuestEconomy.addItem(s, 'star-boost', 2);
            out.boost = { r: PyQuestEconomy.applyStarBoost(s, 'w01'), best: snap(s.levels.w01.trial.best), map: PyQuestMap.displayStars(s, 'w01') };
            out.boostAgain = PyQuestEconomy.applyStarBoost(s, 'w01');
            out.boostOne = PyQuestEconomy.applyStarBoost(s, 'w02');
            out.boostThree = PyQuestEconomy.applyStarBoost(s, 'w03');
            s.inventory['star-boost'] = 0;
            out.boostNone = { r: PyQuestEconomy.applyStarBoost(s, 'w04'), best: snap(s.levels.w04.trial.best) };
            out.valid = (() => { try { PyQuestCore.validateArchive(JSON.parse(JSON.stringify(s))); return 'ok'; } catch (e) { return e.message; } })();
            const bad = mutate => { const a = JSON.parse(JSON.stringify(s)); mutate(a); try { PyQuestCore.validateArchive(a); return 'ok'; } catch (e) { return e.message; } };
            out.rejected = {
                unknown: bad(a => { a.inventory.nope = 1; }), negative: bad(a => { a.inventory.scroll = -1; }),
                fraction: bad(a => { a.inventory.scroll = 1.5; }), overCap: bad(a => { a.inventory.scroll = 10; }),
                skinInInventory: bad(a => { a.inventory['skin-ember'] = 1; }), dupSkin: bad(a => { a.skins.push('jade'); }),
                unknownSkin: bad(a => { a.skins.push('dragon'); }),
            };
            return out;
        }"""
    )
    assert out["canBuy"] == {
        "unknown": {"ok": False, "reason": "unknown", "message": "没有这种道具"},
        "unavailable": {"ok": False, "reason": "unavailable", "message": "迷雾罗盘即将开放，敬请期待"},
        "coins": {"ok": False, "reason": "coins", "message": "金币不足：需要 200 金币"},
        "ok": {"ok": True, "reason": "", "message": ""},
    }
    assert out["buy"] == {"r": {"ok": True, "reason": "", "message": "已购买 解题卡", "coins": 90, "owned": 1}, "coins": 910, "inv": {"solve-card": 1}}
    assert out["toNine"] == {"r": {"ok": True, "reason": "", "message": "已购买 解题卡", "coins": 90, "owned": 9}, "owned": 9, "coins": 820}
    assert out["full"] == {"r": {"ok": False, "reason": "full", "message": "解题卡已满（持有上限 9）"},
                           "can": {"ok": False, "reason": "full", "message": "解题卡已满（持有上限 9）"}, "coins": 820}
    assert out["addOver"] == {"added": 0, "owned": 9}, "掉落入库受上限约束、不折算"
    assert out["broke"] == {"r": {"ok": False, "reason": "coins", "message": "金币不足：需要 40 金币"}, "coins": 0, "inv": {}}, "余额不足不改档"
    assert out["consume"] == {"none": False, "ok": True, "left": 8}
    assert out["skin"]["r"]["ok"] is True and out["skin"]["skins"] == ["default", "jade"] and out["skin"]["count"] == 1
    assert out["skin"]["can"]["reason"] == "full", "皮肤各 1：拥有即已满"
    assert out["wear"] == {"bad": False, "good": True, "active": "jade"}
    assert out["arm1"] == {"r": {"ok": True, "reason": "", "message": "已启用双倍金币卡：下一次试炼结算 ×2"}, "armed": True, "left": 0}
    assert out["arm2"]["reason"] == "armed" and out["arm3"]["reason"] == "empty"
    assert out["boost"]["r"]["ok"] is True and out["boost"]["map"] == 3
    assert out["boost"]["best"] == {**TWO_STAR_BEST, "displayStars": 3, "starBoosted": True}, "只改 starBoosted / displayStars，原始成绩不动"
    assert out["boostAgain"]["reason"] == "already" and out["boostOne"]["reason"] == "stars" and out["boostThree"]["reason"] == "stars"
    assert "3 星" in out["boostThree"]["message"] and "原始 1 星" in out["boostOne"]["message"]
    assert out["boostNone"]["r"]["reason"] == "empty" and out["boostNone"]["best"] == TWO_STAR_BEST, "没卡不改档"
    assert out["valid"] == "ok"
    for key, fragment in {"unknown": "未知道具", "negative": "数量非法", "fraction": "数量非法", "overCap": "超过持有上限 9",
                          "skinInInventory": "皮肤", "dupSkin": "皮肤列表重复", "unknownSkin": "未知皮肤"}.items():
        assert fragment in out["rejected"][key], (key, out["rejected"][key])


# ---------------------------------------------------------------- 集市界面


def test_shop_opens_from_map_bar_and_menu_and_lists_cards_with_icons(pyquest_page: Page, pyquest_url: str) -> None:
    """地图工具条「集市」与主菜单「集市」都能进集市（返回各回原处）；每张卡片有图标、名称、价格、效果、持有数；
    解题卡标出「使用后记协助通关」；金币余额与 HUD 一致。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(coins=1000))
    catalog = pyquest_page.evaluate("() => Object.fromEntries(PyQuestEconomy.CATALOG.map(i => [i.id, i.name]))")
    region = open_shop_from_map(pyquest_page)
    expect(region.locator("[data-pq-shop-balance]")).to_have_text("1000")
    for item_id, name in catalog.items():
        card = item_card(pyquest_page, item_id)
        expect(card).to_be_visible()
        expect(card.locator("h3")).to_have_text(name)
        expect(card.locator("svg.pq-shop__icon, svg.pq-shop__skin")).to_have_count(1), item_id
        expect(card.locator("[data-pq-price]")).to_have_attribute("data-pq-price", re.compile(r"^\d+$"))
        expect(card.locator("[data-pq-owned]")).to_have_attribute("data-pq-owned", "0")
        expect(card.locator(".pq-shop__effect")).not_to_be_empty()
    expect(item_card(pyquest_page, "solve-card")).to_contain_text("协助通关")
    expect(item_card(pyquest_page, "star-boost")).not_to_contain_text("协助通关")
    region.get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    # 主菜单入口
    pyquest_page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.get_by_role("region", name="主菜单", exact=True).get_by_role("button", name="集市", exact=True).click()
    region = shop(pyquest_page)
    expect(region).to_be_visible()
    region.get_by_role("button", name="返回主菜单", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()


def test_insufficient_coins_is_rejected_with_message_and_nothing_changes(pyquest_page: Page, pyquest_url: str) -> None:
    """50 金币买 200 的加星卡：按钮 aria-disabled、旁注「金币不足」（aria-describedby 指向旁注）；
    仍可键盘聚焦并按下 → 提示「金币不足」，余额 / 持有 / HUD 都不变。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(coins=50))
    expect(coins_hud(pyquest_page)).to_have_text("50")
    region = open_shop_from_map(pyquest_page)
    expect(region.locator("[data-pq-shop-balance]")).to_have_text("50")
    btn = buy_button(pyquest_page, "star-boost")
    expect(btn).to_have_attribute("aria-disabled", "true")
    reason = item_card(pyquest_page, "star-boost").locator("[data-pq-reason='star-boost']")
    expect(reason).to_have_text("金币不足")
    expect(btn).to_have_attribute("aria-describedby", re.compile(r"\bpq-shop-reason-star-boost\b"))
    btn.focus()
    pyquest_page.keyboard.press("Enter")
    expect(region.locator("[data-pq-alert]")).to_contain_text("金币不足")
    archive = read_archive(pyquest_page)
    assert archive["coins"] == 50 and archive["inventory"] == {}
    expect(coins_hud(pyquest_page)).to_have_text("50")


def test_buying_every_available_item_updates_balance_and_inventory_and_persists(pyquest_page: Page, pyquest_url: str) -> None:
    """2500 金币：七种道具（含 #58 开卖的迷雾罗盘）+ 七款皮肤各买一件 → 余额 = 2500 − Σ价格（HUD 与集市同步），inventory / skins 正确；
    刷新后「继续游戏」→ 集市显示持有 1，皮肤按钮变「穿戴」，皮肤卡「已满」。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(coins=2500))
    region = open_shop_from_map(pyquest_page)
    prices = pyquest_page.evaluate("() => Object.fromEntries(PyQuestEconomy.CATALOG.filter(i => i.available).map(i => [i.id, i.price]))")
    spent = 0
    for item_id, price in prices.items():
        buy_button(pyquest_page, item_id).click()
        spent += price
        expect(region.locator("[data-pq-status]")).to_contain_text("已购买")
        expect(item_card(pyquest_page, item_id).locator("[data-pq-owned]")).to_have_attribute("data-pq-owned", "1")
        expect(region.locator("[data-pq-shop-balance]")).to_have_text(str(2500 - spent))
    expect(coins_hud(pyquest_page)).to_have_text(str(2500 - spent))
    archive = read_archive(pyquest_page)
    assert archive["coins"] == 2500 - spent
    assert archive["inventory"] == {"solve-card": 1, "star-boost": 1, "double-coin": 1, "scroll": 1, "hourglass": 1, "shield": 1, "compass": 1}
    assert sorted(archive["skins"]) == sorted(["default"] + [item_id[5:] for item_id in prices if item_id.startswith("skin-")])
    assert archive["activeSkin"] == "default" and archive["doubleArmed"] is False
    assert validate_in_browser(pyquest_page, archive) == "ok"
    # 刷新保持
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    expect(coins_hud(pyquest_page)).to_have_text(str(2500 - spent))
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    region = open_shop_from_map(pyquest_page)
    expect(item_card(pyquest_page, "scroll").locator("[data-pq-owned]")).to_have_attribute("data-pq-owned", "1")
    expect(buy_button(pyquest_page, "scroll")).not_to_have_attribute("aria-disabled", "true")
    jade = item_card(pyquest_page, "skin-jade")
    expect(jade.locator("[data-pq-owned]")).to_have_attribute("data-pq-owned", "1")
    expect(jade.locator("[data-pq-reason='skin-jade']")).to_have_text("已满")
    expect(jade.locator("button[data-pq-wear='skin-jade']")).to_have_text("穿戴")


def test_cap_nine_disables_buying_with_full_reason(pyquest_page: Page, pyquest_url: str) -> None:
    """已有 8 张解题卡、180 金币：买一张到 9（余额 90）→ 按钮 aria-disabled 且旁注「已满」→ 再按提示「已满」且不改档。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(coins=180, inventory={"solve-card": 8}))
    region = open_shop_from_map(pyquest_page)
    btn = buy_button(pyquest_page, "solve-card")
    expect(btn).not_to_have_attribute("aria-disabled", "true")
    btn.click()
    expect(item_card(pyquest_page, "solve-card").locator("[data-pq-owned]")).to_have_attribute("data-pq-owned", "9")
    expect(region.locator("[data-pq-shop-balance]")).to_have_text("90")
    expect(coins_hud(pyquest_page)).to_have_text("90")
    expect(btn).to_have_attribute("aria-disabled", "true")
    expect(item_card(pyquest_page, "solve-card").locator("[data-pq-reason='solve-card']")).to_have_text("已满")
    btn.focus()
    pyquest_page.keyboard.press("Enter")
    expect(region.locator("[data-pq-alert]")).to_contain_text("已满")
    archive = read_archive(pyquest_page)
    assert archive["coins"] == 90 and archive["inventory"] == {"solve-card": 9}


def test_import_rejects_inventory_over_cap_negative_unknown_and_bad_skins(pyquest_page: Page, pyquest_url: str) -> None:
    """合法档案通过；道具超上限 / 负数 / 未知 id、皮肤重复 / 未知皮肤 → PyQuestCore.parseArchive 抛 ValidationError；
    走冒险档案页的导入入口时提示错误且本机档案不变。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive())
    good = base_archive()
    assert validate_in_browser(pyquest_page, good) == "ok"
    cases = {
        "overCap": ({"inventory": {"solve-card": 10}}, "超过持有上限 9"),
        "negative": ({"inventory": {"scroll": -1}}, "数量非法"),
        "unknown": ({"inventory": {"magic-wand": 1}}, "未知道具"),
        "dupSkin": ({"skins": ["default", "jade", "jade"], "activeSkin": "jade"}, "皮肤列表重复"),
        "unknownSkin": ({"skins": ["default", "dragon"], "activeSkin": "dragon"}, "未知皮肤"),
        "skinInInventory": ({"inventory": {"skin-ember": 1}}, "皮肤"),
    }
    for name, (overrides, fragment) in cases.items():
        verdict = validate_in_browser(pyquest_page, base_archive(**overrides))
        assert fragment in verdict, (name, verdict)
    # 真实导入入口：错误提示，进度不动
    pyquest_page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.get_by_role("region", name="主菜单", exact=True).get_by_role("button", name="冒险档案", exact=True).click()
    pyquest_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files(
        {"name": "bad.json", "mimeType": "application/json", "buffer": json.dumps(base_archive(inventory={"scroll": 99})).encode("utf-8")}
    )
    archive_screen = pyquest_page.get_by_role("region", name="冒险档案", exact=True)
    expect(archive_screen.locator("[data-pq-alert]")).to_contain_text("超过持有上限")
    assert read_archive(pyquest_page)["coins"] == 1000 and read_archive(pyquest_page)["inventory"] == {}


# ---------------------------------------------------------------- 加星卡（道具补星）


def boost_box(panel, level: str = "w01"):
    return panel.locator(f"[data-pq-star-boost='{level}']")


def test_star_boost_in_level_panel_shows_three_stars_once_and_keeps_original_score(pyquest_page: Page, pyquest_url: str) -> None:
    """W01 原始 2 星 + 2 张加星卡：关卡面板出现「使用加星卡」→ 点击 → 面板星标与地图节点变 3 星、说明「已补到 3 星」；
    档案 stars 仍 2 / displayStars 3 / starBoosted true、加星卡 −1；再开面板只剩说明、没有按钮；接口二次补星被拒；刷新后地图仍是 3 星。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(levels={"w01": level_entry()}, inventory={"star-boost": 2}))
    node = pyquest_page.locator(f"{GAME} .pq-node[data-pq-level='w01']")
    expect(node.locator("[data-pq-star='on']")).to_have_count(2)
    panel = open_panel(pyquest_page, "w01")
    expect(panel.locator(".pq-level__stars [data-pq-star='on']")).to_have_count(2)
    expect(boost_box(panel)).to_contain_text("原始 2 星")
    btn = panel.locator("button[data-pq-item='star-boost']")
    expect(btn).to_be_enabled()
    expect(btn).to_have_attribute("aria-describedby", "pq-star-boost-hint")
    btn.click()
    expect(panel.locator("#pq-star-boost-hint")).to_have_text(re.compile("已补到 3 星"))
    expect(panel.locator("button[data-pq-item='star-boost']")).to_have_count(0)
    expect(panel.locator(".pq-level__stars [data-pq-star='on']")).to_have_count(3)
    expect(panel.locator(".pq-level__status")).to_contain_text("3 星")
    expect(node.locator("[data-pq-star='on']")).to_have_count(3), "地图节点同步为 3 星"
    archive = read_archive(pyquest_page)
    assert archive["levels"]["w01"]["trial"]["best"] == {**TWO_STAR_BEST, "displayStars": 3, "starBoosted": True}, "原始成绩不动"
    assert archive["inventory"] == {"star-boost": 1} and archive["coins"] == 1000
    assert validate_in_browser(pyquest_page, archive) == "ok"
    # 再开面板：只有说明
    panel.get_by_role("button", name="关闭", exact=True).click()
    panel = open_panel(pyquest_page, "w01")
    expect(panel.locator("button[data-pq-item='star-boost']")).to_have_count(0)
    expect(boost_box(panel)).to_contain_text("已用加星卡")
    verdict = pyquest_page.evaluate("() => PyQuestEconomy.applyStarBoost(PyQuestGame.active.state, 'w01')")
    assert verdict["ok"] is False and verdict["reason"] == "already"
    assert read_archive(pyquest_page)["inventory"] == {"star-boost": 1}
    # 刷新后仍是 3 星
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(pyquest_page.locator(f"{GAME} .pq-node[data-pq-level='w01'] [data-pq-star='on']")).to_have_count(3)


def test_star_boost_is_rejected_on_one_and_three_star_levels_with_explanation(pyquest_page: Page, pyquest_url: str) -> None:
    """1 星 / 3 星关卡的面板不出「使用加星卡」按钮，只给说明；接口层拒绝（reason=stars），加星卡不消耗。"""
    levels = {"w01": level_entry(stars(TWO_STAR_BEST, 1)), "w02": level_entry(stars(TWO_STAR_BEST, 3))}
    continue_with_archive(pyquest_page, pyquest_url, base_archive(levels=levels, inventory={"star-boost": 1}))
    panel = open_panel(pyquest_page, "w01")
    expect(boost_box(panel)).to_contain_text("只对原始 2 星")
    expect(panel.locator("button[data-pq-item='star-boost']")).to_have_count(0)
    panel.get_by_role("button", name="关闭", exact=True).click()
    panel = open_panel(pyquest_page, "w02")
    expect(boost_box(panel, "w02")).to_contain_text("已是 3 星")
    expect(panel.locator("button[data-pq-item='star-boost']")).to_have_count(0)
    verdicts = pyquest_page.evaluate(
        "() => ['w01', 'w02'].map(id => { const r = PyQuestEconomy.applyStarBoost(PyQuestGame.active.state, id); return { ok: r.ok, reason: r.reason }; })"
    )
    assert verdicts == [{"ok": False, "reason": "stars"}, {"ok": False, "reason": "stars"}]
    assert read_archive(pyquest_page)["inventory"] == {"star-boost": 1}


def test_star_boost_button_without_cards_is_disabled_with_hint_and_changes_nothing(pyquest_page: Page, pyquest_url: str) -> None:
    """2 星关卡但没有加星卡：按钮 aria-disabled、说明「没有加星卡」；键盘按下只提示（role=alert），档案不变。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(levels={"w01": level_entry()}, coins=0))
    panel = open_panel(pyquest_page, "w01")
    btn = panel.locator("button[data-pq-item='star-boost']")
    expect(btn).to_have_attribute("aria-disabled", "true")
    expect(panel.locator("#pq-star-boost-hint")).to_contain_text("没有加星卡")
    btn.focus()
    pyquest_page.keyboard.press("Enter")
    expect(panel.locator("#pq-star-boost-hint")).to_have_attribute("role", "alert")
    expect(panel.locator("#pq-star-boost-hint")).to_contain_text("没有加星卡")
    archive = read_archive(pyquest_page)
    assert archive["levels"]["w01"]["trial"]["best"] == TWO_STAR_BEST and archive["coins"] == 0


# ---------------------------------------------------------------- 双倍金币卡 · 解题卡：集市买的卡在试炼里生效


QUIZ_SCRIPT = re.compile(r'<script type="application/json" class="quiz-data">\s*(.*?)\s*</script>', re.S)


def strip_ticks(text: str) -> str:
    return text.replace("`", "")


@lru_cache(maxsize=1)
def w01_answers() -> dict[str, str]:
    """W01 真实题池：题干 → 正确选项文本。来源与浏览器相同：周课件、模块页、补充题库的构建产物。"""
    answers: dict[str, str] = {}

    def take_quiz(html: str) -> None:
        for match in QUIZ_SCRIPT.finditer(html):
            for question in json.loads(match.group(1))["questions"]:
                answers[strip_ticks(question["q"]).strip()] = strip_ticks(question["opts"][question["a"]])

    site = ROOT / "site"
    take_quiz((site / "python/v2/slides/w01.html").read_text(encoding="utf-8"))
    take_quiz((site / "python/v2/m0/index.html").read_text(encoding="utf-8"))
    supplement = json.loads((site / "pyquest/game/w01.supplement.json").read_text(encoding="utf-8"))
    for question in supplement["questions"]:
        answers[strip_ticks(question["q"]).strip()] = strip_ticks(question["opts"][question["a"]])
    return answers


def trial_region(page: Page):
    return page.get_by_role("region", name="试炼", exact=True)


def enter_trial(page: Page, level: str = "w01"):
    """地图 → 关卡面板 → 试炼 → 等到第一题出现，返回试炼区域。"""
    panel = open_panel(page, level)
    trial_btn = panel.locator("[data-pq-action='trial']")
    expect(trial_btn).to_be_enabled()
    trial_btn.click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    section = trial_region(page)
    section.locator("[data-pq-question]").first.wait_for(timeout=15_000)
    return section


def option_texts(page: Page) -> list[str]:
    options = trial_region(page).locator("button[data-pq-option]")
    return [strip_ticks(options.nth(i).locator(".pq-trial__option-text").text_content().strip()) for i in range(options.count())]


def answer(page: Page, correct: bool) -> None:
    question = trial_region(page).locator("[data-pq-question]").text_content().strip()
    right = w01_answers()[question]
    texts = option_texts(page)
    target = right if correct else next(text for text in texts if text != right)
    trial_region(page).locator("button[data-pq-option]").nth(texts.index(target)).click()
    expect(trial_region(page).locator("[data-pq-feedback]")).to_contain_text("回答正确" if correct else "回答错误")


def run_trial(page: Page, plan: list[bool]):
    """按计划答完剩下的题并进入结算页，返回结算区域。"""
    for i, correct in enumerate(plan):
        answer(page, correct)
        trial_region(page).locator("[data-pq-action='next']").click()
    result = page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_be_visible()
    return result


def hud_badge(page: Page):
    return page.locator(f"{GAME} [data-pq-double-badge]")


def test_double_coin_card_equipped_in_shop_shows_hud_badge_and_doubles_next_settlement(pyquest_page: Page, pyquest_url: str) -> None:
    """1000 金币 → 买一张双倍金币卡（880）→「启用」：标题栏出现 ×2 标记、卡片显示「已启用」、卡从库存消耗、doubleArmed=true；
    回地图打 W01 全对：结算页 data-pq-doubled、金币 (70+60+40)×2 = 400 → 1280，标记随结算清掉；
    再买一张启用后无进步重打（0 金币）也清掉标记。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(coins=1000))
    region = open_shop_from_map(pyquest_page)
    expect(hud_badge(pyquest_page)).to_have_count(0)
    buy_button(pyquest_page, "double-coin").click()
    expect(region.locator("[data-pq-shop-balance]")).to_have_text("880")
    arm = item_card(pyquest_page, "double-coin").locator("button[data-pq-arm='double-coin']")
    expect(arm).to_have_text("启用")
    arm.click()
    expect(region.locator("[data-pq-status]")).to_contain_text("已启用")
    expect(hud_badge(pyquest_page)).to_be_visible()
    expect(hud_badge(pyquest_page)).to_have_text("×2")
    expect(hud_badge(pyquest_page)).to_have_attribute("aria-label", "双倍金币卡已启用：下一次试炼结算金币 ×2")
    expect(item_card(pyquest_page, "double-coin").locator(".pq-shop__tag.is-armed")).to_have_text("已启用 · 下次试炼 ×2")
    expect(item_card(pyquest_page, "double-coin").locator("[data-pq-owned]")).to_have_attribute("data-pq-owned", "0")
    archive = read_archive(pyquest_page)
    assert archive["doubleArmed"] is True and archive["inventory"] == {"double-coin": 0} and archive["coins"] == 880
    assert validate_in_browser(pyquest_page, archive) == "ok"

    region.get_by_role("button", name="返回地图", exact=True).click()
    expect(hud_badge(pyquest_page)).to_be_visible(), "×2 标记跟随标题栏，换屏幕仍在"
    enter_trial(pyquest_page)
    result = run_trial(pyquest_page, [True] * 10)
    expect(result).to_have_attribute("data-pq-doubled", "")
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "400")
    expect(coins_hud(pyquest_page)).to_have_text("1280")
    expect(hud_badge(pyquest_page)).to_have_count(0)
    archive = read_archive(pyquest_page)
    assert archive["doubleArmed"] is False and archive["coins"] == 1280

    # 再启用一张后无进步重打：结算 0 金币，标记仍被消耗
    result.get_by_role("button", name="返回地图", exact=True).click()
    open_shop_from_map(pyquest_page)
    buy_button(pyquest_page, "double-coin").click()
    item_card(pyquest_page, "double-coin").locator("button[data-pq-arm='double-coin']").click()
    expect(hud_badge(pyquest_page)).to_be_visible()
    shop(pyquest_page).get_by_role("button", name="返回地图", exact=True).click()
    enter_trial(pyquest_page)
    result = run_trial(pyquest_page, [True] * 10)
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "0")
    expect(hud_badge(pyquest_page)).to_have_count(0)
    assert read_archive(pyquest_page)["doubleArmed"] is False and read_archive(pyquest_page)["coins"] == 1160


def test_solve_card_bought_in_shop_is_consumed_by_trial_as_assisted_and_blocks_perfect(pyquest_page: Page, pyquest_url: str) -> None:
    """200 金币 → 买一张解题卡（110）→ 试炼第一题用掉：库存 −1、排除两个错误项、草稿 assisted；全对也得 3 星 + 协助通关、
    没有完美徽章；金币 = 110 + 首通 70 + 首达 2★ 30 + 首达 3★ 60 = 270。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(coins=200))
    region = open_shop_from_map(pyquest_page)
    buy_button(pyquest_page, "solve-card").click()
    expect(item_card(pyquest_page, "solve-card").locator("[data-pq-owned]")).to_have_attribute("data-pq-owned", "1")
    expect(region.locator("[data-pq-shop-balance]")).to_have_text("110")
    region.get_by_role("button", name="返回地图", exact=True).click()
    section = enter_trial(pyquest_page)
    solve = section.locator("[data-pq-item='solve-card']")
    expect(solve).to_be_enabled()
    expect(solve).to_have_attribute("aria-label", re.compile("剩余 1 张"))
    solve.click()
    expect(section.locator("button[data-pq-option]:visible")).to_have_count(2)
    assert read_archive(pyquest_page)["inventory"] == {"solve-card": 0}
    assert read_archive(pyquest_page)["levels"]["w01"]["trial"]["draft"]["assisted"] is True
    answer(pyquest_page, True)
    section.locator("[data-pq-action='next']").click()
    expect(solve).to_be_disabled(), "没有解题卡时按钮禁用"
    result = run_trial(pyquest_page, [True] * 9)
    expect(result).to_have_attribute("data-pq-assisted", "")
    expect(result).not_to_have_attribute("data-pq-perfect", "")
    expect(result.locator(".pq-result__badge.is-perfect")).to_have_count(0)
    expect(result.locator("[data-pq-coins]")).to_have_attribute("data-pq-coins", "160")
    expect(coins_hud(pyquest_page)).to_have_text("270")
    best = read_archive(pyquest_page)["levels"]["w01"]["trial"]["best"]
    assert best["perfect"] is False and best["assisted"] is True and best["stars"] == 3 and best["unassistedStars"] == 0


# ---------------------------------------------------------------- 皮肤


def test_skin_bought_and_worn_in_shop_changes_map_avatar(pyquest_page: Page, pyquest_url: str) -> None:
    """400 金币 → 买「青玉蟒」（skin-jade 160）→「穿戴」：skins 含 jade、activeSkin=jade、余额 240；
    返回地图化身 [data-pq-avatar][data-pq-skin=jade]；再进集市显示「已穿戴」、购买旁注「已满」；刷新后化身仍是青玉蟒。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(coins=400))
    avatar = pyquest_page.locator(f"{GAME} [data-pq-avatar]")
    expect(avatar).to_have_attribute("data-pq-skin", "default")
    region = open_shop_from_map(pyquest_page)
    jade = item_card(pyquest_page, "skin-jade")
    expect(jade.locator("h3")).to_have_text("青玉蟒")
    expect(jade.locator("svg.pq-shop__skin")).to_have_attribute("data-pq-skin", "jade")
    expect(jade.locator("button[data-pq-wear='skin-jade']")).to_have_count(0), "没买之前不能穿戴"
    buy_button(pyquest_page, "skin-jade").click()
    expect(jade.locator("[data-pq-owned]")).to_have_attribute("data-pq-owned", "1")
    expect(jade.locator("[data-pq-reason='skin-jade']")).to_have_text("已满")
    wear = jade.locator("button[data-pq-wear='skin-jade']")
    expect(wear).to_have_text("穿戴")
    wear.click()
    expect(region.locator("[data-pq-status]")).to_contain_text("已穿戴 青玉蟒")
    expect(jade.locator(".pq-shop__tag.is-worn")).to_have_text("已穿戴")
    expect(jade.locator("button[data-pq-wear='skin-jade']")).to_have_count(0)
    archive = read_archive(pyquest_page)
    assert archive["skins"] == ["default", "jade"] and archive["activeSkin"] == "jade" and archive["coins"] == 240
    assert validate_in_browser(pyquest_page, archive) == "ok"
    region.get_by_role("button", name="返回地图", exact=True).click()
    expect(avatar).to_have_attribute("data-pq-skin", "jade")
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(pyquest_page.locator(f"{GAME} [data-pq-avatar]")).to_have_attribute("data-pq-skin", "jade")
    open_shop_from_map(pyquest_page)
    expect(item_card(pyquest_page, "skin-jade").locator(".pq-shop__tag.is-worn")).to_have_text("已穿戴")


# ---------------------------------------------------------------- 知识卷轴（实验室）


def open_lab_hub(page: Page):
    page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="实验室", exact=True).click()
    hub = page.get_by_role("region", name="实验室", exact=True)
    expect(hub).to_be_visible()
    return hub


def enter_scene(page: Page, lab_id: str, scene_id: str, lab_name: str, scene_title: str):
    open_lab_hub(page)
    page.get_by_role("region", name="实验室", exact=True).get_by_role("button", name="进入" + lab_name, exact=True).click()
    lab = page.get_by_role("region", name=lab_name, exact=True)
    expect(lab).to_be_visible()
    lab.locator(f"[data-pq-scene='{scene_id}']").get_by_role("button", name=re.compile(r"^(开始|继续|再做一次)$")).click()
    scene = page.get_by_role("region", name=scene_title, exact=True)
    expect(scene).to_be_visible()
    return scene


def test_scroll_reveals_lab_hint_once_and_is_consumed(pyquest_page: Page, pyquest_url: str) -> None:
    """W01–W02 通关 + 1 张知识卷轴 → M2「名字绑定与 is / ==」场景：卷轴按钮可用、旁注「剩余 1 张」→ 点击揭示该任务的提示、
    库存 −1、按钮再次禁用；没有卷轴的档案按钮禁用且说明去集市买。"""
    archive = json.loads((FIXTURES / "archive-w01-w02-done.json").read_text(encoding="utf-8"))
    archive["inventory"] = {"scroll": 1}
    continue_with_archive(pyquest_page, pyquest_url, archive)
    scene = enter_scene(pyquest_page, "lab-m2", "m2-objects", "对象空间", "名字绑定与 is / ==")
    scroll = scene.locator("button[data-pq-item='scroll']")
    note = scene.locator("#pq-lab-scrollnote-m2-objects")
    expect(scroll).to_be_enabled()
    expect(note).to_contain_text("剩余 1 张")
    expect(scene.locator("[data-pq-hint]")).to_be_hidden()
    scroll.click()
    hint = scene.locator("[data-pq-hint]")
    expect(hint).to_be_visible()
    expect(hint).to_contain_text("两个名字、一个对象")
    expect(scroll).to_be_disabled()
    expect(note).to_contain_text("剩余 0 张")
    assert read_archive(pyquest_page)["inventory"] == {"scroll": 0}

    # 没有卷轴：按钮禁用、说明指向集市
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    scene = enter_scene(pyquest_page, "lab-m2", "m2-objects", "对象空间", "名字绑定与 is / ==")
    expect(scene.locator("button[data-pq-item='scroll']")).to_be_disabled()
    expect(scene.locator("#pq-lab-scrollnote-m2-objects")).to_contain_text("集市")


# ---------------------------------------------------------------- 货架 · 键盘 · 窄屏


def test_shelf_items_show_coming_soon_without_buy_button_and_cannot_be_bought(pyquest_page: Page, pyquest_url: str) -> None:
    """货架（available:false）卡片 data-pq-available=false、「即将开放」、没有购买按钮；接口 buy 拒绝 reason=unavailable。
    #55 翻开时间沙漏 / 护盾、#58 翻开迷雾罗盘之后货架为空：SHELF 循环为空操作，三种都应能买到。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(coins=1000))
    open_shop_from_map(pyquest_page)
    for item_id in SHELF:
        card = item_card(pyquest_page, item_id)
        expect(card).to_have_attribute("data-pq-available", "false")
        expect(card).to_contain_text("即将开放")
        expect(buy_button(pyquest_page, item_id)).to_have_count(0)
        expect(card).to_have_class(re.compile(r"\bis-shelf\b"))
    verdicts = pyquest_page.evaluate(
        "() => ['hourglass', 'shield', 'compass'].map(id => { const r = PyQuestEconomy.buy(PyQuestGame.active.state, id); return r.ok ? 'bought' : r.reason; })"
    )
    assert verdicts == ["bought", "bought", "bought"]
    assert read_archive(pyquest_page)["coins"] == 1000 - 60 - 70 - 80
    assert read_archive(pyquest_page)["inventory"] == {"hourglass": 1, "shield": 1, "compass": 1}


def tab_until(page: Page, selector: str, limit: int = 30) -> None:
    for _ in range(limit):
        if page.evaluate("sel => document.activeElement && document.activeElement.matches(sel)", selector):
            return
        page.keyboard.press("Tab")
    raise AssertionError(f"Tab 未到达 {selector}")


def test_keyboard_only_purchase_from_menu_keeps_focus_and_announces_result(pyquest_page: Page, pyquest_url: str) -> None:
    """只用键盘：主菜单 Tab 到「集市」→ Enter → Tab 到解题卡的「购买」→ Enter → 状态区播报「已购买」、余额 −90，
    焦点仍在购买按钮上；买到 9 张后旁注「已满」、按钮 aria-disabled，再按 Enter 得到 role=alert 提示。"""
    continue_with_archive(pyquest_page, pyquest_url, base_archive(coins=1000, inventory={"solve-card": 8}))
    pyquest_page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="返回主菜单", exact=True).click()
    menu = pyquest_page.get_by_role("region", name="主菜单", exact=True)
    tab_until(pyquest_page, f"{GAME} .pq-menu__actions button:nth-of-type(2)")
    expect(menu.get_by_role("button", name="集市", exact=True)).to_be_focused()
    pyquest_page.keyboard.press("Enter")
    region = shop(pyquest_page)
    expect(region).to_be_visible()
    buy = buy_button(pyquest_page, "solve-card")
    tab_until(pyquest_page, "[data-pq-buy='solve-card']")
    expect(buy).to_be_focused()
    expect(buy).to_have_attribute("aria-describedby", re.compile(r"pq-shop-reason-solve-card"))
    pyquest_page.keyboard.press("Enter")
    expect(region.locator("[data-pq-status]")).to_contain_text("已购买 解题卡")
    expect(region.locator("[data-pq-shop-balance]")).to_have_text("910")
    expect(buy).to_be_focused(), "购买后焦点留在按钮上"
    expect(buy).to_have_attribute("aria-disabled", "true")
    expect(item_card(pyquest_page, "solve-card").locator("[data-pq-reason='solve-card']")).to_have_text("已满")
    pyquest_page.keyboard.press("Enter")
    expect(region.locator("[data-pq-alert]")).to_contain_text("已满")
    archive = read_archive(pyquest_page)
    assert archive["coins"] == 910 and archive["inventory"] == {"solve-card": 9}


def test_narrow_viewport_shop_stacks_cards_without_horizontal_overflow(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：集市卡片纵向单列、全部落在 390px 内、无横向滚动；余额与购买按钮可用。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    continue_with_archive(pyquest_page, pyquest_url, base_archive(coins=300))
    region = open_shop_from_map(pyquest_page)
    expect(pyquest_page.get_by_text("横屏体验更佳", exact=True)).to_be_visible()
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    cards = region.locator("[data-pq-item]")
    assert cards.count() == 14
    first, second = cards.nth(0).bounding_box(), cards.nth(1).bounding_box()
    assert first and second and second["y"] >= first["y"] + first["height"] - 1, "卡片纵向堆叠"
    for i in range(cards.count()):
        box = cards.nth(i).bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, i
    buy_button(pyquest_page, "solve-card").click()
    expect(region.locator("[data-pq-shop-balance]")).to_have_text("210")
    expect(coins_hud(pyquest_page)).to_have_text("210")
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
