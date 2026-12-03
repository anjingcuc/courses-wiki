"""视觉 T02：地标名称标签由三维投影实时贴附，点击经射线拾取打到建筑本身。

此前 DOM 节点与三维场景是两套独立坐标人工对齐；本票之后「点建筑」与「看建筑」是同一件事：
投影层每帧把建筑顶部投影为标签锚点（data-anchor-x/y）、把建筑包围盒投影为轮廓环（.zg-focus-ring）。
测试只通过这些公开结果与元素盒子验证「标签在建筑上方、可点击、不被面板遮挡」，不硬编码像素。
"""

from __future__ import annotations

import re

import pytest
from playwright.sync_api import Page, expect

from conftest import (
    PROJECTED_ANCHOR_JS,
    assert_detail_panel_does_not_cover,
    assert_label_is_clickable,
    assert_projected_label_is_operable,
    building_click_point,
    landmark_geometry,
    projected_geometry,
)
from test_t09_boot_tower_expansion import seed_completed_mainline


pytestmark = pytest.mark.game

ALL_MAINLINE = (
    "terminal-rift",
    "zero-gate",
    "core-district",
    "data-repair",
    "pipeline-foundry",
    "mirror-isle",
    "boot-gate",
    "process-tower",
    "plague-zone",
    "hunter-core",
)
ARCHIVE_ID = "old-world-archive"
VISIBLE_WHEN_FRESH = ALL_MAINLINE + ("automation-workshop",)


REDUCED_ARCHIVE_JS = """
try {
  /* 只在空档时播种：后续用例改写存档后刷新不会被覆盖。 */
  if (!localStorage.getItem("zhiyu-watch:archive:v1")) {
    localStorage.setItem("zhiyu-watch:archive:v1", JSON.stringify({
      version: 1, levelId: "terminal-rift", onboarding: { done: true, step: 3 }
    }));
  }
} catch (error) {}
"""


def open_projected_map(page: Page, game_url: str) -> None:
    """减少动态效果下进入地图：浮岛不再漂浮，投影结果静态可精确核对。"""
    page.emulate_media(reduced_motion="reduce")
    page.add_init_script(REDUCED_ARCHIVE_JS)
    page.goto(game_url)
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()
    wait_for_projection(page)


def wait_for_projection(page: Page) -> None:
    expect(page.get_by_role("img", name="浮空大陆立体地图", exact=True)).to_be_visible()
    expect(page.locator("[data-level-id='terminal-rift']")).to_have_attribute("data-anchor-x", re.compile(r"^-?\d"))
    page.evaluate("document.fonts.ready")


def test_labels_are_projected_above_their_buildings_and_clickable(game_page: Page, game_url: str) -> None:
    """十一处可见地标的名称标签底边中点落在建筑顶部的投影锚点上，完整露出且可点击。"""
    open_projected_map(game_page, game_url)
    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        expect(game_page.locator(".zg-node")).to_have_count(11)
        for level_id in VISIBLE_WHEN_FRESH:
            expect(game_page.locator(f"[data-level-id='{level_id}']")).to_have_attribute(
                "data-anchor-x", re.compile(r"^-?\d")
            )
            assert_projected_label_is_operable(game_page, level_id, f"{width}×{height}")


def test_clicking_a_building_opens_the_same_details_as_its_label(game_page: Page, game_url: str) -> None:
    """点击三维建筑本身与点击它的名称标签进入同一节点详情；锁定节点同样给出解锁条件，详情不遮住标签。"""
    open_projected_map(game_url=game_url, page=game_page)
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    for level_id, heading in (("terminal-rift", "终端裂谷"), ("zero-gate", "零号城门"), ("automation-workshop", "自动化工坊")):
        point = building_click_point(game_page, level_id)
        game_page.mouse.click(point["x"], point["y"])
        expect(details.get_by_role("heading", name=heading, exact=True)).to_be_visible()
        expect(game_page.locator(f"[data-level-id='{level_id}']")).to_have_attribute("aria-pressed", "true")
        assert_detail_panel_does_not_cover(game_page, level_id)
        assert_label_is_clickable(game_page, level_id, "详情打开后")

        game_page.locator(f"[data-level-id='{level_id}']").click()
        expect(details.get_by_role("heading", name=heading, exact=True)).to_be_visible()
        expect(game_page.locator(f"[data-level-id='{level_id}']")).to_have_attribute("aria-pressed", "true")
    game_page.locator("[data-level-id='zero-gate']").click()
    expect(details).to_contain_text("完成终端裂谷试炼后开放")
    expect(details.get_by_role("button", name="开始试炼", exact=True)).to_have_count(0)
    game_page.keyboard.press("Escape")
    expect(details).to_have_count(0)
    expect(game_page.locator("[data-level-id='zero-gate']")).to_be_focused()

def ring_polygon(page: Page, level_id: str):
    return page.locator(f".zg-focus-ring[data-ring-level='{level_id}']")


def test_keyboard_focus_ring_is_drawn_on_the_building_outline(game_page: Page, game_url: str) -> None:
    """键盘聚焦标签时焦点环落在建筑轮廓（投影凸包，非矩形框）上；回车等同点击建筑；选中环同样画在建筑上。"""
    open_projected_map(game_url=game_url, page=game_page)
    node = game_page.locator("[data-level-id='terminal-rift']")
    ring = ring_polygon(game_page, "terminal-rift")
    points = ring.get_attribute("points").split()
    assert len(points) >= 5, "轮廓环应是建筑包围盒的投影凸包，而不是四角矩形"
    assert "is-focused" not in (ring.get_attribute("class") or "")

    game_page.get_by_role("button", name="返回主菜单", exact=True).focus()
    game_page.keyboard.press("Tab")
    expect(node).to_be_focused()
    expect(ring).to_have_class(re.compile(r"\bis-focused\b"))
    assert ring.evaluate("el => getComputedStyle(el).visibility") == "visible"
    assert node.evaluate("el => getComputedStyle(el).outlineStyle") == "none", "标签自身不再出矩形焦点框"
    assert node.evaluate("el => getComputedStyle(el).boxShadow") != "none", "标签仍保留可见的聚焦提示"

    game_page.keyboard.press("Enter")
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details.get_by_role("heading", name="终端裂谷", exact=True)).to_be_visible()
    expect(ring).to_have_class(re.compile(r"\bis-selected\b"))
    assert node.evaluate("el => getComputedStyle(el).outlineStyle") == "none", "选中态同样不画矩形框"

    game_page.keyboard.press("Tab")
    expect(game_page.locator("[data-level-id='zero-gate']")).to_be_focused()
    expect(ring_polygon(game_page, "zero-gate")).to_have_class(re.compile(r"\bis-focused\b"))
    assert "is-focused" not in (ring.get_attribute("class") or "")

def seed_archive(page: Page, game_url: str, mutate) -> None:
    """用浏览器存档构造地图状态：减少动态效果下进入一次地图取得合法档案，按 mutate 改写后写回并重新进入地图。"""
    page.emulate_media(reduced_motion="reduce")
    page.add_init_script(REDUCED_ARCHIVE_JS)
    page.goto(game_url)
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()
    wait_for_projection(page)
    archive = page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    archive["onboarding"] = {"done": True, "step": 3}
    mutate(archive)
    page.evaluate("archive => localStorage.setItem('zhiyu-watch:archive:v1', JSON.stringify(archive))", archive)
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()
    wait_for_projection(page)


def completed(stars: int, rift: dict | None = None, **best_extra) -> dict:
    """一份合法的关卡记录：原始星级与无协助记录一致；rift 为可选的裂隙完成记录。"""
    best = {"correct": stars * 3, "stars": stars, "perfect": False, "attempts": 1, "unassistedCorrect": stars * 3, "unassistedStars": stars}
    best.update(best_extra)
    level = {"best": best, "draft": None, "lastQuestionOrder": [], "settledAttempts": ["settled-1"], "intel": {"visited": [], "completed": False, "rewardClaimed": False}}
    if rift is not None:
        level["rift"] = rift
    return level


def test_workshop_and_archive_are_landmarks_in_the_scene(game_page: Page, game_url: str) -> None:
    """支线自动化工坊与旧世界档案都进入三维场景：标签投影在建筑上方、建筑本身可点击；档案全通前不出现。"""
    open_projected_map(game_url=game_url, page=game_page)
    expect(game_page.locator(f"[data-level-id='{ARCHIVE_ID}']")).to_have_count(0)
    expect(game_page.locator(f".zg-focus-ring[data-ring-level='{ARCHIVE_ID}']")).to_have_count(0)
    assert_projected_label_is_operable(game_page, "automation-workshop", "锁定态")
    point = building_click_point(game_page, "automation-workshop")
    game_page.mouse.click(point["x"], point["y"])
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details.get_by_role("heading", name="自动化工坊", exact=True)).to_be_visible()
    expect(details).to_contain_text("完成管线铸厂试炼后开放")

    def complete_mainline(archive: dict) -> None:
        for level_id in ALL_MAINLINE:
            archive["levels"][level_id] = completed(1)

    seed_archive(game_page, game_url, complete_mainline)
    expect(game_page.locator(".zg-node")).to_have_count(12)
    for level_id in ALL_MAINLINE + ("automation-workshop", ARCHIVE_ID):
        assert_projected_label_is_operable(game_page, level_id, "全通后")
    expect(game_page.locator(f"[data-level-id='{ARCHIVE_ID}']")).to_have_attribute("data-state", "available")
    point = building_click_point(game_page, ARCHIVE_ID)
    game_page.mouse.click(point["x"], point["y"])
    expect(details.get_by_role("heading", name="旧世界档案", exact=True)).to_be_visible()
    expect(details).to_contain_text("隐藏档案 · 已开放")
    assert_detail_panel_does_not_cover(game_page, ARCHIVE_ID)


def test_building_outline_mirrors_states_and_badges(game_page: Page, game_url: str) -> None:
    """锁定 / 可进入 / 已完成 / 精通四种进度状态与完美、补星、裂隙三种徽记在标签与建筑轮廓环上同步呈现（选中态见键盘用例）。"""
    def decorate(archive: dict) -> None:
        archive["levels"]["terminal-rift"] = completed(3, perfect=True, rift={"completed": True, "completions": 1, "attempts": 1, "bestCorrect": 10, "settledAttempts": [], "lastQuestionOrder": []})
        archive["levels"]["zero-gate"] = completed(2, starBoosted=True, displayStars=3)
        archive["levels"]["core-district"] = completed(1)

    seed_archive(game_page, game_url, decorate)
    expected = {
        "terminal-rift": ("mastered", "perfect,rift"),
        "zero-gate": ("mastered", "starboost"),
        "core-district": ("completed", ""),
        "data-repair": ("available", ""),
        "pipeline-foundry": ("locked", ""),
    }
    for level_id, (state, badges) in expected.items():
        label = game_page.locator(f"[data-level-id='{level_id}']")
        ring = ring_polygon(game_page, level_id)
        expect(label).to_have_attribute("data-state", state)
        expect(ring).to_have_attribute("data-state", state)
        expect(ring).to_have_attribute("data-badges", badges)
    expect(game_page.locator("[data-level-id='terminal-rift'] .zg-starboost-perfect")).to_have_text("完美通关")
    expect(game_page.locator("[data-level-id='zero-gate'] .zg-starboost-badge")).to_have_text("道具补星")
    expect(game_page.locator("[data-level-id='terminal-rift'] .zg-rift-node-badge")).to_have_text("裂隙徽记")
    game_page.locator("[data-level-id='terminal-rift']").click()
    game_page.screenshot(path="test-results/t02-states-badges-1366.png", full_page=True)


def test_stardust_egg_is_projected_into_the_sky_and_reachable(game_page: Page, game_url: str) -> None:
    """星尘彩蛋投影到数据维修带右侧的空中：有投影锚点、不压任何标签、可点击、键盘可达。"""
    open_projected_map(game_url=game_url, page=game_page)
    egg = game_page.get_by_role("button", name="微弱的星尘光点", exact=True)
    expect(egg).to_have_attribute("data-anchor-x", re.compile(r"^-?\d"))
    egg.click(trial=True)
    box = egg.bounding_box()
    repair = landmark_geometry(game_page, "data-repair")
    assert repair["anchor"] is not None
    assert box["x"] > repair["anchor"]["x"] + box["width"], "星尘应在数据维修带右侧的空中"
    for level_id in VISIBLE_WHEN_FRESH:
        assert not overlaps(box, game_page.locator(f"[data-level-id='{level_id}']").bounding_box()), f"星尘与 {level_id} 的标签重叠"
    egg.focus()
    game_page.keyboard.press("Enter")
    dialog = game_page.get_by_role("dialog", name="星尘秘闻", exact=True)
    expect(dialog).to_be_visible()
    game_page.get_by_role("button", name="稍后再看", exact=True).click()


def overlaps(a: dict, b: dict) -> bool:
    return (
        a["x"] < b["x"] + b["width"] and b["x"] < a["x"] + a["width"]
        and a["y"] < b["y"] + b["height"] and b["y"] < a["y"] + a["height"]
    )


# 在页面内逐帧采样（约 120 帧）：每帧同时记下即时锚点与标签实际位置，用来核对视差延迟；锚点换算复用 conftest 的同一段 JS。
SAMPLE_PROJECTION = f"""
(() => {{
  window.__samples = [];
  const anchorOf = {PROJECTED_ANCHOR_JS.strip()};
  const sample = () => {{
    const node = document.querySelector("[data-level-id='terminal-rift']");
    const anchor = node && anchorOf(node);
    if (anchor) {{
      const box = node.getBoundingClientRect();
      window.__samples.push({{ t: performance.now(), ax: anchor.x, ay: anchor.y, lx: box.x + box.width / 2, ly: box.y + box.height }});
    }}
    if (window.__samples.length < 120) requestAnimationFrame(sample);
  }};
  requestAnimationFrame(sample);
}})();
"""


def test_labels_follow_a_camera_shake_with_a_parallax_delay(game_page: Page, game_url: str) -> None:
    """镜头冲击时标签跟随投影移动但不与即时锚点同步（约 50ms 视差延迟），镜头停稳后重新贴合。"""
    game_page.add_init_script(
        """
        try {
          localStorage.setItem("zhiyu-watch:archive:v1", JSON.stringify({
            version: 1, levelId: "terminal-rift", onboarding: { done: true, step: 3 },
            anomaly: { active: { id: "anm-1-cache", kind: "cache", levelId: "zero-gate", source: "trial", seed: 7, reward: { type: "coins", amount: 20 } }, completed: [], counter: 1 }
          }));
        } catch (error) {}
        """
    )
    game_page.goto(game_url)
    game_page.wait_for_load_state("networkidle")
    game_page.evaluate(SAMPLE_PROJECTION)
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    game_page.wait_for_function("window.__samples.length >= 120")
    samples = game_page.evaluate("window.__samples")
    assert len(samples) >= 30, "采样期间标签没有出现"
    # 无头软件渲染下动画帧只有每秒几帧，镜头冲击（420ms）只落在少数几帧上：不比阈值，比结构关系。
    # ① 跟随：标签随投影移动过；② 延迟：运动中某帧的标签位置等于某一更早帧的锚点，却不等于当前锚点；
    # ③ 贴合：镜头停稳后标签与即时锚点重合。
    sway_x = max(sample["lx"] for sample in samples) - min(sample["lx"] for sample in samples)
    sway_y = max(sample["ly"] for sample in samples) - min(sample["ly"] for sample in samples)
    assert sway_x > 1.0 or sway_y > 1.0, f"镜头冲击时标签没有跟随投影移动（x {sway_x:.1f}px，y {sway_y:.1f}px）"

    def drift(sample: dict) -> float:
        return max(abs(sample["lx"] - sample["ax"]), abs(sample["ly"] - sample["ay"]))

    moving = [sample for sample in samples if drift(sample) > 1.0]
    assert moving, "镜头移动时标签与即时投影完全同步，没有视差延迟"
    lagged = [
        sample for sample in moving
        if any(other["t"] < sample["t"] and abs(sample["lx"] - other["ax"]) <= 0.6 and abs(sample["ly"] - other["ay"]) <= 0.6 for other in samples)
    ]
    assert lagged, "运动中的标签位置应等于某一更早帧的投影锚点（延迟采样），而不是任意值"
    assert drift(samples[-1]) <= 0.6 and drift(samples[-2]) <= 0.6, "镜头停稳后标签没有重新贴合建筑"
    entry = game_page.locator(".zg-anomaly-entry")
    expect(entry).to_have_attribute("data-anchor-x", re.compile(r"^-?\d"))
    anchor_of = {"x": float(entry.get_attribute("data-anchor-x")), "y": float(entry.get_attribute("data-anchor-y"))}
    gate = game_page.locator("[data-level-id='zero-gate']")
    label_anchor = {"x": float(gate.get_attribute("data-anchor-x")), "y": float(gate.get_attribute("data-anchor-y"))}
    assert abs(anchor_of["x"] - label_anchor["x"]) <= 2 and anchor_of["y"] > label_anchor["y"], "异常入口应投影在同一浮岛的正下方"


def assert_hanging_below_island(geometry: dict, moment: str) -> None:
    """异常入口以 data-project-place="below" 贴附：盒子的顶边中点落在浮岛底部的投影锚点上（允许 3px 取整误差）。"""
    box, anchor = geometry["label"], geometry["anchor"]
    assert anchor is not None, f"{moment}：异常入口没有投影锚点"
    assert abs(box["x"] + box["width"] / 2 - anchor["x"]) <= 3, f"{moment}：异常入口水平偏离浮岛竖轴 {box['x'] + box['width'] / 2:.1f} ≠ {anchor['x']:.1f}"
    assert abs(box["y"] - anchor["y"]) <= 3, f"{moment}：异常入口没有贴在浮岛之下 {box['y']:.1f} ≠ {anchor['y']:.1f}"


def test_anomaly_entry_keeps_its_projected_position_under_hover_and_press(game_page: Page, game_url: str) -> None:
    """异常信号入口是投影元素：描边按钮重置里的 position / transform 不作用于它——静止、悬停、按压时
    getComputedStyle 的 position 始终是 absolute、transform 始终是投影矩阵，盒子始终挂在浮岛之下；
    悬停后按下松开仍进入异常信号（此前悬停会把入口甩回地图左上角并在两处间每帧振荡，鼠标点不中）。"""
    def spawn_anomaly(archive: dict) -> None:
        archive["anomaly"] = {
            "active": {"id": "anm-1-cache", "kind": "cache", "levelId": "zero-gate", "source": "trial", "seed": 7, "reward": {"type": "coins", "amount": 20}},
            "completed": [], "counter": 1,
        }

    seed_archive(game_page, game_url, spawn_anomaly)
    entry = game_page.locator(".zg-anomaly-entry")
    expect(entry).to_have_attribute("data-anchor-x", re.compile(r"^-?\d"))
    style = "el => ({ position: getComputedStyle(el).position, transform: getComputedStyle(el).transform })"
    rest = entry.evaluate(style)
    assert_hanging_below_island(projected_geometry(game_page, entry), "静止")
    assert rest["position"] == "absolute", f"静止：异常入口的 position 是 {rest['position']}，投影元素必须保持 absolute"
    assert rest["transform"] != "none", "静止：异常入口没有投影 transform"

    box = entry.bounding_box()
    assert box is not None
    game_page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    game_page.wait_for_function("document.querySelector('.zg-anomaly-entry').matches(':hover')")
    assert entry.evaluate(style) == rest, "悬停改写了异常入口的 position / transform"
    assert_hanging_below_island(projected_geometry(game_page, entry), "悬停")

    game_page.mouse.down()
    assert entry.evaluate(style) == rest, "按压改写了异常入口的 position / transform"
    assert_hanging_below_island(projected_geometry(game_page, entry), "按压")
    game_page.mouse.up()
    expect(game_page.get_by_role("region", name="异常信号", exact=True)).to_be_visible()
