"""T12 · 实验室框架 + 6 个包装场景（#51）：实验室总览列出 8 个模块实验室，关卡面板与地图
工具条可进入所属实验室；包装场景 = 嵌入现有演示（iframe）+ 1 道验证题，答对才算完成，
首次 +50 金币、重复 0；草稿与尝试次数记入冒险档案。

接缝（seam 1，工单已约定）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动，
断言玩家可见的 UI。PyQuestLabs（register / sceneFrame / 状态模块）与 PyQuestCore.validateArchive
是工单明文公开给 #53 / #56 / #57 的接口，也算接缝。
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
FIXTURES = Path(__file__).parent / "fixtures"

# GDD §11：8 个模块实验室（id = REGIONS[].labModule 加 lab- 前缀；title 为 GDD 原名）
LABS = {
    "lab-m0": ("M0", "提问工坊"), "lab-m1": ("M1", "解释器之旅"), "lab-m2": ("M2", "对象空间"),
    "lab-m3": ("M3", "爬虫靶场"), "lab-m4": ("M4", "工匠诊所"), "lab-m5": ("M5", "魔导工坊"),
    "lab-m6": ("M6", "联调哨塔"), "lab-m7": ("M7", "星象台"),
}
# 本工单交付的 6 个包装场景：场景 id → (实验室, 演示页路径)
WRAPPED = {
    "m1-interpreter": ("lab-m1", "/python/demos/interpreter.html"),
    "m2-objects": ("lab-m2", "/python/demos/objects.html"),
    "m2-base64": ("lab-m2", "/python/demos/base64.html"),
    "m3-selectors": ("lab-m3", "/python/demos/crawler-web-bp.html#sc-selectors"),
    "m3-pipeline": ("lab-m3", "/python/demos/w07-visualization-lab.html?mode=pipeline"),
    "m4-venv-conflict": ("lab-m4", "/python/demos/w07-venv-lab.html?mode=conflict"),
}
SCENE_SHAPE = {"done": False, "attempts": 0}


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def start_game(page: Page, pyquest_url: str) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def upload_archive(page: Page, name: str, payload: bytes) -> None:
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files(
        {"name": name, "mimeType": "application/json", "buffer": payload}
    )


def load_fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def import_fixture_and_continue(page: Page, pyquest_url: str, archive: dict, name: str = "archive.json") -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="冒险档案", exact=True).click()
    upload_archive(page, name, json.dumps(archive, ensure_ascii=False).encode("utf-8"))
    dialog = page.get_by_role("dialog", name="导入冒险档案", exact=True)
    expect(dialog).to_be_visible()
    page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(page.get_by_role("region", name="冒险档案", exact=True).get_by_role("status")).to_contain_text("导入完成")
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def open_hub(page: Page):
    page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="实验室", exact=True).click()
    hub = page.get_by_role("region", name="实验室", exact=True)
    expect(hub).to_be_visible()
    return hub


def node(page: Page, level: str):
    return page.locator(f"{GAME} .pq-node[data-pq-level='{level}']")


def wait_map_settled(page: Page) -> None:
    """等地图进场的镜头动画落定再点节点。"""
    page.wait_for_function("selector => !document.querySelector(selector).hasAttribute('data-pq-anim')", arg=f"{GAME} .pq-map")
    page.wait_for_timeout(50)


def coin_value(page: Page) -> int:
    return int(page.locator(f"{GAME} [data-pq-coin-value]").inner_text())


def archive_in_browser(page: Page) -> dict:
    return json.loads(page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY))


def validate_in_browser(page: Page, archive: dict) -> str:
    return page.evaluate("text => { try { PyQuestCore.validateArchive(JSON.parse(text)); return 'ok'; } catch (e) { return e.message; } }", json.dumps(archive))


# ---------------------------------------------------------------- 状态模块与注册契约


def test_labs_state_module_shapes_eight_labs_and_rejects_bad_entries(pyquest_page: Page, pyquest_url: str) -> None:
    """labs 状态模块：补形为 8 个实验室填 GDD §13 形状（幂等）；导入校验拒绝未知实验室 / 场景、负数、
    没有尝试却声称完成、未完成却声称已发奖、非法草稿。"""
    open_game(pyquest_page, pyquest_url)
    shaped = pyquest_page.evaluate(
        """() => { const a = PyQuestCore.ensureArchiveShape(PyQuestCore.createArchive());
                   PyQuestCore.ensureArchiveShape(a);
                   return a.labs; }"""
    )
    assert list(shaped) == list(LABS), "实验室顺序 = 模块顺序 M0→M7"
    for lab_id, (module, title) in LABS.items():
        entry = shaped[lab_id]
        assert entry["rewarded"] == [] and entry["drafts"] == {}
        lab = pyquest_page.evaluate("id => PyQuestLabs.byId(id)", lab_id)
        assert lab["module"] == module and lab["title"] == title, "注册表与档案键一一对应"
        expected_scenes = [s for s, (owner, _) in WRAPPED.items() if owner == lab_id]
        assert list(entry["scenes"]) == expected_scenes, f"{lab_id} 的场景按注册表补形"
        assert all(v == SCENE_SHAPE for v in entry["scenes"].values())

    assert validate_in_browser(pyquest_page, load_fixture("archive-w01-cleared.json")) == "ok", "空 labs 合法（补形负责补全）"

    def with_labs(labs: dict) -> dict:
        archive = load_fixture("archive-w01-cleared.json")
        archive["labs"] = labs
        return archive

    done = {**SCENE_SHAPE, "done": True, "attempts": 1}
    bad = {
        "unknown lab": with_labs({"lab-m9": {"scenes": {}, "rewarded": [], "drafts": {}}}),
        "unknown scene": with_labs({"lab-m1": {"scenes": {"m9-nope": done}, "rewarded": [], "drafts": {}}}),
        "negative attempts": with_labs({"lab-m1": {"scenes": {"m1-interpreter": {"done": False, "attempts": -1}}, "rewarded": [], "drafts": {}}}),
        "done without attempt": with_labs({"lab-m1": {"scenes": {"m1-interpreter": {"done": True, "attempts": 0}}, "rewarded": [], "drafts": {}}}),
        "rewarded but not done": with_labs({"lab-m1": {"scenes": {"m1-interpreter": SCENE_SHAPE}, "rewarded": ["m1-interpreter"], "drafts": {}}}),
        "rewarded unknown scene": with_labs({"lab-m1": {"scenes": {"m1-interpreter": done}, "rewarded": ["m9-nope"], "drafts": {}}}),
        "draft not an object": with_labs({"lab-m1": {"scenes": {"m1-interpreter": SCENE_SHAPE}, "rewarded": [], "drafts": {"m1-interpreter": "B"}}}),
        "draft selected out of range": with_labs({"lab-m1": {"scenes": {"m1-interpreter": SCENE_SHAPE}, "rewarded": [], "drafts": {"m1-interpreter": {"order": [0, 1, 2, 3], "selected": 7}}}}),
        "draft order not a permutation": with_labs({"lab-m1": {"scenes": {"m1-interpreter": SCENE_SHAPE}, "rewarded": [], "drafts": {"m1-interpreter": {"order": [0, 1, 2, 2], "selected": 0}}}}),
        "scenes not an object": with_labs({"lab-m1": {"scenes": [], "rewarded": [], "drafts": {}}}),
        "rewarded not a list": with_labs({"lab-m1": {"scenes": {}, "rewarded": "m1-interpreter", "drafts": {}}}),
    }
    for label, archive in bad.items():
        assert validate_in_browser(pyquest_page, archive) != "ok", label

    good = with_labs({"lab-m1": {"scenes": {"m1-interpreter": done}, "rewarded": ["m1-interpreter"],
                                 "drafts": {"m1-interpreter": {"order": [2, 0, 3, 1], "selected": 1}}}})
    assert validate_in_browser(pyquest_page, good) == "ok", "一致的完成 + 已发奖 + 合法草稿"


# ---------------------------------------------------------------- 总览


def lab_card(page: Page, lab_id: str):
    return page.get_by_role("region", name="实验室", exact=True).locator(f"[data-pq-lab='{lab_id}']")


def test_fresh_archive_hub_lists_eight_labs_with_unlock_rule_and_coming_soon(pyquest_page: Page, pyquest_url: str) -> None:
    """新档案：地图工具条有「实验室」；总览列出 8 个模块实验室（GDD 原名 + 模块/地区 eyebrow）。
    M0 所属地区 W01 恒开放 → 开放但场景未建「即将开放」；M1–M7 锁定并说明哪一关通关后开放。"""
    start_game(pyquest_page, pyquest_url)
    assert "showLabs" in pyquest_page.evaluate("PyQuestCore.SCREEN_NAMES") and "showLab" in pyquest_page.evaluate("PyQuestCore.SCREEN_NAMES"), "屏幕名登记在 SCREEN_NAMES（钩子按方法名生效）"
    map_region = pyquest_page.get_by_role("region", name="地图", exact=True)
    expect(map_region.get_by_role("button", name="总览", exact=True)).to_be_visible()
    expect(map_region.get_by_role("button", name="返回主菜单", exact=True)).to_be_visible()

    hub = open_hub(pyquest_page)
    assert pyquest_page.evaluate("PyQuestGame.active.current") == "showLabs"
    expect(hub.get_by_role("heading", name="实验室", exact=True)).to_be_visible()
    expect(hub.locator("[data-pq-lab]")).to_have_count(8)
    for lab_id, (module, title) in LABS.items():
        card = lab_card(pyquest_page, lab_id)
        expect(card).to_contain_text(title)
        expect(card.locator(".pq-lab-card__eyebrow")).to_contain_text(module)
    expect(lab_card(pyquest_page, "lab-m1").locator(".pq-lab-card__eyebrow")).to_have_text("M1 · 工匠镇")
    expect(lab_card(pyquest_page, "lab-m2").locator(".pq-lab-card__eyebrow")).to_have_text("M2 · 王城核心")

    # 解锁规则：所属地区任一关卡已解锁。新档案只有 W01 → 只有 M0 开放；M0 场景未建 → 即将开放
    expect(lab_card(pyquest_page, "lab-m0")).to_have_attribute("data-pq-lab-state", "open")
    expect(lab_card(pyquest_page, "lab-m0")).to_contain_text("即将开放")
    expect(lab_card(pyquest_page, "lab-m0").get_by_role("button")).to_have_count(0)
    expected_hints = {
        "lab-m1": "完成 W01 试炼后开放", "lab-m2": "完成 W02 试炼后开放", "lab-m3": "完成 W05 试炼后开放",
        "lab-m4": "完成 W07 试炼后开放", "lab-m5": "完成 W08 试炼后开放", "lab-m6": "完成 W13 试炼后开放",
        "lab-m7": "完成 W15 试炼后开放",
    }
    for lab_id, hint in expected_hints.items():
        card = lab_card(pyquest_page, lab_id)
        expect(card).to_have_attribute("data-pq-lab-state", "locked")
        expect(card.locator(".pq-lab-card__hint")).to_contain_text(hint)
        expect(card.get_by_role("button")).to_have_count(0), "锁定的实验室没有入口按钮"
    for lab_id, n in (("lab-m1", 1), ("lab-m2", 2), ("lab-m3", 2), ("lab-m4", 1)):
        expect(lab_card(pyquest_page, lab_id)).to_have_attribute("data-pq-lab-scenes", str(n))
        expect(lab_card(pyquest_page, lab_id)).to_contain_text(f"0 / {n}")
    for lab_id in ("lab-m5", "lab-m6", "lab-m7"):
        expect(lab_card(pyquest_page, lab_id)).to_have_attribute("data-pq-lab-scenes", "0")
        expect(lab_card(pyquest_page, lab_id)).to_contain_text("即将开放")

    assert "成绩构成" not in hub.inner_text() and "考核方式" not in hub.inner_text()
    hub.get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()


# ---------------------------------------------------------------- 入口：关卡面板 / 总览 → 实验室屏幕


def test_level_panel_labs_button_opens_region_lab_and_lab_screen_lists_scenes(pyquest_page: Page, pyquest_url: str) -> None:
    """W01 通关 → M1 实验室开放：W02 面板的「实验室」按钮启用并显示进度，点击关闭面板打开解释器之旅，
    archive.levelId 记为 W02；W01 面板（提问工坊场景未建）仍禁用并提示「即将开放」。
    总览里 M1 卡片可进入；实验室屏幕列出场景（标题 / 简报 / 状态 / 开始），可返回总览与地图。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-cleared.json"))
    wait_map_settled(pyquest_page)

    # W01 面板：所属 M0 实验室已解锁但场景未建 → 保持禁用，提示保留 GDD 名称
    node(pyquest_page, "w01").click()
    panel = pyquest_page.get_by_role("dialog", name="W01 · 导论 · AI 时代为什么学编程", exact=True)
    expect(panel).to_be_visible()
    labs_btn = panel.locator("[data-pq-action='labs']")
    expect(labs_btn).to_be_disabled()
    expect(panel.locator("#pq-action-hint-labs")).to_have_text("提问工坊 · 即将开放")
    pyquest_page.keyboard.press("Escape")

    # W02 面板：M1 解释器之旅已开放（1 个场景）
    node(pyquest_page, "w02").click()
    panel = pyquest_page.get_by_role("dialog", name="W02 · 环境与工具链", exact=True)
    expect(panel).to_be_visible()
    labs_btn = panel.locator("[data-pq-action='labs']")
    expect(labs_btn).to_be_enabled()
    expect(labs_btn).to_have_text("进入")
    expect(labs_btn).to_have_attribute("aria-describedby", "pq-action-hint-labs")
    expect(panel.locator("#pq-action-hint-labs")).to_contain_text("解释器之旅")
    expect(panel.locator("#pq-action-hint-labs")).to_contain_text("0 / 1")
    labs_btn.click()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)

    lab = pyquest_page.get_by_role("region", name="解释器之旅", exact=True)
    expect(lab).to_be_visible()
    expect(lab).to_have_attribute("data-pq-lab-id", "lab-m1")
    assert pyquest_page.evaluate("PyQuestGame.active.current") == "showLab"
    expect(lab.locator(".pq-lab__eyebrow")).to_have_text("M1 · 工匠镇")
    expect(lab.locator(".pq-lab__progress")).to_contain_text("0 / 1")
    expect(lab.locator("[data-pq-scene]")).to_have_count(1)
    scene = lab.locator("[data-pq-scene='m1-interpreter']")
    expect(scene).to_contain_text("编译 vs 解释流水线")
    expect(scene).to_contain_text("hello.py")
    expect(scene).to_have_attribute("data-pq-scene-state", "todo")
    expect(scene.get_by_role("button", name="开始", exact=True)).to_be_visible()
    assert archive_in_browser(pyquest_page)["levelId"] == "w02", "进入某关的所属实验室时记录当前关卡"

    lab.get_by_role("button", name="实验室总览", exact=True).click()
    hub = pyquest_page.get_by_role("region", name="实验室", exact=True)
    expect(hub).to_be_visible()
    m1 = lab_card(pyquest_page, "lab-m1")
    expect(m1).to_have_attribute("data-pq-lab-state", "open")
    expect(m1).to_contain_text("0 / 1")
    expect(m1.get_by_role("button", name="进入解释器之旅", exact=True)).to_be_visible()
    expect(lab_card(pyquest_page, "lab-m2")).to_have_attribute("data-pq-lab-state", "locked")
    m1.get_by_role("button", name="进入解释器之旅", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="解释器之旅", exact=True)).to_be_visible()
    pyquest_page.get_by_role("region", name="解释器之旅", exact=True).get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()


# ---------------------------------------------------------------- 包装场景：验证题答对才算完成


SPY_SFX = """(() => {
  const play = PyQuestAudio.play.bind(PyQuestAudio);
  window.__pqSfx = [];
  PyQuestAudio.play = name => { window.__pqSfx.push(name); return play(name); };
})()"""


def feedback_sfx(page: Page) -> list[str]:
    """业务反馈音效（去掉 .pq-root 内按钮的自动 click）。"""
    return [name for name in page.evaluate("window.__pqSfx") if name != "click"]


def enter_scene(page: Page, lab_id: str, scene_id: str, lab_name: str, scene_title: str):
    """总览 → 实验室 → 场景（场景卡片上的按钮按状态叫 开始 / 继续 / 再做一次）。"""
    open_hub(page)
    page.get_by_role("region", name="实验室", exact=True).get_by_role("button", name="进入" + lab_name, exact=True).click()
    lab = page.get_by_role("region", name=lab_name, exact=True)
    expect(lab).to_be_visible()
    card = lab.locator(f"[data-pq-scene='{scene_id}']")
    card.get_by_role("button", name=re.compile(r"^(开始|继续|再做一次)$")).click()
    scene = page.get_by_role("region", name=scene_title, exact=True)
    expect(scene).to_be_visible()
    return scene


def submit(page: Page):
    return page.get_by_role("button", name="提交", exact=True)


def test_wrapped_scene_needs_correct_verification_and_rewards_fifty_once(pyquest_page: Page, pyquest_url: str) -> None:
    """W01–W02 通关 → M2 对象空间开放。场景 = 简报 + iframe 演示 + 四选一验证题：答错只给反馈与提示、
    不发金币、场景未完成；答对才完成，解析展开，+50 金币且发奖音效只响一次；重做 +0。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-w02-done.json"))
    pyquest_page.evaluate(SPY_SFX)
    assert coin_value(pyquest_page) == 145

    scene = enter_scene(pyquest_page, "lab-m2", "m2-objects", "对象空间", "名字绑定与 is / ==")
    expect(scene).to_have_attribute("data-pq-scene-id", "m2-objects")
    expect(scene.get_by_role("button", name="返回实验室", exact=True)).to_be_visible()
    expect(scene.locator(".pq-lab-scene__brief")).to_contain_text("objects_demo.py")

    frame = scene.locator("iframe.pq-lab-demo")
    expect(frame).to_have_attribute("src", re.compile(r"/courses-wiki/python/demos/objects\.html$"))
    expect(frame).to_have_attribute("allowfullscreen", "")
    assert "一切皆对象" in frame.get_attribute("title"), "iframe 有可读标题"
    expect(scene.locator("button[data-pq-item='scroll']")).to_be_disabled(), "知识卷轴按钮渲染为禁用（#53 启用）"
    expect(scene.locator("[data-pq-explanation]")).to_be_hidden()

    radios = scene.get_by_role("radio")
    expect(radios).to_have_count(4)
    expect(radios.first).to_have_attribute("name", "pq-lab-opt-m2-objects")
    expect(scene.get_by_role("group", name=re.compile("执行 b = a 之后"))).to_be_visible()
    expect(submit(pyquest_page)).to_be_disabled(), "未选不得提交"
    pyquest_page.evaluate("window.__pqSfx.length = 0")

    # 答错：反馈（alert）+ 提示，不发金币、未完成，记一次尝试
    scene.get_by_role("radio", name=re.compile(r"^创建了一个新的字符串对象")).check()
    submit(pyquest_page).click()
    feedback = scene.locator("[data-pq-feedback]")
    expect(feedback).to_have_attribute("role", "alert")
    expect(feedback).to_contain_text("再想想")
    expect(scene.locator("[data-pq-hint]")).to_be_visible()
    assert "wrong" in pyquest_page.evaluate("window.__pqSfx"), "答错播 wrong"
    assert coin_value(pyquest_page) == 145
    expect(scene.locator("[data-pq-explanation]")).to_be_hidden(), "答错不展示解析"
    stored = archive_in_browser(pyquest_page)["labs"]["lab-m2"]["scenes"]["m2-objects"]
    assert stored == {"done": False, "attempts": 1}
    assert archive_in_browser(pyquest_page)["labs"]["lab-m2"]["rewarded"] == []

    # 答对：反馈（status）+ 解析 + 完成动作，+50，correct + coin 各一次
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    scene.get_by_role("radio", name=re.compile(r"^没有新对象")).check()
    submit(pyquest_page).click()
    expect(feedback).to_have_attribute("role", "status")
    expect(feedback).to_contain_text("回答正确")
    expect(scene.locator("[data-pq-explanation]")).to_be_visible()
    expect(scene.locator("[data-pq-explanation]")).to_contain_text("赋值语句做两件事")
    expect(submit(pyquest_page)).to_have_count(0)
    expect(scene.get_by_role("button", name="下一场景", exact=True)).to_be_visible()
    assert coin_value(pyquest_page) == 195
    assert feedback_sfx(pyquest_page) == ["correct", "coin"], "答对播 correct，首次发奖再播 coin（click 是按钮自动音）"
    labs = archive_in_browser(pyquest_page)["labs"]["lab-m2"]
    assert labs["scenes"]["m2-objects"] == {"done": True, "attempts": 2}
    assert labs["rewarded"] == ["m2-objects"]
    assert labs["drafts"]["m2-objects"]["selected"] == 1, "草稿记下已选项"

    # 返回实验室：场景卡片已完成，进度 1 / 2
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab = pyquest_page.get_by_role("region", name="对象空间", exact=True)
    expect(lab.locator(".pq-lab__progress")).to_contain_text("1 / 2")
    card = lab.locator("[data-pq-scene='m2-objects']")
    expect(card).to_have_attribute("data-pq-scene-state", "done")
    expect(card).to_contain_text("已完成 · 尝试 2 次")

    # 重做：再答对 +0，只有 correct 没有 coin
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    card.get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name="名字绑定与 is / ==", exact=True)
    scene.get_by_role("radio", name=re.compile(r"^没有新对象")).check()
    submit(pyquest_page).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("回答正确")
    assert coin_value(pyquest_page) == 195, "重复完成不再发放"
    assert feedback_sfx(pyquest_page) == ["correct"], "重做答对只有 correct，不再 coin"
    assert archive_in_browser(pyquest_page)["labs"]["lab-m2"]["scenes"]["m2-objects"] == {"done": True, "attempts": 3}


# ---------------------------------------------------------------- 草稿持久化 / 无外网依赖


def option_texts(scene) -> list[str]:
    return scene.locator(".pq-lab-opt__text").all_inner_texts()


def continue_to_map(page: Page) -> None:
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def test_draft_persists_across_reload_and_scenes_need_no_external_network(pyquest_page: Page, pyquest_url: str, network_log: list[str]) -> None:
    """题序由档案种子洗出并随草稿持久化：选中一个选项后离开、刷新，题序与已选都原样恢复，尝试次数随之保留；
    全程把 cdn.jsdelivr.net（Pyodide 来源）拦掉，演示只从本站加载，场景照样能完成。"""
    blocked = []
    pyquest_page.route("**/*", lambda route: (blocked.append(route.request.url), route.abort())
                        if "jsdelivr" in route.request.url else route.continue_())
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-cleared.json"))
    seed0 = archive_in_browser(pyquest_page)["rngState"]

    scene = enter_scene(pyquest_page, "lab-m1", "m1-interpreter", "解释器之旅", "编译 vs 解释流水线")
    expect(scene.locator("iframe.pq-lab-demo")).to_have_attribute("src", re.compile(r"/courses-wiki/python/demos/interpreter\.html$"))
    first_order = option_texts(scene)
    assert sorted(first_order) == sorted([
        "先编译成机器码 hello.exe，再由 CPU 直接执行", "先编译成字节码（.pyc 只是它的缓存），再由 PVM 逐条解释执行",
        "先经过预处理器展开头文件，再变成汇编代码", "什么都不经历：PVM 直接读源代码逐行执行"]), "四个选项都来自题库"
    draft = archive_in_browser(pyquest_page)["labs"]["lab-m1"]["drafts"]["m1-interpreter"]
    assert sorted(draft["order"]) == [0, 1, 2, 3] and draft["selected"] is None, "首次打开：洗出题序，尚未选择"
    assert archive_in_browser(pyquest_page)["rngState"] != seed0, "洗题推进了档案种子（可从存档复现）"

    scene.get_by_role("radio", name=re.compile(r"^先编译成机器码")).check()
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    continue_to_map(pyquest_page)

    scene = enter_scene(pyquest_page, "lab-m1", "m1-interpreter", "解释器之旅", "编译 vs 解释流水线")
    assert option_texts(scene) == first_order, "刷新后题序不变"
    expect(scene.get_by_role("radio", name=re.compile(r"^先编译成机器码"))).to_be_checked()
    expect(submit(pyquest_page)).to_be_enabled()
    submit(pyquest_page).click()
    expect(scene.locator("[data-pq-feedback]")).to_have_attribute("role", "alert")
    assert archive_in_browser(pyquest_page)["labs"]["lab-m1"]["scenes"]["m1-interpreter"] == {"done": False, "attempts": 1}

    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    continue_to_map(pyquest_page)
    page_hub = open_hub(pyquest_page)
    expect(lab_card(pyquest_page, "lab-m1")).to_contain_text("0 / 1")
    lab = page_hub.get_by_role("button", name="进入解释器之旅", exact=True)
    lab.click()
    card = pyquest_page.get_by_role("region", name="解释器之旅", exact=True).locator("[data-pq-scene='m1-interpreter']")
    expect(card).to_have_attribute("data-pq-scene-state", "retry")
    expect(card).to_contain_text("已尝试 1 次")
    card.get_by_role("button", name="继续", exact=True).click()
    scene = pyquest_page.get_by_role("region", name="编译 vs 解释流水线", exact=True)
    assert option_texts(scene) == first_order
    expect(scene.get_by_role("radio", name=re.compile(r"^先编译成机器码"))).to_be_checked()

    scene.get_by_role("radio", name=re.compile(r"^先编译成字节码")).check()
    submit(pyquest_page).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("回答正确")
    assert coin_value(pyquest_page) == 140, "90 + 50"
    assert archive_in_browser(pyquest_page)["labs"]["lab-m1"]["scenes"]["m1-interpreter"] == {"done": True, "attempts": 2}

    # 网络：游戏自己的资源（模块 / 样式 / 演示页）只访问本站；没有任何 Pyodide / CDN 请求
    # （Material 外壳的 Google Fonts / api.github.com 是站点级资源，与游戏无关）
    assert blocked == [], "不该有对 jsdelivr 的请求"
    assert not [url for url in network_log if "jsdelivr" in url or "pyodide" in url]
    game_urls = [url for url in network_log if re.search(r"/(python/demos|javascripts/pyquest|stylesheets/pyquest)/", url)]
    assert game_urls and {url.split("/")[2] for url in game_urls} == {pyquest_url.split("/")[2]}
    assert any(url.endswith("/courses-wiki/python/demos/interpreter.html") for url in network_log), "演示从本站加载"
