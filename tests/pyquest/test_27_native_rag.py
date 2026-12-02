"""T27 · 原生演示：RAG 检索台（#74，GDD §7「原生演示」）

把 docs/python/demos/rag.html 的全部教学交互在《蟒蛇远征》内重制（不含 iframe，不改原件）：
切分→向量化→检索→拼接→生成的七段流水线、top-k 滑块、RAG 开关（关 → 幻觉回答）、语义向量空间 canvas、
预设问题芯片与回答面板。课程旅程 W10 的 demo 节拍与实验室 lab-m5 的 m5-rag-retrieval 场景都挂同一份注册。

接缝（seam，与 #74 工单一致）
  seam 1（浏览器）：课程旅程 W10 的 demo 节拍带 native=rag-retrieval → div.pq-native[data-pq-native=rag-retrieval]
                    内无 iframe；提问 / top-k / RAG 开关驱动玩家可见状态（流水线阶段、命中高亮、Prompt 资料块、
                    回答与引用），全部控件键盘可操作，390px 无横向溢出
  seam 2（浏览器）：实验室场景 m5-rag-retrieval 在操作区挂同一原生演示；验证题与奖励逻辑不变（答对 +50 仅一次）
  seam 3（纯数据）：schema.validate_journey —— demo 节拍带 native 时按 NATIVE_SOURCE 映射满足「课件嵌入演示
                    必须由 demo 节拍承接」的规则
  保真：原件在第二个页面里被驱动到同一状态（同问题、同 top-k、同开关），与原生演示并列截图到
        test-results/screenshots/native/

原生演示的 DOM 契约（div.pq-rag[data-pq-rag]，只依赖 data-pq-* 与可见文本）
  data-pq-rag-state=idle|running|done   data-pq-rag-mode=rag|hallu（RAG 开关）   data-pq-rag-topk=<n>
  input[data-pq-rag-question]            问题输入框
  button[data-pq-rag-chip]               预设问题芯片（文本 = 问题）
  button[data-pq-rag-switch][role=switch][aria-checked]   RAG 开关；文案「RAG 开启」/「RAG 关闭（纯大模型）」
  button[data-pq-rag-ask]                「提问 →」（表单提交）
  li[data-pq-rag-stage=0..6][data-pq-on=true|false]        流水线阶段
  canvas[data-pq-rag-canvas][data-pq-rag-hits="<id> <id>"]  语义向量空间；命中块 id 按相近程度排序
  input[data-pq-rag-topk]（range 1–4）   em[data-pq-rag-topk-label]「top-k = n」
  div[data-pq-rag-docs]                  知识库文档芯片（切分后隔三项虚线）
  pre[data-pq-rag-prompt] > [data-pq-rag-chunk=<id>]         组装出的 Prompt 的资料块
  div[data-pq-rag-answer][data-pq-rag-answer-mode=none|rag|hallu] > span[data-pq-rag-cite=<id>]   回答与引用芯片
  p[data-pq-rag-caption][role=status]    每个阶段一句说明
"""

from __future__ import annotations

import base64
import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import Locator, Page, expect

from schema import validate_journey  # type: ignore[import-not-found]
from test_20_rag_lab import RIGHT, WRONG, enter_rag_scene, import_fixture_and_continue, load_fixture  # noqa: I001 - 同目录模块
from test_23_skin import GAME, enter_map, journey, open_journey  # noqa: I001 - 同目录模块


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = Path(__file__).parent / "fixtures"
GAME_DIR = ROOT / "docs" / "pyquest" / "game"
DOCS_ROOT = ROOT / "docs"
SHOTS = ROOT / "test-results" / "screenshots" / "native"

NATIVE = "rag-retrieval"
WEEK = "w10"
BEAT = "w10-b08"
BEAT_INDEX = 7
SCENE_ID = "m5-rag-retrieval"
SCENE_TITLE = "RAG 检索台"
LAB = ("lab-m5", "魔导工坊")
FORBIDDEN = ("成绩构成", "评分比例", "考核方式")
ARCHIVE_KEY = "pyquest:archive:v1"

QUESTION = "RAG 是什么原理？"  # 预设芯片之一：命中的资料块（原件语料，按原件的打分规则）
STAGES = ["知识库", "切分", "向量化", "提问", "检索", "组装", "生成"]
ROOT_SEL = f"{GAME} [data-pq-beat='{BEAT}'] [data-pq-rag]"  # 旅程里那一拍的原生演示根节点


# ---------------------------------------------------------------- 驱动小工具


def coin_value(page: Page) -> int:
    return int(page.locator(f"{GAME} [data-pq-coin-value]").inner_text())


def open_rag_beat(page: Page, pyquest_url: str) -> Locator:
    """W01–W13 通关档案 → W10 课程旅程 → 第 8 拍（原生 RAG 检索台）；返回 div.pq-native[data-pq-native=rag-retrieval]。"""
    enter_map(page, pyquest_url, "archive-w01-w13-done.json")
    region = open_journey(page, WEEK)
    region.locator("[data-pq-journey-tick]").nth(BEAT_INDEX).click()
    article = region.locator(f"[data-pq-beat='{BEAT}']")
    expect(article).to_have_attribute("data-pq-beat-kind", "demo")
    host = article.locator(f"[data-pq-native='{NATIVE}']")
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    return host


def rag_root(page: Page, host: Locator) -> Locator:
    return host.locator("[data-pq-rag]")


def ask(root: Locator, question: str | None = None, timeout: int = 15_000) -> None:
    """填问题并点「提问 →」，等流水线走到最后一个阶段（生成）。"""
    if question is not None:
        root.locator("[data-pq-rag-question]").fill(question)
    root.locator("[data-pq-rag-ask]").click()
    expect(root).to_have_attribute("data-pq-rag-state", "done", timeout=timeout)


def wait_caption(page: Page, text: str, root_sel: str = ROOT_SEL) -> None:
    """等说明行经过某段（阶段节奏 0.9–1.1 s 一换，只有跑的过程中才看得见）。"""
    page.wait_for_function(
        "([sel, t]) => (document.querySelector(sel + ' [data-pq-rag-caption]')?.textContent || '').includes(t)",
        arg=[root_sel, text],
        timeout=10_000,
    )


def lit_stages(root: Locator) -> list[int]:
    return root.locator("[data-pq-rag-stage][data-pq-on='true']").evaluate_all("els => els.map(e => Number(e.dataset.pqRagStage))")


def hits(root: Locator) -> list[int]:
    raw = root.locator("[data-pq-rag-canvas]").get_attribute("data-pq-rag-hits") or ""
    return [int(x) for x in raw.split()]


def prompt_chunks(root: Locator) -> list[int]:
    return root.locator("[data-pq-rag-prompt] [data-pq-rag-chunk]").evaluate_all("els => els.map(e => Number(e.dataset.pqRagChunk))")


def cites(root: Locator) -> list[int]:
    return root.locator("[data-pq-rag-cite]").evaluate_all("els => els.map(e => Number(e.dataset.pqRagCite))")


def set_topk(page: Page, root: Locator, value: int) -> None:
    """键盘调 top-k：先把滑块滚进视野（旅程底部的翻拍栏盖住视口下沿），再 Home / →。"""
    slider = root.locator("[data-pq-rag-topk]")
    slider.scroll_into_view_if_needed()
    slider.focus()
    page.keyboard.press("Home")
    for _ in range(value - 1):
        page.keyboard.press("ArrowRight")


def shot(page: Page, target: Locator, name: str) -> None:
    SHOTS.mkdir(parents=True, exist_ok=True)
    target.screenshot(path=str(SHOTS / f"{name}.png"))


# ---------------------------------------------------------------- seam 3：内容校验器


def test_schema_native_beat_satisfies_the_deck_demo_rule_through_native_source() -> None:
    """demo 节拍带 native=rag-retrieval（NATIVE_SOURCE 映射到 rag.html）即承接了课件里嵌入的 rag.html；
    未映射的原生 id 不算承接——课件嵌了演示却没有指向它的 demo 节拍（src 或已登记的 native）时报错。"""
    data = json.loads(json.dumps(journey(WEEK)))
    beat = next(b for b in data["beats"] if b["id"] == BEAT)
    assert beat["native"] == NATIVE and "src" not in beat, "W10 的 RAG 演示节拍改为原生演示"
    assert not validate_journey(data, docs_root=DOCS_ROOT), validate_journey(data, docs_root=DOCS_ROOT)

    unmapped = json.loads(json.dumps(data))
    unmapped["beats"][BEAT_INDEX] = {**unmapped["beats"][BEAT_INDEX], "native": "native-example"}
    errors = validate_journey(unmapped, docs_root=DOCS_ROOT)
    assert errors and any("/python/demos/rag.html" in e and "demo 节拍" in e for e in errors), errors

    unknown_native_id = json.loads(json.dumps(data))
    unknown_native_id["beats"][BEAT_INDEX] = {**unknown_native_id["beats"][BEAT_INDEX], "native": "RAG"}
    assert any("必须是原生演示 id" in e for e in validate_journey(unknown_native_id))


def test_w10_journey_keeps_the_beat_count_title_and_hint() -> None:
    """只改 RAG 节拍的承载方式：id / 标题 / 提示保留、src 换成 native，节拍数不变；文案不写评分政策。"""
    data = json.loads((GAME_DIR / f"{WEEK}.journey.json").read_text(encoding="utf-8"))
    beat = next(b for b in data["beats"] if b["id"] == BEAT)
    assert len(data["beats"]) == 13
    assert beat["kind"] == "demo" and beat["native"] == NATIVE
    assert beat["title"] == "交互模拟：RAG 检索增强生成" and beat["hint"]
    text = json.dumps(data, ensure_ascii=False)
    assert not [word for word in FORBIDDEN if word in text], "页面文案不写成绩构成 / 评分比例 / 考核方式"


# ---------------------------------------------------------------- seam 1：课程旅程里的原生演示


def test_journey_renders_the_rag_demo_natively_without_iframe(pyquest_page: Page, pyquest_url: str) -> None:
    """W10 第 8 拍：容器 div.pq-native[data-pq-native=rag-retrieval] 就绪，节拍里没有 iframe；
    原生演示带全部控件（问题输入 / 预设芯片 / RAG 开关 / 提问 / 七段流水线 / 向量空间 canvas / top-k 滑块 /
    Prompt 面板 / 说明行），初始 idle：没有阶段亮起、top-k = 3、RAG 开启、没有命中；全程不发金币。"""
    host = open_rag_beat(pyquest_page, pyquest_url)
    article = pyquest_page.locator(f"[data-pq-beat='{BEAT}']")
    expect(article.locator("iframe")).to_have_count(0), "原生演示不含 iframe"
    expect(host.locator(".pq-native__bar .pq-native__title")).to_have_text("交互模拟：RAG 检索增强生成")
    assert host.evaluate("el => getComputedStyle(el).getPropertyValue('--pq-accent').trim()") == "#19b3b3", "魔导塔地区色"
    root = rag_root(pyquest_page, host)
    expect(root).to_have_attribute("data-pq-rag-state", "idle")
    expect(root).to_have_attribute("data-pq-rag-mode", "rag")
    expect(root).to_have_attribute("data-pq-rag-topk", "3")

    expect(root.locator("[data-pq-rag-question]")).to_have_value(QUESTION)
    chips = root.locator("[data-pq-rag-chip]")
    expect(chips).to_have_count(4)
    assert QUESTION in chips.all_text_contents(), "预设芯片用旅程里的 FAQ 式问题"
    switch = root.locator("[data-pq-rag-switch]")
    expect(switch).to_have_attribute("role", "switch")
    expect(switch).to_have_attribute("aria-checked", "true")
    expect(switch).to_contain_text("RAG 开启")
    expect(root.locator("[data-pq-rag-ask]")).to_have_text("提问 →")
    stages = root.locator("[data-pq-rag-stage]")
    expect(stages).to_have_count(7)
    # 阶段名前的序号徽章（0–6）与说明里的「阶段 n」对应
    assert [s.lstrip("0123456789") for s in stages.locator(".pq-rag__stage-name").all_text_contents()] == STAGES, "七段流水线沿用原件的阶段名"
    assert lit_stages(root) == [], "初始没有阶段亮起"
    expect(root.locator("[data-pq-rag-canvas]")).to_be_visible()
    assert hits(root) == []
    expect(root.locator("[data-pq-rag-topk]")).to_have_value("3")
    expect(root.locator("[data-pq-rag-topk-label]")).to_have_text("top-k = 3")
    expect(root.locator("[data-pq-rag-prompt]")).to_contain_text("点击「提问」开始")
    expect(root.locator("[data-pq-rag-answer]")).to_have_attribute("data-pq-rag-answer-mode", "none")
    caption = root.locator("[data-pq-rag-caption]")
    expect(caption).to_have_attribute("role", "status")
    expect(caption).to_contain_text("操作说明")
    assert not [w for w in FORBIDDEN if w in root.inner_text()], "原生演示文案不写评分政策"
    assert int(pyquest_page.locator(f"{GAME} [data-pq-coin-value]").inner_text()) > 0  # 档案金币原样
    assert coin_value(pyquest_page) == json.loads((FIXTURES / "archive-w01-w13-done.json").read_text(encoding="utf-8"))["coins"]


def test_asking_lights_the_pipeline_in_order_and_annotates_the_canvas(pyquest_page: Page, pyquest_url: str) -> None:
    """点「提问 →」：七个阶段按原件节奏逐个亮起（提问后 3.5 s 内检索、组装尚未亮起），每亮一段说明行跟着换；
    走完后全部亮起、状态 done，向量空间标出命中的块。期望值由原件语料与打分规则手算：
    「RAG 是什么原理？」命中 #5 RAG.md 的关键词（rag / 是什么 / 原理），问题点落在它右下，最近的 3 块是 #5 #6 #7。"""
    root = rag_root(pyquest_page, open_rag_beat(pyquest_page, pyquest_url))
    root.locator("[data-pq-rag-ask]").click()
    expect(root).to_have_attribute("data-pq-rag-state", "running")
    expect(root.locator("[data-pq-rag-stage='0']")).to_have_attribute("data-pq-on", "true")
    expect(root.locator("[data-pq-rag-caption]")).to_contain_text("阶段 0 · 知识库")
    expect(root.locator("[data-pq-rag-caption]")).to_contain_text("墨色点")
    pyquest_page.wait_for_function(
        "sel => { const r = document.querySelector(sel); return !!r && r.querySelector('[data-pq-rag-stage=\"3\"]').dataset.pqOn === 'true'"
        " && r.querySelector('[data-pq-rag-stage=\"4\"]').dataset.pqOn !== 'true'; }",
        arg=f"{GAME} [data-pq-beat='{BEAT}'] [data-pq-rag]",
        timeout=10_000,
    )
    assert lit_stages(root) == [0, 1, 2, 3], "提问阶段亮起时检索还没亮：沿用原件的节奏"
    expect(root.locator("[data-pq-rag-caption]")).to_contain_text("阶段 3 · 提问：「" + QUESTION + "」")
    assert hits(root) == [], "检索阶段之前没有命中"

    ask(root)  # 已在跑：只等它走完
    assert lit_stages(root) == [0, 1, 2, 3, 4, 5, 6], "RAG 开启：七段全部亮起"
    expect(root.locator("[data-pq-rag-stage='6']")).to_have_attribute("aria-current", "step")
    expect(root.locator("[data-pq-rag-caption]")).to_contain_text("阶段 6 · 生成")
    assert hits(root) == [5, 6, 7], "top-3 = 离问题最近的 3 块（按相近程度排序）"
    canvas_label = root.locator("[data-pq-rag-canvas]").get_attribute("aria-label")
    assert canvas_label and "#5 #6 #7" in canvas_label, canvas_label
    docs = root.locator("[data-pq-rag-docs] .pq-rag__doc")
    expect(docs).to_have_count(8)
    expect(docs.nth(2)).to_have_class(re.compile(r"\bis-cut\b")), "切分：隔三项虚线"
    expect(docs.nth(0)).not_to_have_class(re.compile(r"\bis-cut\b"))
    shot(pyquest_page, root, "rag-journey-w10-asked")


def test_topk_slider_changes_the_highlighted_hits_and_the_prompt_chunks(pyquest_page: Page, pyquest_url: str) -> None:
    """拖 top-k 滑块（键盘：Home / →）再提问：命中的块数、Prompt 里拼进去的资料块与引用随之变化；
    Prompt 的形状沿用原件（system 指令 + 资料 + user 问题）。"""
    root = rag_root(pyquest_page, open_rag_beat(pyquest_page, pyquest_url))
    ask(root)
    assert hits(root) == [5, 6, 7] and prompt_chunks(root) == [5, 6, 7]
    prompt = root.locator("[data-pq-rag-prompt]")
    expect(prompt).to_contain_text("system: 你是课程助教，仅依据以下资料回答，标注引用编号。")
    expect(prompt).to_contain_text("资料：")
    expect(prompt).to_contain_text("user: " + QUESTION)
    expect(prompt.locator("[data-pq-rag-chunk='5']")).to_contain_text("RAG = Retrieval-Augmented Generation")

    set_topk(pyquest_page, root, 1)
    expect(root).to_have_attribute("data-pq-rag-topk", "1")
    expect(root.locator("[data-pq-rag-topk-label]")).to_have_text("top-k = 1")
    root.locator("[data-pq-rag-ask]").click()
    wait_caption(pyquest_page, "阶段 4 · 检索 top-1：离问题向量最近的 1 个块被选中（金色）：#5")
    expect(root).to_have_attribute("data-pq-rag-state", "done", timeout=15_000)
    assert hits(root) == [5] and prompt_chunks(root) == [5], "top-1 只留最相近的一块"

    set_topk(pyquest_page, root, 4)
    ask(root)
    assert hits(root) == [5, 6, 7, 2] and prompt_chunks(root) == [5, 6, 7, 2], "top-4 多拼一块"
    shot(pyquest_page, root, "rag-journey-w10-topk4")


def test_rag_switch_off_shows_the_hallucination_and_on_shows_a_grounded_answer_with_citations(pyquest_page: Page, pyquest_url: str) -> None:
    """RAG 开关关掉再提问：检索与组装两段不亮、向量空间没有命中、Prompt 为空，回答是模型编出来的（幻觉警示）；
    开回去再提问：有据回答、引用芯片 = 命中的块、来源脚注列出文档。两个回答都保留原件的「编得具体」与「有据可依」对比。"""
    root = rag_root(pyquest_page, open_rag_beat(pyquest_page, pyquest_url))
    switch = root.locator("[data-pq-rag-switch]")
    switch.click()
    expect(switch).to_have_attribute("aria-checked", "false")
    expect(switch).to_contain_text("RAG 关闭（纯大模型）")
    expect(root).to_have_attribute("data-pq-rag-mode", "hallu")

    ask(root)
    assert lit_stages(root) == [0, 1, 2, 3, 6], "跳过检索与组装，直接生成"
    assert hits(root) == []
    answer = root.locator("[data-pq-rag-answer]")
    expect(answer).to_have_attribute("data-pq-rag-answer-mode", "hallu")
    expect(answer).to_have_class(re.compile(r"\bis-hallu\b"))
    expect(answer).to_contain_text("据我所知")
    expect(answer).to_contain_text("幻觉示例")
    expect(answer.locator("[data-pq-rag-cite]")).to_have_count(0)
    expect(root.locator("[data-pq-rag-prompt]")).to_have_text("")
    expect(root.locator("[data-pq-rag-caption]")).to_contain_text("RAG 已关闭：问题直接发给大模型")
    shot(pyquest_page, root, "rag-journey-w10-hallu")

    switch.click()
    expect(switch).to_have_attribute("aria-checked", "true")
    ask(root)
    assert lit_stages(root) == [0, 1, 2, 3, 4, 5, 6]
    expect(answer).to_have_attribute("data-pq-rag-answer-mode", "rag")
    expect(answer).not_to_have_class(re.compile(r"\bis-hallu\b"))
    expect(answer).to_contain_text("RAG（检索增强生成）的原理是")
    assert cites(root) == [5, 6, 7] == hits(root), "引用芯片就是取回的块"
    expect(answer).to_contain_text("来源：M5讲义/RAG.md · 课程大纲.xlsx")
    assert prompt_chunks(root) == [5, 6, 7]
    assert not [w for w in FORBIDDEN if w in root.inner_text()], "两种回答都不写评分政策"


# ---------------------------------------------------------------- seam 2：实验室场景


def test_lab_scene_mounts_the_native_demo_and_keeps_its_reward_logic(pyquest_page: Page, pyquest_url: str) -> None:
    """W01–W08 通关档案进魔导工坊：m5-rag-retrieval 的操作区挂的是原生 RAG 检索台（同一份注册、无 iframe），
    在实验室的宽操作区里是两栏版式；演示本身能提问走完全程；验证题照旧——未选不得提交、答错不发金币、
    答对完成 +50 且只发一次、重做 +0；离开场景时原生实例卸载。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    before = coin_value(pyquest_page)
    contract = pyquest_page.evaluate(
        "id => { const s = PyQuestLabs.byId('lab-m5').scenes.find(x => x.id === id); return s && { kind: s.kind, title: s.title }; }",
        SCENE_ID,
    )
    assert contract == {"kind": "native", "title": SCENE_TITLE}, "原生演示承载的包装场景：kind=native"

    scene = enter_rag_scene(pyquest_page)
    expect(scene.locator("iframe")).to_have_count(0), "场景里没有 iframe"
    host = scene.locator("[data-pq-challenge] [data-pq-native='rag-retrieval']")
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    expect(host.locator(".pq-native__bar .pq-native__title")).to_have_text("交互模拟 · RAG 检索增强生成")
    root = host.locator("[data-pq-rag]")
    expect(root).to_have_attribute("data-pq-rag-layout", "wide")
    assert pyquest_page.evaluate("() => PyQuestNative.active().map(i => i.id)") == ["rag-retrieval"]
    root.locator("[data-pq-rag-chip]", has_text="能用 AI 写作业吗？").click()
    expect(root).to_have_attribute("data-pq-rag-state", "done", timeout=15_000)
    assert lit_stages(root) == [0, 1, 2, 3, 4, 5, 6] and hits(root) == [2, 5, 7]
    shot(pyquest_page, host, "rag-lab-m5-asked")

    radios = scene.get_by_role("radio")
    expect(radios).to_have_count(4)
    submit = pyquest_page.get_by_role("button", name="提交", exact=True)
    expect(submit).to_be_disabled(), "未选不得提交"
    scene.get_by_role("radio", name=WRONG).check()
    submit.click()
    feedback = scene.locator("[data-pq-feedback]")
    expect(feedback).to_have_attribute("role", "alert")
    assert coin_value(pyquest_page) == before, "答错不发金币"
    expect(root).to_be_visible(), "答错后演示仍在，可以回去核对"

    scene.get_by_role("radio", name=RIGHT).check()
    submit.click()
    expect(feedback).to_have_attribute("role", "status")
    expect(scene.locator("[data-pq-explanation]")).to_contain_text("有据可依")
    assert coin_value(pyquest_page) == before + 50, "首次完成 +50"
    labs = pyquest_page.evaluate("key => JSON.parse(localStorage.getItem(key))", ARCHIVE_KEY)["labs"]["lab-m5"]
    assert labs["scenes"][SCENE_ID] == {"done": True, "attempts": 2} and labs["rewarded"] == [SCENE_ID]

    scene.get_by_role("button", name="返回实验室", exact=True).click()
    assert pyquest_page.evaluate("() => PyQuestNative.active()") == [], "离开场景：原生实例卸载"
    lab = pyquest_page.get_by_role("region", name=LAB[1], exact=True)
    lab.locator(f"[data-pq-scene='{SCENE_ID}']").get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name=SCENE_TITLE, exact=True)
    expect(scene.locator("[data-pq-challenge] [data-pq-native='rag-retrieval']")).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    scene.get_by_role("radio", name=RIGHT).check()
    pyquest_page.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("回答正确")
    assert coin_value(pyquest_page) == before + 50, "重复完成不再发放"


# ---------------------------------------------------------------- 键盘 · 重置 / 卸载 · 窄屏


def test_every_control_is_keyboard_operable_without_changing_the_beat(pyquest_page: Page, pyquest_url: str) -> None:
    """全程只用键盘：输入框里 Enter 提问；预设芯片 Enter 提问；RAG 开关 Space 切换；top-k 滑块 ← → Home End 调值
    （方向键归演示自己，不会触发旅程的「← → 换拍」）；「提问 →」Enter 提问。期望命中由原件语料手算：
    「期末项目能做什么？」最佳命中 #3（项目 / 期末 / 做什么 / 能做），问题点落在它右下，最近的 3 块是 #3 #4 #1。"""
    host = open_rag_beat(pyquest_page, pyquest_url)
    root = rag_root(pyquest_page, host)
    region = pyquest_page.get_by_role("region", name=re.compile(r"^课程旅程 W10"))
    progress = region.get_attribute("data-pq-progress")

    inp = root.locator("[data-pq-rag-question]")
    inp.focus()
    pyquest_page.keyboard.press("Control+A")
    pyquest_page.keyboard.type("期末项目能做什么？")
    pyquest_page.keyboard.press("Enter")
    expect(root).to_have_attribute("data-pq-rag-state", "done", timeout=15_000)
    assert hits(root) == [3, 4, 1] and prompt_chunks(root) == [3, 4, 1]

    chip = root.locator("[data-pq-rag-chip]", has_text=QUESTION)
    chip.focus()
    pyquest_page.keyboard.press("Enter")
    expect(inp).to_have_value(QUESTION)
    expect(root).to_have_attribute("data-pq-rag-state", "done", timeout=15_000)
    assert hits(root) == [5, 6, 7]

    switch = root.locator("[data-pq-rag-switch]")
    switch.focus()
    pyquest_page.keyboard.press("Space")
    expect(switch).to_have_attribute("aria-checked", "false")
    expect(root).to_have_attribute("data-pq-rag-mode", "hallu")

    slider = root.locator("[data-pq-rag-topk]")
    slider.scroll_into_view_if_needed()
    slider.focus()
    pyquest_page.keyboard.press("ArrowRight")
    expect(root.locator("[data-pq-rag-topk-label]")).to_have_text("top-k = 4")
    pyquest_page.keyboard.press("ArrowLeft")
    expect(root.locator("[data-pq-rag-topk-label]")).to_have_text("top-k = 3")
    pyquest_page.keyboard.press("Home")
    expect(root).to_have_attribute("data-pq-rag-topk", "1")
    pyquest_page.keyboard.press("End")
    expect(root).to_have_attribute("data-pq-rag-topk", "4")
    pyquest_page.keyboard.press("ArrowLeft")
    expect(root).to_have_attribute("data-pq-rag-topk", "3")
    assert region.get_attribute("data-pq-progress") == progress, "滑块上的方向键不会翻拍"
    expect(region.locator(f"[data-pq-beat='{BEAT}'] [data-pq-rag]")).to_have_attribute("data-pq-rag", "")

    go = root.locator("[data-pq-rag-ask]")
    go.focus()
    pyquest_page.keyboard.press("Enter")
    expect(root).to_have_attribute("data-pq-rag-state", "done", timeout=15_000)
    assert lit_stages(root) == [0, 1, 2, 3, 6], "开关已关：跳过检索与组装"
    assert region.get_attribute("data-pq-progress") == progress


def test_reset_restores_the_initial_state_and_cancels_a_running_pipeline(pyquest_page: Page, pyquest_url: str) -> None:
    """「重置」= 容器卸载后重新挂载：问题 / top-k / 开关 / 阶段 / 命中 / 回答全部回到初始态；
    流水线跑到一半重置，旧实例的计时器随之取消——等过一轮的时间也不会再亮起来；
    「返回地图」切屏时实例卸载（PyQuestNative.active() 为空）。"""
    host = open_rag_beat(pyquest_page, pyquest_url)
    root = rag_root(pyquest_page, host)
    ask(root, "能用 AI 写作业吗？")
    set_topk(pyquest_page, root, 1)  # 只改滑块：上一轮的命中（top-3）还挂着
    root.locator("[data-pq-rag-switch]").click()
    assert lit_stages(root) == [0, 1, 2, 3, 4, 5, 6] and hits(root) == [2, 5, 7]

    reset = host.locator(".pq-native__bar").get_by_role("button", name=re.compile("^重置"))
    reset.click()
    expect(host).to_have_attribute("data-pq-native-state", "ready")
    root = rag_root(pyquest_page, host)
    expect(root).to_have_attribute("data-pq-rag-state", "idle")
    expect(root).to_have_attribute("data-pq-rag-mode", "rag")
    expect(root).to_have_attribute("data-pq-rag-topk", "3")
    expect(root.locator("[data-pq-rag-question]")).to_have_value(QUESTION)
    expect(root.locator("[data-pq-rag-topk-label]")).to_have_text("top-k = 3")
    assert lit_stages(root) == [] and hits(root) == []
    expect(root.locator("[data-pq-rag-answer]")).to_have_attribute("data-pq-rag-answer-mode", "none")
    expect(root.locator("[data-pq-rag-docs]")).to_be_empty()
    expect(root.locator("[data-pq-rag-caption]")).to_contain_text("操作说明")

    root.locator("[data-pq-rag-ask]").click()
    expect(root).to_have_attribute("data-pq-rag-state", "running")
    reset.click()
    root = rag_root(pyquest_page, host)
    expect(root).to_have_attribute("data-pq-rag-state", "idle")
    pyquest_page.wait_for_timeout(7_000)  # 超过一轮流水线（0 → 5.7 s）
    expect(root).to_have_attribute("data-pq-rag-state", "idle")
    assert lit_stages(root) == [] and hits(root) == []

    pyquest_page.get_by_role("region", name=re.compile(r"^课程旅程 W10")).get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert pyquest_page.evaluate("() => PyQuestNative.active()") == []


def test_narrow_viewport_has_no_horizontal_overflow(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：旅程里的原生演示切成单列，提问前、走完一遍、「展开」弹层三处都没有横向溢出（根节点与文档）。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    host = open_rag_beat(pyquest_page, pyquest_url)
    root = rag_root(pyquest_page, host)
    expect(root).to_have_attribute("data-pq-rag-layout", "stack")

    def no_overflow(target: Locator) -> None:
        assert target.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), "容器内无横向溢出"
        assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "文档无横向滚动"

    no_overflow(root)
    shot(pyquest_page, root, "rag-narrow-390-idle")
    ask(root)
    no_overflow(root)
    for sel in ("[data-pq-rag-prompt]", "[data-pq-rag-answer]", "[data-pq-rag-pipe]", ".pq-rag__ask"):
        box = root.locator(sel).bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, sel

    host.locator(".pq-native__bar").get_by_role("button", name="展开").click()
    dialog = pyquest_page.get_by_role("dialog", name="展开 · 交互模拟：RAG 检索增强生成")
    big = dialog.locator("[data-pq-rag]")
    expect(big).to_have_attribute("data-pq-rag-layout", "stack")
    no_overflow(dialog)
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)


def test_reduced_motion_skips_the_typewriter_but_keeps_the_teaching_state(pyquest_page: Page, pyquest_url: str) -> None:
    """prefers-reduced-motion：回答不再逐字打出（落定即全文），流水线节奏与命中 / 引用 / 阶段亮起不变。"""
    pyquest_page.emulate_media(reduced_motion="reduce")
    root = rag_root(pyquest_page, open_rag_beat(pyquest_page, pyquest_url))
    expect(pyquest_page.locator(f"{GAME}")).to_have_class(re.compile(r"\bpq-reduced-motion\b"))
    root.locator("[data-pq-rag-ask]").click()
    expect(root).to_have_attribute("data-pq-rag-state", "done", timeout=15_000)
    assert lit_stages(root) == [0, 1, 2, 3, 4, 5, 6] and hits(root) == [5, 6, 7]
    expect(root.locator("[data-pq-rag-answer]")).to_have_attribute("data-pq-rag-answer-mode", "rag")
    assert cites(root) == [5, 6, 7]


# ---------------------------------------------------------------- 保真：与原件并列截图


ORIGINAL = "/python/demos/rag.html"


def drive_original(page: Page, question: str, topk: int, rag_on: bool) -> None:
    """把原件驱动到指定状态：等它自动跑完一遍，再按同一问题 / top-k / 开关提问并等回答落定。"""
    page.wait_for_selector("#goBtn")
    page.wait_for_function("() => document.querySelector('#answer').textContent.includes('来源')", timeout=20_000)
    page.fill("#qIn", question)
    page.evaluate("k => { const s = document.querySelector('#topk'); s.value = String(k); s.dispatchEvent(new Event('input')); }", topk)
    if rag_on != page.locator("#ragTg").evaluate("el => el.classList.contains('on')"):
        page.click("#ragTg")
    page.click("#goBtn")
    if rag_on:
        page.wait_for_function("() => document.querySelectorAll('#pipe .st.on').length === 7 && document.querySelector('#answer').textContent.includes('来源')", timeout=20_000)
    else:
        page.wait_for_function("() => document.querySelector('#answer').classList.contains('hallu') && !!document.querySelector('#answer .warn')", timeout=20_000)
    page.wait_for_timeout(400)


def test_fidelity_side_by_side_with_the_original(pyquest_page: Page, pyquest_url: str) -> None:
    """保真证据：原件 rag.html 在第二个页面里、原生演示在「展开」弹层里，驱动到同一状态
    （同问题、同 top-k、同开关）各截一张，再拼成并列图；两组状态：RAG 开 top-3、RAG 关 top-1（幻觉）。
    原件命中块与原生一致（同一语料与打分规则：#5 #6 #7）。截图落 test-results/screenshots/native/。"""
    pyquest_page.set_viewport_size({"width": 1440, "height": 1000})  # 弹层占满视口：原生演示整块可见
    host = open_rag_beat(pyquest_page, pyquest_url)
    host.locator(".pq-native__bar").get_by_role("button", name="展开").click()
    dialog = pyquest_page.get_by_role("dialog", name="展开 · 交互模拟：RAG 检索增强生成")
    root = dialog.locator("[data-pq-rag]")
    expect(root).to_have_attribute("data-pq-rag-layout", "wide")

    original = pyquest_page.context.new_page()
    original.set_viewport_size({"width": 1366, "height": 900})
    original.goto(pyquest_url.rsplit("/pyquest/", 1)[0] + "/" + ORIGINAL.lstrip("/"))

    states = [
        ("rag-on-top3", QUESTION, 3, True),
        ("rag-off-top1", QUESTION, 1, False),
    ]
    for name, question, topk, rag_on in states:
        drive_original(original, question, topk, rag_on)
        original.locator(".wrap").screenshot(path=str(SHOTS / f"rag-original-{name}.png"))
        if rag_on != (root.get_attribute("data-pq-rag-mode") == "rag"):
            root.locator("[data-pq-rag-switch]").click()
        root.locator("[data-pq-rag-question]").fill(question)
        root.locator("[data-pq-rag-topk]").evaluate("(el, k) => { el.value = String(k); el.dispatchEvent(new Event('input')); }", topk)
        root.locator("[data-pq-rag-ask]").click()
        expect(root).to_have_attribute("data-pq-rag-state", "done", timeout=15_000)
        pyquest_page.wait_for_timeout(400)
        dialog.screenshot(path=str(SHOTS / f"rag-native-{name}.png"))
        if rag_on:
            assert hits(root) == [5, 6, 7]
            assert original.locator("#pipe .st.on").count() == 7, "原件七段全亮"
        else:
            assert lit_stages(root) == [0, 1, 2, 3, 6]
            assert original.locator("#pipe .st.on").count() == 5, "原件同样跳过检索与组装"
        print(f"\n保真截图：{side_by_side(pyquest_page, name)}")

    original.close()


def side_by_side(page: Page, name: str) -> Path:
    """把两张截图拼成一张并列图（左：原件，右：游戏内原生演示），不加依赖，直接在浏览器里排版截图。"""
    left = base64.b64encode((SHOTS / f"rag-original-{name}.png").read_bytes()).decode()
    right = base64.b64encode((SHOTS / f"rag-native-{name}.png").read_bytes()).decode()
    compose = page.context.new_page()
    compose.set_viewport_size({"width": 2600, "height": 1400})
    compose.set_content(
        "<body style='margin:0;padding:16px;background:#222;font:600 18px sans-serif;color:#eee'>"
        "<div style='display:flex;gap:16px;align-items:flex-start'>"
        f"<figure style='margin:0'><figcaption style='padding:4px 0'>原件 rag.html</figcaption><img src='data:image/png;base64,{left}'></figure>"
        f"<figure style='margin:0'><figcaption style='padding:4px 0'>游戏内原生演示（#74）</figcaption><img src='data:image/png;base64,{right}'></figure>"
        "</div></body>"
    )
    compose.wait_for_load_state("load")
    out = SHOTS / f"rag-side-by-side-{name}.png"
    compose.screenshot(path=str(out), full_page=True)
    compose.close()
    return out
