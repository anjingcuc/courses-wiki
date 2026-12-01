"""T14 · 新实验 ①（#56）：提问工坊 ×2（好问题三要素拼装 / 坏问题诊断，lab-m0）+ 人肉走一遍 ReAct（lab-m5）。
三个场景都是 DOM 自建（不包演示），键盘可完成；首次完成 +50、重复 0；草稿记入冒险档案。

接缝（seam 1，工单已约定）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动，
断言玩家可见的 UI。PyQuestLabs 注册表（byId / scenes）与 PyQuestCore.validateArchive 是工单明文
公开给 #56 的接口，也算接缝。场景 id / data-pq-* 属性是测试与实现之间唯一约定的 DOM 契约。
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

# 场景 id → (实验室, 实验室名, 场景标题)
BUILD = ("lab-m0", "提问工坊", "好问题三要素拼装")
DIAGNOSE = ("lab-m0", "提问工坊", "坏问题诊断")
REACT = ("lab-m5", "魔导工坊", "人肉走一遍 ReAct")
NEW_SCENES = {"m0-prompt-build": BUILD, "m0-prompt-diagnose": DIAGNOSE, "m5-react-walkthrough": REACT}

# 拼装零件库（闭包数据；测试只认卡片文本与 data-pq-card）
GOOD = {"context": "c1", "goal": "g1", "constraint": "k1"}
VAGUE = {"context": "c2", "goal": "g2", "constraint": "k2"}
CARD_TEXT = {
    "c1": "我用 Python，手上有一份 JSON 格式的学生成绩数据，字段有班级、姓名、分数",
    "c2": "我有一些成绩数据",
    "g1": "想按班级分组算出平均分，再按平均分从高到低排序输出",
    "g2": "帮我写个成绩统计脚本",
    "k1": "用注释说明每一步，只依赖 pandas 和标准库",
    "k2": "写得好看一点",
    "x1": "拜托了，尽量认真一点",
}
SLOT_NAME = {"context": "上下文", "goal": "具体目标", "constraint": "约束条件"}


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def start_game(page: Page, pyquest_url: str) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def load_fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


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


def continue_to_map(page: Page) -> None:
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def open_hub(page: Page):
    page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="实验室", exact=True).click()
    hub = page.get_by_role("region", name="实验室", exact=True)
    expect(hub).to_be_visible()
    return hub


def wait_map_settled(page: Page) -> None:
    """等地图进场的镜头动画落定再点节点。"""
    page.wait_for_function("selector => !document.querySelector(selector).hasAttribute('data-pq-anim')", arg=f"{GAME} .pq-map")
    page.wait_for_timeout(50)


def enter_scene(page: Page, scene_id: str, lab_id: str, lab_name: str, scene_title: str, from_hub: bool = False):
    """（地图 →）总览 → 实验室 → 场景（场景卡片上的按钮按状态叫 开始 / 继续 / 再做一次）。"""
    if not from_hub:
        open_hub(page)
    page.get_by_role("region", name="实验室", exact=True).get_by_role("button", name="进入" + lab_name, exact=True).click()
    lab = page.get_by_role("region", name=lab_name, exact=True)
    expect(lab).to_have_attribute("data-pq-lab-id", lab_id)
    lab.locator(f"[data-pq-scene='{scene_id}']").get_by_role("button", name=re.compile(r"^(开始|继续|再做一次)$")).click()
    scene = page.get_by_role("region", name=scene_title, exact=True)
    expect(scene).to_have_attribute("data-pq-scene-id", scene_id)
    return scene


def coin_value(page: Page) -> int:
    return int(page.locator(f"{GAME} [data-pq-coin-value]").inner_text())


def archive_in_browser(page: Page) -> dict:
    return json.loads(page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY))


def validate_in_browser(page: Page, archive: dict) -> str:
    return page.evaluate(
        "text => { try { PyQuestCore.validateArchive(JSON.parse(text)); return 'ok'; } catch (e) { return e.message; } }",
        json.dumps(archive),
    )


SPY_SFX = """(() => {
  const play = PyQuestAudio.play.bind(PyQuestAudio);
  window.__pqSfx = [];
  PyQuestAudio.play = name => { window.__pqSfx.push(name); return play(name); };
})()"""


def feedback_sfx(page: Page) -> list[str]:
    """业务反馈音效（去掉 .pq-root 内按钮的自动 click）。"""
    return [name for name in page.evaluate("window.__pqSfx") if name != "click"]


def policy_free(text: str) -> None:
    assert "成绩构成" not in text and "评分比例" not in text and "考核方式" not in text, "页面不写评分政策"


@pytest.fixture(autouse=True)
def _hermetic_site_shell(pyquest_page: Page) -> None:
    """Material 外壳向 fonts.googleapis / fonts.gstatic / api.github.com 取字体与版本信息；外域不可达时
    这些请求会把 window load 拖到超时，与游戏无关（conftest 也不把外域失败算作错误）。这里直接拦掉，
    让本模块只依赖本站资源。"""
    pyquest_page.route(
        re.compile(r"https://(fonts\.gstatic\.com|fonts\.googleapis\.com|api\.github\.com)/.*"),
        lambda route: route.abort(),
    )


# ---------------------------------------------------------------- 注册契约：三个场景挂进预置实验室


def test_registry_and_hub_list_three_new_scenes_with_unlock_rule(pyquest_page: Page, pyquest_url: str) -> None:
    """PyQuestLabs 契约：lab-m0 追加 好问题三要素拼装 / 坏问题诊断，lab-m5 追加 人肉走一遍 ReAct；
    场景对象拷贝契约字段、kind = custom、validateDraft 拒绝非法草稿；M0 在新档案即开放（2 个场景），
    M5 要 W09 解锁（W01–W08 通关档案）才有入口；文案不含评分政策。"""
    start_game(pyquest_page, pyquest_url)
    contract = pyquest_page.evaluate(
        """() => {
             const keys = ['id', 'title', 'brief', 'hint', 'explanation', 'kind', 'validateDraft', 'showScene'];
             const pick = id => PyQuestLabs.byId(id).scenes.map(s => ({ id: s.id, title: s.title, kind: s.kind,
               ok: keys.every(k => k in s), showScene: typeof s.showScene, validateDraft: typeof s.validateDraft,
               brief: s.brief, hint: s.hint, explanation: s.explanation }));
             return { m0: pick('lab-m0'), m5: pick('lab-m5'),
                      unlockedM0: PyQuestLabs.isUnlocked(PyQuestCore.createArchive(), PyQuestLabs.byId('lab-m0')) };
           }"""
    )
    m0 = [s for s in contract["m0"] if s["id"] in NEW_SCENES]
    assert [s["id"] for s in m0] == ["m0-prompt-build", "m0-prompt-diagnose"]
    assert [s["title"] for s in m0] == [BUILD[2], DIAGNOSE[2]]
    m5 = [s for s in contract["m5"] if s["id"] == "m5-react-walkthrough"]
    assert len(m5) == 1 and m5[0]["title"] == REACT[2]
    for scene in m0 + m5:
        assert scene["ok"] and scene["kind"] == "custom", scene["id"]
        assert scene["showScene"] == "function" and scene["validateDraft"] == "function"
        assert scene["brief"] and scene["hint"] and scene["explanation"], "简报 / 卷轴提示 / 解析齐全"
        policy_free(scene["brief"] + scene["hint"] + scene["explanation"])
    assert "三要素" in m0[0]["brief"] and "上下文" in m0[0]["brief"] and "约束" in m0[0]["brief"], "拼装简报点明框架"
    assert "ReAct" in m5[0]["brief"] and "max_steps" in m5[0]["brief"], "ReAct 简报点明循环与步数上限"
    assert contract["unlockedM0"] is True, "M0 所属地区 W01 恒开放"

    # 非法草稿在导入时被拒（场景自带 validateDraft 由 labs 状态模块调用）
    base = load_fixture("archive-w01-cleared.json")

    def with_drafts(m0_draft: dict | None, m5_draft: dict | None) -> dict:
        archive = json.loads(json.dumps(base))
        archive["labs"] = {
            "lab-m0": {"scenes": {sid: {"done": False, "attempts": 0} for sid in ("m0-prompt-build", "m0-prompt-diagnose")},
                       "rewarded": [], "drafts": {"m0-prompt-build": m0_draft} if m0_draft else {}},
            "lab-m5": {"scenes": {"m5-react-walkthrough": {"done": False, "attempts": 0}}, "rewarded": [],
                       "drafts": {"m5-react-walkthrough": m5_draft} if m5_draft else {}},
        }
        return archive

    assert validate_in_browser(pyquest_page, with_drafts(None, None)) == "ok"
    for label, archive in {
        "build: unknown card in slot": with_drafts({"order": [0, 1, 2, 3, 4, 5, 6], "slots": {"context": "zz", "goal": None, "constraint": None}}, None),
        "build: order not a permutation": with_drafts({"order": [0, 1, 2, 3, 4, 5, 5], "slots": {"context": None, "goal": None, "constraint": None}}, None),
        "build: slot key not a string": with_drafts({"order": [0, 1, 2, 3, 4, 5, 6], "slots": {"context": 7, "goal": None, "constraint": None}}, None),
        "react: turn out of range": with_drafts(None, {"turn": 9, "orders": [], "selected": None}),
        "react: order not a permutation": with_drafts(None, {"turn": 0, "orders": [[0, 1, 2, 2]], "selected": None}),
        "react: selected out of range": with_drafts(None, {"turn": 0, "orders": [[0, 1, 2, 3]], "selected": 4}),
    }.items():
        assert validate_in_browser(pyquest_page, archive) != "ok", label

    # 新档案总览：M0 开放且列出 2 个场景；M5 锁定（W08 未通关）但场景数已计入
    hub = open_hub(pyquest_page)
    m0_card = hub.locator("[data-pq-lab='lab-m0']")
    expect(m0_card).to_have_attribute("data-pq-lab-state", "open")
    expect(m0_card).to_have_attribute("data-pq-lab-scenes", "2")
    expect(m0_card).to_contain_text("0 / 2")
    expect(m0_card.get_by_role("button", name="进入提问工坊", exact=True)).to_be_visible()
    m5_card = hub.locator("[data-pq-lab='lab-m5']")
    expect(m5_card).to_have_attribute("data-pq-lab-state", "locked")
    expect(m5_card).to_have_attribute("data-pq-lab-scenes", "1")
    expect(m5_card).to_contain_text("完成 W08 试炼后开放")
    policy_free(hub.inner_text())
    m0_card.get_by_role("button", name="进入提问工坊", exact=True).click()
    lab = pyquest_page.get_by_role("region", name="提问工坊", exact=True)
    expect(lab.locator("[data-pq-scene]")).to_have_count(2)
    expect(lab.locator("[data-pq-scene='m0-prompt-build']")).to_contain_text("好问题三要素拼装")
    expect(lab.locator("[data-pq-scene='m0-prompt-diagnose']")).to_contain_text("坏问题诊断")

    # W01–W08 通关档案：W09 可用 → M5 开放，关卡面板的实验室按钮启用并显示进度
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    hub = open_hub(pyquest_page)
    m5_card = hub.locator("[data-pq-lab='lab-m5']")
    expect(m5_card).to_have_attribute("data-pq-lab-state", "open")
    expect(m5_card).to_contain_text("0 / 1")
    expect(m5_card.get_by_role("button", name="进入魔导工坊", exact=True)).to_be_visible()
    hub.get_by_role("button", name="返回地图", exact=True).click()
    page_map = pyquest_page.get_by_role("region", name="地图", exact=True)
    wait_map_settled(pyquest_page)
    pyquest_page.locator(f"{GAME} .pq-node[data-pq-level='w09']").click()
    panel = pyquest_page.get_by_role("dialog", name="W09 · API 深入与 Prompt 工程", exact=True)
    labs_btn = panel.locator("[data-pq-action='labs']")
    expect(labs_btn).to_be_enabled()
    expect(panel.locator("#pq-action-hint-labs")).to_contain_text("魔导工坊")
    expect(panel.locator("#pq-action-hint-labs")).to_contain_text("0 / 1")


# ---------------------------------------------------------------- ① 好问题三要素拼装：三条规则判定


def drag(page: Page, source: str, target: str) -> None:
    """合成一次 HTML5 拖放（Chromium 的 DataTransfer 可构造）：在源上 dragstart，在目标上 dragover + drop。"""
    page.evaluate(
        """([s, t]) => {
             const src = document.querySelector(s), dst = document.querySelector(t);
             if (!src || !dst) throw new Error('drag: 节点不存在 ' + s + ' / ' + t);
             const dt = new DataTransfer();
             const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
             fire(src, 'dragstart'); fire(dst, 'dragover'); fire(dst, 'drop'); fire(src, 'dragend');
           }""",
        [source, target],
    )


def card(scene, card_id: str):
    return scene.locator(f"[data-pq-card='{card_id}']")


def bin_card(scene, card_id: str):
    return scene.locator(f".pq-pw__card[data-pq-card='{card_id}']")


def slot(scene, key: str):
    return scene.locator(f"[data-pq-slot='{key}']")


def build_draft(page: Page) -> dict:
    return archive_in_browser(page)["labs"]["lab-m0"]["drafts"]["m0-prompt-build"]


def test_prompt_build_judges_three_rules_and_rewards_fifty_once(pyquest_page: Page, pyquest_url: str) -> None:
    """新档案进提问工坊：零件库 7 张卡片乱序（种子洗出、记入草稿），三个槽位空着。
    放入「模糊上下文 + 好目标 + 客套话」提交 → fail：alert 指向【上下文】还太模糊、卷轴提示、三条规则逐条给结论、
    wrong 音效、金币 0、记一次尝试；放错槽位 → 指出是哪一项；拖拽取回 / 替换可用。
    三要素齐全且具体 → pass：解析、+50、correct + coin；再做一次 +0。"""
    start_game(pyquest_page, pyquest_url)
    pyquest_page.evaluate(SPY_SFX)
    scene = enter_scene(pyquest_page, "m0-prompt-build", *BUILD)
    expect(scene.get_by_role("button", name="返回实验室", exact=True)).to_be_visible()
    expect(scene.locator(".pq-lab-scene__brief")).to_contain_text("上下文 / 具体目标 / 约束条件")
    expect(scene.locator("[data-pq-slot]")).to_have_count(3)
    for key, name in SLOT_NAME.items():
        expect(slot(scene, key)).to_have_attribute("data-pq-filled", "false")
        expect(slot(scene, key)).to_contain_text(name)
    expect(scene.locator(".pq-pw__card")).to_have_count(7)
    for card_id, text in CARD_TEXT.items():
        expect(bin_card(scene, card_id)).to_contain_text(text)
    expect(scene.locator("[data-pq-place='context']")).to_be_disabled(), "没拿起卡片时「放入」不可达"
    draft0 = build_draft(pyquest_page)
    assert sorted(draft0["order"]) == list(range(7)) and draft0["slots"] == {"context": None, "goal": None, "constraint": None}
    expect(scene.locator("[data-pq-preview]")).to_contain_text("【上下文？】")

    # 键盘：Enter 拿起模糊的上下文 → 三个「放入」可用 → 按「放入上下文」
    bin_card(scene, "c2").focus()
    pyquest_page.keyboard.press("Enter")
    expect(bin_card(scene, "c2")).to_have_attribute("aria-pressed", "true")
    expect(scene.locator("[data-pq-place='context']")).to_be_enabled()
    scene.locator("[data-pq-place='context']").click()
    expect(slot(scene, "context")).to_have_attribute("data-pq-filled", "true")
    expect(slot(scene, "context").locator("[data-pq-card='c2']")).to_be_visible()
    expect(bin_card(scene, "c2")).to_be_hidden(), "卡片离开零件库"
    expect(scene.locator("[data-pq-place='context']")).to_be_disabled()
    bin_card(scene, "g1").click()
    scene.locator("[data-pq-place='goal']").click()
    bin_card(scene, "x1").click()
    scene.locator("[data-pq-place='constraint']").click()
    preview = scene.locator("[data-pq-preview]")
    for card_id in ("c2", "g1", "x1"):
        expect(preview).to_contain_text(CARD_TEXT[card_id])
    assert build_draft(pyquest_page)["slots"] == {"context": "c2", "goal": "g1", "constraint": "x1"}, "草稿记下三个槽位"

    # 提交：fail——规则逐条给结论，alert 指向第一个问题，卷轴提示，wrong，不发金币
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    submit = scene.get_by_role("button", name="交给小蟒", exact=True)
    submit.click()
    feedback = scene.locator("[data-pq-feedback]")
    expect(feedback).to_have_attribute("role", "alert")
    expect(feedback).to_contain_text("【上下文】还太模糊")
    expect(feedback).to_contain_text(CARD_TEXT["c2"])
    expect(scene.locator("[data-pq-hint]")).to_be_visible()
    expect(scene.locator("[data-pq-hint]")).to_contain_text("三要素")
    expect(scene.locator("[data-pq-rule='elements']")).to_have_attribute("data-pq-ok", "false")
    expect(scene.locator("[data-pq-rule='task']")).to_have_attribute("data-pq-ok", "true"), "g1 是可验证的目标"
    expect(scene.locator("[data-pq-rule='constraints']")).to_have_attribute("data-pq-ok", "false")
    assert feedback_sfx(pyquest_page) == ["wrong"]
    assert coin_value(pyquest_page) == 0
    expect(scene.locator("[data-pq-explanation]")).to_be_hidden()
    assert archive_in_browser(pyquest_page)["labs"]["lab-m0"]["scenes"]["m0-prompt-build"] == {"done": False, "attempts": 1}

    # 放错槽位：c1 是上下文，放进「具体目标」会替换 g1（g1 回到零件库）
    bin_card(scene, "c1").click()
    scene.locator("[data-pq-place='goal']").click()
    expect(bin_card(scene, "g1")).to_be_visible()
    submit.click()
    expect(feedback).to_contain_text("是【上下文】，不是【具体目标】")
    # 客套话：x1 在约束槽位——把 c1 取回后，下一个问题就是它
    scene.locator("[data-pq-slot='goal'] [data-pq-return]").click()
    expect(bin_card(scene, "c1")).to_be_visible()
    submit.click()
    expect(feedback).to_contain_text("客套话不是要素")

    # 拖拽：把 c1 从零件库拖到「上下文」替换 c2；再把 x1 芯片拖回零件库
    drag(pyquest_page, f"{GAME} .pq-pw__card[data-pq-card='c1']", f"{GAME} [data-pq-slot='context']")
    expect(slot(scene, "context").locator("[data-pq-card='c1']")).to_be_visible()
    expect(bin_card(scene, "c2")).to_be_visible(), "被替换的卡片回到零件库"
    drag(pyquest_page, f"{GAME} [data-pq-slot='constraint'] [data-pq-card='x1']", f"{GAME} .pq-pw__bin")
    expect(slot(scene, "constraint")).to_have_attribute("data-pq-filled", "false")
    expect(bin_card(scene, "x1")).to_be_visible()
    assert build_draft(pyquest_page)["slots"] == {"context": "c1", "goal": None, "constraint": None}

    # 补齐：g1 → 具体目标，k1 → 约束条件 → pass
    bin_card(scene, "g1").click()
    scene.locator("[data-pq-place='goal']").click()
    bin_card(scene, "k1").click()
    scene.locator("[data-pq-place='constraint']").click()
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    submit.click()
    expect(feedback).to_have_attribute("role", "status")
    expect(feedback).to_contain_text("拼好了")
    expect(scene.locator("[data-pq-explanation]")).to_be_visible()
    expect(scene.locator("[data-pq-explanation]")).to_contain_text("有上下文、有具体目标、有约束条件")
    for rule in ("elements", "task", "constraints"):
        expect(scene.locator(f"[data-pq-rule='{rule}']")).to_have_attribute("data-pq-ok", "true")
    expect(submit).to_be_disabled()
    expect(scene.locator("[data-pq-place='goal']")).to_be_disabled()
    expect(scene.locator(".pq-pw__card:enabled")).to_have_count(0), "完成后零件不可再动"
    expect(scene.locator("[data-pq-return]:enabled")).to_have_count(0), "完成后槽位里的卡片也锁住"
    expect(scene.get_by_role("button", name="下一场景", exact=True)).to_have_attribute("title", DIAGNOSE[2])
    assert coin_value(pyquest_page) == 50
    assert feedback_sfx(pyquest_page) == ["correct", "coin"]
    labs = archive_in_browser(pyquest_page)["labs"]["lab-m0"]
    assert labs["scenes"]["m0-prompt-build"] == {"done": True, "attempts": 4}
    assert labs["rewarded"] == ["m0-prompt-build"]
    expect(scene).to_have_attribute("data-pq-scene-state", "passed")
    policy_free(scene.inner_text())

    # 返回实验室：卡片已完成；再做一次：草稿原样恢复，答对 +0、只有 correct
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab = pyquest_page.get_by_role("region", name="提问工坊", exact=True)
    expect(lab.locator(".pq-lab__progress")).to_contain_text("1 / 2")
    done_card = lab.locator("[data-pq-scene='m0-prompt-build']")
    expect(done_card).to_have_attribute("data-pq-scene-state", "done")
    expect(done_card).to_contain_text("已完成 · 尝试 4 次")
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    done_card.get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name=BUILD[2], exact=True)
    expect(slot(scene, "context").locator("[data-pq-card='c1']")).to_be_visible()
    expect(slot(scene, "goal").locator("[data-pq-card='g1']")).to_be_visible()
    expect(slot(scene, "constraint").locator("[data-pq-card='k1']")).to_be_visible()
    scene.get_by_role("button", name="交给小蟒", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).not_to_contain_text("首次完成")
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("拼好了")
    assert coin_value(pyquest_page) == 50, "重复完成不再发放"
    assert feedback_sfx(pyquest_page) == ["correct"]
    assert archive_in_browser(pyquest_page)["labs"]["lab-m0"]["scenes"]["m0-prompt-build"] == {"done": True, "attempts": 5}


def test_prompt_build_draft_and_seed_survive_reload(pyquest_page: Page, pyquest_url: str) -> None:
    """放入两张卡片后离开并刷新：零件顺序（种子洗出、推进 rngState）、槽位内容、尝试次数全部原样恢复；
    刷新不再洗第二次（rngState 不变）。"""
    start_game(pyquest_page, pyquest_url)
    seed0 = archive_in_browser(pyquest_page)["rngState"]
    scene = enter_scene(pyquest_page, "m0-prompt-build", *BUILD)
    first_order = scene.locator(".pq-pw__card").evaluate_all("nodes => nodes.filter(n => !n.hidden).map(n => n.getAttribute('data-pq-card'))")
    assert sorted(first_order) == sorted(CARD_TEXT), "七张卡片都在零件库"
    draft0 = build_draft(pyquest_page)
    assert draft0["order"] and archive_in_browser(pyquest_page)["rngState"] != seed0, "洗零件推进了档案种子"

    bin_card(scene, "c1").click()
    scene.locator("[data-pq-place='context']").click()
    bin_card(scene, "g2").click()
    scene.locator("[data-pq-place='goal']").click()
    scene.get_by_role("button", name="交给小蟒", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_have_attribute("role", "alert")
    seed_after_shuffle = archive_in_browser(pyquest_page)["rngState"]

    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    continue_to_map(pyquest_page)
    scene = enter_scene(pyquest_page, "m0-prompt-build", *BUILD)
    order = scene.locator(".pq-pw__card").evaluate_all("nodes => nodes.filter(n => !n.hidden).map(n => n.getAttribute('data-pq-card'))")
    visible = [c for c in first_order if c not in ("c1", "g2")]
    assert order == visible, "刷新后零件顺序不变（已放入槽位的两张不在库里）"
    expect(slot(scene, "context").locator("[data-pq-card='c1']")).to_be_visible()
    expect(slot(scene, "goal").locator("[data-pq-card='g2']")).to_be_visible()
    expect(scene.locator("[data-pq-preview]")).to_contain_text(CARD_TEXT["c1"])
    assert build_draft(pyquest_page)["slots"] == {"context": "c1", "goal": "g2", "constraint": None}
    assert archive_in_browser(pyquest_page)["rngState"] == seed_after_shuffle, "刷新不重洗"
    assert archive_in_browser(pyquest_page)["labs"]["lab-m0"]["scenes"]["m0-prompt-build"] == {"done": False, "attempts": 1}


# ---------------------------------------------------------------- ② 坏问题诊断：缺哪项 + 哪种修法对症


BAD_PROMPTS = [
    "帮我把这份数据用 pandas 按班级算平均分，结果按平均分从高到低排好，每一步加注释。",
    "我用 Python，有一份 JSON 格式的学生成绩数据，字段有班级、姓名、分数。只依赖 pandas 和标准库，每一步加中文注释，代码不超过 30 行。",
    "我用 Python，有一份 JSON 格式的学生成绩数据，想按班级分组算出平均分并排序输出。",
]
MISSING = ["上下文", "具体目标", "约束条件"]
FIX_RIGHT = [r"^补上数据说明", r"^补上目标", r"^补上约束"]


def elem_radio(scene, name: str):
    return scene.get_by_role("radio", name=name, exact=True)


def fix_radio(scene, pattern: str):
    return scene.get_by_role("radio", name=re.compile(pattern))


def test_prompt_diagnose_needs_missing_element_and_matching_fix_per_round(pyquest_page: Page, pyquest_url: str) -> None:
    """三道坏问题逐题诊断：要素选错 → alert 指出「缺的不是…」、卷轴提示、wrong、不发金币；要素对但修法补的是已有信息 → 同样 fail。
    两问都对 → 下一题（已诊断清单记下缺项，过期的 alert 清掉）；第三题答对 → 解析、+50、correct + coin，最后一个场景无「下一场景」，
    焦点交还「返回实验室」；再做一次从头开始，+0。"""
    start_game(pyquest_page, pyquest_url)
    pyquest_page.evaluate(SPY_SFX)
    scene = enter_scene(pyquest_page, "m0-prompt-diagnose", *DIAGNOSE)
    progress = scene.locator("[data-pq-round-status]")
    submit = scene.get_by_role("button", name="提交诊断", exact=True)
    feedback = scene.locator("[data-pq-feedback]")
    expect(progress).to_have_text("第 1 / 3 题")
    expect(scene.locator(".pq-pd__quote")).to_contain_text(BAD_PROMPTS[0])
    expect(scene.locator(".pq-pd__done")).to_be_hidden()
    expect(scene.get_by_role("group", name="① 这个问题最缺哪一项要素？").get_by_role("radio")).to_have_count(3)
    expect(scene.get_by_role("group", name="② 哪种修法最对症？").get_by_role("radio")).to_have_count(3)
    expect(fix_radio(scene, r"^补上数据说明")).to_have_attribute("name", "pq-pd-fix-0")
    expect(submit).to_be_disabled(), "两问都答了才能提交"
    draft0 = archive_in_browser(pyquest_page)["labs"]["lab-m0"]["drafts"]["m0-prompt-diagnose"]
    assert draft0["round"] == 0 and sorted(draft0["answers"][0]["fixOrder"]) == [0, 1, 2], "修法顺序由种子洗出并记入草稿"

    # 要素选错（说成具体目标）+ 修法对症 → fail
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    elem_radio(scene, "具体目标").check()
    fix_radio(scene, FIX_RIGHT[0]).check()
    submit.click()
    expect(feedback).to_have_attribute("role", "alert")
    expect(feedback).to_contain_text("缺的不是【具体目标】")
    expect(scene.locator("[data-pq-hint]")).to_be_visible()
    expect(scene.locator("[data-pq-hint]")).to_contain_text("三问对照法")
    assert feedback_sfx(pyquest_page) == ["wrong"]
    assert coin_value(pyquest_page) == 0
    expect(progress).to_have_text("第 1 / 3 题"), "答错不前进"
    assert archive_in_browser(pyquest_page)["labs"]["lab-m0"]["scenes"]["m0-prompt-diagnose"] == {"done": False, "attempts": 1}

    # 要素对（上下文）+ 修法补的是已有信息 → fail
    elem_radio(scene, "上下文").check()
    fix_radio(scene, r"^补上：").first.check()
    submit.click()
    expect(feedback).to_contain_text("补的是问题里已有的信息")
    assert coin_value(pyquest_page) == 0
    assert archive_in_browser(pyquest_page)["labs"]["lab-m0"]["scenes"]["m0-prompt-diagnose"]["attempts"] == 2

    # 两问都对 → 第 2 题；已诊断清单记下缺项，过期的 alert 清掉，correct 音效
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    fix_radio(scene, FIX_RIGHT[0]).check()
    submit.click()
    expect(progress).to_have_text("第 2 / 3 题")
    expect(scene.locator(".pq-pd__done-item")).to_contain_text("第 1 题 ✓ 缺【上下文】")
    expect(scene.locator(".pq-pd__quote")).to_contain_text(BAD_PROMPTS[1])
    expect(feedback).to_have_text("")
    expect(scene.locator("[data-pq-hint]")).to_be_hidden()
    assert feedback_sfx(pyquest_page) == ["correct"], "中途答对只响 correct，不发奖"
    assert coin_value(pyquest_page) == 0, "场景未完成不发金币"
    expect(submit).to_be_disabled(), "新的一题从未作答开始"
    assert archive_in_browser(pyquest_page)["labs"]["lab-m0"]["drafts"]["m0-prompt-diagnose"]["round"] == 1

    # 第 2 题缺具体目标、第 3 题缺约束条件：答对到底 → pass
    for index in (1, 2):
        expect(scene.locator(".pq-pd__quote")).to_contain_text(BAD_PROMPTS[index])
        elem_radio(scene, MISSING[index]).check()
        fix_radio(scene, FIX_RIGHT[index]).check()
        if index == 2:
            pyquest_page.evaluate("window.__pqSfx.length = 0")
        submit.click()
    expect(feedback).to_have_attribute("role", "status")
    expect(feedback).to_contain_text("三道坏问题都诊断对了")
    expect(scene.locator("[data-pq-explanation]")).to_be_visible()
    expect(scene.locator("[data-pq-explanation]")).to_contain_text("逐项对照三要素")
    expect(scene.locator(".pq-pd__done-item")).to_have_count(2)
    expect(scene.get_by_role("radio").and_(pyquest_page.locator(":enabled"))).to_have_count(0), "完成后选项锁定"
    expect(submit).to_have_count(0)
    expect(scene.get_by_role("button", name="下一场景", exact=True)).to_have_count(0), "诊断是提问工坊的最后一个场景"
    expect(scene.get_by_role("button", name="返回实验室", exact=True)).to_be_focused()
    assert coin_value(pyquest_page) == 50
    assert feedback_sfx(pyquest_page) == ["correct", "coin"]
    labs = archive_in_browser(pyquest_page)["labs"]["lab-m0"]
    assert labs["scenes"]["m0-prompt-diagnose"] == {"done": True, "attempts": 5}
    assert labs["rewarded"] == ["m0-prompt-diagnose"]
    assert "m0-prompt-diagnose" not in labs["drafts"], "完成后清草稿：再做一次从头开始"
    policy_free(scene.inner_text())

    # 再做一次：从第 1 题重新开始；一路答对 +0
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab = pyquest_page.get_by_role("region", name="提问工坊", exact=True)
    expect(lab.locator(".pq-lab__progress")).to_contain_text("1 / 2")
    lab.locator("[data-pq-scene='m0-prompt-diagnose']").get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name=DIAGNOSE[2], exact=True)
    expect(scene.locator("[data-pq-round-status]")).to_have_text("第 1 / 3 题")
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    for index in (0, 1, 2):
        elem_radio(scene, MISSING[index]).check()
        fix_radio(scene, FIX_RIGHT[index]).check()
        scene.get_by_role("button", name="提交诊断", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("三道坏问题都诊断对了")
    assert coin_value(pyquest_page) == 50, "重复完成不再发放"
    assert feedback_sfx(pyquest_page) == ["correct", "correct", "correct"], "两次中途 correct + 最终 correct，重复完成不再 coin"


# ---------------------------------------------------------------- ③ 人肉走一遍 ReAct：Thought → Action → Observation → Final Answer


REACT_RIGHT = [r"^Thought：需要先知道中国国土面积", r"^Thought：面积是 km²", r"^Thought：两个数相除就是答案", r"^不再调用工具 → Final Answer"]


def rx_radio(scene, pattern: str):
    return scene.get_by_role("radio", name=re.compile(pattern))


def test_react_walkthrough_walks_four_steps_and_guards_the_loop(pyquest_page: Page, pyquest_url: str) -> None:
    """W01–W08 通关档案进魔导工坊：循环状态可见（step 1 / 5、tool_calls、messages 只有任务）。
    过早 Final Answer → fail 点出「心算」；单位当错 → fail 点出公顷 ≠ km²；原地不动、不发金币。
    选对 → 代码执行工具、Observation 喂回 messages、step 前进；重复调用 → fail 点出重复调用检测与 max_steps。
    四轮走完 → 解析、+50、correct + coin；再做一次从 step 1 重新走，+0。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    pyquest_page.evaluate(SPY_SFX)
    assert coin_value(pyquest_page) == 1240
    scene = enter_scene(pyquest_page, "m5-react-walkthrough", *REACT)
    expect(scene.locator(".pq-lab-scene__brief")).to_contain_text("max_steps = 5")
    step = scene.locator("[data-pq-step]")
    expect(step).to_have_text("step 1 / 5")
    expect(scene.locator(".pq-rx__count")).to_contain_text("tool_calls: 0")
    expect(scene.locator(".pq-rx__count")).to_contain_text("messages: 1")
    expect(scene.locator(".pq-rx__tool-name")).to_have_text(["calculator", "search", "now"])
    expect(scene.locator("[data-pq-msg][data-pq-role='user']")).to_contain_text("960 万 km²")
    expect(scene.locator("[data-pq-msg]")).to_have_count(1)
    expect(scene.get_by_role("radio")).to_have_count(4)
    expect(scene.get_by_role("group", name=re.compile("^第 1 步"))).to_be_visible()
    submit = scene.get_by_role("button", name="执行这一步", exact=True)
    expect(submit).to_be_disabled(), "未选不得执行"
    draft0 = archive_in_browser(pyquest_page)["labs"]["lab-m5"]["drafts"]["m5-react-walkthrough"]
    assert draft0["turn"] == 0 and sorted(draft0["orders"][0]) == [0, 1, 2, 3] and draft0["selected"] is None

    # 过早 Final Answer：fail，循环原地不动
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    rx_radio(scene, r"^Final Answer：大约 96000 个").check()
    submit.click()
    feedback = scene.locator("[data-pq-feedback]")
    expect(feedback).to_have_attribute("role", "alert")
    expect(feedback).to_contain_text("心算")
    expect(scene.locator("[data-pq-hint]")).to_be_visible()
    expect(scene.locator("[data-pq-hint]")).to_contain_text("max_steps")
    assert feedback_sfx(pyquest_page) == ["wrong"]
    assert coin_value(pyquest_page) == 1240
    expect(step).to_have_text("step 1 / 5")
    expect(scene.locator("[data-pq-msg]")).to_have_count(1)
    assert archive_in_browser(pyquest_page)["labs"]["lab-m5"]["scenes"]["m5-react-walkthrough"] == {"done": False, "attempts": 1}

    # 单位当错：fail 点出公顷 ≠ km²
    rx_radio(scene, r"除以球场数").check()
    submit.click()
    expect(feedback).to_contain_text("公顷和 km² 不是同一个单位")
    assert archive_in_browser(pyquest_page)["labs"]["lab-m5"]["scenes"]["m5-react-walkthrough"]["attempts"] == 2

    # 选对：search 执行，Observation 喂回，step 2 / 5
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    rx_radio(scene, REACT_RIGHT[0]).check()
    submit.click()
    expect(step).to_have_text("step 2 / 5")
    expect(scene.locator(".pq-rx__count")).to_contain_text("tool_calls: 1")
    expect(scene.locator("[data-pq-msg][data-pq-role='assistant']")).to_contain_text('Action: search("中国国土面积")')
    expect(scene.locator("[data-pq-msg][data-pq-role='tool']")).to_contain_text("9600000 km²")
    expect(scene.locator("[data-pq-msg]")).to_have_count(3)
    expect(feedback).to_have_text("")
    expect(submit).to_be_disabled()
    assert feedback_sfx(pyquest_page) == ["correct"]
    assert coin_value(pyquest_page) == 1240, "场景未完成不发金币"
    assert archive_in_browser(pyquest_page)["labs"]["lab-m5"]["drafts"]["m5-react-walkthrough"]["turn"] == 1

    # 第 2 步重复调用：fail 点出重复调用检测（防护：max_steps）
    rx_radio(scene, r"再确认一次面积").check()
    submit.click()
    expect(feedback).to_have_attribute("role", "alert")
    expect(feedback).to_contain_text("重复调用检测")
    expect(scene.locator("[data-pq-hint]")).to_contain_text("重复调用检测")
    expect(step).to_have_text("step 2 / 5")
    # 选对：calculator 换算 → 1 km²；第 3 步相除 → 9600000
    for pattern, tool_calls, observation in ((REACT_RIGHT[1], 2, "1 km²"), (REACT_RIGHT[2], 3, "Observation: 9600000")):
        rx_radio(scene, pattern).check()
        submit.click()
        expect(step).to_have_text(f"step {tool_calls + 1} / 5")
        expect(scene.locator(".pq-rx__count")).to_contain_text(f"tool_calls: {tool_calls}")
        expect(scene.locator(f"[data-pq-msg][data-pq-role='tool']").nth(tool_calls - 1)).to_contain_text(observation)
    expect(scene.locator("[data-pq-msg]")).to_have_count(7)

    # 第 4 步：不再调用工具 → Final Answer → pass
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    rx_radio(scene, REACT_RIGHT[3]).check()
    submit.click()
    expect(feedback).to_have_attribute("role", "status")
    expect(feedback).to_contain_text("走完了")
    expect(scene.locator("[data-pq-msg][data-pq-role='assistant']").nth(3)).to_contain_text("Final Answer: 约 960 万个")
    expect(scene.locator("[data-pq-msg]")).to_have_count(8)
    expect(step).to_contain_text("完成")
    expect(scene.locator("[data-pq-explanation]")).to_be_visible()
    expect(scene.locator("[data-pq-explanation]")).to_contain_text("一个循环 + 工具字典 + Function Calling")
    expect(submit).to_have_count(0)
    expect(scene.get_by_role("button", name="下一场景", exact=True)).to_have_count(0), "魔导工坊目前只有这一个场景"
    assert coin_value(pyquest_page) == 1290, "1240 + 50"
    assert feedback_sfx(pyquest_page) == ["correct", "coin"]
    labs = archive_in_browser(pyquest_page)["labs"]["lab-m5"]
    assert labs["scenes"]["m5-react-walkthrough"] == {"done": True, "attempts": 7}
    assert labs["rewarded"] == ["m5-react-walkthrough"]
    assert "m5-react-walkthrough" not in labs["drafts"], "完成后清草稿：再做一次从头走"
    policy_free(scene.inner_text())

    # 再做一次：step 1 重新开始，一路选对 +0
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab = pyquest_page.get_by_role("region", name="魔导工坊", exact=True)
    expect(lab.locator(".pq-lab__progress")).to_contain_text("1 / 1")
    pyquest_page.evaluate("window.__pqSfx.length = 0")
    lab.locator("[data-pq-scene='m5-react-walkthrough']").get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name=REACT[2], exact=True)
    expect(scene.locator("[data-pq-step]")).to_have_text("step 1 / 5")
    for pattern in REACT_RIGHT:
        rx_radio(scene, pattern).check()
        scene.get_by_role("button", name="执行这一步", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("走完了")
    assert coin_value(pyquest_page) == 1290, "重复完成不再发放"
    assert feedback_sfx(pyquest_page) == ["correct", "correct", "correct", "correct"]


def test_react_draft_restores_turn_and_messages_after_reload(pyquest_page: Page, pyquest_url: str) -> None:
    """走完两轮后刷新：轮次（turn 2）、messages 回放、题序与种子都原样恢复，从第 3 步接着走。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    scene = enter_scene(pyquest_page, "m5-react-walkthrough", *REACT)
    submit = scene.get_by_role("button", name="执行这一步", exact=True)
    first_order = scene.locator("input[name='pq-rx-choice']").evaluate_all("nodes => nodes.map(n => n.getAttribute('data-pq-opt'))")
    for pattern in REACT_RIGHT[:2]:
        rx_radio(scene, pattern).check()
        submit.click()
    expect(scene.locator("[data-pq-step]")).to_have_text("step 3 / 5")
    seed = archive_in_browser(pyquest_page)["rngState"]

    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    continue_to_map(pyquest_page)
    scene = enter_scene(pyquest_page, "m5-react-walkthrough", *REACT)
    expect(scene.locator("[data-pq-step]")).to_have_text("step 3 / 5")
    expect(scene.locator("[data-pq-msg]")).to_have_count(5)
    expect(scene.locator("[data-pq-msg][data-pq-role='tool']").nth(1)).to_contain_text("1 km²")
    expect(scene.get_by_role("group", name=re.compile("^第 3 步"))).to_be_visible()
    assert archive_in_browser(pyquest_page)["rngState"] == seed, "刷新不重洗：第 3 轮的题序在进入该轮时就已洗出并记入草稿"
    assert archive_in_browser(pyquest_page)["labs"]["lab-m5"]["scenes"]["m5-react-walkthrough"] == {"done": False, "attempts": 2}

    # 刷新后再进：第 3 步的题序不再重洗
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    continue_to_map(pyquest_page)
    scene = enter_scene(pyquest_page, "m5-react-walkthrough", *REACT)
    assert archive_in_browser(pyquest_page)["rngState"] == seed, "已洗过的轮次不重洗"
    third_order = scene.locator("input[name='pq-rx-choice']").evaluate_all("nodes => nodes.map(n => n.getAttribute('data-pq-opt'))")
    assert sorted(third_order) == ["0", "1", "2", "3"], "题序是 0–3 的排列"
    for pattern in REACT_RIGHT[2:]:
        rx_radio(scene, pattern).check()
        scene.get_by_role("button", name="执行这一步", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("走完了")
    assert coin_value(pyquest_page) == 1290


# ---------------------------------------------------------------- 纯键盘完成


def active_matches(page: Page, selector: str) -> bool:
    return page.evaluate("sel => !!document.activeElement && document.activeElement.matches(sel)", selector)


def active_label_matches(page: Page, pattern: str) -> bool:
    return page.evaluate("re => !!document.activeElement && new RegExp(re).test(document.activeElement.parentElement.textContent)", pattern)


def press_until(page: Page, key: str, done, what: str, limit: int = 40) -> None:
    for _ in range(limit):
        if done():
            return
        page.keyboard.press(key)
    raise AssertionError(f"{key} 未能到达 {what}")


def tab_until(page: Page, selector: str, backwards: bool = False) -> None:
    press_until(page, "Shift+Tab" if backwards else "Tab", lambda: active_matches(page, selector), selector)


def arrow_until(page: Page, pattern: str, what: str) -> None:
    """方向键在 radio 组内移动并选中；若焦点本来就在目标上（未按方向键），原生 radio 只是聚焦未选中，按空格选中。"""
    press_until(page, "ArrowDown", lambda: active_label_matches(page, pattern), what)
    if not page.evaluate("document.activeElement.checked"):
        page.keyboard.press("Space")
    assert page.evaluate("document.activeElement.checked"), what


def expect_focus_ring(page: Page) -> None:
    assert page.evaluate("el => getComputedStyle(el).outlineWidth", page.evaluate_handle("document.activeElement")) == "3px", "可见 3px 焦点环"


def test_m0_scenes_complete_with_keyboard_only(pyquest_page: Page, pyquest_url: str) -> None:
    """全程只用键盘（Tab / Shift+Tab / 方向键 / Enter）：地图工具条 → 总览 → 提问工坊 → 拼装场景；
    方向键在零件库内移动、Enter 拿起、Shift+Tab 回到槽位的「放入」、Enter 放入，三次后 Tab 到「交给小蟒」→ 答对；
    焦点落在「下一场景」→ Enter 进诊断：radio 组内方向键选项、Enter 提交，三题到底。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-cleared.json"))
    wait_map_settled(pyquest_page)
    assert coin_value(pyquest_page) == 90
    tab_until(pyquest_page, "[data-pq-labs-entry]")
    expect_focus_ring(pyquest_page)
    pyquest_page.keyboard.press("Enter")
    expect(pyquest_page.get_by_role("region", name="实验室", exact=True)).to_be_visible()
    tab_until(pyquest_page, "[data-pq-lab='lab-m0'] button")
    pyquest_page.keyboard.press("Enter")
    tab_until(pyquest_page, "[data-pq-scene='m0-prompt-build'] button")
    pyquest_page.keyboard.press("Enter")
    scene = pyquest_page.get_by_role("region", name=BUILD[2], exact=True)
    expect(scene).to_be_visible()

    for card_id, key in (("c1", "context"), ("g1", "goal"), ("k1", "constraint")):
        tab_until(pyquest_page, ".pq-pw__card:not([hidden])")
        expect_focus_ring(pyquest_page)
        press_until(pyquest_page, "ArrowDown", lambda: page_eval_card(pyquest_page, card_id), f"零件 {card_id}")
        pyquest_page.keyboard.press("Enter")
        expect(pyquest_page.locator(f".pq-pw__card[data-pq-card='{card_id}']")).to_have_attribute("aria-pressed", "true")
        tab_until(pyquest_page, f"[data-pq-place='{key}']", backwards=True)
        pyquest_page.keyboard.press("Enter")
        expect(pyquest_page.locator(f"[data-pq-slot='{key}']")).to_have_attribute("data-pq-filled", "true")
        assert active_matches(pyquest_page, ".pq-pw__card:not([hidden])"), "放入后焦点交给零件库的下一张卡片"
    tab_until(pyquest_page, "button.pq-pw__submit")
    pyquest_page.keyboard.press("Enter")
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("拼好了")
    assert coin_value(pyquest_page) == 140
    next_btn = scene.get_by_role("button", name="下一场景", exact=True)
    expect(next_btn).to_be_focused()
    pyquest_page.keyboard.press("Enter")
    scene = pyquest_page.get_by_role("region", name=DIAGNOSE[2], exact=True)
    expect(scene).to_be_visible()
    for index, (missing, fix) in enumerate(zip(MISSING, FIX_RIGHT)):
        tab_until(pyquest_page, f"input[name='pq-pd-elem-{index}']")
        expect_focus_ring(pyquest_page)
        arrow_until(pyquest_page, f"^{missing}$", f"要素 {missing}")
        tab_until(pyquest_page, f"input[name='pq-pd-fix-{index}']")
        arrow_until(pyquest_page, fix, f"修法 {fix}")
        tab_until(pyquest_page, "button[type='submit']")
        pyquest_page.keyboard.press("Enter")
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("三道坏问题都诊断对了")
    assert coin_value(pyquest_page) == 190
    expect(scene.get_by_role("button", name="返回实验室", exact=True)).to_be_focused()


def page_eval_card(page: Page, card_id: str) -> bool:
    return page.evaluate("id => document.activeElement && document.activeElement.getAttribute('data-pq-card') === id", card_id)


def test_react_scene_completes_with_keyboard_only(pyquest_page: Page, pyquest_url: str) -> None:
    """键盘走完 ReAct 四轮：Tab 到选项组，方向键到正确的下一步，Tab 到「执行这一步」Enter；
    每轮前进后焦点交给新一轮的第一个选项。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    wait_map_settled(pyquest_page)
    tab_until(pyquest_page, "[data-pq-labs-entry]")
    pyquest_page.keyboard.press("Enter")
    tab_until(pyquest_page, "[data-pq-lab='lab-m5'] button")
    pyquest_page.keyboard.press("Enter")
    tab_until(pyquest_page, "[data-pq-scene='m5-react-walkthrough'] button")
    pyquest_page.keyboard.press("Enter")
    scene = pyquest_page.get_by_role("region", name=REACT[2], exact=True)
    expect(scene).to_be_visible()
    for step, pattern in enumerate(REACT_RIGHT, start=1):
        if step == 1:
            tab_until(pyquest_page, "input[name='pq-rx-choice']")
        assert active_matches(pyquest_page, "input[name='pq-rx-choice']"), "新一轮焦点在第一个选项上"
        expect_focus_ring(pyquest_page)
        arrow_until(pyquest_page, pattern, f"第 {step} 步的正确下一步")
        tab_until(pyquest_page, "button[type='submit']")
        pyquest_page.keyboard.press("Enter")
        expect(scene.locator("[data-pq-step]")).to_contain_text(f"step {min(step + 1, 4)} / 5")
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("走完了")
    assert coin_value(pyquest_page) == 1290
    expect(scene.get_by_role("button", name="返回实验室", exact=True)).to_be_focused()


# ---------------------------------------------------------------- 窄屏 390×844


def no_horizontal_overflow(page: Page) -> int:
    page_width = page.evaluate("document.documentElement.clientWidth")
    assert page.evaluate("document.documentElement.scrollWidth") <= page_width, "文档无横向溢出"
    host = page.locator(f"{GAME} [data-pq-screen]")
    assert host.evaluate("el => el.scrollWidth") <= host.evaluate("el => el.clientWidth") + 0.5, "屏幕宿主不横向滚动"
    return page_width


def within_page(box: dict, page_width: int, what: str) -> None:
    assert box and box["x"] >= -0.5 and box["x"] + box["width"] <= page_width + 0.5, f"{what} 不横向溢出：{box}"


def test_narrow_viewport_three_scenes_stack_vertically_and_stay_operable(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：三个场景的操作区纵向排列、可滚动；槽位 / 引文 / messages 都在视口宽度内；
    无横向溢出；每个场景都能答错一次（alert）再答对（拼装 pass、诊断前进、ReAct 前进）。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    open_hub(pyquest_page)
    page_width = no_horizontal_overflow(pyquest_page)

    # ① 拼装：槽位纵向堆叠，零件库单列
    scene = enter_scene(pyquest_page, "m0-prompt-build", *BUILD, from_hub=True)
    page_width = no_horizontal_overflow(pyquest_page)
    boxes = [slot(scene, key).bounding_box() for key in SLOT_NAME]
    for key, box in zip(SLOT_NAME, boxes):
        within_page(box, page_width, f"槽位 {key}")
    assert boxes[0]["y"] < boxes[1]["y"] < boxes[2]["y"], "三个槽位上下排列"
    cards = scene.locator(".pq-pw__card:not([hidden])")
    first_two = [cards.nth(i).bounding_box() for i in range(2)]
    assert abs(first_two[0]["x"] - first_two[1]["x"]) < 1 and first_two[1]["y"] > first_two[0]["y"], "零件库单列"
    within_page(scene.locator("[data-pq-preview]").bounding_box(), page_width, "问题预览")
    bin_card(scene, "c2").click()
    scene.locator("[data-pq-place='context']").click()
    scene.get_by_role("button", name="交给小蟒", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_have_attribute("role", "alert")
    scene.locator("[data-pq-slot='context'] [data-pq-return]").click()
    for card_id, key in (("c1", "context"), ("g1", "goal"), ("k1", "constraint")):
        bin_card(scene, card_id).click()
        scene.locator("[data-pq-place='" + key + "']").click()
    scene.get_by_role("button", name="交给小蟒", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("拼好了")
    assert coin_value(pyquest_page) == 1290
    policy_free(scene.inner_text())

    # ② 诊断：坏问题引文在视口内，两问可答
    scene.get_by_role("button", name="下一场景", exact=True).click()
    scene = pyquest_page.get_by_role("region", name=DIAGNOSE[2], exact=True)
    page_width = no_horizontal_overflow(pyquest_page)
    within_page(scene.locator(".pq-pd__quote").bounding_box(), page_width, "坏问题引文")
    elem_radio(scene, "具体目标").check()
    fix_radio(scene, FIX_RIGHT[0]).check()
    scene.get_by_role("button", name="提交诊断", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_have_attribute("role", "alert")
    elem_radio(scene, "上下文").check()
    scene.get_by_role("button", name="提交诊断", exact=True).click()
    expect(scene.locator("[data-pq-round-status]")).to_have_text("第 2 / 3 题")
    assert coin_value(pyquest_page) == 1290, "诊断未完成不发金币"

    # ③ ReAct：工具字典与 messages 在视口内，选错一次再选对
    scene.get_by_role("button", name="返回实验室", exact=True).click()
    pyquest_page.get_by_role("region", name="提问工坊", exact=True).get_by_role("button", name="实验室总览", exact=True).click()
    scene = enter_scene(pyquest_page, "m5-react-walkthrough", *REACT, from_hub=True)
    page_width = no_horizontal_overflow(pyquest_page)
    within_page(scene.locator(".pq-rx__tools").bounding_box(), page_width, "工具字典")
    within_page(scene.locator("[data-pq-messages]").bounding_box(), page_width, "messages")
    within_page(scene.locator(".pq-rx__step").bounding_box(), page_width, "step 计数")
    rx_radio(scene, r"^Final Answer：大约 96000 个").check()
    scene.get_by_role("button", name="执行这一步", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_have_attribute("role", "alert")
    rx_radio(scene, REACT_RIGHT[0]).check()
    scene.get_by_role("button", name="执行这一步", exact=True).click()
    expect(scene.locator("[data-pq-step]")).to_have_text("step 2 / 5")
    assert coin_value(pyquest_page) == 1290
