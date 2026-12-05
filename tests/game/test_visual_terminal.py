"""视觉第三轮 T04（ADR-0004）：界面几何按层分离与一色一职。

接缝与 T06 相同：构建后的真实课程主页（game_url），只读面板与按钮的计算样式和可访问名称——
终端层（主菜单、节点详情、对话框、按钮、补给站、荣耀殿堂、冒险档案、设置、实验室、裂隙与试炼）是直角加
1px 细描边的工业终端：半透明炭黑底、四角带 L 形角标与十字定位标，层次靠叠加与透明度而不靠厚阴影，模糊只留给模态层；
世界层（地图上的地标标签、轮廓环、区域视图条）保留自己的几何，不被终端规则波及。
一色一职：青色只表示选中、下一目标、可交互；琥珀黄只表示奖励、金币、成就、星尘；黄黑斜纹只出现在不可逆的确认按钮上。
动效约 150ms，面板切换 150–250ms，全部可被减少动态效果关闭。不读取任何私有函数，不为视觉层新增测试接口。
"""

from __future__ import annotations

import re

import pytest
from conftest import AMBER, CYAN
from playwright.sync_api import Locator, Page, expect

from test_t01_expedition import answer_key
from test_t02_economy import answer_trial
from test_t04_rift import answer_current_rift, completed_normal_archive, import_archive_and_continue, open_terminal_details
from test_t06_anomaly import solve_cache, spawn_and_enter
from test_t15_finale import callout, open_fresh_map, open_game


pytestmark = pytest.mark.game

# 大面板：主菜单、节点详情、对话框、补给站卡片、荣耀殿堂之外的档案面板、实验室卡片与场景、裂隙与试炼面板、首次引导条。
BIG_PANELS = (
    ".zg-menu-panel",
    ".zg-node-detail",
    ".zg-dialog",
    ".zg-shop-item",
    ".zg-archive-panel",
    ".zg-lab-card",
    ".zg-lab-challenge",
    ".zg-rift-chip-box",
    ".zg-rift-result-summary",
    ".zg-anomaly-brief",
    ".zg-anomaly-panel",
    ".zg-anomaly-reward",
    ".zg-question",
    ".zg-result-summary",
    ".zg-starboost-status",
    ".zg-tutorial",
)
# 面板内的小卡片：成就、复盘条目、关卡记录、设置行、试炼选项、裂隙芯片、异常缓存条目、实验模式与拓扑。
SMALL_CARDS = (
    ".zg-achievement",
    ".zg-review-item",
    ".zg-archive-level",
    ".zg-setting-row",
    ".zg-option",
    ".zg-rift-chip",
    ".zg-anomaly-cache-item",
    ".zg-lab-modes",
    ".zg-lab-topology",
)

PANEL_STYLE_JS = """
node => {
  const style = getComputedStyle(node);
  const shadows = [];
  if (style.boxShadow !== "none") {
    let depth = 0, start = 0;
    for (let index = 0; index < style.boxShadow.length; index += 1) {
      const char = style.boxShadow[index];
      if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
      else if (char === "," && depth === 0) { shadows.push(style.boxShadow.slice(start, index).trim()); start = index + 1; }
    }
    shadows.push(style.boxShadow.slice(start).trim());
  }
  return {
    radius: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius],
    clip: style.clipPath,
    borderWidth: style.borderTopWidth,
    borderStyle: style.borderTopStyle,
    blur: style.backdropFilter || style.webkitBackdropFilter || "",
    outerShadow: shadows.some((part) => !part.includes("inset")),
    layers: (style.backgroundImage.match(/linear-gradient\\(/g) || []).length,
    animation: style.animationName,
    duration: style.animationDuration,
  };
}
"""


def assert_terminal_panel(page: Page, selector: str, label: str, *, corner_marks: bool) -> None:
    """终端层面板：四角 0 圆角、无裁剪路径、1px 细描边、不模糊（模糊只留给模态遮罩）、没有外阴影；大面板另有开场动画与角标。"""
    panel = page.locator(selector).first
    expect(panel).to_be_visible()
    style = panel.evaluate(PANEL_STYLE_JS)
    context = f"{label}（{selector}）：{style}"
    assert style["radius"] == ["0px"] * 4, f"{context} 没有直角化"
    assert style["clip"] == "none", f"{context} 仍在用裁剪路径切角"
    assert style["borderWidth"] == "1px" and style["borderStyle"] == "solid", f"{context} 不是 1px 细描边"
    assert "blur" not in style["blur"], f"{context} 面板本体不应模糊（模糊只用在模态层）"
    assert not style["outerShadow"], f"{context} 靠厚阴影立层次，应改用叠加与透明度"
    if not corner_marks:
        return
    # 四角各一枚角标三角加两条 L 形边（3 层 × 4 角 = 12 层）。
    assert style["layers"] >= 12, f"{context} 四角缺少 L 形角标三角"
    assert style["animation"].startswith("zg-panel-"), f"{context} 没有面板切换动画"
    assert 0.15 <= float(style["duration"].removesuffix("s")) <= 0.25, f"{context} 面板切换应在 150–250ms"


def visit_core_screens(page: Page, game_url: str):
    """依次走到核心界面，逐块让出 (选择器, 标签, 是否大面板)：主菜单 → 地图（引导条、节点详情）→ 补给站 → 荣耀殿堂 →
    冒险档案 → 设置 → 实验室枢纽 → 实验场景。"""
    open_game(page, game_url)
    yield ".zg-menu-panel", "主菜单", True
    page.get_by_role("button", name="开始游戏", exact=True).click()
    map_region = page.get_by_role("region", name="世界地图", exact=True)
    expect(map_region).to_be_visible()
    yield ".zg-tutorial", "首次引导条", True
    page.get_by_role("note", name="首次引导", exact=True).get_by_role("button", name="跳过引导", exact=True).click()
    page.get_by_role("button", name="终端裂谷", exact=True).click()
    yield ".zg-node-detail", "节点详情", True
    page.get_by_role("button", name="补给站", exact=True).click()
    yield ".zg-shop-item", "补给站卡片", True
    page.get_by_role("button", name="返回地图", exact=True).click()
    page.get_by_role("button", name="荣耀殿堂", exact=True).click()
    yield ".zg-achievement", "荣耀殿堂成就卡", False
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="冒险档案", exact=True).click()
    yield ".zg-archive-panel", "冒险档案", True
    yield ".zg-archive-level", "关卡记录", False
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="设置", exact=True).click()
    yield ".zg-dialog", "设置对话框", True
    yield ".zg-setting-row", "设置行", False
    page.get_by_role("button", name="完成", exact=True).click()
    page.get_by_role("button", name="继续远征", exact=True).click()
    page.get_by_role("button", name="实验室", exact=True).click()
    yield ".zg-lab-card", "实验室卡片", True
    page.locator("[data-lab-id='file-signatures'] [data-scene-id='sig-pe-as-jpg']").click()
    yield ".zg-lab-challenge", "实验场景", True


def test_terminal_panels_on_core_screens_are_right_angled_industrial_terminals(game_page: Page, game_url: str) -> None:
    """主菜单、首次引导条、节点详情、补给站卡片、荣耀殿堂成就卡、冒险档案、关卡记录、设置对话框与设置行、
    实验室卡片与实验场景：直角、1px 细描边、不模糊、无厚阴影；大面板四角有 L 形角标并以 150–250ms 切入。"""
    for selector, label, big in visit_core_screens(game_page, game_url):
        assert_terminal_panel(game_page, selector, label, corner_marks=big)


def test_modal_layer_blurs_only_the_backdrop(game_page: Page, game_url: str) -> None:
    """模糊只用在模态层：遮罩毛玻璃，对话框本体用更不透明的填充。"""
    open_fresh_map(game_page, game_url)
    game_page.get_by_role("button", name="设置", exact=True).click()
    dialog = game_page.get_by_role("dialog", name="设置", exact=True)
    expect(dialog).to_be_visible()
    blur = dialog.evaluate("node => getComputedStyle(node).backdropFilter || getComputedStyle(node).webkitBackdropFilter || ''")
    assert "blur" not in blur, f"对话框本体不应模糊：{blur}"
    backdrop_blur = game_page.locator(".zg-modal-backdrop").evaluate("node => getComputedStyle(node).backdropFilter")
    assert "blur" in backdrop_blur, f"模态遮罩应有毛玻璃：{backdrop_blur}"
    panel = dialog.evaluate("node => getComputedStyle(node).backgroundColor")
    surface = dialog.evaluate("node => getComputedStyle(node.closest('.zg-screen') || document.body).backgroundColor")
    assert panel != surface, "对话框应靠更不透明的炭黑填充与背景区分"


def test_trial_rift_and_anomaly_panels_are_right_angled_industrial_terminals(game_page: Page, game_url: str) -> None:
    """题目卡与试炼选项、结算摘要与复盘条目、裂隙芯片选择框、裂隙结算摘要、异常简报 / 面板 / 奖励框与缓存条目
    同为直角终端面板。"""
    open_fresh_map(game_page, game_url)
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    assert_terminal_panel(game_page, ".zg-question", "题目卡", corner_marks=True)
    assert_terminal_panel(game_page, ".zg-option", "试炼选项", corner_marks=False)
    answer_trial(game_page, answer_key(), correct_answers=6)
    assert_terminal_panel(game_page, ".zg-result-summary", "试炼结算", corner_marks=True)
    assert_terminal_panel(game_page, ".zg-review-item", "复盘条目", corner_marks=False)

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_terminal_details(game_page)
    assert_terminal_panel(game_page, ".zg-starboost-status", "道具补星状态", corner_marks=True)
    game_page.get_by_role("button", name="进入裂隙模式", exact=True).click()
    assert_terminal_panel(game_page, ".zg-rift-chip-box", "裂隙芯片选择框", corner_marks=True)
    assert_terminal_panel(game_page, ".zg-rift-chip", "裂隙芯片", corner_marks=False)
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    answer_current_rift(game_page, answer_key())
    game_page.get_by_role("button", name="提交裂隙", exact=True).click()
    assert_terminal_panel(game_page, ".zg-rift-result-summary", "裂隙结算摘要", corner_marks=True)

    game_page.evaluate("localStorage.clear()")
    spawn_and_enter(game_page, game_url, kind_index=0)
    assert_terminal_panel(game_page, ".zg-anomaly-brief", "异常简报", corner_marks=True)
    assert_terminal_panel(game_page, ".zg-anomaly-panel", "异常面板", corner_marks=True)
    assert_terminal_panel(game_page, ".zg-anomaly-cache-item", "异常缓存条目", corner_marks=False)
    solve_cache(game_page)
    assert_terminal_panel(game_page, ".zg-anomaly-reward", "异常奖励框", corner_marks=True)


# ---------- 世界层 ----------

WORLD_STYLE_JS = """
node => {
  const style = getComputedStyle(node);
  return { radius: style.borderTopLeftRadius, clip: style.clipPath, borderColor: style.borderTopColor };
}
"""


def test_world_layer_keeps_its_own_geometry(game_page: Page, game_url: str) -> None:
    """世界层保留自己的几何：区域视图条仍是切角，地标标签仍是圆角渐变标签，轮廓环仍画在建筑轮廓上；
    终端层的直角化不波及它们，标签的悬停反馈（描边转青）照旧。"""
    open_fresh_map(game_page, game_url)
    game_page.get_by_role("note", name="首次引导", exact=True).get_by_role("button", name="跳过引导", exact=True).click()
    field = game_page.get_by_role("region", name="世界地图", exact=True)
    region_buttons = field.locator(".zg-region-button")
    expect(region_buttons).to_have_count(4)
    for style in region_buttons.evaluate_all("nodes => nodes.map((node) => (%s)(node))" % WORLD_STYLE_JS.strip()):
        assert style["clip"].startswith("polygon("), f"区域视图条应保留切角：{style}"
        assert style["radius"] == "0px", style

    node = field.locator("[data-level-id='terminal-rift']")
    label_style = node.evaluate(WORLD_STYLE_JS)
    assert label_style["clip"] == "none" and label_style["radius"] != "0px", f"地标标签应保持世界层自己的圆角标签：{label_style}"
    rings = field.locator(".zg-focus-ring")
    expect(rings.first).to_have_attribute("data-ring-level", "terminal-rift")
    assert rings.first.evaluate("node => node.tagName") == "polygon", "轮廓环仍应画在建筑轮廓上"
    node.hover()
    expect(node).to_have_css("border-top-color", CYAN)


# ---------- 面板内部：分舱式版面（规格 #86 §11） ----------

# 字段行的公开结果：标签（真标签取 .zg-field-label 的文字，CSS 按 data-field 生成的标签读数据属性——它带空的替代文本，
# 不进入可访问名称，也不改动文案）、值、行顶的细线宽度与字号。
FIELD_STYLE_JS = """
nodes => nodes.map((node) => {
  const style = getComputedStyle(node);
  const label = node.querySelector(".zg-field-label");
  return { label: label ? label.textContent.trim() : (node.dataset.field || ""), value: node.querySelector(".zg-field-value").textContent, line: style.borderTopWidth, size: style.fontSize };
})
"""
BODY_SIZE = 14


def detail_fields(details: Locator) -> list[dict]:
    return details.locator(".zg-field").evaluate_all(FIELD_STYLE_JS)


def test_node_detail_lays_out_its_information_as_labeled_fields(game_page: Page, game_url: str) -> None:
    """节点详情内部用分舱式版面：名称之下是带标签的字段行——状态、章节、裂隙——每行「标签 + 值」，行间一条细线；
    说明性文字压成一行小数据，不再是段落。文案一字不改：字段值与说明仍是原文；生成的标签只是纹理，不进入可访问名称。"""
    open_fresh_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    open_terminal_details(game_page)
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details.get_by_role("heading", name="终端裂谷", exact=True)).to_be_visible()
    rows = detail_fields(details)
    assert [(row["label"], row["value"]) for row in rows] == [
        ("状态", "当前可进入"),
        ("章节", "专题讲座 · 从 CLI 到 Agent"),
        ("裂隙", "裂隙模式随普通试炼完成开放。"),
    ], f"新档案的节点详情应是三行字段：{rows}"
    assert rows[0]["line"] == "0px" and all(row["line"] == "1px" for row in rows[1:]), f"字段行之间应是一条细线、首行之上没有线：{rows}"
    note = details.locator("p.zg-node-note")
    expect(note).to_have_text("原始星级尚未建立，可直接进入试炼。")
    assert float(note.evaluate("node => getComputedStyle(node).fontSize").removesuffix("px")) <= BODY_SIZE, "说明性文字应压成一行小数据"
    expect(details.locator("p:not(.zg-node-note)")).to_have_count(0)
    text = details.text_content()
    assert "状态" not in text and "章节" not in text, "生成的标签只是纹理，不应成为文案的一部分"


def test_node_detail_adds_a_history_field_once_a_trial_is_recorded(game_page: Page, game_url: str) -> None:
    """有成绩的节点详情多出「历史最高」一行：标签与值在自己的标签后拆成两段，拼回去与原文一字不差；裂隙一行报出已开放，
    补星记录的角色与可访问名称照旧，它的几行之间同样有细线。"""
    archive = completed_normal_archive(game_page, game_url)
    import_archive_and_continue(game_page, archive)
    open_terminal_details(game_page)
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    rows = detail_fields(details)
    assert [(row["label"], row["value"]) for row in rows] == [
        ("状态", "当前可进入"),
        ("章节", "专题讲座 · 从 CLI 到 Agent"),
        ("历史最高", "6 / 10 · 原始 1 星"),
        ("裂隙", "裂隙已开放 · 徽记尚未获得"),
    ], f"有成绩的节点详情应多出历史最高一行：{rows}"
    assert all(row["line"] == "1px" for row in rows[1:]), f"字段行之间应是一条细线：{rows}"
    assert details.get_by_text("历史最高 6 / 10 · 原始 1 星", exact=True).count() == 1, "历史最高一行拼回去应与原文一字不差"
    record = details.get_by_role("group", name="双重星级记录", exact=True)
    expect(record).to_be_visible()
    assert record.locator("p").first.evaluate("node => getComputedStyle(node).borderTopWidth") == "0px"
    assert all(line == "1px" for line in record.locator("p + p").evaluate_all("nodes => nodes.map((node) => getComputedStyle(node).borderTopWidth)")), "补星记录的几行之间应有细线"
    expect(details.locator("p:not(.zg-node-note):not(.zg-starboost-rule):not(.zg-starboost-status p)")).to_have_count(0)


# ---------- 一色一职 ----------

SELECTION_JS = """
node => {
  const style = getComputedStyle(node);
  const paints = [style.borderTopColor, style.backgroundColor, style.boxShadow, style.backgroundImage].join(" ");
  return { border: style.borderTopColor, paints };
}
"""


def assert_selection_is_cyan(page: Page, locator: Locator, label: str) -> None:
    """选中态是青色：描边转青（等约 150ms 的过渡落定再读），边、底、阴影里都不再出现琥珀黄。"""
    expect(locator).to_have_css("border-top-color", CYAN)
    style = locator.evaluate(SELECTION_JS)
    assert AMBER not in style["paints"], f"{label} 选中态不应再出现金色：{style}"


def test_selection_states_are_cyan_on_every_choosing_surface(game_page: Page, game_url: str) -> None:
    """试炼选项、实验室接入方式单选与依据选择按钮：选中后描边转青，没有金色；单选控件本身的强调色也是青。"""
    open_fresh_map(game_page, game_url)
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    question = game_page.get_by_role("group", name="当前题目", exact=True)
    question.locator(".zg-option input").first.check()
    assert_selection_is_cyan(game_page, question.locator(".zg-option:has(input:checked)"), "试炼选项")
    expect(question.locator(".zg-option input").first).to_have_css("accent-color", CYAN)

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="实验室", exact=True).click()
    game_page.locator("[data-lab-id='virtual-network'] [data-scene-id='net-nat-outbound']").click()
    modes = game_page.locator(".zg-lab-modes")
    modes.locator(".zg-lab-mode input").nth(1).check()
    assert_selection_is_cyan(game_page, modes.locator(".zg-lab-mode:has(input:checked)"), "接入方式单选")
    expect(modes.locator(".zg-lab-mode input").nth(1)).to_have_css("accent-color", CYAN)

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    game_page.locator("[data-lab-id='process-anomaly'] [data-scene-id='proc-parent-child']").click()
    choice = game_page.locator(".zg-lab-choice").first
    choice.click()
    expect(choice).to_have_attribute("aria-pressed", "true")
    assert_selection_is_cyan(game_page, choice, "依据选择按钮")


def test_rewards_are_amber(game_page: Page, game_url: str) -> None:
    """金币 HUD、补给站余额与价格、试炼结算的金币奖励、荣耀殿堂汇总都是琥珀黄。"""
    open_fresh_map(game_page, game_url)
    field = game_page.get_by_role("region", name="世界地图", exact=True)
    expect(field.locator(".zg-hud-item[data-hud-coins]")).to_have_css("color", AMBER)
    game_page.get_by_role("button", name="补给站", exact=True).click()
    shop = game_page.get_by_role("region", name="补给站", exact=True)
    expect(shop.locator(".zg-shop-balance")).to_have_css("color", AMBER)
    expect(shop.locator(".zg-shop-price").first).to_have_css("color", AMBER)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="荣耀殿堂", exact=True).click()
    expect(game_page.locator(".zg-hall-summary")).to_have_css("color", AMBER)
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(game_page, answer_key(), correct_answers=6)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result.locator(".zg-reward")).to_have_css("color", AMBER)
    expect(result.locator(".zg-star.is-lit").first).to_have_css("color", AMBER)


STRIPED_JS = """
scope => [...scope.querySelectorAll('*')]
  .filter((node) => getComputedStyle(node).backgroundImage.includes('repeating-linear-gradient'))
  .map((node) => (node.textContent || '').trim().slice(0, 14) || node.className)
"""


def assert_striped_danger(page: Page, locator: Locator, label: str) -> None:
    """黄黑斜纹：背景里有琥珀黄与近黑相间的斜纹条带。"""
    image = locator.evaluate("node => getComputedStyle(node).backgroundImage")
    assert "repeating-linear-gradient" in image, f"{label} 应带黄黑斜纹：{image}"
    assert AMBER in image, f"{label} 的斜纹应是琥珀黄：{image}"
    assert re.search(r"rgb\((\d+), (\d+), (\d+)\)", image) and "rgb(5, 8, 22)" in image, f"{label} 的斜纹应有近黑一色：{image}"


def test_yellow_black_stripes_mark_only_irreversible_confirmations(game_page: Page, game_url: str) -> None:
    """黄黑斜纹只表示危险与不可逆：「新的远征」「放弃裂隙」及其确认按钮带斜纹，同一屏的导出 / 保留 / 继续作答没有；
    管线组装台里被封存的破坏性命令卡不再是斜纹（它不是不可逆操作）。"""
    open_fresh_map(game_page, game_url)
    game_page.get_by_role("note", name="首次引导", exact=True).get_by_role("button", name="跳过引导", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    dialog = game_page.get_by_role("dialog", name="新的远征", exact=True)
    expect(dialog).to_be_visible()
    assert_striped_danger(game_page, dialog.get_by_role("button", name="确认开启新的远征", exact=True), "「确认开启新的远征」")
    for name in ("导出旧档案", "保留当前档案"):
        assert "repeating-linear-gradient" not in dialog.get_by_role("button", name=name, exact=True).evaluate("node => getComputedStyle(node).backgroundImage"), f"「{name}」不是不可逆操作，不应带斜纹"
    assert dialog.evaluate(STRIPED_JS) == ["确认开启新的远征"], "一屏最多一两处斜纹"
    dialog.get_by_role("button", name="保留当前档案", exact=True).click()

    game_page.get_by_role("button", name="继续远征", exact=True).click()
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(game_page, answer_key(), correct_answers=6)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    open_terminal_details(game_page)
    game_page.get_by_role("button", name="进入裂隙模式", exact=True).click()
    game_page.get_by_role("button", name="启动裂隙", exact=True).click()
    abandon = game_page.get_by_role("button", name="放弃裂隙", exact=True)
    assert_striped_danger(game_page, abandon, "裂隙「放弃裂隙」")
    abandon.click()
    confirm = game_page.get_by_role("dialog", name="放弃裂隙", exact=True)
    assert_striped_danger(game_page, confirm.get_by_role("button", name="确认放弃裂隙", exact=True), "「确认放弃裂隙」")
    assert confirm.evaluate(STRIPED_JS) == ["确认放弃裂隙"], "确认框里只有不可逆的那一个按钮带斜纹"
    confirm.get_by_role("button", name="继续作答", exact=True).click()

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="实验室", exact=True).click()
    game_page.locator("[data-lab-id='powershell-pipeline'] [data-scene-id='ps-filter-names']").click()
    sealed = game_page.locator(".zg-lab-cmd.is-sealed")
    expect(sealed).to_have_count(1)
    sealed_image = sealed.evaluate("node => getComputedStyle(node).backgroundImage")
    assert "repeating-linear-gradient" not in sealed_image, f"封存的命令卡不是不可逆操作，不应带警示斜纹：{sealed_image}"


# ---------- 动效 ----------

BUTTON_MOTION_JS = """
node => {
  const style = getComputedStyle(node);
  return {
    durations: style.transitionDuration.split(",").map((part) => part.trim()),
    border: style.borderTopColor,
    shadow: style.boxShadow,
    transform: style.transform,
    color: style.color,
    fill: style.backgroundColor,
  };
}
"""


def test_hover_press_and_panel_motion_are_short_and_yield_to_reduced_motion(game_page: Page, game_url: str) -> None:
    """悬停约 150ms：描边转青并在左侧亮起色条；按压约 150ms：黑白反转并下沉 1px；减少动态效果下全部关闭。"""
    open_fresh_map(game_page, game_url)
    button = game_page.get_by_role("region", name="世界地图", exact=True).get_by_role("button", name="补给站", exact=True)
    rest = button.evaluate(BUTTON_MOTION_JS)
    assert set(rest["durations"]) == {"0.15s"}, f"按钮的过渡应约 150ms：{rest['durations']}"
    assert rest["border"] != CYAN and CYAN not in rest["shadow"], f"静止时不应已是悬停态：{rest}"
    button.hover()
    expect(button).to_have_css("border-top-color", CYAN)
    expect(button).to_have_css("box-shadow", "rgb(84, 244, 255) 3px 0px 0px 0px inset")

    box = button.bounding_box()
    assert box is not None
    center = {"x": box["x"] + box["width"] / 2, "y": box["y"] + box["height"] / 2}
    game_page.mouse.move(center["x"], center["y"])
    game_page.mouse.down()
    try:
        expect(button).to_have_css("transform", "matrix(1, 0, 0, 1, 0, 1)")
        pressed = button.evaluate(BUTTON_MOTION_JS)
        assert pressed["color"] == "rgb(5, 8, 22)", f"按压应黑白反转为深色字：{pressed}"
        # 按住时移开指针再松开：不构成点击，按钮所在的界面留在原处，松开后的复位才读得到。
        game_page.mouse.move(2, 2)
    finally:
        game_page.mouse.up()
    game_page.mouse.move(center["x"], center["y"])
    expect(button).to_have_css("transform", "none")
    expect(button).to_have_css("color", "rgb(255, 255, 255)")

    game_page.get_by_role("button", name="设置", exact=True).click()
    dialog = game_page.get_by_role("dialog", name="设置", exact=True)
    expect(dialog).to_be_visible()
    open_style = dialog.evaluate(PANEL_STYLE_JS)
    assert open_style["animation"].startswith("zg-panel-") and open_style["duration"] == "0.2s", f"对话框应以约 200ms 淡入：{open_style}"
    game_page.get_by_role("checkbox", name="减少动态效果", exact=True).check()
    expect(game_page.locator(".zg-root")).to_have_class(re.compile(r"\bzg-reduced-motion\b"))
    assert set(dialog.evaluate("node => getComputedStyle(node).transitionDuration.split(',').map((part) => part.trim())")) == {"0s"}
    assert dialog.evaluate("node => getComputedStyle(node).animationName") == "none", "减少动态效果下不应播放面板切换动画"
    assert set(dialog.get_by_role("button", name="完成", exact=True).evaluate("node => getComputedStyle(node).transitionDuration.split(',').map((part) => part.trim())")) == {"0s"}


# ---------- 角落装饰与信息层级 ----------

CONTENT_JS = """
(node, pseudo) => getComputedStyle(node, pseudo).content
"""
CODE_FONT_JS = """
(node, pseudo) => { const style = getComputedStyle(node, pseudo); return { family: style.fontFamily, spacing: style.letterSpacing, transform: style.textTransform, size: style.fontSize }; }
"""


def test_panels_carry_corner_marks_and_codes_as_texture(game_page: Page, game_url: str) -> None:
    """大面板四角有 L 形角标三角与十字定位标（角标至少 3 层 × 4 角，十字再 2 层 × 4 角），右上有一道主色短条；
    区域码与节点码用大写宽字距的 Rajdhani 作装饰层：地图视口报出当前区域与聚焦的地标，实验室卡片报出编号，
    冒险档案的关卡记录报出节点码——装饰内容带空的替代文本，不进入可访问名称。"""
    open_game(game_page, game_url)
    menu = game_page.locator(".zg-menu-panel")
    style = menu.evaluate(PANEL_STYLE_JS)
    assert style["layers"] >= 12 + 8, f"主菜单四角应有 L 形角标（12 层）与十字定位标（8 层）：{style['layers']}"
    decoration = menu.evaluate("node => ({ sizes: getComputedStyle(node).backgroundSize.split(',').map((part) => part.trim()) })")
    assert any(size == "40px 3px" for size in decoration["sizes"]), f"右上应有一道主色短条：{decoration['sizes']}"
    assert sum(1 for size in decoration["sizes"] if size == "8px 8px") >= 4, f"四角应各有一枚角标三角：{decoration['sizes']}"
    assert sum(1 for size in decoration["sizes"] if size == "9px 1px") >= 4 and sum(1 for size in decoration["sizes"] if size == "1px 9px") >= 4, f"四角应各有十字定位标：{decoration['sizes']}"

    game_page.get_by_role("button", name="开始游戏", exact=True).click()
    game_page.get_by_role("note", name="首次引导", exact=True).get_by_role("button", name="跳过引导", exact=True).click()
    game_page.get_by_role("button", name="地图总览", exact=True).click()
    field = game_page.locator(".zg-map-field")
    expect(field).to_have_attribute("data-view", "overview")
    content = field.evaluate(CONTENT_JS, "::after")
    assert content.startswith('"') and "overview" in content.lower(), f"地图视口应报出当前区域码：{content}"
    font = field.evaluate(CODE_FONT_JS, "::after")
    assert re.match(r'^"?Rajdhani"?, ', font["family"]) and font["transform"] == "uppercase" and font["spacing"] != "normal" and float(font["spacing"].removesuffix("px")) >= 2, f"区域码应用大写宽字距的 Rajdhani：{font}"
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    expect(field).to_have_attribute("data-focus-level", "terminal-rift")
    node_code = field.evaluate(CONTENT_JS, "::before")
    assert "terminal-rift" in node_code.lower(), f"聚焦地标时视口应报出节点码：{node_code}"
    # 世界地图的可访问名称与地标按钮名称不因装饰内容改变。
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_have_count(1)
    expect(game_page.get_by_role("button", name="终端裂谷", exact=True)).to_have_count(1)

    game_page.keyboard.press("Escape")
    game_page.get_by_role("button", name="实验室", exact=True).click()
    card = game_page.locator("[data-lab-id='file-signatures']")
    card_content = card.evaluate(CONTENT_JS, "::after")
    assert "file-signatures" in card_content.lower(), f"实验室卡片应报出编号：{card_content}"
    expect(game_page.get_by_role("region", name="实验室枢纽", exact=True).get_by_role("heading", name="文件签名鉴定所", exact=True)).to_have_count(1)

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    level = game_page.locator(".zg-archive-level[data-archive-level='terminal-rift']")
    assert "terminal-rift" in level.evaluate(CONTENT_JS, "::after").lower(), "关卡记录应报出节点码"
    expect(level.get_by_role("heading", name="终端裂谷", exact=True)).to_have_count(1)


# ---------- 字号 ----------

FONT_AUDIT_JS = """
() => {
  const problems = [];
  const world = (node) => node.closest('.zg-map-field, .zg-celebration, .zg-feedback-layer');
  for (const node of document.querySelectorAll('.zg-root *')) {
    if (world(node) || node.closest('[hidden]')) continue;
    const own = [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim());
    if (!own) continue;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    const size = parseFloat(style.fontSize);
    const heading = /^H[1-4]$/.test(node.tagName);
    const latin = /^"?Rajdhani"?/.test(style.fontFamily) && !/[\\u4e00-\\u9fff]/.test(node.textContent);
    const floor = heading ? 20 : latin ? 13 : 12;
    if (size < floor) problems.push({ tag: node.tagName, cls: node.className, text: node.textContent.trim().slice(0, 24), size: style.fontSize, floor });
  }
  return problems;
}
"""


def test_terminal_text_keeps_readable_sizes_and_rajdhani_runs_one_pixel_larger(game_page: Page, game_url: str) -> None:
    """终端层的信息性文字不小于 12px，标题不小于 20px；纯拉丁的 Rajdhani 文字再放大 1px（不小于 13px）。"""
    open_game(game_page, game_url)
    problems = game_page.evaluate(FONT_AUDIT_JS)
    assert not problems, f"主菜单：{problems}"
    game_page.get_by_role("button", name="开始游戏", exact=True).click()
    map_region = game_page.get_by_role("region", name="世界地图", exact=True)
    problems = game_page.evaluate(FONT_AUDIT_JS)
    assert not problems, f"地图界面：{problems}"
    # Rajdhani 的 x 高度小：与 15px 中文数字同档的 HUD 数字是 16px，18px 的眉标是 19px。
    expect(map_region.locator(".zg-hud-item[data-hud-coins] b")).to_have_css("font-size", "16px")
    game_page.get_by_role("button", name="设置", exact=True).click()
    assert not game_page.evaluate(FONT_AUDIT_JS), "设置对话框"
    game_page.get_by_role("button", name="完成", exact=True).click()
    game_page.get_by_role("button", name="补给站", exact=True).click()
    assert not game_page.evaluate(FONT_AUDIT_JS), "补给站"
