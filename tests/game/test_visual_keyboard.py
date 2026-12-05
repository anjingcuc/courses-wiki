"""视觉第三轮 T05（工单 #91 §1）：键盘与焦点——直角终端对键盘是否友好。

接缝与 T04 相同：构建后的真实课程主页（game_url），只读公开结果——document.activeElement、:focus-visible 与截图。
终端层（ADR-0004）把按钮与面板改成了直角细描边的工业终端，这里核对三件事：
- 焦点环真的看得见：截取元素四周的画框数青色像素（而不是只读计算样式——世界层区域视图条的 clip-path 会把 outline
  整个裁掉，而计算样式仍报 solid）；聚焦前后画框里青色像素的增加量就是焦点环。
- 弹层打开时焦点留在弹层里（Tab / Shift+Tab 在对话框内循环），关闭后回到触发元素。
- Tab 顺序顺着阅读顺序；补给站购买后整屏重绘，焦点仍落在同一张道具卡上。
不读取任何私有函数，不为视觉层新增测试接口。
"""

from __future__ import annotations

from io import BytesIO

import pytest
from PIL import Image, ImageChops, ImageDraw
from playwright.sync_api import Locator, Page, expect

from test_t02_economy import read_archive, write_archive
from test_t15_finale import callout, open_fresh_map, open_game


pytestmark = pytest.mark.game

CYAN = "rgb(84, 244, 255)"
# 焦点环落在画框里的最少青色像素：2px 描边经舞台缩放约 1.7px，一个 90×38 的按钮周长约 260px；
# 30 远低于它，又高于相邻装饰（角标、描边）在聚焦前后的任何抖动。
RING_MIN_PIXELS = 30
MARGIN = 6


def cyan_pixels(shot: bytes, exclude: tuple[int, int, int, int] | None = None) -> int:
    """截图里青色系（蓝、绿通道都远高于红）的像素数；exclude 是截图坐标里要剔除的内框（元素自身）。"""
    with Image.open(BytesIO(shot)) as image:
        red, green, blue = image.convert("RGB").split()
    mask = ImageChops.multiply(
        ImageChops.multiply(
            ImageChops.subtract(blue, red).point(lambda value: 255 if value >= 60 else 0),
            ImageChops.subtract(green, red).point(lambda value: 255 if value >= 40 else 0),
        ),
        blue.point(lambda value: 255 if value >= 120 else 0),
    )
    if exclude is not None:
        ImageDraw.Draw(mask).rectangle(exclude, fill=0)
    return mask.histogram()[255]


def frame_pixels(page: Page, locator: Locator, *, margin: int = MARGIN, band: int | None = None) -> int:
    """元素四周 margin 像素的画框里的青色像素数——终端层按钮的 outline 在边框盒之外，落在这里；
    band 给出时改为数元素盒子外沿 band 像素的一圈（世界层区域视图条被 clip-path 裁掉 outline，焦点提示只能画在盒子内侧）。"""
    box = locator.bounding_box()
    assert box is not None, "元素不可见"
    left, top = int(box["x"] - margin), int(box["y"] - margin)
    clip = {"x": left, "y": top, "width": int(box["width"] + 2 * margin), "height": int(box["height"] + 2 * margin)}
    shot = page.screenshot(clip=clip)
    if band is None:
        exclude = (int(box["x"]) - left, int(box["y"]) - top, int(box["x"] + box["width"]) - left, int(box["y"] + box["height"]) - top)
    else:
        exclude = (margin + band, margin + band, margin + int(box["width"]) - band, margin + int(box["height"]) - band)
    return cyan_pixels(shot, exclude)


FOCUS_VISIBLE_JS = "node => node.matches(':focus-visible')"
OUTLINE_JS = "node => { const style = getComputedStyle(node); return { style: style.outlineStyle, color: style.outlineColor, width: style.outlineWidth }; }"


def assert_focus_ring_is_visible(page: Page, locator: Locator, label: str, *, elsewhere: Locator, band: int | None = None) -> None:
    """先把焦点放到别处数一次画框，再把焦点移到目标上数一次：差值就是看得见的焦点环；:focus-visible 必须匹配。"""
    elsewhere.focus()
    before = frame_pixels(page, locator, band=band)
    locator.focus()
    expect(locator).to_be_focused()
    assert locator.evaluate(FOCUS_VISIBLE_JS), f"{label} 用键盘聚焦时 :focus-visible 应匹配"
    after = frame_pixels(page, locator, band=band)
    assert after - before >= RING_MIN_PIXELS, f"{label} 的焦点环看不见：聚焦前后画框里的青色像素 {before} → {after}"
    outline = locator.evaluate(OUTLINE_JS)
    assert outline["style"] == "none" or outline["color"] == CYAN, f"{label} 若画 outline 应是青色：{outline}"


def test_main_menu_and_map_topbar_buttons_show_a_real_focus_ring_in_tab_order(game_page: Page, game_url: str) -> None:
    """主菜单：Tab 顺着 开始游戏 → 设置 → 冒险档案，每个直角按钮的焦点环都看得见；回车进入地图后顶栏的「补给站」同样。"""
    open_game(game_page, game_url)
    start = game_page.get_by_role("button", name="开始游戏", exact=True)
    settings = game_page.get_by_role("button", name="设置", exact=True)
    archive = game_page.get_by_role("button", name="冒险档案", exact=True)
    game_page.keyboard.press("Tab")
    expect(start).to_be_focused()
    for radius in (start, settings, archive):
        assert radius.evaluate("node => getComputedStyle(node).borderTopLeftRadius") == "0px"
    game_page.keyboard.press("Tab")
    expect(settings).to_be_focused()
    game_page.keyboard.press("Tab")
    expect(archive).to_be_focused()
    assert_focus_ring_is_visible(game_page, start, "主菜单「开始游戏」", elsewhere=archive)
    assert_focus_ring_is_visible(game_page, settings, "主菜单「设置」", elsewhere=start)
    assert_focus_ring_is_visible(game_page, archive, "主菜单「冒险档案」", elsewhere=settings)

    start.focus()
    game_page.keyboard.press("Enter")
    map_region = game_page.get_by_role("region", name="世界地图", exact=True)
    expect(map_region).to_be_visible()
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    shop_entry = map_region.get_by_role("button", name="补给站", exact=True)
    labs_entry = map_region.get_by_role("button", name="实验室", exact=True)
    game_page.evaluate("document.activeElement && document.activeElement.blur()")
    game_page.keyboard.press("Tab")
    expect(shop_entry).to_be_focused()
    game_page.keyboard.press("Tab")
    expect(labs_entry).to_be_focused()
    assert_focus_ring_is_visible(game_page, shop_entry, "顶栏「补给站」", elsewhere=labs_entry)


def test_settings_dialog_keeps_tab_inside_and_returns_focus_to_its_trigger(game_page: Page, game_url: str) -> None:
    """设置对话框打开时焦点落在它的第一个按钮上；Tab / Shift+Tab 只在对话框内循环（从「完成」绕回「减少动态效果」，
    反向亦然），连按一轮焦点从不落到弹层之外；Esc 关闭后回到触发它的顶栏「设置」。"""
    open_fresh_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    trigger = game_page.get_by_role("region", name="世界地图", exact=True).get_by_role("button", name="设置", exact=True)
    trigger.focus()
    game_page.keyboard.press("Enter")
    dialog = game_page.get_by_role("dialog", name="设置", exact=True)
    expect(dialog).to_be_visible()
    done = dialog.get_by_role("button", name="完成", exact=True)
    expect(done).to_be_focused()
    game_page.wait_for_timeout(350)
    assert_focus_ring_is_visible(game_page, done, "设置对话框「完成」", elsewhere=dialog.get_by_role("checkbox", name="减少动态效果", exact=True))

    first = dialog.get_by_role("checkbox", name="减少动态效果", exact=True)
    game_page.keyboard.press("Tab")
    expect(first).to_be_focused()
    game_page.keyboard.press("Shift+Tab")
    expect(done).to_be_focused()
    # 顺着一个完整的循环逐个核对：对话框里的可聚焦控件按阅读顺序是
    # 减少动态效果 → 渲染档位（当前选中的「自动」）→ 背景音乐 → 短音效 → 切换全屏 → 重播首次引导 → 完成。
    order = [
        ("checkbox", "减少动态效果"),
        ("radio", "自动"),
        ("checkbox", "背景音乐（原创合成）"),
        ("checkbox", "短音效"),
        ("button", "切换全屏"),
        ("button", "重播首次引导"),
        ("button", "完成"),
    ]
    for kind, name in order:
        game_page.keyboard.press("Tab")
        expect(dialog.get_by_role(kind, name=name, exact=True)).to_be_focused()
        assert dialog.evaluate("node => node.contains(document.activeElement)"), f"焦点逃出了设置对话框（应落在{name}）"
    # 反向再走一遍：从「完成」出发 Shift+Tab 逐个倒退到「减少动态效果」。
    for kind, name in reversed(order[:-1]):
        game_page.keyboard.press("Shift+Tab")
        expect(dialog.get_by_role(kind, name=name, exact=True)).to_be_focused()

    game_page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(trigger).to_be_focused()


def test_node_detail_panel_tab_order_follows_reading_order(game_page: Page, game_url: str) -> None:
    """键盘回车打开节点详情后，面板里的按钮顺着阅读顺序排列（进入情报站 → 开始试炼），两者的焦点环都看得见，
    且都完整落在视口内、不被别的元素盖住。"""
    open_fresh_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    node = game_page.get_by_role("button", name="终端裂谷", exact=True)
    node.focus()
    game_page.keyboard.press("Enter")
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    enter_intel = details.get_by_role("button", name="进入情报站", exact=True)
    start_trial = details.get_by_role("button", name="开始试炼", exact=True)
    expect(enter_intel).to_be_visible()
    game_page.wait_for_timeout(350)
    enter_intel.focus()
    game_page.keyboard.press("Tab")
    expect(start_trial).to_be_focused()
    game_page.keyboard.press("Shift+Tab")
    expect(enter_intel).to_be_focused()
    assert_focus_ring_is_visible(game_page, enter_intel, "节点详情「进入情报站」", elsewhere=start_trial)
    assert_focus_ring_is_visible(game_page, start_trial, "节点详情「开始试炼」", elsewhere=enter_intel)
    viewport = game_page.viewport_size
    for locator in (enter_intel, start_trial):
        box = locator.bounding_box()
        assert viewport and box and box["x"] >= MARGIN and box["y"] >= MARGIN and box["x"] + box["width"] <= viewport["width"] - MARGIN and box["y"] + box["height"] <= viewport["height"] - MARGIN, f"焦点环应完整落在视口内：{box}"


def test_region_buttons_keep_a_visible_focus_ring_despite_the_chamfer(game_page: Page, game_url: str) -> None:
    """世界层的区域视图条保留切角（clip-path 会把 outline 整个裁掉）：键盘聚焦时焦点提示改画在按钮盒子内侧的边缘一圈，
    聚焦前后这一圈的青色像素明显增加；Tab 顺序 曙光港区 → 系统中枢 → 暗潮深渊 → 地图总览。"""
    open_fresh_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    bar = game_page.locator(".zg-region-bar")
    buttons = [bar.get_by_role("button", name=name, exact=True) for name in ("曙光港区", "系统中枢", "暗潮深渊", "地图总览")]
    assert bar.locator(".zg-region-button").first.evaluate("node => getComputedStyle(node).clipPath.startsWith('polygon')"), "区域视图条应保留切角"
    # 区域视图条接在全部地标标签之后进入 DOM：从最后一个地标标签出发 Tab 依次落到四个区域按钮。
    game_page.locator(".zg-map-field .zg-node").last.focus()
    for expected in buttons:
        game_page.keyboard.press("Tab")
        expect(expected).to_be_focused()
    for index, button in enumerate(buttons):
        assert_focus_ring_is_visible(game_page, button, f"区域视图条「{('曙光港区', '系统中枢', '暗潮深渊', '地图总览')[index]}」", elsewhere=buttons[(index + 1) % 4], band=5)


def test_shop_purchase_by_keyboard_keeps_focus_on_the_same_item(game_page: Page, game_url: str) -> None:
    """补给站：Tab 依次走到「返回地图」与道具卡的购买按钮，回车购买后整屏重绘，焦点仍落在同一张道具卡的购买按钮上
    （而不是丢回文档开头）；再按 Tab 到下一张卡的按钮；买不起任何道具时焦点交给顶栏「返回地图」。余额与持有数照常入档。"""
    open_game(game_page, game_url)
    game_page.get_by_role("button", name="开始游戏", exact=True).click()
    archive = read_archive(game_page)
    archive["coins"] = 160
    write_archive(game_page, archive)
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    shop_entry = game_page.get_by_role("region", name="世界地图", exact=True).get_by_role("button", name="补给站", exact=True)
    shop_entry.focus()
    game_page.keyboard.press("Enter")
    shop = game_page.get_by_role("region", name="补给站", exact=True)
    expect(shop).to_be_visible()
    game_page.wait_for_timeout(350)
    buy_clue = shop.get_by_role("button", name="购买 线索卡 · 40 金币", exact=True)
    buy_solution = shop.get_by_role("button", name="购买 I 级解题卡 · 90 金币", exact=True)
    back = shop.get_by_role("button", name="返回地图", exact=True)
    game_page.keyboard.press("Tab")
    expect(back).to_be_focused()
    game_page.keyboard.press("Tab")
    expect(buy_clue).to_be_focused()
    assert_focus_ring_is_visible(game_page, buy_clue, "补给站「购买线索卡」", elsewhere=back)

    game_page.keyboard.press("Enter")
    expect(shop).to_contain_text("金币：120")
    assert read_archive(game_page)["inventory"]["clue"] == 1
    expect(buy_clue).to_be_focused()
    assert_focus_ring_is_visible(game_page, buy_clue, "购买后的「购买线索卡」", elsewhere=back)
    game_page.keyboard.press("Tab")
    expect(buy_solution).to_be_focused()

    # 90 金币买下解题卡后只剩 30：两张卡的购买按钮都禁用，焦点交给顶栏「返回地图」，而不是丢回文档。
    game_page.keyboard.press("Enter")
    expect(shop).to_contain_text("金币：30")
    assert read_archive(game_page)["inventory"]["solution"]["I"] == 1
    expect(back).to_be_focused()
