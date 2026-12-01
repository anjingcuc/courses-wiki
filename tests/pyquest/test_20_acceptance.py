"""T20 · 收口验收（#59）：课程主页 hero 按钮、16 关 3★ 与 28 成就可达、损坏导入拒绝、禁用文案扫描、
≤700px 重排 / 动效减弱 / 无障碍三道审计，以及补缺 ②「开始游戏」把临时设置带进新档案。

接缝（seam 1）：构建后的 site/ —— 课程主页读 HTML 产物，游戏在真实 /courses-wiki/ 前缀下用真实浏览器驱动；
PyQuestAchievements.evaluate / claim 与 PyQuestCore.parseArchive 是工单明文公开给 #59 的接口。
期望值不靠被测代码算：成就清单按 GDD §12 表写死，禁用文案按 AGENTS.md「内容原则」写死。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site"
FIXTURES = Path(__file__).parent / "fixtures"
GAME = "[data-pyquest-game]"
ARCHIVE_KEY = "pyquest:archive:v1"
FORBIDDEN = ("成绩构成", "评分比例", "考核方式")

# GDD §12 表：28 条成就（id, 名称, 展示分组）
GDD_ACHIEVEMENTS = [
    ("first-step", "启程", "入门"), ("first-perfect", "完美首战", "入门"), ("first-drop", "意外之喜", "入门"), ("first-lab", "动手派", "入门"),
    ("toolchain", "工具齐全", "阶段"), ("type-whisperer", "看数据先看类型", "阶段"), ("loop-slayer", "循环杀手克星", "阶段"),
    ("exception-proof", "扛得住", "阶段"), ("ethics-three", "伦理三问", "阶段"), ("honest-chart", "不说谎的图", "阶段"),
    ("review-three-step", "审查三步法", "阶段"), ("engine-hood", "拧开引擎盖", "阶段"), ("machine-talk", "机器话", "阶段"),
    ("react-human", "人肉 ReAct", "阶段"), ("three-pits", "联调三坑", "阶段"), ("defense-three", "答辩三问", "阶段"),
    ("rift-walker", "裂隙行者", "阶段"), ("all-journeys", "课堂常客", "阶段"),
    ("rag-handmade", "手搓 RAG", "实验"), ("venv-doctor", "环境医生", "实验"), ("all-labs", "实验全能", "实验"),
    ("full-clear", "全蟒通关", "精通"), ("all-stars", "群星归位", "精通"), ("pure-three-star", "无道具三星", "精通"),
    ("comeback", "逆风翻盘", "隐藏"), ("speed-runner", "速通者", "隐藏"), ("collector", "收藏家", "隐藏"), ("easter-egg", "蟒蛇彩蛋", "隐藏"),
]
TIER_REWARDS = {"入门": 30, "阶段": 50, "实验": 50, "精通": 80}
SHOP_SKINS = ["peach", "jade", "ember", "glacier", "ink", "void", "sunburst"]
WEEKS = [f"w{i:02d}" for i in range(1, 17)]
ALL_SCENES = {  # 注册表里全部场景（lab-wrapped.js / lab-*.js）
    "lab-m0": ["m0-prompt-build", "m0-prompt-diagnose"], "lab-m1": ["m1-interpreter"],
    "lab-m2": ["m2-objects", "m2-base64"], "lab-m3": ["m3-selectors", "m3-pipeline"],
    "lab-m4": ["m4-venv-conflict", "m4-review-spot"], "lab-m5": ["m5-rag-retrieval", "m5-react-walkthrough"],
    "lab-m6": ["m6-integration-pits"], "lab-m7": ["m7-ability-model"],
}


# ---------------------------------------------------------------- 小工具


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def load_fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def archive_in_browser(page: Page) -> dict | None:
    raw = page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY)
    return None if raw is None else json.loads(raw)


def coin_value(page: Page) -> int:
    return int(page.locator(f"{GAME} [data-pq-coin-value]").inner_text())


def menu(page: Page, name: str):
    return page.get_by_role("navigation", name="主菜单", exact=True).get_by_role("button", name=name, exact=True)


def import_archive(page: Page, pyquest_url: str, payload: bytes, name: str = "pyquest-archive-v1.json") -> None:
    """真实导入路径：主菜单 → 冒险档案 → 选文件（→ 确认弹窗）。"""
    open_game(page, pyquest_url)
    menu(page, "冒险档案").click()
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({"name": name, "mimeType": "application/json", "buffer": payload})


def load_archive(page: Page, pyquest_url: str, archive: dict) -> None:
    """本机已有档案的路径：写唯一存储键后重载，再「继续游戏」进地图。"""
    open_game(page, pyquest_url)
    page.evaluate("([key, value]) => localStorage.setItem(key, JSON.stringify(value))", [ARCHIVE_KEY, archive])
    page.reload()
    page.wait_for_load_state("networkidle")
    menu(page, "继续游戏").click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


# ---------------------------------------------------------------- 档案夹具（GDD §13 形状）


def best(correct: int, *, total: int = 10, attempts: int = 1, perfect: bool = False, assisted: bool = False, boosted: bool = False) -> dict:
    stars = 3 if correct >= -(-total * 9 // 10) else 2 if correct >= -(-total * 7 // 10) else 1
    return {"correct": correct, "total": total, "stars": stars, "perfect": perfect, "unassistedStars": 0 if assisted else stars,
            "displayStars": 3 if boosted else stars, "starBoosted": boosted, "assisted": assisted, "attempts": attempts}


def level_entry(trial_best: dict | None = None, *, journey: bool = False, rift: int = 0) -> dict:
    return {
        "journey": {"visited": [], "completed": journey, "rewarded": journey},
        "trial": {"best": dict(trial_best or best(0, attempts=0)), "draft": None, "lastOrder": []},
        "rift": {"completed": rift > 0, "completions": rift, "bestCorrect": 0, "draft": None},
    }


def lab_entry(lab_id: str, done: list[str]) -> dict:
    return {"scenes": {s: {"done": s in done, "attempts": 1 if s in done else 0} for s in ALL_SCENES[lab_id]}, "rewarded": list(done), "drafts": {}}


def base_archive(levels: dict | None = None, labs: dict | None = None, **overrides) -> dict:
    archive = {
        "version": 1, "levelId": "w01", "settings": {"reducedMotion": False, "sfx": True, "music": True},
        "coins": 1000, "rngState": 1831565813, "inventory": {}, "skins": ["default"], "activeSkin": "default", "doubleArmed": False,
        "levels": {} if levels is None else levels, "labs": {} if labs is None else labs,
        "achievements": {"claimed": []}, "drops": {"misses": 0, "pending": []},
        "createdAt": "2026-11-01T08:00:00.000Z", "updatedAt": "2026-11-20T08:00:00.000Z",
    }
    archive.update(overrides)
    return archive


def everything_done_archive() -> dict:
    """16 关原始无协助 3★（部分完美）、16 个课程旅程、5 关裂隙、13 个实验场景、7 款皮肤，外加四条隐藏成就的历史计数。"""
    levels = {week: level_entry(best(10, perfect=i % 2 == 0), journey=True, rift=1 if i < 5 else 0) for i, week in enumerate(WEEKS)}
    labs = {lab: lab_entry(lab, scenes) for lab, scenes in ALL_SCENES.items()}
    return base_archive(
        levels, labs, skins=["default", *SHOP_SKINS],
        achievements={"claimed": [], "stats": {"drops": 3, "comeback": {"w03": 2}, "speedRun": {"w02": True}, "easterEgg": True,
                                                "lastUnlock": "", "hints": {}}, "queue": []},
    )


# ---------------------------------------------------------------- 补缺 ②：临时设置随「开始游戏」进档案


def test_guest_settings_chosen_before_start_carry_into_the_fresh_archive(pyquest_page: Page, pyquest_url: str) -> None:
    """没有档案时在主菜单「设置」里选的 动效减弱 / 音效 / 音乐，点「开始游戏」后原样进入新档案并继续生效；
    之前 createArchive() 的默认值把它们全部冲掉（root 上的 pq-reduced-motion 也被摘掉）。"""
    open_game(pyquest_page, pyquest_url)
    menu(pyquest_page, "设置").click()
    panel = pyquest_page.get_by_role("region", name="设置", exact=True)
    panel.get_by_role("checkbox", name="动效减弱", exact=True).check()
    panel.get_by_role("checkbox", name="音效", exact=True).uncheck()
    panel.get_by_role("checkbox", name="音乐", exact=True).uncheck()
    assert archive_in_browser(pyquest_page) is None, "尚无档案：设置只是临时记着"
    expect(pyquest_page.locator(GAME)).to_have_class(re.compile(r"\bpq-reduced-motion\b"))  # 无档案时开关立即生效
    panel.get_by_role("button", name="完成", exact=True).click()

    menu(pyquest_page, "开始游戏").click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    archive = archive_in_browser(pyquest_page)
    assert archive is not None and archive["settings"] == {"reducedMotion": True, "sfx": False, "music": False}, "临时设置写进新档案"
    expect(pyquest_page.locator(GAME)).to_have_class(re.compile(r"\bpq-reduced-motion\b"))  # 开局后动效减弱仍在
    assert pyquest_page.evaluate("[PyQuestAudio.sfx, PyQuestAudio.music]") == [False, False], "音频开关不被默认值冲回"

    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    menu(pyquest_page, "继续游戏").click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert archive_in_browser(pyquest_page)["settings"] == {"reducedMotion": True, "sfx": False, "music": False}, "刷新后仍随档案保留"
    pyquest_page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="返回主菜单", exact=True).click()
    menu(pyquest_page, "设置").click()
    panel = pyquest_page.get_by_role("region", name="设置", exact=True)
    expect(panel.get_by_role("checkbox", name="动效减弱", exact=True)).to_be_checked()
    expect(panel.get_by_role("checkbox", name="音效", exact=True)).not_to_be_checked()
    expect(panel.get_by_role("checkbox", name="音乐", exact=True)).not_to_be_checked()


# ---------------------------------------------------------------- A1：课程主页 hero 按钮


HERO_BUTTON = re.compile(r'<a\b[^>]*href="/courses-wiki/pyquest/"[^>]*>\s*进入闯关 · 蟒蛇远征[^<]*</a>')


def test_course_homepage_hero_links_to_the_game_outside_weekmap_regions() -> None:
    """docs/python.md hero 区 CTA 行多一枚「进入闯关 · 蟒蛇远征」：原生 HTML 链接（不被 mkdocs 重写）指向最终 URL
    /courses-wiki/pyquest/；按钮在 .pyv2-hero 内、且不在任何 WEEKMAP 标记区里（标记区由 sync-week-map.py 拥有）。"""
    source = (ROOT / "docs/python.md").read_text(encoding="utf-8")
    lines = source.splitlines()
    button_lines = [i for i, line in enumerate(lines) if "进入闯关 · 蟒蛇远征" in line]
    assert len(button_lines) == 1, "hero 按钮恰好一枚"
    button_line = lines[button_lines[0]]
    assert 'href="/courses-wiki/pyquest/"' in button_line, "原生 HTML 链接必须写最终 URL"
    assert "pyv2-btn" in button_line and "<a " in button_line
    assert "pyv2-hero" in "\n".join(lines[: button_lines[0]]) and "<!-- WEEKMAP" not in "\n".join(lines[: button_lines[0]]), "按钮在 hero 区"
    depth = 0
    for line in lines:
        if "<!-- WEEKMAP:BEGIN" in line:
            depth += 1
        if "进入闯关 · 蟒蛇远征" in line:
            assert depth == 0, "按钮不得落在 WEEKMAP 标记区内"
        if "<!-- WEEKMAP:END" in line:
            depth -= 1
    assert not [word for word in FORBIDDEN if word in button_line]

    built = (SITE / "python/index.html").read_text(encoding="utf-8")
    match = HERO_BUTTON.search(built)
    assert match, "构建产物里保留原生链接（mkdocs 不重写 HTML 块里的 href）"
    assert "pyv2-btn" in match.group(0), "沿用主页按钮样式"
    assert (SITE / "pyquest/index.html").is_file(), "链接目标存在"


# ---------------------------------------------------------------- 三道审计共用：走遍全部屏幕
#
# 屏幕：menu / settings / archive / hall / shop / map / level panel / journey / deck modal / trial / result /
#       rift / lab hub / lab scene。visit_screens(page, check) 每到一个屏幕调用 check(name) 并收集返回值，
# check 内部不做断言——先收集再整体断言，一次运行就能看全所有屏幕的问题。

QUIZ_SCRIPT = re.compile(r'<script type="application/json" class="quiz-data">\s*(.*?)\s*</script>', re.S)
SCREEN_NAMES = ["menu", "settings", "archive", "hall", "shop", "map", "level panel", "journey", "deck modal", "trial",
                "result", "rift", "lab hub", "lab scene"]


def region(page: Page, name: str):
    return page.get_by_role("region", name=name, exact=True)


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
    """W01 题池的正确答案：题干 → 正确选项文本（来自构建产物里的 quiz JSON 与补充题，与游戏同源但在这里独立解析）。"""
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


def run_w01_trial_to_result(page: Page, on_trial=None):
    """从关卡面板进 W01 试炼，全部答对，停在结算页（返回结算区域）；第一题出现后先调 on_trial() 记录试炼屏。"""
    panel = open_panel(page)
    btn = panel.locator("[data-pq-action='trial']")
    expect(btn).to_be_enabled()
    btn.click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    section = region(page, "试炼")
    section.locator("[data-pq-question]").first.wait_for(timeout=15_000)
    if on_trial:
        on_trial()
    answers = w01_answers()
    while section.locator("[data-pq-action='next']").count():
        right = answers[section.locator("[data-pq-question]").text_content().strip()]
        options = section.locator("button[data-pq-option]")
        texts = [strip_ticks(options.nth(i).locator(".pq-trial__option-text").text_content().strip()) for i in range(options.count())]
        options.nth(texts.index(right)).click()
        section.locator("[data-pq-action='next']").click()
        if section.locator("[data-pq-question]").count() == 0:
            break
    result = region(page, "试炼结算")
    expect(result).to_be_visible()
    return result


def visit_screens(page: Page, check) -> tuple[dict, dict]:
    """返回 (每屏 check 结果, 附加观测)：附加观测记录弹窗经 Esc 关闭后焦点是否回到触发元素。"""
    out: dict = {}
    extras: dict = {}

    def at(name: str) -> None:
        out[name] = check(name)

    def remember_trigger(locator) -> None:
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
    expect(region(page, "冒险档案")).to_be_visible()
    at("archive")
    region(page, "冒险档案").get_by_role("button", name="返回主菜单", exact=True).click()
    menu(page, "荣耀殿堂").click()
    expect(region(page, "荣耀殿堂")).to_be_visible()
    at("hall")
    region(page, "荣耀殿堂").get_by_role("button", name="返回主菜单", exact=True).click()
    menu(page, "集市").click()
    expect(region(page, "集市")).to_be_visible()
    at("shop")
    region(page, "集市").get_by_role("button", name="返回主菜单", exact=True).click()

    menu(page, "继续游戏").click()
    expect(region(page, "地图")).to_be_visible()
    wait_map_settled(page)
    at("map")

    node = page.locator(f"{GAME} .pq-node[data-pq-level='w01']")
    remember_trigger(node)
    panel = open_panel(page)
    at("level panel")
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    extras["panel_focus_restored"] = focus_back()
    panel = open_panel(page)
    panel.locator("[data-pq-action='journey']").click()
    journey = page.locator(f"{GAME} section.pq-journey")
    expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    at("journey")
    deck_btn = journey.get_by_role("button", name="完整课件", exact=True).first
    remember_trigger(deck_btn)
    deck_btn.click()
    deck = page.locator(f"{GAME} [data-pq-deck-modal]")
    expect(deck).to_be_visible()
    deck_frame = page.frame_locator(f"{GAME} [data-pq-deck-modal] iframe.pq-deck__frame")
    expect(deck_frame.locator("style[data-pq-skin]")).to_have_count(1, timeout=15_000)  # 课件皮肤握手就绪
    at("deck modal")
    deck_frame.locator("body").click(position={"x": 5, "y": 5})  # 焦点进课件：Esc 要经 iframe 转发
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    extras["deck_focus_restored"] = focus_back()
    journey.locator("[data-pq-journey-back]").click()
    expect(region(page, "地图")).to_be_visible()

    result = run_w01_trial_to_result(page, on_trial=lambda: at("trial"))
    at("result")
    result.get_by_role("button", name="返回地图", exact=True).click()
    expect(region(page, "地图")).to_be_visible()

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
    expect(scene.locator("iframe.pq-lab-demo")).to_have_attribute("src", re.compile(r"interpreter\.html$"))
    at("lab scene")
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab.get_by_role("button", name="返回地图", exact=True).click()
    expect(region(page, "地图")).to_be_visible()
    assert list(out) == SCREEN_NAMES, list(out)
    return out, extras


# 页面内检查脚本：返回结构化结果，断言在 Python 侧
OVERFLOW_JS = """() => {
  const vw = window.innerWidth;
  const root = document.querySelector('[data-pyquest-game]');
  const scrollable = el => {
    if (el.closest('[data-pq-map-viewport]')) return true; // 地图视口是可平移 / 缩放的世界内容（方向键自动平移），不是被裁掉的面板
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const cs = getComputedStyle(n); if (/(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1) return true; } return false; };
  const name = el => el.getAttribute('aria-label') || (el.textContent || '').trim().slice(0, 14) || el.className;
  const clipped = [];
  for (const el of root.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="radio"], [tabindex]:not([tabindex="-1"])')) {
    if (el.disabled || el.closest('[hidden]') || el.closest('[aria-hidden="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > vw + 1 || r.left < -1) { if (!scrollable(el)) clipped.push('<' + el.tagName.toLowerCase() + '> ' + Math.round(r.left) + '→' + Math.round(r.right) + ' ' + name(el)); }
  }
  return { overflow: document.documentElement.scrollWidth - vw, body: document.body.scrollWidth - vw, clipped: clipped.slice(0, 8) };
}"""

ANIMATIONS_JS = """() => document.getAnimations().filter(a => a.playState === 'running').map(a => {
  const t = a.effect && a.effect.target;
  const name = t ? ('' + (t.className && t.className.baseVal !== undefined ? t.className.baseVal : t.className) || t.tagName) : '?';
  const kind = a.animationName || (a.transitionProperty ? 'transition:' + a.transitionProperty : a.constructor.name);
  const inGame = !!(t && t.closest && t.closest('[data-pyquest-game]'));
  return (inGame ? 'game ' : 'shell ') + name + ' : ' + kind;
}).slice(0, 12)"""

A11Y_JS = """() => {
  const root = document.querySelector('[data-pyquest-game]');
  const issues = [];
  const labelOf = id => { const n = document.getElementById(id); return n ? n.textContent.trim() : ''; };
  const nameOf = el => {
    const lb = el.getAttribute('aria-labelledby'); if (lb && labelOf(lb)) return true;
    if ((el.getAttribute('aria-label') || '').trim()) return true;
    if (el.labels && el.labels.length && Array.from(el.labels).some(l => l.textContent.trim())) return true;
    if (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit') && (el.value || '').trim()) return true;
    if ((el.getAttribute('title') || '').trim()) return true;
    return (el.textContent || '').trim().length > 0;
  };
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[hidden]'); };
  root.querySelectorAll('section.pq-screen').forEach(s => {
    if (s.getAttribute('role') !== 'region') issues.push('屏幕缺 role=region: ' + s.className);
    if (!(s.getAttribute('aria-label') || '').trim()) issues.push('屏幕缺 aria-label: ' + s.className);
  });
  root.querySelectorAll('[role="dialog"]').forEach(d => {
    const lb = d.getAttribute('aria-labelledby');
    if (!lb || !labelOf(lb)) issues.push('弹窗缺可读标题: ' + d.className);
    if (d.getAttribute('aria-modal') !== 'true') issues.push('弹窗缺 aria-modal: ' + d.className);
  });
  const focusable = root.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"]');
  for (const el of focusable) {
    if (!visible(el) || el.disabled || el.closest('[aria-hidden="true"]')) continue;
    const tag = '<' + el.tagName.toLowerCase() + (el.type ? ' type=' + el.type : '') + ' class="' + el.className + '">';
    if (!nameOf(el)) issues.push('无可访问名称: ' + tag);
    if (el.tagName === 'IFRAME') continue; // iframe 的焦点环改用真实 Tab 验证（程序化聚焦 iframe 不继承 :focus-visible）
    el.focus();
    const cs = getComputedStyle(el);
    const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none');
    if (!ring) issues.push('无可见焦点环: ' + tag + (el.matches(':focus-visible') ? '' : '（未匹配 :focus-visible）'));
  }
  root.querySelectorAll('[data-pq-feedback]').forEach(f => { if (!/^(status|alert)$/.test(f.getAttribute('role') || '')) issues.push('反馈区缺 role: ' + f.className); });
  root.querySelectorAll('[data-pq-status]').forEach(f => { if (f.getAttribute('role') !== 'status') issues.push('status 区缺 role=status'); });
  root.querySelectorAll('[data-pq-alert]').forEach(f => { if (f.getAttribute('role') !== 'alert') issues.push('alert 区缺 role=alert'); });
  const coins = root.querySelector('[data-pq-coins]');
  if (coins && coins.getAttribute('aria-live') !== 'polite') issues.push('标题栏金币缺 aria-live');
  return issues.slice(0, 16);
}"""


def keyboard_modality(page: Page) -> None:
    """把焦点放回父文档的弹窗（若有）再按一次 Tab：之后的程序化焦点按 :focus-visible 处理。
    课件弹层打开时 Tab 会进 iframe 文档，父文档看不到键盘事件，所以先聚焦弹窗本身。"""
    page.evaluate("() => { const d = document.querySelector('[data-pyquest-game] .pq-modal'); if (d) d.focus(); }")
    page.keyboard.press("Tab")


def sweep(page: Page, script: str, before=None) -> tuple[dict, dict]:
    def check(_name):
        if before:
            before()
        return page.evaluate(script)
    return visit_screens(page, check)


# ---------------------------------------------------------------- A2：≤700px 重排审计


@pytest.mark.parametrize("width", [390, 700])  # 390 = 手机竖屏；700 = NARROW_MAX 边界（≤ 仍走重排）
def test_narrow_viewport_sweep_no_horizontal_overflow_and_panels_operable(pyquest_page: Page, pyquest_url: str, width: int) -> None:
    """≤700px（390 与 700 两档）下走遍全部屏幕：documentElement 无横向溢出，且每个可用控件都完整落在视口横向范围内
    （或处于可横向滚动 / 可平移的容器里）。"""
    pyquest_page.set_viewport_size({"width": width, "height": 844})
    load_archive(pyquest_page, pyquest_url, everything_done_archive())
    results, _ = sweep(pyquest_page, OVERFLOW_JS)
    bad = {name: r for name, r in results.items() if r["overflow"] > 0 or r["body"] > 0 or r["clipped"]}
    assert not bad, json.dumps(bad, ensure_ascii=False, indent=1)


# ---------------------------------------------------------------- A3：动效减弱审计


def test_reduced_motion_sweep_has_no_running_css_animation_or_transition(pyquest_page: Page, pyquest_url: str) -> None:
    """系统偏好 prefers-reduced-motion: reduce 下走遍全部屏幕：document.getAnimations() 没有处于 running 的 CSS 过渡 / 动画。"""
    pyquest_page.emulate_media(reduced_motion="reduce")
    load_archive(pyquest_page, pyquest_url, everything_done_archive())
    results, _ = sweep(pyquest_page, ANIMATIONS_JS)
    bad = {name: running for name, running in results.items() if running}
    assert not bad, json.dumps(bad, ensure_ascii=False, indent=1)


# ---------------------------------------------------------------- A4：无障碍审计


def test_a11y_sweep_regions_dialogs_names_focus_rings_and_live_regions(pyquest_page: Page, pyquest_url: str) -> None:
    """走遍全部屏幕：每个 section.pq-screen 是 role=region 且有 aria-label；弹窗 role=dialog + aria-modal + 可读标题；
    可用控件都有可访问名称；键盘模态下任何控件获得焦点都有可见焦点环；反馈区是 status / alert live region，
    标题栏金币 aria-live。关卡面板与课件弹层经 Esc 关闭后焦点回到触发元素。"""
    load_archive(pyquest_page, pyquest_url, everything_done_archive())
    results, extras = sweep(pyquest_page, A11Y_JS, before=lambda: keyboard_modality(pyquest_page))
    bad = {name: issues for name, issues in results.items() if issues}
    assert not bad, json.dumps(bad, ensure_ascii=False, indent=1)
    assert extras == {"panel_focus_restored": True, "deck_focus_restored": True}, extras

    # 课件 iframe：真实 Tab 进入后，焦点落在课件内的控件上（Chromium 不在 iframe 元素本身匹配 :focus-visible），
    # 该控件必须有可见焦点指示；Shift+Tab 回到父文档的关闭按钮，带游戏的 3px 金色焦点环
    open_deck_modal(pyquest_page)
    keyboard_modality(pyquest_page)  # 弹窗获焦后 Tab → 第一个可聚焦项就是课件
    inner_ring = pyquest_page.evaluate("""() => { const f = document.querySelector('[data-pyquest-game] iframe.pq-deck__frame');
        const a = f.contentDocument.activeElement; const cs = getComputedStyle(a);
        return { inFrame: document.activeElement === f, tag: a.tagName, visible: a.matches(':focus-visible'), style: cs.outlineStyle, width: cs.outlineWidth }; }""")
    assert inner_ring["inFrame"] and inner_ring["tag"] not in ("BODY", "HTML"), inner_ring
    assert inner_ring["visible"] and inner_ring["style"] != "none" and inner_ring["width"] != "0px", inner_ring
    # 课件内一路 Shift+Tab 倒退：焦点只能在弹窗内移动（iframe 元素或弹窗控件），最终落到关闭按钮并带 3px 金色焦点环
    outer = None
    for _ in range(6):
        pyquest_page.keyboard.press("Shift+Tab")
        outer = pyquest_page.evaluate("""() => { const d = document.querySelector('[data-pyquest-game] [data-pq-deck-modal]'); const a = document.activeElement;
            const cs = getComputedStyle(a);
            return { inside: d.contains(a), close: a.hasAttribute('data-pq-deck-close'), tag: a.tagName, text: (a.textContent || '').trim().slice(0, 6),
                     visible: a.matches(':focus-visible'), style: cs.outlineStyle, width: cs.outlineWidth }; }""")
        assert outer["inside"], f"Shift+Tab 从课件倒退时穿出了弹窗：{outer}"
        if outer["close"]:
            break
    assert outer["close"] and outer["visible"] and outer["style"] == "solid" and outer["width"] == "3px", outer
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)


def open_deck_modal(page: Page):
    panel = open_panel(page)
    panel.locator("[data-pq-action='journey']").click()
    journey = page.locator(f"{GAME} section.pq-journey")
    expect(journey).to_have_attribute("data-pq-journey-state", "ready", timeout=15_000)
    journey.get_by_role("button", name="完整课件", exact=True).first.click()
    frame = page.frame_locator(f"{GAME} [data-pq-deck-modal] iframe.pq-deck__frame")
    expect(frame.locator("style[data-pq-skin]")).to_have_count(1, timeout=15_000)
    return frame


def test_modal_with_an_embedded_iframe_closes_on_escape_and_keeps_tab_focus_inside(pyquest_page: Page, pyquest_url: str) -> None:
    """弹窗里的同源 iframe（课件 / 演示）拿到焦点时，键盘事件只到达 iframe 文档。openModal 必须：
    ① 把 Esc 监听也挂进 iframe 文档（否则嵌入页加载完成、皮肤握手就绪之前 Esc 关不掉弹窗）；
    ② 嵌入页焦点在它自己的首 / 末可聚焦项时接管 Tab（否则 Shift+Tab 从 iframe 倒退穿出弹窗、落到遮罩后面的控件上）。
    关闭后焦点回到触发按钮。"""
    open_game(pyquest_page, pyquest_url)
    pyquest_page.evaluate("""() => {
      const box = document.createElement('div');
      const frame = document.createElement('iframe');
      frame.title = '嵌入页'; frame.tabIndex = 0; frame.src = 'about:blank';
      box.appendChild(frame);
      PyQuestGame.active.settingsBtn.focus();
      PyQuestCore.openModal({ title: '嵌入测试', content: box, host: document.querySelector('[data-pq-modal]'),
                              actions: [{ label: '关闭', className: 'pq-btn' }] });
    }""")
    dialog = pyquest_page.get_by_role("dialog", name="嵌入测试", exact=True)
    expect(dialog).to_be_visible()
    active = "document.activeElement"
    dialog.frame_locator("iframe").locator("body").click()  # 焦点进入 iframe 文档
    assert pyquest_page.evaluate(f"{active}.tagName") == "IFRAME"

    pyquest_page.keyboard.press("Shift+Tab")  # 嵌入页没有可聚焦项：默认会倒退穿出弹窗
    assert pyquest_page.evaluate(f"{active}.textContent") == "关闭", "倒退离开 iframe 时绕到弹窗最后一个控件"
    pyquest_page.keyboard.press("Tab")  # 从最后一个控件再前进：绕回 iframe，不出弹窗
    assert pyquest_page.evaluate(f"{active}.tagName") == "IFRAME"
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    assert pyquest_page.evaluate(f"{active} === document.querySelector('[data-pyquest-game] [data-pq-settings]')"), "焦点回到触发按钮"
