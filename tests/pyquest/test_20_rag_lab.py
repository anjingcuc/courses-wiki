"""T20 · 收口补缺 ①：GDD §11 M5 魔导工坊的「RAG 检索台」包装场景。

集成分支上 PyQuestLabs 的 lab-m5 只有人肉 ReAct 一个场景，PyQuestAchievements 的 `rag-handmade`
（手搓 RAG）一直在殿堂里显示「即将开放」。本文件钉住：场景 `m5-rag-retrieval` 按包装场景契约注册
（演示 + 1 道四选一验证题 + 解析；#74 起演示改为原生演示 rag-retrieval，kind=native，不再嵌 rag.html 的 iframe），
验证题答对才算完成、首次 +50、重复 0；完成后 `rag-handmade` 由状态推导解锁并可在荣耀殿堂领取一次。
原生演示本身的交互（提问 / top-k / RAG 开关）由 test_27_native_rag.py 覆盖。

接缝（seam 1）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动实验室总览 / 场景 / 殿堂；
PyQuestLabs 注册表与 PyQuestAchievements.evaluate 是工单明文公开给 #59 的接口。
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
SCENE_ID = "m5-rag-retrieval"
SCENE_TITLE = "RAG 检索台"
LAB = ("lab-m5", "魔导工坊")
FORBIDDEN = ("成绩构成", "评分比例", "考核方式")

# 验证题的两个选项开头（选项顺序由档案种子洗出，按文本选）
WRONG = re.compile(r"^照常走完切分")
RIGHT = re.compile(r"^跳过检索与拼接")


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.locator(f"{GAME} .pq-titlebar")).to_be_visible()


def load_fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def import_fixture_and_continue(page: Page, pyquest_url: str, archive: dict) -> None:
    open_game(page, pyquest_url)
    page.get_by_role("button", name="冒险档案", exact=True).click()
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files(
        {"name": "archive.json", "mimeType": "application/json", "buffer": json.dumps(archive).encode("utf-8")}
    )
    page.get_by_role("dialog", name="导入冒险档案", exact=True).get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(page.get_by_role("region", name="冒险档案", exact=True).get_by_role("status")).to_contain_text("导入完成")
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续游戏", exact=True).click()
    expect(page.get_by_role("region", name="地图", exact=True)).to_be_visible()


def coin_value(page: Page) -> int:
    return int(page.locator(f"{GAME} [data-pq-coin-value]").inner_text())


def archive_in_browser(page: Page) -> dict:
    return json.loads(page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY))


def enter_rag_scene(page: Page):
    page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="实验室", exact=True).click()
    page.get_by_role("region", name="实验室", exact=True).get_by_role("button", name="进入" + LAB[1], exact=True).click()
    lab = page.get_by_role("region", name=LAB[1], exact=True)
    expect(lab).to_be_visible()
    lab.locator(f"[data-pq-scene='{SCENE_ID}']").get_by_role("button", name=re.compile(r"^(开始|继续|再做一次)$")).click()
    scene = page.get_by_role("region", name=SCENE_TITLE, exact=True)
    expect(scene).to_be_visible()
    return scene


def rag_handmade(page: Page, rag_done: bool) -> dict:
    """只给推导用的一小块档案：lab-m5 里 RAG 场景是否完成 → evaluate 对 rag-handmade 的结论与进度。"""
    labs = {"lab-m5": {"scenes": {SCENE_ID: {"done": rag_done, "attempts": 1 if rag_done else 0}},
                       "rewarded": [SCENE_ID] if rag_done else [], "drafts": {}}}
    return page.evaluate(
        "a => { const r = PyQuestAchievements.evaluate(a); return { unlocked: r.ids.includes('rag-handmade'), progress: r.progress['rag-handmade'] }; }",
        {"labs": labs},
    )


def test_rag_scene_is_registered_as_a_wrapped_scene_and_drives_rag_handmade(pyquest_page: Page, pyquest_url: str) -> None:
    """注册契约：lab-m5 追加 m5-rag-retrieval「RAG 检索台」，kind=native（#74：原生演示承载的包装场景），
    简报点名任务（切分→向量化→检索→拼接→生成；调 top-k；关掉 RAG 看幻觉），带验证题解析与草稿校验；
    rag-handmade 随这一场景的完成状态推导（未完成显示 0 / 1，不再是「即将开放」）。"""
    open_game(pyquest_page, pyquest_url)
    contract = pyquest_page.evaluate(
        """id => { const lab = PyQuestLabs.byId('lab-m5'); const s = lab.scenes.find(x => x.id === id);
                   return s && { id: s.id, title: s.title, kind: s.kind, brief: s.brief, hint: s.hint, explanation: s.explanation,
                                 validateDraft: typeof s.validateDraft, showScene: typeof s.showScene }; }""",
        SCENE_ID,
    )
    assert contract is not None, "lab-m5 必须注册 m5-rag-retrieval（GDD §11：RAG 检索台）"
    assert contract["id"] == SCENE_ID and contract["title"] == SCENE_TITLE
    assert contract["kind"] == "native", "原生演示承载的包装场景（#74），不再是 iframe 包装"
    assert pyquest_page.evaluate("() => PyQuestNative.has('rag-retrieval')"), "场景引用的原生演示已注册"
    for token in ("切分", "向量化", "检索", "拼接", "生成", "top-k", "RAG", "幻觉"):
        assert token in contract["brief"], f"简报要点到任务：{token}"
    assert contract["explanation"], "验证题带解析"
    assert contract["validateDraft"] == "function" and contract["showScene"] == "function"
    for text in (contract["brief"], contract["hint"], contract["explanation"]):
        assert not [word for word in FORBIDDEN if word in text], "页面文案不写成绩构成 / 评分比例 / 考核方式"

    assert rag_handmade(pyquest_page, False) == {"unlocked": False, "progress": {"done": 0, "total": 1}}
    assert rag_handmade(pyquest_page, True) == {"unlocked": True, "progress": {"done": 1, "total": 1}}


def test_rag_scene_needs_the_right_answer_pays_fifty_once_and_resolves_rag_handmade(pyquest_page: Page, pyquest_url: str) -> None:
    """W01–W08 通关档案进魔导工坊：RAG 检索台 = 简报 + 原生演示（操作区，无 iframe）+ 四选一验证题。答错只给反馈、不发金币；
    答对才完成、解析展开、+50 且只发一次；重做 +0。完成后 rag-handmade 解锁，殿堂里可领取 50 金币一次。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    assert coin_value(pyquest_page) == 1240
    assert "rag-handmade" not in pyquest_page.evaluate("PyQuestAchievements.unlocked(PyQuestGame.active.state)")

    scene = enter_rag_scene(pyquest_page)
    expect(scene).to_have_attribute("data-pq-scene-id", SCENE_ID)
    expect(scene.locator(".pq-lab-scene__brief")).to_contain_text("top-k")
    expect(scene.locator("iframe")).to_have_count(0), "原生演示：场景里没有 iframe"
    demo = scene.locator("[data-pq-challenge] [data-pq-native='rag-retrieval']")
    expect(demo).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    assert "RAG" in (demo.locator(".pq-native__title").inner_text()), "演示容器有可读标题"
    radios = scene.get_by_role("radio")
    expect(radios).to_have_count(4)
    expect(radios.first).to_have_attribute("name", "pq-lab-opt-" + SCENE_ID)
    submit = pyquest_page.get_by_role("button", name="提交", exact=True)
    expect(submit).to_be_disabled(), "未选不得提交"

    scene.get_by_role("radio", name=WRONG).check()
    submit.click()
    feedback = scene.locator("[data-pq-feedback]")
    expect(feedback).to_have_attribute("role", "alert")
    assert coin_value(pyquest_page) == 1240, "答错不发金币"
    expect(scene.locator("[data-pq-explanation]")).to_be_hidden()

    scene.get_by_role("radio", name=RIGHT).check()
    submit.click()
    expect(feedback).to_have_attribute("role", "status")
    expect(feedback).to_contain_text("回答正确")
    expect(scene.locator("[data-pq-explanation]")).to_contain_text("有据可依")
    expect(submit).to_have_count(0)
    assert coin_value(pyquest_page) == 1290, "1240 + 50"
    labs = archive_in_browser(pyquest_page)["labs"]["lab-m5"]
    assert labs["scenes"][SCENE_ID] == {"done": True, "attempts": 2}
    assert labs["rewarded"] == [SCENE_ID]
    assert labs["drafts"][SCENE_ID]["selected"] == 1
    unlocked = pyquest_page.evaluate("PyQuestAchievements.unlocked(PyQuestGame.active.state)")
    assert "rag-handmade" in unlocked and "first-lab" in unlocked

    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab = pyquest_page.get_by_role("region", name=LAB[1], exact=True)
    expect(lab.locator(".pq-lab__progress")).to_contain_text("1 / 2")
    lab.locator(f"[data-pq-scene='{SCENE_ID}']").get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name=SCENE_TITLE, exact=True)
    scene.get_by_role("radio", name=RIGHT).check()
    pyquest_page.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("回答正确")
    assert coin_value(pyquest_page) == 1290, "重复完成不再发放"

    scene.get_by_role("button", name="返回实验室", exact=True).click()
    lab.get_by_role("button", name="返回地图", exact=True).click()
    pyquest_page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="荣耀殿堂", exact=True).click()
    item = pyquest_page.get_by_role("region", name="荣耀殿堂", exact=True).locator(f"[data-pq-ach='rag-handmade']")
    expect(item).to_have_attribute("data-pq-state", "unlocked")
    expect(item.locator(".pq-hall__name")).to_have_text("手搓 RAG")
    item.get_by_role("button", name="领取 50 金币", exact=True).click()
    assert coin_value(pyquest_page) == 1340
    expect(item).to_have_attribute("data-pq-state", "claimed")
    assert "rag-handmade" in archive_in_browser(pyquest_page)["achievements"]["claimed"]
