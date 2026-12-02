"""T13 · 美术资产：2560×4320 手绘大陆底图、「手绘贴纸」风图标、8 款化身皮肤、
本地子集展示字体，以及底图缺失时的程序化兜底。

接缝：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动；
PyQuestArt 是工单明文公开给 #50（Three.js）/ #53（集市）/ #58（成就）的接口，也算接缝。
资产体积按 GDD §14：底图 ≤ 1.5 MB、展示字体 ≤ 80 KB（#78 扩展到全部标题与主按钮）、全部资产 ≤ 2.5 MB。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
SITE_ASSETS = ROOT / "site" / "pyquest" / "assets"
GAME = "[data-pyquest-game]"
ARCHIVE_KEY = "pyquest:archive:v1"

HUD_ICONS = ["coin", "star", "star-empty", "lock", "check", "close", "back", "settings", "fullscreen", "sound", "music", "map"]
ITEM_ICONS = ["solve-card", "star-boost", "double-coin", "hourglass", "scroll", "shield", "compass", "skin"]
TIER_ICONS = ["tier-intro", "tier-stage", "tier-lab", "tier-master", "tier-hidden"]
MISC_ICONS = ["phantom", "rift", "lab", "journey", "trial"]
REGION_ICONS = ["camp", "forge", "crown", "harbor", "fort", "spire", "lair", "triumph"]
ALL_ICONS = HUD_ICONS + ITEM_ICONS + TIER_ICONS + MISC_ICONS + REGION_ICONS
INK = "#1f1a17"  # 图标 v2 墨线（refs/README.md §3；#77 起，原贴纸风为 --pq-ink #2b1d0e）
SKINS = ["default", "jade", "ember", "glacier", "ink", "sunburst", "peach", "void"]


def webp_size(path: Path) -> tuple[int, int]:
    """从 WebP（RIFF/VP8、VP8L 或 VP8X）头部读出像素尺寸——测试环境没有 Pillow。"""
    data = path.read_bytes()
    assert data[:4] == b"RIFF" and data[8:12] == b"WEBP", "必须是 WebP 容器"
    pos = 12
    while pos + 8 <= len(data):
        fourcc, size = data[pos : pos + 4], int.from_bytes(data[pos + 4 : pos + 8], "little")
        chunk = data[pos + 8 : pos + 8 + size]
        if fourcc == b"VP8X":
            return 1 + int.from_bytes(chunk[4:7], "little"), 1 + int.from_bytes(chunk[7:10], "little")
        if fourcc == b"VP8 ":
            return int.from_bytes(chunk[6:8], "little") & 0x3FFF, int.from_bytes(chunk[8:10], "little") & 0x3FFF
        if fourcc == b"VP8L":
            bits = int.from_bytes(chunk[1:5], "little")
            return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
        pos += 8 + size + (size & 1)
    raise AssertionError("WebP 缺少图像块")


def shipped_assets() -> list[Path]:
    """进入构建产物的美术资产（生成脚本在 scripts/pyquest/，不属于 docs/，不会出现在这里）。"""
    return sorted(p for p in SITE_ASSETS.rglob("*") if p.is_file() and "tools" not in p.relative_to(SITE_ASSETS).parts)


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def start_game(page: Page, pyquest_url: str) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    expect(page.locator(f"{GAME} [data-pq-avatar]")).to_be_attached()


def archive_with_skin(skin: str) -> dict:
    return {
        "version": 1, "levelId": "w01",
        "settings": {"reducedMotion": False, "sfx": False, "music": False},
        "coins": 0, "rngState": 1831565813, "inventory": {},
        "skins": ["default", skin], "activeSkin": skin, "doubleArmed": False,
        "levels": {}, "labs": {}, "achievements": {"claimed": []}, "drops": {"misses": 0, "pending": []},
        "createdAt": "2026-11-01T08:00:00.000Z", "updatedAt": "2026-11-20T08:00:00.000Z",
    }


# ---------------------------------------------------------------- 资产数据


def test_assets_ship_within_budget() -> None:
    """底图 / 皮肤 / 字体进入构建产物：底图 2560×4320 且 ≤ 1.5 MB，字体（若有）≤ 40 KB，全部资产 ≤ 2.5 MB。"""
    base_map = SITE_ASSETS / "map" / "continent.webp"
    assert base_map.is_file(), "缺少大陆底图 site/pyquest/assets/map/continent.webp"
    assert webp_size(base_map) == (2560, 4320), "底图像素坐标即世界坐标（PyQuestCampaign.WORLD）"
    assert base_map.stat().st_size <= 1_500_000, "底图 ≤ 1.5 MB"

    font = SITE_ASSETS / "fonts" / "pq-display.woff2"
    if font.is_file():
        assert font.read_bytes()[:4] == b"wOF2", "必须是 WOFF2"
        # #78 把展示字体扩展到全部屏幕标题 + 主按钮文案：预算 80 KB（原 40 KB 只够 40 个标题字）
        assert font.stat().st_size <= 80_000, "字体子集 ≤ 80 KB"

    for skin in SKINS:
        assert (SITE_ASSETS / "skins" / f"{skin}.svg").is_file(), f"缺少皮肤 {skin}.svg"

    total = sum(p.stat().st_size for p in shipped_assets())
    assert total <= 2_500_000, f"全部美术资产 ≤ 2.5 MB（当前 {total / 1024:.0f} KB）"


def test_skin_svg_files_are_original_namespaced_vector_art() -> None:
    """皮肤文件是自带 pq- 命名空间、无外链 / 无脚本的独立 SVG（集市用 <img> 预览）。"""
    for skin in SKINS:
        text = (SITE_ASSETS / "skins" / f"{skin}.svg").read_text(encoding="utf-8")
        assert text.lstrip().startswith("<svg") and 'viewBox="0 0 48 64"' in text, skin
        assert "pq-skin" in text and "http://www.w3.org/2000/svg" in text, skin
        assert "<script" not in text and "href=" not in text and "xlink" not in text, f"{skin}.svg 不得含脚本或外链"


# ---------------------------------------------------------------- PyQuestArt 接口


def test_icon_returns_sticker_svg_for_every_name_and_null_for_unknown(pyquest_page: Page, pyquest_url: str) -> None:
    """PyQuestArt.icon(name) → 带 pq-icon 类的 <svg>（2px 墨线 #1f1a17 + 平涂 + 高光，#77 图标 v2；对辅助技术隐藏）；未知名返回 null。"""
    open_game(pyquest_page, pyquest_url)
    result = pyquest_page.evaluate(
        """(names) => names.map((name) => {
                const el = PyQuestArt.icon(name);
                if (!el) return { name, missing: true };
                const strokes = [...el.querySelectorAll('*')].map((n) => n.getAttribute('stroke')).filter(Boolean);
                return {
                    name, tag: el.tagName, cls: el.getAttribute('class'), viewBox: el.getAttribute('viewBox'),
                    hidden: el.getAttribute('aria-hidden'), shapes: el.childElementCount,
                    ink: strokes.includes('#1f1a17'),
                };
            })""",
        ALL_ICONS,
    )
    assert all(not r.get("missing") for r in result), [r["name"] for r in result if r.get("missing")]
    for r in result:
        assert r["tag"] == "svg" and r["viewBox"] == "0 0 24 24" and r["hidden"] == "true", r
        assert "pq-icon" in r["cls"].split(), r
        assert r["shapes"] >= 1 and r["ink"], f"{r['name']} 必须是 2px 墨线 {INK}"
    assert pyquest_page.evaluate("PyQuestArt.icon('no-such-icon')") is None
    assert pyquest_page.evaluate("PyQuestArt.iconNames.length") >= 50  # #77：38 → 54 枚


def test_icon_swaps_into_hud_titlebar_and_map_controls(pyquest_page: Page, pyquest_url: str) -> None:
    """标题栏金币 / 设置 / 全屏、地图工具条与关卡徽章里的线稿占位换成贴纸图标；按钮可访问名不变。"""
    open_game(pyquest_page, pyquest_url)
    expect(pyquest_page.locator(f"{GAME} .pq-coins .pq-icon")).to_have_count(1)
    expect(pyquest_page.locator(f"{GAME} [data-pq-settings] .pq-icon")).to_have_count(1)
    expect(pyquest_page.locator(f"{GAME} [data-pq-fullscreen] .pq-icon")).to_have_count(1)
    expect(pyquest_page.locator(f"{GAME} [data-pq-settings] > svg:not(.pq-icon)")).to_have_count(0)
    expect(pyquest_page.locator(f"{GAME} [data-pq-settings]")).to_have_accessible_name("设置")
    expect(pyquest_page.locator(f"{GAME} [data-pq-fullscreen]")).to_have_accessible_name("全屏")

    start_game(pyquest_page, pyquest_url)
    expect(pyquest_page.locator(f"{GAME} .pq-map__bar .pq-btn .pq-icon")).to_have_count(2)  # 返回主菜单 · 总览
    expect(pyquest_page.get_by_role("button", name="总览", exact=True)).to_be_attached()
    expect(pyquest_page.locator(f"{GAME} .pq-node .pq-node__badge .pq-icon.pq-node__icon")).to_have_count(16)
    expect(pyquest_page.locator(f"{GAME} .pq-node .pq-node__badge .pq-icon.pq-node__lock")).to_have_count(16)
    expect(pyquest_page.locator(f"{GAME} .pq-node .pq-node__star.pq-icon")).to_have_count(48)


# ---------------------------------------------------------------- 化身皮肤


def test_avatar_renders_the_active_skin_from_the_archive(pyquest_page: Page, pyquest_url: str) -> None:
    """地图化身 [data-pq-avatar] 按 archive.activeSkin 渲染皮肤；PyQuestArt.skinSvg 未知键回退默认皮肤。"""
    open_game(pyquest_page, pyquest_url)
    info = pyquest_page.evaluate(
        """() => {
            const keys = PyQuestArt.skinKeys;
            const svg = (key) => PyQuestArt.skinSvg(key);
            const body = (key) => svg(key).querySelector('[data-pq-skin-part="body"]').getAttribute('fill');
            const url = (key) => PyQuestArt.skinUrl(key);
            return { keys, bodies: keys.map(body), fallback: body('no-such-skin') === body('default'),
                     urls: keys.map(url), hasSvgClass: svg('default').getAttribute('class') };
        }"""
    )
    assert info["keys"] == SKINS, "默认皮肤 + 7 款集市皮肤"
    assert len(set(info["bodies"])) == len(SKINS), "每款皮肤的身体主色必须不同"
    assert info["fallback"] is True and "pq-skin" in info["hasSvgClass"]
    for key, url in zip(SKINS, info["urls"]):
        assert f"/pyquest/assets/skins/{key}.svg" in url, url

    pyquest_page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive_with_skin("jade")])
    pyquest_page.reload()
    page_wait_avatar(pyquest_page)
    avatar = pyquest_page.locator(f"{GAME} [data-pq-avatar]")
    expect(avatar).to_have_attribute("data-pq-skin", "jade")
    assert avatar.locator("svg.pq-skin").count() == 1, "化身里恰好一个皮肤 SVG"
    body = avatar.locator('[data-pq-skin-part="body"]').get_attribute("fill")
    assert body == info["bodies"][SKINS.index("jade")], "化身身体色 = jade 皮肤主色"

    # 回到默认皮肤：刷新地图后化身随之重绘（PyQuestMap.refresh 是档案变更后的公开入口）
    pyquest_page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive_with_skin("default").copy() | {"skins": ["default"], "activeSkin": "default"}])
    pyquest_page.evaluate("PyQuestGame.active.state = PyQuestCore.loadArchive(); PyQuestMap.refresh(PyQuestGame.active)")
    expect(avatar).to_have_attribute("data-pq-skin", "default")


def page_wait_avatar(page: Page) -> None:
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    expect(page.locator(f"{GAME} [data-pq-avatar] svg")).to_have_count(1)


# ---------------------------------------------------------------- 底图接入与兜底


def test_base_map_is_probed_and_handed_to_the_3d_renderer(pyquest_page: Page, pyquest_url: str) -> None:
    """PyQuestArt.baseMapUrl 在底图存在时解析为资源 URL；游戏开始与每次进入地图都把它交给
    PyQuestMap3D.setBaseTexture。#65 起 3D 大陆是高度图地形，setBaseTexture 是文档化的兼容垫片：
    真实渲染器上递交照常发生（给公开接口包一层记录器观察），渲染器照常挂起，但不换任何贴图——
    state().baseTexture 恒为 'terrain'，垫片 resolve false。"""
    open_game(pyquest_page, pyquest_url)
    pyquest_page.evaluate(
        """() => { window.__pqTextures = []; const real = PyQuestMap3D.setBaseTexture;
            PyQuestMap3D.setBaseTexture = function (url) { window.__pqTextures.push(url); return real.call(this, url).then((ok) => { window.__pqTextureResults = (window.__pqTextureResults || []).concat(ok); return ok; }); }; }"""
    )
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.wait_for_function("window.__pqTextures && window.__pqTextures.length >= 1 && PyQuestMap3D.active === true && PyQuestMap3D.state().baseTexture === 'terrain'")
    url = pyquest_page.evaluate("window.__pqTextures[0]")
    assert "/pyquest/assets/map/continent.webp" in url
    assert pyquest_page.evaluate("PyQuestArt.baseMapUrl") == url
    assert pyquest_page.evaluate("window.__pqTextureResults") == [False], "垫片不做任何事：resolve false"

    # 再次进入地图：渲染器重建，hooks.after('showMap') 再交一次，仍是地形、仍不换图
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    pyquest_page.wait_for_function("PyQuestMap3D.active === true && PyQuestMap3D.state().baseTexture === 'terrain'")
    count = pyquest_page.evaluate("window.__pqTextures.length")
    assert count >= 2, "进入地图时应把底图 URL 再交给渲染器"


def test_map_still_renders_when_base_map_is_missing(pyquest_page: Page, pyquest_url: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """底图被删走：baseMapUrl 为 null、不向渲染器递交任何 URL，但 SVG 大陆照常渲染、节点可点开面板、控制台干净。"""
    base_map = SITE_ASSETS / "map" / "continent.webp"
    hidden = base_map.with_name("continent.webp.hidden")
    base_map.rename(hidden)
    try:
        pyquest_page.add_init_script(
            "window.__pqFakeRenderer = { setBaseTexture(url) { (window.__pqTextures = window.__pqTextures || []).push(url); } };"
            "window.PyQuestMap3D = window.__pqFakeRenderer;"
        )
        start_game(pyquest_page, pyquest_url)
        expect(pyquest_page.locator(f"{GAME} .pq-map__continent")).to_have_count(1)
        expect(pyquest_page.locator(f"{GAME} .pq-node")).to_have_count(16)
        assert pyquest_page.evaluate("PyQuestArt.loadBaseMap().then((url) => url === null)"), "底图缺失时 baseMapUrl 解析为 null"
        assert pyquest_page.evaluate("PyQuestArt.baseMapUrl") is None
        assert pyquest_page.evaluate("(window.__pqTextures || []).length") == 0, "不得把缺失底图的 URL 交给渲染器"

        pyquest_page.locator(f"{GAME} .pq-node[data-pq-level='w01']").click()
        expect(pyquest_page.locator(f"{GAME} [data-pq-level-panel='w01']")).to_be_visible()
    finally:
        hidden.rename(base_map)


# ---------------------------------------------------------------- 展示字体


def test_display_font_loads_only_on_game_page_and_only_on_titles(pyquest_page: Page, pyquest_server: str, network_log: list[str]) -> None:
    """标题字体只在游戏页加载，且只挂在标题 / 地区名 / 主按钮上：正文与次按钮仍是正文字体（#78 扩展了主按钮）。"""
    font = SITE_ASSETS / "fonts" / "pq-display.woff2"
    if not font.is_file():
        pytest.skip("展示字体未能下载：已按工单回退到系统展示字体栈")
    pyquest_page.goto(f"{pyquest_server}python/")
    pyquest_page.wait_for_load_state("networkidle")
    assert [u for u in network_log if "pq-display" in u] == [], "非游戏页不加载游戏字体"

    open_game(pyquest_page, f"{pyquest_server}pyquest/")
    pyquest_page.wait_for_function("document.fonts.status === 'loaded'")
    assert any("pq-display.woff2" in u for u in network_log), "游戏页加载标题字体"
    assert pyquest_page.evaluate("document.fonts.check('700 18px \\\"PQ Display\\\"')"), "字体以 'PQ Display' 家族名可用"

    title = pyquest_page.locator(f"{GAME} .pq-menu__title")
    expect(title).to_have_class(re.compile(r"\bpq-display\b"))
    assert "PQ Display" in title.evaluate("el => getComputedStyle(el).fontFamily")
    assert "PQ Display" in pyquest_page.locator(f"{GAME} .pq-logo").evaluate("el => getComputedStyle(el).fontFamily"), "标题栏 LOGO 也是标题"
    for selector in [".pq-menu__subtitle", ".pq-menu__note", ".pq-menu__actions .pq-btn:not(.pq-btn--primary)"]:
        assert "PQ Display" not in pyquest_page.locator(f"{GAME} {selector}").first.evaluate("el => getComputedStyle(el).fontFamily"), selector
    # #78：主按钮文案用展示字体（次按钮不换）
    assert "PQ Display" in pyquest_page.locator(f"{GAME} .pq-menu__actions .pq-btn--primary").first.evaluate("el => getComputedStyle(el).fontFamily")

    # 地区名（SVG 地图上的 text）也用展示字体
    start_game(pyquest_page, f"{pyquest_server}pyquest/")
    label = pyquest_page.locator(f"{GAME} .pq-map__label .pq-display").first
    expect(label).to_have_count(1)
    assert "PQ Display" in label.evaluate("el => getComputedStyle(el).fontFamily")


def test_exported_archive_fixture_still_validates(pyquest_page: Page, pyquest_url: str) -> None:
    """带非默认皮肤的档案经 PyQuestCore.validateArchive 合法（皮肤键由集市工单校验，地图只消费）。"""
    open_game(pyquest_page, pyquest_url)
    verdict = pyquest_page.evaluate("text => { try { PyQuestCore.validateArchive(JSON.parse(text)); return 'ok'; } catch (e) { return e.message; } }", json.dumps(archive_with_skin("ember")))
    assert verdict == "ok"
