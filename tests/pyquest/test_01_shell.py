"""T01 · 骨架：挂载页、游戏窗口、主菜单、冒险档案、即时导航生命周期。

接缝：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动。
只通过玩家可见的 UI 断言，不碰模块内部。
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
MATERIAL_CHROME = ".md-header, .md-tabs, .md-footer, .md-sidebar--primary, .md-sidebar--secondary, .md-top"


def open_game(page: Page, pyquest_url: str) -> None:
    # 冷启动：首次进页要串行拉全部模块脚本，机器负载下 load / 静默都可能很慢。等「游戏已挂载」这个真实条件，
    # 不用 networkidle 的 500 ms 静默启发式；导航给 60 s 预算（冷启动首个 goto 是本文件最易超时的一步）
    page.goto(pyquest_url, timeout=60_000)
    page.wait_for_selector(f"{GAME} .pq-titlebar", state="visible", timeout=30_000)


def archive_in_browser(page: Page) -> dict | None:
    raw = page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY)
    return None if raw is None else json.loads(raw)


def wait_for_frame_to_fit(page: Page, width: int, height: int) -> dict:
    """舞台窗口必须整体落在视口内（即时导航返回后布局可能晚一帧，这里最多等 5 秒）。"""
    page.wait_for_function(
        """([w, h]) => { const r = document.querySelector('[data-pyquest-game] .pq-frame').getBoundingClientRect();
                        return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= w && r.bottom <= h; }""",
        arg=[width, height],
    )
    box = page.locator(f"{GAME} .pq-frame").bounding_box()
    assert box is not None
    return box


def test_mount_page_renders_game_window_and_hides_material_chrome(pyquest_page: Page, pyquest_url: str) -> None:
    """/pyquest/ 只渲染游戏窗口：纤细标题栏 + 舞台，Material 外壳不可见，无横向滚动。"""
    open_game(pyquest_page, pyquest_url)

    expect(pyquest_page.locator("body")).to_have_class(re.compile(r"\bpq-active\b"))
    for selector in MATERIAL_CHROME.split(", "):
        expect(pyquest_page.locator(selector)).to_be_hidden()

    stage = pyquest_page.locator(f"{GAME} .pq-stage")
    expect(stage).to_be_visible()
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    expect(pyquest_page.locator(f"{GAME} .pq-logo")).to_have_text("蟒蛇远征")

    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


@pytest.mark.parametrize(("width", "height"), [(1366, 768), (1920, 1080)])
def test_stage_fits_viewport_below_title_bar(pyquest_page: Page, pyquest_url: str, width: int, height: int) -> None:
    """1600×900 逻辑舞台按 min(可用宽/1600, 可用高/900) 缩放：整窗在 16:9 显示器上完整可见、居中、无滚动。"""
    open_game(pyquest_page, pyquest_url)
    pyquest_page.set_viewport_size({"width": width, "height": height})
    # 缩放在下一帧才落位（resize → Game#resize → rAF layout）：等两帧再量，否则量的是上一档视口的盒子
    pyquest_page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    wait_for_frame_to_fit(pyquest_page, width, height)

    titlebar = pyquest_page.locator(f"{GAME} .pq-titlebar").bounding_box()
    frame = pyquest_page.locator(f"{GAME} .pq-frame").bounding_box()
    assert titlebar is not None and frame is not None
    assert titlebar["height"] <= 60, "标题栏必须纤细"
    assert titlebar["y"] + titlebar["height"] <= frame["y"], "标题栏在舞台上方"
    assert frame["x"] >= 0 and frame["y"] >= 0
    assert frame["x"] + frame["width"] <= width, "舞台右缘不得超出视口"
    assert frame["y"] + frame["height"] <= height, "舞台下缘不得超出视口"
    assert abs(frame["width"] / frame["height"] - 16 / 9) < 0.01, "保持 16:9"
    assert abs(frame["x"] + frame["width"] / 2 - width / 2) <= 2, "水平居中"
    # 等比缩放取满可用空间：高度或宽度至少一侧接近用尽
    assert frame["height"] >= (height - titlebar["height"]) * 0.9 or frame["width"] >= width * 0.9

    stage = pyquest_page.locator(f"{GAME} .pq-stage")
    expect(stage).to_have_css("width", "1600px")
    expect(stage).to_have_css("height", "900px")
    assert stage.evaluate("el => getComputedStyle(el).transform") != "none", "舞台必须被 transform 缩放"
    stage_box = stage.bounding_box()
    assert stage_box is not None
    assert abs(stage_box["width"] - frame["width"]) <= 1 and abs(stage_box["height"] - frame["height"]) <= 1
    assert pyquest_page.evaluate(
        "document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight"
    )


def test_fullscreen_button_enters_and_exits_with_recalculation(pyquest_page: Page, pyquest_url: str) -> None:
    """标题栏全屏按钮对挂载根进入/退出全屏；fullscreenchange 后重算缩放，按钮状态同步。"""
    open_game(pyquest_page, pyquest_url)
    root = pyquest_page.locator(GAME)
    button = pyquest_page.get_by_role("button", name="全屏", exact=True)
    frame = pyquest_page.locator(f"{GAME} .pq-frame")
    expect(button).to_have_attribute("aria-pressed", "false")
    windowed = frame.bounding_box()
    assert windowed is not None

    button.click()
    pyquest_page.wait_for_function("document.fullscreenElement === document.querySelector('[data-pyquest-game]')")
    expect(root).to_have_class(re.compile(r"\bpq-is-fullscreen\b"))
    expect(button).to_have_attribute("aria-pressed", "true")
    full = frame.bounding_box()
    assert full is not None
    assert full != windowed, "全屏下留白不同，舞台必须被重算"
    assert full["x"] >= 0 and full["y"] >= 0
    assert full["x"] + full["width"] <= 1366 and full["y"] + full["height"] <= 768

    button.click()
    pyquest_page.wait_for_function("document.fullscreenElement === null")
    expect(root).not_to_have_class(re.compile(r"pq-is-fullscreen"))
    expect(button).to_have_attribute("aria-pressed", "false")
    assert frame.bounding_box() == windowed

    # 浏览器以 Esc 等方式退出时也只走 fullscreenchange：手动派发不得改变状态或报错
    pyquest_page.evaluate("document.dispatchEvent(new Event('fullscreenchange'))")
    expect(button).to_have_attribute("aria-pressed", "false")


def test_narrow_viewport_reflows_stage_and_shows_rotate_hint(pyquest_page: Page, pyquest_url: str) -> None:
    """窗口宽度 ≤700px：舞台 100%×100% 纵向滚动列并提示「横屏体验更佳」；加宽后恢复等比缩放。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    open_game(pyquest_page, pyquest_url)
    root = pyquest_page.locator(GAME)
    stage = pyquest_page.locator(f"{GAME} .pq-stage")
    expect(root).to_have_class(re.compile(r"\bpq-narrow\b"))
    expect(stage).to_have_css("transform", "none")
    expect(pyquest_page.get_by_text("横屏体验更佳", exact=True)).to_be_visible()
    frame = pyquest_page.locator(f"{GAME} .pq-frame").bounding_box()
    assert frame is not None and frame["x"] >= 0 and frame["x"] + frame["width"] <= 390
    for index in range(pyquest_page.locator(f"{GAME} .pq-menu .pq-btn").count()):
        box = pyquest_page.locator(f"{GAME} .pq-menu .pq-btn").nth(index).bounding_box()
        assert box is not None and box["x"] + box["width"] <= 390, "按钮不得横向溢出"
    assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    pyquest_page.set_viewport_size({"width": 700, "height": 900})
    expect(root).to_have_class(re.compile(r"\bpq-narrow\b"))
    pyquest_page.set_viewport_size({"width": 701, "height": 900})
    expect(root).not_to_have_class(re.compile(r"\bpq-narrow\b"))
    expect(pyquest_page.get_by_text("横屏体验更佳", exact=True)).to_be_hidden()
    assert stage.evaluate("el => getComputedStyle(el).transform") != "none"


ARCHIVE_FIELDS = {
    "version", "levelId", "settings", "coins", "rngState", "inventory", "skins", "activeSkin", "doubleArmed",
    "levels", "labs", "achievements", "drops", "createdAt", "updatedAt",
}


def test_start_game_creates_archive_and_returning_player_can_continue(pyquest_page: Page, pyquest_url: str) -> None:
    """开始游戏建立 GDD §13 形状的冒险档案（唯一存储键）；回访出现继续游戏 / 新游戏，新游戏需二次确认。"""
    open_game(pyquest_page, pyquest_url)
    expect(pyquest_page.get_by_role("button", name="开始游戏", exact=True)).to_be_visible()
    expect(pyquest_page.get_by_role("button", name="继续游戏", exact=True)).to_have_count(0)
    expect(pyquest_page.get_by_role("button", name="新游戏", exact=True)).to_have_count(0)
    assert archive_in_browser(pyquest_page) is None

    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    archive = archive_in_browser(pyquest_page)
    assert archive is not None
    assert set(archive) == ARCHIVE_FIELDS
    assert archive["version"] == 1 and archive["coins"] == 0 and archive["levelId"] == "w01"
    assert archive["settings"] == {"reducedMotion": False, "sfx": True, "music": True}
    assert isinstance(archive["rngState"], int) and 0 < archive["rngState"] <= 0xFFFFFFFF
    assert archive["inventory"] == {} and archive["skins"] == ["default"] and archive["activeSkin"] == "default"
    assert archive["doubleArmed"] is False and archive["levels"] == {} and archive["labs"] == {}
    assert archive["achievements"] == {"claimed": []} and archive["drops"] == {"misses": 0, "pending": []}
    assert archive["createdAt"] == archive["updatedAt"]
    game_keys = pyquest_page.evaluate("Object.keys(window.localStorage).filter(k => /pq|pyquest/i.test(k))")
    assert game_keys == [ARCHIVE_KEY], "全游戏只允许一个存储键"
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text("0")

    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    expect(pyquest_page.get_by_role("button", name="继续游戏", exact=True)).to_be_visible()
    expect(pyquest_page.get_by_role("button", name="新游戏", exact=True)).to_be_visible()
    expect(pyquest_page.get_by_role("button", name="开始游戏", exact=True)).to_have_count(0)
    first_created = archive_in_browser(pyquest_page)["createdAt"]

    pyquest_page.get_by_role("button", name="新游戏", exact=True).click()
    dialog = pyquest_page.get_by_role("dialog", name="新游戏", exact=True)
    expect(dialog).to_be_visible()
    expect(dialog.get_by_role("button", name="确认新游戏", exact=True)).to_be_focused()
    dialog.get_by_role("button", name="取消", exact=True).click()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(pyquest_page.get_by_role("button", name="新游戏", exact=True)).to_be_focused()  # 焦点归还给触发按钮
    assert archive_in_browser(pyquest_page)["createdAt"] == first_created, "取消不得动档案"

    pyquest_page.get_by_role("button", name="新游戏", exact=True).click()
    pyquest_page.get_by_role("button", name="确认新游戏", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert archive_in_browser(pyquest_page)["createdAt"] != first_created


def upload_archive(page: Page, name: str, payload: bytes) -> None:
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files(
        {"name": name, "mimeType": "application/json", "buffer": payload}
    )


def test_archive_export_import_roundtrip_rejects_corruption_and_clear_needs_confirm(pyquest_page: Page, pyquest_url: str) -> None:
    """导出即存档原样；导入 = 解析 → 全量校验 → 确认 → 替换；损坏/版本错/负金币被拒且进度不变；清档需二次确认。"""
    open_game(pyquest_page, pyquest_url)
    pyquest_page.get_by_role("button", name="冒险档案", exact=True).click()
    empty_screen = pyquest_page.get_by_role("region", name="冒险档案", exact=True)
    expect(empty_screen).to_contain_text("尚无冒险档案")
    expect(pyquest_page.get_by_role("button", name="导出档案", exact=True)).to_be_disabled()
    expect(pyquest_page.get_by_role("button", name="清档", exact=True)).to_have_count(0)

    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.get_by_role("button", name="冒险档案", exact=True).click()
    screen = pyquest_page.get_by_role("region", name="冒险档案", exact=True)
    expect(screen).to_contain_text("建档时间")
    stored_before = pyquest_page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY)

    with pyquest_page.expect_download() as download_info:
        pyquest_page.get_by_role("button", name="导出档案", exact=True).click()
    download = download_info.value
    assert download.suggested_filename == "pyquest-archive-v1.json"
    exported_bytes = Path(download.path()).read_bytes()
    exported = json.loads(exported_bytes)
    assert exported == archive_in_browser(pyquest_page), "导出必须是存档原样"
    expect(pyquest_page.get_by_role("status")).to_contain_text("已导出")

    alert = pyquest_page.get_by_role("alert")
    upload_archive(pyquest_page, "broken.json", b"{broken")
    expect(alert).to_contain_text("档案损坏")
    upload_archive(pyquest_page, "array.json", b"[1,2,3]")
    expect(alert).to_contain_text("不是有效的档案对象")
    upload_archive(pyquest_page, "future.json", json.dumps({**exported, "version": 2}).encode())
    expect(alert).to_contain_text("版本 2")
    upload_archive(pyquest_page, "negative.json", json.dumps({**exported, "coins": -5}).encode())
    expect(alert).to_contain_text("金币")
    upload_archive(pyquest_page, "settings.json", json.dumps({**exported, "settings": {"reducedMotion": "yes"}}).encode())
    expect(alert).to_contain_text("设置")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)  # 非法档案不得进入确认步骤
    assert pyquest_page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY) == stored_before

    valid = json.dumps({**exported, "coins": 120, "levelId": "w03"}).encode()
    upload_archive(pyquest_page, "valid.json", valid)
    dialog = pyquest_page.get_by_role("dialog", name="导入冒险档案", exact=True)
    expect(dialog).to_contain_text("120")
    expect(dialog).to_contain_text("w03")
    dialog.get_by_role("button", name="取消", exact=True).click()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    assert pyquest_page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY) == stored_before, "取消不得替换"

    upload_archive(pyquest_page, "valid.json", valid)
    pyquest_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(pyquest_page.get_by_role("status")).to_contain_text("导入完成")
    assert archive_in_browser(pyquest_page)["coins"] == 120
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text("120")
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    expect(pyquest_page.get_by_role("button", name="继续游戏", exact=True)).to_be_visible()
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text("120")

    pyquest_page.get_by_role("button", name="冒险档案", exact=True).click()
    pyquest_page.get_by_role("button", name="清档", exact=True).click()
    confirm = pyquest_page.get_by_role("dialog", name="清档", exact=True)
    expect(confirm).to_be_visible()
    confirm.get_by_role("button", name="取消", exact=True).click()
    assert archive_in_browser(pyquest_page)["coins"] == 120, "取消清档不得动档案"
    pyquest_page.get_by_role("button", name="清档", exact=True).click()
    pyquest_page.get_by_role("button", name="确认清档", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    expect(pyquest_page.get_by_role("button", name="开始游戏", exact=True)).to_be_visible()
    expect(pyquest_page.get_by_role("button", name="继续游戏", exact=True)).to_have_count(0)
    assert archive_in_browser(pyquest_page) is None
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text("0")


def menu_button(page: Page, name: str):
    """主菜单里的按钮（标题栏也有一个「设置」，需限定在主菜单区域内）。"""
    return page.get_by_role("region", name="主菜单", exact=True).get_by_role("button", name=name, exact=True)


def test_reduced_motion_setting_persists_and_suppresses_animation(pyquest_page: Page, pyquest_url: str) -> None:
    """动效减弱开关随档案持久化并杀掉过渡；音效 / 音乐同为可用开关（行为见 test_07_audio）；系统偏好同样生效。"""
    open_game(pyquest_page, pyquest_url)
    root = pyquest_page.locator(GAME)
    expect(root).not_to_have_class(re.compile(r"pq-reduced-motion"))
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    menu_button(pyquest_page, "设置").click()
    screen = pyquest_page.get_by_role("region", name="设置", exact=True)
    expect(screen).to_be_visible()
    toggle = screen.get_by_role("checkbox", name="动效减弱", exact=True)
    expect(toggle).not_to_be_checked()
    for name in ("音效", "音乐"):
        box = screen.get_by_role("checkbox", name=name, exact=True)
        expect(box).to_be_checked()
        expect(box).not_to_be_disabled()

    button = screen.get_by_role("button", name="完成", exact=True)
    assert button.evaluate("el => getComputedStyle(el).transitionDuration") != "0s"
    toggle.check()
    expect(root).to_have_class(re.compile(r"\bpq-reduced-motion\b"))
    expect(button).to_have_css("transition-duration", "0s")
    pyquest_page.get_by_role("button", name="完成", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    assert archive_in_browser(pyquest_page)["settings"]["reducedMotion"] is True

    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    expect(root).to_have_class(re.compile(r"\bpq-reduced-motion\b"))

    # 标题栏设置按钮以弹窗打开；Esc 关闭并把焦点还给按钮
    trigger = pyquest_page.locator(f"{GAME} [data-pq-settings]")
    trigger.click()
    dialog = pyquest_page.get_by_role("dialog", name="设置", exact=True)
    expect(dialog.get_by_role("checkbox", name="动效减弱", exact=True)).to_be_checked()
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(trigger).to_be_focused()

    # 关掉用户开关后，系统级 prefers-reduced-motion 仍应生效
    menu_button(pyquest_page, "设置").click()
    pyquest_page.get_by_role("checkbox", name="动效减弱", exact=True).uncheck()
    expect(root).not_to_have_class(re.compile(r"pq-reduced-motion"))
    pyquest_page.emulate_media(reduced_motion="reduce")
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    expect(root).to_have_class(re.compile(r"\bpq-reduced-motion\b"))
    assert archive_in_browser(pyquest_page)["settings"]["reducedMotion"] is False, "系统偏好不得改写用户设置"


def test_instant_navigation_destroys_and_recreates_game_without_duplicates(
    pyquest_page: Page, pyquest_server: str
) -> None:
    """navigation.instant 进入游戏页即时挂载；离开（后退）旧实例销毁、body 钩子清除；返回（前进）重建且监听不重复。"""
    # 从经典课程笔记页（无内联 JSON 脚本）经侧栏入口即时进入；/python/ 自身 hide: navigation
    pyquest_page.goto(f"{pyquest_server}python/introduction/")
    pyquest_page.wait_for_load_state("networkidle")
    pyquest_page.get_by_role("link", name="蟒蛇远征 · 闯关", exact=True).click()
    pyquest_page.wait_for_function("location.pathname === '/courses-wiki/pyquest/'")
    expect(pyquest_page.locator(f"{GAME} .pq-titlebar")).to_be_visible()
    expect(pyquest_page.locator("body")).to_have_class(re.compile(r"\bpq-active\b"))
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.evaluate("window.__pqSessionMarker = 'kept'")  # 完整刷新会丢掉它；即时导航不会

    for _ in range(2):
        pyquest_page.go_back()
        pyquest_page.wait_for_function("location.pathname === '/courses-wiki/python/introduction/'")
        pyquest_page.wait_for_load_state("networkidle")
        expect(pyquest_page.locator(".md-header")).to_be_visible()
        expect(pyquest_page.locator("body")).not_to_have_class(re.compile(r"pq-active"))
        expect(pyquest_page.locator(f"{GAME} .pq-titlebar")).to_have_count(0)
        assert pyquest_page.evaluate("window.PyQuestGame.active") is None, "离开后不得残留游戏实例"
        assert pyquest_page.evaluate("window.__pqSessionMarker") == "kept"

        pyquest_page.go_forward()
        pyquest_page.wait_for_function("location.pathname === '/courses-wiki/pyquest/'")
        expect(pyquest_page.locator(f"{GAME} .pq-titlebar")).to_be_visible()
        expect(pyquest_page.locator(f"{GAME} .pq-titlebar")).to_have_count(1)
        expect(pyquest_page.locator("body")).to_have_class(re.compile(r"\bpq-active\b"))
        expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
        assert pyquest_page.evaluate("window.__pqSessionMarker") == "kept"
        assert archive_in_browser(pyquest_page) is not None
        # Material 换页会同步 <head>：被移除的样式表必须已重新注入，舞台才可能贴合视口
        wait_for_frame_to_fit(pyquest_page, 1366, 768)

        # 监听不重复：标题栏设置只弹一个对话框，Esc 只关一个；视口变化后舞台仍然贴合
        trigger = pyquest_page.locator(f"{GAME} [data-pq-settings]")
        trigger.click()
        expect(pyquest_page.get_by_role("dialog")).to_have_count(1)
        pyquest_page.keyboard.press("Escape")
        expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
        pyquest_page.set_viewport_size({"width": 1920, "height": 1080})
        wait_for_frame_to_fit(pyquest_page, 1920, 1080)
        pyquest_page.set_viewport_size({"width": 1366, "height": 768})
        expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
        expect(pyquest_page.get_by_role("button", name="继续游戏", exact=True)).to_be_visible()


def test_about_screen_describes_game_without_grading_policy_and_links_course_home(pyquest_page: Page, pyquest_url: str) -> None:
    """关于屏说明游戏与冒险档案的性质，提供课程主页链接；任何游戏文案不出现成绩构成 / 评分比例 / 考核方式。"""
    open_game(pyquest_page, pyquest_url)
    pyquest_page.get_by_role("button", name="关于", exact=True).click()
    about = pyquest_page.get_by_role("region", name="关于", exact=True)
    expect(about).to_contain_text("闯关游戏")
    expect(about.get_by_role("link", name="返回《Python 程序设计》课程主页", exact=True)).to_have_attribute(
        "href", re.compile(r"/courses-wiki/python/$")
    )
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.get_by_role("button", name="冒险档案", exact=True).click()
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    menu_button(pyquest_page, "设置").click()
    pyquest_page.get_by_role("button", name="完成", exact=True).click()
    for forbidden in ("成绩构成", "评分比例", "考核方式", "zg-", "智域守望"):
        assert forbidden not in pyquest_page.locator(GAME).inner_text()


def test_non_game_pages_load_no_pyquest_assets(pyquest_page: Page, pyquest_server: str, network_log: list[str]) -> None:
    """/python/ 只加载单个加载器：不注入任何游戏样式/模块，全局对象不存在，但导航里有入口。"""
    pyquest_page.goto(f"{pyquest_server}python/")
    pyquest_page.wait_for_load_state("networkidle")

    pyquest_assets = [u for u in network_log if "/javascripts/pyquest/" in u or "/stylesheets/pyquest/" in u]
    assert pyquest_assets == []
    assert any(u.endswith("/courses-wiki/javascripts/pyquest-loader.js") for u in network_log), "加载器本身随站点加载"
    assert pyquest_page.evaluate("window.PyQuestCore") is None
    assert pyquest_page.evaluate("window.PyQuestGame") is None
    expect(pyquest_page.locator("body")).not_to_have_class(re.compile(r"pq-active"))
    expect(pyquest_page.locator("link[href*='stylesheets/pyquest/'], script[src*='javascripts/pyquest/']")).to_have_count(0)

    # 站点导航出现入口（/python/ 自身 hide: navigation，所以在模块页上检查侧栏可见）
    pyquest_page.goto(f"{pyquest_server}python/v2/m0/")
    pyquest_page.wait_for_load_state("networkidle")
    entry = pyquest_page.get_by_role("link", name="蟒蛇远征 · 闯关", exact=True)
    expect(entry).to_be_visible()
    assert entry.evaluate("a => a.href").endswith("/courses-wiki/pyquest/")
    assert [u for u in network_log if "/javascripts/pyquest/" in u or "/stylesheets/pyquest/" in u] == []
