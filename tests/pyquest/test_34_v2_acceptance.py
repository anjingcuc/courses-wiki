"""T34 · v2 收口验收（#84，GDD §20 ⑮；集成分支 #65–#83 落地后的最后一刀）

A 部分（证据，验证即记录）：
  A1  三视口（1366×768 / 1920×1080 / 390×844）全屏截图：主菜单、地图细节、地图总览、关卡面板、课程旅程（停在原生演示
      节拍）、全窗口课件模式、试炼、结算、裂隙、集市、实验室枢纽、原生实验场景、荣耀殿堂、冒险档案、设置 —— 每视口 15 张，
      PNG 落 test-results/screenshots/v2-acceptance/<宽>x<高>/（不入库），拼图由 tests/pyquest/contact_sheet.py --prefix v2- --src …/v2
      生成 docs/agents/pyquest-screens/v2-<视口>.webp（≤ 400 KB，索引在合并清单）。每张截图前断言无横向溢出。
  A3  性能实测：1920×1080 高配档（?pq-tier=high）在营地细节 / 总览 / 魔导塔 / 龙巢四个机位采样 PyQuestMap3D.state()
      —— draw call、贴图字节、pixelRatio、道具数、鸟数、fps 写进 test-results/perf/v2-perf.json（fps 只记录不断言；
      预算断言与 test_11 / test_28 / test_33 同口径：draw call < 300、贴图 ≤ 6 MB）。
  A4  无障碍扫描：v2 新增的屏幕（地图总览、含原生演示节拍的旅程、全窗口课件模式、原生实验场景）与原有屏幕一起过
      test_20 的 A11Y_JS（region / dialog / 可访问名称 / 焦点环 / live region）与 test_24 的 CONTRAST_JS（WCAG AA），
      外加三个 Esc 焦点归还（关卡面板 → 节点、课件模式 → 「完整课件」、原生演示「展开」弹层 → 「展开」按钮）。
  A5  禁用文案扫描：v2 新增的资产目录与原生演示脚本 / 样式。

B 部分（lead 在集成期收集的六条后续）：
  B3  结算页小贴士在 390px 不横向溢出（trial.css）。
  B4  节点底垫不是白色圆盘：像素采样底垫顶面，亮度与色相落在石 / 羊皮纸色调（map3d.js 材质色）。
  B5  两种墨色是刻意的两层决定（图标描边 #1f1a17 vs 正文 --pq-ink #2b1d0e），这里只钉住「图标墨对羊皮纸的对比度不输正文墨」。

接缝（seam 1）：构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器里驱动，只断言玩家可见的 UI 与公开的
window.PyQuestMap3D.state() / project() / anchorAt()。期望值不靠被测代码算：预算数字来自 GDD §6，禁用文案来自 AGENTS.md。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import Locator, Page, expect

from test_20_acceptance import (  # noqa: I001 - 同目录模块：复用三道审计的页面内脚本与驱动
    A11Y_JS, FORBIDDEN, GAME, OVERFLOW_JS, everything_done_archive, keyboard_modality, menu, open_panel, region, strip_ticks,
    wait_map_settled, w01_answers,
)
from test_24_components import CONTRAST_JS  # noqa: I001 - 对比度审计脚本（WCAG 2.1 AA）

pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site"
SHOTS = ROOT / "test-results" / "screenshots" / "v2-acceptance"
PERF = ROOT / "test-results" / "perf"
MB = 1024 * 1024

VIEWPORTS = [(1366, 768), (1920, 1080), (390, 844)]
V2_SCREENS = ["01-menu", "02-map-detail", "03-map-overview", "04-level-panel", "05-journey-native", "06-trial", "07-result", "08-rift",
              "09-shop", "10-lab-hub", "11-lab-scene", "12-hall", "13-archive", "14-settings", "15-deck-mode"]


# ---------------------------------------------------------------- 驱动小工具


def load_archive_at(page: Page, pyquest_url: str, archive: dict, query: str = "") -> None:
    """写唯一存储键后带查询串重载，再「继续游戏」进地图（与 test_20 的 load_archive 同路径，多一个 ?pq-tier= 入口）。"""
    page.goto(pyquest_url + query)
    page.wait_for_load_state("networkidle")
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", ["pyquest:archive:v1", archive])
    page.reload()
    page.wait_for_load_state("networkidle")
    menu(page, "继续游戏").click()
    expect(region(page, "地图")).to_be_visible()


def open_journey(page: Page, level: str = "w01") -> Locator:
    panel = open_panel(page, level)
    panel.locator("[data-pq-action='journey']").click()
    journey = page.locator(f"{GAME} section.pq-journey")
    expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    return journey


def jump_to_native_beat(page: Page, journey: Locator, native: str) -> Locator:
    """用旅程顶栏的节拍刻度跳到带 native=<id> 的那一拍，等原生演示就绪；返回 div.pq-native。"""
    index = page.evaluate(
        "([week, native]) => PyQuestJourney.current(PyQuestGame.active).journey.beats.findIndex(b => b.native === native)",
        [journey.get_attribute("data-pq-journey"), native],
    )
    assert index >= 0, f"旅程里没有 native={native} 的节拍"
    journey.locator("[data-pq-journey-tick]").nth(index).click()
    host = journey.locator(f"[data-pq-native='{native}']")
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    return host


def settle(page: Page, timeout: float = 4.0) -> None:
    """等有限的入场动画（屏幕推入 0.35 s、面板滑入、节拍淡入）落定；有循环动画的屏幕等不到就算了。"""
    try:
        page.wait_for_function("() => document.getAnimations().every(a => a.playState !== 'running')", timeout=int(timeout * 1000))
    except Exception:  # noqa: BLE001 - Playwright TimeoutError：屏幕本身有循环动画（旗帜 / 化身 / 水面）
        pass


def dismiss_notices(page: Page) -> None:
    while page.locator(f"{GAME} .pq-notice").count():
        page.locator(f"{GAME} .pq-notice").get_by_role("button", name="知道啦", exact=True).click()
        expect(page.locator(f"{GAME} .pq-notice")).to_have_count(0)


def answer_first_correctly(page: Page) -> Locator:
    """试炼屏：第一题答对（出现「回答正确」反馈），返回试炼 region。"""
    trial = region(page, "试炼")
    trial.locator("[data-pq-question]").first.wait_for(timeout=15_000)
    answers = w01_answers()
    right = answers[trial.locator("[data-pq-question]").text_content().strip()]
    options = trial.locator("button[data-pq-option]")
    texts = [strip_ticks(options.nth(i).locator(".pq-trial__option-text").text_content().strip()) for i in range(options.count())]
    options.nth(texts.index(right)).click()
    expect(trial.locator("[data-pq-feedback]")).to_contain_text("回答正确")
    return trial


def answer_all_and_reach_result(page: Page) -> Locator:
    """从第一题已答对的试炼屏一路答到结算页，等五个节拍全部落定。"""
    section = region(page, "试炼")
    answers = w01_answers()
    while section.locator("[data-pq-action='next']").count():
        section.locator("[data-pq-action='next']").click()
        if section.locator("[data-pq-question]").count() == 0:
            break
        right = answers[section.locator("[data-pq-question]").text_content().strip()]
        options = section.locator("button[data-pq-option]")
        texts = [strip_ticks(options.nth(i).locator(".pq-trial__option-text").text_content().strip()) for i in range(options.count())]
        options.nth(texts.index(right)).click()
    result = region(page, "试炼结算")
    expect(result).to_be_visible()
    expect(result.locator("[data-pq-beat='tip']")).to_have_class(re.compile(r"\bis-in\b"), timeout=15_000)
    return result


def open_rift(page: Page) -> Locator:
    panel = open_panel(page, "w01")
    rift_btn = panel.locator("[data-pq-action='rift']")
    expect(rift_btn).to_be_enabled()
    rift_btn.click()
    rift = region(page, "裂隙")
    expect(rift.locator("[data-pq-action='start']")).to_be_enabled(timeout=15_000)
    return rift


def open_native_lab_scene(page: Page) -> Locator:
    page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="实验室", exact=True).click()
    hub = region(page, "实验室")
    expect(hub).to_be_visible()
    return hub


def enter_rag_scene(page: Page) -> Locator:
    region(page, "实验室").get_by_role("button", name="进入魔导工坊", exact=True).click()
    lab = region(page, "魔导工坊")
    lab.locator("[data-pq-scene='m5-rag-retrieval']").get_by_role("button", name=re.compile(r"^(开始|继续|再做一次)$")).click()
    scene = region(page, "RAG 检索台")
    expect(scene.locator("[data-pq-challenge] [data-pq-native='rag-retrieval']")).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    return scene


def leave_scene_to_map(page: Page, scene: Locator) -> None:
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    region(page, "魔导工坊").get_by_role("button", name="返回地图", exact=True).click()
    expect(region(page, "地图")).to_be_visible()
    wait_map_settled(page)


# ---------------------------------------------------------------- B3：结算页小贴士 390px 不横向溢出


def test_result_tip_stacks_under_its_title_and_stays_inside_the_narrow_screen(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：结算页「课堂小贴士」正文排在标题下方（不是被挤到标题右侧），其盒子完整落在屏幕宿主内，宿主无横向滚动。
    回归：窄屏的 .pq-result__beat 允许 flex-wrap，纵向排布的小贴士按高度折成两列，正文按自身最大宽度铺开、撑出宿主 53px。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    load_archive_at(pyquest_page, pyquest_url, everything_done_archive())
    open_panel(pyquest_page, "w01").locator("[data-pq-action='trial']").click()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    answer_first_correctly(pyquest_page)
    result = answer_all_and_reach_result(pyquest_page)
    tip = result.locator("[data-pq-beat='tip']")
    expect(tip.locator(".pq-result__tip-text")).not_to_be_empty(timeout=15_000)  # 小贴士异步填充（旅程 JSON 取回后）
    boxes = pyquest_page.evaluate(
        """() => {
      const root = document.querySelector('[data-pyquest-game]');
      const box = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; };
      const host = root.querySelector('section.pq-result');
      return { host: box(host), hostScroll: [host.scrollWidth, host.clientWidth], tip: box(root.querySelector('.pq-result__tip')),
               title: box(root.querySelector('.pq-result__tip-title')), text: box(root.querySelector('.pq-result__tip-text')) };
    }"""
    )
    assert boxes["text"]["top"] >= boxes["title"]["bottom"] - 1, f"正文在标题下方：{boxes}"
    assert boxes["text"]["right"] <= boxes["host"]["right"] + 1 and boxes["text"]["left"] >= boxes["host"]["left"] - 1, f"正文落在屏幕内：{boxes}"
    assert boxes["text"]["right"] <= boxes["tip"]["right"] + 1, f"正文不撑出小贴士卡：{boxes}"
    assert boxes["hostScroll"][0] <= boxes["hostScroll"][1] + 1, f"结算屏无横向滚动：{boxes}"

# ---------------------------------------------------------------- B4：节点底垫是石 / 羊皮纸色的旗石，不是白色圆盘

PAD_PIXELS_JS = """() => new Promise(resolve => {
  // 在 map3d 渲染循环的同一帧里读回画布像素：requestAnimationFrame 按注册顺序执行，渲染器的回调先跑、这里后跑，
  // 所以读到的是刚画好的一帧（WebGL 默认不清空前一刻的绘图缓冲，跨帧读会是 0）。
  const canvas = document.querySelector('[data-pyquest-game] .pq-map canvas.pq-map__canvas');
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  const level = PyQuestCampaign.levelById('w02');
  const a = PyQuestMap3D.anchorAt(level.coordinate[0], level.coordinate[1]);
  requestAnimationFrame(() => {
    const out = [];
    for (const [dx, dy] of [[0, 0], [6, 0], [-6, 0], [0, 6], [0, -6]]) {
      const c = PyQuestMap3D.project({ x: a.x, y: a.y + 8, z: a.z }); // +8 = 底垫顶面（八角石座 8 单位高）
      const p = new Uint8Array(4);
      gl.readPixels(Math.round(c.x + dx), gl.drawingBufferHeight - Math.round(c.y + dy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p);
      out.push([p[0], p[1], p[2]]);
    }
    resolve({ canvas: [gl.drawingBufferWidth, gl.drawingBufferHeight], samples: out });
  });
})"""


def relative_luminance(rgb: list[int]) -> float:
    def channel(v: int) -> float:
        c = v / 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])


def test_node_pads_are_warm_flagstones_not_white_discs(pyquest_page: Page, pyquest_url: str) -> None:
    """1920×1080 高配档：镜头落在 W02，读回 W02 节点底垫顶面的 5 个像素——GDD §14 的石 / 羊皮纸色调：相对亮度 < 0.9
    （白 = 1.0；羊皮纸 #f3e7c9 ≈ 0.81），且是暖色（R − B ≥ 15）。回归：顶面 0xd8d2c6 经三段卡通光照的最亮档后纯白 (255,255,255)。"""
    page = pyquest_page
    page.set_viewport_size({"width": 1920, "height": 1080})
    load_archive_at(page, pyquest_url, everything_done_archive(), "?pq-tier=high")
    page.wait_for_function("PyQuestMap3D.active === true && PyQuestMap3D.state().camera && PyQuestMap3D.state().camera.flying === false", timeout=30_000)
    page.evaluate("() => PyQuestMap.focusLevel(PyQuestGame.active, 'w02', { instant: true })")
    page.wait_for_function("() => { const m = document.querySelector('[data-pyquest-game] .pq-map'); return !m.hasAttribute('data-pq-anim') && PyQuestMap3D.state().camera.flying === false; }", timeout=15_000)
    page.wait_for_function("PyQuestMap3D.state().textures.detail && PyQuestMap3D.state().textures.detail.mix >= 1", timeout=20_000)
    page.wait_for_timeout(400)
    shot = page.evaluate(PAD_PIXELS_JS)
    assert shot["canvas"][0] > 0 and all(p != [0, 0, 0] for p in shot["samples"]), f"读到了像素（不是清空的缓冲）：{shot}"
    median = [sorted(p[i] for p in shot["samples"])[2] for i in range(3)]
    lum = relative_luminance(median)
    print(f"\npad pixels: median={median} luminance={lum:.3f} samples={shot['samples']}")
    assert lum < 0.9, f"底垫顶面不是白色圆盘：{median} 亮度 {lum:.2f}"
    assert median[0] - median[2] >= 15, f"底垫顶面是暖色石 / 羊皮纸调：{median}"

# ---------------------------------------------------------------- A1：三视口全屏截图（15 屏）


def shot_at(page: Page, out: Path, name: str) -> None:
    settle(page, 2.5)
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), f"{name} 横向溢出"
    page.screenshot(path=str(out / f"{name}.png"))


def open_deck_mode(page: Page, journey: Locator) -> Locator:
    journey.get_by_role("button", name="完整课件", exact=True).first.click()
    deck = page.locator(f"{GAME} [data-pq-deck-mode]")
    expect(deck).to_be_visible()
    expect(page.frame_locator(f"{GAME} [data-pq-deck-mode] iframe.pq-deck__frame").locator("style[data-pq-skin]")).to_have_count(1, timeout=15_000)
    expect(deck).not_to_have_class(re.compile(r"\bis-entering\b"), timeout=5_000)  # 入场推入落定再截（不是半透明的中途态）
    return deck


@pytest.mark.parametrize(("width", "height"), VIEWPORTS)
def test_v2_screenshots_cover_every_screen_in_three_viewports(pyquest_page: Page, pyquest_url: str, width: int, height: int) -> None:
    """GDD §19（v2 口径）：1366×768 / 1920×1080 / 390×844 各截 15 屏——主菜单、设置、冒险档案、荣耀殿堂、集市、地图细节、地图总览、
    关卡面板、课程旅程（停在原生解释器节拍）、全窗口课件模式、试炼、结算、裂隙、实验室枢纽、原生 RAG 实验场景；
    每屏无横向溢出、无控制台错误（夹具兜底）。PNG 落 test-results/screenshots/v2-acceptance/<宽>x<高>/，拼图见合并清单索引。"""
    pyquest_page.set_viewport_size({"width": width, "height": height})
    page = pyquest_page
    out = SHOTS / f"{width}x{height}"
    if out.exists():
        for stale in out.glob("*.png"):
            stale.unlink()
    out.mkdir(parents=True, exist_ok=True)
    shot = lambda name: shot_at(page, out, name)  # noqa: E731 - 本地别名，读起来就是「截一张」

    load_archive_at(page, pyquest_url, everything_done_archive())  # 全解锁档案：总览 / 裂隙 / 实验室 / 课件模式都可达
    region(page, "地图").get_by_role("button", name="返回主菜单", exact=True).click()
    expect(region(page, "主菜单")).to_be_visible()
    shot("01-menu")
    menu(page, "设置").click()
    expect(region(page, "设置")).to_be_visible()
    shot("14-settings")
    region(page, "设置").get_by_role("button", name="完成", exact=True).click()
    menu(page, "冒险档案").click()
    expect(region(page, "冒险档案")).to_be_visible()
    shot("13-archive")
    region(page, "冒险档案").get_by_role("button", name="返回主菜单", exact=True).click()
    menu(page, "荣耀殿堂").click()
    expect(region(page, "荣耀殿堂")).to_be_visible()
    shot("12-hall")
    region(page, "荣耀殿堂").get_by_role("button", name="返回主菜单", exact=True).click()
    menu(page, "集市").click()
    expect(region(page, "集市")).to_be_visible()
    shot("09-shop")
    region(page, "集市").get_by_role("button", name="返回主菜单", exact=True).click()

    menu(page, "继续游戏").click()
    expect(region(page, "地图")).to_be_visible()
    wait_map_settled(page)
    shot("02-map-detail")
    overview = region(page, "地图").get_by_role("button", name="总览", exact=True)
    overview.click()
    wait_map_settled(page)
    expect(overview).to_have_attribute("aria-pressed", "true")
    shot("03-map-overview")
    overview.click()
    wait_map_settled(page)
    expect(overview).to_have_attribute("aria-pressed", "false")

    panel = open_panel(page, "w01")
    shot("04-level-panel")
    panel.locator("[data-pq-action='journey']").click()
    journey = page.locator(f"{GAME} section.pq-journey")
    expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    jump_to_native_beat(page, journey, "interpreter-pipeline")  # #84：W01 的解释器演示节拍是原生演示
    shot("05-journey-native")
    deck = open_deck_mode(page, journey)
    shot("15-deck-mode")
    page.locator(f"{GAME} [data-pq-deck-return]").click()
    expect(deck).to_have_count(0)
    expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    journey.locator("[data-pq-journey-back]").click()
    expect(region(page, "地图")).to_be_visible()

    panel = open_panel(page, "w01")
    panel.locator("[data-pq-action='trial']").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    answer_first_correctly(page)
    shot("06-trial")
    result = answer_all_and_reach_result(page)
    expect(result.locator(".pq-result__tip-text")).not_to_be_empty(timeout=15_000)  # 小贴士异步填充后再截
    shot("07-result")
    result.get_by_role("button", name="返回地图", exact=True).click()
    expect(region(page, "地图")).to_be_visible()
    dismiss_notices(page)

    rift = open_rift(page)
    shot("08-rift")
    rift.get_by_role("button", name="返回", exact=True).click()
    expect(region(page, "地图")).to_be_visible()

    open_native_lab_scene(page)
    shot("10-lab-hub")
    scene = enter_rag_scene(page)
    scene.locator("[data-pq-rag-ask]").click()
    expect(scene.locator("[data-pq-rag]")).to_have_attribute("data-pq-rag-state", "done", timeout=15_000)
    shot("11-lab-scene")
    leave_scene_to_map(page, scene)

    assert sorted(p.name for p in out.glob("*.png")) == [f"{name}.png" for name in V2_SCREENS], "\n".join(p.name for p in out.glob("*.png"))


# ---------------------------------------------------------------- A3：性能实测（1920×1080 高配档）


PERF_READY = "PyQuestMap3D.active === true && PyQuestMap3D.state().textures.detail && PyQuestMap3D.state().textures.detail.mix >= 1 && PyQuestMap3D.state().sky.texture.status === 'painted'"


def test_perf_measurements_at_1080p_high_tier_stay_within_gdd_budget(pyquest_page: Page, pyquest_url: str) -> None:
    """1920×1080 高配档（?pq-tier=high）、手绘材质与云层到位后，在营地细节 / 总览 / 魔导塔 / 龙巢四个机位各采样一次
    PyQuestMap3D.state()：draw call < 300、贴图显存 ≤ 6 MB（GDD §6 预算，断言）；pixelRatio、道具数、鸟数、fps 只记录——
    写进 test-results/perf/v2-perf.json 供合并清单「v2 性能实测」引用（CI 机器的 fps 不等同于集成显卡）。"""
    page = pyquest_page
    page.set_viewport_size({"width": 1920, "height": 1080})
    load_archive_at(page, pyquest_url, everything_done_archive(), "?pq-tier=high")
    page.wait_for_function(PERF_READY, timeout=30_000)
    PERF.mkdir(parents=True, exist_ok=True)
    report: dict[str, dict] = {}

    def sample(label: str, level: str | None = None) -> dict:
        if level:
            page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id)", level)
        wait_map_settled(page)
        page.wait_for_function("PyQuestMap3D.state().camera.flying === false", timeout=15_000)
        if label in ("spire", "lair"):  # 地区光色过渡落定再采
            page.wait_for_function("region => { const l = PyQuestMap3D.state().light; return l.region === region && l.tint.every((v, i) => Math.abs(v - l.target[i]) < 0.03); }", arg=label, timeout=5_000)
        page.wait_for_timeout(900)  # fps 以 0.5 s 窗口滚动统计：镜头静止后再读才是该机位的数字
        s = page.evaluate("PyQuestMap3D.state()")
        assert s["tier"]["name"] == "high" and s["tier"]["shadowMap"] == 2048, s["tier"]
        assert s["drawCalls"] < 300, f"{label}: draw call {s['drawCalls']} 超预算"
        assert s["textures"]["bytes"] <= 6 * MB, f"{label}: 贴图 {s['textures']['bytes'] / MB:.2f} MB 超预算"
        page.screenshot(path=str(PERF / f"v2-perf-{label}-1920x1080.png"))
        report[label] = {
            "drawCalls": s["drawCalls"], "textureMB": round(s["textures"]["bytes"] / MB, 2), "textures": s["textures"]["count"],
            "detailTextures": s["textures"]["detail"]["status"], "sky": f"{s['sky']['texture']['status']} {s['sky']['texture']['size'][0]}x{s['sky']['texture']['size'][1]}",
            "canvas": f"{s['canvas']['width']}x{s['canvas']['height']} (css {s['canvas']['cssWidth']}x{s['canvas']['cssHeight']})", "pixelRatio": s["canvas"]["pixelRatio"],
            "shadowMap": s["tier"]["shadowMap"], "tier": s["tier"]["name"],
            "props": s["props"]["total"], "sharedProps": s["props"]["shared"], "landmarks": s["props"]["landmarks"], "pads": s["props"]["pads"],
            "birds": s["life"]["birds"]["count"], "light": s["light"]["region"], "fps": round(s["fps"], 1),
        }
        return s

    sample("detail", "w01")
    assert report["detail"]["light"] == "camp"
    page.get_by_role("button", name="总览", exact=True).click()
    sample("overview")
    sample("spire", "w09")  # 真实透视下近端放大：落在 W11 时塔身出画，改落塔的邻居 W09
    assert report["spire"]["light"] == "spire"
    sample("lair", "w14")
    assert report["lair"]["light"] == "lair"

    # 首屏时间（GDD §6「首屏 < 3 s」，合并清单 §6 记录）：本机 headless Chromium、本地静态服务——
    # (a) 导航开始 → 第一帧地形（state().firstFrameMs，performance.now() 原点 = 导航开始，含测试自己的重载 / 等网络空闲）；
    # (b) 回主菜单再「继续游戏」→ 第一帧地形（玩家点开地图到看见大陆的等待，更接近真实首屏）。
    # 只记录不断言：机器与网络都是本地开发环境，不代表用户的加载时间。
    s_first = page.evaluate("PyQuestMap3D.state().firstFrameMs")
    page.evaluate("PyQuestGame.active.showMenu()")
    page.wait_for_function("PyQuestMap3D.active === false")
    t_click = page.evaluate("performance.now()")
    menu(page, "继续游戏").click()
    page.wait_for_function("PyQuestMap3D.active === true && PyQuestMap3D.state().firstFrameMs !== null")
    first_frame = page.evaluate("PyQuestMap3D.state().firstFrameMs")
    report["firstScreen"] = {
        "navigationStartToFirstTerrainFrameMs": s_first,
        "continueClickToFirstTerrainFrameMs": round(first_frame - t_click),
        "note": "local headless Chromium on software raster; recorded only (GDD §6 首屏 < 3 s 待真机验收)",
    }
    (PERF / "v2-perf.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print("\nperf:", json.dumps(report, ensure_ascii=False))


# ---------------------------------------------------------------- A4：无障碍扫描（v2 全部屏幕）


def visit_v2_screens(page: Page, check) -> dict:
    """走遍 v2 的全部屏幕，每屏调用 check(name) 收集结果；附加观测记录三处 Esc 的焦点归还。"""
    out: dict = {}
    extras: dict = {}

    def at(name: str) -> None:
        settle(page, 2.0)
        out[name] = check(name)

    def remember(locator: Locator) -> None:
        locator.evaluate("el => { window.__pqTrigger = el; }")

    def focus_back() -> bool:
        return page.evaluate("document.activeElement === window.__pqTrigger")

    page.evaluate("PyQuestGame.active.showMenu()")
    expect(region(page, "主菜单")).to_be_visible()
    at("menu")
    menu(page, "设置").click()
    expect(region(page, "设置")).to_be_visible()
    at("settings")
    region(page, "设置").get_by_role("button", name="完成", exact=True).click()
    menu(page, "冒险档案").click()
    at("archive")
    region(page, "冒险档案").get_by_role("button", name="返回主菜单", exact=True).click()
    menu(page, "荣耀殿堂").click()
    at("hall")
    region(page, "荣耀殿堂").get_by_role("button", name="返回主菜单", exact=True).click()
    menu(page, "集市").click()
    at("shop")
    region(page, "集市").get_by_role("button", name="返回主菜单", exact=True).click()

    menu(page, "继续游戏").click()
    expect(region(page, "地图")).to_be_visible()
    wait_map_settled(page)
    at("map")
    overview = region(page, "地图").get_by_role("button", name="总览", exact=True)
    overview.click()
    wait_map_settled(page)
    at("map overview")  # v2 新屏：节点收成徽章，16 个都要有可访问名称
    assert page.locator(f"{GAME} .pq-node").count() == 16
    overview.click()
    wait_map_settled(page)

    node = page.locator(f"{GAME} .pq-node[data-pq-level='w01']")
    remember(node)
    panel = open_panel(page)
    at("level panel")
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    extras["panel_focus_restored"] = focus_back()

    panel = open_panel(page)
    panel.locator("[data-pq-action='journey']").click()
    journey = page.locator(f"{GAME} section.pq-journey")
    expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    host = jump_to_native_beat(page, journey, "interpreter-pipeline")  # v2 新屏：原生演示节拍
    at("journey native beat")
    expand = host.locator(".pq-native__bar").get_by_role("button", name=re.compile(r"^展开"))
    remember(expand)
    expand.click()
    dialog = page.get_by_role("dialog", name=re.compile("^展开"))
    expect(dialog).to_be_visible()
    expect(dialog.locator("[data-pq-native='interpreter-pipeline']")).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    at("native expand dialog")
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    extras["native_expand_focus_restored"] = focus_back()

    deck_btn = journey.get_by_role("button", name="完整课件", exact=True).first
    remember(deck_btn)
    deck = open_deck_mode(page, journey)
    at("deck mode")
    page.locator(f"{GAME} [data-pq-deck-return]").click()
    expect(deck).to_have_count(0)
    extras["deck_focus_restored"] = page.evaluate("() => !!document.activeElement && document.activeElement.matches('[data-pq-journey-deck]')")
    journey.locator("[data-pq-journey-back]").click()
    expect(region(page, "地图")).to_be_visible()

    panel = open_panel(page)
    panel.locator("[data-pq-action='trial']").click()
    answer_first_correctly(page)
    at("trial")
    result = answer_all_and_reach_result(page)
    expect(result.locator(".pq-result__tip-text")).not_to_be_empty(timeout=15_000)
    at("result")
    result.get_by_role("button", name="返回地图", exact=True).click()
    dismiss_notices(page)

    rift = open_rift(page)
    at("rift")
    rift.get_by_role("button", name="返回", exact=True).click()

    open_native_lab_scene(page)
    at("lab hub")
    scene = enter_rag_scene(page)
    at("native lab scene")  # v2 新屏：原生 RAG 实验场景
    scene.locator("[data-pq-rag-ask]").click()
    expect(scene.locator("[data-pq-rag]")).to_have_attribute("data-pq-rag-state", "done", timeout=15_000)
    at("native lab scene done")
    leave_scene_to_map(page, scene)
    return out, extras


A11Y_JS_V2 = A11Y_JS.replace("return issues.slice(0, 16);", "return issues.slice(0, 24);")


def a11y_check(page: Page) -> dict:
    keyboard_modality(page)
    return {"a11y": page.evaluate(A11Y_JS_V2), "contrast": page.evaluate(CONTRAST_JS), "overflow": page.evaluate(OVERFLOW_JS)}


@pytest.mark.parametrize(("width", "height"), [(1366, 768), (390, 844)])
def test_a11y_sweep_over_every_v2_screen(pyquest_page: Page, pyquest_url: str, width: int, height: int) -> None:
    """无障碍扫描（宽屏 1366×768 与窄屏 390×844）：v2 的 20 个屏幕状态逐一过——每个 section.pq-screen 是 role=region + aria-label；
    弹窗 role=dialog + aria-modal + 可读标题；可用控件都有可访问名称；键盘模态下焦点环可见；反馈区是 status / alert live region；
    标题栏金币 aria-live；可见文本对实际底色 ≥ WCAG 2.1 AA（正文 4.5:1，大字 3:1）；可用控件不横向溢出。
    三处 Esc 焦点归还：关卡面板 → 节点、原生演示「展开」弹层 → 「展开」按钮、课件模式 → 「完整课件」按钮。"""
    pyquest_page.set_viewport_size({"width": width, "height": height})
    load_archive_at(pyquest_page, pyquest_url, everything_done_archive())
    results, extras = visit_v2_screens(pyquest_page, lambda name: a11y_check(pyquest_page))
    bad = {name: r for name, r in results.items() if r["a11y"] or r["contrast"] or r["overflow"]["overflow"] > 0 or r["overflow"]["body"] > 0 or r["overflow"]["clipped"]}
    assert not bad, json.dumps(bad, ensure_ascii=False, indent=1)
    assert extras == {"panel_focus_restored": True, "native_expand_focus_restored": True, "deck_focus_restored": True}, extras


# ---------------------------------------------------------------- A5：禁用文案扫描（v2 资产与原生演示）


# 禁用文案（AGENTS.md「内容原则」：课程安排由教师线下口述）：test_20 的三条 + t37 补的四条——原生演示的语料曾照搬原件的
# 课堂检测 / 抽问方式（native-rag.js 语料块 #2）。「答辩」单独出现是合法的课程话题（答辩三问 / 项目答辩），只禁「答辩提问」这一考核方式短语
FORBIDDEN_V2 = FORBIDDEN + ("纸面小测", "抽查", "答辩提问", "评分")


def test_no_grading_policy_wording_in_v2_assets_and_native_demos() -> None:
    """v2 新增的资产清单（docs/pyquest/assets/**）、原生演示脚本与样式、动效 / 地图渲染模块、挂载页与构建产物都不出现
    「成绩构成 / 评分比例 / 考核方式」，也不出现「纸面小测 / 抽查 / 答辩提问 / 评分」这类课堂检测与抽问方式的措辞。"""
    paths = [p for p in (ROOT / "docs/pyquest").rglob("*") if p.is_file() and p.suffix in {".json", ".md", ".html", ".svg", ".js", ".css", ".txt"}]
    paths += list((ROOT / "docs/javascripts/pyquest").glob("*.js")) + list((ROOT / "docs/stylesheets/pyquest").glob("*.css"))
    paths += [ROOT / "docs/javascripts/pyquest-loader.js", ROOT / "docs/pyquest.md"]
    paths += [p for p in (SITE / "pyquest").rglob("*") if p.is_file() and p.suffix in {".html", ".json", ".svg", ".js", ".css", ".xml", ".txt"}]
    hits = [f"{path.relative_to(ROOT)}: {word}" for path in paths for word in FORBIDDEN_V2 if word in path.read_text(encoding="utf-8", errors="replace")]
    assert not hits, "\n".join(hits)


# ---------------------------------------------------------------- B5：两种墨色（记录决策，钉住不回退）


def hex_to_rgb(value: str) -> str:
    return "rgb(%d, %d, %d)" % tuple(int(value[i : i + 2], 16) for i in (1, 3, 5))


def test_icon_ink_and_text_ink_both_stay_far_darker_than_parchment() -> None:
    """图标描边 #1f1a17（art.js ICON_INK，refs/README.md §3 从参考图采样）与正文 --pq-ink #2b1d0e（base.css，GDD §14）并存是刻意的：
    PyQuestArt.iconUrl 把图标序列化成脱离 CSS 级联的 data: URL（<img> / CSS 背景图），var() / currentColor 在那里解析不了，
    统一只能靠改 54 枚图标的常量——而 test_26_icons 把 #1f1a17 钉为 GDD/参考图的期望值。这里只钉住并存不造成无障碍回退：
    两种墨对羊皮纸 #f3e7c9 的对比度都 ≥ 7:1（WCAG AAA 正文），且图标墨不比正文墨浅。"""
    from test_24_components import contrast_ratio  # noqa: PLC0415 - 同目录模块

    art = (ROOT / "docs/javascripts/pyquest/art.js").read_text(encoding="utf-8")
    base = (ROOT / "docs/stylesheets/pyquest/base.css").read_text(encoding="utf-8")
    icon_ink = re.search(r'var ICON_INK = "(#[0-9a-f]{6})"', art).group(1)
    text_ink = re.search(r"--pq-ink:\s*(#[0-9a-f]{6})", base).group(1)
    parchment = "rgb(243, 231, 201)"
    icon_ratio, text_ratio = contrast_ratio(hex_to_rgb(icon_ink), parchment), contrast_ratio(hex_to_rgb(text_ink), parchment)
    assert icon_ratio >= 7 and text_ratio >= 7, (icon_ink, icon_ratio, text_ink, text_ratio)
    assert icon_ratio >= text_ratio, f"图标墨 {icon_ink}（{icon_ratio:.1f}）不比正文墨 {text_ink}（{text_ratio:.1f}）浅"
