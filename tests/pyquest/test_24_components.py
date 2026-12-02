"""T24 · UI v2 组件（#75，父 #39；GDD §14）：木 / 钢 chrome 框 + 卷轴标题牌、羊皮纸阅读面、三态按钮、
钢板图标按钮、空态插画、3px 金色焦点环——覆盖全部屏幕。

接缝（seam 1）：构建后的 site/，真实浏览器在 /courses-wiki/ 前缀下走遍全部屏幕，读 computed style。
期望值来自 GDD §14 / refs/README.md §3 与 CSS token（这里写死 token 的 rgb 值，不从被测 CSS 读取）：
  钢 #3b4048 rgb(59,64,72) · 亮金 #f2c33d rgb(242,195,61) · 木 #3a2a1c rgb(58,42,28) · 羊皮纸 #f3e7c9 rgb(243,231,201) ·
  墨 #2b1d0e rgb(43,29,14) · 黄铜 #b8831f rgb(184,131,31)
对比度阈值按 WCAG 2.1 AA：正文 4.5:1，大字（≥24px 或 ≥18.66px 粗体）3:1；焦点环对底 ≥ 3:1。
三视口（1920 / 1366 / 390）截图落到 test-results/screenshots/v2/<宽>x<高>/，并写 manifest.json。
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site"
FIXTURES = Path(__file__).parent / "fixtures"
GAME = "[data-pyquest-game]"
ARCHIVE_KEY = "pyquest:archive:v1"
VIEWPORTS = [(1920, 1080), (1366, 768), (390, 844)]

STEEL_DARK = "rgb(59, 64, 72)"
GOLD_BRIGHT = "rgb(242, 195, 61)"
WOOD = "rgb(58, 42, 28)"
PARCHMENT = "rgb(243, 231, 201)"
INK = "rgb(43, 29, 14)"

SHOP_SKINS = ["peach", "jade", "ember", "glacier", "ink", "void", "sunburst"]
WEEKS = [f"w{i:02d}" for i in range(1, 17)]
ALL_SCENES = {
    "lab-m0": ["m0-prompt-build", "m0-prompt-diagnose"], "lab-m1": ["m1-interpreter"],
    "lab-m2": ["m2-objects", "m2-base64"], "lab-m3": ["m3-selectors", "m3-pipeline"],
    "lab-m4": ["m4-venv-conflict", "m4-review-spot"], "lab-m5": ["m5-rag-retrieval", "m5-react-walkthrough"],
    "lab-m6": ["m6-integration-pits"], "lab-m7": ["m7-ability-model"],
}
SCREEN_NAMES = ["menu", "settings", "archive", "about", "hall", "shop", "confirm dialog", "settings dialog", "map", "level panel",
                "journey", "deck mode", "trial", "result", "rift", "lab hub", "lab scene"]
QUIZ_SCRIPT = re.compile(r'<script type="application/json" class="quiz-data">\s*(.*?)\s*</script>', re.S)


# ---------------------------------------------------------------- 小工具（与 test_20_acceptance 同一套真实路径）


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def load_fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def menu(page: Page, name: str):
    return page.get_by_role("navigation", name="主菜单", exact=True).get_by_role("button", name=name, exact=True)


def region(page: Page, name: str):
    return page.get_by_role("region", name=name, exact=True)


def best(correct: int, *, total: int = 10, attempts: int = 1, perfect: bool = False) -> dict:
    stars = 3 if correct >= -(-total * 9 // 10) else 2 if correct >= -(-total * 7 // 10) else 1
    return {"correct": correct, "total": total, "stars": stars, "perfect": perfect, "unassistedStars": stars,
            "displayStars": stars, "starBoosted": False, "assisted": False, "attempts": attempts}


def level_entry(trial_best: dict | None = None, *, journey: bool = False, rift: int = 0) -> dict:
    return {
        "journey": {"visited": [], "completed": journey, "rewarded": journey},
        "trial": {"best": dict(trial_best or best(0, attempts=0)), "draft": None, "lastOrder": []},
        "rift": {"completed": rift > 0, "completions": rift, "bestCorrect": 0, "draft": None},
    }


def lab_entry(lab_id: str, done: list[str]) -> dict:
    return {"scenes": {s: {"done": s in done, "attempts": 1 if s in done else 0} for s in ALL_SCENES[lab_id]}, "rewarded": list(done), "drafts": {}}


def everything_done_archive() -> dict:
    """16 关原始无协助 3★ 且全部完美、16 个课程旅程、5 关裂隙、13 个实验场景、7 款皮肤（集市 / 殿堂 / 实验室内容齐全）。"""
    levels = {week: level_entry(best(10, perfect=True), journey=True, rift=1 if i < 5 else 0) for i, week in enumerate(WEEKS)}
    labs = {lab: lab_entry(lab, scenes) for lab, scenes in ALL_SCENES.items()}
    return {
        "version": 1, "levelId": "w01", "settings": {"reducedMotion": False, "sfx": True, "music": True},
        "coins": 1000, "rngState": 1831565813, "inventory": {}, "skins": ["default", *SHOP_SKINS], "activeSkin": "default", "doubleArmed": False,
        "levels": levels, "labs": labs, "achievements": {"claimed": []},
        "drops": {"misses": 0, "pending": []},
        "createdAt": "2026-11-01T08:00:00.000Z", "updatedAt": "2026-11-20T08:00:00.000Z",
    }


def load_archive(page: Page, pyquest_url: str, archive: dict) -> None:
    open_game(page, pyquest_url)
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive])
    page.reload()
    page.wait_for_load_state("networkidle")
    menu(page, "继续游戏").click()
    expect(region(page, "地图")).to_be_visible()


def wait_map_settled(page: Page) -> None:
    page.wait_for_function("() => { const m = document.querySelector('[data-pyquest-game] .pq-map'); return !!m && !m.hasAttribute('data-pq-anim'); }")


def open_panel(page: Page, level: str = "w01"):
    page.evaluate("id => PyQuestMap.focusLevel(PyQuestGame.active, id, { instant: true })", level)
    page.locator(f"{GAME} .pq-node[data-pq-level='{level}']").click()
    title = page.evaluate("id => { const l = PyQuestCampaign.levelById(id); return PyQuestCampaign.weekLabel(l) + ' · ' + l.title; }", level)
    panel = page.get_by_role("dialog", name=title, exact=True)
    expect(panel).to_be_visible()
    return panel


def strip_ticks(text: str) -> str:
    return text.replace("`", "")


def w01_answers() -> dict[str, str]:
    answers: dict[str, str] = {}

    def take(html: str) -> None:
        for match in QUIZ_SCRIPT.finditer(html):
            for question in json.loads(match.group(1))["questions"]:
                answers[strip_ticks(question["q"]).strip()] = strip_ticks(question["opts"][question["a"]])

    take((SITE / "python/v2/slides/w01.html").read_text(encoding="utf-8"))
    take((SITE / "python/v2/m0/index.html").read_text(encoding="utf-8"))
    supplement = json.loads((SITE / "pyquest/game/w01.supplement.json").read_text(encoding="utf-8"))
    for question in supplement["questions"]:
        answers[strip_ticks(question["q"]).strip()] = strip_ticks(question["opts"][question["a"]])
    return answers


def answer_current(page: Page) -> None:
    section = region(page, "试炼")
    right = w01_answers()[section.locator("[data-pq-question]").text_content().strip()]
    options = section.locator("button[data-pq-option]")
    texts = [strip_ticks(options.nth(i).locator(".pq-trial__option-text").text_content().strip()) for i in range(options.count())]
    options.nth(texts.index(right)).click()


def visit_screens(page: Page, check, shot=None) -> dict:
    """走遍全部屏幕（含关于、标题栏设置弹窗、新游戏确认弹窗），每到一屏调用 check(name) 并收集返回值。"""
    out: dict = {}

    def at(name: str) -> None:
        out[name] = check(name)
        if shot:
            shot(name)

    def dismiss_notices() -> None:
        while page.locator(f"{GAME} .pq-notice").count():
            page.locator(f"{GAME} .pq-notice").get_by_role("button", name="知道啦", exact=True).click()
            expect(page.locator(f"{GAME} .pq-notice")).to_have_count(0)

    page.evaluate("PyQuestGame.active.showMenu()")
    expect(region(page, "主菜单")).to_be_visible()
    at("menu")
    menu(page, "设置").click()
    expect(region(page, "设置")).to_be_visible()
    at("settings")
    region(page, "设置").get_by_role("button", name="完成", exact=True).click()
    menu(page, "冒险档案").click()
    expect(region(page, "冒险档案")).to_be_visible()
    at("archive")
    region(page, "冒险档案").get_by_role("button", name="返回主菜单", exact=True).click()
    menu(page, "关于").click()
    expect(region(page, "关于")).to_be_visible()
    at("about")
    region(page, "关于").get_by_role("button", name="返回主菜单", exact=True).click()
    menu(page, "荣耀殿堂").click()
    expect(region(page, "荣耀殿堂")).to_be_visible()
    at("hall")
    region(page, "荣耀殿堂").get_by_role("button", name="返回主菜单", exact=True).click()
    menu(page, "集市").click()
    expect(region(page, "集市")).to_be_visible()
    at("shop")
    region(page, "集市").get_by_role("button", name="返回主菜单", exact=True).click()
    menu(page, "新游戏").click()
    expect(page.get_by_role("dialog", name="新游戏", exact=True)).to_be_visible()
    at("confirm dialog")
    page.get_by_role("dialog", name="新游戏", exact=True).get_by_role("button", name="取消", exact=True).click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    page.locator(f"{GAME} [data-pq-settings]").click()
    expect(page.get_by_role("dialog", name="设置", exact=True)).to_be_visible()
    at("settings dialog")
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)

    menu(page, "继续游戏").click()
    expect(region(page, "地图")).to_be_visible()
    wait_map_settled(page)
    at("map")

    panel = open_panel(page)
    at("level panel")
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    panel = open_panel(page)
    panel.locator("[data-pq-action='journey']").click()
    journey = page.locator(f"{GAME} section.pq-journey")
    expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    at("journey")
    journey.get_by_role("button", name="完整课件", exact=True).first.click()
    deck = page.locator(f"{GAME} [data-pq-deck-mode]")  # 完整课件是全窗口模式（#72），不是弹窗
    expect(deck).to_be_visible()
    expect(page.frame_locator(f"{GAME} [data-pq-deck-mode] iframe.pq-deck__frame").locator("style[data-pq-skin]")).to_have_count(1, timeout=15_000)
    at("deck mode")
    page.keyboard.press("Escape")
    expect(deck).to_have_count(0)
    journey.locator("[data-pq-journey-back]").click()
    expect(region(page, "地图")).to_be_visible()

    panel = open_panel(page)
    panel.locator("[data-pq-action='trial']").click()
    section = region(page, "试炼")
    section.locator("[data-pq-question]").first.wait_for(timeout=15_000)
    answer_current(page)
    expect(section.locator("[data-pq-feedback]")).to_contain_text("回答正确")
    at("trial")
    while section.locator("[data-pq-action='next']").count():
        section.locator("[data-pq-action='next']").click()
        if section.locator("[data-pq-question]").count() == 0:
            break
        answer_current(page)
    result = region(page, "试炼结算")
    expect(result).to_be_visible()
    expect(result.locator("[data-pq-beat='tip']")).to_have_class(re.compile(r"\bis-in\b"), timeout=15_000)
    at("result")
    result.get_by_role("button", name="返回地图", exact=True).click()
    expect(region(page, "地图")).to_be_visible()
    dismiss_notices()

    panel = open_panel(page)
    rift_btn = panel.locator("[data-pq-action='rift']")
    expect(rift_btn).to_be_enabled()
    rift_btn.click()
    rift = region(page, "裂隙")
    expect(rift.locator("[data-pq-action='start']")).to_be_enabled(timeout=15_000)
    at("rift")
    rift.get_by_role("button", name="返回", exact=True).click()
    expect(region(page, "地图")).to_be_visible()

    region(page, "地图").get_by_role("button", name="实验室", exact=True).click()
    hub = region(page, "实验室")
    expect(hub).to_be_visible()
    at("lab hub")
    hub.get_by_role("button", name="进入解释器之旅", exact=True).click()
    lab = region(page, "解释器之旅")
    lab.locator("[data-pq-scene='m1-interpreter']").get_by_role("button", name=re.compile(r"^(开始|继续|再做一次)$")).click()
    scene = region(page, "编译 vs 解释流水线")
    expect(scene.locator("[data-pq-challenge] [data-pq-native='interpreter-pipeline']")).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)  # 原生演示（#81）
    at("lab scene")
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab.get_by_role("button", name="返回地图", exact=True).click()
    expect(region(page, "地图")).to_be_visible()
    assert list(out) == SCREEN_NAMES, list(out)
    return out


# ---------------------------------------------------------------- 页面内检查脚本（返回结构化结果，断言在 Python 侧）

CHROME_JS = r"""() => {
  const root = document.querySelector('[data-pyquest-game]');
  const rgb = (el, pseudo) => getComputedStyle(el, pseudo || null);
  const opaque = (cs) => cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent';
  const issues = [];
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  // 标题栏：LOGO 钢牌 + 金币铜牌 + 圆钢按钮 + 底部钢带
  const logo = root.querySelector('.pq-logo');
  if (!logo || !opaque(rgb(logo)) || parseFloat(rgb(logo).borderTopWidth) < 1) issues.push('LOGO 牌不是钢板');
  if (logo && rgb(logo).backgroundColor !== '%(steel)s') issues.push('LOGO 牌底色 ' + rgb(logo).backgroundColor);
  if (logo && rgb(logo).color !== '%(gold)s') issues.push('LOGO 字色 ' + rgb(logo).color);
  const bar = root.querySelector('.pq-titlebar');
  if (parseFloat(rgb(bar).borderBottomWidth) < 2 || rgb(bar).borderBottomStyle !== 'solid') issues.push('标题栏缺钢带');
  if (rgb(bar).backgroundColor !== '%(wood)s') issues.push('标题栏不是木板 ' + rgb(bar).backgroundColor);
  if (getComputedStyle(bar, '::before').backgroundImage === 'none') issues.push('标题栏缺铆钉');
  for (const btn of root.querySelectorAll('.pq-titlebar .pq-icon-btn')) {
    if (!visible(btn)) continue;
    const radius = rgb(btn).borderTopLeftRadius;
    const round = radius === '50%%' || parseFloat(radius) >= parseFloat(rgb(btn).width) / 2 - 1;
    if (!round) issues.push('标题栏按钮不是圆形 ' + radius + ' / ' + rgb(btn).width);
    if (rgb(btn).backgroundColor !== '%(steel)s') issues.push('标题栏按钮不是钢板 ' + rgb(btn).backgroundColor);
  }
  const coins = root.querySelector('.pq-coins');
  if (coins && (rgb(coins).backgroundColor !== 'rgb(42, 29, 18)' || rgb(coins).color !== '%(gold)s')) issues.push('金币牌 ' + rgb(coins).backgroundColor + ' / ' + rgb(coins).color);
  // 舞台窗口：钢板带 + 四角铆钉
  const frame = root.querySelector('.pq-frame');
  if (parseFloat(rgb(frame).borderTopWidth) < 2 || rgb(frame).borderTopColor !== '%(steel)s') issues.push('舞台窗口缺钢板带');
  if (getComputedStyle(frame, '::before').backgroundImage === 'none') issues.push('舞台窗口缺铆钉');
  // 屏幕 / 弹窗的 chrome 框 + 标题牌
  const chromeScreens = root.querySelectorAll('.pq-shop, .pq-hall, .pq-labs, .pq-lab, .pq-archive, .pq-settings, .pq-about, .pq-rift');
  for (const s of chromeScreens) {
    if (!visible(s)) continue;
    if (rgb(s).backgroundColor !== '%(wood)s' || parseFloat(rgb(s).borderTopWidth) < 3 || rgb(s).borderTopColor !== '%(steel)s') issues.push(s.className + ' 不是 chrome 框 ' + rgb(s).backgroundColor + ' ' + rgb(s).borderTopWidth);
    if (getComputedStyle(s, '::before').backgroundImage === 'none') issues.push(s.className + ' 缺铆钉');
  }
  const plates = [];
  for (const h of root.querySelectorAll('h2.pq-screen__title, .pq-modal > h2.pq-modal__title, h2.pq-journey__title')) {
    if (!visible(h)) continue;
    const cs = rgb(h);
    plates.push(h.textContent.trim().slice(0, 12));
    if (cs.backgroundColor !== '%(steel)s' || cs.color !== '%(gold)s') issues.push('标题牌 ' + h.textContent.trim().slice(0, 10) + ' ' + cs.backgroundColor + ' / ' + cs.color);
    if (parseFloat(cs.borderTopWidth) < 1) issues.push('标题牌缺边框 ' + h.textContent.trim().slice(0, 10));
    if (getComputedStyle(h, '::before').content !== '""' || getComputedStyle(h, '::after').content !== '""') issues.push('标题牌缺卷轴头 ' + h.textContent.trim().slice(0, 10));
    if (parseFloat(cs.letterSpacing.replace('px', '')) <= 0) issues.push('标题牌没有字距 ' + h.textContent.trim().slice(0, 10));
  }
  for (const d of root.querySelectorAll('[role="dialog"]')) {
    if (!visible(d)) continue;
    const cs = rgb(d);
    if (cs.backgroundColor !== '%(wood)s' || parseFloat(cs.borderTopWidth) < 3) issues.push('弹窗不是 chrome 框 ' + cs.backgroundColor + ' ' + cs.borderTopWidth);
    if (!d.querySelector(':scope > h2.pq-modal__title')) issues.push('弹窗缺标题牌');
  }
  const mapBar = root.querySelector('.pq-map__bar');
  let platesN = 0;
  if (mapBar && visible(mapBar)) {
    if (rgb(mapBar).backgroundColor !== '%(wood)s' || parseFloat(rgb(mapBar).borderTopWidth) < 2) issues.push('地图工具条不是 chrome 条');
    let shown = 0;
    for (const p of mapBar.querySelectorAll('.pq-icon-plate')) {
      const label = p.querySelector(':scope > button.pq-btn');
      if (!p.querySelector(':scope > svg.pq-icon-plate__art') || !label) { issues.push('钢板图标按钮缺图标或标签牌'); continue; }
      if (!label.hidden) shown++;
      else if (getComputedStyle(p).display !== 'none') issues.push('隐藏入口的钢板仍在显示');
      if (parseFloat(rgb(label).borderTopLeftRadius) > 6) issues.push('标签牌不是钢板小牌');
    }
    platesN = shown;
    if (platesN !== 3) issues.push('地图工具条钢板图标按钮 ' + platesN + ' 个（应 3：集市 / 荣耀殿堂 / 实验室）');
    const nav = mapBar.querySelectorAll(':scope > .pq-btn');
    if (nav.length !== 2) issues.push('工具条导航按钮 ' + nav.length + ' 个（应 2：返回主菜单 · 总览）');
  }
  return { issues, plates, iconPlates: platesN, wood: rgb(bar).backgroundColor };
}""" % {"steel": STEEL_DARK, "gold": GOLD_BRIGHT, "wood": WOOD}

PARCHMENT_JS = """() => {
  const root = document.querySelector('[data-pyquest-game]');
  const sel = '.pq-beat, .pq-trial__card, .pq-journey__completion, .pq-lab-scene__briefrow, .pq-lab-question__set, .pq-lab-scene__explanation, .pq-modal__body:not(:has(iframe))';
  const found = [];
  const issues = [];
  for (const el of root.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const before = getComputedStyle(el, '::before'), after = getComputedStyle(el, '::after'), cs = getComputedStyle(el);
    const name = el.className.split(' ')[0];
    found.push(name);
    const deckled = (before.maskImage || before.webkitMaskImage || '') !== 'none' && before.content === '""';
    if (!deckled) issues.push(name + ' 没有撕边蒙版');
    if (before.content === 'none' || !/rgb\\(243, 231, 201\\)|color\\(srgb/.test(before.backgroundImage + before.backgroundColor)) issues.push(name + ' 纸面不是羊皮纸');
    if (after.content === 'none' || after.backgroundImage === 'none') issues.push(name + ' 缺黄铜包角');
    if (!/drop-shadow/.test(cs.filter)) issues.push(name + ' 缺分层投影 filter=' + cs.filter);
    if (parseFloat(cs.borderTopWidth) !== 0) issues.push(name + ' 仍有边框');
    if (cs.color !== 'rgb(43, 29, 14)') issues.push(name + ' 字色 ' + cs.color);
  }
  return { found, issues };
}"""

FOCUS_APPLY_JS = "(sel) => { document.querySelector(sel).focus(); }"
FOCUS_READ_JS = """(sel) => {
  const el = document.querySelector(sel);
  const cs = getComputedStyle(el);
  return { visible: el.matches(':focus-visible'), width: cs.outlineWidth, style: cs.outlineStyle, color: cs.outlineColor, offset: cs.outlineOffset, shadow: cs.boxShadow };
}"""


def focus_ring(page: Page, sel: str) -> dict:
    """键盘模态下聚焦并等过渡结束（按钮的 box-shadow 有 0.12s 过渡，立即读到的是旧值）再读焦点态。
    #80 起焦点环还有 150 ms 的 outline-color 淡入（WAAPI）：同样等它落定再读（上限 2 s，不会被无限动画卡住）。"""
    page.evaluate(FOCUS_APPLY_JS, sel)
    try:
        page.wait_for_function("sel => getComputedStyle(document.querySelector(sel)).boxShadow.includes('0px 0px 0px 2px')", arg=sel, timeout=2000)
    except Exception:  # noqa: BLE001 - 等不到衬边也继续读：让下面的断言给出明确的失败值
        pass
    page.evaluate(
        "sel => Promise.race([Promise.all(document.querySelector(sel).getAnimations().map(a => a.finished.catch(() => {}))),"
        " new Promise(resolve => setTimeout(resolve, 2000))])",
        sel,
    )
    return page.evaluate(FOCUS_READ_JS, sel)


# 对比度审计：可见文本 → 实际底色（沿祖先合成半透明层；带撕边蒙版的 ::before 视为羊皮纸面）→ WCAG 比值
# 颜色一律经 1×1 canvas 解析：Chrome 把 color-mix() 的计算值打印成 oklab()，手写解析器跟不上所有语法
CONTRAST_JS = """() => {
  const root = document.querySelector('[data-pyquest-game]');
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const cache = new Map();
  const parse = (c) => {
    if (!c || c === 'transparent') return null;
    if (cache.has(c)) return cache.get(c);
    cx.clearRect(0, 0, 1, 1); cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    const out = [d[0], d[1], d[2], d[3] / 255];
    cache.set(c, out); return out;
  };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const contrast = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
  const over = (top, bottom) => [top[0] * top[3] + bottom[0] * (1 - top[3]), top[1] * top[3] + bottom[1] * (1 - top[3]), top[2] * top[3] + bottom[2] * (1 - top[3]), 1];
  const surfaceOf = (el) => {
    const layers = [];
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const before = getComputedStyle(n, '::before');
      if (before.content === '""' && (before.maskImage && before.maskImage !== 'none')) { layers.push([243, 231, 201, 1]); return layers.reverse(); }
      const c = parse(getComputedStyle(n).backgroundColor);
      if (typeof c === 'string') return c;
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) return layers.reverse(); }
    }
    layers.push([58, 42, 28, 1]);
    return layers.reverse();
  };
  const failures = [];
  const seen = new Set();
  for (const el of root.querySelectorAll('*')) {
    if (el.closest('svg, [aria-hidden="true"], .pq-visually-hidden, [disabled], [aria-disabled="true"], iframe') || el.closest('[hidden]')) continue;
    if (el.closest('[disabled], [aria-disabled="true"]')) continue;
    const text = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join('');
    if (!text) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    let alpha = 1;
    for (let n = el; n && n !== root; n = n.parentElement) alpha *= parseFloat(getComputedStyle(n).opacity);
    if (alpha < 0.99) continue; // 入场淡入 / 禁用态的半透明：按稳态与 WCAG 豁免处理，不算对比度
    const fg0 = parse(cs.color);
    const layers = surfaceOf(el);
    if (typeof fg0 === 'string' || typeof layers === 'string') { failures.push(['unsupported', el.className, text.slice(0, 16), fg0, layers]); continue; }
    let bg = [58, 42, 28, 1];
    for (const layer of layers) bg = over(layer, bg);
    const fg = over([fg0[0], fg0[1], fg0[2], fg0[3] * alpha], bg);
    const ratio = contrast(fg, bg);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
    if (ratio < (large ? 3 : 4.5)) {
      const key = el.className + '|' + text.slice(0, 12) + '|' + cs.color;
      if (seen.has(key)) continue;
      seen.add(key);
      failures.push([Math.round(ratio * 100) / 100, el.tagName.toLowerCase() + '.' + String(el.className).split(' ').slice(0, 2).join('.'), text.slice(0, 16), cs.color, 'rgb(' + bg.map(Math.round).join(', ') + ')', size + 'px/' + cs.fontWeight]);
    }
  }
  return failures.slice(0, 12);
}"""

OVERFLOW_JS = """() => {
  const vw = window.innerWidth;
  const root = document.querySelector('[data-pyquest-game]');
  const scrollable = (el) => {
    if (el.closest('[data-pq-map-viewport]')) return true;
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) { const cs = getComputedStyle(n); if (/(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1) return true; }
    return false;
  };
  const clipped = [];
  for (const el of root.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])')) {
    if (el.disabled || el.closest('[hidden]') || el.closest('[aria-hidden="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > vw + 1 || r.left < -1) { if (!scrollable(el)) clipped.push('<' + el.tagName.toLowerCase() + '> ' + Math.round(r.left) + '→' + Math.round(r.right) + ' ' + (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 14)); }
  }
  return { overflow: document.documentElement.scrollWidth - vw, body: document.body.scrollWidth - vw, clipped: clipped.slice(0, 8) };
}"""


def keyboard_modality(page: Page) -> None:
    page.evaluate("() => { const d = document.querySelector('[data-pyquest-game] .pq-modal'); if (d) d.focus(); }")
    page.keyboard.press("Tab")


def contrast_ratio(fg: str, bg: str) -> float:
    def lum(c):
        r, g, b = (int(x) for x in re.findall(r"\d+", c)[:3])
        f = lambda v: (v / 255) / 12.92 if v / 255 <= 0.03928 else (((v / 255) + 0.055) / 1.055) ** 2.4  # noqa: E731
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    la, lb = lum(fg), lum(bg)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


# ---------------------------------------------------------------- 1. chrome 框 + 标题牌（全部屏幕）


def test_every_screen_renders_chrome_frame_and_title_plate(pyquest_page: Page, pyquest_url: str) -> None:
    """走遍全部屏幕：标题栏 LOGO 是钢牌（金字）、金币是铜牌、设置 / 全屏是圆钢按钮、底部有钢带与铆钉；舞台窗口有钢板带与铆钉；
    chrome 屏幕（集市 / 荣耀殿堂 / 实验室 / 冒险档案 / 设置 / 关于 / 裂隙）与每个弹窗都是木框 + 钢带 + 铆钉；
    每个屏幕标题与弹窗标题都是卷轴标题牌（深钢底、亮金小型大写字、两端卷轴头）；地图工具条是 chrome 条，
    集市 / 荣耀殿堂 / 实验室是带贴纸图标的钢板图标按钮，返回 / 总览两枚导航按钮保持原样。"""
    load_archive(pyquest_page, pyquest_url, everything_done_archive())
    results = visit_screens(pyquest_page, lambda name: pyquest_page.evaluate(CHROME_JS))
    bad = {name: r["issues"] for name, r in results.items() if r["issues"]}
    assert not bad, json.dumps(bad, ensure_ascii=False, indent=1)
    assert results["map"]["iconPlates"] == 3
    assert any("W01" in p for p in results["level panel"]["plates"]), results["level panel"]["plates"]
    assert len(results["menu"]["plates"]) == 0, "主菜单标题是浮雕大字，不是标题牌"


# ---------------------------------------------------------------- 2. 羊皮纸阅读面


def test_reading_surfaces_use_deckled_parchment_with_brass_corners(pyquest_page: Page, pyquest_url: str) -> None:
    """课程旅程节拍、试炼题卡、弹窗正文、实验室简报 / 验证题 / 解析都是羊皮纸面：撕边蒙版的 ::before 纸面、
    黄铜包角的 ::after、随撕边走的 drop-shadow 分层投影、墨字、无边框。"""
    load_archive(pyquest_page, pyquest_url, everything_done_archive())
    seen: dict[str, list[str]] = {}

    def check(name: str):
        r = pyquest_page.evaluate(PARCHMENT_JS)
        seen[name] = r["found"]
        return r["issues"]

    issues = visit_screens(pyquest_page, check)
    bad = {name: i for name, i in issues.items() if i}
    assert not bad, json.dumps(bad, ensure_ascii=False, indent=1)
    assert "pq-beat" in seen["journey"], seen["journey"]
    assert "pq-trial__card" in seen["trial"], seen["trial"]
    assert "pq-modal__body" in seen["level panel"], seen["level panel"]
    assert "pq-modal__body" in seen["confirm dialog"], seen["confirm dialog"]
    assert "pq-lab-scene__briefrow" in seen["lab scene"], seen["lab scene"]
    assert "pq-modal__body" not in seen["deck mode"], "课件模式正文是 iframe，不是羊皮纸"


# ---------------------------------------------------------------- 3. 按钮三态


def test_buttons_expose_rest_hover_pressed_and_focus_states(pyquest_page: Page, pyquest_url: str) -> None:
    """主按钮 = 深钢板 + 亮金小型大写标签；次要按钮 = 羊皮纸 + 墨；危险按钮 = 羊皮纸 + 朱砂。
    悬停换底色，按压位移 1px（transform 变化）并换成内凹阴影；键盘焦点下 3px 金环。标题栏圆钢按钮按压同样下沉 1px。"""
    load_archive(pyquest_page, pyquest_url, everything_done_archive())
    pyquest_page.evaluate("PyQuestGame.active.showMenu()")
    pyquest_page.mouse.move(2, 2)  # 刚点过「继续游戏」：先把指针挪开，读到的才是静止态而不是悬停态
    pyquest_page.wait_for_timeout(250)
    nav = pyquest_page.get_by_role("navigation", name="主菜单", exact=True)
    primary, secondary = nav.get_by_role("button", name="继续游戏", exact=True), nav.get_by_role("button", name="集市", exact=True)
    danger = nav.get_by_role("button", name="新游戏", exact=True)  # 次要按钮；危险变体在确认弹窗里
    gear = pyquest_page.locator(f"{GAME} [data-pq-settings]")

    def read(loc):
        return loc.evaluate(
            "el => { const cs = getComputedStyle(el); return { bg: cs.backgroundColor, color: cs.color, transform: cs.transform, shadow: cs.boxShadow, variant: cs.fontVariant, spacing: cs.letterSpacing }; }")

    def state(loc, done=lambda s: True):
        """过渡是 0.12s：轮询到 done(s) 成立（上限 3s）再返回，机器高负载下不会读到半截的矩阵。"""
        deadline = time.monotonic() + 3
        while True:
            s = read(loc)
            if done(s) or time.monotonic() > deadline:
                return s
            pyquest_page.wait_for_timeout(40)

    def pressed_y(s: dict) -> float:  # matrix(1, 0, 0, 1, 0, ty) → ty
        return float(s["transform"].rsplit(",", 1)[1].rstrip(")")) if s["transform"].startswith("matrix") else 0.0

    rest = {"primary": state(primary, lambda s: s["bg"] == STEEL_DARK), "secondary": state(secondary, lambda s: s["bg"] == PARCHMENT), "gear": state(gear, lambda s: s["transform"] == "none")}
    assert rest["primary"]["bg"] == STEEL_DARK and rest["primary"]["color"] == GOLD_BRIGHT, rest["primary"]
    assert rest["primary"]["variant"] == "small-caps" or "small-caps" in rest["primary"]["variant"], rest["primary"]
    assert rest["secondary"]["bg"] == PARCHMENT and rest["secondary"]["color"] == INK, rest["secondary"]
    assert rest["gear"]["transform"] == "none"

    # 悬停：底色变化；主按钮内圈出现金色描边（内圈从钢色过渡到金色，等到插值结束才是 rgb(242,195,61)）
    primary.hover()
    hovered = state(primary, lambda s: "rgb(242, 195, 61)" in s["shadow"])
    assert hovered["bg"] != rest["primary"]["bg"], hovered
    secondary.hover()
    hovered_secondary = state(secondary, lambda s: s["bg"] != rest["secondary"]["bg"])
    assert hovered_secondary["bg"] != rest["secondary"]["bg"], hovered_secondary
    pyquest_page.wait_for_timeout(200)  # 次按钮的阴影过渡落定，供下面按压态对比

    # 按压：位移 1px、阴影换成按压态。读完后把指针拖离按钮再松开——否则松开就是一次点击（「集市」会真的打开集市）
    def press(loc):
        loc.hover()
        pyquest_page.mouse.down()
        pressed = state(loc, lambda s: pressed_y(s) >= 0.999)
        pyquest_page.mouse.move(2, 2)
        pyquest_page.mouse.up()
        return pressed

    pressed = press(secondary)
    assert abs(pressed_y(pressed) - 1) < 0.01 and pressed["shadow"] != hovered_secondary["shadow"], pressed
    pressed_primary = press(primary)
    assert abs(pressed_y(pressed_primary) - 1) < 0.01 and pressed_primary["shadow"] != hovered["shadow"], pressed_primary
    pressed_gear = press(gear)
    assert abs(pressed_y(pressed_gear) - 1) < 0.01, pressed_gear
    expect(region(pyquest_page, "主菜单")).to_be_visible()  # 三次按压都没有触发点击
    pyquest_page.wait_for_timeout(250)

    # 危险变体：羊皮纸 + 朱砂字与朱砂边
    danger.click()
    confirm = pyquest_page.get_by_role("dialog", name="新游戏", exact=True)
    danger_btn = confirm.get_by_role("button", name="确认新游戏", exact=True)
    danger_state = state(danger_btn)
    assert danger_state["bg"] == PARCHMENT and danger_state["color"] == "rgb(178, 58, 58)", danger_state
    assert "rgb(178, 58, 58)" in danger_btn.evaluate("el => getComputedStyle(el).borderTopColor")
    confirm.get_by_role("button", name="取消", exact=True).click()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)


# ---------------------------------------------------------------- 4. 焦点环


def test_focus_ring_is_a_three_px_gold_ring_visible_on_every_surface(pyquest_page: Page, pyquest_url: str) -> None:
    """键盘模态下：羊皮纸面上的按钮、木框上的标签牌、标题栏圆钢按钮、复选框获得焦点都有 3px 实线金环（--pq-gold-bright）
    + 2px 墨色衬边；金环或衬边至少一层对底色 ≥ 3:1（羊皮纸面上靠衬边、木钢面上靠金环）。"""
    load_archive(pyquest_page, pyquest_url, everything_done_archive())
    page = pyquest_page
    page.keyboard.press("Shift")  # 键盘模态
    targets = [
        (f"{GAME} .pq-map__bar .pq-icon-plate > button.pq-btn", WOOD),
        (f"{GAME} .pq-map__bar > button.pq-btn", STEEL_DARK),
        (f"{GAME} [data-pq-settings]", STEEL_DARK),
        (f"{GAME} .pq-node[data-pq-level='w01']", PARCHMENT),
    ]
    rings = {}
    for sel, bg in targets:
        page.keyboard.press("Tab")
        r = focus_ring(page, sel)
        rings[sel.split(" ", 1)[1]] = r
        assert r["visible"], (sel, r)
        assert r["width"] == "3px" and r["style"] == "solid" and r["color"] == GOLD_BRIGHT, (sel, r)
        assert "rgb(43, 29, 14) 0px 0px 0px 2px" in r["shadow"], (sel, r)
        assert max(contrast_ratio(r["color"], bg), contrast_ratio(INK, bg)) >= 3, (sel, bg)
    # 羊皮纸面上的控件：主菜单按钮与设置里的复选框
    page.evaluate("PyQuestGame.active.showMenu()")
    for sel in [f"{GAME} nav.pq-menu__actions button.pq-btn--primary", f"{GAME} nav.pq-menu__actions button.pq-btn:not(.pq-btn--primary)"]:
        page.keyboard.press("Tab")
        r = focus_ring(page, sel)
        assert r["visible"] and r["width"] == "3px" and r["color"] == GOLD_BRIGHT, (sel, r)
        assert contrast_ratio(INK, PARCHMENT) >= 3, "羊皮纸面上靠墨色衬边保证可见"
    menu(page, "设置").click()
    page.keyboard.press("Tab")
    r = focus_ring(page, f"{GAME} section.pq-settings input.pq-switch__input")
    assert r["visible"] and r["width"] == "3px" and r["color"] == GOLD_BRIGHT, r
    assert contrast_ratio(GOLD_BRIGHT, WOOD) >= 3, "木面上靠金环保证可见"


# ---------------------------------------------------------------- 5. 对比度 AA


def test_text_contrast_meets_aa_on_parchment_and_chrome(pyquest_page: Page, pyquest_url: str) -> None:
    """走遍全部屏幕：每个可见文本的实际前景色对实际底色（沿祖先合成半透明层；羊皮纸面按 #f3e7c9）≥ 4.5:1，
    大字（≥24px 或 ≥18.66px 粗体）≥ 3:1。禁用控件豁免。"""
    load_archive(pyquest_page, pyquest_url, everything_done_archive())

    def check(name: str):
        keyboard_modality(pyquest_page)
        try:  # 有限的入场动画落定后再审计稳态（循环动画：旗帜 / 化身，不算）
            pyquest_page.wait_for_function("() => document.getAnimations().every(a => a.playState !== 'running' || a.effect.getTiming().iterations === Infinity)", timeout=2500)
        except Exception:  # noqa: BLE001 - Playwright TimeoutError：屏幕本身有动画在跑，按当时的稳态审计
            pass
        return pyquest_page.evaluate(CONTRAST_JS)

    results = visit_screens(pyquest_page, check)
    bad = {name: fails for name, fails in results.items() if fails}
    assert not bad, json.dumps(bad, ensure_ascii=False, indent=1)


# ---------------------------------------------------------------- 7. 空态 / 加载态插画

STATE_JS = """(sel) => {
  const el = document.querySelector(sel);
  const before = getComputedStyle(el, '::before'), after = getComputedStyle(el, '::after');
  return { art: el.getAttribute('data-pq-state-art'), role: el.getAttribute('role'), glyph: before.backgroundImage.slice(0, 28),
           glyphSize: before.width, glow: after.backgroundImage.includes('radial-gradient'),
           accent: getComputedStyle(el).getPropertyValue('--pq-accent').trim(), color: getComputedStyle(el).color };
}"""


def test_empty_and_loading_states_get_region_coloured_illustrations(pyquest_page: Page, pyquest_url: str) -> None:
    """加载态（课程旅程内容延迟到达）与错误空态（题池三个来源都取不到）由 game.js 的观察器补上插画：
    PyQuestArt 贴纸图标以 data URL 写进 --pq-state-art（::before 的 84px 图标），地区色光晕落在图标底下（::after，
    试炼 section 自己没有地区色时按当前关卡补上）；加载文案是 role=status。"""
    held: list = []
    pyquest_page.route("**/pyquest/game/w01.journey.json", lambda route: held.append(route))
    load_archive(pyquest_page, pyquest_url, everything_done_archive())
    panel = open_panel(pyquest_page)
    panel.locator("[data-pq-action='journey']").click()
    journey = pyquest_page.locator(f"{GAME} section.pq-journey")
    expect(journey).to_have_attribute("data-pq-journey-state", "loading")
    loading = journey.locator(".pq-loading.pq-state[data-pq-state-art='hourglass']")
    expect(loading).to_have_count(1)
    info = pyquest_page.evaluate(STATE_JS, f"{GAME} section.pq-journey .pq-loading.pq-state")
    assert info["role"] == "status", info
    assert info["glyph"].startswith('url("data:image/svg+xml') and info["glyphSize"] == "84px" and info["glow"], info
    assert info["accent"] == "#e07a2f", "启程营地的地区色（campaign.js 的 accent）"
    assert info["color"] == INK, "羊皮纸舞台上的加载文案是墨色"
    held.pop().continue_()
    expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    journey.locator("[data-pq-journey-back]").click()
    expect(region(pyquest_page, "地图")).to_be_visible()

    pyquest_page.route("**/pyquest/game/w01*.json", lambda route: route.abort())
    pyquest_page.route("**/python/v2/**", lambda route: route.abort())
    panel = open_panel(pyquest_page)
    panel.locator("[data-pq-action='trial']").click()
    empty = region(pyquest_page, "试炼").locator(".pq-trial__empty.pq-state[data-pq-state-art='phantom']")
    expect(empty).to_be_visible(timeout=15_000)
    info = pyquest_page.evaluate(STATE_JS, f"{GAME} .pq-trial__empty.pq-state")
    assert info["glyph"].startswith('url("data:image/svg+xml') and info["glow"], info
    assert info["accent"] == "#e07a2f", info
    region(pyquest_page, "试炼").get_by_role("button", name="返回地图", exact=True).click()
    expect(region(pyquest_page, "地图")).to_be_visible()
    # 课程旅程的「加载失败」页在实践中到不了：关卡面板先探测内容，缺文件时入口保持禁用（journey.js 的 after 钩子），
    # 所以这里只验证可达的两态；装饰器对那条错误页的映射是防御性的。


# ---------------------------------------------------------------- 6. 三视口：无横向溢出 + 截图


def screenshot_dir() -> Path:
    return ROOT / "test-results" / "screenshots" / "v2"


@pytest.mark.parametrize(("width", "height"), VIEWPORTS)
def test_no_horizontal_overflow_and_screenshots_at_three_viewports(pyquest_page: Page, pyquest_url: str, width: int, height: int) -> None:
    """1920 / 1366 / 390 三视口走遍全部屏幕：documentElement 无横向溢出、可用控件不被裁出视口；
    每屏截图到 test-results/screenshots/v2/<宽>x<高>/NN-<屏幕>.png，并写 manifest.json（路径清单）。"""
    pyquest_page.set_viewport_size({"width": width, "height": height})
    out = screenshot_dir() / f"{width}x{height}"
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.png"):
        old.unlink()
    load_archive(pyquest_page, pyquest_url, everything_done_archive())
    shots: list[str] = []

    def settle() -> None:
        try:
            pyquest_page.wait_for_function("() => document.getAnimations().every(a => a.playState !== 'running')", timeout=2500)
        except Exception:  # noqa: BLE001 - 屏幕本身有循环动画（旗帜 / 化身）
            pass

    def shot(name: str) -> None:
        settle()
        path = out / f"{len(shots) + 1:02d}-{name.replace(' ', '-')}.png"
        pyquest_page.screenshot(path=str(path))
        shots.append(str(path.relative_to(ROOT)).replace("\\", "/"))

    def check(name: str):
        return pyquest_page.evaluate(OVERFLOW_JS)

    results = visit_screens(pyquest_page, check, shot=shot)
    bad = {name: r for name, r in results.items() if r["overflow"] > 0 or r["body"] > 0 or r["clipped"]}
    assert not bad, json.dumps(bad, ensure_ascii=False, indent=1)
    manifest = screenshot_dir() / f"manifest-{width}x{height}.json"
    manifest.write_text(json.dumps(shots, ensure_ascii=False, indent=1), encoding="utf-8")
    assert len(shots) == len(SCREEN_NAMES) and all((ROOT / s).is_file() for s in shots)
    print("\n".join(shots))
