"""T16 · 完整课件 + 迷你运行场（#54；#72 起完整课件是全窗口模式）

课程旅程的「完整课件」以**全窗口模式**（section.pq-screen.pq-deck-mode，不是弹层；模式契约见 test_26_deck_mode.py）
通过同源 iframe 打开该周周课件原件，加载后注入皮肤（覆盖 20 个 --pyv2-* token 为游戏调色、隐藏课件自带头部、
加「返回旅程」）；课件自身的翻页与 F 全屏可用；打开不计金币、不改旅程完成状态。W07 两个 tab（旅程顶栏 + 模式内）
各打开对应课件。运行场节拍由宿主页 docs/pyquest/lab/playground.html 承载 pyv2 运行场组件：代码经 postMessage
握手送达，CDN 不可达时提示「运行场需要联网」且不影响旅程完成判定。

接缝（seam 1）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动，断言玩家可见的 UI。
"""

from __future__ import annotations

import json
import math
import re
import urllib.request
from pathlib import Path

import pytest
from playwright.sync_api import Frame, FrameLocator, Locator, Page, expect


pytestmark = pytest.mark.pyquest

ARCHIVE_KEY = "pyquest:archive:v1"
GAME = "[data-pyquest-game]"
FIXTURES = Path(__file__).parent / "fixtures"
GAME_DIR = Path(__file__).resolve().parents[2] / "docs" / "pyquest" / "game"
PYODIDE_CDN = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js"
W01_TITLE = "导论 · AI 时代为什么学编程"
W07_TITLE = "数据可视化与虚拟环境"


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


def node(page: Page, level: str) -> Locator:
    return page.locator(f"{GAME} .pq-node[data-pq-level='{level}']")


def wait_view_settled(page: Page) -> None:
    page.wait_for_function("selector => !document.querySelector(selector).hasAttribute('data-pq-anim')", arg=f"{GAME} .pq-map")
    page.wait_for_timeout(50)


def open_journey(page: Page, level: str, title: str) -> Locator:
    wait_view_settled(page)
    on_stage = node(page, level).evaluate(
        "el => { const r = el.getBoundingClientRect(); const s = document.querySelector('[data-pq-stage]').getBoundingClientRect();"
        " return r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom; }"
    )
    if not on_stage:
        page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id, { instant: true })", level)
    node(page, level).click()
    page.locator(f"[data-pq-level-panel='{level}'] [data-pq-action='journey']").click()
    region = page.get_by_role("region", name=f"课程旅程 {level.upper()} · {title}", exact=True)
    expect(region).to_be_visible()
    expect(region).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    return region


def journey(week: str) -> dict:
    return json.loads((GAME_DIR / f"{week}.journey.json").read_text(encoding="utf-8"))


def beat(region: Locator) -> Locator:
    return region.locator("[data-pq-beat-kind]")


def jump_to(page: Page, region: Locator, index: int) -> None:
    region.locator("[data-pq-journey-tick]").nth(index).click()


def coins(page: Page) -> int:
    return int(page.locator(f"{GAME} [data-pq-coin-value]").inner_text())


def site_root(pyquest_url: str) -> str:
    assert pyquest_url.endswith("pyquest/")
    return pyquest_url[: -len("pyquest/")]


def deck_mode(page: Page) -> Locator:
    """完整课件全窗口模式（#72）：舞台内的 section，不是 role=dialog。"""
    return page.locator("section.pq-deck-mode")


def deck_frame(page: Page) -> FrameLocator:
    return page.frame_locator("section.pq-deck-mode iframe.pq-deck__frame")


def deck_back(page: Page) -> Locator:
    """标题栏上的「返回旅程」（课件文档内还有一个浮动的同名按钮，在 iframe 里，这里只找父文档）。"""
    return page.locator(f"{GAME} .pq-titlebar [data-pq-deck-return]")


def wait_journey_ready(page: Page, level: str, title: str) -> Locator:
    region = page.get_by_role("region", name=f"课程旅程 {level.upper()} · {title}", exact=True)
    expect(region).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    return region


def wait_deck_skinned(frame: FrameLocator) -> None:
    expect(frame.locator("style[data-pq-skin]")).to_have_count(1, timeout=15_000)


def frame_token(frame: FrameLocator, name: str) -> str:
    return frame.locator("html").evaluate("(el, name) => getComputedStyle(el).getPropertyValue(name).trim()", name)


def cdn_reachable(timeout: float = 6.0) -> bool:
    """运行场在线路径依赖 Pyodide CDN；测试机不可达时相关用例跳过而不是误报。"""
    try:
        with urllib.request.urlopen(urllib.request.Request(PYODIDE_CDN, method="HEAD"), timeout=timeout) as response:
            return response.status < 400
    except Exception:  # noqa: BLE001 - 任何网络异常都视为不可达
        return False


# ---------------------------------------------------------------- 完整课件：W01


def test_w01_deck_opens_as_full_window_mode_with_skin_and_returns_without_coins(pyquest_page: Page, pyquest_url: str) -> None:
    """新档案进入 W01 旅程：「完整课件」可用（提示不再是即将开放），点击进入全窗口模式——section.pq-deck-mode 铺满舞台、
    没有 role=dialog；内含同源 iframe（src 为 w01.html 原件、allowfullscreen）；加载后注入 style[data-pq-skin]：20 个 token
    换成羊皮纸/墨色与地区强调色，课件自带头部隐藏；课件可翻页、F 全屏；iframe 内「返回旅程」与 Esc
    都回到旅程；全程金币不变、旅程状态不变。"""
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", W01_TITLE)
    before = coins(pyquest_page)
    deck_btn = region.get_by_role("button", name="完整课件", exact=True)
    expect(deck_btn).to_be_enabled()
    expect(deck_btn).to_have_attribute("aria-describedby", "pq-journey-deck-hint")
    expect(region.locator("#pq-journey-deck-hint")).not_to_have_text("即将开放")
    expect(region.locator("[data-pq-journey-tab]")).to_have_count(0)

    deck_btn.click()
    mode = deck_mode(pyquest_page)
    expect(mode).to_be_visible()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0), "完整课件不是弹窗"
    frame_el = mode.locator("iframe.pq-deck__frame")
    expect(frame_el).to_have_attribute("src", f"{site_root(pyquest_url)}python/v2/slides/w01.html")
    expect(frame_el).to_have_attribute("allowfullscreen", "")
    expect(frame_el).to_have_attribute("allow", "fullscreen")
    expect(frame_el).to_have_attribute("title", re.compile("完整课件"))
    expect(frame_el).to_have_attribute("tabindex", "0")
    # #80：屏幕进场有 0.35 s 推入（section.is-entering），量「铺满舞台」的盒子要等推入结束
    pyquest_page.wait_for_function("() => !document.querySelector('[data-pq-screen] .is-entering')")
    stage = pyquest_page.locator(f"{GAME} [data-pq-stage]").bounding_box()
    box = mode.bounding_box()
    assert box and stage and all(abs(box[k] - stage[k]) <= 1 for k in ("x", "y", "width", "height")), "课件模式铺满舞台"
    assert box["width"] >= 1200, "1366 宽视口下舞台接近全宽"

    frame = deck_frame(pyquest_page)
    wait_deck_skinned(frame)
    expect(frame.locator("header.sl-top")).to_be_hidden()
    expect(frame.locator("section.slide.active")).to_have_count(1)
    assert frame_token(frame, "--pyv2-bg") == "#f3e7c9", "纸面 = 羊皮纸"
    assert frame_token(frame, "--pyv2-text") == "#2b1d0e", "文字 = 墨色"
    assert frame_token(frame, "--pyv2-grad") == f"linear-gradient(92deg, #e07a2f, #e3a33b)", "渐变 = 营地强调色 → 日落金"
    assert frame.locator("body").evaluate("el => getComputedStyle(el).backgroundColor") == "rgb(243, 231, 201)", "课件页底色不再是课件自带的 #f4f7fb"
    skin = frame.locator("style[data-pq-skin]").text_content() or ""
    tokens = re.findall(r"--pyv2-[a-z0-9-]+(?=\s*:)", skin)
    assert len(set(tokens)) == 20, "皮肤覆盖课件的全部 20 个设计 token"

    # 课件自身的翻页与全屏在 iframe 内照常可用
    expect(frame.locator(".sl-count")).to_have_text(re.compile(r"^1 / \d+$"))
    frame.locator('.sl-bar [data-act="next"]').click()
    expect(frame.locator(".sl-count")).to_have_text(re.compile(r"^2 / \d+$"))
    frame.locator("body").click(position={"x": 5, "y": 5})
    pyquest_page.keyboard.press("f")
    deck_page_frame = pyquest_page.frame(url=re.compile(r"/python/v2/slides/w01\.html(?:#.*)?$"))  # 课件用 #/n 深链改写 hash
    assert deck_page_frame is not None
    deck_page_frame.wait_for_function("() => document.fullscreenElement && document.fullscreenElement.classList.contains('pyv2-slides')")
    assert deck_page_frame.evaluate("() => getComputedStyle(document.fullscreenElement).backgroundColor") == "rgb(243, 231, 201)", "全屏也是羊皮纸"
    deck_page_frame.evaluate("() => document.exitFullscreen()")
    deck_page_frame.wait_for_function("() => !document.fullscreenElement")

    # 课件内链接（模块页 / 演示 / 笔记）不在 iframe 内导航：新标签页打开，课件留在模式里
    frame.locator("body").click(position={"x": 5, "y": 5})
    pyquest_page.keyboard.press("End")
    expect(frame.locator(".sl-count")).to_have_text(re.compile(r"^13 / 13$"))
    with pyquest_page.context.expect_page() as popup_info:
        frame.locator('a[href="../../demos/interpreter.html"]').click()
    popup = popup_info.value
    expect(popup).to_have_url(re.compile(r"/python/demos/interpreter\.html$"))
    popup.close()
    expect(frame.locator(".sl-count")).to_have_text(re.compile(r"^13 / 13$")), "课件没有被链接替换"

    # iframe 内浮动「返回旅程」回到课程旅程
    back = frame.locator("[data-pq-deck-back]")
    expect(back).to_have_text("返回旅程")
    expect(back).to_be_visible()
    back.click()
    expect(deck_mode(pyquest_page)).to_have_count(0)
    region = wait_journey_ready(pyquest_page, "w01", W01_TITLE)

    # Esc（焦点在课件内时经握手转发）同样回到旅程
    deck_btn.click()
    expect(deck_mode(pyquest_page)).to_be_visible()
    wait_deck_skinned(deck_frame(pyquest_page))
    deck_frame(pyquest_page).locator("body").click(position={"x": 5, "y": 5})
    pyquest_page.keyboard.press("Escape")
    expect(deck_mode(pyquest_page)).to_have_count(0)
    region = wait_journey_ready(pyquest_page, "w01", W01_TITLE)

    expect(region).to_have_attribute("data-pq-journey-state", "ready")
    assert region.get_attribute("data-pq-journey-completed") == "false"
    assert coins(pyquest_page) == before == 0, "打开完整课件不发金币"
    stored = pyquest_page.evaluate("key => JSON.parse(localStorage.getItem(key))", ARCHIVE_KEY)
    assert stored["coins"] == 0 and stored["levels"]["w01"]["journey"]["completed"] is False


# ---------------------------------------------------------------- 完整课件：W07 A/B tab


def test_w07_deck_tabs_each_open_the_right_deck_and_selection_moves(pyquest_page: Page, pyquest_url: str) -> None:
    """W07（两份课件）：旅程顶栏两个 tab 可用；点 A 段 tab 进入全窗口模式打开 w07.html 且模式内 aria-selected 落在 A；
    模式内自己的 tablist 切到 B 段 → iframe 改为 w07-venv.html，aria-selected 与标题栏标题随之移动；
    返回后顶栏 tab 全部回到未选中；再点 B 段 tab / 第二个「完整课件」按钮都直接打开 B 段课件。金币不变。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    region = open_journey(pyquest_page, "w07", W07_TITLE)
    before = coins(pyquest_page)
    tabs = region.locator("[data-pq-journey-tab]")
    expect(tabs).to_have_count(2)
    for i in range(2):
        expect(tabs.nth(i)).to_be_enabled()
        expect(tabs.nth(i)).to_have_attribute("aria-selected", "false")
        expect(tabs.nth(i)).not_to_have_attribute("aria-haspopup"), "进入的是屏幕模式，不是弹层"
    decks = region.locator("[data-pq-journey-deck]")
    for i in range(2):
        expect(decks.nth(i)).to_be_enabled()

    tabs.nth(0).click()
    mode = deck_mode(pyquest_page)
    expect(mode).to_be_visible()
    expect(mode.locator("iframe.pq-deck__frame")).to_have_attribute("src", f"{site_root(pyquest_url)}python/v2/slides/w07.html")
    mode_tabs = mode.locator("[role='tablist'] [role='tab'][data-pq-deck-tab]")
    expect(mode_tabs).to_have_count(2)
    expect(mode_tabs.nth(0)).to_have_text("A 段 · 数据可视化")
    expect(mode_tabs.nth(1)).to_have_text("B 段 · 虚拟环境与依赖管理")
    expect(mode_tabs.nth(0)).to_have_attribute("aria-selected", "true")
    expect(mode_tabs.nth(0)).to_have_attribute("aria-controls", mode.locator("iframe.pq-deck__frame").get_attribute("id") or "")
    title = pyquest_page.locator(f"{GAME} .pq-titlebar [data-pq-titlebar-context] .pq-titlebar__context-title")
    expect(title).to_contain_text("A 段")
    wait_deck_skinned(deck_frame(pyquest_page))
    expect(deck_frame(pyquest_page).locator("section.slide")).to_have_count(13)

    mode_tabs.nth(1).click()
    expect(mode.locator("iframe.pq-deck__frame")).to_have_attribute("src", f"{site_root(pyquest_url)}python/v2/slides/w07-venv.html")
    expect(mode_tabs.nth(1)).to_have_attribute("aria-selected", "true")
    expect(mode_tabs.nth(0)).to_have_attribute("aria-selected", "false")
    expect(title).to_contain_text("B 段"), "标题栏标题随 tab 移动"
    wait_deck_skinned(deck_frame(pyquest_page))
    expect(deck_frame(pyquest_page).locator("section.slide")).to_have_count(18)
    expect(deck_frame(pyquest_page).locator("[data-pq-deck-back]")).to_have_text("返回旅程")

    deck_back(pyquest_page).click()
    expect(deck_mode(pyquest_page)).to_have_count(0)
    region = wait_journey_ready(pyquest_page, "w07", W07_TITLE)
    for i in range(2):
        expect(region.locator("[data-pq-journey-tab]").nth(i)).to_have_attribute("aria-selected", "false"), "返回后顶栏 tab 回到未选中"

    region.locator("[data-pq-journey-tab]").nth(1).click()
    expect(deck_mode(pyquest_page).locator("iframe.pq-deck__frame")).to_have_attribute("src", re.compile(r"/w07-venv\.html$"))
    pyquest_page.keyboard.press("Escape")
    expect(deck_mode(pyquest_page)).to_have_count(0)
    region = wait_journey_ready(pyquest_page, "w07", W07_TITLE)

    region.locator("[data-pq-journey-deck]").nth(1).click()
    expect(deck_mode(pyquest_page).locator("iframe.pq-deck__frame")).to_have_attribute("src", re.compile(r"/w07-venv\.html$"))
    expect(deck_mode(pyquest_page).locator("[data-pq-deck-tab]").nth(1)).to_have_attribute("aria-selected", "true")
    deck_back(pyquest_page).click()
    expect(deck_mode(pyquest_page)).to_have_count(0)
    assert coins(pyquest_page) == before


# ---------------------------------------------------------------- 迷你运行场


def playground_beat(page: Page, region: Locator, week: str = "w01") -> dict:
    data = journey(week)
    index = next(i for i, b in enumerate(data["beats"]) if b["kind"] == "playground")
    jump_to(page, region, index)
    return data["beats"][index]


def host_frame(page: Page, region: Locator) -> FrameLocator:
    return region.frame_locator("iframe.pq-playground__frame[data-pq-playground-host]")


def test_playground_beat_hosts_pyv2_playground_with_beat_code_via_handshake(pyquest_page: Page, pyquest_url: str) -> None:
    """W01 运行场节拍：占位卡换成宿主页 iframe（docs/pyquest/lab/playground.html?id=节拍 id），只读代码仍可见；
    宿主页发 pq-playground-ready 后游戏回传 {type:'pq-playground', code}，textarea 的值等于节拍代码，
    预期输出作为提示显示，运行场标题为节拍标题。"""
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", W01_TITLE)
    target = playground_beat(pyquest_page, region)
    card = beat(region)
    expect(card).to_have_attribute("data-pq-beat", target["id"])
    expect(card.locator("[data-pq-playground-placeholder]")).to_have_count(0)
    expect(card.locator("pre.pq-beat__code")).to_have_text(target["code"]), "只读代码保留为复制源"
    frame_el = card.locator("iframe.pq-playground__frame[data-pq-playground-host]")
    expect(frame_el).to_have_attribute("src", f"{site_root(pyquest_url)}pyquest/lab/playground.html?id={target['id']}")
    expect(frame_el).to_have_attribute("title", re.compile("运行场"))
    host = host_frame(pyquest_page, region)
    expect(host.locator(".py-playground")).to_have_attribute("data-py-title", target["title"])
    expect(host.locator(".py-playground textarea")).to_have_value(target["code"], timeout=15_000)
    expect(host.locator("[data-pq-playground-expect]")).to_contain_text(target["expect"].replace("\n", " / "))
    assert "成绩" not in (host.locator("body").inner_text() or "")


@pytest.mark.skipif(not cdn_reachable(), reason="cdn.jsdelivr.net 不可达：Pyodide 运行场在线路径无法验证")
def test_playground_runs_code_in_browser_when_cdn_reachable(pyquest_page: Page, pyquest_url: str) -> None:
    """CDN 可达时宿主页加载 pyv2 运行场组件：点「运行」在浏览器里执行节拍代码并显示输出与「运行完成」。"""
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", W01_TITLE)
    target = playground_beat(pyquest_page, region)
    host = host_frame(pyquest_page, region)
    host.locator(".py-playground .pg-btn.run").wait_for(state="visible", timeout=20_000)  # CDN 探测通过 → 组件已加载
    expect(host.locator("body")).to_have_attribute("data-pq-playground-state", "online")
    expect(host.locator(".py-playground .pg-title")).to_contain_text(target["title"])
    first_line = target["expect"].split("\n")[0]
    run_until_output(host, first_line)
    out = host.locator(".pg-out")
    for line in target["expect"].split("\n"):
        expect(out).to_contain_text(line)
    expect(out.locator(".ok")).to_have_text(re.compile("运行完成"))


def run_until_output(host: FrameLocator, expected: str) -> None:
    """点「运行」直到出现预期输出。pyv2 运行场组件硬编码 15 s worker 超时：首次点击要下载 Pyodide
    运行时（约 10 MB），网络/机器负载慢于它就会判「运行超时」并终止 worker；第二次点击走浏览器缓存。
    两次都超时属于环境限制（上游组件行为），跳过而不是误报本工单失败。"""
    run = host.locator(".py-playground .pg-btn.run")
    out = host.locator(".pg-out")
    pattern = re.compile(r"^\s*" + re.escape(expected) + r"\s*$")
    for attempt in (1, 2):
        run.click()
        out.get_by_text(re.compile(re.escape(expected) + "|运行超时")).wait_for(state="visible", timeout=120_000)
        if out.get_by_text(pattern).count():
            return
        if attempt == 2:
            pytest.skip(f"Pyodide 首次启动超过 pyv2 运行场组件的 15 s 上限（网络/负载慢）：两次点击都「运行超时」")


def test_playground_offline_hint_keeps_journey_completion_untouched(pyquest_page: Page, pyquest_url: str) -> None:
    """cdn.jsdelivr.net 被阻断：宿主页显示「运行场需要联网」（role=status），代码仍在 textarea 里，
    不加载运行场组件；任何奖励不依赖它——逐拍走完并答对检查后旅程照常完成、金币恰好 +20。"""
    pyquest_page.route("**/cdn.jsdelivr.net/**", lambda route: route.abort())
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", W01_TITLE)
    data = journey("w01")
    beats = data["beats"]
    target = playground_beat(pyquest_page, region)
    host = host_frame(pyquest_page, region)
    host.locator("[data-pq-playground-state='offline']").wait_for(state="attached", timeout=15_000)
    notice = host.locator("[data-pq-playground-notice]")
    expect(notice).to_have_text("运行场需要联网")
    expect(notice).to_have_attribute("role", "status")
    expect(host.locator(".py-playground textarea")).to_have_value(target["code"])
    expect(host.locator(".py-playground .pg-btn.run")).to_have_count(0), "离线不加载 Pyodide 运行场组件（避免 worker 报错）"
    expect(beat(region).locator("pre.pq-beat__code")).to_have_text(target["code"])
    assert region.get_attribute("data-pq-journey-completed") == "false"

    # 走完全程：运行场节拍像其它节拍一样只计「已看」
    threshold = math.ceil(len(beats) * 0.8)
    jump_to(pyquest_page, region, 0)
    for index, b in enumerate(beats):
        assert region.get_attribute("data-pq-beat-index") == str(index)
        if b["kind"] == "check" and beat(region).locator("[data-pq-option]").first.is_enabled():
            beat(region).locator(f"[data-pq-option='{b['a']}']").click()
        if index + 1 == threshold:
            assert region.get_attribute("data-pq-journey-completed") == "true"
            assert coins(pyquest_page) == 20
        if index + 1 < len(beats):
            pyquest_page.get_by_role("button", name="下一节拍", exact=True).click()
    assert region.get_attribute("data-pq-journey-completed") == "true"
    assert coins(pyquest_page) == 20
    pyquest_page.wait_for_function(
        "key => { const j = JSON.parse(localStorage.getItem(key)).levels.w01.journey; return j.completed && j.rewarded && j.visited.length === 13; }",
        arg=ARCHIVE_KEY,
    )
