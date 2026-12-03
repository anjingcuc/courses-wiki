"""T13 · 美术资产：手绘材质 / 云层 / 皮肤 / 本地子集字体（展示字体 + 旁白衬线），以及手绘底图退出后进入地图不再下载死资产。

接缝：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动；
PyQuestArt 是工单明文公开给 #50（Three.js）/ #53（集市）/ #58（成就）的接口，也算接缝。
资产体积按 GDD §14：展示字体 ≤ 80 KB（#78 扩展到全部标题与主按钮）、衬线字体 ≤ 120 KB、全部资产 ≤ 2.5 MB；
手绘底图 continent.webp（1.4 MB）已随 #69 程序化 SVG 浮雕与真实 3D 地形一起退出。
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


def shipped_assets() -> list[Path]:
    """进入构建产物的美术资产（生成脚本在 scripts/pyquest/，不属于 docs/，不会出现在这里）。"""
    return sorted(p for p in SITE_ASSETS.rglob("*") if p.is_file() and "tools" not in p.relative_to(SITE_ASSETS).parts)


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def start_game(page: Page, pyquest_url: str) -> None:
    open_game(page, pyquest_url)
    # 新档案是「开始游戏」，同源已有档案（另一页开过局）则是「继续游戏」
    page.get_by_role("button", name=re.compile(r"^(开始|继续)游戏$")).click()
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
    """皮肤 / 字体 / 材质 / 云层进入构建产物：展示字体 ≤ 80 KB、旁白衬线字体 ≤ 120 KB，全部资产 ≤ 2.5 MB；
    手绘底图 continent.webp 与 map/ 目录不得再出现在产物里（死资产，#69 起 SVG 降级是程序化矢量浮雕）。"""
    assert not (SITE_ASSETS / "map").exists(), "手绘底图目录 site/pyquest/assets/map/ 不得再随构建发布"

    font = SITE_ASSETS / "fonts" / "pq-display.woff2"
    if font.is_file():
        assert font.read_bytes()[:4] == b"wOF2", "必须是 WOFF2"
        # #78 把展示字体扩展到全部屏幕标题 + 主按钮文案：预算 80 KB（原 40 KB 只够 40 个标题字）
        assert font.stat().st_size <= 80_000, "展示字体子集 ≤ 80 KB"
    serif = SITE_ASSETS / "fonts" / "pq-serif.woff2"
    if serif.is_file():
        assert serif.read_bytes()[:4] == b"wOF2", "必须是 WOFF2"
        assert serif.stat().st_size <= 120_000, "旁白衬线字体子集 ≤ 120 KB"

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


# ---------------------------------------------------------------- 手绘底图退出：不再下载死资产

# WebGL 关闭：HTMLCanvasElement.getContext 对 webgl* 一律返回 null（走 SVG 路径；与 test_11 同一口径）
NO_WEBGL = """
(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    if (typeof type === "string" && /^webgl/i.test(type)) return null;
    return orig.call(this, type, ...args);
  };
})();
"""


def test_entering_the_map_downloads_no_base_map_and_art_exposes_no_base_map_api(pyquest_page: Page, pyquest_url: str, network_log: list[str]) -> None:
    """手绘底图 continent.webp（1.4 MB）随 #69 程序化 SVG 浮雕一起退出：进图（WebGL 与 SVG 两种地图）都不再请求它；
    PyQuestArt 没有 baseMapUrl / loadBaseMap / onBaseMap / applyBaseTexture，PyQuestMap3D 没有 setBaseTexture；
    SVG 大陆照常渲染、节点可点开面板、控制台干净。"""
    page = pyquest_page
    open_game(page, pyquest_url)
    for name in ("baseMapUrl", "loadBaseMap", "onBaseMap", "applyBaseTexture"):
        assert page.evaluate(f"typeof PyQuestArt.{name}") == "undefined", f"PyQuestArt.{name} 已随底图删除"
    assert page.evaluate("typeof PyQuestMap3D.setBaseTexture") == "undefined" and page.evaluate("typeof PyQuestMap3D.resetBaseTexture") == "undefined"
    start_game(page, pyquest_url)
    page.wait_for_function("PyQuestMap3D.active === true")
    page.wait_for_timeout(800)
    assert [u for u in network_log if "continent.webp" in u or "/pyquest/assets/map/" in u] == [], "进图不得再下载手绘底图"
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续游戏", exact=True).click()
    page.wait_for_function("PyQuestMap3D.active === true")
    assert [u for u in network_log if "continent.webp" in u] == [], "再次进图同样不下载"

    svg_page = page.context.new_page()
    svg_page.add_init_script(NO_WEBGL)
    start_game(svg_page, pyquest_url)  # 同源已有档案（第一页开的局）：按钮是「继续游戏」
    expect(svg_page.locator(f"{GAME} .pq-map__continent")).to_have_count(1)
    svg_page.locator(f"{GAME} .pq-node[data-pq-level='w01']").click()
    expect(svg_page.locator(f"{GAME} [data-pq-level-panel='w01']")).to_be_visible()
    svg_page.close()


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
