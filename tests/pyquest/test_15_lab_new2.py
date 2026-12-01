"""T15 · 新实验 ②（#57）：三个新建交互场景——代码审查找茬（lab-m4 · W08）、联调三坑排查（lab-m6 · W15）、
能力模型配点（lab-m7 · W16）。各自在 lab-*.js 里经 PyQuestLabs.register 追加到预置实验室，
走中心场景框架：提交 → recordAttempt → 判定 → frame.pass（首次 +50、重复 0）/ frame.fail（提示、不发奖）；
草稿记入冒险档案并在刷新后恢复；纯键盘可完成；390px 窄屏可操作；控制台无错误。

接缝（seam 1，工单已约定）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动，
断言玩家可见的 UI。PyQuestLabs 注册表与 PyQuestCore.validateArchive 是工单明文公开给 #57 的接口。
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

# 解锁夹具：所属地区任一关卡已解锁即开放实验室。M4 ← W08；M6 ← W14（W13 试炼后）；M7 ← W16（W15 试炼后）
UNLOCKS = {
    "lab-m4": ("archive-w01-w08-done.json", 1240, "工匠诊所"),
    "lab-m6": ("archive-w01-w13-done.json", 1980, "联调哨塔"),
    "lab-m7": ("archive-w01-w15-done.json", 2360, "星象台"),
}
ALL_OPEN = "archive-w01-w15-done.json"   # W15 试炼有记录 → M4 / M6 / M7 全部开放
SCENES = {   # scene id → (lab, title)
    "m4-review-spot": ("lab-m4", "代码审查找茬"),
    "m6-integration-pits": ("lab-m6", "联调三坑排查"),
    "m7-ability-model": ("lab-m7", "能力模型配点"),
}
GRADING_TEXT = ("成绩构成", "评分比例", "考核方式")


def load_fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def continue_to_map(page: Page) -> None:
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def import_fixture_and_continue(page: Page, pyquest_url: str, archive: dict, name: str = "archive.json") -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="冒险档案", exact=True).click()
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files(
        {"name": name, "mimeType": "application/json", "buffer": json.dumps(archive, ensure_ascii=False).encode("utf-8")}
    )
    dialog = page.get_by_role("dialog", name="导入冒险档案", exact=True)
    expect(dialog).to_be_visible()
    page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(page.get_by_role("region", name="冒险档案", exact=True).get_by_role("status")).to_contain_text("导入完成")
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    continue_to_map(page)


def to_map(page: Page) -> None:
    """从任何屏幕回到地图：实验室屏幕 / 总览有「返回地图」，场景屏幕先「返回实验室」。"""
    for _ in range(3):
        if page.get_by_role("region", name="地图", exact=True).is_visible():
            break
        back = page.get_by_role("button", name="返回地图", exact=True)
        if not back.count():
            back = page.get_by_role("button", name="返回实验室", exact=True)
        assert back.count(), "找不到回到地图的按钮"
        back.first.click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def open_hub(page: Page):
    to_map(page)
    page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="实验室", exact=True).click()
    hub = page.get_by_role("region", name="实验室", exact=True)
    expect(hub).to_be_visible()
    return hub


def lab_card(page: Page, lab_id: str):
    return page.get_by_role("region", name="实验室", exact=True).locator(f"[data-pq-lab='{lab_id}']")


def open_lab(page: Page, lab_id: str, lab_name: str):
    open_hub(page)
    lab_card(page, lab_id).get_by_role("button", name="进入" + lab_name, exact=True).click()
    lab = page.get_by_role("region", name=lab_name, exact=True)
    expect(lab).to_be_visible()
    return lab


def enter_scene(page: Page, scene_id: str):
    """总览 → 实验室 → 场景（卡片按钮按状态叫 开始 / 继续 / 再做一次）。"""
    lab_id, title = SCENES[scene_id]
    lab_name = next(name for lid, (_, _, name) in UNLOCKS.items() if lid == lab_id)
    lab = open_lab(page, lab_id, lab_name)
    lab.locator(f"[data-pq-scene='{scene_id}']").get_by_role("button", name=re.compile(r"^(开始|继续|再做一次)$")).click()
    scene = page.get_by_role("region", name=title, exact=True)
    expect(scene).to_be_visible()
    expect(scene).to_have_attribute("data-pq-scene-id", scene_id)
    return scene


def coin_value(page: Page) -> int:
    return int(page.locator(f"{GAME} [data-pq-coin-value]").inner_text())


def archive_in_browser(page: Page) -> dict:
    return json.loads(page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY))


def validate_in_browser(page: Page, archive: dict) -> str:
    return page.evaluate("text => { try { PyQuestCore.validateArchive(JSON.parse(text)); return 'ok'; } catch (e) { return e.message; } }", json.dumps(archive))


def reload_and_continue(page: Page) -> None:
    page.reload()
    page.wait_for_load_state("networkidle")
    continue_to_map(page)


def scene_record(page: Page, scene_id: str) -> dict:
    """落盘的场景记录。导入的夹具 labs 为空、首次写档前 localStorage 里还没有该实验室——视作未开始。"""
    lab_id, _ = SCENES[scene_id]
    entry = archive_in_browser(page).get("labs", {}).get(lab_id)
    if not entry:
        return {"done": False, "attempts": 0}
    record = entry["scenes"][scene_id]
    return {"done": record["done"], "attempts": record["attempts"]}


SPY_SFX = """(() => {
  const play = PyQuestAudio.play.bind(PyQuestAudio);
  window.__pqSfx = [];
  PyQuestAudio.play = name => { window.__pqSfx.push(name); return play(name); };
})()"""


def feedback_sfx(page: Page) -> list[str]:
    """场景反馈音效（去掉 .pq-root 内按钮的自动 click，以及 #58 首个任务完成时成就通知的 achievement）。"""
    return [name for name in page.evaluate("window.__pqSfx") if name not in ("click", "achievement")]


def active_is(page: Page, selector: str) -> bool:
    return page.evaluate("sel => !!document.activeElement && document.activeElement.matches(sel)", selector)


def tab_until(page: Page, selector: str, limit: int = 60, backwards: bool = False) -> None:
    """只用 Tab（或 Shift+Tab）把焦点移到选择器所指的元素上。"""
    key = "Shift+Tab" if backwards else "Tab"
    for _ in range(limit):
        if active_is(page, selector):
            return
        page.keyboard.press(key)
    raise AssertionError(f"{key} 未能到达 {selector}")


def active_value(page: Page):
    return page.evaluate("document.activeElement && document.activeElement.value")


def arrow_until_checked(page: Page, value: str, limit: int = 6) -> None:
    """在原生 radio 组内用方向键移动，直到焦点所在项就是目标值且已选中。"""
    for _ in range(limit):
        if active_value(page) == value and page.evaluate("document.activeElement.checked") is True:
            return
        page.keyboard.press("ArrowDown")
    raise AssertionError(f"方向键未在组内移到 {value}")


def expect_no_grading_text(container) -> None:
    text = container.inner_text()
    assert not [word for word in GRADING_TEXT if word in text], "页面不出现成绩构成 / 评分比例 / 考核方式"


@pytest.fixture(autouse=True)
def generous_timeouts(pyquest_page: Page) -> None:
    """本机常有多位实现者并行跑浏览器套件：页面加载与 Three.js 地图初始化会偶发超过 10 秒，放宽等待上限。"""
    pyquest_page.set_default_timeout(30_000)
    pyquest_page.set_default_navigation_timeout(60_000)


# ---------------------------------------------------------------- 注册与入口


def test_hub_lists_the_three_new_scenes_and_each_is_reachable(pyquest_page: Page, pyquest_url: str) -> None:
    """W15 试炼有记录 → M4 / M6 / M7 全部开放：总览卡片各有场景计数；实验室屏幕列出场景（标题 / 简报 / 开始）；
    注册表里三个场景按契约挂在预置实验室下（kind = custom，带 hint 与 explanation）。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture(ALL_OPEN))
    hub = open_hub(pyquest_page)
    for lab_id, (_, _, title) in UNLOCKS.items():
        card = lab_card(pyquest_page, lab_id)
        expect(card).to_have_attribute("data-pq-lab-state", "open")
        expect(card).not_to_contain_text("即将开放")
    expect(lab_card(pyquest_page, "lab-m4")).to_have_attribute("data-pq-lab-scenes", "2")   # 包装场景 + 找茬
    expect(lab_card(pyquest_page, "lab-m4")).to_contain_text("0 / 2")
    for lab_id in ("lab-m6", "lab-m7"):
        expect(lab_card(pyquest_page, lab_id)).to_have_attribute("data-pq-lab-scenes", "1")
        expect(lab_card(pyquest_page, lab_id)).to_contain_text("0 / 1")
    expect_no_grading_text(hub)

    registry = pyquest_page.evaluate(
        """() => ['lab-m4', 'lab-m6', 'lab-m7'].map(id => PyQuestLabs.byId(id).scenes.map(s => ({
               id: s.id, kind: s.kind, title: s.title, brief: s.brief.length, hint: s.hint.length,
               explanation: s.explanation.length, showScene: typeof s.showScene, validateDraft: typeof s.validateDraft })))"""
    )
    assert [s["id"] for s in registry[0]] == ["m4-venv-conflict", "m4-review-spot"], "找茬追加在包装场景之后"
    assert [s["id"] for s in registry[1]] == ["m6-integration-pits"] and [s["id"] for s in registry[2]] == ["m7-ability-model"]
    for group in registry:
        for scene in group:
            if scene["id"] in SCENES:
                assert scene["kind"] == "custom" and scene["showScene"] == "function" and scene["validateDraft"] == "function", scene
                assert scene["title"] == SCENES[scene["id"]][1] and scene["brief"] > 20 and scene["hint"] > 10 and scene["explanation"] > 30, scene

    for scene_id, (lab_id, title) in SCENES.items():
        lab_name = UNLOCKS[lab_id][2]
        lab = open_lab(pyquest_page, lab_id, lab_name)
        card = lab.locator(f"[data-pq-scene='{scene_id}']")
        expect(card).to_have_attribute("data-pq-scene-state", "todo")
        expect(card).to_contain_text(title)
        expect(card.get_by_role("button", name="开始", exact=True)).to_be_visible()
        expect_no_grading_text(lab)
        card.get_by_role("button", name="开始", exact=True).click()
        scene = pyquest_page.get_by_role("region", name=title, exact=True)
        expect(scene).to_be_visible()
        expect(scene).to_have_attribute("data-pq-lab-id", lab_id)
        expect(scene.get_by_role("button", name="返回实验室", exact=True)).to_be_visible()
        expect(scene.locator(".pq-lab-scene__brief")).not_to_be_empty()
        expect(scene.locator("[data-pq-explanation]")).to_be_hidden()
        expect(scene.locator("button[data-pq-item='scroll']")).to_be_enabled()  # 档案持有 1 张知识卷轴：#53 落地后可用
        expect_no_grading_text(scene)


# ---------------------------------------------------------------- M4 · 代码审查找茬（W08）

CATS = {"naming": "① 命名不一致", "syntax": "② 超纲语法", "edge": "③ 边界缺失", "except": "④ 异常处理粗暴", "overeng": "⑤ 过度工程化"}
# 埋的问题（行号 → 类别）与课件「现场案例」对应：装饰器 / process(d) / d.split() / except Exception: pass / Factory
PLANTED = {"6": "syntax", "7": "naming", "9": "edge", "10": "except", "17": "overeng"}


def line_btn(scene, no: str):
    return scene.locator(f"button[data-pq-line='{no}']")


def cat_btn(scene, key: str):
    return scene.locator(f"button[data-pq-cat='{key}']")


def tag(page: Page, scene, no: str, key: str) -> None:
    line_btn(scene, no).click()
    cat_btn(scene, key).click()


def tag_all(page: Page, scene) -> None:
    for no, key in PLANTED.items():
        tag(page, scene, no, key)


def test_review_spot_tags_lines_with_categories_fails_with_hint_then_rewards_fifty_once(pyquest_page: Page, pyquest_url: str) -> None:
    """W08 通关 → 工匠诊所开放。找茬场景 = 21 行可点的代码 + 5 个类别按钮 + 透明计数：先选行再选类别贴标签，
    同类别再点一次取消；贴到没问题的行 / 类别贴错 → 答错（alert + 计数分解 + 三步法提示，wrong 音效，不发金币）；
    5 处全部贴对 → 答对（+50 一次，correct + coin），解析逐条列出每处的类别与三步法步骤；重做 +0。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture(UNLOCKS["lab-m4"][0]))
    pyquest_page.evaluate(SPY_SFX)
    coins0 = coin_value(pyquest_page)
    assert coins0 == UNLOCKS["lab-m4"][1]

    scene = enter_scene(pyquest_page, "m4-review-spot")
    expect(scene.locator("button[data-pq-line]")).to_have_count(21)
    expect(scene.locator("button[data-pq-cat]")).to_have_count(5)
    for key, label in CATS.items():
        expect(scene.get_by_role("button", name=re.compile("^" + label))).to_be_visible()
    expect(scene.get_by_role("group", name="问题类别")).to_be_visible()
    counter = scene.locator(".pq-lab-new__count")
    expect(counter).to_have_text("已标记 0 处（共 5 处问题）")
    submit = scene.get_by_role("button", name="提交", exact=True)
    expect(submit).to_be_disabled()
    expect(scene.locator(".pq-lab-code__text").nth(6)).to_have_text("def process(d):"), "代码按课件现场案例改编"
    expect(scene.locator(".pq-lab-code__text").nth(9)).to_have_text("    except Exception:")

    # 没选行就点类别：只提示，不贴标签
    cat_btn(scene, "naming").click()
    expect(counter).to_have_text("先点一行代码，再选类别。")
    assert scene_record(pyquest_page, "m4-review-spot")["attempts"] == 0
    # 同一类别再点一次 = 取消；换类别 = 替换
    tag(pyquest_page, scene, "6", "syntax")
    expect(counter).to_have_text("已标记 1 处（共 5 处问题）")
    expect(line_btn(scene, "6")).to_have_attribute("data-pq-tag", "syntax")
    expect(line_btn(scene, "6").locator(".pq-lab-code__tag")).to_have_text("② 超纲语法")
    expect(line_btn(scene, "6")).to_have_attribute("aria-pressed", "false"), "贴完后取消选中，方便接着选下一行"
    tag(pyquest_page, scene, "6", "syntax")
    expect(counter).to_have_text("已标记 0 处（共 5 处问题）")
    tag(pyquest_page, scene, "6", "naming")
    tag(pyquest_page, scene, "6", "syntax")
    expect(line_btn(scene, "6")).to_have_attribute("data-pq-tag", "syntax")
    assert archive_in_browser(pyquest_page)["labs"]["lab-m4"]["drafts"]["m4-review-spot"] == {"tags": {"6": "syntax"}}

    # 答错一：贴到没问题的行（第 4 行的示例文本）
    tag(pyquest_page, scene, "4", "naming")
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    submit.click()
    feedback = scene.locator("[data-pq-feedback]")
    expect(feedback).to_have_attribute("role", "alert")
    expect(feedback).to_contain_text("找对了 1 / 5 处")
    expect(feedback).to_contain_text("1 行其实没问题")
    expect(scene.locator("[data-pq-hint]")).to_be_visible()
    expect(scene.locator("[data-pq-hint]")).to_contain_text("审查三步法")
    assert "wrong" in feedback_sfx(pyquest_page)
    assert coin_value(pyquest_page) == coins0
    expect(scene.locator("[data-pq-explanation]")).to_be_hidden()
    assert scene_record(pyquest_page, "m4-review-spot") == {"done": False, "attempts": 1}
    assert archive_in_browser(pyquest_page)["labs"]["lab-m4"]["rewarded"] == []

    # 清除本行标签：先选中第 4 行，再点「清除本行标签」
    line_btn(scene, "4").click()
    expect(line_btn(scene, "4")).to_have_attribute("aria-pressed", "true")
    scene.get_by_role("button", name="清除本行标签", exact=True).click()
    expect(line_btn(scene, "4")).to_have_attribute("data-pq-tag", "")

    # 答错二：类别贴错（第 7 行本该是命名不一致）
    tag(pyquest_page, scene, "7", "edge")
    submit.click()
    expect(feedback).to_contain_text("找对了 1 / 5 处")
    expect(feedback).to_contain_text("1 处类别贴错")
    assert coin_value(pyquest_page) == coins0 and scene_record(pyquest_page, "m4-review-spot")["attempts"] == 2

    # 贴齐 5 处：第 7 行改成正确类别，再贴其余三处
    tag(pyquest_page, scene, "7", "naming")
    tag(pyquest_page, scene, "9", "edge")
    tag(pyquest_page, scene, "11", "except")   # except Exception: pass 的 pass 行也算这一处
    tag(pyquest_page, scene, "21", "overeng")  # 调用处那一行也算过度工程化
    expect(counter).to_have_text("已标记 5 处（共 5 处问题）")
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    submit.click()
    expect(feedback).to_have_attribute("role", "status")
    expect(feedback).to_contain_text("5 处全部找对")
    expect(feedback).to_contain_text("+50 金币")
    assert coin_value(pyquest_page) == coins0 + 50
    assert feedback_sfx(pyquest_page) == ["correct", "coin"]
    expect(scene).to_have_attribute("data-pq-scene-state", "passed")
    explanation = scene.locator("[data-pq-explanation]")
    expect(explanation).to_be_visible()
    expect(explanation).to_contain_text("审查三步法过一遍")
    expect(explanation.locator(".pq-lab-review__finding")).to_have_count(5)
    expect(explanation).to_contain_text("第 6 行 · ② 超纲语法（三步法第二步）")
    expect(explanation).to_contain_text("第 7 行 · ① 命名不一致")
    expect(explanation).to_contain_text("第 10 / 11 行 · ④ 异常处理粗暴（三步法第三步）")
    expect(submit).to_be_disabled()
    expect(line_btn(scene, "6")).to_be_disabled()
    assert scene_record(pyquest_page, "m4-review-spot") == {"done": True, "attempts": 3}
    assert archive_in_browser(pyquest_page)["labs"]["lab-m4"]["rewarded"] == ["m4-review-spot"]
    assert "m4-review-spot" not in archive_in_browser(pyquest_page)["labs"]["lab-m4"]["drafts"], "完成后清掉草稿"
    expect_no_grading_text(scene)

    # 返回实验室：卡片已完成；重做再答对 +0，只有 correct
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab = pyquest_page.get_by_role("region", name="工匠诊所", exact=True)
    expect(lab.locator(".pq-lab__progress")).to_contain_text("1 / 2")
    card = lab.locator("[data-pq-scene='m4-review-spot']")
    expect(card).to_have_attribute("data-pq-scene-state", "done")
    expect(card).to_contain_text("已完成 · 尝试 3 次")
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    card.get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name="代码审查找茬", exact=True)
    expect(scene.locator("button[data-pq-line][data-pq-tag]:not([data-pq-tag=''])")).to_have_count(0), "重做从空白开始"
    expect(counter).to_have_text("已标记 0 处（共 5 处问题）")
    tag_all(pyquest_page, scene)
    scene.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("5 处全部找对")
    assert coin_value(pyquest_page) == coins0 + 50, "重复完成不再发放"
    assert feedback_sfx(pyquest_page) == ["correct"]
    assert scene_record(pyquest_page, "m4-review-spot") == {"done": True, "attempts": 4}
    expect(scene.get_by_role("button", name="下一场景", exact=True)).to_have_count(0), "找茬是工匠诊所的最后一个场景"


# ---------------------------------------------------------------- M6 · 联调三坑排查（W15）

# 病征 key → (正确诊断 id, 正确修法 id)：课件三大坑 CORS / 字段名不匹配 / 流式渲染
PITS = {"console": ("cors", "cors"), "undefined": ("field", "field"), "nostream": ("stream", "stream")}


def pick(scene, pit: str, kind: str, option: str) -> None:
    scene.locator(f"input[name='pq-lab-pit-{kind}-{pit}'][value='{option}']").check()


def test_integration_pits_picks_diagnosis_and_fix_per_symptom_fails_then_rewards_fifty_once(pyquest_page: Page, pyquest_url: str) -> None:
    """W13 试炼有记录 → 龙巢迷宫的联调哨塔开放。三张病征卡各有一组诊断 radio 与一组修法 radio（三坑 + 一个干扰项，
    档案种子洗序）；未选满不得提交；任一项选错 → 答错（几张卡选对 + 三坑口诀提示，wrong 音效，不发金币）；
    6 项全部选对 → +50 一次（correct + coin），解析讲三坑与四件武器；重做 +0。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture(UNLOCKS["lab-m6"][0]))
    pyquest_page.evaluate(SPY_SFX)
    coins0 = coin_value(pyquest_page)
    assert coins0 == UNLOCKS["lab-m6"][1]

    scene = enter_scene(pyquest_page, "m6-integration-pits")
    expect(scene.locator(".pq-lab-pit")).to_have_count(3)
    for key, title in (("console", "病征一"), ("undefined", "病征二"), ("nostream", "病征三")):
        card = scene.locator(f"[data-pq-pit='{key}']")
        expect(card).to_contain_text(title)
        expect(card.locator(f"input[name='pq-lab-pit-diag-{key}']")).to_have_count(4)
        expect(card.locator(f"input[name='pq-lab-pit-fix-{key}']")).to_have_count(4)
    expect(scene.locator("input[type='radio']")).to_have_count(24), "3 张卡 × （4 诊断 + 4 修法）"
    expect(scene).to_contain_text("blocked by CORS policy")
    expect(scene).to_contain_text("undefined")
    expect(scene).to_contain_text("StreamingResponse")
    expect(scene.get_by_role("group", name="病征一的诊断", exact=True)).to_be_visible()
    expect(scene.get_by_role("group", name="病征一的修法", exact=True)).to_be_visible()
    submit = scene.get_by_role("button", name="提交", exact=True)
    expect(submit).to_be_disabled()

    # 选项顺序由档案种子洗出且三张卡各不相同（与草稿里的选项 id 无关）
    orders = [card.locator("input[type='radio'][name^='pq-lab-pit-diag-']").evaluate_all("els => els.map(e => e.value)")
              for card in scene.locator(".pq-lab-pit").all()]
    assert all(sorted(order) == ["cors", "down", "field", "stream"] for order in orders), orders

    # 答错：病征一诊断对、修法选了 no-cors；其余两张全对 → 2 / 3 张卡选对
    pick(scene, "console", "diag", "cors")
    pick(scene, "console", "fix", "nocors")
    pick(scene, "undefined", "diag", "field")
    pick(scene, "undefined", "fix", "field")
    pick(scene, "nostream", "diag", "stream")
    pick(scene, "nostream", "fix", "stream")
    expect(submit).to_be_enabled()
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    submit.click()
    feedback = scene.locator("[data-pq-feedback]")
    expect(feedback).to_have_attribute("role", "alert")
    expect(feedback).to_contain_text("2 / 3 张病征卡选对")
    expect(scene.locator("[data-pq-hint]")).to_be_visible()
    expect(scene.locator("[data-pq-hint]")).to_contain_text("排查口诀")
    assert "wrong" in feedback_sfx(pyquest_page)
    assert coin_value(pyquest_page) == coins0
    expect(scene.locator("[data-pq-explanation]")).to_be_hidden()
    assert scene_record(pyquest_page, "m6-integration-pits") == {"done": False, "attempts": 1}
    picks = archive_in_browser(pyquest_page)["labs"]["lab-m6"]["drafts"]["m6-integration-pits"]["picks"]
    assert picks == {"console": {"diag": "cors", "fix": "nocors"}, "undefined": {"diag": "field", "fix": "field"},
                     "nostream": {"diag": "stream", "fix": "stream"}}, "草稿按选项 id 记，与洗序无关"

    # 改对病征一的修法 → 6 项全对
    pick(scene, "console", "fix", "cors")
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    submit.click()
    expect(feedback).to_have_attribute("role", "status")
    expect(feedback).to_contain_text("三坑全部排掉")
    assert coin_value(pyquest_page) == coins0 + 50
    assert feedback_sfx(pyquest_page) == ["correct", "coin"]
    expect(scene).to_have_attribute("data-pq-scene-state", "passed")
    explanation = scene.locator("[data-pq-explanation]")
    expect(explanation).to_be_visible()
    for word in ("CORSMiddleware", "逐字核对", "getReader()", "四件武器"):
        expect(explanation).to_contain_text(word)
    expect(explanation.locator(".pq-lab-pits__note")).to_have_count(3)
    expect(explanation.locator(".pq-lab-pits__note").nth(0)).to_contain_text("病征一 · 控制台报错")
    expect(explanation.locator(".pq-lab-pits__note").nth(0)).to_contain_text("opaque 响应")
    expect(scene.locator("input[type='radio']:enabled")).to_have_count(0)
    assert scene_record(pyquest_page, "m6-integration-pits") == {"done": True, "attempts": 2}
    assert archive_in_browser(pyquest_page)["labs"]["lab-m6"]["rewarded"] == ["m6-integration-pits"]
    expect_no_grading_text(scene)

    # 重做：+0，只有 correct
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab = pyquest_page.get_by_role("region", name="联调哨塔", exact=True)
    expect(lab.locator(".pq-lab__progress")).to_contain_text("1 / 1")
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    lab.locator("[data-pq-scene='m6-integration-pits']").get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name="联调三坑排查", exact=True)
    expect(scene.locator("input[type='radio']:checked")).to_have_count(0), "完成后草稿清空，重做从空白开始"
    for pit, (diag, fix) in PITS.items():
        pick(scene, pit, "diag", diag)
        pick(scene, pit, "fix", fix)
    scene.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("三坑全部排掉")
    assert coin_value(pyquest_page) == coins0 + 50
    assert feedback_sfx(pyquest_page) == ["correct"]
    assert scene_record(pyquest_page, "m6-integration-pits") == {"done": True, "attempts": 3}


# ---------------------------------------------------------------- M7 · 能力模型配点（W16）

DIMS = ("basic", "ai", "eng", "domain")   # 基础 / AI 协作 / 工程化 / 领域知识


def dim_row(scene, key: str):
    return scene.locator(f"[data-pq-dim='{key}']")


def points_of(page: Page) -> dict:
    return archive_in_browser(page)["labs"]["lab-m7"]["drafts"]["m7-ability-model"]["points"]


def set_points(page: Page, scene, target: dict, current: dict) -> None:
    """用 − / + 按钮把各维度调到目标值（先减后加，避免中途超预算被禁用）。"""
    for key in DIMS:
        for _ in range(current[key] - target[key]):
            dim_row(scene, key).get_by_role("button", name=re.compile("减 1 点")).click()
    for key in DIMS:
        for _ in range(target[key] - current[key]):
            dim_row(scene, key).get_by_role("button", name=re.compile("加 1 点")).click()


def test_ability_model_allocates_points_for_a_route_with_rule_based_feedback(pyquest_page: Page, pyquest_url: str) -> None:
    """W15 试炼有记录 → 凯旋门的星象台开放。场景 = 四条路线 radio + 四个维度各 −/+/滑杆（0–12 点），预算 20；
    未选路线不得提交。判定是三条可解释的规则（每维 ≥ 2；主维度高于其他维度；支撑维度 ≥ 5）：
    违反 → 答错（逐条说明 + 提示，wrong 音效，不发金币）；满足 → +50 一次；换一种同样满足规则的配点也能过（无唯一答案）；重做 +0。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture(UNLOCKS["lab-m7"][0]))
    pyquest_page.evaluate(SPY_SFX)
    coins0 = coin_value(pyquest_page)
    assert coins0 == UNLOCKS["lab-m7"][1]

    scene = enter_scene(pyquest_page, "m7-ability-model")
    expect(scene.locator("input[name='pq-lab-route']")).to_have_count(4)
    for key, name in (("web", "Web / 后端"), ("data", "数据方向"), ("airesearch", "AI 工程 / 研究"), ("product", "产品方向")):
        radio = scene.locator(f"input[name='pq-lab-route'][value='{key}']")
        expect(radio).to_be_visible()
        expect(radio).to_have_attribute("aria-label", re.compile(name))
        expect(scene.locator("label.pq-lab-opt").filter(has=pyquest_page.locator(f"input[name='pq-lab-route'][value='{key}']"))).to_contain_text(name)
    expect(scene.get_by_role("group", name="结课后的路线")).to_be_visible()
    for key, label in zip(DIMS, ("基础", "AI 协作", "工程化", "领域知识")):
        row = dim_row(scene, key)
        expect(row).to_contain_text(label)
        slider = row.locator("input[type='range']")
        expect(slider).to_have_attribute("min", "0")
        expect(slider).to_have_attribute("max", "12")
        expect(slider).to_have_value("5")
        expect(slider).to_have_attribute("aria-label", re.compile(label))
        expect(row.locator(".pq-lab-dim__value")).to_have_text("5")
    expect(scene.locator(".pq-lab-new__count")).to_have_text("已分配 20 / 20 · 剩余 0 点")
    submit = scene.get_by_role("button", name="提交", exact=True)
    expect(submit).to_be_disabled(), "未选路线不得提交"
    expect_no_grading_text(scene)

    # 选 Web / 后端：默认的 5/5/5/5 没有重点 → 违反「主维度高于其他任何维度」
    scene.locator("input[name='pq-lab-route'][value='web']").check()
    expect(submit).to_be_enabled()
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    submit.click()
    feedback = scene.locator("[data-pq-feedback]")
    expect(feedback).to_have_attribute("role", "alert")
    expect(feedback).to_contain_text("工程化")
    expect(feedback).to_contain_text("高于其他任何维度")
    expect(scene.locator("[data-pq-hint]")).to_be_visible()
    expect(scene.locator("[data-pq-hint]")).to_contain_text("这条路线每天在做什么")
    assert "wrong" in feedback_sfx(pyquest_page)
    assert coin_value(pyquest_page) == coins0
    assert scene_record(pyquest_page, "m7-ability-model") == {"done": False, "attempts": 1}
    draft = archive_in_browser(pyquest_page)["labs"]["lab-m7"]["drafts"]["m7-ability-model"]
    assert draft == {"route": "web", "points": {"basic": 5, "ai": 5, "eng": 5, "domain": 5}}, "路线与点数记入草稿"

    # 把基础扣到 0、工程化加到 10 → 违反「每个维度 ≥ 2」与「支撑维度 ≥ 5」两条
    set_points(pyquest_page, scene, {"basic": 0, "ai": 5, "eng": 10, "domain": 5}, {"basic": 5, "ai": 5, "eng": 5, "domain": 5})
    expect(scene.locator(".pq-lab-new__count")).to_have_text("已分配 20 / 20 · 剩余 0 点")
    expect(dim_row(scene, "eng").get_by_role("button", name=re.compile("加 1 点"))).to_be_disabled(), "预算用完不能再加"
    assert points_of(pyquest_page) == {"basic": 0, "ai": 5, "eng": 10, "domain": 5}
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    submit.click()
    expect(feedback).to_contain_text("2 条规则")
    expect(feedback).to_contain_text("基础只有 0 点")
    expect(feedback).to_contain_text("至少 5 点")
    assert "wrong" in feedback_sfx(pyquest_page) and coin_value(pyquest_page) == coins0
    assert scene_record(pyquest_page, "m7-ability-model")["attempts"] == 2

    # 调成贴合 Web / 后端的配点：工程化 7 领先，基础 5 支撑，其余 4 / 4 → 通过
    set_points(pyquest_page, scene, {"basic": 5, "ai": 4, "eng": 7, "domain": 4}, {"basic": 0, "ai": 5, "eng": 10, "domain": 5})
    expect(dim_row(scene, "eng").locator("input[type='range']")).to_have_value("7")
    expect(scene.locator(".pq-lab-new__count")).to_have_text("已分配 20 / 20 · 剩余 0 点")
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    submit.click()
    expect(feedback).to_have_attribute("role", "status")
    expect(feedback).to_contain_text("贴合 Web / 后端 路线")
    assert coin_value(pyquest_page) == coins0 + 50
    assert feedback_sfx(pyquest_page) == ["correct", "coin"]
    explanation = scene.locator("[data-pq-explanation]")
    expect(explanation).to_be_visible()
    expect(explanation).to_contain_text("相乘")
    expect(explanation).to_contain_text("工程化为主")
    expect(scene.locator("input[type='radio']:enabled")).to_have_count(0)
    expect(scene.locator("input[type='range']:enabled")).to_have_count(0)
    assert scene_record(pyquest_page, "m7-ability-model") == {"done": True, "attempts": 3}
    assert archive_in_browser(pyquest_page)["labs"]["lab-m7"]["rewarded"] == ["m7-ability-model"]

    # 重做：换一条路线（数据方向：基础为主、工程化为支撑）与另一种满足规则的配点，同样通过但 +0
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab = pyquest_page.get_by_role("region", name="星象台", exact=True)
    expect(lab.locator(".pq-lab__progress")).to_contain_text("1 / 1")
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    lab.locator("[data-pq-scene='m7-ability-model']").get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name="能力模型配点", exact=True)
    expect(scene.locator("input[name='pq-lab-route']:checked")).to_have_count(0), "完成后草稿清空，重做从空白开始"
    scene.locator("input[name='pq-lab-route'][value='data']").check()
    set_points(pyquest_page, scene, {"basic": 9, "ai": 2, "eng": 6, "domain": 3}, {"basic": 5, "ai": 5, "eng": 5, "domain": 5})
    scene.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("贴合 数据方向 路线")
    assert coin_value(pyquest_page) == coins0 + 50, "重复完成不再发放"
    assert feedback_sfx(pyquest_page) == ["correct"]
    assert scene_record(pyquest_page, "m7-ability-model") == {"done": True, "attempts": 4}


# ---------------------------------------------------------------- 草稿持久化


def pit_orders(scene) -> dict:
    """六组 radio 的展示顺序（按 name 分组）。"""
    return scene.locator("input[type='radio']").evaluate_all(
        "els => els.reduce((acc, e) => { (acc[e.name] = acc[e.name] || []).push(e.value); return acc; }, {})")


def test_drafts_restore_after_reload_for_all_three_scenes(pyquest_page: Page, pyquest_url: str) -> None:
    """三个场景的中途状态都记入冒险档案：刷新后再进入，贴好的标签、选好的诊断 / 修法（含洗出的选项顺序）、
    选好的路线与点数都原样恢复；尝试次数不变（没有提交就不记尝试）。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture(ALL_OPEN))

    # 找茬：贴两处后直接刷新
    scene = enter_scene(pyquest_page, "m4-review-spot")
    tag(pyquest_page, scene, "6", "syntax")
    tag(pyquest_page, scene, "7", "naming")
    expect(scene.locator(".pq-lab-new__count")).to_have_text("已标记 2 处（共 5 处问题）")
    reload_and_continue(pyquest_page)
    scene = enter_scene(pyquest_page, "m4-review-spot")
    expect(line_btn(scene, "6")).to_have_attribute("data-pq-tag", "syntax")
    expect(line_btn(scene, "7")).to_have_attribute("data-pq-tag", "naming")
    expect(scene.locator("button[data-pq-line][aria-pressed='true']")).to_have_count(0), "刷新后没有选中行"
    expect(scene.locator(".pq-lab-new__count")).to_have_text("已标记 2 处（共 5 处问题）")
    expect(scene.locator(".pq-lab-review__submit")).to_be_enabled()

    # 三坑：选三项后刷新，顺序与已选都恢复
    scene = enter_scene(pyquest_page, "m6-integration-pits")
    pick(scene, "console", "diag", "cors")
    pick(scene, "console", "fix", "cors")
    pick(scene, "undefined", "diag", "field")
    orders = pit_orders(scene)
    reload_and_continue(pyquest_page)
    scene = enter_scene(pyquest_page, "m6-integration-pits")
    assert pit_orders(scene) == orders, "刷新后六组选项顺序不变"
    expect(scene.locator("input[name='pq-lab-pit-diag-console'][value='cors']")).to_be_checked()
    expect(scene.locator("input[name='pq-lab-pit-fix-console'][value='cors']")).to_be_checked()
    expect(scene.locator("input[name='pq-lab-pit-diag-undefined'][value='field']")).to_be_checked()
    expect(scene.locator("input[type='radio']:checked")).to_have_count(3)
    expect(scene.locator(".pq-lab-new__count")).to_have_text("已选 3 / 6 项")
    expect(scene.locator("button[data-pq-submit]")).to_be_disabled()

    # 配点：选路线、调两点后刷新
    scene = enter_scene(pyquest_page, "m7-ability-model")
    scene.locator("input[name='pq-lab-route'][value='airesearch']").check()
    dim_row(scene, "ai").get_by_role("button", name=re.compile("减 1 点")).click()
    dim_row(scene, "eng").get_by_role("button", name=re.compile("加 1 点")).click()
    expect(scene.locator(".pq-lab-new__count")).to_have_text("已分配 20 / 20 · 剩余 0 点")
    reload_and_continue(pyquest_page)
    scene = enter_scene(pyquest_page, "m7-ability-model")
    expect(scene.locator("input[name='pq-lab-route'][value='airesearch']")).to_be_checked()
    for key, value in zip(DIMS, ("5", "4", "6", "5")):
        expect(dim_row(scene, key).locator("input[type='range']")).to_have_value(value)
        expect(dim_row(scene, key).locator(".pq-lab-dim__value")).to_have_text(value)
    expect(scene.locator(".pq-lab-new__count")).to_have_text("已分配 20 / 20 · 剩余 0 点")
    expect(scene.locator("button[data-pq-submit]")).to_be_enabled()

    for scene_id in SCENES:
        assert scene_record(pyquest_page, scene_id) == {"done": False, "attempts": 0}, f"{scene_id} 未提交不记尝试"


# ---------------------------------------------------------------- 纯键盘


def test_all_three_scenes_complete_with_keyboard_only(pyquest_page: Page, pyquest_url: str) -> None:
    """全程只用键盘（Tab / Shift+Tab / Enter / 方向键），不用一次鼠标点击：地图工具条 → 总览 → 实验室 → 场景。
    找茬：Tab 到代码行 Enter 选中，Tab 到类别 Enter 贴标签；三坑：Tab 进 radio 组后方向键选择；
    配点：方向键选路线、Enter 点 −/+、滑杆方向键调点；最后 Tab 到「提交」Enter。三个场景都 +50。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture(ALL_OPEN))
    coins0 = coin_value(pyquest_page)

    def enter_scene_by_keyboard(lab_id: str, scene_id: str) -> None:
        to_map(pyquest_page)
        tab_until(pyquest_page, "[data-pq-labs-entry]")
        pyquest_page.keyboard.press("Enter")
        expect(pyquest_page.get_by_role("region", name="实验室", exact=True)).to_be_visible()
        tab_until(pyquest_page, f"[data-pq-lab='{lab_id}'] button")
        pyquest_page.keyboard.press("Enter")
        tab_until(pyquest_page, f"[data-pq-scene='{scene_id}'] button")
        assert pyquest_page.evaluate("el => getComputedStyle(el).outlineWidth", pyquest_page.evaluate_handle("document.activeElement")) == "3px", "场景卡片按钮有可见焦点环"
        pyquest_page.keyboard.press("Enter")

    # 找茬：按行号 6 / 7 / 9 / 10 / 17 依次「Tab/Shift+Tab 到代码行 → Enter 选中 → Tab 到类别 → Enter 贴标签」
    enter_scene_by_keyboard("lab-m4", "m4-review-spot")
    scene = pyquest_page.get_by_role("region", name="代码审查找茬", exact=True)
    expect(scene).to_be_visible()
    first = True
    for no, key in PLANTED.items():
        tab_until(pyquest_page, f"button[data-pq-line='{no}']", backwards=not first)   # 贴完焦点在类别区，往回走到代码行
        first = False
        pyquest_page.keyboard.press("Enter")
        expect(line_btn(scene, no)).to_have_attribute("aria-pressed", "true")
        tab_until(pyquest_page, f"button[data-pq-cat='{key}']")
        pyquest_page.keyboard.press("Enter")
        expect(line_btn(scene, no)).to_have_attribute("data-pq-tag", key)
    expect(scene.locator(".pq-lab-new__count")).to_have_text("已标记 5 处（共 5 处问题）")
    tab_until(pyquest_page, "button[data-pq-submit]")
    pyquest_page.keyboard.press("Enter")
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("5 处全部找对")
    assert coin_value(pyquest_page) == coins0 + 50

    # 三坑：Tab 进每个 radio 组，方向键移到目标项
    enter_scene_by_keyboard("lab-m6", "m6-integration-pits")
    scene = pyquest_page.get_by_role("region", name="联调三坑排查", exact=True)
    expect(scene).to_be_visible()
    for pit, (diag, fix) in PITS.items():
        for kind, target in (("diag", diag), ("fix", fix)):
            tab_until(pyquest_page, f"input[name='pq-lab-pit-{kind}-{pit}']")
            arrow_until_checked(pyquest_page, target)
    tab_until(pyquest_page, "button[data-pq-submit]")
    pyquest_page.keyboard.press("Enter")
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("三坑全部排掉")
    assert coin_value(pyquest_page) == coins0 + 100

    # 配点：方向键选 Web / 后端；AI 协作 −1、领域知识 −1、工程化 +1（Enter 点按钮）、滑杆方向键再 +1 → 5/4/7/4
    enter_scene_by_keyboard("lab-m7", "m7-ability-model")
    scene = pyquest_page.get_by_role("region", name="能力模型配点", exact=True)
    expect(scene).to_be_visible()
    tab_until(pyquest_page, "input[name='pq-lab-route']")
    arrow_until_checked(pyquest_page, "web")
    tab_until(pyquest_page, "[data-pq-dim='ai'] button[data-pq-step='-1']")
    pyquest_page.keyboard.press("Enter")
    expect(dim_row(scene, "ai").locator(".pq-lab-dim__value")).to_have_text("4")
    tab_until(pyquest_page, "[data-pq-dim='domain'] button[data-pq-step='-1']")
    pyquest_page.keyboard.press("Enter")
    expect(dim_row(scene, "domain").locator(".pq-lab-dim__value")).to_have_text("4")
    tab_until(pyquest_page, "[data-pq-dim='eng'] button[data-pq-step='1']", backwards=True)
    pyquest_page.keyboard.press("Enter")
    expect(dim_row(scene, "eng").locator(".pq-lab-dim__value")).to_have_text("6")
    tab_until(pyquest_page, "[data-pq-dim='eng'] input[type='range']", backwards=True)
    pyquest_page.keyboard.press("ArrowRight")
    expect(dim_row(scene, "eng").locator(".pq-lab-dim__value")).to_have_text("7")
    expect(scene.locator(".pq-lab-new__count")).to_have_text("已分配 20 / 20 · 剩余 0 点")
    tab_until(pyquest_page, "button[data-pq-submit]")
    pyquest_page.keyboard.press("Enter")
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("贴合 Web / 后端 路线")
    assert coin_value(pyquest_page) == coins0 + 150
    expect(scene.get_by_role("button", name="下一场景", exact=True)).to_have_count(0)
    expect(scene.get_by_role("button", name="返回实验室", exact=True)).to_be_focused(), "没有下一场景时焦点交还返回按钮"


# ---------------------------------------------------------------- 窄屏


def expect_no_horizontal_overflow(page: Page) -> None:
    width = page.evaluate("document.documentElement.clientWidth")
    assert page.evaluate("document.documentElement.scrollWidth") <= width, "页面无横向溢出"
    host = page.locator(f"{GAME} [data-pq-screen]")
    assert host.evaluate("el => el.scrollWidth") <= host.evaluate("el => el.clientWidth") + 0.5, "屏幕宿主不横向滚动"


def expect_challenge_not_clipped(scene) -> None:
    """操作区（窄屏下随内容增高）的最后一个可见子元素完整落在操作区的盒子里，没有被裁掉。"""
    challenge = scene.locator("[data-pq-challenge]")
    box = challenge.bounding_box()
    last = challenge.locator(":scope > *").last
    inner = last.bounding_box()
    assert box and inner and inner["y"] + inner["height"] <= box["y"] + box["height"] + 1, "操作区内容未被裁切"
    assert challenge.evaluate("el => el.scrollWidth") <= challenge.evaluate("el => el.clientWidth") + 0.5, "操作区内部不横向滚动（代码块自身滚动除外）"


def test_narrow_viewport_scenes_stay_operable_and_completable(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：三个场景纵向排列、可滚动操作、无横向溢出；操作区不被固定高度裁切；都能完成并 +50。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture(ALL_OPEN))
    coins0 = coin_value(pyquest_page)

    scene = enter_scene(pyquest_page, "m4-review-spot")
    expect_no_horizontal_overflow(pyquest_page)
    expect_challenge_not_clipped(scene)
    tag_all(pyquest_page, scene)
    scene.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("5 处全部找对")
    assert coin_value(pyquest_page) == coins0 + 50

    scene = enter_scene(pyquest_page, "m6-integration-pits")
    expect_no_horizontal_overflow(pyquest_page)
    expect_challenge_not_clipped(scene)
    for pit, (diag, fix) in PITS.items():
        pick(scene, pit, "diag", diag)
        pick(scene, pit, "fix", fix)
    scene.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("三坑全部排掉")
    assert coin_value(pyquest_page) == coins0 + 100

    scene = enter_scene(pyquest_page, "m7-ability-model")
    expect_no_horizontal_overflow(pyquest_page)
    expect_challenge_not_clipped(scene)
    scene.locator("input[name='pq-lab-route'][value='product']").check()
    set_points(pyquest_page, scene, {"basic": 5, "ai": 3, "eng": 2, "domain": 10}, {"basic": 5, "ai": 5, "eng": 5, "domain": 5})
    scene.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("贴合 产品方向 路线")
    assert coin_value(pyquest_page) == coins0 + 150


# ---------------------------------------------------------------- 档案校验（导入即拒非法草稿）


def with_draft(page: Page, scene_id: str, draft) -> dict:
    archive = archive_in_browser(page)
    lab_id, _ = SCENES[scene_id]
    archive["labs"].setdefault(lab_id, {"scenes": {scene_id: {"done": False, "attempts": 0}}, "rewarded": [], "drafts": {}})
    archive["labs"][lab_id]["drafts"][scene_id] = draft
    return archive


def test_archive_validation_rejects_malformed_drafts_for_each_scene(pyquest_page: Page, pyquest_url: str) -> None:
    """三个场景的草稿形状由各自的 validateDraft 把关：导入含非法草稿的档案必须被拒；合法草稿通过；完成后草稿为空（删除）也合法。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture(ALL_OPEN))
    # 先各进一次场景并留下合法草稿，让档案里有这三个实验室的记录
    scene = enter_scene(pyquest_page, "m4-review-spot")
    tag(pyquest_page, scene, "6", "syntax")
    scene = enter_scene(pyquest_page, "m6-integration-pits")
    pick(scene, "console", "diag", "cors")
    scene = enter_scene(pyquest_page, "m7-ability-model")
    scene.locator("input[name='pq-lab-route'][value='data']").check()

    good = archive_in_browser(pyquest_page)
    assert validate_in_browser(pyquest_page, good) == "ok", "刚写入的草稿都合法"
    labs = good["labs"]
    assert labs["lab-m4"]["drafts"]["m4-review-spot"] == {"tags": {"6": "syntax"}}
    assert labs["lab-m6"]["drafts"]["m6-integration-pits"]["picks"]["console"]["diag"] == "cors"
    assert labs["lab-m7"]["drafts"]["m7-ability-model"] == {"route": "data", "points": {"basic": 5, "ai": 5, "eng": 5, "domain": 5}}
    assert validate_in_browser(pyquest_page, with_draft(pyquest_page, "m4-review-spot", None)) == "ok", "空草稿合法"

    bad = {
        "找茬：tags 不是对象": ("m4-review-spot", {"tags": []}),
        "找茬：行号越界": ("m4-review-spot", {"tags": {"22": "syntax"}}),
        "找茬：行号为 0": ("m4-review-spot", {"tags": {"0": "syntax"}}),
        "找茬：行号不是数字": ("m4-review-spot", {"tags": {"abc": "syntax"}}),
        "找茬：未知类别": ("m4-review-spot", {"tags": {"6": "zzz"}}),
        "三坑：picks 不是对象": ("m6-integration-pits", {"picks": "x"}),
        "三坑：未知病征": ("m6-integration-pits", {"picks": {"nope": {"diag": "cors", "fix": "cors"}}}),
        "三坑：未知诊断选项": ("m6-integration-pits", {"picks": {"console": {"diag": "zzz", "fix": None}}}),
        "三坑：未知修法选项": ("m6-integration-pits", {"picks": {"console": {"diag": None, "fix": "zzz"}}}),
        "三坑：选项顺序不是排列": ("m6-integration-pits", {"order": {"console": {"diag": ["cors", "cors", "field", "stream"]}}, "picks": {}}),
        "三坑：选项顺序含未知项": ("m6-integration-pits", {"order": {"console": {"fix": ["cors", "field", "stream", "zzz"]}}, "picks": {}}),
        "三坑：选项顺序含未知病征": ("m6-integration-pits", {"order": {"nope": {"diag": ["cors", "field", "stream", "down"]}}, "picks": {}}),
        "配点：未知路线": ("m7-ability-model", {"route": "nope", "points": {"basic": 5, "ai": 5, "eng": 5, "domain": 5}}),
        "配点：缺一个维度": ("m7-ability-model", {"route": "web", "points": {"basic": 5, "ai": 5, "eng": 5}}),
        "配点：点数为负": ("m7-ability-model", {"route": "web", "points": {"basic": -1, "ai": 5, "eng": 5, "domain": 5}}),
        "配点：点数超过上限": ("m7-ability-model", {"route": "web", "points": {"basic": 13, "ai": 5, "eng": 5, "domain": 5}}),
        "配点：点数不是整数": ("m7-ability-model", {"route": "web", "points": {"basic": 2.5, "ai": 5, "eng": 5, "domain": 5}}),
    }
    for label, (scene_id, draft) in bad.items():
        assert validate_in_browser(pyquest_page, with_draft(pyquest_page, scene_id, draft)) != "ok", label

    # 导入非法档案走真实 UI：文件一选中就被拒（不弹确认），当前进度原样保留
    bad_archive = with_draft(pyquest_page, "m4-review-spot", {"tags": {"6": "zzz"}})
    open_game(pyquest_page, pyquest_url)
    pyquest_page.get_by_role("button", name="冒险档案", exact=True).click()
    pyquest_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files(
        {"name": "bad.json", "mimeType": "application/json", "buffer": json.dumps(bad_archive, ensure_ascii=False).encode("utf-8")}
    )
    archive_screen = pyquest_page.get_by_role("region", name="冒险档案", exact=True)
    expect(archive_screen.locator("[data-pq-alert]")).to_contain_text("档案损坏")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    assert archive_in_browser(pyquest_page)["labs"]["lab-m4"]["drafts"]["m4-review-spot"] == {"tags": {"6": "syntax"}}, "被拒的导入不改动现有档案"
