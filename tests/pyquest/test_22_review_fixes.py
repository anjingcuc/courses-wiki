"""T21 · 双轴评审修复：B 道具不说「装备」、D 设置里的皮肤、E 实验室「已全部完成」徽章、F ≤700px 弹窗全屏、
J 标准类判定（SCREEN_NAMES 补齐 / core 导出 isUint·isPlainObject / HUD 刷新登记 / journey 复用 renderInline /
工具脚本迁出 docs / 窄屏通知到底部 / 角色无关的 aria-label）。

接缝：构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动；源码级扫描只钉「模块里不再各写一份」这类结构性约定。
期望值来自 GDD / GLOSSARY / lead 的判定，不靠被测代码算。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site"
GAME_JS = ROOT / "docs" / "javascripts" / "pyquest"
FIXTURES = Path(__file__).resolve().parent / "fixtures"
GAME = "[data-pyquest-game]"
ARCHIVE_KEY = "pyquest:archive:v1"

# ---------------------------------------------------------------- 小工具


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_selector(f"{GAME} .pq-titlebar", state="visible", timeout=30_000)


def archive_in_browser(page: Page) -> dict | None:
    raw = page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY)
    return None if raw is None else json.loads(raw)


def continue_with(page: Page, pyquest_url: str, archive: dict) -> None:
    """本机已有档案的路径：写唯一存储键后重载，再「继续游戏」进地图。"""
    open_game(page, pyquest_url)
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive])
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    page.wait_for_function("() => { const m = document.querySelector('[data-pyquest-game] .pq-map'); return !!m && !m.hasAttribute('data-pq-anim'); }")


def load_fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def open_panel(page: Page, level: str = "w01"):
    """镜头瞬时落到该关后点击节点开面板，等弹窗的滑入动画播完再交还定位器（与 test_20 的 open_panel 同一口径：
    动画中途盒子还在缩放，量到的不是终态）。"""
    page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id, { instant: true })", level)
    page.locator(f"{GAME} .pq-node[data-pq-level='{level}']").click()
    title = page.evaluate("id => { const l = PyQuestCampaign.levelById(id); return PyQuestCampaign.weekLabel(l) + ' · ' + l.title; }", level)
    panel = page.get_by_role("dialog", name=title, exact=True)
    expect(panel).to_be_visible()
    page.wait_for_function("sel => { const d = document.querySelector(sel); return !!d && d.getAnimations().every(a => a.playState === 'finished'); }", arg=f"{GAME} [data-pq-level-panel='{level}']")
    return panel


def open_settings_dialog(page: Page):
    page.locator(f"{GAME} [data-pq-settings]").click()
    dialog = page.get_by_role("dialog", name="设置", exact=True)
    expect(dialog).to_be_visible()
    return dialog


def viewport_box(page: Page) -> dict:
    return page.evaluate("() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight })")


def same_box(a: dict, b: dict, tolerance: float = 1.0) -> bool:
    return all(abs(a[k] - b[k]) <= tolerance for k in ("x", "y", "width", "height"))


# ---------------------------------------------------------------- B：道具不说「装备」（GLOSSARY「道具」_Avoid_: 装备）


def test_game_copy_never_calls_an_item_equipment() -> None:
    """构建产物的脚本 / 样式 / 游戏数据与 GDD：零处「装备」（道具只有「启用 / 穿戴 / 使用」）。"""
    paths = [p for p in (SITE / "javascripts/pyquest").glob("*.js")]
    paths += [p for p in (SITE / "stylesheets/pyquest").glob("*.css")]
    paths += [p for p in (SITE / "pyquest/game").glob("*.json")]
    paths += [ROOT / "docs/agents/pyquest-gdd.md"]
    hits = [f"{path.relative_to(ROOT)}" for path in paths if "装备" in path.read_text(encoding="utf-8", errors="replace")]
    assert not hits, hits


def test_shop_screen_only_says_market_not_supply_station(pyquest_page: Page, pyquest_url: str) -> None:
    """集市屏幕只用「集市」一个名字：标题「集市」、首行不再写「补给站」。"""
    continue_with(pyquest_page, pyquest_url, load_fixture("archive-w01-w02-done.json"))
    pyquest_page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="集市", exact=True).click()
    region = pyquest_page.get_by_role("region", name="集市", exact=True)
    expect(region.locator("h2")).to_have_text("集市")
    expect(region.locator(".pq-shop__lead")).not_to_contain_text("补给站")
    expect(region).not_to_contain_text("装备")


# ---------------------------------------------------------------- D：设置里的皮肤


def test_settings_dialog_lists_owned_skins_and_wears_through_economy(pyquest_page: Page, pyquest_url: str) -> None:
    """标题栏设置弹窗里有「皮肤」区：列出 archive.skins ∪ default（未拥有的不出现），每款一个 aria-pressed 开关，
    穿戴中为 true；点「穿戴」经 PyQuestEconomy.wearSkin 落盘 activeSkin、地图化身换装、焦点留在同一款；
    没有档案时没有皮肤区。"""
    archive = load_fixture("archive-w01-w02-done.json")
    archive.update(skins=["default", "jade", "ink"], activeSkin="default")
    continue_with(pyquest_page, pyquest_url, archive)
    pyquest_page.evaluate("() => { window.__wearCalls = []; const orig = PyQuestEconomy.wearSkin; PyQuestEconomy.wearSkin = function (s, k) { window.__wearCalls.push(k); return orig.call(this, s, k); }; }")

    dialog = open_settings_dialog(pyquest_page)
    picker = dialog.locator("[data-pq-skin-picker]")
    expect(picker).to_have_attribute("aria-label", "皮肤")
    choices = picker.locator("[data-pq-skin-choice]")
    assert choices.evaluate_all("els => els.map(e => e.getAttribute('data-pq-skin-choice'))") == ["default", "jade", "ink"], "default 排首位，其后为已拥有皮肤"
    expect(choices.nth(0)).to_contain_text("小蟒")
    expect(choices.nth(1)).to_contain_text("青玉蟒")
    expect(picker.locator("svg.pq-skin-choice__icon")).to_have_count(3), "每款带皮肤小图"
    expect(choices.nth(0)).to_have_attribute("aria-pressed", "true")
    expect(choices.nth(1)).to_have_attribute("aria-pressed", "false")
    expect(choices.nth(2)).to_have_attribute("aria-pressed", "false")
    assert picker.locator("[data-pq-skin-choice='ember']").count() == 0, "未拥有的皮肤不在列表里"

    choices.nth(1).click()
    choices = picker.locator("[data-pq-skin-choice]")
    expect(choices.nth(1)).to_have_attribute("aria-pressed", "true")
    expect(choices.nth(0)).to_have_attribute("aria-pressed", "false")
    expect(choices.nth(1)).to_contain_text("穿戴中")
    expect(choices.nth(1)).to_be_focused()
    assert pyquest_page.evaluate("window.__wearCalls") == ["jade"], "穿戴只走 PyQuestEconomy.wearSkin"
    assert archive_in_browser(pyquest_page)["activeSkin"] == "jade"
    expect(pyquest_page.locator(f"{GAME} [data-pq-avatar]")).to_have_attribute("data-pq-skin", "jade"), "地图化身随之换装"

    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(pyquest_page.locator(f"{GAME} [data-pq-avatar]")).to_have_attribute("data-pq-skin", "jade"), "刷新后仍穿戴着"

    # 没有档案：没有皮肤可换，设置里不出皮肤区
    pyquest_page.evaluate("key => localStorage.removeItem(key)", ARCHIVE_KEY)
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    dialog = open_settings_dialog(pyquest_page)
    expect(dialog.locator("[data-pq-skin-picker]")).to_have_count(0)


# ---------------------------------------------------------------- E：实验室「已全部完成」徽章


def test_lab_hub_and_lab_screen_show_a_complete_badge_and_level_panel_says_done(pyquest_page: Page, pyquest_url: str) -> None:
    """夹具：解释器之旅唯一的场景已完成、对象空间完成一半。总览卡片只有解释器之旅带 data-pq-lab-complete 与「已全部完成」；
    实验室屏幕头部同样亮徽章（对象空间不亮）；W02 关卡面板的实验室提示说「已完成」、按钮「再逛逛」（W03 仍报 n / m）。"""
    archive = load_fixture("archive-w01-w02-done.json")
    archive["labs"] = {
        "lab-m1": {"scenes": {"m1-interpreter": {"done": True, "attempts": 1}}, "rewarded": ["m1-interpreter"], "drafts": {}},
        "lab-m2": {"scenes": {"m2-objects": {"done": True, "attempts": 1}, "m2-base64": {"done": False, "attempts": 0}}, "rewarded": ["m2-objects"], "drafts": {}},
    }
    continue_with(pyquest_page, pyquest_url, archive)
    assert pyquest_page.evaluate("[PyQuestLabs.isComplete(PyQuestGame.active.state, PyQuestLabs.byId('lab-m1')), PyQuestLabs.isComplete(PyQuestGame.active.state, PyQuestLabs.byId('lab-m2'))]") == [True, False]

    panel = open_panel(pyquest_page, "w02")
    expect(panel.locator("#pq-action-hint-labs")).to_have_text("解释器之旅 · 已完成")
    expect(panel.locator("[data-pq-action='labs']")).to_have_text("再逛逛")
    panel.get_by_role("button", name="关闭", exact=True).click()
    panel = open_panel(pyquest_page, "w03")
    expect(panel.locator("#pq-action-hint-labs")).to_contain_text("对象空间 · 已完成 1 / 2"), "没完成的实验室仍报进度"
    panel.get_by_role("button", name="关闭", exact=True).click()

    pyquest_page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="实验室", exact=True).click()
    hub = pyquest_page.get_by_role("region", name="实验室", exact=True)
    done_card = hub.locator("[data-pq-lab='lab-m1']")
    expect(done_card).to_have_attribute("data-pq-lab-complete", "true")
    expect(done_card.locator("[data-pq-lab-complete-badge]")).to_have_text("已全部完成")
    half_card = hub.locator("[data-pq-lab='lab-m2']")
    expect(half_card).not_to_have_attribute("data-pq-lab-complete", re.compile(r"."))
    expect(half_card.locator("[data-pq-lab-complete-badge]")).to_have_count(0)

    hub.get_by_role("button", name="进入解释器之旅", exact=True).click()
    lab = pyquest_page.get_by_role("region", name="解释器之旅", exact=True)
    head = lab.locator(".pq-lab__head")
    expect(head).to_have_attribute("data-pq-lab-complete", "true")
    expect(head.locator("[data-pq-lab-complete-badge]")).to_have_text("已全部完成")
    expect(lab.locator(".pq-lab__progress")).to_have_text("已完成 1 / 1")


# ---------------------------------------------------------------- F：≤700px 弹窗变全屏覆盖层


@pytest.mark.parametrize("width, height", [(390, 844), (700, 844)])
def test_narrow_dialogs_fill_the_viewport(pyquest_page: Page, pyquest_url: str, width: int, height: int) -> None:
    """≤700px：关卡面板、标题栏设置弹窗的外框都等于视口（inset 0、无圆角）；完整课件是全窗口模式（#72）：
    section 铺满舞台且课件框架不横向溢出；1366px 下关卡面板仍是 680px 居中的卡片。"""
    pyquest_page.set_viewport_size({"width": width, "height": height})
    continue_with(pyquest_page, pyquest_url, load_fixture("archive-w01-w02-done.json"))
    viewport = viewport_box(pyquest_page)

    panel = open_panel(pyquest_page, "w01")
    assert same_box(panel.bounding_box(), viewport), f"关卡面板铺满视口：{panel.bounding_box()} vs {viewport}"
    expect(panel).to_have_css("border-top-left-radius", "0px")
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)

    dialog = open_settings_dialog(pyquest_page)
    assert same_box(dialog.bounding_box(), viewport), f"设置弹窗铺满视口：{dialog.bounding_box()}"
    dialog.get_by_role("button", name="完成", exact=True).click()

    panel = open_panel(pyquest_page, "w01")
    panel.locator("[data-pq-action='journey']").click()
    journey = pyquest_page.locator(f"{GAME} section.pq-journey")
    expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    journey.get_by_role("button", name="完整课件", exact=True).first.click()
    deck = pyquest_page.locator(f"{GAME} [data-pq-deck-mode]")
    expect(deck).to_be_visible()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0), "完整课件不是弹窗"
    stage = pyquest_page.locator(f"{GAME} [data-pq-stage]").bounding_box()
    assert same_box(deck.bounding_box(), stage), f"课件全窗口模式铺满舞台：{deck.bounding_box()} vs {stage}"
    assert deck.locator("iframe.pq-deck__frame").bounding_box()["width"] <= width, "课件框架不横向溢出"


def test_wide_viewport_keeps_centered_level_panel_card(pyquest_page: Page, pyquest_url: str) -> None:
    """>700px 不受影响：关卡面板仍是 680px 宽、四边留白、16px 圆角的居中卡片。"""
    continue_with(pyquest_page, pyquest_url, load_fixture("archive-w01-w02-done.json"))
    panel = open_panel(pyquest_page, "w01")
    box = panel.bounding_box()
    assert abs(box["width"] - 680) <= 1 and abs(box["height"] - 844) > 200, box
    expect(panel).to_have_css("border-top-left-radius", "16px")


# ---------------------------------------------------------------- J：窄屏通知在底部


def test_narrow_achievement_toast_sits_at_the_bottom_of_the_screen(pyquest_page: Page, pyquest_url: str) -> None:
    """390px：成就解锁通知落在屏幕底部（下半屏、不压标题栏与第一行内容），完整落在视口内，横向不溢出。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    continue_with(pyquest_page, pyquest_url, load_fixture("archive-w01-w02-done.json"))
    titlebar = pyquest_page.locator(f"{GAME} .pq-titlebar").bounding_box()
    pyquest_page.locator(f"{GAME} [data-pq-easter-egg]").click()
    notice = pyquest_page.locator(f"{GAME} .pq-notice")
    expect(notice).to_have_attribute("data-pq-notice", "easter-egg")
    box = notice.bounding_box()
    assert box["y"] > 844 / 2, f"通知在下半屏：{box}"
    assert box["y"] > titlebar["y"] + titlebar["height"], "不压标题栏"
    assert box["y"] + box["height"] <= 844 and box["x"] >= 0 and box["x"] + box["width"] <= 390, box
    notice.get_by_role("button", name="知道啦", exact=True).click()
    expect(notice).to_have_count(0)


# ---------------------------------------------------------------- J：SCREEN_NAMES 补齐 → 课件模式在任何屏幕切换时自动拆掉


def test_every_routed_screen_is_registered_and_tears_down_the_deck_mode(pyquest_page: Page, pyquest_url: str) -> None:
    """SCREEN_NAMES 含游戏真正路由到的每个 show*（试炼 showTrial / 结算 showResult 过去漏登记）；
    完整课件全窗口模式打开后，切到任何一个已登记屏幕（含 showTrial / showResult）模式与标题栏上下文自动拆除。"""
    continue_with(pyquest_page, pyquest_url, load_fixture("archive-w01-w02-done.json"))
    screen_names = pyquest_page.evaluate("PyQuestCore.SCREEN_NAMES")
    for name in ("showTrial", "showResult", "showRift", "showRiftResult", "showHall", "showShop", "showLabs", "showLab", "showJourney", "showDeck"):
        assert name in screen_names, f"{name} 必须登记在 SCREEN_NAMES"

    def open_deck_from_journey() -> None:
        pyquest_page.evaluate("() => PyQuestJourney.open(PyQuestGame.active, 'w01')")
        journey = pyquest_page.locator(f"{GAME} section.pq-journey")
        expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
        journey.get_by_role("button", name="完整课件", exact=True).first.click()
        expect(pyquest_page.locator(f"{GAME} [data-pq-deck-mode]")).to_be_visible()
        expect(pyquest_page.locator(f"{GAME} [data-pq-titlebar-context]")).to_have_count(1)

    open_deck_from_journey()
    for name in screen_names:
        if name == "showLevelPanel":
            continue
        pyquest_page.evaluate("name => PyQuestGame.active.show(name, '屏幕', 'screen')", name)
        expect(pyquest_page.locator(f"{GAME} [data-pq-deck-mode]")).to_have_count(0), f"切到 {name} 时课件模式没有拆除"
        expect(pyquest_page.locator(f"{GAME} [data-pq-titlebar-context]")).to_have_count(0), f"切到 {name} 时标题栏上下文没有复位"
        open_deck_from_journey()
    pyquest_page.locator(f"{GAME} [data-pq-deck-return]").click()
    expect(pyquest_page.locator(f"{GAME} [data-pq-deck-mode]")).to_have_count(0)
    expect(pyquest_page.locator(f"{GAME} section.pq-journey")).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)


def test_source_scan_routed_screen_names_are_all_registered() -> None:
    """源码里每个 game.show("showXxx", …) 的名字都在 SCREEN_NAMES 里（deck-skin.js 据此给每个屏幕挂「关弹层」）。"""
    sources = {path.name: strip_comments(path.read_text(encoding="utf-8")) for path in GAME_JS.glob("*.js")}
    core = sources["core.js"]
    registered = set(re.findall(r'"(show[A-Za-z]+)"', core[core.index("var SCREEN_NAMES"):core.index("];", core.index("var SCREEN_NAMES"))]))
    routed: set[str] = set()
    for text in sources.values():
        routed |= set(re.findall(r'\.show\("(show[A-Za-z]+)"', text))
    assert routed <= registered, routed - registered
    assert {"showTrial", "showResult"} <= registered


def strip_comments(source: str) -> str:
    """去掉块注释与整行注释（头注释里的示例 this.show("showXxx") 不是真实路由）。"""
    source = re.sub(r"/\*[\s\S]*?\*/", "", source)
    return re.sub(r"(?m)^\s*//.*$", "", source)


# ---------------------------------------------------------------- J：core.js 导出与小工具去重 / HUD 刷新登记 / journey 复用 renderInline


def test_core_exports_shape_helpers_and_modules_do_not_redefine_them() -> None:
    """PyQuestCore.isUint / isPlainObject 对外可用；各模块不再各写一份（源码里只剩 core.js 的定义）。"""
    sources = {path.name: path.read_text(encoding="utf-8") for path in GAME_JS.glob("*.js")}
    definers = sorted(name for name, text in sources.items() if re.search(r"function is(Uint|PlainObject)\(", text))
    assert definers == ["core.js"], definers
    assert "isPlainObject: isPlainObject" in sources["core.js"] and "isUint: isUint" in sources["core.js"]


def test_hud_refresh_goes_through_a_registry_not_a_reach_through(pyquest_page: Page, pyquest_url: str) -> None:
    """core.js 不再反向去摸 window.PyQuestGame.active.renderHud()：game.js 用 PyQuestCore.onHudRefresh 登记；
    发金币后标题栏刷新照旧；取消登记后不再调用；登记非函数报 TypeError。"""
    core = (GAME_JS / "core.js").read_text(encoding="utf-8")
    assert "PyQuestGame.active.renderHud" not in core and "onHudRefresh" in core
    assert "Core.onHudRefresh(" in (GAME_JS / "game.js").read_text(encoding="utf-8")

    open_game(pyquest_page, pyquest_url)
    out = pyquest_page.evaluate(
        """() => {
            const calls = [];
            const off = PyQuestCore.onHudRefresh(() => calls.push('a'));
            PyQuestCore.onHudRefresh(() => calls.push('b'));
            const state = PyQuestCore.createArchive();
            PyQuestCore.grantCoins(state, 5);
            const afterGrant = calls.slice();
            off();
            PyQuestCore.grantCoins(state, 5);
            let error = '';
            try { PyQuestCore.onHudRefresh(null); } catch (e) { error = e.name + ':' + e.message; }
            return { afterGrant, afterOff: calls.slice(), error, coins: state.coins };
        }"""
    )
    assert out == {"afterGrant": ["a", "b"], "afterOff": ["a", "b", "b"], "error": "TypeError:onHudRefresh 需要函数", "coins": 10}, out
    # 真实路径：开始游戏后金币变动，标题栏随之刷新（登记的是 game.renderHud）
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    pyquest_page.evaluate("() => PyQuestCore.grantCoins(PyQuestGame.active.state, 7)")
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text("7")


def test_journey_reuses_questions_render_inline() -> None:
    """journey.js 不再有自己的行内渲染实现：appendInline 只是 PyQuestQuestions.renderInline 的别名（带 pq-inline-code 类）。"""
    journey = (GAME_JS / "journey.js").read_text(encoding="utf-8")
    assert "Questions.renderInline(parent, text, INLINE_CODE)" in journey
    assert "split(/(`[^`]*`)/)" not in journey, "重复实现已删除"
    questions = (GAME_JS / "questions.js").read_text(encoding="utf-8")
    assert "function renderInline(parent, text, className)" in questions


def test_journey_inline_code_keeps_its_styling_class(pyquest_page: Page, pyquest_url: str) -> None:
    """旅程节拍里的行内 `code` 仍是 <code class="pq-inline-code">（样式与行为不变）。"""
    continue_with(pyquest_page, pyquest_url, load_fixture("archive-w01-w02-done.json"))
    pyquest_page.evaluate("() => PyQuestJourney.open(PyQuestGame.active, 'w02')")
    journey = pyquest_page.locator(f"{GAME} section.pq-journey")
    expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    pyquest_page.evaluate("() => document.querySelector('[data-pq-journey-tick=\"2\"]').click()")  # W02 第 3 拍：要点里有 `pip install requests`
    code = journey.locator("article.pq-beat--point code.pq-inline-code").first
    expect(code).to_be_visible()
    expect(code).to_have_text("pip install requests")
    assert code.evaluate("el => parseFloat(getComputedStyle(el).paddingLeft)") > 0, "journey.css 的 .pq-inline-code 内边距仍生效"


# ---------------------------------------------------------------- J：角色无关的 aria-label / 资产工具迁出 docs / .gitignore


def test_titlebar_logo_has_no_aria_label_on_a_role_less_span() -> None:
    """docs/pyquest.md：<span class="pq-logo"> 没有 role，不该挂 aria-label（构建产物同样没有）。"""
    source = (ROOT / "docs/pyquest.md").read_text(encoding="utf-8")
    assert 'class="pq-logo" aria-label=' not in source
    built = (SITE / "pyquest/index.html").read_text(encoding="utf-8")
    assert re.search(r'<span class="pq-logo">蟒蛇远征</span>', built)


def test_asset_tools_live_under_scripts_and_never_ship() -> None:
    """美术资产生成脚本在 scripts/pyquest/（需要仓库根的脚本按两级向上找），docs/ 下不再有 tools/，构建产物里也没有。"""
    tools = sorted(p.name for p in (ROOT / "scripts/pyquest").glob("*.py"))
    # #66 加 make_materials.py（手绘材质生成 + 程序化兜底）；#68 加 make_sky.py（手绘云层 + 程序化兜底）；
    # 手绘底图退出（#69 起 SVG 降级是程序化矢量浮雕）后裁图工具 make_base_map.py 一并删除
    assert tools == ["export_vector_assets.py", "make_materials.py", "make_sky.py", "render_continent_reference.py", "subset_font.py"]
    assert not (ROOT / "docs/pyquest/assets/tools").exists()
    assert not (SITE / "pyquest/assets/tools").exists()
    for path in (ROOT / "scripts/pyquest").glob("*.py"):
        text = path.read_text(encoding="utf-8")
        assert "docs/pyquest/assets/tools" not in text, path.name
        if "ROOT = Path(__file__)" in text:
            assert "Path(__file__).resolve().parents[2]" in text, f"{path.name}：scripts/pyquest/ 到仓库根是两级"


def test_gitignore_excludes_test_results() -> None:
    assert "test-results/" in (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
