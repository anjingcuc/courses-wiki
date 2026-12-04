"""T26 · 完整课件全窗口模式 + 运行场无框化确认（#72，GDD §7）

「完整课件」不再是弹层，而是游戏的一个**全窗口模式**：section.pq-screen.pq-deck-mode[role=region][aria-label=完整课件]
在舞台内铺满（标题栏之下，无 role=dialog），游戏标题栏保留并多出一片上下文——「返回旅程」按钮、展示字体的周标题、
地区色强调、课内进度 role=progressbar[data-pq-deck-progress="n,N"]。课件仍是换肤 iframe（allowfullscreen），
翻页时课件用 history.replaceState 改写 location.hash（#/n），游戏轮询它刷新进度。W07 两个 tab 在模式内切换 iframe。
「返回旅程」/ Esc（模式层面，课件自身全屏时除外）回到课程旅程的**同一节拍**并复原标题栏；打开不计金币。
运行场节拍（#71 已换肤为无框代码面板）：确认宿主页没有白框、代码区与运行按钮是游戏样式、离线提示统一。

模式 DOM 契约（deck-skin.js / game.js 实现）：
  header.pq-titlebar.pq-titlebar--context
    div.pq-titlebar__context[data-pq-titlebar-context]
      button.pq-titlebar__back[data-pq-deck-return]「返回旅程」
      span.pq-titlebar__context-title.pq-display「W01 · 周标题」
      div.pq-deck__progress[role=progressbar][aria-label=课内进度][aria-valuemin=1][aria-valuemax=N][aria-valuenow=n]
        [data-pq-deck-progress="n,N"] > div.pq-deck__progress-fill + span.pq-deck__progress-text
  section.pq-screen.pq-deck-mode[role=region][aria-label=完整课件][data-pq-deck-mode=w01][data-pq-deck=w01.html]
    div.pq-deck__tabs[role=tablist] > button.pq-deck__tab[role=tab][data-pq-deck-tab=i][aria-selected][aria-controls=框架 id]（多课件周）
    div.pq-deck__viewport > iframe.pq-deck__frame[src][allowfullscreen][allow=fullscreen][tabindex=0][title]

接缝（seam 1）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动，断言玩家可见的 UI；
控制台错误 / 页面异常由 pyquest_page 夹具兜底为失败。截图落 test-results/screenshots/deck-mode/。
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from playwright.sync_api import FrameLocator, Locator, Page, expect

from test_16_deck import (  # noqa: I001 - 同目录模块：与课件测试共用驱动
    GAME, W01_TITLE, W07_TITLE, coins, import_fixture_and_continue, jump_to, open_journey, playground_beat, site_root,
    start_game,
)

pytestmark = pytest.mark.pyquest

MODE = "section.pq-deck-mode"
CONTEXT = ".pq-titlebar [data-pq-titlebar-context]"
PROGRESS = f"{CONTEXT} [data-pq-deck-progress]"
BACK = f"{CONTEXT} [data-pq-deck-return]"
SHOTS = Path(__file__).resolve().parents[2] / "test-results" / "screenshots" / "deck-mode"

# 游戏调色板（GDD §14 / base.css token）
PARCHMENT = "rgb(243, 231, 201)"
PAPER = "rgb(251, 244, 227)"
INK = "rgb(43, 29, 14)"
DANGER = "rgb(178, 58, 58)"
CAMP = "#e07a2f"


# ---------------------------------------------------------------- 驱动小工具


def open_deck(page: Page, region: Locator, index: int = 0) -> Locator:
    """点旅程顶栏第 index 个「完整课件」按钮进入模式，返回模式 section（等课件皮肤握手就绪 + 入场推入动画落定）。"""
    region.locator("[data-pq-journey-deck]").nth(index).click()
    mode = page.locator(MODE)
    expect(mode).to_be_visible()
    wait_deck_skinned(page)
    wait_screen_entered(page, mode)
    return mode


def wait_screen_entered(page: Page, section: Locator) -> None:
    """等 #80 的屏幕推入（0.35 s，section.is-entering，animationend 即移除）落定再量盒子。

    换肤握手可能先于动画结束就绪：此刻 section 还在从右侧 28px 推入、透明度未到 1，
    量到的盒子比舞台偏几个像素，「铺满舞台」的断言会假失败；截图也是一张半透明的。"""
    expect(section).not_to_have_class(re.compile(r"\bis-entering\b"), timeout=5_000)


def wait_deck_skinned(page: Page) -> None:
    expect(deck_frame(page).locator("style[data-pq-skin]")).to_have_count(1, timeout=15_000)


def deck_frame(page: Page) -> FrameLocator:
    return page.frame_locator(f"{MODE} iframe.pq-deck__frame")


def frame_el(page: Page) -> Locator:
    return page.locator(f"{MODE} iframe.pq-deck__frame")


def progress_now(page: Page) -> tuple[int, int]:
    text = page.locator(f"{PROGRESS} .pq-deck__progress-text").inner_text()
    match = re.fullmatch(r"(\d+) / (\d+)", text.strip())
    assert match, f"进度文案应为 n / N：{text!r}"
    return int(match.group(1)), int(match.group(2))


def same_box(a: dict | None, b: dict | None) -> bool:
    return bool(a and b) and all(abs(a[k] - b[k]) <= 1 for k in ("x", "y", "width", "height"))


def dispatch_key(frame: FrameLocator, key: str) -> None:
    """在课件文档里按键（slides.js 监听 document 的 keydown）。Locator.evaluate 的表达式签名是 (元素, 参数)。"""
    frame.locator("body").evaluate(
        "(_el, key) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))", key
    )


def journey_back_and_settled(page: Page, level: str, title: str) -> Locator:
    region = page.get_by_role("region", name=f"课程旅程 {level.upper()} · {title}", exact=True)
    expect(region).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    return region


def shot(page: Page, name: str) -> None:
    SHOTS.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(SHOTS / f"{name}.png"))


# ---------------------------------------------------------------- 模式：铺满舞台，不是弹窗


def test_deck_mode_fills_the_stage_under_the_titlebar_without_modal(pyquest_page: Page, pyquest_url: str) -> None:
    """点「完整课件」进入全窗口模式：section.pq-deck-mode[role=region][aria-label=完整课件] 的盒子与舞台完全重合
    （舞台本就在标题栏之下），没有任何 role=dialog / .pq-modal；标题栏保留并多出「返回旅程」+ 展示字体周标题 + 地区色 +
    课内进度条；iframe 是换肤课件原件（allowfullscreen）。
    盒子在入场推入动画（#80，section.is-entering）落定后量：动画期间 section 偏在舞台右侧、半透明，量到的是中途态。"""
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", W01_TITLE)
    mode = open_deck(pyquest_page, region)

    expect(mode).to_have_attribute("role", "region")
    expect(mode).to_have_attribute("aria-label", "完整课件")
    expect(mode).to_have_attribute("data-pq-deck-mode", "w01")
    expect(mode).to_have_attribute("data-pq-deck", "w01.html")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(pyquest_page.locator(".pq-modal--deck")).to_have_count(0)
    assert not mode.evaluate("el => el.classList.contains('is-entering') || el.getAnimations().some(a => a.playState === 'running')"), "入场动画已落定：量的是终态"
    expect(mode).to_have_css("transform", "none")
    expect(mode).to_have_css("opacity", "1")

    stage = pyquest_page.locator("[data-pq-stage]").bounding_box()
    titlebar = pyquest_page.locator(".pq-titlebar").bounding_box()
    box = mode.bounding_box()
    assert same_box(box, stage), f"模式铺满舞台：{box} vs {stage}"
    assert box["y"] >= titlebar["y"] + titlebar["height"] - 1, "模式在标题栏之下，不压标题栏"
    assert pyquest_page.locator("section.pq-journey").count() == 0, "旅程屏幕被模式取代（不是叠在上面的弹层）"

    # 标题栏上下文：返回 + 展示字体标题 + 地区色 + 进度
    context = pyquest_page.locator(CONTEXT)
    expect(context).to_be_visible()
    assert context.evaluate("el => getComputedStyle(el).getPropertyValue('--pq-accent').trim()") == CAMP, "地区色：W01 属启程营地"
    back = pyquest_page.locator(BACK)
    expect(back).to_have_text("返回旅程")
    expect(back).to_be_visible()
    title = pyquest_page.locator(f"{CONTEXT} .pq-titlebar__context-title")
    expect(title).to_have_class(re.compile(r"\bpq-display\b"))
    expect(title).to_have_text(f"W01 · {W01_TITLE}")
    progress = pyquest_page.locator(PROGRESS)
    expect(progress).to_have_attribute("role", "progressbar")
    expect(progress).to_have_attribute("aria-label", "课内进度")
    expect(progress).to_have_attribute("aria-valuemin", "1")
    expect(progress).to_be_visible()

    # 课件 iframe：同源原件、可全屏、进入 Tab 序
    frame = frame_el(pyquest_page)
    expect(frame).to_have_attribute("src", f"{site_root(pyquest_url)}python/v2/slides/w01.html")
    expect(frame).to_have_attribute("allowfullscreen", "")
    expect(frame).to_have_attribute("allow", "fullscreen")
    expect(frame).to_have_attribute("tabindex", "0")
    expect(frame).to_have_attribute("title", re.compile("完整课件"))
    expect(pyquest_page.locator(f"{MODE} [role='tablist']")).to_have_count(0), "单课件周模式内没有课件切换"


def test_deck_progress_reads_one_of_n_on_load_and_follows_deck_paging(pyquest_page: Page, pyquest_url: str) -> None:
    """课内进度来自课件自己的 location.hash（#/n，slides.js 翻页时 replaceState 改写）：加载后读作 1 / N
    （N = 课件文档里 section.slide 的数量）；在课件文档里按 → 翻到第 2 页后进度变为 2 / N，按 ← 回到 1 / N；
    aria-valuenow 与 data-pq-deck-progress 同步。"""
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", W01_TITLE)
    open_deck(pyquest_page, region)
    frame = deck_frame(pyquest_page)
    total = frame.locator("section.slide").count()
    assert total == 13, "W01 课件 13 页（课件原件的事实）"

    expect(pyquest_page.locator(PROGRESS)).to_have_attribute("aria-valuemax", str(total))
    expect(pyquest_page.locator(PROGRESS)).to_have_attribute("aria-valuenow", "1")
    expect(pyquest_page.locator(PROGRESS)).to_have_attribute("data-pq-deck-progress", f"1,{total}")
    assert progress_now(pyquest_page) == (1, total)
    expect(frame.locator(".sl-count")).to_have_text(f"1 / {total}")

    dispatch_key(frame, "ArrowRight")
    expect(frame.locator(".sl-count")).to_have_text(f"2 / {total}")
    expect(pyquest_page.locator(PROGRESS)).to_have_attribute("aria-valuenow", "2", timeout=5_000)
    expect(pyquest_page.locator(PROGRESS)).to_have_attribute("data-pq-deck-progress", f"2,{total}")
    assert progress_now(pyquest_page) == (2, total)

    dispatch_key(frame, "ArrowLeft")
    expect(pyquest_page.locator(PROGRESS)).to_have_attribute("aria-valuenow", "1", timeout=5_000)
    assert progress_now(pyquest_page) == (1, total)


def test_return_restores_the_same_journey_beat_and_the_titlebar_without_coins(pyquest_page: Page, pyquest_url: str) -> None:
    """「返回旅程」回到课程旅程的**同一节拍**（不是续看位置：先看过第 6 拍再回到第 3 拍打开课件，返回后仍在第 3 拍），
    标题栏复原（上下文与「返回旅程」消失），焦点回到旅程的「完整课件」按钮；金币与旅程完成状态不变。"""
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", W01_TITLE)
    before = coins(pyquest_page)
    jump_to(pyquest_page, region, 5)  # 先看到第 6 拍（续看位置会记在这里）
    jump_to(pyquest_page, region, 2)  # 再回到第 3 拍：此刻的「原节拍」
    expect(region).to_have_attribute("data-pq-beat-index", "2")

    open_deck(pyquest_page, region)
    dispatch_key(deck_frame(pyquest_page), "ArrowRight")  # 课内翻到第 2 页也不影响旅程节拍
    pyquest_page.locator(BACK).click()

    region = journey_back_and_settled(pyquest_page, "w01", W01_TITLE)
    expect(region).to_have_attribute("data-pq-beat-index", "2"), "回到原节拍（第 3 拍），而不是续看位置（第 6 拍）"
    expect(pyquest_page.locator(MODE)).to_have_count(0)
    expect(pyquest_page.locator(CONTEXT)).to_have_count(0)
    expect(pyquest_page.locator(".pq-titlebar")).not_to_have_class(re.compile(r"\bpq-titlebar--context\b"))
    expect(pyquest_page.get_by_role("button", name="返回旅程", exact=True)).to_have_count(0)
    focused = pyquest_page.evaluate("() => { const a = document.activeElement; return a ? a.getAttribute('data-pq-journey-deck-index') : null; }")
    assert focused == "0", f"焦点回到旅程的「完整课件」按钮，实际 focus 在 data-pq-journey-deck-index={focused!r}"
    assert coins(pyquest_page) == before == 0
    assert region.get_attribute("data-pq-journey-completed") == "false"


def test_escape_at_mode_level_returns_to_journey(pyquest_page: Page, pyquest_url: str) -> None:
    """Esc 在模式层面（焦点在标题栏 / 模式控件，不在课件文档里）同样返回旅程；课件文档内的 Esc 由 test_16 覆盖。"""
    start_game(pyquest_page, pyquest_url)
    open_journey(pyquest_page, "w01", W01_TITLE)
    open_deck(pyquest_page, pyquest_page.locator("section.pq-journey"))
    pyquest_page.locator(BACK).focus()
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.locator(MODE)).to_have_count(0)
    journey_back_and_settled(pyquest_page, "w01", W01_TITLE)
    expect(pyquest_page.locator(CONTEXT)).to_have_count(0)


# ---------------------------------------------------------------- 模式：W07 两个 tab


def test_w07_tabs_switch_decks_inside_the_mode_and_tab_order_is_titlebar_tabs_iframe(pyquest_page: Page, pyquest_url: str) -> None:
    """W07：点顶栏 A 段 tab 进入模式，模式内 tablist 的 aria-selected 落在 A；切到 B → iframe 改为 w07-venv.html、
    aria-selected 移到 B、标题栏标题带 B 段、进度按新课件重读；返回后旅程顶栏 tab 全部未选中。
    Tab 序：标题栏「返回旅程」→ 设置 → 全屏 → 模式内 tab → 课件 iframe。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    region = open_journey(pyquest_page, "w07", W07_TITLE)
    before = coins(pyquest_page)
    region.locator("[data-pq-journey-tab]").nth(0).click()
    mode = pyquest_page.locator(MODE)
    expect(mode).to_be_visible()
    expect(mode).to_have_attribute("data-pq-deck-mode", "w07")
    wait_deck_skinned(pyquest_page)

    tabs = mode.locator("[role='tablist'] [role='tab'][data-pq-deck-tab]")
    expect(tabs).to_have_count(2)
    expect(tabs.nth(0)).to_have_text("A 段 · 数据可视化")
    expect(tabs.nth(1)).to_have_text("B 段 · 虚拟环境与依赖管理")
    expect(tabs.nth(0)).to_have_attribute("aria-selected", "true")
    expect(tabs.nth(1)).to_have_attribute("aria-selected", "false")
    expect(tabs.nth(0)).to_have_attribute("aria-controls", frame_el(pyquest_page).get_attribute("id") or "")
    expect(frame_el(pyquest_page)).to_have_attribute("src", f"{site_root(pyquest_url)}python/v2/slides/w07.html")
    expect(pyquest_page.locator(f"{CONTEXT} .pq-titlebar__context-title")).to_contain_text("A 段")
    deck_a = deck_frame(pyquest_page)
    total_a = deck_a.locator("section.slide").count()
    expect(pyquest_page.locator(PROGRESS)).to_have_attribute("aria-valuemax", str(total_a))

    # Tab 序：返回旅程 → 设置 → 全屏 → A 段 tab → iframe
    pyquest_page.locator(BACK).focus()
    pyquest_page.keyboard.press("Tab")
    expect(pyquest_page.get_by_role("button", name="设置", exact=True)).to_be_focused()
    pyquest_page.keyboard.press("Tab")
    expect(pyquest_page.get_by_role("button", name="全屏", exact=True)).to_be_focused()
    pyquest_page.keyboard.press("Tab")
    expect(tabs.nth(0)).to_be_focused()
    expect(tabs.nth(0)).to_have_css("outline-style", "solid"), "真实键盘 Tab 到 tab：带游戏的焦点环"
    expect(tabs.nth(0)).to_have_css("outline-width", "3px")
    pyquest_page.keyboard.press("Tab")
    assert pyquest_page.evaluate("() => document.activeElement === document.querySelector('section.pq-deck-mode iframe.pq-deck__frame')"), "Tab 落到课件 iframe"

    # 切到 B 段
    tabs.nth(1).click()
    expect(frame_el(pyquest_page)).to_have_attribute("src", f"{site_root(pyquest_url)}python/v2/slides/w07-venv.html")
    expect(tabs.nth(1)).to_have_attribute("aria-selected", "true")
    expect(tabs.nth(0)).to_have_attribute("aria-selected", "false")
    expect(tabs.nth(1)).to_have_attribute("aria-controls", frame_el(pyquest_page).get_attribute("id") or "")
    expect(mode).to_have_attribute("data-pq-deck", "w07-venv.html")
    expect(pyquest_page.locator(f"{CONTEXT} .pq-titlebar__context-title")).to_contain_text("B 段")
    wait_deck_skinned(pyquest_page)
    total_b = deck_frame(pyquest_page).locator("section.slide").count()
    assert total_b == 18, "W07 B 段课件 18 页（课件原件的事实）"
    expect(pyquest_page.locator(PROGRESS)).to_have_attribute("aria-valuemax", str(total_b))
    expect(pyquest_page.locator(PROGRESS)).to_have_attribute("aria-valuenow", "1")

    pyquest_page.locator(BACK).click()
    region = journey_back_and_settled(pyquest_page, "w07", W07_TITLE)
    bar_tabs = region.locator("[data-pq-journey-tab]")
    expect(bar_tabs).to_have_count(2)
    for i in range(2):
        expect(bar_tabs.nth(i)).to_have_attribute("aria-selected", "false")
        expect(bar_tabs.nth(i)).not_to_have_attribute("aria-haspopup")
    assert coins(pyquest_page) == before


# ---------------------------------------------------------------- 模式：窄屏 / 动效减弱 / 截图


def test_deck_mode_reflows_at_390px_without_horizontal_scroll(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：模式仍铺满舞台；标题栏上下文折行（标题栏高于 44px），「返回旅程」与进度条完整落在视口内；
    模式内 tab 折行；documentElement 与模式都没有横向溢出。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    open_journey(pyquest_page, "w07", W07_TITLE)
    mode = open_deck(pyquest_page, pyquest_page.locator("section.pq-journey"))
    assert same_box(mode.bounding_box(), pyquest_page.locator("[data-pq-stage]").bounding_box()), "窄屏下模式仍铺满舞台"
    titlebar = pyquest_page.locator(".pq-titlebar").bounding_box()
    assert titlebar["height"] > 44, f"标题栏上下文折行：{titlebar}"
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "documentElement 无横向溢出"
    assert mode.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), "模式内无横向溢出"
    for selector in (BACK, PROGRESS, f"{MODE} [data-pq-deck-tab]"):
        for box in (pyquest_page.locator(selector).nth(i).bounding_box() for i in range(pyquest_page.locator(selector).count())):
            assert box["x"] >= -1 and box["x"] + box["width"] <= 391, f"{selector} 落在视口内：{box}"
    shot(pyquest_page, "390x844-w07")


@pytest.mark.parametrize(("width", "height"), [(1366, 768), (1920, 1080)])
def test_deck_mode_screenshots_have_no_horizontal_overflow(pyquest_page: Page, pyquest_url: str, width: int, height: int) -> None:
    """1366×768 与 1920×1080：W01 单课件与 W07 双 tab 两种形态各截一张，截前断言无横向溢出。"""
    pyquest_page.set_viewport_size({"width": width, "height": height})
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    for level, title, name in (("w01", W01_TITLE, "w01"), ("w07", W07_TITLE, "w07")):
        open_journey(pyquest_page, level, title)
        open_deck(pyquest_page, pyquest_page.locator("section.pq-journey"))
        dispatch_key(deck_frame(pyquest_page), "ArrowRight")
        expect(pyquest_page.locator(PROGRESS)).to_have_attribute("aria-valuenow", "2", timeout=5_000)
        assert pyquest_page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "无横向溢出"
        shot(pyquest_page, f"{width}x{height}-{name}")
        pyquest_page.locator(BACK).click()
        journey_back_and_settled(pyquest_page, level, title)
        pyquest_page.locator("[data-pq-journey-back]").click()
        expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def test_deck_mode_reduced_motion_has_no_transition_or_animation(pyquest_page: Page, pyquest_url: str) -> None:
    """系统 prefers-reduced-motion: reduce 下：模式入场的推入动画与进度条的宽度过渡都被关掉（动效减弱约束）。"""
    pyquest_page.emulate_media(reduced_motion="reduce")
    start_game(pyquest_page, pyquest_url)
    open_journey(pyquest_page, "w01", W01_TITLE)
    open_deck(pyquest_page, pyquest_page.locator("section.pq-journey"))
    viewport = pyquest_page.locator(f"{MODE} .pq-deck__viewport")
    expect(viewport).to_have_css("animation-name", "none")
    fill = pyquest_page.locator(f"{PROGRESS} .pq-deck__progress-fill")
    expect(fill).to_have_css("transition-duration", "0s")
    dispatch_key(deck_frame(pyquest_page), "ArrowRight")
    expect(pyquest_page.locator(PROGRESS)).to_have_attribute("aria-valuenow", "2", timeout=5_000)
    expect(fill).to_have_css("transition-duration", "0s")


# ---------------------------------------------------------------- 运行场：无框代码面板 + 统一离线提示


def test_playground_beat_is_a_frameless_game_styled_panel_with_unified_offline_notice(pyquest_page: Page, pyquest_url: str) -> None:
    """运行场节拍（CDN 被阻断）：皮肤容器与宿主页 iframe 都没有边框 / 阴影 / 白底（无框）；宿主页 .py-playground 无边框无阴影、
    底色羊皮纸（不是课件自带的白卡）；代码区 textarea 是卡纸底墨字等宽字体；「运行场需要联网」告警条 role=status、
    危险色字 + 羊皮纸底；预期输出卡是卡纸色；离线不加载运行按钮。"""
    pyquest_page.route("**/cdn.jsdelivr.net/**", lambda route: route.abort())
    start_game(pyquest_page, pyquest_url)
    region = open_journey(pyquest_page, "w01", W01_TITLE)
    playground_beat(pyquest_page, region)
    card = region.locator("[data-pq-beat-kind='playground']")
    expect(card).to_be_visible(timeout=15_000)
    wrap = card.locator("[data-pq-skin-host='playground']")
    expect(wrap).to_have_count(1)
    expect(wrap.locator(".pq-skin__bar")).to_have_count(0), "运行场不建工具条（组件自带标题条）"
    for selector in (f"{GAME} [data-pq-skin-host='playground']", f"{GAME} iframe[data-pq-playground-host]"):
        node = pyquest_page.locator(selector)
        expect(node).to_have_css("border-top-width", "0px")
        expect(node).to_have_css("box-shadow", "none")
    expect(wrap).to_have_css("background-color", "rgba(0, 0, 0, 0)")

    host = pyquest_page.frame_locator(f"{GAME} iframe[data-pq-playground-host]")
    expect(host.locator("body")).to_have_attribute("data-pq-playground-state", "offline", timeout=15_000)
    panel = host.locator(".py-playground")
    expect(panel).to_have_css("border-top-width", "0px")
    expect(panel).to_have_css("box-shadow", "none")
    expect(panel).to_have_css("background-color", PARCHMENT), "无白框：面板底色是羊皮纸"
    editor = host.locator(".py-playground textarea")
    expect(editor).to_have_css("background-color", PAPER)
    expect(editor).to_have_css("color", INK)
    assert "JetBrains Mono" in editor.evaluate("el => getComputedStyle(el).fontFamily")
    notice = host.locator("[data-pq-playground-notice]")
    expect(notice).to_have_text("运行场需要联网")
    expect(notice).to_have_attribute("role", "status")
    expect(notice).to_be_visible()
    expect(notice).to_have_css("color", DANGER)
    expect(notice).to_have_css("background-color", PARCHMENT)
    expect(notice).to_have_css("font-weight", "600")
    expect(host.locator("[data-pq-playground-expect]")).to_have_css("background-color", PAPER)
    expect(host.locator(".py-playground .pg-btn.run")).to_have_count(0)
