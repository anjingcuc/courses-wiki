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
