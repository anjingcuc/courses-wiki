"""T23 · 换肤框架（#71，GDD §7「嵌入演示与换肤」）

通用皮肤模块 PyQuestSkin：同源 iframe 加载后注入 style[data-pq-skin]——游戏调色（.pq-root 的 --pq-*）
覆盖页面自己的设计 token 与硬编码色、字体、按钮/输入样式、隐藏页眉与回链、羊皮纸底色；外层用去边框的
游戏容器（标题 + 地区色 + 展开）包住。嵌入演示（课程旅程 demo 节拍 + 实验室包装场景）与迷你运行场
宿主页全部走同一模块；四个演示原件自 #74 / #82 / #83 / #84 起全部改为原生演示（rag.html / base64.html / objects.html /
interpreter.html——最后一个原是 W01 旅程的嵌入节拍，v2 收口改为 native=interpreter-pipeline，见 test_27_native_rag.py /
test_30_native_base64.py / test_32_native_objects.py / test_29_native_interpreter.py）；演示原件与 pyv2 组件不改一行。

接缝（seam 1）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动，断言玩家可见的 UI——
iframe 文档里的 style[data-pq-skin]、计算后的底色 / 主按钮色落在游戏调色板内、页眉与回链不可见、
外层容器的工具条；每页一张截图到 test-results/screenshots/skin/。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import FrameLocator, Locator, Page, expect


pytestmark = pytest.mark.pyquest

GAME = "[data-pyquest-game]"
FIXTURES = Path(__file__).parent / "fixtures"
GAME_DIR = Path(__file__).resolve().parents[2] / "docs" / "pyquest" / "game"
SHOTS = Path(__file__).resolve().parents[2] / "test-results" / "screenshots" / "skin"

# 游戏调色板（GDD §14 / base.css token）：羊皮纸、墨、日落金、森林绿、营地橙；港口渔村地区色（campaign.js REGIONS.harbor.accent）
PARCHMENT = "rgb(243, 231, 201)"
PAPER = "rgb(251, 244, 227)"
INK = "rgb(43, 29, 14)"
GOLD = "rgb(227, 163, 59)"
FOREST = "rgb(47, 107, 58)"
FAMILY = {PARCHMENT, PAPER, INK, GOLD, FOREST}
HARBOR = "#2b7bbf"
HARBOR_RGB = "rgb(43, 123, 191)"


# ---------------------------------------------------------------- 驱动小工具


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def start_game(page: Page, pyquest_url: str) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def import_fixture_and_continue(page: Page, pyquest_url: str, name: str) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="冒险档案", exact=True).click()
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files(
        {"name": name, "mimeType": "application/json", "buffer": (FIXTURES / name).read_bytes()}
    )
    dialog = page.get_by_role("dialog", name="导入冒险档案", exact=True)
    expect(dialog).to_be_visible()
    page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(page.get_by_role("region", name="冒险档案", exact=True).get_by_role("status")).to_contain_text("导入完成")
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def enter_map(page: Page, pyquest_url: str, fixture: str | None) -> None:
    if fixture:
        import_fixture_and_continue(page, pyquest_url, fixture)
    else:
        start_game(page, pyquest_url)
    page.wait_for_function("selector => !document.querySelector(selector).hasAttribute('data-pq-anim')", arg=f"{GAME} .pq-map")
    page.wait_for_timeout(50)


def open_journey(page: Page, level: str) -> Locator:
    title = page.evaluate("id => PyQuestCampaign.levelById(id).title", level)
    node = page.locator(f"{GAME} .pq-node[data-pq-level='{level}']")
    on_stage = node.evaluate(
        "el => { const r = el.getBoundingClientRect(); const s = document.querySelector('[data-pq-stage]').getBoundingClientRect();"
        " return r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom; }"
    )
    if not on_stage:
        page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id, { instant: true })", level)
    node.click()
    page.locator(f"[data-pq-level-panel='{level}'] [data-pq-action='journey']").click()
    region = page.get_by_role("region", name=f"课程旅程 {level.upper()} · {title}", exact=True)
    expect(region).to_be_visible()
    expect(region).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    return region


def journey(week: str) -> dict:
    return json.loads((GAME_DIR / f"{week}.journey.json").read_text(encoding="utf-8"))


def open_lab_scene(page: Page, lab_id: str, scene_id: str) -> Locator:
    lab_name = page.evaluate("id => PyQuestLabs.byId(id).title", lab_id)
    scene_title = page.evaluate("([lab, scene]) => PyQuestLabs.byId(lab).scenes.find(s => s.id === scene).title", [lab_id, scene_id])
    page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="实验室", exact=True).click()
    page.get_by_role("region", name="实验室", exact=True).get_by_role("button", name="进入" + lab_name, exact=True).click()
    lab = page.get_by_role("region", name=lab_name, exact=True)
    expect(lab).to_be_visible()
    lab.locator(f"[data-pq-scene='{scene_id}']").get_by_role("button", name=re.compile(r"^(开始|继续|再做一次)$")).click()
    scene = page.get_by_role("region", name=scene_title, exact=True)
    expect(scene).to_be_visible()
    return scene


def shot(page: Page, target: Locator, name: str) -> None:
    SHOTS.mkdir(parents=True, exist_ok=True)
    target.screenshot(path=str(SHOTS / f"{name}.png"))


# ---------------------------------------------------------------- 课程旅程 · 嵌入演示


def test_journey_demo_is_skinned_in_a_frameless_game_container(pyquest_page: Page, pyquest_url: str) -> None:
    """W07 旅程的演示节拍（w07-visualization-lab.html?mode=pipeline）：iframe 外面是去边框的游戏容器（工具条：标题 + 地区色 + 展开），
    同源加载后文档里出现 style[data-pq-skin]：页眉（.lab-header）不可见、底色是羊皮纸而不是课件自带的白 / 蓝灰、主按钮用港口地区色
    （不再是课件的蓝色渐变）、正文用游戏字体栈；点击「展开」在宽弹层里再开一份同样换肤的演示，「返回游戏」关闭；全程不发金币。
    （W01 的 interpreter.html 嵌入节拍自 #84 起改为原生演示 interpreter-pipeline；旅程里剩下的嵌入演示只有 W07 的两个实验室页。）"""
    enter_map(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    before = int(pyquest_page.locator(f"{GAME} [data-pq-coin-value]").inner_text())  # 夹具档案自带金币：只断言不变
    region = open_journey(pyquest_page, "w07")
    data = journey("w07")
    index, beat = next((i, b) for i, b in enumerate(data["beats"]) if b["kind"] == "demo" and b.get("src", "").startswith("/python/demos/w07-visualization-lab.html"))
    region.locator("[data-pq-journey-tick]").nth(index).click()
    article = region.locator(f"[data-pq-beat='{beat['id']}']")
    host = article.locator("[data-pq-skin-host='demo']")
    expect(host).to_be_visible()
    expect(host).to_have_attribute("data-pq-skin-page", "w07-visualization-lab.html")
    frame_el = host.locator("iframe.pq-beat__frame")
    expect(frame_el).to_have_attribute("src", re.compile(r"/python/demos/w07-visualization-lab\.html\?mode=pipeline$"))
    expect(frame_el).to_have_attribute("allowfullscreen", "")

    # 工具条：标题、地区色（港口渔村 #2b7bbf）、「展开」
    bar = host.locator(".pq-skin__bar")
    expect(bar.locator(".pq-skin__title")).to_have_text(beat["title"])
    assert host.evaluate("el => getComputedStyle(el).getPropertyValue('--pq-accent').trim()") == HARBOR, "地区色从 section 的 --pq-accent 继承"
    expand = bar.get_by_role("button", name=re.compile(r"^展开"))
    expect(expand).to_have_attribute("aria-haspopup", "dialog")

    frame = pyquest_page.frame_locator(f"{GAME} [data-pq-skin-host='demo'] iframe")
    frame.locator("style[data-pq-skin]").wait_for(state="attached", timeout=15_000)
    expect(frame.locator(".lab-header").first).to_be_hidden()
    assert frame.locator("body").evaluate("el => getComputedStyle(el).backgroundColor") == PARCHMENT, "底色 = 羊皮纸"
    assert frame.locator("body").evaluate("el => getComputedStyle(el).color") == INK, "正文 = 墨色"
    assert "Noto Sans SC" in (frame.locator("body").evaluate("el => getComputedStyle(el).fontFamily") or ""), "正文用游戏字体栈"
    primary = frame.locator(".btn.primary").first
    primary.wait_for(state="attached")
    expect(primary).to_have_css("background-color", HARBOR_RGB)
    assert "2, 132, 199" not in primary.evaluate("el => getComputedStyle(el).backgroundImage"), "不再是课件的蓝色渐变"
    pyquest_page.wait_for_timeout(800)  # 页面自己的脚本异步渲染（代码高亮 / 图表）落定再截图
    shot(pyquest_page, host, "journey-w07-visualization-lab")

    # 展开：宽弹层里再开一份同样换肤的演示
    expand.click()
    dialog = pyquest_page.get_by_role("dialog", name=re.compile("^展开"))
    expect(dialog).to_be_visible()
    big = dialog.locator("[data-pq-skin-host='demo'] iframe")
    big_frame = pyquest_page.frame_locator(f"{GAME} [data-pq-modal] [data-pq-skin-host='demo'] iframe")
    big_frame.locator("style[data-pq-skin]").wait_for(state="attached", timeout=15_000)
    expect(big).to_have_attribute("src", re.compile(r"/python/demos/w07-visualization-lab\.html\?mode=pipeline$"))
    expect(big_frame.locator(".lab-header").first).to_be_hidden()
    shot(pyquest_page, dialog, "journey-w07-visualization-lab-expanded")
    dialog.get_by_role("button", name="返回游戏", exact=True).click()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(host).to_be_visible(), "展开不替换原位演示"
    assert int(pyquest_page.locator(f"{GAME} [data-pq-coin-value]").inner_text()) == before, "看演示、展开都不发金币"


# ---------------------------------------------------------------- 嵌入演示：旅程 demo 节拍 + 实验室包装场景
# （四个演示原件已全部改为原生演示：rag.html #74、base64.html #82、objects.html #83、interpreter.html #81（W02）+ #84（W01），
#   见 test_27_native_rag.py / test_30_native_base64.py / test_32_native_objects.py / test_29_native_interpreter.py）

# 每页的宿主：旅程（周 + 解锁所需档案）或实验室包装场景（档案 + lab / scene id）
HOSTS = {
    "w07-visualization-lab.html": dict(journey="w07", fixture="archive-w01-w08-done.json"),
    "w07-venv-lab.html": dict(journey="w07", fixture="archive-w01-w08-done.json"),
    "crawler-web-bp.html": dict(lab="lab-m3", scene="m3-selectors", fixture="archive-w01-w08-done.json"),
}
# 每页必须消失的页眉 / 回链，以及一个主控件换肤后应有的计算色（游戏调色板里的已知色；属性名随控件而定）
EXPECT = {
    "w07-visualization-lab.html": dict(hide=[".lab-header"], control=(".btn.primary", "background-color", "rgb(43, 123, 191)")),  # 港口渔村地区色
    "w07-venv-lab.html": dict(hide=[".lab-header"], control=(".btn.primary", "background-color", "rgb(107, 63, 160)")),  # 王城靛
    "crawler-web-bp.html": dict(hide=[".reader-hero", ".reader-back"], control=(".pg-tag", "color", "rgb(43, 123, 191)")),  # 工作台标签 = 地区色
}


def open_demo(page: Page, pyquest_url: str, name: str) -> tuple[Locator, Locator, str]:
    """打开嵌入 name 的宿主屏幕，返回 (皮肤容器, iframe 元素定位, 截图名)。"""
    spec = HOSTS[name]
    enter_map(page, pyquest_url, spec["fixture"])
    if "journey" in spec:
        week = spec["journey"]
        data = journey(week)
        index, beat = next((i, b) for i, b in enumerate(data["beats"]) if b["kind"] == "demo" and b.get("src", "").split("?")[0].endswith(name))  # 原生 demo 节拍没有 src
        region = open_journey(page, week)
        region.locator("[data-pq-journey-tick]").nth(index).click()
        host = region.locator(f"[data-pq-beat='{beat['id']}'] [data-pq-skin-host='demo']")
        return host, host.locator("iframe"), f"journey-{week}-{name.split('.')[0]}"
    scene = open_lab_scene(page, spec["lab"], spec["scene"])
    host = scene.locator("[data-pq-skin-host='demo']")
    return host, host.locator("iframe"), f"lab-{spec['scene']}-{name.split('.')[0]}"


@pytest.mark.parametrize("name", list(HOSTS))
def test_embedded_demo_is_skinned_with_the_game_palette(pyquest_page: Page, pyquest_url: str, name: str) -> None:
    """3 个嵌入演示逐一：皮肤容器（工具条）接替 iframe；iframe 文档里 style[data-pq-skin] 就绪后，页眉与回链
    不可见、底色是羊皮纸（不是页面自带的 #fff / #f8fafc / #f4f7fb）、文字是墨色、主按钮换到游戏调色板
    （W07 两页用地区色 / 王城靛；爬虫页的预设芯片透出羊皮纸）。每页一张截图。"""
    expect_spec = EXPECT[name]
    host, frame_el, shot_name = open_demo(pyquest_page, pyquest_url, name)
    expect(host).to_be_visible()
    expect(host).to_have_attribute("data-pq-skin-page", name)
    expect(host.locator(".pq-skin__bar .pq-skin__title")).not_to_be_empty()
    expect(host.locator(".pq-skin__bar").get_by_role("button", name=re.compile(r"^展开"))).to_be_visible()
    expect(frame_el).to_have_attribute("allowfullscreen", "")
    frame = pyquest_page.frame_locator(f"{GAME} [data-pq-skin-host='demo'][data-pq-skin-page='{name}'] iframe")
    frame.locator("style[data-pq-skin]").wait_for(state="attached", timeout=15_000)
    for selector in expect_spec["hide"]:
        expect(frame.locator(selector).first).to_be_hidden(), f"{selector} 应隐藏"
    assert frame.locator("body").evaluate("el => getComputedStyle(el).backgroundColor") == PARCHMENT, "底色 = 羊皮纸"
    assert frame.locator("body").evaluate("el => getComputedStyle(el).color") == INK, "正文 = 墨色"
    selector, prop, expected = expect_spec["control"]
    control = frame.locator(selector).first
    control.wait_for(state="attached")  # 页面自己的脚本把工作台渲染出来（控件可能被页面自己的模式逻辑隐藏，不要求可见）
    expect(control).to_have_css(prop, expected), f"{selector} 的 {prop} 应落在游戏调色板内"  # 自动重试：穿过页面自带的背景色过渡
    painted = control.evaluate("(el, prop) => getComputedStyle(el)[prop]", prop)
    assert "2, 132, 199" not in painted and "rgb(255, 255, 255)" != painted, "不再是课件的蓝色 / 纯白"
    pyquest_page.wait_for_timeout(800)  # 异步渲染（DOM 树 / 代码高亮 / 3D 场景）落定再截图
    shot(pyquest_page, host, shot_name)


# ---------------------------------------------------------------- 迷你运行场：无框代码面板

DANGER = "rgb(178, 58, 58)"
PARCHMENT_DEEP = "rgb(232, 213, 168)"


def open_playground(pyquest_page: Page, pyquest_url: str) -> tuple[Locator, FrameLocator, dict]:
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01")
    data = journey("w01")
    index, target = next((i, b) for i, b in enumerate(data["beats"]) if b["kind"] == "playground")
    region.locator("[data-pq-journey-tick]").nth(index).click()
    card = region.locator(f"[data-pq-beat='{target['id']}']")
    return card, pyquest_page.frame_locator(f"{GAME} [data-pq-playground-host]"), target


def skinned(host: FrameLocator) -> None:
    host.locator("style[data-pq-skin]").wait_for(state="attached", timeout=15_000)


def test_playground_host_is_a_frameless_skinned_panel_with_a_unified_offline_notice(pyquest_page: Page, pyquest_url: str) -> None:
    """W01 运行场节拍：宿主页 iframe 包在无框皮肤容器里（不建工具条——组件自带标题条）；同源加载后文档里有
    style[data-pq-skin]：底色羊皮纸、textarea 卡纸墨字、字体用游戏字体栈。CDN 被阻断时「运行场需要联网」
    提示是游戏风格的告警条（role=status，危险色描边、不是纯白底）。"""
    pyquest_page.route("**/cdn.jsdelivr.net/**", lambda route: route.abort())
    card, host, target = open_playground(pyquest_page, pyquest_url)
    frame_el = card.locator("iframe[data-pq-playground-host]")
    wrap = frame_el.locator("xpath=..")  # .pq-skin__frame
    expect(wrap.locator("xpath=..")).to_have_attribute("data-pq-skin-host", "playground")
    expect(card.locator("[data-pq-skin-host='playground'] .pq-skin__bar")).to_have_count(0), "运行场不建工具条"
    expect(frame_el).to_be_visible()
    skinned(host)
    expect(host.locator("body")).to_have_attribute("data-pq-playground-state", "offline", timeout=15_000)
    notice = host.locator("[data-pq-playground-notice]")
    expect(notice).to_have_text("运行场需要联网")
    expect(notice).to_have_attribute("role", "status")
    expect(notice).to_be_visible()
    expect(host.locator("body")).to_have_css("background-color", PARCHMENT)
    expect(host.locator("body")).to_have_css("color", INK)
    expect(host.locator(".py-playground textarea")).to_have_css("background-color", PAPER)
    expect(host.locator(".py-playground textarea")).to_have_css("color", INK)
    expect(notice).to_have_css("border-color", DANGER)
    assert notice.evaluate("el => getComputedStyle(el).backgroundColor") != "rgb(255, 255, 255)", "提示条不是纯白"
    shot(pyquest_page, card.locator("[data-pq-skin-host='playground']"), "playground-w01-offline")


def cdn_reachable(timeout: float = 6.0) -> bool:
    try:
        import urllib.request

        with urllib.request.urlopen(urllib.request.Request(PYODIDE_CDN, method="HEAD"), timeout=timeout) as response:
            return response.status < 400
    except Exception:  # noqa: BLE001 - 任何网络异常都视为不可达
        return False


PYODIDE_CDN = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js"


@pytest.mark.skipif(not cdn_reachable(), reason="cdn.jsdelivr.net 不可达：pyv2 运行场组件不会加载，无法验证其按钮 / 输出区换肤")
def test_playground_component_controls_take_the_game_palette(pyquest_page: Page, pyquest_url: str) -> None:
    """CDN 可达：pyv2 运行场组件加载后，「▶ 运行」是日落金墨字、「重置」是卡纸次按钮、输出区是深一档羊皮纸——
    组件晚于皮肤加载，皮肤规则靠 !important 仍然生效。"""
    card, host, _ = open_playground(pyquest_page, pyquest_url)
    skinned(host)
    run = host.locator(".py-playground .pg-btn.run")
    run.wait_for(state="visible", timeout=20_000)
    expect(run).to_have_css("background-color", GOLD)
    expect(run).to_have_css("color", INK)
    expect(host.locator(".py-playground .pg-btn.reset")).to_have_css("background-color", PAPER)
    expect(host.locator(".py-playground .pg-out")).to_have_css("background-color", PARCHMENT_DEEP)
    expect(host.locator(".py-playground .pg-head")).to_have_css("background-color", PARCHMENT_DEEP)
    shot(pyquest_page, card.locator("[data-pq-skin-host='playground']"), "playground-w01-online")
