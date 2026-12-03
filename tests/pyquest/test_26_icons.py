"""T26 · 图标 v2 + 关卡节点立体徽章（GDD §14「图标 v2」/ §6「关卡节点」，工单 #77）。

接缝：
1. PyQuestArt.icon / iconNames / iconUrl —— 门面公开给全站（HUD、面板、钢板按钮、节点）。
2. 地图节点 button.pq-node 的 DOM 契约：四态类（is-locked / is-available / is-cleared / is-mastered）、
   奖章（.pq-node__medallion 的 rim / face 计算样式）、周次缎带、0–3 星、裂隙角标（data-pq-rift）、键盘焦点环。

期望值来源（不靠被测代码算出）：refs/README.md §3 墨线 #1f1a17、GDD §14 日落金 #e3a33b 与 ≥ 2 平涂 + 左上高光、
#75 的焦点环 token（3px #f2c33d）、夹具 archive-w01-w08-done.json（W01–W08 有成绩 → 四态齐全；W09 可挑战；W10+ 锁定）。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = Path(__file__).parent / "fixtures"
GAME = "[data-pyquest-game]"
ARCHIVE_KEY = "pyquest:archive:v1"
INK = "#1f1a17"  # refs/README.md §3 墨线（图标 v2 描边；皮肤 / 大陆 / CSS 仍用 GDD §14 的 --pq-ink）
INK_CSS = "rgb(43, 29, 14)"  # base.css --pq-ink = GDD §14 墨 #2b1d0e：奖章墨线走 token，不另起色值
GOLD = "rgb(227, 163, 59)"  # GDD §14 日落金 #e3a33b：精通节点的金边
GOLD_BRIGHT = "rgb(242, 195, 61)"  # base.css --pq-gold-bright：焦点环
SHOTS = ROOT / "test-results" / "screenshots" / "icons"

# #52 的 38 枚：全部旧名字必须继续可用（调用方不能断）
HUD_ICONS = ["coin", "star", "star-empty", "lock", "check", "close", "back", "settings", "fullscreen", "sound", "music", "map"]
ITEM_ICONS = ["solve-card", "star-boost", "double-coin", "hourglass", "scroll", "shield", "compass", "skin"]
TIER_ICONS = ["tier-intro", "tier-stage", "tier-lab", "tier-master", "tier-hidden"]
MISC_ICONS = ["phantom", "rift", "lab", "journey", "trial"]
REGION_ICONS = ["camp", "forge", "crown", "harbor", "fort", "spire", "lair", "triumph"]
OLD_ICONS = HUD_ICONS + ITEM_ICONS + TIER_ICONS + MISC_ICONS + REGION_ICONS
# #77 新增：地区徽章 ×8、裂隙两态、外壳按钮（集市 / 荣耀殿堂 / 实验室 / 冒险档案 / 展开 / 重置）
REGION_BADGES = [f"region-{key}" for key in REGION_ICONS]
NEW_ICONS = REGION_BADGES + ["rift-available", "rift-done", "shop", "hall", "labs", "archive", "expand", "reset"]

# 夹具 archive-w01-w08-done.json 下 PyQuestMap.stateOf 的四态分布（按档案逐周推导：W09 因 W08 有成绩而开放）
LOCKED, AVAILABLE, CLEARED, MASTERED = "w10", "w09", "w04", "w01"


# ---------------------------------------------------------------- 小工具（与 test_24 同一套真实路径）


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def load_fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def load_archive(page: Page, pyquest_url: str, archive: dict) -> None:
    open_game(page, pyquest_url)
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive])
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def wait_map_settled(page: Page) -> None:
    page.wait_for_function("() => !document.querySelector('[data-pyquest-game] .pq-map[data-pq-anim]')")


def node(page: Page, level: str):
    return page.locator(f"{GAME} .pq-node[data-pq-level='{level}']")


def settle(page: Page) -> None:
    """等镜头落定与过渡结束；循环动画（脉冲 / 精通流光 / 化身）不让 settle 等到超时。"""
    wait_map_settled(page)
    try:
        page.wait_for_function("() => document.getAnimations().every(a => a.playState !== 'running' || a.effect.getTiming().iterations === Infinity)", timeout=2500)
    except Exception:  # noqa: BLE001 - 兜底：下面的断言给出明确失败值
        pass


# ---------------------------------------------------------------- 1. 图标 v2：PyQuestArt.icon


ICON_AUDIT_JS = """(names) => names.map((name) => {
    const el = PyQuestArt.icon(name);
    if (!el) return { name, missing: true };
    const parts = [...el.querySelectorAll('*')];
    const strokes = parts.map((n) => n.getAttribute('stroke'));
    const widths = parts.map((n) => n.getAttribute('stroke-width'));
    const fills = new Set(parts.map((n) => n.getAttribute('fill')).filter((f) => f && f !== 'none'));
    return {
        name, tag: el.tagName, cls: el.getAttribute('class'), viewBox: el.getAttribute('viewBox'),
        hidden: el.getAttribute('aria-hidden'), icon: el.getAttribute('data-pq-icon'),
        shapes: parts.length,
        ink: strokes.some((s, i) => s === '%(ink)s' && parseFloat(widths[i]) === 2),
        fills: fills.size,
        highlight: parts.some((n) => n.getAttribute('data-pq-part') === 'highlight'),
        shade: parts.some((n) => n.getAttribute('data-pq-part') === 'shade'),
        joins: parts.every((n) => n.getAttribute('stroke') === null || n.getAttribute('stroke-linejoin') === 'round'),
    };
})""" % {"ink": INK}


def test_icon_set_grows_to_fifty_with_one_shared_language(pyquest_page: Page, pyquest_url: str) -> None:
    """GDD §14：约 50 枚；每枚 = 24 格、2px 墨线 #1f1a17 圆角接合、≥ 2 平涂、左上高光 + 右下暗部（data-pq-part）。"""
    open_game(pyquest_page, pyquest_url)
    names = pyquest_page.evaluate("PyQuestArt.iconNames.slice()")
    assert len(names) >= 50, len(names)
    assert len(names) == len(set(names)), "图标名不得重复"
    audit = pyquest_page.evaluate(ICON_AUDIT_JS, names)
    assert all(not r.get("missing") for r in audit), [r["name"] for r in audit if r.get("missing")]
    for r in audit:
        assert r["tag"] == "svg" and r["viewBox"] == "0 0 24 24" and r["hidden"] == "true", r
        assert "pq-icon" in r["cls"].split() and r["icon"] == r["name"], r
        assert r["ink"], f"{r['name']} 缺 2px 墨线 {INK}"
        assert r["fills"] >= 2, f"{r['name']} 只有 {r['fills']} 种平涂"
        assert r["highlight"] and r["shade"], f"{r['name']} 缺左上高光 / 右下暗部"
        assert r["joins"], f"{r['name']} 描边接合必须是圆角"


def test_every_previous_icon_name_still_resolves_and_new_badges_exist(pyquest_page: Page, pyquest_url: str) -> None:
    """未知名回退 null（icon / iconUrl）；#52 的 38 个旧名全部仍可用；#77 的新名齐全。"""
    open_game(pyquest_page, pyquest_url)
    names = set(pyquest_page.evaluate("PyQuestArt.iconNames"))
    assert set(OLD_ICONS) <= names, sorted(set(OLD_ICONS) - names)
    assert set(NEW_ICONS) <= names, sorted(set(NEW_ICONS) - names)
    assert pyquest_page.evaluate("PyQuestArt.icon('no-such-icon')") is None
    assert pyquest_page.evaluate("PyQuestArt.iconUrl('no-such-icon')") is None
    url = pyquest_page.evaluate("PyQuestArt.iconUrl('region-camp')")
    assert isinstance(url, str) and url.startswith("data:image/svg+xml;charset=utf-8,"), url[:60]
    assert ".innerHTML" not in (ROOT / "docs/javascripts/pyquest/art.js").read_text(encoding="utf-8"), "图标只能用 DOM API 构建"


# ---------------------------------------------------------------- 2. 节点徽章：四态 / 星 / 裂隙 / 焦点


MEDALLION_JS = """(level) => {
    const n = document.querySelector(`[data-pyquest-game] .pq-node[data-pq-level='${level}']`);
    const cs = (sel) => { const el = n.querySelector(sel); return el ? getComputedStyle(el) : null; };
    const rim = cs('.pq-node__medallion-rim'), face = cs('.pq-node__medallion-face');
    const badge = cs('.pq-node__badge'), icon = cs('.pq-node__icon'), lock = cs('.pq-node__lock');
    return {
        state: ['is-locked', 'is-available', 'is-cleared', 'is-mastered'].filter((c) => n.classList.contains(c)),
        rim: rim && rim.fill, face: face && face.fill,
        stroke: rim && rim.stroke, strokeWidth: rim && rim.strokeWidth,
        badgeAnimation: badge && badge.animationName,
        iconDisplay: icon && icon.display, lockDisplay: lock && lock.display,
        dropShadow: badge && badge.filter,
        week: n.querySelector('.pq-node__week')?.textContent.trim(),
        regionIcon: n.querySelector('.pq-node__icon')?.getAttribute('data-pq-icon'),
        title: n.querySelector('.pq-node__title')?.textContent.trim(),
        titleOverflow: (() => { const t = n.querySelector('.pq-node__title'); return t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1; })(),
        ariaDisabled: n.getAttribute('aria-disabled'),
    };
}"""


def test_node_badges_render_four_states_with_distinct_rim_and_face(pyquest_page: Page, pyquest_url: str) -> None:
    """立体徽章：墨线描边的奖章（rim 地区色浮雕 + face）、右下投影、周次缎带、地区徽章图标；
    四态的 rim / face 计算样式两两不同；锁定显示锁、可挑战脉冲、精通金边。"""
    load_archive(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    settle(pyquest_page)
    by_state = {state: pyquest_page.evaluate(MEDALLION_JS, level) for state, level in
                (("locked", LOCKED), ("available", AVAILABLE), ("cleared", CLEARED), ("mastered", MASTERED))}
    for state, r in by_state.items():
        assert r["state"] == [f"is-{state}"], (state, r["state"])
        assert r["stroke"] == INK_CSS and r["strokeWidth"] == "2px", (state, r["stroke"], r["strokeWidth"])
        assert r["dropShadow"] and r["dropShadow"] != "none", (state, "奖章必须有落在地图上的投影")
        assert re.fullmatch(r"W\d{2}", r["week"]), (state, r["week"])
        assert r["title"] and not r["titleOverflow"], (state, r["title"])
        expect(node(pyquest_page, {"locked": LOCKED, "available": AVAILABLE, "cleared": CLEARED, "mastered": MASTERED}[state])).to_have_attribute("aria-label", re.compile(r"W\d{2} "))
    pairs = {(r["rim"], r["face"]) for r in by_state.values()}
    assert len(pairs) == 4, by_state
    assert by_state["locked"]["iconDisplay"] == "none" and by_state["locked"]["lockDisplay"] != "none"
    assert by_state["locked"]["ariaDisabled"] == "true"
    assert by_state["available"]["iconDisplay"] != "none" and by_state["available"]["lockDisplay"] == "none"
    assert by_state["available"]["badgeAnimation"] == "pq-node-pulse"
    assert by_state["mastered"]["rim"] == GOLD, by_state["mastered"]["rim"]
    assert by_state["cleared"]["rim"] != GOLD and by_state["cleared"]["rim"] != by_state["available"]["rim"]
    assert by_state["cleared"]["regionIcon"] == "region-crown" and by_state["mastered"]["regionIcon"] == "region-camp"  # W04 王城核心 / W01 启程营地
    expect(pyquest_page.locator(f"{GAME} .pq-node .pq-node__medallion-rim")).to_have_count(16)


STARS_RIFT_JS = """() => Object.fromEntries([...document.querySelectorAll('[data-pyquest-game] .pq-node')].map((n) => [n.getAttribute('data-pq-level'), {
    on: n.querySelectorAll('.pq-node__stars [data-pq-star="on"]').length,
    stars: n.querySelectorAll('.pq-node__stars [data-pq-star]').length,
    starLabel: n.querySelector('.pq-node__stars')?.getAttribute('aria-label'),
    rift: n.getAttribute('data-pq-rift'),
    riftIcon: n.querySelector('.pq-node__rift-icon')?.getAttribute('data-pq-icon'),
    riftRole: n.querySelector('.pq-node__rift')?.getAttribute('role'),
    riftLabel: n.querySelector('.pq-node__rift')?.getAttribute('aria-label'),
    riftVisible: (() => { const g = n.querySelector('.pq-node__rift'); return !!g && getComputedStyle(g).display !== 'none'; })(),
}]))"""


def test_node_stars_follow_the_archive_and_rift_glyph_follows_data_pq_rift(pyquest_page: Page, pyquest_url: str) -> None:
    """0–3 金星数 = 档案 displayStars（星行 role=img 说出「N 星」）；裂隙角标三态：done = 实心徽记、available = 线稿、locked = 隐藏。"""
    archive = load_fixture("archive-w01-w08-done.json")
    expected = {w: rec["trial"]["best"]["displayStars"] for w, rec in archive["levels"].items()}
    expected.update({f"w{i:02d}": 0 for i in range(9, 17)})
    load_archive(pyquest_page, pyquest_url, archive)
    settle(pyquest_page)
    got = pyquest_page.evaluate(STARS_RIFT_JS)
    assert {w: r["on"] for w, r in got.items()} == expected
    assert all(r["stars"] == 3 for r in got.values())
    assert got["w06"]["starLabel"] == "1 星" and got["w10"]["starLabel"] == "0 星"
    assert got["w01"]["rift"] == "done" and got["w01"]["riftIcon"] == "rift-done" and got["w01"]["riftVisible"]
    assert got["w01"]["riftRole"] == "img" and got["w01"]["riftLabel"] == "裂隙徽记"
    assert got["w02"]["rift"] == "available" and got["w02"]["riftIcon"] == "rift-available" and got["w02"]["riftVisible"]
    assert got["w02"]["riftLabel"] == "裂隙可挑战"
    assert got["w10"]["rift"] is None and not got["w10"]["riftVisible"] and got["w10"]["riftRole"] is None


def test_node_keyboard_focus_shows_gold_ring_and_badges_fit_390px(pyquest_page: Page, pyquest_url: str) -> None:
    """键盘聚焦节点：3px 金色焦点环（#75 token）；390×844 下前沿徽章完整落在视口内、标题不溢出、图标 ≥ 24px 可读、无横向滚动。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    load_archive(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    settle(pyquest_page)
    pyquest_page.evaluate("PyQuestMap.focusLevel(PyQuestGame.active, 'w09', { instant: true })")
    wait_map_settled(pyquest_page)
    target = node(pyquest_page, "w09")
    # 键盘模态下一次按键 + 聚焦镜头已落定的前沿（ensureVisible 不再平移；off-screen 节点聚焦会触发 .pq-map__viewport 的原生滚动，
    # 那是既有问题，不在此测）。先按一个键把焦点模态切成键盘，脚本聚焦才算 :focus-visible（Chromium 启发式）
    pyquest_page.keyboard.press("Shift")
    target.focus()
    expect(target).to_be_focused()
    assert target.evaluate("el => el.matches(':focus-visible')")
    wait_map_settled(pyquest_page)
    # 节点自身的投影有 0.15s 过渡：等墨色衬边（#75 的 box-shadow !important）落到计算值再读
    try:
        target.evaluate("el => { window.__pqNode = el; }")
        pyquest_page.wait_for_function("() => getComputedStyle(window.__pqNode).boxShadow.includes('0px 0px 0px 2px')", timeout=2000)
    except Exception:  # noqa: BLE001 - 等不到也继续读，让断言给出明确失败值
        pass
    # #80 起焦点环 150 ms 淡入（WAAPI outline-color）：等节点上的动画落定再读金环（上限 2 s）
    target.evaluate("el => Promise.race([Promise.all(el.getAnimations().map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 2000))])")
    ring = target.evaluate("el => { const cs = getComputedStyle(el); return { w: cs.outlineWidth, s: cs.outlineStyle, c: cs.outlineColor, o: cs.outlineOffset, casing: cs.boxShadow }; }")
    assert (ring["w"], ring["s"], ring["c"]) == ("3px", "solid", GOLD_BRIGHT), ring
    assert "0px 0px 0px 2px" in ring["casing"], ring
    box = target.bounding_box()
    assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390 and box["y"] >= 0, box
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    r = pyquest_page.evaluate(MEDALLION_JS, "w09")
    assert not r["titleOverflow"] and r["dropShadow"] != "none", r
    icon_box = target.locator(".pq-node__icon").bounding_box()
    assert icon_box and min(icon_box["width"], icon_box["height"]) >= 24, icon_box
    # 远景（总览）：收成小徽章，16 个都完整在舞台内
    pyquest_page.get_by_role("button", name="总览", exact=True).click()
    wait_map_settled(pyquest_page)
    expect(pyquest_page.locator(f"{GAME} .pq-map")).to_have_class(re.compile(r"\bis-far\b"))
    stage = pyquest_page.locator(f"{GAME} .pq-stage").bounding_box()
    for week in (1, 9, 10, 16):
        b = node(pyquest_page, f"w{week:02d}").bounding_box()
        assert b and stage["x"] <= b["x"] and b["x"] + b["width"] <= stage["x"] + stage["width"], (week, b)
        assert stage["y"] <= b["y"] and b["y"] + b["height"] <= stage["y"] + stage["height"], (week, b)


# ---------------------------------------------------------------- 3. 截图：带徽章的地图（1920×1080 / 390×844）


@pytest.mark.parametrize(("width", "height"), [(1920, 1080), (390, 844)])
def test_screenshots_of_map_badges(pyquest_page: Page, pyquest_url: str, width: int, height: int) -> None:
    """地图整屏 + 四态节点特写落到 test-results/screenshots/icons/（工单验收：三视口可读 + 截图）。"""
    pyquest_page.set_viewport_size({"width": width, "height": height})
    load_archive(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    settle(pyquest_page)
    out = SHOTS / f"{width}x{height}"
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.png"):
        old.unlink()
    shots = [out / "map.png"]
    pyquest_page.screenshot(path=str(shots[0]))
    for label, level in (("locked", LOCKED), ("available", AVAILABLE), ("cleared", CLEARED), ("mastered", MASTERED)):
        pyquest_page.evaluate("([id]) => PyQuestMap.focusLevel(PyQuestGame.active, id, { instant: true })", [level])
        wait_map_settled(pyquest_page)
        path = out / f"node-{label}-{level}.png"
        node(pyquest_page, level).screenshot(path=str(path))
        shots.append(path)
    assert all(p.is_file() and p.stat().st_size > 0 for p in shots), shots
    print("\n".join(str(p.relative_to(ROOT)) for p in shots))
