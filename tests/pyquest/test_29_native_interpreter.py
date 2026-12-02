"""T29 · 原生演示：解释器流水线（#81，GDD §7「原生演示」）

把 docs/python/demos/interpreter.html 的全部教学交互在《蟒蛇远征》内重制（不含 iframe，不改原件）：
同一段「向世界问好」沿 C 与 Python 两条路线走 8 步（0 → 7）——两条流水线各 6 个阶段、粒子令牌
（hello.c → .i → .s → .o → .exe / hello.py → .pyc → 字节码）随步骤沿轨道流动、每步一句说明、
两块控制台逐行追加、播放 / 暂停 / 上一步 / 下一步 / 重置 / 进度条 / 步数；另加原件没有的「对比」开关：
逐步并排给出「编译提前 vs 运行时解释」的关键差异。课程旅程 W02 的 demo 节拍与实验室 lab-m1 的
m1-interpreter 场景都挂同一份注册（W01 旅程的同一演示仍是嵌入 iframe，不在本工单范围）。

接缝（seam，与 #81 工单一致）
  seam 1（浏览器）：课程旅程 W02 第 13 拍带 native=interpreter-pipeline → div.pq-native[data-pq-native=interpreter-pipeline]
                     内无 iframe；播放 / 下一步 / 上一步 / 对比开关 / 重置驱动玩家可见状态（两条流水线的阶段亮起、
                     令牌文字与位置、控制台行、说明、步数），全部控件键盘可操作，390px 无横向溢出
  seam 2（浏览器）：实验室场景 m1-interpreter 在操作区挂同一原生演示；验证题与奖励逻辑不变（答对 +50 仅一次）
  seam 3（纯数据）：schema.validate_journey —— demo 节拍带 native 时按 NATIVE_SOURCE 映射满足「课件嵌入演示
                     必须由 demo 节拍承接」的规则
  保真：原件在第二个页面里被驱动到同一步（下一步 3 次 / 走完全程），与原生演示并列截图到
         test-results/screenshots/native/，并拷贝到仓库外的 checkpoints 目录（test-results 会被清空）

原生演示的 DOM 契约（div.pq-ip[data-pq-ip]，只依赖 data-pq-* 与可见文本）
  data-pq-ip-state=idle|playing|paused|done   data-pq-ip-step=0..7   data-pq-ip-compare=off|on
  data-pq-ip-layout=stack|mid|wide（按容器逻辑宽度：<520 / <820 / ≥820）
  p[data-pq-ip-caption][role=status] > span.pq-ip__idx「STEP n / 7」+ 说明（重点为 b）
  section.pq-ip__lane[data-pq-ip-lane=c|py] > ol > li.pq-ip__stage[data-pq-ip-stage=c1..c6|py1..py6][data-pq-on=true|false]
  span.pq-ip__token[data-pq-ip-token=c|py]            令牌（文字 = 当前文件形态；idle 时隐藏 opacity:0）
  pre[data-pq-ip-console=c|py] > span.pq-ip__line     控制台（首行是命令，其后每步追加一行）
  button[data-pq-ip-play]                            「▶ 播放」/「⏸ 暂停」/「▶ 重播」
  button[data-pq-ip-prev]「← 上一步」  button[data-pq-ip-next]「下一步 →」  button[data-pq-ip-reset]「↺ 重置」
  div.pq-ip__prog[role=progressbar][aria-valuenow][data-pq-ip-prog]  进度条（step / 7）  span[data-pq-ip-stepno]「n / 7」
  button[role=switch][aria-checked][data-pq-ip-compare-switch]  对比开关
  div[data-pq-ip-diff][data-pq-ip-diff-step=n]        对比说明（开关关：hidden）
"""

from __future__ import annotations

import base64
import json
import re
import shutil
from pathlib import Path

import pytest
from playwright.sync_api import Locator, Page, expect

from schema import validate_journey  # type: ignore[import-not-found]
from test_20_rag_lab import coin_value, import_fixture_and_continue, load_fixture  # noqa: I001 - 同目录模块
from test_23_skin import GAME, enter_map, journey, open_journey, open_lab_scene  # noqa: I001 - 同目录模块


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
GAME_DIR = ROOT / "docs" / "pyquest" / "game"
DOCS_ROOT = ROOT / "docs"
SHOTS = ROOT / "test-results" / "screenshots" / "native"
CHECKPOINTS = Path(r"D:\workspace\pyquest-notes\checkpoints\native")  # test-results 会被清空：保真截图另存一份

NATIVE = "interpreter-pipeline"
WEEK = "w02"
BEAT = "w02-b13"
BEAT_INDEX = 12
SCENE_ID = "m1-interpreter"
SCENE_TITLE = "编译 vs 解释流水线"
LAB = ("lab-m1", "解释器之旅")
FORBIDDEN = ("成绩构成", "评分比例", "考核方式")
ARCHIVE_KEY = "pyquest:archive:v1"
FIXTURE = "archive-w01-cleared.json"  # W01 通关：W02 旅程可进、M1 实验室开放，金币 90
FORGE = "#b5651d"  # 工匠镇地区色（campaign.js REGIONS.forge.accent）

# 原件的两条流水线（阶段名照搬 interpreter.html）
C_STAGES = ["源代码", "预处理器", "编译器", "汇编器", "链接器", "CPU"]
PY_STAGES = ["源代码", "编译为字节码", "PVM", "解释执行", "运行时", "输出"]
# 原件的令牌文字随步骤变化（TOK_C / TOK_P）
C_TOKENS = ["hello.c", "hello.c", "hello.i", "hello.s", "hello.o", "hello.exe", "hello.exe", "hello.exe"]
PY_TOKENS = ["hello.py", "hello.py", "hello.pyc", "字节码", "字节码", "字节码", "字节码", "字节码"]
C_IDS = [f"c{i}" for i in range(1, 7)]
PY_IDS = [f"py{i}" for i in range(1, 7)]
C_COMMAND = "$ gcc hello.c -o hello"
PY_COMMAND = "$ python hello.py"


# ---------------------------------------------------------------- 驱动小工具


def open_demo_beat(page: Page, pyquest_url: str) -> Locator:
    """W01 通关档案 → W02 课程旅程 → 第 13 拍（原生解释器流水线）；返回 div.pq-native[data-pq-native=interpreter-pipeline]。"""
    enter_map(page, pyquest_url, FIXTURE)
    region = open_journey(page, WEEK)
    region.locator("[data-pq-journey-tick]").nth(BEAT_INDEX).click()
    article = region.locator(f"[data-pq-beat='{BEAT}']")
    expect(article).to_have_attribute("data-pq-beat-kind", "demo")
    host = article.locator(f"[data-pq-native='{NATIVE}']")
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    return host


def demo_root(page: Page, host: Locator) -> Locator:
    return host.locator("[data-pq-ip]")


def step_of(root: Locator) -> int:
    return int(root.get_attribute("data-pq-ip-step") or "-1")


def wait_step(root: Locator, n: int, timeout: int = 20_000) -> None:
    expect(root).to_have_attribute("data-pq-ip-step", str(n), timeout=timeout)


def lit(root: Locator, lane: str) -> list[str]:
    return root.locator(f"[data-pq-ip-lane='{lane}'] [data-pq-ip-stage][data-pq-on='true']").evaluate_all(
        "els => els.map(e => e.dataset.pqIpStage)"
    )


def token_text(root: Locator, lane: str) -> str:
    return root.locator(f"[data-pq-ip-token='{lane}']").inner_text()


def token_opacity(root: Locator, lane: str) -> str:
    return root.locator(f"[data-pq-ip-token='{lane}']").evaluate("el => getComputedStyle(el).opacity")


def console_lines(root: Locator, lane: str) -> list[str]:
    return [t.strip() for t in root.locator(f"[data-pq-ip-console='{lane}'] [data-pq-ip-line]").all_text_contents()]


def shot(page: Page, target: Locator, name: str) -> Path:
    SHOTS.mkdir(parents=True, exist_ok=True)
    out = SHOTS / f"{name}.png"
    target.screenshot(path=str(out))
    return out


def keep(*paths: Path) -> None:
    """保真截图拷贝到仓库外的 checkpoints（test-results 会被清空）。"""
    if CHECKPOINTS.parent.parent.exists():
        CHECKPOINTS.mkdir(parents=True, exist_ok=True)
        for path in paths:
            shutil.copy2(path, CHECKPOINTS / path.name)


# ---------------------------------------------------------------- seam 3：内容校验器


def test_schema_native_beat_satisfies_the_deck_demo_rule_through_native_source() -> None:
    """demo 节拍带 native=interpreter-pipeline（NATIVE_SOURCE 映射到 interpreter.html）即承接了课件里嵌入的 interpreter.html；
    未映射的原生 id 不算承接——课件嵌了演示却没有指向它的 demo 节拍（src 或已登记的 native）时报错。"""
    data = json.loads(json.dumps(journey(WEEK)))
    beat = data["beats"][BEAT_INDEX]
    assert beat["id"] == BEAT and beat["native"] == NATIVE and "src" not in beat, "W02 的解释器演示节拍改为原生演示"
    assert not validate_journey(data, docs_root=DOCS_ROOT), validate_journey(data, docs_root=DOCS_ROOT)

    unmapped = json.loads(json.dumps(data))
    unmapped["beats"][BEAT_INDEX] = {**unmapped["beats"][BEAT_INDEX], "native": "native-example"}
    errors = validate_journey(unmapped, docs_root=DOCS_ROOT)
    assert errors and any("/python/demos/interpreter.html" in e and "demo 节拍" in e for e in errors), errors

    unknown_native_id = json.loads(json.dumps(data))
    unknown_native_id["beats"][BEAT_INDEX] = {**unknown_native_id["beats"][BEAT_INDEX], "native": "Interpreter"}
    assert any("必须是原生演示 id" in e for e in validate_journey(unknown_native_id))


def test_w02_journey_keeps_the_beat_count_title_and_hint() -> None:
    """只改解释器演示节拍的承载方式：id / 标题 / 提示保留、src 换成 native，节拍数不变；文案不写评分政策。"""
    data = json.loads((GAME_DIR / f"{WEEK}.journey.json").read_text(encoding="utf-8"))
    beat = data["beats"][BEAT_INDEX]
    assert len(data["beats"]) == 14
    assert beat["kind"] == "demo" and beat["native"] == NATIVE and "src" not in beat
    assert beat["title"] == "交互演示：编译 vs 解释"
    assert "播放" in beat["hint"] and "Python 保存即可运行" in beat["hint"], "提示沿用原件的说法"
    text = json.dumps(data, ensure_ascii=False)
    assert not [word for word in FORBIDDEN if word in text], "页面文案不写成绩构成 / 评分比例 / 考核方式"


# ---------------------------------------------------------------- seam 1：课程旅程里的原生演示


def test_journey_renders_the_interpreter_demo_natively_without_iframe(pyquest_page: Page, pyquest_url: str) -> None:
    """W02 第 13 拍：容器 div.pq-native[data-pq-native=interpreter-pipeline] 就绪，节拍里没有 iframe；
    原生演示按原件摆出两条路线（C 六阶段 / Python 六阶段、令牌、控制台）、说明行（衬线）、四个控件、进度条、
    步数、对比开关与三张要点卡；初始 idle：第 0 步、没有阶段亮起、令牌隐藏、控制台只有命令行；全程不发金币。"""
    host = open_demo_beat(pyquest_page, pyquest_url)
    article = pyquest_page.locator(f"[data-pq-beat='{BEAT}']")
    expect(article.locator("iframe")).to_have_count(0), "原生演示不含 iframe"
    expect(host.locator(".pq-native__bar .pq-native__title")).to_have_text("交互演示：编译 vs 解释")
    assert host.evaluate("el => getComputedStyle(el).getPropertyValue('--pq-accent').trim()") == FORGE, "工匠镇地区色"
    root = demo_root(pyquest_page, host)
    expect(root).to_have_attribute("data-pq-ip-state", "idle")
    expect(root).to_have_attribute("data-pq-ip-step", "0")
    expect(root).to_have_attribute("data-pq-ip-layout", "mid")  # 旅程演示列（≈554px）：两窄栏档

    c_lane, py_lane = root.locator("[data-pq-ip-lane='c']"), root.locator("[data-pq-ip-lane='py']")
    expect(c_lane.locator(".pq-ip__lane-title")).to_have_text("C · 编译型语言")
    expect(c_lane.locator(".pq-ip__lane-sub")).to_have_text("hello.c → 一次编译成机器码 → CPU 直接执行")
    expect(py_lane.locator(".pq-ip__lane-title")).to_have_text("Python · 解释型语言")
    expect(py_lane.locator(".pq-ip__lane-sub")).to_have_text("hello.py → 字节码 → PVM 逐条解释执行")
    for lane, names, subs in (
        (c_lane, C_STAGES, ["hello.c", "#include 展开", "→ 汇编代码", "→ 目标文件 .o", "→ hello.exe", "机器码全速执行"]),
        (py_lane, PY_STAGES, ["hello.py", ".pyc 缓存", "虚拟机逐条取指", "字节码 → 系统调用", "动态类型检查", "跨平台同样结果"]),
    ):
        expect(lane.locator("[data-pq-ip-stage]")).to_have_count(6)
        assert [s.strip() for s in lane.locator(".pq-ip__stage-name").all_text_contents()] == names, "阶段名照搬原件"
        assert [s.strip() for s in lane.locator(".pq-ip__stage-sub").all_text_contents()] == subs, "阶段副标题照搬原件"
        assert lane.locator(".pq-ip__stage svg.pq-ip__pic").count() == 6, "每个阶段一枚墨线图标"
    assert lit(root, "c") == [] and lit(root, "py") == [], "初始没有阶段亮起"

    assert token_text(root, "c") == "hello.c" and token_text(root, "py") == "hello.py"
    assert token_opacity(root, "c") == "0" and token_opacity(root, "py") == "0", "idle 时令牌隐藏（原件同款）"
    assert console_lines(root, "c") == [C_COMMAND] and console_lines(root, "py") == [PY_COMMAND]

    caption = root.locator("[data-pq-ip-caption]")
    expect(caption).to_have_attribute("role", "status")
    assert caption.evaluate("el => el.classList.contains('pq-serif')"), "说明用衬线体（阅读面）"
    expect(caption.locator(".pq-ip__idx")).to_have_text("STEP 0 / 7")
    expect(caption).to_contain_text("两条路线的起点都是人能读懂的源代码")
    assert caption.locator("b").first.inner_text() == "人能读懂的源代码", "重点加粗照搬原件"

    expect(root.locator("[data-pq-ip-play]")).to_have_text("▶ 播放")
    expect(root.locator("[data-pq-ip-prev]")).to_have_text("← 上一步")
    expect(root.locator("[data-pq-ip-next]")).to_have_text("下一步 →")
    expect(root.locator("[data-pq-ip-reset]")).to_have_text("↺ 重置")
    prog = root.locator("[data-pq-ip-prog]")
    expect(prog).to_have_attribute("role", "progressbar")
    expect(prog).to_have_attribute("aria-valuenow", "0")
    expect(root.locator("[data-pq-ip-stepno]")).to_have_text("0 / 7")

    toggle = root.locator("[data-pq-ip-compare-switch]")
    expect(toggle).to_have_attribute("role", "switch")
    expect(toggle).to_have_attribute("aria-checked", "false")
    expect(root).to_have_attribute("data-pq-ip-compare", "off")
    expect(root.locator("[data-pq-ip-diff]")).to_be_hidden()

    cards = root.locator(".pq-ip__tk")
    expect(cards).to_have_count(3)
    assert [b.strip() for b in cards.locator("b").all_text_contents()] == ["速度", "跨平台", "灵活性"], "三张要点卡照搬原件"
    assert not [w for w in FORBIDDEN if w in root.inner_text()], "原生演示文案不写评分政策"
    assert coin_value(pyquest_page) == 90, "看演示不发金币"
    shot(pyquest_page, host, "interpreter-journey-w02-idle")


def settle(page: Page) -> None:
    """等令牌滑动结束（原件 0.7 s）。播放中一步只有 1.6 s：连续几步的断言只等一次，否则会跨到下一步。"""
    page.wait_for_timeout(750)


def assert_centered(root: Locator, lane: str, stage: str) -> None:
    """令牌中心落在该阶段盒的中心附近（±4px）。"""
    token = root.locator(f"[data-pq-ip-token='{lane}']").bounding_box()
    box = root.locator(f"[data-pq-ip-stage='{stage}'] .pq-ip__box").bounding_box()
    assert token and box
    assert abs((token["x"] + token["width"] / 2) - (box["x"] + box["width"] / 2)) <= 4, f"{lane} 令牌停在 {stage}"


C_CONSOLE_AT_END = [C_COMMAND, "展开 stdio.h → 1200+ 行", "hello.s → hello.o", "ld → hello.exe ✓", "CPU: call printf", "Hello, world!\n[耗时 0.4ms]"]
PY_CONSOLE_AT_END = [PY_COMMAND, "生成字节码 6 条指令", "LOAD_NAME  print\nLOAD_CONST  'world'\nCALL_FUNCTION 1", "PVM: 取指 → 译码 → 执行",
                     "PVM → C API → printf", "type(str) ✓  refcount++", "Hello, world!\n[耗时 3.1ms]"]


def test_play_flows_both_tokens_and_lights_stages_in_order_then_pauses_and_resumes(pyquest_page: Page, pyquest_url: str) -> None:
    """点「▶ 播放」：两条路线的令牌先在起点淡出（第 0 步），随后按原件节奏（每步 0.7 s 移动 + 0.9 s 停顿）
    逐步亮起——第 1 步 C 的「预处理器」与 Python 的「编译为字节码」同时亮、令牌变成 hello.i / hello.pyc、
    控制台各追加一行、说明换到 STEP 1；「⏸ 暂停」停住节奏（等过一步的时间步数不变）；再「▶ 播放」续跑，
    走完第 7 步：两边六个阶段全亮、令牌到 CPU / 输出、控制台与原件逐行一致、按钮变「▶ 重播」。"""
    root = demo_root(pyquest_page, open_demo_beat(pyquest_page, pyquest_url))
    play = root.locator("[data-pq-ip-play]")
    play.click()
    expect(root).to_have_attribute("data-pq-ip-state", "playing")
    expect(play).to_have_text("⏸ 暂停")
    assert step_of(root) == 0 and lit(root, "c") == [] and lit(root, "py") == [], "第 0 步：起点，没有阶段亮起"
    expect(root.locator("[data-pq-ip-token='c']")).to_have_css("opacity", "1", timeout=5_000)
    expect(root.locator("[data-pq-ip-token='py']")).to_have_css("opacity", "1")

    wait_step(root, 1)
    expect(root.locator(".pq-ip__idx")).to_have_text("STEP 1 / 7")
    expect(root.locator("[data-pq-ip-caption]")).to_contain_text("预处理器")
    assert lit(root, "c") == ["c1"] and lit(root, "py") == ["py1"], "两条路线同步亮到第 1 阶段"
    expect(root.locator("[data-pq-ip-stage='c1']")).to_have_attribute("aria-current", "step")
    expect(root.locator("[data-pq-ip-stage='py1']")).to_have_attribute("aria-current", "step")
    assert token_text(root, "c") == "hello.c" and token_text(root, "py") == "hello.py", "第 1 步令牌停在「源代码」：形态未变（原件 TOK_C / TOK_P）"
    assert console_lines(root, "c") == [C_COMMAND, "展开 stdio.h → 1200+ 行"]
    assert console_lines(root, "py") == [PY_COMMAND, "生成字节码 6 条指令"]
    assert root.locator("[data-pq-ip-prog]").get_attribute("aria-valuenow") == "1"
    expect(root.locator("[data-pq-ip-stepno]")).to_have_text("1 / 7")
    settle(pyquest_page)
    assert_centered(root, "c", "c1")
    assert_centered(root, "py", "py1")

    play.click()  # ⏸ 暂停
    expect(root).to_have_attribute("data-pq-ip-state", "paused")
    expect(play).to_have_text("▶ 播放")
    pyquest_page.wait_for_timeout(2_200)  # 超过一步（0.7 + 0.9 s）
    assert step_of(root) == 1 and lit(root, "c") == ["c1"], "暂停后节奏停住"
    shot(pyquest_page, root, "interpreter-journey-w02-step1-paused")

    play.click()  # 续跑
    expect(root).to_have_attribute("data-pq-ip-state", "playing")
    wait_step(root, 2)
    assert lit(root, "c") == ["c1", "c2"] and lit(root, "py") == ["py1", "py2"], "按序亮起：第 2 步亮到第 2 阶段"
    assert token_text(root, "c") == "hello.i" and token_text(root, "py") == "hello.pyc", "令牌到「预处理器 / 编译为字节码」：变成这一阶段的产物"
    wait_step(root, 3)
    assert token_text(root, "c") == "hello.s" and lit(root, "c") == ["c1", "c2", "c3"] and lit(root, "py") == ["py1", "py2", "py3"]
    settle(pyquest_page)
    assert_centered(root, "c", "c3")
    assert_centered(root, "py", "py3")
    wait_step(root, 7)
    expect(root).to_have_attribute("data-pq-ip-state", "done")
    expect(play).to_have_text("▶ 重播")
    assert lit(root, "c") == ["c1", "c2", "c3", "c4", "c5", "c6"] and lit(root, "py") == ["py1", "py2", "py3", "py4", "py5", "py6"]
    assert token_text(root, "c") == "hello.exe" and token_text(root, "py") == "字节码"
    assert console_lines(root, "c") == C_CONSOLE_AT_END and console_lines(root, "py") == PY_CONSOLE_AT_END, "控制台与原件逐行一致"
    expect(root.locator("[data-pq-ip-caption]")).to_contain_text("总结")
    expect(root.locator("[data-pq-ip-stepno]")).to_have_text("7 / 7")
    assert root.locator("[data-pq-ip-prog]").get_attribute("aria-valuenow") == "7"
    expect(root.locator("[data-pq-ip-next]")).to_be_disabled()
    shot(pyquest_page, root, "interpreter-journey-w02-done")

    play.click()  # ▶ 重播：从第 0 步重来
    expect(root).to_have_attribute("data-pq-ip-state", "playing")
    wait_step(root, 0)
    assert lit(root, "c") == [] and console_lines(root, "py") == [PY_COMMAND], "重播先清场"
    assert token_text(root, "c") == "hello.c" and token_text(root, "py") == "hello.py"
    assert coin_value(pyquest_page) == 90, "播放不发金币"


def test_next_and_prev_step_through_the_original_eight_steps(pyquest_page: Page, pyquest_url: str) -> None:
    """「下一步 →」一次一步：第 1 → 2 步的阶段、令牌、控制台与播放一致；「← 上一步」回到上一步时画面重建为那一步
    （控制台撤回后面的行、令牌回到上一个形态）；两端禁用（第 0 步不能后退、第 7 步不能前进）。"""
    root = demo_root(pyquest_page, open_demo_beat(pyquest_page, pyquest_url))
    nxt, prev = root.locator("[data-pq-ip-next]"), root.locator("[data-pq-ip-prev]")
    expect(prev).to_be_disabled()
    expect(nxt).to_be_enabled()

    nxt.click()
    expect(root).to_have_attribute("data-pq-ip-state", "paused")
    assert step_of(root) == 1 and lit(root, "c") == ["c1"] and lit(root, "py") == ["py1"]
    assert token_text(root, "c") == "hello.c" and token_text(root, "py") == "hello.py", "第 1 步：令牌停在「源代码」"
    assert console_lines(root, "c") == [C_COMMAND, "展开 stdio.h → 1200+ 行"]
    expect(root.locator(".pq-ip__idx")).to_have_text("STEP 1 / 7")
    expect(root.locator("[data-pq-ip-play]")).to_have_text("▶ 播放"), "手动步进后按钮仍是「播放」（不是重播）"

    for _ in range(2):
        nxt.click()
    assert step_of(root) == 3 and lit(root, "c") == ["c1", "c2", "c3"] and lit(root, "py") == ["py1", "py2", "py3"]
    assert token_text(root, "c") == "hello.s" and token_text(root, "py") == "字节码", "第 3 步：编译器吃进 hello.s、PVM 接手字节码"
    assert console_lines(root, "c") == C_CONSOLE_AT_END[:4] and console_lines(root, "py") == PY_CONSOLE_AT_END[:4], "第 3 步：命令 + 三行输出"
    expect(root.locator("[data-pq-ip-caption]")).to_contain_text("翻译到此结束")
    settle(pyquest_page)
    assert_centered(root, "py", "py3")

    prev.click()
    assert step_of(root) == 2 and lit(root, "c") == ["c1", "c2"], "回退：后面的阶段熄灭"
    assert console_lines(root, "c") == C_CONSOLE_AT_END[:3] and console_lines(root, "py") == PY_CONSOLE_AT_END[:3], "回退撤回后面的控制台行"
    assert token_text(root, "c") == "hello.i" and token_text(root, "py") == "hello.pyc"

    prev.click()
    prev.click()
    assert step_of(root) == 0 and lit(root, "c") == [] and lit(root, "py") == []
    assert console_lines(root, "c") == [C_COMMAND] and console_lines(root, "py") == [PY_COMMAND]
    assert token_text(root, "c") == "hello.c" and token_opacity(root, "c") == "1", "回到起点：令牌可见、停在起点"
    expect(root.locator("[data-pq-ip-stepno]")).to_have_text("0 / 7")
    expect(prev).to_be_disabled()
    expect(root.locator("[data-pq-ip-play]")).to_have_text("▶ 播放")

    for n in range(1, 8):  # 逐下到第 7 步：每一步令牌文字 = 原件 TOK_C / TOK_P 在该步的值，亮到第 min(n, 6) 阶段
        nxt.click()
        assert step_of(root) == n
        assert token_text(root, "c") == C_TOKENS[n] and token_text(root, "py") == PY_TOKENS[n], f"第 {n} 步的令牌形态"
        assert lit(root, "c") == C_IDS[: min(n, 6)] and lit(root, "py") == PY_IDS[: min(n, 6)]
    assert console_lines(root, "c") == C_CONSOLE_AT_END and console_lines(root, "py") == PY_CONSOLE_AT_END
    expect(nxt).to_be_disabled()
    expect(root.locator("[data-pq-ip-play]")).to_have_text("▶ 重播"), "走到第 7 步就是走完"


def test_compare_toggle_shows_the_step_specific_difference_and_follows_the_steps(pyquest_page: Page, pyquest_url: str) -> None:
    """「对比」开关（原件没有）：关着时并排说明不渲染；打开后 C 一栏「编译提前」、Python 一栏「运行时解释」，
    文案跟着步数换（第 0 步讲起点、第 3 步讲「翻译到此结束 vs 才刚开始取指」）；再关即隐藏。"""
    root = demo_root(pyquest_page, open_demo_beat(pyquest_page, pyquest_url))
    diff, toggle = root.locator("[data-pq-ip-diff]"), root.locator("[data-pq-ip-compare-switch]")
    expect(diff).to_be_hidden()
    toggle.click()
    expect(toggle).to_have_attribute("aria-checked", "true")
    expect(root).to_have_attribute("data-pq-ip-compare", "on")
    expect(diff).to_be_visible()
    assert diff.get_attribute("data-pq-ip-diff-step") == "0"
    assert [b.strip() for b in diff.locator("b").all_text_contents()] == ["C · 编译提前", "Python · 运行时解释"]
    expect(diff).to_contain_text("hello.c 还一个字都没翻译")
    expect(diff).to_contain_text("点下运行的那一刻")
    assert not [w for w in FORBIDDEN if w in diff.inner_text()]

    for _ in range(3):
        root.locator("[data-pq-ip-next]").click()
    assert diff.get_attribute("data-pq-ip-diff-step") == "3"
    expect(diff).to_contain_text("翻译彻底结束")
    expect(diff).to_contain_text("PVM 此刻才开始逐条取指令")
    shot(pyquest_page, root.locator(".pq-ip__compare"), "interpreter-journey-w02-compare-step3")

    toggle.click()
    expect(toggle).to_have_attribute("aria-checked", "false")
    expect(root).to_have_attribute("data-pq-ip-compare", "off")
    expect(diff).to_be_hidden()
    assert step_of(root) == 3, "开关只切说明，不动步数"


def test_reset_returns_to_idle_and_cancels_playback(pyquest_page: Page, pyquest_url: str) -> None:
    """演示自己的「↺ 重置」：步数、阶段、令牌、控制台、对比开关全部回到初始态（idle）；播放途中重置，旧计时器随之取消——
    等过一步的时间也不会再往前走；容器工具条的「重置」= 卸载后重新挂载，同样 idle；「返回地图」切屏时实例卸载。"""
    host = open_demo_beat(pyquest_page, pyquest_url)
    root = demo_root(pyquest_page, host)
    nxt = root.locator("[data-pq-ip-next]")
    nxt.click()
    nxt.click()
    root.locator("[data-pq-ip-compare-switch]").click()
    assert lit(root, "c") == ["c1", "c2"] and root.get_attribute("data-pq-ip-compare") == "on"

    root.locator("[data-pq-ip-reset]").click()
    expect(root).to_have_attribute("data-pq-ip-state", "idle")
    assert step_of(root) == 0 and lit(root, "c") == [] and lit(root, "py") == []
    assert token_opacity(root, "c") == "0" and token_opacity(root, "py") == "0"
    assert console_lines(root, "c") == [C_COMMAND] and console_lines(root, "py") == [PY_COMMAND]
    expect(root.locator(".pq-ip__idx")).to_have_text("STEP 0 / 7")
    expect(root.locator("[data-pq-ip-stepno]")).to_have_text("0 / 7")
    assert root.locator("[data-pq-ip-prog]").get_attribute("aria-valuenow") == "0"
    expect(root.locator("[data-pq-ip-play]")).to_have_text("▶ 播放")
    expect(root.locator("[data-pq-ip-prev]")).to_be_disabled()
    expect(root).to_have_attribute("data-pq-ip-compare", "off")
    expect(root.locator("[data-pq-ip-diff]")).to_be_hidden()

    root.locator("[data-pq-ip-play]").click()
    wait_step(root, 1)
    root.locator("[data-pq-ip-reset]").click()
    expect(root).to_have_attribute("data-pq-ip-state", "idle")
    pyquest_page.wait_for_timeout(2_500)  # 超过一步（0.7 + 0.9 s）
    assert step_of(root) == 0 and lit(root, "c") == [], "重置后旧实例的节奏不再推进"
    expect(root).to_have_attribute("data-pq-ip-state", "idle")

    nxt.click()
    host.locator(".pq-native__bar").get_by_role("button", name=re.compile("^重置")).click()
    expect(host).to_have_attribute("data-pq-native-state", "ready")
    root = demo_root(pyquest_page, host)
    expect(root).to_have_attribute("data-pq-ip-state", "idle")
    assert step_of(root) == 0 and console_lines(root, "py") == [PY_COMMAND]
    assert pyquest_page.evaluate("() => PyQuestNative.active().map(i => i.id)") == [NATIVE]

    pyquest_page.get_by_role("region", name=re.compile(r"^课程旅程 W02")).get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert pyquest_page.evaluate("() => PyQuestNative.active()") == [], "切屏：原生实例卸载"


# ---------------------------------------------------------------- seam 2：实验室场景

RIGHT = re.compile(r"^先编译成字节码")  # 验证题的两个选项开头（选项顺序由档案种子洗出，按文本选）
WRONG = re.compile(r"^先编译成机器码")


def test_lab_scene_mounts_the_native_demo_and_keeps_its_reward_logic(pyquest_page: Page, pyquest_url: str) -> None:
    """W01 通关档案进解释器之旅：m1-interpreter 注册为 kind=native（简报仍点名「播放」「下一步 →」），
    操作区挂原生解释器流水线（同一份注册、无 iframe），实验室宽操作区里是两条路线左右排的 wide 版式；演示能步进；
    验证题照旧——未选不得提交、答错不发金币、答对完成 +50 且只发一次、重做 +0；离开场景时原生实例卸载。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture(FIXTURE))
    before = coin_value(pyquest_page)
    contract = pyquest_page.evaluate(
        "id => { const s = PyQuestLabs.byId('lab-m1').scenes.find(x => x.id === id); return s && { kind: s.kind, title: s.title, brief: s.brief }; }",
        SCENE_ID,
    )
    assert contract is not None and contract["kind"] == "native" and contract["title"] == SCENE_TITLE, "原生演示承载的包装场景：kind=native"
    assert "播放" in contract["brief"] and "下一步 →" in contract["brief"], "简报里的控件名与演示一致"

    scene = open_lab_scene(pyquest_page, LAB[0], SCENE_ID)
    expect(scene).to_have_attribute("data-pq-scene-id", SCENE_ID)
    expect(scene.locator("iframe")).to_have_count(0), "场景里没有 iframe"
    host = scene.locator(f"[data-pq-challenge] [data-pq-native='{NATIVE}']")
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    expect(host.locator(".pq-native__bar .pq-native__title")).to_have_text("交互演示 · 编译 vs 解释")
    root = host.locator("[data-pq-ip]")
    expect(root).to_have_attribute("data-pq-ip-layout", "wide")
    assert root.locator("[data-pq-ip-lane='c']").bounding_box()["y"] == root.locator("[data-pq-ip-lane='py']").bounding_box()["y"], "宽版式：两条路线左右排"
    assert pyquest_page.evaluate("() => PyQuestNative.active().map(i => i.id)") == [NATIVE]
    root.locator("[data-pq-ip-next]").click()
    root.locator("[data-pq-ip-next]").click()
    assert step_of(root) == 2 and token_text(root, "c") == "hello.i" and token_text(root, "py") == "hello.pyc"
    shot(pyquest_page, host, "interpreter-lab-m1-step2")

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
    expect(scene.locator("[data-pq-explanation]")).to_contain_text("两段式")
    assert coin_value(pyquest_page) == before + 50, "首次完成 +50"
    labs = pyquest_page.evaluate("key => JSON.parse(localStorage.getItem(key))", ARCHIVE_KEY)["labs"][LAB[0]]
    assert labs["scenes"][SCENE_ID] == {"done": True, "attempts": 2} and labs["rewarded"] == [SCENE_ID]

    scene.get_by_role("button", name="返回实验室", exact=True).click()
    assert pyquest_page.evaluate("() => PyQuestNative.active()") == [], "离开场景：原生实例卸载"
    lab = pyquest_page.get_by_role("region", name=LAB[1], exact=True)
    lab.locator(f"[data-pq-scene='{SCENE_ID}']").get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name=SCENE_TITLE, exact=True)
    expect(scene.locator(f"[data-pq-challenge] [data-pq-native='{NATIVE}']")).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    assert step_of(scene.locator("[data-pq-ip]")) == 0, "重做：演示从第 0 步开始"
    scene.get_by_role("radio", name=RIGHT).check()
    pyquest_page.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("回答正确")
    assert coin_value(pyquest_page) == before + 50, "重复完成不再发放"


# ---------------------------------------------------------------- 键盘 · 窄屏 · 动效减弱


def test_every_control_is_keyboard_operable_without_changing_the_beat(pyquest_page: Page, pyquest_url: str) -> None:
    """全程只用键盘：「▶ 播放」Enter 开始、再 Enter 暂停；「下一步 →」/「← 上一步」Enter 步进 / 回退；对比开关 Space 切换；
    「↺ 重置」Enter 归零；焦点在演示里按方向键不会触发旅程的「← → 换拍」（原生演示里的按键归演示自己）。"""
    host = open_demo_beat(pyquest_page, pyquest_url)
    root = demo_root(pyquest_page, host)
    region = pyquest_page.get_by_role("region", name=re.compile(r"^课程旅程 W02"))
    progress = region.get_attribute("data-pq-progress")
    play, nxt, prev = root.locator("[data-pq-ip-play]"), root.locator("[data-pq-ip-next]"), root.locator("[data-pq-ip-prev]")

    play.focus()
    pyquest_page.keyboard.press("Enter")
    expect(root).to_have_attribute("data-pq-ip-state", "playing")
    expect(play).to_have_text("⏸ 暂停")
    pyquest_page.keyboard.press("Enter")
    expect(root).to_have_attribute("data-pq-ip-state", "paused")
    expect(play).to_have_text("▶ 播放")
    assert step_of(root) == 0

    nxt.focus()
    pyquest_page.keyboard.press("Enter")
    expect(root.locator("[data-pq-ip-stepno]")).to_have_text("1 / 7")
    pyquest_page.keyboard.press("Enter")
    expect(root.locator("[data-pq-ip-stepno]")).to_have_text("2 / 7")
    pyquest_page.keyboard.press("ArrowRight")  # 演示里的方向键：既不步进，也不翻拍
    assert step_of(root) == 2 and region.get_attribute("data-pq-progress") == progress
    prev.focus()
    pyquest_page.keyboard.press("Enter")
    expect(root.locator("[data-pq-ip-stepno]")).to_have_text("1 / 7")

    toggle = root.locator("[data-pq-ip-compare-switch]")
    toggle.focus()
    pyquest_page.keyboard.press("Space")
    expect(toggle).to_have_attribute("aria-checked", "true")
    expect(root.locator("[data-pq-ip-diff]")).to_be_visible()

    reset = root.locator("[data-pq-ip-reset]")
    reset.focus()
    pyquest_page.keyboard.press("Enter")
    expect(root).to_have_attribute("data-pq-ip-state", "idle")
    expect(toggle).to_have_attribute("aria-checked", "false")
    assert region.get_attribute("data-pq-progress") == progress, "全程没有换拍"
    assert pyquest_page.evaluate("() => document.activeElement.closest('[data-pq-ip]') !== null"), "焦点仍在演示里"


def test_narrow_viewport_has_no_horizontal_overflow(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：旅程里的原生演示切成单列（两条路线上下排、阶段盒再收一档），起步、走完 7 步、「展开」弹层三处都没有横向溢出。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    host = open_demo_beat(pyquest_page, pyquest_url)
    root = demo_root(pyquest_page, host)
    expect(root).to_have_attribute("data-pq-ip-layout", "stack")

    def no_overflow(target: Locator) -> None:
        assert target.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), "容器内无横向溢出"
        assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "文档无横向滚动"

    no_overflow(root)
    shot(pyquest_page, root, "interpreter-narrow-390-idle")
    for _ in range(7):
        root.locator("[data-pq-ip-next]").click()
    assert step_of(root) == 7
    no_overflow(root)
    for sel in ("[data-pq-ip-lane='c'] .pq-ip__track", "[data-pq-ip-lane='py'] .pq-ip__track", "[data-pq-ip-console='py']", ".pq-ip__ctrl", ".pq-ip__compare"):
        box = root.locator(sel).bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, sel
    shot(pyquest_page, root, "interpreter-narrow-390-done")

    host.locator(".pq-native__bar").get_by_role("button", name="展开").click()
    dialog = pyquest_page.get_by_role("dialog", name="展开 · 交互演示：编译 vs 解释")
    big = dialog.locator("[data-pq-ip]")
    expect(big).to_have_attribute("data-pq-ip-layout", "stack")
    no_overflow(dialog)
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)


def test_reduced_motion_shows_each_step_s_end_state_without_sliding(pyquest_page: Page, pyquest_url: str) -> None:
    """prefers-reduced-motion：令牌不滑动、不弹出，一步到位落在当前阶段的中心；亮起 / 控制台 / 说明与常规动效一致，播放照常走完。"""
    pyquest_page.emulate_media(reduced_motion="reduce")
    root = demo_root(pyquest_page, open_demo_beat(pyquest_page, pyquest_url))
    expect(pyquest_page.locator(f"{GAME}")).to_have_class(re.compile(r"\bpq-reduced-motion\b"))
    root.locator("[data-pq-ip-next]").click()
    token = root.locator("[data-pq-ip-token='c']")
    assert token.evaluate("el => getComputedStyle(el).transitionDuration") == "0s", "不滑动"
    assert_centered(root, "c", "c1")  # 不等动画：立即落位
    assert_centered(root, "py", "py1")
    expect(token).not_to_have_class(re.compile(r"\bis-pop\b"))
    root.locator("[data-pq-ip-next]").click()
    assert token_text(root, "c") == "hello.i" and not token.evaluate("el => el.classList.contains('is-pop')"), "换形态也不弹出"
    assert_centered(root, "c", "c2")
    assert lit(root, "c") == ["c1", "c2"] and console_lines(root, "py") == PY_CONSOLE_AT_END[:3]

    root.locator("[data-pq-ip-play]").click()
    expect(root).to_have_attribute("data-pq-ip-state", "done", timeout=20_000)
    assert lit(root, "c") == ["c1", "c2", "c3", "c4", "c5", "c6"] and console_lines(root, "c") == C_CONSOLE_AT_END


# ---------------------------------------------------------------- 保真：与原件并列截图

ORIGINAL = "/python/demos/interpreter.html"


def drive_original(page: Page, start: int, end: int) -> None:
    """把原件从第 start 步逐下「下一步 →」驱动到第 end 步。一下一等：原件连点会丢步（GSAP tweenTo 正在途中的
    下一下不从当前拍起算），且它的单步模式走在 requestAnimationFrame 上——后台标签页的 rAF 会停，所以先把原件切到前台。"""
    page.bring_to_front()
    page.wait_for_selector("#btnNext")
    page.wait_for_function("n => document.querySelector('#stepNo').textContent.trim() === n + ' / 7'", arg=start, timeout=10_000)
    for i in range(start + 1, end + 1):
        page.click("#btnNext")
        page.wait_for_function("n => document.querySelector('#stepNo').textContent.trim() === n + ' / 7'", arg=i, timeout=10_000)
        page.wait_for_timeout(800)  # tweenTo 0.6 s：上一步的令牌滑到位


def original_state(page: Page) -> dict:
    return page.evaluate(
        """() => ({ lit: [...document.querySelectorAll('.lane')].map(l => l.querySelectorAll('.stage.on').length),
            tokens: [document.querySelector('#tokC').textContent, document.querySelector('#tokP').textContent],
            caption: document.querySelector('#caption').textContent,
            consoles: [document.querySelector('#conC').textContent, document.querySelector('#conP').textContent] })"""
    )


def squeeze(text: str) -> str:
    return "".join(text.split())


def test_fidelity_side_by_side_with_the_original(pyquest_page: Page, pyquest_url: str) -> None:
    """保真证据：原件 interpreter.html 在第二个页面里、原生演示在「展开」弹层里（两条路线左右排，与原件同构），
    都用「下一步 →」驱动到同一步（第 3 步、走完第 7 步），核对教学状态一致——亮起的阶段数、令牌文字、说明文本、
    控制台逐行——各截一张再拼成并列图。原件单步模式的令牌滞后一步（GSAP 的 tweenTo 停在标签上，令牌动画从标签
    才开始），原生演示的令牌与说明同步到位，这是有意差异。截图落 test-results/screenshots/native/，
    并拷贝到仓库外的 checkpoints 目录。"""
    pyquest_page.set_viewport_size({"width": 1440, "height": 1000})  # 弹层占满视口：原生演示整块可见
    host = open_demo_beat(pyquest_page, pyquest_url)
    host.locator(".pq-native__bar").get_by_role("button", name="展开").click()
    dialog = pyquest_page.get_by_role("dialog", name="展开 · 交互演示：编译 vs 解释")
    root = dialog.locator("[data-pq-ip]")
    expect(root).to_have_attribute("data-pq-ip-layout", "wide")

    original = pyquest_page.context.new_page()
    original.set_viewport_size({"width": 1366, "height": 900})
    original.goto(pyquest_url.rsplit("/pyquest/", 1)[0] + "/" + ORIGINAL.lstrip("/"))

    made: list[Path] = []
    current = 0
    for name, step in (("step3", 3), ("done", 7)):
        drive_original(original, current, step)
        made.append(SHOTS / f"interpreter-original-{name}.png")
        original.locator(".wrap").screenshot(path=str(made[-1]))
        pyquest_page.bring_to_front()
        for _ in range(step - current):
            root.locator("[data-pq-ip-next]").click()
        current = step
        pyquest_page.wait_for_timeout(750)
        made.append(SHOTS / f"interpreter-native-{name}.png")
        dialog.screenshot(path=str(made[-1]))

        theirs = original_state(original)
        assert theirs["lit"] == [min(step, 6), min(step, 6)] == [len(lit(root, "c")), len(lit(root, "py"))], "两条路线亮起的阶段数一致"
        assert theirs["tokens"] == [token_text(root, "c"), token_text(root, "py")], "令牌文字一致（原件 TOK_C / TOK_P）"
        assert squeeze(theirs["caption"]) == squeeze(root.locator("[data-pq-ip-caption]").inner_text()), "说明文本一致（原件 8 段文案）"
        # 控制台：原件的命令行没有换行，第一行输出会粘在命令后面；原生演示每行独立——比内容（忽略空白），不比换行
        for lane, console in zip(("c", "py"), theirs["consoles"]):
            assert squeeze(console) == squeeze("".join(console_lines(root, lane))), f"{lane} 控制台内容一致"
        made.append(side_by_side(pyquest_page, name))
        print(f"\n保真截图：{made[-1]}")

    original.close()
    keep(*made)


def side_by_side(page: Page, name: str) -> Path:
    """把两张截图拼成一张并列图（左：原件，右：游戏内原生演示），不加依赖，直接在浏览器里排版截图。"""
    left = base64.b64encode((SHOTS / f"interpreter-original-{name}.png").read_bytes()).decode()
    right = base64.b64encode((SHOTS / f"interpreter-native-{name}.png").read_bytes()).decode()
    compose = page.context.new_page()
    compose.set_viewport_size({"width": 2600, "height": 1400})
    compose.set_content(
        "<body style='margin:0;padding:16px;background:#222;font:600 18px sans-serif;color:#eee'>"
        "<div style='display:flex;gap:16px;align-items:flex-start'>"
        f"<figure style='margin:0'><figcaption style='padding:4px 0'>原件 interpreter.html</figcaption><img src='data:image/png;base64,{left}'></figure>"
        f"<figure style='margin:0'><figcaption style='padding:4px 0'>游戏内原生演示（#81）</figcaption><img src='data:image/png;base64,{right}'></figure>"
        "</div></body>"
    )
    compose.wait_for_load_state("load")
    out = SHOTS / f"interpreter-side-by-side-{name}.png"
    compose.screenshot(path=str(out), full_page=True)
    compose.close()
    return out
