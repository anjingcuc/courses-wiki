"""T08 · 地图与进度（SVG 大陆）：开始游戏进入程序化 SVG 大陆，16 个关卡节点按冒险档案
呈现四态与星级，主线顺序解锁、不看星级；纵向卷动 / 自动平移到前沿 / 总览；
关卡面板含对照章节入口（全新内容周不渲染）与四个待后续工单启用的动作按钮。

接缝：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动。
断言玩家可见的 UI；PyQuestCampaign / PyQuestMap / PyQuestCore.validateArchive 是
工单明文公开给后续工单的接口，也算接缝。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect


pytestmark = pytest.mark.pyquest

ARCHIVE_KEY = "pyquest:archive:v1"
GAME = "[data-pyquest-game]"
FIXTURES = Path(__file__).parent / "fixtures"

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


def node(page: Page, level: str):
    return page.locator(f"{GAME} .pq-node[data-pq-level='{level}']")


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def start_game(page: Page, pyquest_url: str) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def read_view(page: Page) -> tuple[float, float, float]:
    """地图当前视口：大陆坐标 (x, y) 左上角 + 缩放（舞台像素 / 大陆像素）。"""
    raw = page.locator(f"{GAME} .pq-map").get_attribute("data-pq-view")
    assert raw, "地图必须暴露当前视口 data-pq-view"
    x, y, scale = (float(part) for part in raw.split(","))
    return x, y, scale


def wait_view_settled(page: Page) -> tuple[float, float, float]:
    """等镜头动画结束（data-pq-anim 在动画进行中出现、落定后移除），返回当前视口。"""
    page.wait_for_function("selector => !document.querySelector(selector).hasAttribute('data-pq-anim')", arg=f"{GAME} .pq-map")
    page.wait_for_timeout(50)  # 最后一帧把属性移除后 transform 已经写入；留一帧给布局稳定
    return read_view(page)


def seed_archive(page: Page, archive: dict) -> None:
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive])


def upload_archive(page: Page, name: str, payload: bytes) -> None:
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files(
        {"name": name, "mimeType": "application/json", "buffer": payload}
    )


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


def cleared_level(correct: int = 0, total: int = 10, stars: int = 1, attempts: int = 1, **best_overrides) -> dict:
    best = {**GDD_LEVEL_SHAPE["trial"]["best"], "correct": correct, "total": total, "stars": stars,
            "displayStars": stars, "unassistedStars": stars, "attempts": attempts, **best_overrides}
    return {**GDD_LEVEL_SHAPE, "trial": {**GDD_LEVEL_SHAPE["trial"], "best": best}}


def validate_in_browser(page: Page, archive: dict) -> str:
    return page.evaluate("text => { try { PyQuestCore.validateArchive(JSON.parse(text)); return 'ok'; } catch (e) { return e.message; } }", json.dumps(archive))


# ---------------------------------------------------------------- 状态模块


def test_levels_state_module_fills_gdd_shape_for_all_weeks_and_rejects_bad_entries(pyquest_page: Page, pyquest_url: str) -> None:
    """levels 状态模块：16 周全部补成 GDD §13 形状（幂等）；导入校验拒绝未知周、负数、越界星级、地图星级不一致。"""
    open_game(pyquest_page, pyquest_url)
    result = pyquest_page.evaluate(
        """() => { const s = PyQuestCore.ensureArchiveShape(PyQuestCore.createArchive());
                   return { keys: Object.keys(s.levels), first: s.levels.w01, w16: s.levels.w16 }; }"""
    )
    assert result["keys"] == [f"w{i:02d}" for i in range(1, 17)], "主线顺序即表顺序"
    assert result["first"] == GDD_LEVEL_SHAPE and result["w16"] == GDD_LEVEL_SHAPE

    assert validate_in_browser(pyquest_page, base_archive()) == "ok", "空 levels 合法（补形负责补全）"
    fixture_w01 = json.loads((FIXTURES / "archive-w01-cleared.json").read_text(encoding="utf-8"))
    fixture_w08 = json.loads((FIXTURES / "archive-w01-w08-done.json").read_text(encoding="utf-8"))
    assert validate_in_browser(pyquest_page, fixture_w01) == "ok"
    assert validate_in_browser(pyquest_page, fixture_w08) == "ok"

    bad = {
        "unknown week": base_archive({"w99": GDD_LEVEL_SHAPE}),
        "negative attempts": base_archive({"w01": cleared_level(3, 10, 1, attempts=-1)}),
        "stars out of range": base_archive({"w01": cleared_level(10, 10, 5)}),
        "displayStars inconsistent": base_archive({"w01": cleared_level(8, 10, 2, displayStars=3)}),
        "boost below 2 stars": base_archive({"w01": cleared_level(7, 10, 1, displayStars=3, starBoosted=True)}),
        "graded without attempt": base_archive({"w01": cleared_level(1, 10, 1, attempts=0)}),
        "negative correct inside level": base_archive({"w01": cleared_level(-3, 10, 1)}),
        "journey not an object": base_archive({"w01": {**GDD_LEVEL_SHAPE, "journey": "done"}}),
    }
    for label, archive in bad.items():
        assert validate_in_browser(pyquest_page, archive) != "ok", label


# ---------------------------------------------------------------- 新档案：地图与前沿


def test_fresh_archive_shows_continent_with_only_w01_available_and_pans_to_frontier(pyquest_page: Page, pyquest_url: str) -> None:
    """开始游戏直接进入地图：程序化 SVG 大陆 + 16 个节点；新档案只有 W01 可进入，其余 15 关锁定；
    进入时自动平移到前沿 W01，化身停在前沿；占位已被替换。"""
    start_game(pyquest_page, pyquest_url)
    region = pyquest_page.get_by_role("region", name="地图", exact=True)
    expect(region).to_be_visible()
    expect(region.locator("[data-pq-placeholder]")).to_have_count(0)

    svg = region.locator("svg.pq-map__continent")
    expect(svg).to_have_attribute("viewBox", "0 0 2560 4320")
    assert region.locator(".pq-node").count() == 16
    expect(node(pyquest_page, "w01")).to_have_class(re.compile(r"\bis-available\b"))
    expect(node(pyquest_page, "w01")).not_to_have_attribute("aria-disabled", "true")
    for week in range(2, 17):
        locked = node(pyquest_page, f"w{week:02d}")
        expect(locked).to_have_class(re.compile(r"\bis-locked\b"))
        expect(locked).to_have_attribute("aria-disabled", "true")
    for week in range(1, 17):
        expect(node(pyquest_page, f"w{week:02d}").locator(".pq-node__stars [data-pq-star='on']")).to_have_count(0)

    assert pyquest_page.evaluate("g => PyQuestMap.frontier(g.state).id", pyquest_page.evaluate("PyQuestGame.active")) == "w01"
    assert pyquest_page.evaluate("PyQuestMap.stateOf(PyQuestGame.active.state, 'w02')") == "locked"
    assert pyquest_page.evaluate("PyQuestMap.stateOf(PyQuestGame.active.state, 'w01')") == "available"
    avatar = region.locator("[data-pq-avatar]")
    expect(avatar).to_have_attribute("data-pq-level", "w01")
    assert pyquest_page.evaluate("window.PyQuestAudio && PyQuestAudio.region") == "camp", "地区音层跟随前沿所在地区（#46 audio.js 的键）"

    # 自动平移：动画落定后前沿节点落在舞台视口内，且处于细节缩放（不是总览）
    x, y, scale = wait_view_settled(pyquest_page)
    assert 0.9 <= scale <= 1.1, f"细节缩放应接近 1，实际 {scale}"
    stage = pyquest_page.locator(f"{GAME} .pq-stage").bounding_box()
    target = node(pyquest_page, "w01").bounding_box()
    assert stage and target
    assert stage["x"] <= target["x"] and target["x"] + target["width"] <= stage["x"] + stage["width"]
    assert stage["y"] <= target["y"] and target["y"] + target["height"] <= stage["y"] + stage["height"]
    assert y > 2500, "前沿 W01 在大陆左下，视口应落在大陆下段"

    # 每个节点带地区徽章、周标题与 0–3 星行；地区强调色进入节点样式
    expect(node(pyquest_page, "w01").locator(".pq-node__region")).to_have_text("启程营地")
    expect(node(pyquest_page, "w01").locator(".pq-node__title")).to_contain_text("导论")
    assert node(pyquest_page, "w01").evaluate("el => el.style.getPropertyValue('--pq-accent')").strip() == "#e07a2f"
    expect(node(pyquest_page, "w01").locator(".pq-node__stars [data-pq-star]")).to_have_count(3)

    expect(region.get_by_role("button", name="总览", exact=True)).to_be_visible()
    expect(region.get_by_role("button", name="返回主菜单", exact=True)).to_be_visible()
    assert "成绩构成" not in region.inner_text() and "考核方式" not in region.inner_text()

    # 离开地图后视图实例必须释放（ResizeObserver / 动画帧一并清理），不残留
    region.get_by_role("button", name="返回主菜单", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    assert pyquest_page.evaluate("g => PyQuestMap.view(g)", pyquest_page.evaluate("PyQuestGame.active")) is None
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    expect(pyquest_page.locator(f"{GAME} .pq-map__continent")).to_have_count(1)


# ---------------------------------------------------------------- 导入档案驱动的进度


def import_fixture_and_continue(page: Page, pyquest_url: str, name: str) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="冒险档案", exact=True).click()
    upload_archive(page, name, (FIXTURES / name).read_bytes())
    dialog = page.get_by_role("dialog", name="导入冒险档案", exact=True)
    expect(dialog).to_be_visible()
    page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(page.get_by_role("region", name="冒险档案", exact=True).get_by_role("status")).to_contain_text("导入完成")
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def test_imported_archive_with_w01_attempt_unlocks_w02_and_shows_stars(pyquest_page: Page, pyquest_url: str) -> None:
    """W01 试炼有记录（attempts=1，2 星）→ W02 可挑战、W01 已通关 2 星、前沿与化身在 W02；刷新后保持。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-cleared.json")
    region = pyquest_page.get_by_role("region", name="地图", exact=True)
    expect(node(pyquest_page, "w01")).to_have_class(re.compile(r"\bis-cleared\b"))
    expect(node(pyquest_page, "w01").locator(".pq-node__stars [data-pq-star='on']")).to_have_count(2)
    expect(node(pyquest_page, "w01").locator(".pq-node__hint")).to_have_text("已通关")
    expect(node(pyquest_page, "w02")).to_have_class(re.compile(r"\bis-available\b"))
    expect(node(pyquest_page, "w03")).to_have_class(re.compile(r"\bis-locked\b"))
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text("90")
    game = pyquest_page.evaluate("PyQuestGame.active")
    assert pyquest_page.evaluate("g => PyQuestMap.frontier(g.state).id", game) == "w02"
    assert pyquest_page.evaluate("g => [PyQuestMap.isUnlocked(g.state, 'w02'), PyQuestMap.isUnlocked(g.state, 'w03'), PyQuestMap.displayStars(g.state, 'w01')]", game) == [True, False, 2]
    expect(region.locator("[data-pq-avatar]")).to_have_attribute("data-pq-level", "w02")
    wait_view_settled(pyquest_page)
    target = node(pyquest_page, "w02").bounding_box()
    stage = pyquest_page.locator(f"{GAME} .pq-stage").bounding_box()
    assert stage and target and stage["y"] <= target["y"] and target["y"] + target["height"] <= stage["y"] + stage["height"]

    # 锁定关不进面板：点击（aria-disabled，Playwright 需跳过可操作性检查）只给提示。
    # #80 起视口 overflow:clip、不再被浏览器原生卷动：W03 半个身子在视口外，先经公开 API 平移过去再点
    pyquest_page.evaluate("() => PyQuestMap.focusLevel(PyQuestGame.active, 'w03', { instant: true })")
    wait_view_settled(pyquest_page)
    node(pyquest_page, "w03").click(force=True)
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(region.get_by_role("status")).to_contain_text("W02")
    expect(region.get_by_role("status")).to_contain_text("试炼后开放")

    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(node(pyquest_page, "w01")).to_have_class(re.compile(r"\bis-cleared\b"))
    expect(node(pyquest_page, "w01").locator(".pq-node__stars [data-pq-star='on']")).to_have_count(2)
    expect(node(pyquest_page, "w02")).to_have_class(re.compile(r"\bis-available\b"))


def test_mastered_levels_and_level_panel_cross_ref(pyquest_page: Page, pyquest_url: str) -> None:
    """W01–W08 有记录：地图星 ≥3 的关为精通（含补星）、其余已通关；W09 面板不渲染对照章节，
    W01 面板的对照章节在游戏内弹层打开正确播放器；journey 已由 #49 接管（启用），trial / rift 两个动作按钮
    存在但禁用并带说明；「实验室」按钮跟随注册表（所属魔导工坊有场景即启用并显示进度，否则禁用「即将开放」）。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    for level in ("w01", "w02", "w03", "w05", "w08"):
        expect(node(pyquest_page, level)).to_have_class(re.compile(r"\bis-mastered\b"))
        expect(node(pyquest_page, level).locator(".pq-node__stars [data-pq-star='on']")).to_have_count(3)
    for level in ("w04", "w06", "w07"):
        expect(node(pyquest_page, level)).to_have_class(re.compile(r"\bis-cleared\b"))
    expect(node(pyquest_page, "w04").locator(".pq-node__stars [data-pq-star='on']")).to_have_count(2)
    expect(node(pyquest_page, "w09")).to_have_class(re.compile(r"\bis-available\b"))
    expect(node(pyquest_page, "w10")).to_have_class(re.compile(r"\bis-locked\b"))
    assert pyquest_page.evaluate("PyQuestAudio.region") == "tower", "前沿 W09 在魔导塔：切到塔内铃声音层"
    wait_view_settled(pyquest_page)

    node(pyquest_page, "w09").click()
    panel = pyquest_page.get_by_role("dialog", name="W09 · API 深入与 Prompt 工程", exact=True)
    expect(panel).to_be_visible()
    expect(panel.get_by_role("button", name=re.compile("对照章节"))).to_have_count(0)
    # journey 已由 #49 接管（提示含节拍数，见 test_10_journey.py）、试炼已由 #48 接管（见 test_09_trial.py）、
    # 实验室跟随注册表（见下）；只有裂隙仍是待后续工单启用的占位
    expect(panel.locator("[data-pq-action='journey']")).to_be_enabled()
    expect(panel.locator("#pq-action-hint-journey")).to_contain_text("节拍")
    expect(panel.locator("[data-pq-action='trial']")).to_be_enabled()
    for action, hint in (("rift", "完成试炼后开放"),):
        btn = panel.locator(f"[data-pq-action='{action}']")
        expect(btn).to_be_disabled()
        expect(btn).to_have_attribute("aria-describedby", f"pq-action-hint-{action}")
        expect(panel.locator(f"#pq-action-hint-{action}")).to_contain_text(hint)
    # W09 所属的 M5 魔导工坊已解锁：「实验室」按钮跟随注册表（场景由 #56 / #57 等追加，不写死有无）
    labs_btn = panel.locator("[data-pq-action='labs']")
    expect(labs_btn).to_have_attribute("aria-describedby", "pq-action-hint-labs")
    expect(panel.locator("#pq-action-hint-labs")).to_contain_text("魔导工坊")
    m5_scenes = pyquest_page.evaluate("PyQuestLabs.byId('lab-m5').scenes.length")
    if m5_scenes:
        expect(labs_btn).to_be_enabled()
        expect(labs_btn).to_have_text("进入")
        expect(panel.locator("#pq-action-hint-labs")).to_contain_text(f"0 / {m5_scenes}")
    else:
        expect(labs_btn).to_be_disabled()
        expect(panel.locator("#pq-action-hint-labs")).to_contain_text("即将开放")
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(node(pyquest_page, "w09")).to_be_focused()

    # 真实透视下近端放大：停在 W09 时西邻 W08 的脚下点已投影到画面左缘之外——方向键移到它时镜头自动把它平移进来
    # （ensureVisible 按透视投影判断），落定后点击直接开面板（镜头已在该关上）
    pyquest_page.keyboard.press("ArrowLeft")
    expect(node(pyquest_page, "w08")).to_be_focused()
    wait_view_settled(pyquest_page)
    node(pyquest_page, "w08").click()
    panel = pyquest_page.get_by_role("dialog", name="W08 · 代码质量与模块化", exact=True)
    expect(panel).to_contain_text("要塞 · M4")
    expect(panel).to_contain_text("已精通 · 3 星")
    cross = panel.get_by_role("button", name="对照章节 · 第07章 模块与包", exact=True)
    expect(cross).to_have_attribute("data-pq-action", "crossref")
    cross.click()
    deck = pyquest_page.get_by_role("dialog", name="对照章节 · 第07章 模块与包", exact=True)
    frame = deck.locator("iframe")
    expect(frame).to_have_attribute("src", re.compile(r"/courses-wiki/python/lib-and-packages/slideshow\.html$"))
    expect(frame).to_have_attribute("title", "经典课件 第07章 模块与包")
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(1), "只关最上层弹窗，关卡面板仍在"
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)


# ---------------------------------------------------------------- 卷动 / 总览 / 键盘


def viewport_box(page: Page) -> dict:
    box = page.locator(f"{GAME} [data-pq-map-viewport]").bounding_box()
    assert box is not None
    return box


def test_drag_wheel_and_overview_move_the_viewport(pyquest_page: Page, pyquest_url: str) -> None:
    """拖拽与滚轮改变视口偏移并夹紧在大陆内；「总览」缩放到整块大陆可见，点节点回到细节缩放。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-cleared.json")
    x0, y0, scale0 = wait_view_settled(pyquest_page)
    assert scale0 == 1

    box = viewport_box(pyquest_page)
    start_x, start_y = box["x"] + box["width"] * 0.12, box["y"] + box["height"] * 0.4
    pyquest_page.mouse.move(start_x, start_y)
    pyquest_page.mouse.down()
    pyquest_page.mouse.move(start_x, start_y + 120, steps=6)
    pyquest_page.mouse.up()
    x1, y1, _ = read_view(pyquest_page)
    assert y1 < y0, "向下拖拽：镜头上移（y 减小）"
    assert x1 == x0 and y1 > 0, "拖拽仍夹在大陆内"

    pyquest_page.mouse.move(start_x, start_y)
    pyquest_page.mouse.wheel(0, -400)
    pyquest_page.wait_for_timeout(150)
    _, y2, _ = read_view(pyquest_page)
    assert y2 < y1, "滚轮向上：镜头继续上移"
    pyquest_page.mouse.wheel(0, 5000)
    pyquest_page.wait_for_timeout(150)
    x3, y3, _ = read_view(pyquest_page)
    assert y3 > y2 and y3 <= 4320 - 900 + 0.5, "滚轮向下：镜头下移，但不越过大陆底边"
    assert 0 <= x3 <= 2560 - 1600 + 0.5

    overview = pyquest_page.get_by_role("button", name="总览", exact=True)
    overview.click()
    expect(overview).to_have_attribute("aria-pressed", "true")
    _, _, scale = wait_view_settled(pyquest_page)
    assert scale == pytest.approx(900 / 4320, abs=0.005), "总览：整块 2560×4320 大陆适配 1600×900 舞台"
    stage = pyquest_page.locator(f"{GAME} .pq-stage").bounding_box()
    for week in range(1, 17):
        b = node(pyquest_page, f"w{week:02d}").bounding_box()
        assert b and stage["x"] <= b["x"] and b["x"] + b["width"] <= stage["x"] + stage["width"]
        assert stage["y"] <= b["y"] and b["y"] + b["height"] <= stage["y"] + stage["height"], f"W{week:02d} 在总览中可见"
    expect(pyquest_page.locator(f"{GAME} .pq-map")).to_have_class(re.compile(r"\bis-far\b"))

    node(pyquest_page, "w01").click()
    expect(pyquest_page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)).to_be_visible()
    expect(overview).to_have_attribute("aria-pressed", "false")
    _, _, scale = wait_view_settled(pyquest_page)
    assert scale == 1, "点节点后回到细节缩放"
    pyquest_page.keyboard.press("Escape")


def test_keyboard_focus_enter_opens_panel_and_escape_restores_focus(pyquest_page: Page, pyquest_url: str) -> None:
    """Tab 可聚焦节点（可见焦点环），Enter 打开关卡面板，Escape 关闭并把焦点还给该节点；方向键在关卡间移动。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    wait_view_settled(pyquest_page)
    focused = None
    for _ in range(12):
        pyquest_page.keyboard.press("Tab")
        if pyquest_page.evaluate("document.activeElement && document.activeElement.classList.contains('pq-node')"):
            focused = pyquest_page.evaluate("document.activeElement.getAttribute('data-pq-level')")
            break
    assert focused is not None, "Tab 必须能到达关卡节点"
    assert pyquest_page.evaluate("el => getComputedStyle(el).outlineWidth", pyquest_page.evaluate_handle("document.activeElement")) == "3px"

    pyquest_page.keyboard.press("Enter")
    expect(pyquest_page.get_by_role("dialog", name=re.compile(rf"^{focused.upper()} · "), exact=False)).to_be_visible()
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(node(pyquest_page, focused)).to_be_focused()

    pyquest_page.keyboard.press("ArrowDown" if focused != "w16" else "ArrowUp")
    neighbour = pyquest_page.evaluate("document.activeElement.getAttribute('data-pq-level')")
    assert neighbour != focused
    pyquest_page.wait_for_timeout(700)
    b = node(pyquest_page, neighbour).bounding_box()
    stage = pyquest_page.locator(f"{GAME} .pq-stage").bounding_box()
    assert b and stage and stage["y"] <= b["y"] and b["y"] + b["height"] <= stage["y"] + stage["height"], "聚焦的节点被平移进视口"


def test_clicking_an_off_centre_node_flies_the_camera_then_opens_the_panel(pyquest_page: Page, pyquest_url: str) -> None:
    """Spec a3 / GDD §6「点击时相机先飞到节点再开面板」：点击画面内但不居中的已解锁节点 → 视口先飞到该关
    （data-pq-anim，≈1.2 s），飞行中面板不开；落定后面板出现；Esc 关闭并把焦点还给该节点。
    镜头已停在该关上时再点：不飞、直接开面板。"""
    page = pyquest_page
    import_fixture_and_continue(page, pyquest_url, "archive-w01-cleared.json")
    wait_view_settled(page)  # W01 已通关：进图落在新的前沿 W02
    before = read_view(page)
    assert before == (160, 3190, 1)
    map_sel = f"{GAME} .pq-map"
    node(page, "w01").click()  # 画面左下、已通关的 W01：先飞过去
    page.wait_for_function("s => document.querySelector(s).hasAttribute('data-pq-anim')", arg=map_sel)
    expect(page.get_by_role("dialog")).to_have_count(0), "飞行中还没落定：面板尚未打开"
    wait_view_settled(page)
    expect(page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)).to_be_visible()
    after = read_view(page)
    assert after == (0, 3420, 1) and after != before, f"落定后镜头居中在 W01（左下角夹紧）{after}"
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(node(page, "w01")).to_be_focused()

    node(page, "w01").click()  # 镜头已在该关上：直接开面板，不再飞
    expect(page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)).to_be_visible()
    assert not page.locator(map_sel).evaluate("el => el.hasAttribute('data-pq-anim')"), "已在关卡上：没有飞行动画"
    page.keyboard.press("Escape")


def test_reduced_motion_click_opens_the_panel_immediately_without_flying(pyquest_page: Page, pyquest_url: str) -> None:
    """动效减弱：点击不居中的已解锁节点 → 不飞（无 data-pq-anim），视口一步落到该关，面板立即出现。"""
    page = pyquest_page
    page.emulate_media(reduced_motion="reduce")
    import_fixture_and_continue(page, pyquest_url, "archive-w01-cleared.json")
    map_sel = f"{GAME} .pq-map"
    page.wait_for_function("s => !document.querySelector(s).hasAttribute('data-pq-anim')", arg=map_sel)
    node(page, "w01").click()
    expect(page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)).to_be_visible()
    assert not page.locator(map_sel).evaluate("el => el.hasAttribute('data-pq-anim')"), "动效减弱：没有飞行动画"
    assert read_view(page) == (0, 3420, 1), "视口一步落到 W01"
    page.keyboard.press("Escape")
    expect(node(page, "w01")).to_be_focused()


def test_level_panel_hooks_let_later_tickets_enable_actions(pyquest_page: Page, pyquest_url: str) -> None:
    """接缝：hooks.after('showLevelPanel') 收到 { game, id, level, dialog, close }，可在面板里启用占位按钮。
    （试炼已由 #48 接管，这里用仍是占位的「裂隙」验证机制。）"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-cleared.json")
    pyquest_page.evaluate(
        """() => {
            window.__pqHookLog = [];
            PyQuestCore.hooks.before('showLevelPanel', ctx => window.__pqHookLog.push(['before', ctx.id, ctx.dialog]));
            PyQuestCore.hooks.after('showLevelPanel', ctx => {
              window.__pqHookLog.push(['after', ctx.id, ctx.level.title, ctx.dialog.getAttribute('data-pq-level-panel'), ctx.region.key]);
              const btn = ctx.dialog.querySelector('[data-pq-action="rift"]');
              btn.disabled = false; btn.textContent = '进入裂隙';
              btn.addEventListener('click', () => { window.__pqHookLog.push(['rift', ctx.id]); ctx.close(); });
            });
        }"""
    )
    node(pyquest_page, "w02").click()
    panel = pyquest_page.get_by_role("dialog", name="W02 · 环境与工具链", exact=True)
    rift = panel.locator("[data-pq-action='rift']")
    expect(rift).to_be_enabled()
    expect(rift).to_have_text("进入裂隙")
    rift.click()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    assert pyquest_page.evaluate("window.__pqHookLog") == [
        ["before", "w02", None],
        ["after", "w02", "环境与工具链", "w02", "forge"],
        ["rift", "w02"],
    ]
    expect(node(pyquest_page, "w02")).to_be_focused()


# ---------------------------------------------------------------- 窄屏与动效减弱


def test_narrow_viewport_renders_operable_scrolling_map(pyquest_page: Page, pyquest_url: str) -> None:
    """390px：地图占满舞台、节点与面板不横向溢出、无横向滚动；拖拽与总览可用，点节点开面板。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-cleared.json")
    region = pyquest_page.get_by_role("region", name="地图", exact=True)
    x0, y0, scale0 = wait_view_settled(pyquest_page)
    assert 0.5 <= scale0 < 0.7, "窄屏用更小的细节缩放"
    expect(pyquest_page.get_by_text("横屏体验更佳", exact=True)).to_be_visible()
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    w02 = node(pyquest_page, "w02").bounding_box()
    assert w02 and w02["x"] >= 0 and w02["x"] + w02["width"] <= 390, "前沿节点完整落在 390px 内"
    expect(region.locator("[data-pq-avatar]")).to_have_attribute("data-pq-level", "w02")

    box = viewport_box(pyquest_page)
    pyquest_page.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.25)
    pyquest_page.mouse.down()
    pyquest_page.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.25 + 120, steps=6)
    pyquest_page.mouse.up()
    _, y1, _ = read_view(pyquest_page)
    assert y1 < y0, "触摸拖拽改变视口"

    overview = region.get_by_role("button", name="总览", exact=True)
    overview.click()
    _, _, scale = wait_view_settled(pyquest_page)
    stage = viewport_box(pyquest_page)
    assert scale == pytest.approx(min(stage["width"] / 2560, stage["height"] / 4320), abs=0.005)
    node(pyquest_page, "w01").click()
    dialog = pyquest_page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)
    d = dialog.bounding_box()
    assert d and d["x"] >= 0 and d["x"] + d["width"] <= 390, "面板不横向溢出"
    pyquest_page.keyboard.press("Escape")
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def test_reduced_motion_pans_instantly_to_frontier(pyquest_page: Page, pyquest_url: str) -> None:
    """prefers-reduced-motion：进入地图不做总览→前沿的平移动画，视口一步落位且不再变化。"""
    pyquest_page.emulate_media(reduced_motion="reduce")
    start_game(pyquest_page, pyquest_url)
    region = pyquest_page.get_by_role("region", name="地图", exact=True)
    expect(region).to_be_visible()
    first = read_view(pyquest_page)
    assert first[2] == 1, "一步到位落在细节缩放，而不是停在总览"
    pyquest_page.wait_for_timeout(700)
    assert read_view(pyquest_page) == first, "动效减弱：视口不再变化"
    x, y, _ = first
    assert x == 0 and y == pytest.approx(4320 - 900, abs=0.5), "前沿 W01 在左下：视口夹在大陆左下角"
    pyquest_page.get_by_role("button", name="总览", exact=True).click()
    settled = read_view(pyquest_page)
    pyquest_page.wait_for_timeout(500)
    assert read_view(pyquest_page) == settled and settled[2] < 0.5
    # WebGL 模式下 SVG 浮雕仍在文档里（visibility:hidden，只在 WebGL 不可用时露出）：分层齐全、自身没有任何动画；
    # 动效减弱下 3D 场景改为静态（PyQuestMap3D.state().reduced，见 test_11）
    assert RELIEF_KINDS <= set(attribute_values(pyquest_page, f"{CONTINENT} [data-pq-relief]", "data-pq-relief"))
    assert pyquest_page.locator(CONTINENT).evaluate("svg => svg.getAnimations({ subtree: true }).length") == 0


# ---------------------------------------------------------------- SVG 浮雕降级（#69：WebGL 不可用）

# WebGL 关闭：HTMLCanvasElement.getContext 对 webgl* 一律返回 null（与 test_11 同一口径，走 SVG 路径）
NO_WEBGL = """
(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    if (typeof type === "string" && /^webgl/i.test(type)) return null;
    return orig.call(this, type, ...args);
  };
})();
"""
SHOTS = Path(__file__).resolve().parents[2] / "test-results" / "screenshots"
CONTINENT = f"{GAME} svg.pq-map__continent"
RELIEF_KINDS = {"sea", "land", "cliff", "hills", "forest", "river", "road", "props", "vignette"}
REGION_KEYS = ("camp", "forge", "crown", "harbor", "fort", "spire", "lair", "triumph")


def start_game_without_webgl(page: Page, pyquest_url: str) -> None:
    page.add_init_script(NO_WEBGL)
    start_game(page, pyquest_url)
    expect(page.locator(f"{GAME} .pq-map canvas")).to_have_count(0)
    expect(page.locator(CONTINENT)).to_be_visible()


def attribute_values(page: Page, selector: str, attribute: str) -> list[str]:
    return page.evaluate("([selector, attribute]) => [...document.querySelectorAll(selector)].map(el => el.getAttribute(attribute))", [selector, attribute])


def test_webgl_off_shows_relief_continent_with_eight_region_landmarks(pyquest_page: Page, pyquest_url: str) -> None:
    """WebGL 关闭：SVG 大陆是羊皮纸浮雕图而不是扁平贴纸——海有浅→深色阶与岸线泡沫、陆地有沙滩与崖面、
    丘陵有向阳面 / 背光面与雪帽、树冠成林且带暗部与接触阴影、河有河岸与高光、路有木桥与橙色脚印串、
    8 座地区地标各带墨线与 2–3 色阶、外加暗角。全部标记是 data-pq-*。"""
    start_game_without_webgl(pyquest_page, pyquest_url)
    kinds = set(attribute_values(pyquest_page, f"{CONTINENT} [data-pq-relief]", "data-pq-relief"))
    assert RELIEF_KINDS <= kinds, f"浮雕层缺项：{sorted(RELIEF_KINDS - kinds)}"

    props = attribute_values(pyquest_page, f"{CONTINENT} [data-pq-relief='props'] [data-pq-prop]", "data-pq-prop")
    assert len(props) >= 8 and set(REGION_KEYS) <= set(props), f"8 座地区地标缺一不可，实际 {props}"
    tones = pyquest_page.evaluate(
        """selector => [...document.querySelectorAll(selector)].map(g => {
            const els = [...g.querySelectorAll('*')];
            const strokes = new Set(els.map(el => el.getAttribute('stroke')).filter(v => v && v !== 'none'));
            const fills = new Set(els.map(el => el.getAttribute('fill')).filter(v => v && v !== 'none'));
            return { strokes: strokes.size, fills: fills.size };
        })""",
        f"{CONTINENT} [data-pq-relief='props'] [data-pq-prop]",
    )
    assert all(t["strokes"] >= 1 and t["fills"] >= 2 for t in tones), f"每座地标都要墨线描边 + ≥2 色阶：{tones}"

    hills = f"{CONTINENT} [data-pq-relief='hills']"
    assert len(attribute_values(pyquest_page, f"{hills} [data-pq-face='lit']", "data-pq-face")) >= 10
    assert len(attribute_values(pyquest_page, f"{hills} [data-pq-face='shade']", "data-pq-face")) >= 10
    assert len(attribute_values(pyquest_page, f"{hills} [data-pq-snow]", "data-pq-snow")) >= 3, "高处的山脊有雪帽"
    assert len(attribute_values(pyquest_page, f"{CONTINENT} [data-pq-relief='cliff'] [data-pq-face='cliff']", "data-pq-face")) >= 3, "海岸与台地边缘有崖面"

    forest = f"{CONTINENT} [data-pq-relief='forest']"
    trees = attribute_values(pyquest_page, f"{forest} [data-pq-tree]", "data-pq-tree")
    assert len(trees) >= 60 and set(trees) >= {"round", "pine"}
    shadows = pyquest_page.locator(f"{forest} [data-pq-shadow='trees']")
    expect(shadows).to_have_count(1)
    assert shadows.evaluate("el => (el.getAttribute('d').match(/M/g) || []).length") >= len(trees), "每棵树都有接触阴影（整片林子合成一条路径）"

    assert set(attribute_values(pyquest_page, f"{CONTINENT} [data-pq-relief='river'] [data-pq-river]", "data-pq-river")) >= {"bank", "water", "highlight"}
    assert len(attribute_values(pyquest_page, f"{CONTINENT} [data-pq-relief='road'] [data-pq-bridge]", "data-pq-bridge")) >= 2, "道路过河处有木桥"
    trail = pyquest_page.locator(f"{CONTINENT} [data-pq-trail]")
    expect(trail).to_have_count(1)
    dash = trail.evaluate("el => el.getAttribute('stroke-dasharray').split(/[ ,]+/).map(Number)")
    assert dash[0] <= 1 and dash[1] >= 20 and trail.evaluate("el => el.getAttribute('stroke-linecap')") == "round", "脚印串是圆点（0 长短划 + 圆帽）"
    assert pyquest_page.locator(f"{CONTINENT} [data-pq-relief='sea'] [data-pq-foam]").count() >= 1, "海岸有泡沫线"


def test_webgl_off_keeps_nodes_clickable_projected_and_map_operable(pyquest_page: Page, pyquest_url: str) -> None:
    """WebGL 关闭：16 个节点照旧按视图契约投影（脚下的点 = 舞台像素 ((wx − x)·scale, (wy − y)·scale)）且全部可点；
    拖拽 / 总览 / 键盘（Tab → Enter 开面板 → Esc 归还焦点）行为不变。"""
    pyquest_page.add_init_script(NO_WEBGL)  # init script 只对此后的导航生效：先注入，再进图
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    page = pyquest_page
    region = page.get_by_role("region", name="地图", exact=True)
    expect(page.locator(CONTINENT)).to_be_visible()
    assert page.locator(f"{GAME} .pq-map canvas").count() == 0
    assert region.locator(".pq-node").count() == 16

    x, y, scale = wait_view_settled(page)
    stage = page.locator(f"{GAME} .pq-stage").bounding_box()
    assert stage is not None
    k = stage["width"] / 1600  # 舞台 1600×900 逻辑坐标被 CSS 缩放到视口
    for level_id, (wx, wy) in page.evaluate("PyQuestCampaign.LEVELS.map(l => [l.id, l.coordinate])"):
        box = node(page, level_id).bounding_box()
        assert box is not None
        assert abs(box["x"] + box["width"] / 2 - (stage["x"] + (wx - x) * scale * k)) <= 2, level_id
        assert abs(box["y"] + box["height"] - (stage["y"] + ((wy - y) * scale - 44) * k)) <= 2, f"{level_id} 卡片悬在锚点上方 44px"

    box = viewport_box(page)
    start_x, start_y = box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.3
    page.mouse.move(start_x, start_y)
    page.mouse.down()
    page.mouse.move(start_x, start_y + 120, steps=6)
    page.mouse.up()
    assert read_view(page)[1] < y, "向下拖拽：镜头上移"

    region.get_by_role("button", name="总览", exact=True).click()
    wait_view_settled(page)
    hit = page.evaluate(
        """selector => [...document.querySelectorAll(selector)].map(el => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            return !!hit && (hit === el || el.contains(hit));
        })""",
        f"{GAME} .pq-node",
    )
    assert all(hit), f"总览中 16 个节点都必须能接收点击，实际 {hit}"
    node(page, "w01").click()
    expect(page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(node(page, "w01")).to_be_focused()
    page.keyboard.press("Tab")
    focused = page.evaluate("document.activeElement && document.activeElement.getAttribute('data-pq-level')")
    assert focused == "w02", "Tab 从 W01 移到下一个关卡"
    page.keyboard.press("Enter")
    expect(page.get_by_role("dialog", name="W02 · 环境与工具链", exact=True)).to_be_visible()
    page.keyboard.press("Escape")
    expect(node(page, "w02")).to_be_focused()


def test_continent_svg_builds_within_budget(pyquest_page: Page, pyquest_url: str) -> None:
    """浮雕图必须在低端机上便宜：buildContinentSvg 在测试机上 < 150 ms，元素数有上限（不用逐元素滤镜）。"""
    open_game(pyquest_page, pyquest_url)
    result = pyquest_page.evaluate(
        """() => { const times = []; let el = null;
            for (let i = 0; i < 3; i++) { const t0 = performance.now(); el = PyQuestMap.buildContinentSvg(document); times.push(performance.now() - t0); }
            return { min: Math.min(...times), elements: el.querySelectorAll('*').length,
                     filters: el.querySelectorAll('filter, feDropShadow, feGaussianBlur').length }; }"""
    )
    assert result["min"] < 150, f"buildContinentSvg 耗时 {result['min']:.1f} ms"
    assert result["elements"] < 6000, f"SVG 元素过多：{result['elements']}"
    assert result["filters"] == 0, "浮雕靠面与色阶画出来，不用逐元素滤镜"


@pytest.mark.parametrize(("width", "height"), [(1920, 1080), (390, 844)])
def test_relief_screenshots_without_webgl_have_no_horizontal_overflow(pyquest_page: Page, pyquest_url: str, width: int, height: int) -> None:
    """WebGL 关闭的浮雕地图截图（细节 + 总览）落到 test-results/screenshots/relief/；两档都无横向溢出。
    单独放一个子目录：test_20 的三视口基准截图断言 <宽>x<高>/ 里只有它自己的十张图。"""
    pyquest_page.set_viewport_size({"width": width, "height": height})
    page = pyquest_page
    page.add_init_script(NO_WEBGL)
    import_fixture_and_continue(page, pyquest_url, "archive-w01-w08-done.json")
    assert page.locator(f"{GAME} .pq-map canvas").count() == 0
    expect(page.locator(CONTINENT)).to_be_visible()
    out = SHOTS / "relief"
    out.mkdir(parents=True, exist_ok=True)

    def shot(name: str) -> None:
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), f"{name} 横向溢出"
        page.screenshot(path=str(out / f"map-relief-{width}x{height}-{name}.png"))

    wait_view_settled(page)
    shot("detail")
    page.get_by_role("button", name="总览", exact=True).click()
    wait_view_settled(page)
    shot("overview")
