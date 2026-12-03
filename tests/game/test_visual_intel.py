"""视觉 T07：全息情报站——深色全息外壳包裹浅色纸面内容窗（ADR-0003 §12）。

接缝与规格 §13 一致：只通过构建后的真实课程主页做浏览器端到端验证，读玩家可观察的结果——
计算样式、渲染像素的 WCAG 对比度、图片加载后的公开 data-tone、代码块的 token 与逐字文本、
固定机位截图入库；不断言 CSS 文件名、选择器优先级或高亮库内部。
"""

from __future__ import annotations

from collections import Counter
from io import BytesIO
import os
from pathlib import Path
import re

import pytest
from PIL import Image
from playwright.sync_api import Locator, Page, expect

from conftest import DELIVERED_DIR
from test_t01_expedition import enter_terminal_intel
from test_visual_projection import ALL_MAINLINE, completed, seed_archive, wait_for_projection


pytestmark = pytest.mark.game


ARCHIVE_ID = "old-world-archive"
RATED_LEVELS = ALL_MAINLINE + ("automation-workshop",)
VIEWS = ((1366, 768), (1920, 1080))
DOCS = Path(__file__).resolve().parents[2] / "docs"
AA_NORMAL_TEXT = 4.5


# ---------- WCAG 2.x 对比度 ----------


def _channel(value: float) -> float:
    ratio = value / 255
    return ratio / 12.92 if ratio <= 0.03928 else ((ratio + 0.055) / 1.055) ** 2.4


def luminance(rgb) -> float:
    red, green, blue = rgb[:3]
    return 0.2126 * _channel(red) + 0.7152 * _channel(green) + 0.0722 * _channel(blue)


def contrast(foreground, background) -> float:
    a, b = luminance(foreground), luminance(background)
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)


def hue_degrees(rgb) -> float:
    red, green, blue = [value / 255 for value in rgb[:3]]
    high, low = max(red, green, blue), min(red, green, blue)
    delta = high - low
    if delta == 0:
        return 0.0
    if high == red:
        degree = 60 * ((green - blue) / delta % 6)
    elif high == green:
        degree = 60 * ((blue - red) / delta + 2)
    else:
        degree = 60 * ((red - green) / delta + 4)
    return degree % 360


def parse_css_color(value: str) -> tuple[int, int, int, float]:
    """`rgb(r, g, b)` / `rgba(r, g, b, a)` → (r, g, b, a)。"""
    match = re.match(r"rgba?\(([^)]+)\)", value or "")
    assert match, f"无法解析颜色：{value!r}"
    parts = [float(part) for part in match.group(1).split(",")]
    return (int(parts[0]), int(parts[1]), int(parts[2]), parts[3] if len(parts) > 3 else 1.0)


def visible_colors(page: Page, locator: Locator) -> tuple[tuple, tuple]:
    """玩家实际看到的（文字色, 底色）：文字取计算样式色（含 alpha），底色取元素盒子截图中占比最高的颜色。

    截图里已经是半透明面板、渐变舞台与整体缩放合成后的像素，所以这是最终呈现的底色，
    不必再沿祖先推算背景。
    """
    locator.scroll_into_view_if_needed()
    box = locator.bounding_box()
    assert box is not None, "元素不可见，无法测对比度"
    shot = page.screenshot(clip={"x": box["x"], "y": box["y"], "width": box["width"], "height": box["height"]})
    with Image.open(BytesIO(shot)) as image:
        pixels = list(image.convert("RGB").getdata())
    # 8 级量化后取众数桶，再回到桶内像素均值，避免抗锯齿噪声把底色打散。
    buckets: Counter = Counter((red // 8, green // 8, blue // 8) for red, green, blue in pixels)
    mode = buckets.most_common(1)[0][0]
    members = [(red, green, blue) for red, green, blue in pixels if (red // 8, green // 8, blue // 8) == mode]
    background = tuple(sum(color[index] for color in members) / len(members) for index in range(3))
    red, green, blue, alpha = parse_css_color(locator.evaluate("el => getComputedStyle(el).color"))
    text = tuple(channel * alpha + base * (1 - alpha) for channel, base in zip((red, green, blue), background))
    return text, background


def solid_background(locator: Locator) -> tuple[int, int, int]:
    """沿祖先向上找到的第一个不透明 background-color（计算样式）。"""
    return tuple(
        locator.evaluate(
            """el => {
              for (let node = el; node; node = node.parentElement) {
                const parts = getComputedStyle(node).backgroundColor.match(/[\\d.]+/g).map(Number);
                if (parts.length === 3 || parts[3] === 1) return parts.slice(0, 3);
              }
              return [0, 0, 0];
            }"""
        )
    )


# ---------- 进入情报站 ----------


def unlock_everything(archive: dict) -> None:
    for level_id in RATED_LEVELS:
        archive["levels"][level_id] = completed(1)


def intel_region(page: Page, level_id: str) -> Locator:
    name = page.evaluate("id => ZhiyuCampaign.get(id).name", level_id)
    suffix = "" if level_id == ARCHIVE_ID else "情报站"
    return page.get_by_role("region", name=name + suffix, exact=True)


def open_intel(page: Page, level_id: str) -> Locator:
    """从地图进入某关情报站（旧世界档案为「查阅」），返回情报区域。"""
    page.locator(f"[data-level-id='{level_id}']").click()
    entry = "查阅旧世界档案" if level_id == ARCHIVE_ID else "进入情报站"
    page.get_by_role("button", name=entry, exact=True).click()
    region = intel_region(page, level_id)
    expect(region).to_be_visible()
    return region


def back_to_map(page: Page) -> None:
    page.get_by_role("button", name="返回地图", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    wait_for_projection(page)


def advance_until(page: Page, finder, require_visible: bool = True) -> Locator:
    """逐页翻到 finder(page) 找到的元素出现（默认还要求可见）为止，返回该元素；翻完仍没有则断言失败。"""
    for _ in range(80):
        target = finder(page)
        if target.count() and (not require_visible or target.first.is_visible()):
            return target.first
        next_button = page.get_by_role("button", name="下一页", exact=True)
        if next_button.is_disabled():
            break
        next_button.click()
    raise AssertionError("情报页中未找到目标元素")


def loaded_figure(page: Page, src_part: str) -> Locator:
    """翻到含指定图片的页，等它加载并完成色调判定，返回 figure。"""

    def find(target_page: Page) -> Locator:
        return target_page.locator(f".zg-intel-figure:has(img[src*='{src_part}'])")

    # 懒加载的图片在滚动到视野前高度为 0，figure 还不可见，所以只按存在与否找页。
    figure = advance_until(page, find, require_visible=False)
    figure.scroll_into_view_if_needed()
    figure.locator("img").evaluate("img => img.decode()")
    expect(figure).to_have_attribute("data-tone", re.compile(r"^(dark|light)$"))
    return figure


def source_slide(chapter: str) -> str:
    return (DOCS / "aissop" / chapter / "slide.txt").read_text(encoding="utf-8")


def fenced_block(source: str, start_line: str) -> str:
    """原稿里以 start_line 开头的围栏代码块的逐字内容（含语言标注行之后的正文，不含围栏）。"""
    lines = source.replace("\r", "").split("\n")
    start = next(index for index, line in enumerate(lines) if line.strip() == start_line)
    end = next(index for index in range(start + 1, len(lines)) if lines[index].strip() == "```")
    return "\n".join(lines[start + 1 : end])


# ---------- 外壳与纸面 ----------


def test_intel_paper_window_and_holographic_shell_reach_wcag_aa(game_page: Page, game_url: str) -> None:
    """外壳（标题行、来源说明、翻页控件、品牌）是深色全息终端：浅字压深底；正文窗是暖白纸面：深字压浅底——全部达 WCAG AA。"""
    enter_terminal_intel(game_page, game_url)
    region = intel_region(game_page, "terminal-rift")
    card = region.locator("article")

    paper = solid_background(card)
    assert luminance(paper) > 0.85, f"正文窗不是浅色纸面：rgb{paper}"
    assert paper[0] >= paper[2] and paper[1] >= paper[2], f"纸面不是暖白：rgb{paper}"

    for shell_selector in (".zg-intel-heading p", ".zg-intel-source-note", ".zg-intel-nav span", ".zg-brand-small"):
        text, background = visible_colors(game_page, region.locator(shell_selector))
        assert luminance(background) < 0.2, f"{shell_selector} 没有落在深色外壳上：底色 rgb{background}"
        assert luminance(text) - luminance(background) > 0.25, f"{shell_selector} 不是浅字压深底：rgb{text} on rgb{background}"
        ratio = contrast(text, background)
        assert ratio >= AA_NORMAL_TEXT, f"{shell_selector} 对比度 {ratio:.2f} 不足 AA"

    # 逐页抽查纸面内的文字：段落、标题、行内代码、链接与表格单元格，都要在纸面上达到 AA。
    checked = 0
    for _ in range(80):
        for selector in ("h3", "p", "a", "code", "th", "td", "li"):
            candidates = [node for node in card.locator(selector).all() if node.is_visible()]
            if not candidates:
                continue
            text, background = visible_colors(game_page, candidates[0])
            assert luminance(background) > 0.75, f"{selector} 没有落在浅色纸面（含米色表头）上：底色 rgb{background}"
            ratio = contrast(text, background)
            assert ratio >= AA_NORMAL_TEXT, f"纸面内 {selector} 对比度 {ratio:.2f} 不足 AA（rgb{text} on rgb{background}）"
            checked += 1
        next_button = game_page.get_by_role("button", name="下一页", exact=True)
        if next_button.is_disabled():
            break
        next_button.click()
    assert checked >= 20, f"抽查到的文字元素过少：{checked}"

# ---------- 语法高亮：本地化 Prism 精简版，只含 PowerShell / Python / Bash / 批处理 ----------

HIGHLIGHTED = (
    ("pipeline-foundry", "shell", "powershell", "```powershell"),
    ("zero-gate", "introduction", "python", "```python"),
    ("data-repair", "maintain", "bat", "```bat"),
    ("mirror-isle", "virtualbox", "bash", "```bash"),
)
SOLARIZED_LIGHT_BACKGROUND = "rgb(253, 246, 227)"  # solarized-light 的 base3 底色
ONLY_LANGUAGES = {"powershell", "python", "bash", "batch"}
# Prism 自带的语言别名与 core 内置项（不是捆绑进去的语法）。
PRISM_ALIAS_KEYS = {"py", "sh", "shell"}
PRISM_CORE_BUILTIN_KEYS = {"plain", "plaintext", "text", "txt", "DFS", "tokenize", "extend", "insertBefore"}


def text_contrasts_against_code_background(code: Locator) -> list[float]:
    """代码块里正文与每个 token 的计算色相对代码块底色的 WCAG 对比度（代码底是不透明纯色，直接按计算样式算）。"""
    return code.evaluate(
        """code => {
          const lum = rgb => rgb.map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
            .reduce((sum, v, index) => sum + v * [0.2126, 0.7152, 0.0722][index], 0);
          const rgb = value => value.match(/[\\d.]+/g).map(Number).slice(0, 3);
          const background = lum(rgb(getComputedStyle(code.closest('pre')).backgroundColor));
          const ratio = foreground => (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
          return [ratio(lum(rgb(getComputedStyle(code).color)))]
            .concat([...code.querySelectorAll('.token')].map(token => ratio(lum(rgb(getComputedStyle(token).color)))));
        }"""
    )


@pytest.mark.parametrize(("level_id", "chapter", "language", "fence"), HIGHLIGHTED)
def test_labeled_code_blocks_are_highlighted_in_solarized_light_with_aa_tokens(
    game_page: Page, game_url: str, level_id: str, chapter: str, language: str, fence: str
) -> None:
    """带语言标注的代码块：solarized-light 底色、按语言着色，文字逐字等于原稿，正文与每种 token 颜色在代码底上达 AA。"""
    seed_archive(game_page, game_url, unlock_everything)
    open_intel(game_page, level_id)
    code = advance_until(game_page, lambda page: page.locator(f"article pre > code.language-{language}"))
    code.scroll_into_view_if_needed()
    pre = code.locator("xpath=..")
    expect(pre).to_have_css("background-color", SOLARIZED_LIGHT_BACKGROUND)
    tokens = code.locator(".token")
    assert tokens.count() >= 2, f"{language} 代码块没有着色 token"
    classes = {name for cls in tokens.evaluate_all("nodes => nodes.map(node => node.className)") for name in cls.split()}
    assert len(classes - {"token"}) >= 2, f"{language} 代码块 token 类型单一：{classes}"
    assert code.text_content() == fenced_block(source_slide(chapter), fence), f"{language} 代码块文字与原稿不一致"
    worst = min(text_contrasts_against_code_background(code))
    assert worst >= AA_NORMAL_TEXT, f"{language} 代码块有文字对比度 {worst:.2f} 不足 AA"


def test_highlighter_is_local_and_bundles_only_the_four_languages(game_page: Page, game_url: str, game_server: str) -> None:
    """高亮组件随站点本地提供（不依赖公共 CDN），且只登记 PowerShell / Python / Bash / 批处理四种语言。"""
    seed_archive(game_page, game_url, unlock_everything)
    open_intel(game_page, "pipeline-foundry")
    scripts = game_page.evaluate("[...document.scripts].map(script => script.src).filter(src => /prism/i.test(src))")
    assert scripts, "页面没有加载本地高亮组件"
    assert all(src.startswith(game_server) for src in scripts), f"高亮组件不是本地提供：{scripts}"
    registered = set(game_page.evaluate("Object.keys(Prism.languages)"))
    assert registered - PRISM_CORE_BUILTIN_KEYS == ONLY_LANGUAGES | PRISM_ALIAS_KEYS, f"高亮组件登记的语法超出四种：{registered}"
    # Prism 处于手动模式：它不得给页面里其它代码块自动着色（Material 自己负责站点代码块）。
    assert game_page.evaluate("Prism.manual") is True


def test_unlabeled_code_blocks_stay_plain_text_in_solarized_light(game_page: Page, game_url: str) -> None:
    """无语言标注的代码块保持纯文本：没有任何子元素与 token，同一 solarized-light 底色，文字逐字等于原稿。"""
    seed_archive(game_page, game_url, unlock_everything)
    open_intel(game_page, "hunter-core")
    code = advance_until(game_page, lambda page: page.locator(".zg-intel-card pre > code:not([class*='language-'])"))
    code.scroll_into_view_if_needed()
    expect(code.locator("xpath=..")).to_have_css("background-color", SOLARIZED_LIGHT_BACKGROUND)
    assert code.evaluate("node => node.children.length") == 0, "无语言标注的代码块不应被着色"
    assert code.text_content() == fenced_block(source_slide("malware-analysis"), "```")
    assert min(text_contrasts_against_code_background(code)) >= AA_NORMAL_TEXT

# ---------- 图片：白底截图融入纸面，深底截图作嵌入的显示器 ----------


def border_radius_px(locator: Locator) -> float:
    return float(locator.evaluate("el => getComputedStyle(el).borderTopLeftRadius").rstrip("px"))


def border_width_px(locator: Locator) -> float:
    return float(locator.evaluate("el => getComputedStyle(el).borderTopWidth").rstrip("px"))


def test_dark_screenshots_are_embedded_as_monitors_and_light_ones_blend_in(game_page: Page, game_url: str) -> None:
    """图片直接放在浅色窗内：浅底截图 1px 细边框与轻微投影自然融入纸面；深底 CMD/BIOS 截图带圆角与边框呈现为
    嵌入的显示器画面。色调由图片加载后的像素判定并写在 figure 的公开 data-tone 上；每张加载完成的图都有判定。"""
    seed_archive(game_page, game_url, unlock_everything)

    open_intel(game_page, "boot-gate")
    # 从第一页翻完本章：每张加载完成的图片都得到色调判定，没有遗漏；顺带记下它的边框样式。
    images: dict[str, tuple[str, float, float, str]] = {}
    for _ in range(80):
        for image in game_page.locator(".zg-intel-card .zg-intel-figure img").all():
            image.scroll_into_view_if_needed()
            image.evaluate("img => img.decode()")
            figure = image.locator("xpath=..")
            expect(figure).to_have_attribute("data-tone", re.compile(r"^(dark|light)$"))
            name = image.get_attribute("src").rsplit("/", 1)[1]
            images[name] = (figure.get_attribute("data-tone"), border_radius_px(image), border_width_px(image), image.evaluate("el => getComputedStyle(el).boxShadow"))
        next_button = game_page.get_by_role("button", name="下一页", exact=True)
        if next_button.is_disabled():
            break
        next_button.click()
    assert {"dark", "light"} <= set(tone for tone, *_ in images.values()), f"有图片未得到色调判定：{images}"

    tone, radius, border, shadow = images["bios.png"]
    assert tone == "dark", "BIOS 截图应判为深底"
    assert radius >= 6 and border >= 1 and shadow != "none", "深底截图应有圆角与边框，呈现为嵌入的显示器"
    tone, radius, border, shadow = images["rufus.png"]
    assert tone == "light", "白底截图应判为浅底"
    assert border == 1 and radius < 4 and shadow != "none", "浅底截图应是 1px 细边框直角加轻微投影"

    back_to_map(game_page)
    open_intel(game_page, "core-district")
    timeline = loaded_figure(game_page, "windows-history.png")
    expect(timeline).to_have_attribute("data-tone", "light")
    assert timeline.locator("img").evaluate("img => img.naturalWidth") > 0, "透明底年表图没有显示出来"
    expect(timeline).not_to_contain_text("信号缺失")

    back_to_map(game_page)
    open_intel(game_page, "automation-workshop")
    expect(loaded_figure(game_page, "cmd_admin.png")).to_have_attribute("data-tone", "dark")

# ---------- 内联红色 → 警示橙红 ----------


def warn_marks(page: Page, containing: str) -> Locator:
    return advance_until(page, lambda p: p.locator(f"article mark.zg-intel-warn:has-text('{containing}')"))


def assert_warn_mark(page: Page, mark: Locator) -> None:
    text, background = visible_colors(page, mark)
    ratio = contrast(text, background)
    assert ratio >= AA_NORMAL_TEXT, f"警示标记对比度 {ratio:.2f} 不足 AA（rgb{text} on rgb{background}）"
    assert 8 <= hue_degrees(text) <= 30, f"警示标记不是橙红色相：rgb{text} 色相 {hue_degrees(text):.0f}°"
    assert tuple(round(value) for value in text) != (255, 0, 0), "警示标记不应是刺眼的纯红"


def test_inline_red_becomes_warn_orange_and_no_other_color_is_allowed(game_page: Page, game_url: str) -> None:
    """原稿唯一的内联颜色是红色（16 处，都是 <b style="color:red">）：映射为警示橙红的 mark.zg-intel-warn，在纸面上达 AA
       且不是纯红；渲染层不放行任何其它内联颜色；标记内文字逐字不变，无标注的 <b> 仍是普通加粗。"""
    seed_archive(game_page, game_url, unlock_everything)
    open_intel(game_page, "core-district")
    warn_marks(game_page, "Windows XP")
    page_marks = game_page.locator(".zg-intel-card mark.zg-intel-warn")
    assert set(page_marks.all_inner_texts()) >= {"Windows XP", "Windows 7", "Windows 10"}
    for mark in page_marks.all():
        assert_warn_mark(game_page, mark)

    warn_marks(game_page, "虚拟化")
    page_marks = game_page.locator(".zg-intel-card mark.zg-intel-warn")
    assert [mark.strip() for mark in page_marks.all_inner_texts()] == ["虚拟化", "远程桌面", "组策略", "推荐安装专业版"]
    for mark in page_marks.all():
        assert_warn_mark(game_page, mark)
    card = game_page.locator(".zg-intel-card")
    expect(card).to_contain_text("推荐安装专业版")
    assert card.locator("[style*='color']").count() == 0, "渲染层不应放行任何内联颜色"

    back_to_map(game_page)
    open_intel(game_page, "plague-zone")
    warn_marks(game_page, "恶意代码：Malicious Code")
    assert game_page.locator(".zg-intel-card mark.zg-intel-warn").count() == 3
    for mark in game_page.locator(".zg-intel-card mark.zg-intel-warn").all():
        assert_warn_mark(game_page, mark)

    # 无颜色标注的 <b> / ** 仍是普通加粗，不会被当成警示。
    back_to_map(game_page)
    open_intel(game_page, "terminal-rift")
    bold = advance_until(game_page, lambda p: p.locator(".zg-intel-card strong:not(mark strong)"))
    assert bold.count() >= 1
    assert game_page.locator(".zg-intel-card mark.zg-intel-warn").count() == 0

# ---------- 行动须知与安全警告：在深色外壳中以警示样式突出 ----------


def saturation(rgb) -> float:
    high, low = max(rgb[:3]) / 255, min(rgb[:3]) / 255
    return 0.0 if high == 0 else (high - low) / high


def test_action_safety_boundary_is_a_warning_in_the_dark_shell(game_page: Page, game_url: str) -> None:
    """行动安全边界属于外壳：留在情报区域内、却在浅色纸面之外，是压在深底上的琥珀警示框且文字达 AA；
    行动须知的标题与原始说明本身仍在纸面内。"""
    seed_archive(game_page, game_url, unlock_everything)
    open_intel(game_page, "pipeline-foundry")
    safety = advance_until(game_page, lambda page: page.get_by_role("note", name="行动安全边界", exact=True))
    expect(safety).to_contain_text("不会执行 Shell、截屏或邮件发送")
    assert safety.evaluate("el => el.closest('.zg-intel') !== null"), "安全边界应留在情报站区域内"
    assert safety.evaluate("el => el.closest('.zg-intel-card') === null"), "安全边界不应落在浅色纸面内"
    expect(game_page.locator(".zg-intel-card")).to_contain_text("行动须知 · 脚本实例")

    text, background = visible_colors(game_page, safety)
    assert luminance(background) < 0.25, f"安全边界没有压在深色外壳上：底色 rgb{background}"
    ratio = contrast(text, background)
    assert ratio >= AA_NORMAL_TEXT, f"安全边界文字对比度 {ratio:.2f} 不足 AA"
    border = parse_css_color(safety.evaluate("el => getComputedStyle(el).borderLeftColor"))
    assert 15 <= hue_degrees(border) <= 50 and saturation(border) > 0.5, f"安全边界的边框不是琥珀警示色：rgb{border[:3]}"
    assert float(safety.evaluate("el => getComputedStyle(el).borderLeftWidth").rstrip("px")) >= 3

# ---------- 交付截图：11 章情报站与旧世界档案，两个视口 ----------

# 每章翻到一张代表页（选择器，说明）：覆盖白底截图、深底 CMD/BIOS、透明底年表图、代码块与红色强调。
SHOWCASE = {
    "terminal-rift": (".zg-intel-card pre code.language-powershell", "PowerShell 代码块"),
    "zero-gate": (".zg-intel-card mark.zg-intel-warn", "红色强调→警示橙红"),
    "core-district": (".zg-intel-figure img[src*='windows-history.png']", "透明底 Windows 年表图"),
    "data-repair": (".zg-intel-figure img[src*='file_record.png']", "白底截图"),
    "pipeline-foundry": (".zg-intel-card pre code.language-powershell", "Shell 章代码块"),
    "mirror-isle": (".zg-intel-card pre code.language-bash", "Bash 代码块"),
    "boot-gate": (".zg-intel-figure img[src*='bios.png']", "深底 BIOS 截图"),
    "process-tower": (".zg-intel-figure img[src*='regedit.png']", "白底注册表截图"),
    "plague-zone": (".zg-intel-card mark.zg-intel-warn", "红色强调→警示橙红"),
    "hunter-core": (".zg-intel-card pre > code:not([class*='language-'])", "无标注纯文本代码块"),
    "automation-workshop": (".zg-intel-figure img[src*='cmd_admin.png']", "深底 CMD 截图"),
    ARCHIVE_ID: (".zg-intel-figure img[src*='ppt-part.png']", "白底截图"),
}
SHOWCASE_GROUPS = {
    "dawn": ("terminal-rift", "zero-gate", "core-district", "data-repair"),
    "system": ("pipeline-foundry", "mirror-isle", "boot-gate", "process-tower"),
    "abyss": ("plague-zone", "hunter-core", "automation-workshop", ARCHIVE_ID),
}


def capture_showcase(game_page: Page, level_id: str, record: str | None) -> None:
    """进入一章情报站翻到代表页，在两个视口各截一张；入库与否都核对纸面浅底与外壳深底且达 AA。"""
    selector, _ = SHOWCASE[level_id]
    open_intel(game_page, level_id)
    target = advance_until(game_page, lambda page: page.locator(selector), require_visible=False)
    target.scroll_into_view_if_needed()
    if "img" in selector:
        target.evaluate("img => img.decode()")
        expect(target.locator("xpath=..")).to_have_attribute("data-tone", re.compile(r"^(dark|light)$"))
    game_page.wait_for_timeout(400)
    for width, height in VIEWS:
        game_page.set_viewport_size({"width": width, "height": height})
        game_page.wait_for_timeout(400)
        region = intel_region(game_page, level_id)
        assert luminance(solid_background(region.locator(".zg-intel-card"))) > 0.85, "纸面不是浅底"
        text, background = visible_colors(game_page, region.locator(".zg-intel-heading p"))
        assert luminance(background) < 0.2 and contrast(text, background) >= AA_NORMAL_TEXT, "外壳不是深底或对比度不足"
        if record == "delivered":
            DELIVERED_DIR.mkdir(parents=True, exist_ok=True)
            game_page.screenshot(path=str(DELIVERED_DIR / f"intel-{level_id}-{width}x{height}.png"), full_page=True)


@pytest.mark.parametrize("group", SHOWCASE_GROUPS)
def test_intel_station_showcase_screenshots(game_page: Page, game_url: str, group: str) -> None:
    """固定机位交付截图：每章情报站（含旧世界档案）的代表页在 1366×768 与 1920×1080 各一张；SCREENSHOT_RECORD=delivered 时写入 screenshots/delivered/。"""
    record = os.environ.get("SCREENSHOT_RECORD")
    seed_archive(game_page, game_url, unlock_everything)
    for index, level_id in enumerate(SHOWCASE_GROUPS[group]):
        if index:
            back_to_map(game_page)
        capture_showcase(game_page, level_id, record)
