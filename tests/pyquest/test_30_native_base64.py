"""T30 · 原生演示：Base64 重排台（#82，GDD §7「原生演示」）

把 docs/python/demos/base64.html 的全部教学交互在《蟒蛇远征》内重制（不含 iframe，不改原件）：
字符 → 字节值 → 8 位比特流 → 6 位重排（比特飞进新格子、补零、= 占位）→ 组值 → RFC 4648 查表 → Base64 输出，
七步动画（自动播放 / 上一步 / 下一步）每步一句说明，自定义输入实时重算。课程旅程 W03 的 demo 节拍与
实验室 lab-m2 的 m2-base64 场景都挂同一份注册（id = base64-encoder）。

接缝（seam，与 #82 工单一致）
  seam 1（浏览器）：课程旅程 W03 的 demo 节拍带 native=base64-encoder → div.pq-native[data-pq-native=base64-encoder]
                     内无 iframe；默认输入「Man」走完七步得到 TWFu（与 Python 的 base64 模块一致）；改输入实时重算
                     （ASCII 与多字节 UTF-8）；下一步按序点亮并出说明；补位（=）有解释；重置回到 idle；键盘可操作；390px 无溢出
  seam 2（浏览器）：实验室场景 m2-base64 在操作区挂同一原生演示；验证题与奖励逻辑不变（答对 +50 仅一次）
  seam 3（纯数据）：schema.validate_journey —— demo 节拍带 native 时按 NATIVE_SOURCE 映射满足「课件嵌入演示
                     必须由 demo 节拍承接」的规则
  保真：原件在第二个页面里被驱动到同一状态（同输入、同一步），与原生演示并列截图到 test-results/screenshots/native/

原生演示的 DOM 契约（div.pq-b64[data-pq-b64]，只依赖 data-pq-* 与可见文本）
  data-pq-b64-state=idle|playing|paused|done   data-pq-b64-step=0..6（当前步：0..k 行全部亮起）
  data-pq-b64-eq=<n>（= 占位数）  data-pq-b64-pad=<n>（补零位数）  data-pq-b64-layout=stack|mid|wide
  input[data-pq-b64-input]                输入（maxlength 3，默认 Man）
  button[data-pq-b64-preset=<text>]        预设：Man / Py / A / 荷（文本 = 输入；点击 = 填入并自动播放）
  section[data-pq-b64-row=0..6][data-pq-on=true|false]   七行：0 字符 1 字节值 2 比特流 3 重排 4 组值 5 码表 6 输出
    [data-pq-b64-byte=<十进制>]           字节值（文本 = 十进制 + 0x 十六进制）
    [data-pq-b64-bit=<i>][data-pq-b64-fly=true|false]     第 i 位比特（文本 0/1）；重排后 fly=true（飞进 6 位格）
    [data-pq-b64-padzero]                 补零位（灰色 0）   [data-pq-b64-eqbox]  = 占位格
    [data-pq-b64-val=<组值>]              组值（十进制）
    [data-pq-b64-idx=<0..63>][data-pq-hit=true|false]     码表格子（文本 = 字符 + 下标）；本步用到的格子高亮
    [data-pq-b64-output=<TWFu>]           Base64 输出（含 =）；格内 span[data-pq-b64-letter]
  p[data-pq-b64-padnote]                  补位说明（输入不足 3 字节时）
  p.pq-serif[data-pq-b64-caption][role=status] > span[data-pq-b64-stepidx]「STEP k / 6」   每步一句说明
  button[data-pq-b64-play]                「▶ 自动播放」/「⏸ 暂停」/「▶ 重播」
  button[data-pq-b64-prev] / [data-pq-b64-next] / [data-pq-b64-restart]   上一步 / 下一步 / 重置
  div[role=progressbar][data-pq-b64-progress][aria-valuenow=k+1]   span[data-pq-b64-stepno]「k+1 / 7」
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
FIXTURES = Path(__file__).parent / "fixtures"
GAME_DIR = ROOT / "docs" / "pyquest" / "game"
DOCS_ROOT = ROOT / "docs"
SHOTS = ROOT / "test-results" / "screenshots" / "native"
CHECKPOINTS = Path(r"D:\workspace\pyquest-notes\checkpoints\native")  # test-results 会被清：保真截图另存一份

NATIVE = "base64-encoder"
WEEK = "w03"
BEAT = "w03-b13"
BEAT_TITLE = "Manim 风格演示：Base64 编码原理"
ACCENT = "#6b3fa0"  # 王城核心（W03）地区色
SCENE_ID = "m2-base64"
SCENE_TITLE = "Base64 重排台"
LAB = ("lab-m2", "对象空间")
FORBIDDEN = ("成绩构成", "评分比例", "考核方式")
ARCHIVE_KEY = "pyquest:archive:v1"

# 期望值来自独立事实源：Python 的 base64 模块 + 手算的工作示例（RFC 4648）
EXPECTED = {
    "Man": dict(out="TWFu", bytes=[77, 97, 110], bits="010011010110000101101110", vals=[19, 22, 5, 46], pad=0, eq=0),
    "Py": dict(out="UHk=", bytes=[80, 121], bits="0101000001111001", vals=[20, 7, 36], pad=2, eq=1),
    "A": dict(out="QQ==", bytes=[65], bits="01000001", vals=[16, 16], pad=4, eq=2),
    "荷": dict(out="6I23", bytes=[232, 141, 183], bits="111010001000110110110111", vals=[58, 8, 54, 55], pad=0, eq=0),
}
ROW_TITLES = ["字符", "字节值", "二进制位流 · 8 bit 一组", "重新分组 · 6 bit 一组", "组值（十进制）", "查表（RFC 4648 码表）", "Base64 输出"]  # 原件七个小节名
CAPTIONS = [  # 原件七句说明的锚文本（照搬）
    "起点：把要编码的字符排成一排",
    "每个字符对应一个字节值",
    "把每个字节写成",
    "关键一步：比特流",
    "每组 6 位换算成十进制",
    "拿着组值去查 RFC 4648 码表",
    "规律：每 3 字节输入 → 4 字符输出",
]
STEPS = len(CAPTIONS)
LAST_STEP = STEPS - 1
RIGHT = re.compile(r"^3 个字节共 24 比特")
WRONG = re.compile(r"^Base64 把每个字符加密")


def b64(text: str) -> str:
    """独立事实源：Python 标准库。"""
    return base64.b64encode(text.encode("utf-8")).decode("ascii")


for _text, _spec in EXPECTED.items():  # 工作示例自检：手算的中间量与标准库一致
    assert _spec["out"] == b64(_text), _text
    assert "".join(f"{b:08b}" for b in _spec["bytes"]) == _spec["bits"], _text


# ---------------------------------------------------------------- 驱动小工具


def beat_index() -> int:
    return next(i for i, b in enumerate(journey(WEEK)["beats"]) if b["id"] == BEAT)


def open_base64_beat(page: Page, pyquest_url: str) -> Locator:
    """W01–W02 通关档案 → W03 课程旅程 → Base64 演示拍；返回 div.pq-native[data-pq-native=base64-encoder]。"""
    enter_map(page, pyquest_url, "archive-w01-w02-done.json")
    region = open_journey(page, WEEK)
    region.locator("[data-pq-journey-tick]").nth(beat_index()).click()
    article = region.locator(f"[data-pq-beat='{BEAT}']")
    expect(article).to_have_attribute("data-pq-beat-kind", "demo")
    host = article.locator(f"[data-pq-native='{NATIVE}']")
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    return host


def root_of(host: Locator) -> Locator:
    return host.locator("[data-pq-b64]")


def lit_rows(root: Locator) -> list[int]:
    return root.locator("[data-pq-b64-row][data-pq-on='true']").evaluate_all("els => els.map(e => Number(e.dataset.pqB64Row))")


def next_step(root: Locator, times: int = 1) -> None:
    for _ in range(times):
        root.locator("[data-pq-b64-next]").click()


def step_to_done(root: Locator) -> None:
    """用「下一步」走到第 6 步（输出亮起）。"""
    step = int(root.get_attribute("data-pq-b64-step") or 0)
    next_step(root, STEPS - 1 - step)
    expect(root).to_have_attribute("data-pq-b64-state", "done")


def set_input(root: Locator, text: str) -> None:
    """改输入（触发 input 事件 → 实时重算 → 回到第 0 步）。"""
    root.locator("[data-pq-b64-input]").fill(text)
    expect(root.locator("[data-pq-b64-input]")).to_have_value(text)


def shot(page: Page, target: Locator, name: str) -> Path:
    SHOTS.mkdir(parents=True, exist_ok=True)
    out = SHOTS / f"{name}.png"
    target.screenshot(path=str(out))
    return out


# ---------------------------------------------------------------- seam 3：内容校验器


def test_schema_native_beat_satisfies_the_deck_demo_rule_through_native_source() -> None:
    """demo 节拍带 native=base64-encoder（NATIVE_SOURCE 映射到 base64.html）即承接了课件里嵌入的 base64.html；
    未映射的原生 id 不算承接——课件嵌了演示却没有指向它的 demo 节拍（src 或已登记的 native）时报错。"""
    data = json.loads(json.dumps(journey(WEEK)))
    beat = next(b for b in data["beats"] if b["id"] == BEAT)
    assert beat["native"] == NATIVE and "src" not in beat, "W03 的 Base64 演示节拍改为原生演示"
    assert not validate_journey(data, docs_root=DOCS_ROOT), validate_journey(data, docs_root=DOCS_ROOT)

    unmapped = json.loads(json.dumps(data))
    unmapped["beats"][beat_index()] = {**unmapped["beats"][beat_index()], "native": "native-example"}
    errors = validate_journey(unmapped, docs_root=DOCS_ROOT)
    assert errors and any("/python/demos/base64.html" in e and "demo 节拍" in e for e in errors), errors

    unknown_native_id = json.loads(json.dumps(data))
    unknown_native_id["beats"][beat_index()] = {**unknown_native_id["beats"][beat_index()], "native": "Base64"}
    assert any("必须是原生演示 id" in e for e in validate_journey(unknown_native_id))


def test_w03_journey_keeps_the_beat_count_title_and_hint() -> None:
    """只改 Base64 节拍的承载方式：id / 标题 / 提示保留、src 换成 native，节拍数不变；文案不写评分政策。"""
    data = json.loads((GAME_DIR / f"{WEEK}.journey.json").read_text(encoding="utf-8"))
    beat = next(b for b in data["beats"] if b["id"] == BEAT)
    assert len(data["beats"]) == 14
    assert beat["kind"] == "demo" and beat["native"] == NATIVE
    assert beat["title"] == BEAT_TITLE and beat["hint"]
    assert "手搓 Base64" in beat["hint"], "沿用课件对经典作业的口径"
    text = json.dumps(data, ensure_ascii=False)
    assert not [word for word in FORBIDDEN if word in text], "页面文案不写成绩构成 / 评分比例 / 考核方式"


# ---------------------------------------------------------------- seam 1：课程旅程里的原生演示


def test_journey_renders_the_base64_demo_natively_without_iframe(pyquest_page: Page, pyquest_url: str) -> None:
    """W03 第 13 拍：容器 div.pq-native[data-pq-native=base64-encoder] 就绪，节拍里没有 iframe；
    初始 idle（第 0 步）：只有「字符」行亮起——M a n 排成一排，码表 64 格可见但没有高亮，说明行是原件的 STEP 0；
    预设 Man / Py / A / 荷→?、自动播放 / 上一步 / 下一步 / 重置、进度 1 / 7 齐备；带上课件对经典作业的口径；全程不发金币。"""
    host = open_base64_beat(pyquest_page, pyquest_url)
    article = pyquest_page.locator(f"[data-pq-beat='{BEAT}']")
    expect(article.locator("iframe")).to_have_count(0), "原生演示不含 iframe"
    expect(host.locator(".pq-native__bar .pq-native__title")).to_have_text(BEAT_TITLE)
    assert host.evaluate("el => getComputedStyle(el).getPropertyValue('--pq-accent').trim()") == ACCENT, "王城核心地区色"
    root = root_of(host)
    expect(root).to_have_attribute("data-pq-b64-state", "idle")
    expect(root).to_have_attribute("data-pq-b64-step", "0")
    expect(root).to_have_attribute("data-pq-b64-layout", "mid")  # 旅程演示列 ≈ 554px
    expect(root).to_have_attribute("data-pq-b64-eq", "0")
    expect(root).to_have_attribute("data-pq-b64-pad", "0")

    expect(root.locator("[data-pq-b64-input]")).to_have_value("Man")
    presets = root.locator("[data-pq-b64-preset]")
    expect(presets).to_have_count(4)
    assert presets.evaluate_all("els => els.map(e => e.dataset.pqB64Preset)") == ["Man", "Py", "A", "荷"], "预设沿用原件"
    assert presets.all_text_contents() == ["Man", "Py", "A", "荷→?"], "「荷→?」的写法沿用原件"

    rows = root.locator("[data-pq-b64-row]")
    expect(rows).to_have_count(7)
    titles = rows.evaluate_all("els => els.map(e => e.querySelector('.pq-b64__rowtitle').textContent)")
    assert titles == [f"{mark} {name}" for mark, name in zip("①②③④⑤⑥⑦", ROW_TITLES)], "七行沿用原件的小节名"
    assert lit_rows(root) == [0], "第 0 步：只有「字符」行亮起"
    assert root.locator("[data-pq-b64-row='0'] [data-pq-b64-char]").all_text_contents() == ["M", "a", "n"]
    expect(root.locator("[data-pq-b64-utf8]")).to_have_count(0), "ASCII 输入没有 UTF-8 注记"
    table = root.locator("[data-pq-b64-idx]")
    expect(table).to_have_count(64)
    assert table.evaluate_all("els => els.map(e => e.dataset.pqHit)") == ["false"] * 64, "初始没有高亮"
    assert table.nth(0).inner_text().split() == ["A", "0"] and table.nth(62).inner_text().split() == ["+", "62"], "码表带下标"

    caption = root.locator("[data-pq-b64-caption]")
    expect(caption).to_have_class(re.compile(r"\bpq-serif\b"))
    expect(caption).to_have_attribute("role", "status")
    expect(root.locator("[data-pq-b64-stepidx]")).to_have_text("STEP 0 / 6")
    assert CAPTIONS[0] in caption.inner_text()

    expect(root.locator("[data-pq-b64-play]")).to_have_text("▶ 自动播放")
    expect(root.locator("[data-pq-b64-prev]")).to_be_disabled()
    expect(root.locator("[data-pq-b64-next]")).to_be_enabled()
    expect(root.locator("[data-pq-b64-next]")).to_have_text("下一步 →")
    expect(root.locator("[data-pq-b64-restart]")).to_have_text("↺ 重置")
    progress = root.locator("[data-pq-b64-progress]")
    expect(progress).to_have_attribute("role", "progressbar")
    assert (progress.get_attribute("aria-valuenow"), progress.get_attribute("aria-valuemax")) == ("1", "7")
    expect(root.locator("[data-pq-b64-stepno]")).to_have_text("1 / 7")
    expect(root.locator("[data-pq-b64-padnote]")).to_be_hidden(), "整除时没有补位说明"

    text = root.inner_text()
    assert "手搓 Base64" in text and "先混个眼熟" in text, "带上课件对经典作业的口径"
    assert "作业②对应" in text and "def base64_encode" in text, "参考代码照搬原件"
    assert not [w for w in FORBIDDEN if w in text], "原生演示文案不写评分政策"
    coins = int(pyquest_page.locator(f"{GAME} [data-pq-coin-value]").inner_text())
    assert coins == json.loads((FIXTURES / "archive-w01-w02-done.json").read_text(encoding="utf-8"))["coins"], "看演示不发金币"
    shot(pyquest_page, host, "b64-journey-w03-idle")


def test_default_input_encodes_man_to_TWFu_through_the_seven_steps(pyquest_page: Page, pyquest_url: str) -> None:
    """默认输入「Man」连按六次「下一步」走到第 6 步：字节值 77 97 110、24 位比特流、6 位分组值 19 22 5 46、
    码表高亮这四格、输出 TWFu——每一步的中间量与 RFC 4648 手算一致，最终输出与 Python 的 base64 模块一致。"""
    root = root_of(open_base64_beat(pyquest_page, pyquest_url))
    spec = EXPECTED["Man"]
    step_to_done(root)
    assert lit_rows(root) == list(range(7)), "七行全部亮起"
    expect(root.locator("[data-pq-b64-play]")).to_have_text("▶ 重播")
    expect(root.locator("[data-pq-b64-next]")).to_be_disabled()
    expect(root.locator("[data-pq-b64-prev]")).to_be_enabled()
    expect(root.locator("[data-pq-b64-stepno]")).to_have_text("7 / 7")

    assert root.locator("[data-pq-b64-byte]").evaluate_all("els => els.map(e => Number(e.dataset.pqB64Byte))") == spec["bytes"]
    assert "0x4D" in root.locator("[data-pq-b64-byte='77']").inner_text(), "字节值附十六进制"
    assert root.locator("[data-pq-b64-bit]").evaluate_all("els => els.map(e => e.textContent).join('')") == spec["bits"]
    assert root.locator("[data-pq-b64-val]").evaluate_all("els => els.map(e => Number(e.dataset.pqB64Val))") == spec["vals"]
    assert root.locator("[data-pq-b64-idx][data-pq-hit='true']").evaluate_all("els => els.map(e => Number(e.dataset.pqB64Idx))") == sorted(spec["vals"])
    assert root.locator("[data-pq-b64-idx][data-pq-hit='true']").all_text_contents() == ["F5", "T19", "W22", "u46"], "高亮格 = 本次用到的字母（码表顺序）"
    expect(root.locator("[data-pq-b64-output]")).to_have_attribute("data-pq-b64-output", spec["out"])
    assert spec["out"] == b64("Man"), "与 Python 的 base64 一致"
    assert root.locator("[data-pq-b64-out]").evaluate_all("els => els.map(e => e.dataset.pqB64Letter)") == list("TWFu"), "一个组一个字符"
    assert root.locator("[data-pq-b64-out]").all_text_contents() == ["1T", "2W", "3F", "4u"], "输出格带位置序号（原件同款）"
    assert CAPTIONS[6] in root.locator("[data-pq-b64-caption]").inner_text() and "TWFu" in root.locator("[data-pq-b64-caption]").inner_text()
    expect(root.locator("[data-pq-b64-padzero]")).to_have_count(0), "24 位整除 6：没有补零"
    expect(root.locator("[data-pq-b64-eqbox]")).to_have_count(0), "4 组整除：没有 = 占位"
    shot(pyquest_page, root, "b64-journey-w03-man-done")


# ---------------------------------------------------------------- seam 1：步进 · 实时重算 · 自动播放


def test_next_step_lights_rows_in_order_with_matching_explanations(pyquest_page: Page, pyquest_url: str) -> None:
    """每按一次「下一步」：多亮一行（① → ② → ③ → ④ → ⑤ → ⑥ → ⑦）、说明行换成那一步的原件文案、进度 +1；
    第 3 步（重排）比特飞进 6 位格、第 5 步（查表）码表才高亮；第 6 步后 done 且「下一步」禁用。
    说明与画面同步（原件的说明比画面快一步，见 native-base64.js 文件头）。"""
    root = root_of(open_base64_beat(pyquest_page, pyquest_url))
    caption = root.locator("[data-pq-b64-caption]")
    for k in range(1, STEPS):
        root.locator("[data-pq-b64-next]").click()
        expect(root).to_have_attribute("data-pq-b64-step", str(k))
        assert lit_rows(root) == list(range(k + 1)), f"第 {k} 步：0..{k} 行亮起"
        expect(root.locator("[data-pq-b64-stepidx]")).to_have_text(f"STEP {k} / 6")
        assert CAPTIONS[k] in caption.inner_text(), f"第 {k} 步的说明"
        expect(root.locator("[data-pq-b64-stepno]")).to_have_text(f"{k + 1} / 7")
        expect(root.locator("[data-pq-b64-progress]")).to_have_attribute("aria-valuenow", str(k + 1))
        assert root.locator("[data-pq-b64-bit][data-pq-b64-fly='true']").count() == (24 if k >= 3 else 0), "比特只在重排步起飞"
        assert root.locator("[data-pq-b64-idx][data-pq-hit='true']").count() == (4 if k >= 5 else 0), "码表只在查表步高亮"
        expect(root).to_have_attribute("data-pq-b64-state", "done" if k == LAST_STEP else "paused")
    # 第 1 步的说明带本次输入的字节值（原件：Man → 77, 97, 110）
    root.locator("[data-pq-b64-prev]").click()
    expect(root.locator("[data-pq-b64-stepidx]")).to_have_text("STEP 5 / 6")
    assert lit_rows(root) == list(range(6)), "上一步：输出行熄灭"
    assert root.locator("[data-pq-b64-idx][data-pq-hit='true']").count() == 4
    root.locator("[data-pq-b64-prev]").click()
    assert root.locator("[data-pq-b64-idx][data-pq-hit='true']").count() == 0, "退回查表步之前：高亮熄灭"
    for _ in range(3):
        root.locator("[data-pq-b64-prev]").click()
    expect(root.locator("[data-pq-b64-stepidx]")).to_have_text("STEP 1 / 6")
    assert "Man → 77, 97, 110" in caption.inner_text()
    assert root.locator("[data-pq-b64-bit][data-pq-b64-fly='true']").count() == 0, "退回重排步之前：比特飞回位流行"
    root.locator("[data-pq-b64-prev]").click()
    expect(root).to_have_attribute("data-pq-b64-state", "idle")
    expect(root.locator("[data-pq-b64-prev]")).to_be_disabled()
    shot(pyquest_page, root, "b64-journey-w03-step1")


def test_bits_fly_from_the_bit_stream_into_the_six_bit_boxes(pyquest_page: Page, pyquest_url: str) -> None:
    """第 3 步：24 个比特竖直平移，落进下方 6 位格的格位里（原件的「比特飞行重组」）——
    每个比特与它目标格位（组内第 i%6 等分格，与位流列同宽）的中心对齐（屏幕像素偏差 ≤ 3px）。"""
    root = root_of(open_base64_beat(pyquest_page, pyquest_url))
    next_step(root, 2)
    before = root.locator("[data-pq-b64-bit='0']").bounding_box()
    next_step(root)  # → 第 3 步
    pyquest_page.wait_for_timeout(1_600)  # 飞行 0.8 s + 错峰 24 × 20 ms
    offsets = root.evaluate(
        """root => {
          const bits = [...root.querySelectorAll('[data-pq-b64-bit]')];
          const groups = [...root.querySelectorAll('[data-pq-b64-group]')];
          return bits.map((bit, i) => {
            const b = bit.getBoundingClientRect();
            const g = groups[Math.floor(i / 6)].getBoundingClientRect();
            const slotW = g.width / 6; // 目标格位 = 格位容器（恰好 6 列）内第 i%6 等分格
            const cx = g.left + slotW * (i % 6) + slotW / 2, cy = g.top + g.height / 2;
            return [Math.abs(b.left + b.width / 2 - cx), Math.abs(b.top + b.height / 2 - cy)];
          });
        }"""
    )
    assert max(max(dx, dy) for dx, dy in offsets) <= 3, offsets
    assert before is not None and before["y"] < root.locator("[data-pq-b64-bit='0']").bounding_box()["y"] - 20, "比特确实向下飞了"
    shot(pyquest_page, root, "b64-journey-w03-regroup")


def test_changing_the_input_recomputes_live_for_ascii_and_multibyte(pyquest_page: Page, pyquest_url: str) -> None:
    """改输入即实时重算并回到第 0 步：「Py」→ UHk=（补 2 个零、1 个 =）、「A」→ QQ==（补 4 个零、2 个 =）、
    「荷」→ 6I23（UTF-3 字节、字符行注记）；走到重排步有针对本次输入的补位说明；输出全部与 Python 的 base64 一致。
    另抽 ab / € / aé 只核对输出（ASCII 与多字节混合）。"""
    root = root_of(open_base64_beat(pyquest_page, pyquest_url))
    step_to_done(root)  # 先走到结果，再改输入：应当回到 idle
    for text in ("Py", "A", "荷"):
        set_input(root, text)
        expect(root).to_have_attribute("data-pq-b64-state", "idle")
        expect(root).to_have_attribute("data-pq-b64-step", "0")
        spec = EXPECTED[text]
        expect(root).to_have_attribute("data-pq-b64-eq", str(spec["eq"]))
        expect(root).to_have_attribute("data-pq-b64-pad", str(spec["pad"]))
        assert lit_rows(root) == [0], "重算后回到第 0 步"
        assert root.locator("[data-pq-b64-byte]").evaluate_all("els => els.map(e => Number(e.dataset.pqB64Byte))") == spec["bytes"]
        expect(root.locator("[data-pq-b64-padnote]")).to_be_hidden(), "没走到重排步：补位说明不显示"
        step_to_done(root)
        expect(root.locator("[data-pq-b64-output]")).to_have_attribute("data-pq-b64-output", spec["out"])
        assert spec["out"] == b64(text)
        assert root.locator("[data-pq-b64-val]").evaluate_all("els => els.map(e => Number(e.dataset.pqB64Val))") == spec["vals"]
        assert root.locator("[data-pq-b64-padzero]").count() == spec["pad"]
        assert root.locator("[data-pq-b64-eqbox]").count() == spec["eq"]
        assert root.locator("[data-pq-b64-letter='=']").count() == spec["eq"]
        note = root.locator("[data-pq-b64-padnote]")
        if spec["eq"]:
            expect(note).to_be_visible()
            body = note.inner_text()
            assert f"补 {spec['pad']} 个 0" in body and f"用 {spec['eq']} 个 = 占位" in body, body
        else:
            expect(note).to_be_hidden()
        shot(pyquest_page, root, f"b64-journey-w03-{ord(text[0]):x}-done")

    set_input(root, "荷")  # 回到 idle 再逐步看多字节的说明
    utf8 = root.locator("[data-pq-b64-utf8]")
    expect(utf8).to_have_text("'荷'（UTF-8 占 3 字节）")
    assert root.locator("[data-pq-b64-row='0'] [data-pq-b64-char]").all_text_contents() == ["·", "·", "·"]
    next_step(root)
    assert "不是 ASCII" in root.locator("[data-pq-b64-caption]").inner_text() and "3 个字节" in root.locator("[data-pq-b64-caption]").inner_text()
    expect(root.locator("[data-pq-b64-row='0'] [data-pq-b64-utf8]")).to_have_count(1)

    for text in ("ab", "€", "aé"):
        set_input(root, text)
        step_to_done(root)
        expect(root.locator("[data-pq-b64-output]")).to_have_attribute("data-pq-b64-output", b64(text))


def test_preset_clicks_fill_the_input_and_autoplay_to_the_end(pyquest_page: Page, pyquest_url: str) -> None:
    """预设芯片 = 填入输入并自动播放（原件行为）：点「A」后立刻 playing，约 8 s 内七行全部亮起、done、输出 QQ==。"""
    root = root_of(open_base64_beat(pyquest_page, pyquest_url))
    root.locator("[data-pq-b64-preset='A']").click()
    expect(root.locator("[data-pq-b64-input]")).to_have_value("A")
    expect(root).to_have_attribute("data-pq-b64-state", "playing")
    expect(root.locator("[data-pq-b64-play]")).to_have_text("⏸ 暂停")
    expect(root).to_have_attribute("data-pq-b64-state", "done", timeout=15_000)
    assert lit_rows(root) == list(range(7))
    expect(root.locator("[data-pq-b64-output]")).to_have_attribute("data-pq-b64-output", "QQ==")
    expect(root.locator("[data-pq-b64-play]")).to_have_text("▶ 重播")
    assert b64("A") == "QQ=="


def test_play_pauses_resumes_and_replays(pyquest_page: Page, pyquest_url: str) -> None:
    """「▶ 自动播放」可暂停（停在当前步、状态 paused）、再按续播到 done；done 后再按从头重播；
    输入框里按 Enter 同样开始自动播放。"""
    root = root_of(open_base64_beat(pyquest_page, pyquest_url))
    play = root.locator("[data-pq-b64-play]")
    play.click()
    expect(root).to_have_attribute("data-pq-b64-state", "playing")
    pyquest_page.wait_for_function(
        "sel => Number(document.querySelector(sel).getAttribute('data-pq-b64-step')) >= 2", arg=f"{GAME} [data-pq-b64]", timeout=10_000
    )
    play.click()
    expect(root).to_have_attribute("data-pq-b64-state", "paused")
    paused_step = int(root.get_attribute("data-pq-b64-step"))
    expect(play).to_have_text("▶ 自动播放")
    pyquest_page.wait_for_timeout(2_500)  # 超过任一步的停留：暂停后不再前进
    assert int(root.get_attribute("data-pq-b64-step")) == paused_step, "暂停后停住"

    play.click()  # 续播
    expect(root).to_have_attribute("data-pq-b64-state", "done", timeout=15_000)
    play.click()  # 重播：从第 0 步重新开始
    expect(root).to_have_attribute("data-pq-b64-state", "playing")
    expect(root).to_have_attribute("data-pq-b64-step", "0")
    expect(root).to_have_attribute("data-pq-b64-state", "done", timeout=15_000)

    set_input(root, "Py")
    inp = root.locator("[data-pq-b64-input]")
    inp.focus()
    inp.press("Enter")
    expect(root).to_have_attribute("data-pq-b64-state", "playing")
    expect(root).to_have_attribute("data-pq-b64-state", "done", timeout=15_000)
    expect(root.locator("[data-pq-b64-output]")).to_have_attribute("data-pq-b64-output", "UHk=")


# ---------------------------------------------------------------- seam 2：实验室场景


def test_lab_scene_mounts_the_native_demo_and_keeps_its_reward_logic(pyquest_page: Page, pyquest_url: str) -> None:
    """W01–W08 通关档案进对象空间：m2-base64 的操作区挂的是原生 Base64 重排台（同一份注册、无 iframe），
    在实验室的宽操作区里是 wide 版式；预设「Py」自动播放到 UHk= 并解释补位；验证题照旧——未选不得提交、答错不发金币、
    答对完成 +50 且只发一次、重做 +0；离开场景时原生实例卸载。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-w08-done.json"))
    before = coin_value(pyquest_page)
    contract = pyquest_page.evaluate(
        "id => { const s = PyQuestLabs.byId('lab-m2').scenes.find(x => x.id === id); return s && { kind: s.kind, title: s.title }; }",
        SCENE_ID,
    )
    assert contract == {"kind": "native", "title": SCENE_TITLE}, "原生演示承载的包装场景：kind=native"

    scene = open_lab_scene(pyquest_page, LAB[0], SCENE_ID)
    expect(scene.locator("iframe")).to_have_count(0), "场景里没有 iframe"
    host = scene.locator("[data-pq-challenge] [data-pq-native='base64-encoder']")
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    expect(host.locator(".pq-native__bar .pq-native__title")).to_have_text("Manim 风格演示 · Base64 编码原理")
    root = host.locator("[data-pq-b64]")
    expect(root).to_have_attribute("data-pq-b64-layout", "wide")
    assert pyquest_page.evaluate("() => PyQuestNative.active().map(i => i.id)") == ["base64-encoder"]
    root.locator("[data-pq-b64-preset='Py']").click()
    expect(root).to_have_attribute("data-pq-b64-state", "done", timeout=15_000)
    expect(root.locator("[data-pq-b64-output]")).to_have_attribute("data-pq-b64-output", "UHk=")
    expect(root.locator("[data-pq-b64-eqbox]")).to_have_count(1)
    expect(root.locator("[data-pq-b64-padnote]")).to_contain_text("1 个 = 占位")
    shot(pyquest_page, host, "b64-lab-m2-py-done")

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
    expect(scene.locator("[data-pq-explanation]")).to_contain_text("Base64 是编码不是加密")
    assert coin_value(pyquest_page) == before + 50, "首次完成 +50"
    labs = pyquest_page.evaluate("key => JSON.parse(localStorage.getItem(key))", ARCHIVE_KEY)["labs"][LAB[0]]
    assert labs["scenes"][SCENE_ID] == {"done": True, "attempts": 2} and labs["rewarded"] == [SCENE_ID]

    scene.get_by_role("button", name="返回实验室", exact=True).click()
    assert pyquest_page.evaluate("() => PyQuestNative.active()") == [], "离开场景：原生实例卸载"
    lab = pyquest_page.get_by_role("region", name=LAB[1], exact=True)
    lab.locator(f"[data-pq-scene='{SCENE_ID}']").get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name=SCENE_TITLE, exact=True)
    expect(scene.locator("[data-pq-challenge] [data-pq-native='base64-encoder']")).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    scene.get_by_role("radio", name=RIGHT).check()
    pyquest_page.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("回答正确")
    assert coin_value(pyquest_page) == before + 50, "重复完成不再发放"


# ---------------------------------------------------------------- 键盘 · 重置 / 卸载 · 窄屏 · 动效减弱


def test_every_control_is_keyboard_operable_without_changing_the_beat(pyquest_page: Page, pyquest_url: str) -> None:
    """全程只用键盘：输入框里打字实时重算、Enter 自动播放；预设芯片 Enter 填入并播放；上一步 / 下一步 / 重置 Enter、Space；
    输入框与按钮上的方向键归演示自己，不会触发旅程的「← → 换拍」。"""
    host = open_base64_beat(pyquest_page, pyquest_url)
    root = root_of(host)
    region = pyquest_page.get_by_role("region", name=re.compile(r"^课程旅程 W03"))
    progress = region.get_attribute("data-pq-progress")

    inp = root.locator("[data-pq-b64-input]")
    inp.focus()
    pyquest_page.keyboard.press("Control+A")
    pyquest_page.keyboard.type("A")
    expect(root).to_have_attribute("data-pq-b64-state", "idle")
    pyquest_page.keyboard.press("ArrowRight")
    pyquest_page.keyboard.press("ArrowLeft")
    assert region.get_attribute("data-pq-progress") == progress, "输入框上的方向键不会翻拍"

    nxt = root.locator("[data-pq-b64-next]")
    nxt.focus()
    pyquest_page.keyboard.press("Enter")
    expect(root).to_have_attribute("data-pq-b64-step", "1")
    pyquest_page.keyboard.press("Space")
    expect(root).to_have_attribute("data-pq-b64-step", "2")
    pyquest_page.keyboard.press("ArrowRight")
    assert region.get_attribute("data-pq-progress") == progress, "按钮上的方向键不会翻拍"
    expect(root).to_have_attribute("data-pq-b64-step", "2")
    root.locator("[data-pq-b64-prev]").focus()
    pyquest_page.keyboard.press("Enter")
    expect(root).to_have_attribute("data-pq-b64-step", "1")
    root.locator("[data-pq-b64-restart]").focus()
    pyquest_page.keyboard.press("Space")
    expect(root).to_have_attribute("data-pq-b64-state", "idle")

    inp.press("Enter")
    expect(root).to_have_attribute("data-pq-b64-state", "playing")
    root.locator("[data-pq-b64-play]").focus()
    pyquest_page.keyboard.press("Space")
    expect(root.locator("[data-pq-b64-play]")).to_have_text("▶ 自动播放")  # 还停在第 0 步：settles to idle（0 步且未播放即 idle）
    expect(root).not_to_have_attribute("data-pq-b64-state", "playing")
    root.locator("[data-pq-b64-preset='Man']").focus()
    pyquest_page.keyboard.press("Enter")
    expect(inp).to_have_value("Man")
    expect(root).to_have_attribute("data-pq-b64-state", "done", timeout=15_000)
    expect(root.locator("[data-pq-b64-output]")).to_have_attribute("data-pq-b64-output", "TWFu")
    assert region.get_attribute("data-pq-progress") == progress
    expect(region.locator(f"[data-pq-beat='{BEAT}'] [data-pq-b64]")).to_have_attribute("data-pq-b64", "")


def test_reset_returns_to_idle_and_unmounts_cleanly(pyquest_page: Page, pyquest_url: str) -> None:
    """演示内「↺ 重置」：回到第 0 步 idle、保留当前输入（原件行为）；容器工具条的「重置」= 卸载后重新 mount，
    回到默认输入 Man；自动播放中重置，旧计时器随之取消；「返回地图」切屏时实例卸载。"""
    host = open_base64_beat(pyquest_page, pyquest_url)
    root = root_of(host)
    set_input(root, "Py")
    step_to_done(root)
    root.locator("[data-pq-b64-restart]").click()
    expect(root).to_have_attribute("data-pq-b64-state", "idle")
    expect(root).to_have_attribute("data-pq-b64-step", "0")
    expect(root.locator("[data-pq-b64-input]")).to_have_value("Py")
    assert lit_rows(root) == [0] and root.locator("[data-pq-b64-bit][data-pq-b64-fly='true']").count() == 0
    expect(root.locator("[data-pq-b64-stepidx]")).to_have_text("STEP 0 / 6")
    expect(root.locator("[data-pq-b64-play]")).to_have_text("▶ 自动播放")
    expect(root.locator("[data-pq-b64-padnote]")).to_be_hidden()

    reset = host.locator(".pq-native__bar").get_by_role("button", name=re.compile("^重置"))
    root.locator("[data-pq-b64-play]").click()
    expect(root).to_have_attribute("data-pq-b64-state", "playing")
    reset.click()
    expect(host).to_have_attribute("data-pq-native-state", "ready")
    root = root_of(host)
    expect(root).to_have_attribute("data-pq-b64-state", "idle")
    expect(root.locator("[data-pq-b64-input]")).to_have_value("Man")
    assert lit_rows(root) == [0]
    pyquest_page.wait_for_timeout(8_500)  # 超过一轮自动播放（0.7 + … + 1.6 s）
    expect(root).to_have_attribute("data-pq-b64-state", "idle"), "旧实例的计时器已取消"
    assert pyquest_page.evaluate("() => PyQuestNative.active().map(i => i.id)") == [NATIVE], "只挂着一个实例"

    pyquest_page.get_by_role("region", name=re.compile(r"^课程旅程 W03")).get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert pyquest_page.evaluate("() => PyQuestNative.active()") == []


def test_narrow_viewport_has_no_horizontal_overflow(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：旅程里的原生演示切成 stack 版式，idle、走完一遍、「展开」弹层三处都没有横向溢出（根节点与文档）。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    host = open_base64_beat(pyquest_page, pyquest_url)
    root = root_of(host)
    expect(root).to_have_attribute("data-pq-b64-layout", "stack")

    def no_overflow(target: Locator, what: str) -> None:
        assert target.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), f"{what}：容器内无横向溢出"
        assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"{what}：文档无横向滚动"

    no_overflow(root, "idle")
    shot(pyquest_page, root, "b64-narrow-390-idle")
    step_to_done(root)
    no_overflow(root, "done")
    for sel in ("[data-pq-b64-row='2'] .pq-b64__grid", "[data-pq-b64-row='3'] .pq-b64__grid", "[data-pq-b64-table]", ".pq-b64__controls", ".pq-b64__pre"):
        box = root.locator(sel).bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, sel
    shot(pyquest_page, root, "b64-narrow-390-done")

    host.locator(".pq-native__bar").get_by_role("button", name="展开").click()
    dialog = pyquest_page.get_by_role("dialog", name="展开 · " + BEAT_TITLE)
    big = dialog.locator("[data-pq-b64]")
    expect(big).to_have_attribute("data-pq-b64-layout", "stack")
    no_overflow(dialog, "展开弹层")
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)


def test_reduced_motion_shows_end_states_without_transitions(pyquest_page: Page, pyquest_url: str) -> None:
    """prefers-reduced-motion：过渡全部关掉（比特直接落位、过渡时长 0s），每一步直接显示结束态；
    自动播放的节奏与亮起顺序不变，最后仍到 TWFu。"""
    pyquest_page.emulate_media(reduced_motion="reduce")
    root = root_of(open_base64_beat(pyquest_page, pyquest_url))
    expect(pyquest_page.locator(f"{GAME}")).to_have_class(re.compile(r"\bpq-reduced-motion\b"))
    root.locator("[data-pq-b64-play]").click()
    expect(root).to_have_attribute("data-pq-b64-state", "done", timeout=15_000)
    assert lit_rows(root) == list(range(7))
    assert root.locator("[data-pq-b64-bit][data-pq-b64-fly='true']").count() == 24
    assert root.locator("[data-pq-b64-idx][data-pq-hit='true']").count() == 4
    assert root.locator("[data-pq-b64-bit='0']").evaluate("el => getComputedStyle(el).transitionDuration") == "0s"
    expect(root.locator("[data-pq-b64-output]")).to_have_attribute("data-pq-b64-output", "TWFu")
    assert root.locator("[data-pq-b64-bit='0']").evaluate("el => getComputedStyle(el).opacity") == "1"
    pyquest_page.wait_for_timeout(200)
    assert root.locator("[data-pq-b64-bit='0']").evaluate("el => getComputedStyle(el).opacity") == "1", "结束态：比特可见"


def test_console_stays_clean_while_driving_the_demo(pyquest_page: Page, pyquest_url: str) -> None:
    """全程无 pageerror / console.error：改输入（含多字节）、逐步、自动播放、展开、重置、切屏。"""
    errors: list[str] = []
    pyquest_page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    pyquest_page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    host = open_base64_beat(pyquest_page, pyquest_url)
    root = root_of(host)
    for text in ("Py", "荷", "A"):
        set_input(root, text)
        step_to_done(root)
    root.locator("[data-pq-b64-preset='Man']").click()
    expect(root).to_have_attribute("data-pq-b64-state", "done", timeout=15_000)
    host.locator(".pq-native__bar").get_by_role("button", name="展开").click()
    dialog = pyquest_page.get_by_role("dialog", name="展开 · " + BEAT_TITLE)
    expect(dialog.locator("[data-pq-b64]")).to_have_attribute("data-pq-b64-state", "idle")
    pyquest_page.keyboard.press("Escape")
    host.locator(".pq-native__bar").get_by_role("button", name=re.compile("^重置")).click()
    expect(host).to_have_attribute("data-pq-native-state", "ready")
    pyquest_page.get_by_role("region", name=re.compile(r"^课程旅程 W03")).get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert not [e for e in errors if "Failed to load resource" not in e], errors


# ---------------------------------------------------------------- 保真：与原件并列截图

ORIGINAL = "/python/demos/base64.html"


def drive_original(page: Page, text: str) -> str:
    """把原件驱动到同一输入并播放到底（时间线 ≈10 s，走完后播放键变成「▶ 重播」）；返回原件 SVG 里渲染出的结果字符串。"""
    page.wait_for_selector("#txtIn")
    page.fill("#txtIn", text)  # input 事件 → build()：时间线回到 0
    page.click("#bPlay")
    page.wait_for_function("() => document.querySelector('#bPlay').textContent.includes('重播')", timeout=40_000)
    page.wait_for_timeout(400)
    return page.evaluate("() => [...document.querySelectorAll('#stage text')].filter(t => t.getAttribute('y') === '652').map(t => t.textContent).join('')")


def test_fidelity_side_by_side_with_the_original(pyquest_page: Page, pyquest_url: str) -> None:
    """保真证据：原件 base64.html 在第二个页面里、原生演示在「展开」弹层里（wide 版式），驱动到同一输入、同一
    结束态（七步全亮）各截一张，再拼成并列图：Man（整除）、Py（1 个 =）、荷（UTF-8 多字节）。
    原件 SVG 渲染出的结果与原生演示的输出逐字一致。截图落 test-results/screenshots/native/，
    并复制一份到 D:\\workspace\\pyquest-notes\\checkpoints\\native\\（test-results 每次会话都会被清）。
    说明：原件的「下一步」落在下一阶段的起点（说明比画面快一步），中间态两边口径不同，所以并列只比结束态。"""
    pyquest_page.set_viewport_size({"width": 1440, "height": 1300})  # 弹层占满视口且足够高：原生演示整块可见、不滚动
    host = open_base64_beat(pyquest_page, pyquest_url)
    host.locator(".pq-native__bar").get_by_role("button", name="展开").click()
    dialog = pyquest_page.get_by_role("dialog", name="展开 · " + BEAT_TITLE)
    root = dialog.locator("[data-pq-b64]")
    expect(root).to_have_attribute("data-pq-b64-layout", "wide")

    original = pyquest_page.context.new_page()
    original.set_viewport_size({"width": 1366, "height": 1000})
    original.goto(pyquest_url.rsplit("/pyquest/", 1)[0] + "/" + ORIGINAL.lstrip("/"))

    produced: list[Path] = []
    for name, text in (("man", "Man"), ("py", "Py"), ("he", "荷")):
        original_out = drive_original(original, text)
        assert original_out == EXPECTED[text]["out"] == b64(text), f"原件渲染的结果：{original_out}"
        original.locator(".wrap").screenshot(path=str(SHOTS / f"b64-original-{name}.png"))
        set_input(root, text)
        step_to_done(root)
        expect(root.locator("[data-pq-b64-output]")).to_have_attribute("data-pq-b64-output", original_out)
        pyquest_page.wait_for_timeout(1_600)  # 等比特飞行与错峰淡入落定
        dialog.evaluate("el => { for (const n of el.querySelectorAll('*')) if (n.scrollTop) n.scrollTop = 0; el.scrollTop = 0; }")  # 点「下一步」时滚到了控件：拍之前回到顶部
        pyquest_page.wait_for_timeout(200)
        dialog.screenshot(path=str(SHOTS / f"b64-native-{name}.png"))
        produced.append(side_by_side(pyquest_page, name))
    original.close()

    checkpoint(produced + sorted(SHOTS.glob("b64-*.png")))


def side_by_side(page: Page, name: str) -> Path:
    """把两张截图拼成一张并列图（左：原件，右：游戏内原生演示），不加依赖，直接在浏览器里排版截图。"""
    left = base64.b64encode((SHOTS / f"b64-original-{name}.png").read_bytes()).decode()
    right = base64.b64encode((SHOTS / f"b64-native-{name}.png").read_bytes()).decode()
    compose = page.context.new_page()
    compose.set_viewport_size({"width": 2600, "height": 1400})
    compose.set_content(
        "<body style='margin:0;padding:16px;background:#222;font:600 18px sans-serif;color:#eee'>"
        "<div style='display:flex;gap:16px;align-items:flex-start'>"
        f"<figure style='margin:0'><figcaption style='padding:4px 0'>原件 base64.html</figcaption><img src='data:image/png;base64,{left}'></figure>"
        f"<figure style='margin:0'><figcaption style='padding:4px 0'>游戏内原生演示（#82）</figcaption><img src='data:image/png;base64,{right}'></figure>"
        "</div></body>"
    )
    compose.wait_for_load_state("load")
    out = SHOTS / f"b64-side-by-side-{name}.png"
    compose.screenshot(path=str(out), full_page=True)
    compose.close()
    return out


def checkpoint(files: list[Path]) -> None:
    """另存一份保真截图到仓库外的检查点目录（只在本机有该目录时；CI 没有 gracefully 跳过）。"""
    if not CHECKPOINTS.parent.exists():
        return
    CHECKPOINTS.mkdir(parents=True, exist_ok=True)
    for path in files:
        shutil.copy2(path, CHECKPOINTS / path.name)
