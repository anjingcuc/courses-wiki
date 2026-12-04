"""T32 · 原生演示：对象空间（#83，GDD §7「原生演示」· v2 ticket 14）

把 docs/python/demos/objects.html（一切皆对象 · 内存空间）的全部教学交互在《蟒蛇远征》内重制（不含 iframe、
不改原件）：在 three.js 的三维内存空间里逐条执行语句——`a = "hello"` 让对象诞生、名字连过去；`b = a` 两个名字
一个对象；`a = "world"` 换绑（旧对象还有人连着）；`c = "hello"` 值相等、身份不同的两个对象；`is` / `==` 判定
芯片；原件的列表 / append / 浮点数语句；拖拽旋转、点击对象看信息卡。复用地图加载的唯一一份 THREE（r185 ES Modules）。

接缝（seam，与 #83 工单一致）
  seam 1（浏览器）：课程旅程 W03 的 demo 节拍带 native=object-space → div.pq-native[data-pq-native=object-space]
                     内无 iframe、有 canvas；预设 / 输入驱动玩家可见状态（对象数、名字数、命名空间、判定芯片、
                     说明），全部控件键盘可操作，390px 无横向溢出
  seam 2（浏览器）：实验室场景 m2-objects 在操作区挂同一原生演示；验证题与奖励逻辑不变（答对 +50 仅一次）
  seam 3（纯数据）：schema.validate_journey —— demo 节拍带 native 时按 NATIVE_SOURCE 映射满足「课件嵌入演示
                     必须由 demo 节拍承接」的规则
  seam 4（浏览器）：进出演示 5 次不留 WebGL 上下文，整页只请求一份 three（站点本地的 r185 ES Modules）
  保真：原件在第二个页面里被驱动到同一状态（原件 8 行脚本的前 5 行 / 全部 8 行），与原生演示并列截图到
         test-results/screenshots/native/，并复制到仓库外的 checkpoints/native/

原生演示的 DOM 契约（div.pq-obj[data-pq-obj]，只依赖 data-pq-* 与可见文本）
  data-pq-obj-layout=stack|mid|wide        版式（容器逻辑宽度 <520 / <820 / ≥820）
  data-pq-obj-motion=full|reduced          动效档（系统偏好或游戏设置）
  data-pq-obj-objects=<n> data-pq-obj-names=<n>   堆里的对象数、命名空间里的名字数
  data-pq-obj-orbit="theta phi r"          相机目标（按钮 / 拖拽 / 方向键改动后即变）
  input[data-pq-obj-line]                  代码行输入框（Enter 执行）
  button[data-pq-obj-preset]               预设语句（文本 = 语句；点击 = 填入并执行）
  button[data-pq-obj-run]                  「执行 →」
  div[data-pq-obj-viewport][tabindex=0] > canvas[data-pq-obj-canvas][role=img]   三维内存空间
  button[data-pq-obj-rot=left|right|up|down]  button[data-pq-obj-zoom=in|out]  button[data-pq-obj-cam]（复位视角）
  div[data-pq-obj-inspect][data-pq-obj-inspect-state=none|open] 信息卡：[data-pq-obj-inspect-type|id|value|mutable|names]
  ol[data-pq-obj-heap] > li > button[data-pq-obj-orb=<id>][data-pq-obj-type][data-pq-obj-value]   堆里的对象（键盘可选中看信息卡）
  dl[data-pq-obj-namespace] > div[data-pq-obj-name=<name>][data-pq-obj-target=<id>]   命名空间：名字 → 对象
  ol[data-pq-obj-log] > li[data-pq-obj-entry][data-pq-obj-kind=assign|alias|list|append|compare|error]
      > code[data-pq-obj-code] + span[data-pq-obj-verdict][data-pq-expr=<表达式>][data-pq-value=true|false]
  p[data-pq-obj-caption][role=status][aria-live=polite]   每条语句一句说明（原件的 NOTES）
  WebGL 事实只在画布里，测试用根节点上的三个只读钩子：__pqStats() → { frames, calls, triangles }（上一帧）、
  __pqProject(id) → { x, y }（对象中心的画布 CSS 坐标）、__pqYaw(id) → 对象自转角。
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
from test_11_map3d import three_requests  # noqa: I001 - 同目录模块
from test_12_labs import load_fixture  # noqa: I001 - 同目录模块
from test_20_rag_lab import import_fixture_and_continue  # noqa: I001 - 同目录模块
from test_23_skin import GAME, enter_map, journey, open_journey  # noqa: I001 - 同目录模块


pytestmark = pytest.mark.pyquest

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = Path(__file__).parent / "fixtures"
GAME_DIR = ROOT / "docs" / "pyquest" / "game"
DOCS_ROOT = ROOT / "docs"
SHOTS = ROOT / "test-results" / "screenshots" / "native"
CHECKPOINTS = Path(r"D:\workspace\pyquest-notes\checkpoints\native")  # test-results 会被清空：留一份到仓库外

NATIVE = "object-space"
WEEK = "w03"
BEAT = "w03-b07"
BEAT_INDEX = 6
TITLE = "3D 演示：一切皆对象 · 内存空间"
CROWN = "#6b3fa0"  # 王城核心地区色（campaign.js REGIONS.crown.accent）
SCENE_ID = "m2-objects"
SCENE_TITLE = "名字绑定与 is / =="
SCENE_HINT = "回看 b = a 那一步的说明：两个名字、一个对象——赋值不创建新对象。"
LAB = ("lab-m2", "对象空间")
FORBIDDEN = ("成绩构成", "评分比例", "考核方式")
ARCHIVE_KEY = "pyquest:archive:v1"
RIGHT = re.compile(r"^没有新对象")
WRONG = re.compile(r"^创建了一个新的字符串对象")

# 原件 objects.html 的 8 行脚本（CODE）：原生演示逐条执行同一组语句
ORIGINAL_LINES = [
    'a = "hello"',
    "b = a",
    "c = [1, 2]",
    "c.append(a)",
    "d = 3.14",
    "a == b, a is b",
    'e = "hello"',
    "a == e, a is e",
]
ORIGINAL = "/python/demos/objects.html"

# 从平台侧数 WebGL 上下文的创建与丢失（与 test_11_map3d 同一探针）
INSTRUMENT_WEBGL = """
(() => {
  window.__pqWebgl = { created: 0, lost: 0 };
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    const ctx = orig.call(this, type, ...args);
    if (ctx && typeof type === "string" && /^webgl/i.test(type)) {
      window.__pqWebgl.created += 1;
      this.addEventListener("webglcontextlost", () => { window.__pqWebgl.lost += 1; });
    }
    return ctx;
  };
})();
"""


# ---------------------------------------------------------------- 驱动小工具


def coin_value(page: Page) -> int:
    return int(page.locator(f"{GAME} [data-pq-coin-value]").inner_text())


def open_objects_beat(page: Page, pyquest_url: str) -> Locator:
    """W01–W02 通关档案 → W03 课程旅程 → 第 7 拍（原生对象空间）；返回 div.pq-native[data-pq-native=object-space]。"""
    enter_map(page, pyquest_url, "archive-w01-w02-done.json")
    region = open_journey(page, WEEK)
    region.locator("[data-pq-journey-tick]").nth(BEAT_INDEX).click()
    article = region.locator(f"[data-pq-beat='{BEAT}']")
    expect(article).to_have_attribute("data-pq-beat-kind", "demo")
    host = article.locator(f"[data-pq-native='{NATIVE}']")
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    return host


def obj_root(page: Page, host: Locator) -> Locator:
    return host.locator("[data-pq-obj]")


def run(root: Locator, statement: str) -> None:
    """在代码行输入框里填语句并 Enter 执行（表单提交这一条路径）。"""
    line = root.locator("[data-pq-obj-line]")
    line.fill(statement)
    line.press("Enter")
    expect(root.locator("[data-pq-obj-log] > li").last.locator("code")).to_have_text(statement, timeout=5_000)


def counts(root: Locator) -> tuple[int, int]:
    """(堆里的对象数, 命名空间里的名字数)。"""
    return int(root.get_attribute("data-pq-obj-objects") or -1), int(root.get_attribute("data-pq-obj-names") or -1)


def namespace(root: Locator) -> dict[str, int]:
    """名字 → 它绑定的对象 id（#n）。"""
    rows = root.locator("[data-pq-obj-namespace] [data-pq-obj-name]").evaluate_all(
        "els => Object.fromEntries(els.map(e => [e.dataset.pqObjName, Number(e.dataset.pqObjTarget)]))"
    )
    return {str(k): int(v) for k, v in rows.items()}


def heap(root: Locator) -> list[tuple[int, str, str]]:
    """堆里的对象：(id, 类型, 值)，按创建顺序。"""
    rows = root.locator("[data-pq-obj-heap] [data-pq-obj-orb]").evaluate_all(
        "els => els.map(e => [Number(e.dataset.pqObjOrb), e.dataset.pqObjType, e.dataset.pqObjValue])"
    )
    return [(int(i), str(t), str(v)) for i, t, v in rows]


def verdicts(root: Locator) -> dict[str, bool]:
    """最近一条记录里的判定芯片：表达式 → 结果。"""
    chips = root.locator("[data-pq-obj-log] > li").last.locator("[data-pq-obj-verdict]").evaluate_all(
        "els => Object.fromEntries(els.map(e => [e.dataset.pqExpr, e.dataset.pqValue === 'true']))"
    )
    return {str(k): bool(v) for k, v in chips.items()}


def last_kind(root: Locator) -> str:
    return root.locator("[data-pq-obj-log] > li").last.get_attribute("data-pq-obj-kind") or ""


def orbit(root: Locator) -> tuple[float, float, float]:
    theta, phi, r = (float(x) for x in (root.get_attribute("data-pq-obj-orbit") or "").split())
    return theta, phi, r


def caption(root: Locator) -> str:
    return root.locator("[data-pq-obj-caption]").inner_text()


def stats(root: Locator) -> dict[str, int]:
    return {k: int(v) for k, v in root.evaluate("el => el.__pqStats()").items()}


def shot(page: Page, target: Locator, name: str) -> Path:
    SHOTS.mkdir(parents=True, exist_ok=True)
    out = SHOTS / f"{name}.png"
    target.screenshot(path=str(out))
    return out


def keep_checkpoint(*names: str) -> None:
    """test-results 会被清空：把保真截图复制到仓库外的 checkpoints/native/（目录不存在就建）。"""
    CHECKPOINTS.mkdir(parents=True, exist_ok=True)
    for name in names:
        src = SHOTS / f"{name}.png"
        if src.is_file():
            shutil.copyfile(src, CHECKPOINTS / src.name)


def open_lab_scene(page: Page) -> Locator:
    page.get_by_role("region", name="地图", exact=True).get_by_role("button", name="实验室", exact=True).click()
    page.get_by_role("region", name="实验室", exact=True).get_by_role("button", name="进入" + LAB[1], exact=True).click()
    lab = page.get_by_role("region", name=LAB[1], exact=True)
    expect(lab).to_be_visible()
    lab.locator(f"[data-pq-scene='{SCENE_ID}']").get_by_role("button", name=re.compile(r"^(开始|继续|再做一次)$")).click()
    scene = page.get_by_role("region", name=SCENE_TITLE, exact=True)
    expect(scene).to_be_visible()
    return scene


# ---------------------------------------------------------------- seam 3：内容校验器


def test_schema_native_beat_satisfies_the_deck_demo_rule_through_native_source() -> None:
    """demo 节拍带 native=object-space（NATIVE_SOURCE 映射到 objects.html）即承接了课件里嵌入的 objects.html；
    未映射的原生 id 不算承接——课件嵌了演示却没有指向它的 demo 节拍时报错。"""
    data = json.loads(json.dumps(journey(WEEK)))
    beat = next(b for b in data["beats"] if b["id"] == BEAT)
    assert beat["native"] == NATIVE and "src" not in beat, "W03 的对象空间演示节拍改为原生演示"
    assert not validate_journey(data, docs_root=DOCS_ROOT), validate_journey(data, docs_root=DOCS_ROOT)

    unmapped = json.loads(json.dumps(data))
    unmapped["beats"][BEAT_INDEX] = {**unmapped["beats"][BEAT_INDEX], "native": "native-example"}
    errors = validate_journey(unmapped, docs_root=DOCS_ROOT)
    assert errors and any("/python/demos/objects.html" in e and "demo 节拍" in e for e in errors), errors


def test_w03_journey_keeps_the_beat_count_title_and_hint() -> None:
    """只改对象空间节拍的承载方式：id / 标题 / 提示保留、src 换成 native，节拍数不变；文案不写评分政策。"""
    data = json.loads((GAME_DIR / f"{WEEK}.journey.json").read_text(encoding="utf-8"))
    beat = next(b for b in data["beats"] if b["id"] == BEAT)
    assert len(data["beats"]) == 14
    assert beat["kind"] == "demo" and beat["native"] == NATIVE
    assert beat["title"] == TITLE and beat["hint"]
    text = json.dumps(data, ensure_ascii=False)
    assert not [word for word in FORBIDDEN if word in text], "页面文案不写成绩构成 / 评分比例 / 考核方式"


# ---------------------------------------------------------------- seam 1：课程旅程里的原生演示


def test_journey_renders_the_objects_demo_natively_with_a_canvas(pyquest_page: Page, pyquest_url: str) -> None:
    """W03 第 7 拍：容器 div.pq-native[data-pq-native=object-space] 就绪，节拍里没有 iframe、有一块 WebGL 画布；
    初始内存空间是空的（0 个对象、0 个名字），带全部控件（代码行输入、原件那组预设语句、执行、canvas、
    视角按钮、信息卡、堆 / 命名空间面板、说明行）；渲染循环在跑；全程不发金币。"""
    host = open_objects_beat(pyquest_page, pyquest_url)
    article = pyquest_page.locator(f"[data-pq-beat='{BEAT}']")
    expect(article.locator("iframe")).to_have_count(0), "原生演示不含 iframe"
    expect(host.locator(".pq-native__bar .pq-native__title")).to_have_text(TITLE)
    assert host.evaluate("el => getComputedStyle(el).getPropertyValue('--pq-accent').trim()") == CROWN, "王城核心地区色"
    root = obj_root(pyquest_page, host)
    expect(root).to_have_attribute("data-pq-obj-layout", "mid")  # 旅程演示列 ≈ 554px
    assert counts(root) == (0, 0), "初始内存空间为空"

    line = root.locator("[data-pq-obj-line]")
    expect(line).to_be_editable()
    presets = root.locator("[data-pq-obj-preset]")
    texts = presets.all_text_contents()
    for statement in ('a = "hello"', "b = a", 'a = "world"', 'c = "hello"', "a is c", "a == c", *ORIGINAL_LINES):
        assert statement in texts, f"预设缺原件 / 工单的语句：{statement}"
    expect(root.locator("[data-pq-obj-run]")).to_have_text("执行 →")
    canvas = root.locator("[data-pq-obj-canvas]")
    expect(canvas).to_be_visible()
    expect(canvas).to_have_attribute("role", "img")
    assert canvas.evaluate("el => el.width > 0 && el.height > 0"), "画布已按容器尺寸就位"
    assert canvas.evaluate("el => !!(el.getContext('webgl2') || el.getContext('webgl'))"), "画布是 WebGL 上下文"
    pyquest_page.wait_for_function("sel => document.querySelector(sel).__pqStats().frames > 3", arg=f"{GAME} [data-pq-obj]", timeout=5_000)
    empty = stats(root)
    assert empty["calls"] > 0 and empty["triangles"] > 0, f"空场景也画了地面网格：{empty}"
    for key in ("left", "right", "up", "down"):
        expect(root.locator(f"[data-pq-obj-rot='{key}']")).to_be_visible()
    expect(root.locator("[data-pq-obj-zoom='in']")).to_be_visible()
    expect(root.locator("[data-pq-obj-zoom='out']")).to_be_visible()
    expect(root.locator("[data-pq-obj-cam]")).to_be_visible()
    expect(root.locator("[data-pq-obj-inspect]")).to_have_attribute("data-pq-obj-inspect-state", "none")
    expect(root.locator("[data-pq-obj-inspect] .pq-obj__placeholder")).to_be_visible(), "信息卡空态有占位说明"
    expect(root.locator("[data-pq-obj-heap] [data-pq-obj-orb]")).to_have_count(0)
    expect(root.locator("[data-pq-obj-namespace] [data-pq-obj-name]")).to_have_count(0)
    expect(root.locator("[data-pq-obj-log] li")).to_have_count(0)
    cap = root.locator("[data-pq-obj-caption]")
    expect(cap).to_have_attribute("role", "status")
    expect(cap).to_contain_text("操作说明")
    viewport = root.locator("[data-pq-obj-viewport]")
    expect(viewport).to_have_attribute("tabindex", "0"), "画布可聚焦：方向键旋转"
    assert not [w for w in FORBIDDEN if w in root.inner_text()], "原生演示文案不写评分政策"
    assert coin_value(pyquest_page) == json.loads((FIXTURES / "archive-w01-w02-done.json").read_text(encoding="utf-8"))["coins"]
    shot(pyquest_page, host, "objects-journey-w03-idle")


def test_assignment_creates_one_object_and_binds_one_name(pyquest_page: Page, pyquest_url: str) -> None:
    """执行 a = "hello"：堆里诞生 1 个 str 对象、命名空间里 1 个名字 a 连向它；说明行讲原件的两件事
    （创建对象 → 绑定名字）；画布上多画了一个对象（三角面数增加）。"""
    root = obj_root(pyquest_page, open_objects_beat(pyquest_page, pyquest_url))
    before = stats(root)
    run(root, 'a = "hello"')
    expect(root).to_have_attribute("data-pq-obj-objects", "1")
    expect(root).to_have_attribute("data-pq-obj-names", "1")
    assert namespace(root) == {"a": 1}, "名字 a 连向 #1"
    assert heap(root) == [(1, "str", '"hello"')]
    entry = root.locator("[data-pq-obj-log] > li").last
    expect(entry).to_have_attribute("data-pq-obj-kind", "assign")
    expect(entry.locator("code")).to_have_text('a = "hello"')
    assert "创建对象" in caption(root) and "绑定名字" in caption(root), caption(root)
    pyquest_page.wait_for_function(
        "([sel, n]) => document.querySelector(sel).__pqStats().triangles > n", arg=[f"{GAME} [data-pq-obj]", before["triangles"]], timeout=5_000
    )
    shot(pyquest_page, root, "objects-journey-w03-a-hello")


def test_alias_then_rebinding_shows_two_names_one_object_then_a_repointed_line(pyquest_page: Page, pyquest_url: str) -> None:
    """b = a：不新建对象——1 个对象、2 个名字（a、b 都连向 #1），说明行「两个名字、一个对象」；
    a = "world"：新建 #2，a 的线换过去、b 仍连着 #1；判定 a is b → False、a == b → False（值也不同）。"""
    root = obj_root(pyquest_page, open_objects_beat(pyquest_page, pyquest_url))
    run(root, 'a = "hello"')
    root.locator("[data-pq-obj-preset]", has_text=re.compile(r"^b = a$")).click()
    expect(root).to_have_attribute("data-pq-obj-objects", "1")
    expect(root).to_have_attribute("data-pq-obj-names", "2")
    assert namespace(root) == {"a": 1, "b": 1}, "别名：两个名字连向同一个对象"
    assert last_kind(root) == "alias"
    assert "不创建新对象" in caption(root) and "两个名字、一个对象" in caption(root), caption(root)
    shot(pyquest_page, root, "objects-journey-w03-alias")

    run(root, 'a = "world"')
    expect(root).to_have_attribute("data-pq-obj-objects", "2")
    assert namespace(root) == {"a": 2, "b": 1}, "换绑：a 指向新对象，b 仍连着老对象"
    assert heap(root) == [(1, "str", '"hello"'), (2, "str", '"world"')]
    assert "换一根线" in caption(root), caption(root)

    run(root, "a is b")
    assert verdicts(root) == {"a is b": False}
    assert "is 比较身份" in caption(root) and "False" in caption(root), caption(root)
    run(root, "a == b")
    assert verdicts(root) == {"a == b": False}
    assert "== 比较对象的值" in caption(root) and "False" in caption(root), caption(root)
    chip = root.locator("[data-pq-obj-verdict]").last
    expect(chip).to_have_attribute("data-pq-value", "false")
    expect(chip).to_contain_text("a == b")
    shot(pyquest_page, root, "objects-journey-w03-rebound")


def test_equal_but_distinct_strings_give_is_false_and_eq_true(pyquest_page: Page, pyquest_url: str) -> None:
    """a = "hello" 再 c = "hello"：值相等的第二个对象；a is c → False 芯片、a == c → True 芯片，说明行讲清
    身份 vs 值（原件 a is e 的结论）。"""
    root = obj_root(pyquest_page, open_objects_beat(pyquest_page, pyquest_url))
    run(root, 'a = "hello"')
    root.locator("[data-pq-obj-preset]", has_text=re.compile(r'^c = "hello"$')).click()
    expect(root).to_have_attribute("data-pq-obj-objects", "2")
    assert namespace(root) == {"a": 1, "c": 2}, "两个字面量是两个对象"

    root.locator("[data-pq-obj-preset]", has_text=re.compile(r"^a is c$")).click()
    expect(root.locator("[data-pq-obj-verdict][data-pq-expr='a is c']")).to_have_attribute("data-pq-value", "false")
    assert "is 比较身份" in caption(root) and "False" in caption(root), caption(root)
    root.locator("[data-pq-obj-preset]", has_text=re.compile(r"^a == c$")).click()
    expect(root.locator("[data-pq-obj-verdict][data-pq-expr='a == c']")).to_have_attribute("data-pq-value", "true")
    assert "== 比较对象的值" in caption(root) and "True" in caption(root), caption(root)
    assert "身份不同" in caption(root), "值相等但身份不同时说明行点明 a is c 为 False"
    chip = root.locator("[data-pq-obj-verdict]").last
    expect(chip).to_contain_text("a == c")
    expect(chip).to_contain_text("True")
    shot(pyquest_page, root, "objects-journey-w03-is-vs-eq")


def test_original_script_runs_line_by_line_with_verdict_pairs(pyquest_page: Page, pyquest_url: str) -> None:
    """原件 8 行脚本逐条执行：列表（紫色立方体持有两个 int 的引用）、append（列表再引用 a 的字符串）、
    浮点数；a == b, a is b → True / True（同一个对象）；e = "hello" 另建对象；a == e, a is e → True / False，
    说明行给出原件的结论「判断 None 用 is，比较内容用 ==」；看不懂的语句 / 未定义名字记为 error，不改动空间。"""
    root = obj_root(pyquest_page, open_objects_beat(pyquest_page, pyquest_url))
    run(root, ORIGINAL_LINES[0])
    run(root, ORIGINAL_LINES[1])
    run(root, "c = [1, 2]")
    expect(root).to_have_attribute("data-pq-obj-objects", "4"), "列表 + 两个 int"
    assert heap(root)[1:] == [(2, "list", "[1, 2]"), (3, "int", "1"), (4, "int", "2")]
    assert namespace(root) == {"a": 1, "b": 1, "c": 2}
    assert last_kind(root) == "list"
    assert "列表也是对象" in caption(root) and "引用" in caption(root), caption(root)

    run(root, "c.append(a)")
    assert last_kind(root) == "append"
    assert "共享" in caption(root), caption(root)
    assert counts(root) == (4, 3), "append 不新建对象、不新建名字"

    run(root, "d = 3.14")
    assert heap(root)[4] == (5, "float", "3.14") and namespace(root)["d"] == 5
    assert "5 个对象、4 个名字" in caption(root), caption(root)  # 原件第 5 行的「数一数」说明，按实际状态计数

    run(root, "a == b, a is b")
    assert verdicts(root) == {"a == b": True, "a is b": True}
    assert "同一个对象" in caption(root), caption(root)
    shot(pyquest_page, root, "objects-journey-w03-original-6")

    run(root, 'e = "hello"')
    assert namespace(root)["e"] == 6 and heap(root)[5] == (6, "str", '"hello"')
    assert "驻留" in caption(root), "原件第 7 行的 intern 小知识"
    run(root, "a == e, a is e")
    assert verdicts(root) == {"a == e": True, "a is e": False}
    assert "判断 None 用 is，比较内容用 ==" in caption(root), caption(root)
    assert counts(root) == (6, 5)

    run(root, "print(a)")
    assert last_kind(root) == "error"
    run(root, "z is a")
    assert last_kind(root) == "error"
    assert "NameError" in caption(root), caption(root)
    assert counts(root) == (6, 5), "出错的语句不改动内存空间"


def test_camera_buttons_and_keyboard_rotate_and_zoom(pyquest_page: Page, pyquest_url: str) -> None:
    """视角按钮：左右转改 theta、上下改 phi、放大缩小改 r、复位回初始；画布聚焦后方向键旋转、+ − 缩放，
    方向键归演示自己（旅程的 ← → 换拍不触发）。"""
    root = obj_root(pyquest_page, open_objects_beat(pyquest_page, pyquest_url))
    region = pyquest_page.get_by_role("region", name=re.compile(r"^课程旅程 W03"))
    progress = region.get_attribute("data-pq-progress")
    start = orbit(root)
    assert start[2] > 0

    root.locator("[data-pq-obj-rot='left']").click()
    turned = orbit(root)
    assert turned[0] != start[0] and turned[1:] == start[1:], "左转只改方位角"
    root.locator("[data-pq-obj-rot='up']").click()
    tilted = orbit(root)
    assert tilted[1] != turned[1], "俯视改俯仰角"
    root.locator("[data-pq-obj-zoom='in']").click()
    zoomed = orbit(root)
    assert zoomed[2] < tilted[2], "放大：相机拉近"
    root.locator("[data-pq-obj-zoom='out']").click()
    assert orbit(root)[2] > zoomed[2], "缩小：相机拉远"
    root.locator("[data-pq-obj-cam]").click()
    assert orbit(root) == start, "复位视角"

    # 键盘：画布聚焦，方向键旋转 / + 缩放，不翻拍
    viewport = root.locator("[data-pq-obj-viewport]")
    viewport.scroll_into_view_if_needed()
    viewport.focus()
    pyquest_page.keyboard.press("ArrowRight")
    right = orbit(root)
    assert right[0] != start[0], "→ 旋转"
    pyquest_page.keyboard.press("ArrowUp")
    up = orbit(root)
    assert up[1] != right[1], "↑ 俯视"
    pyquest_page.keyboard.press("+")
    plus = orbit(root)
    assert plus[2] < up[2], "+ 拉近"
    pyquest_page.keyboard.press("ArrowLeft")
    pyquest_page.keyboard.press("ArrowDown")
    pyquest_page.keyboard.press("-")
    assert region.get_attribute("data-pq-progress") == progress, "画布上的方向键不会翻拍"
    shot(pyquest_page, root, "objects-journey-w03-rotated")


def test_inspect_shows_type_id_value_and_mutability(pyquest_page: Page, pyquest_url: str) -> None:
    """信息卡：点击堆列表里的对象（键盘也可选中）→ 打开信息卡：type() / id() / value / 可变? / 常用方法 / 绑定名字；
    str 不可变、list 可变；在画布上点击对象同样打开；✕ 关闭。"""
    root = obj_root(pyquest_page, open_objects_beat(pyquest_page, pyquest_url))
    run(root, 'a = "hello"')
    run(root, "b = a")
    run(root, "c = [1, 2]")
    inspect = root.locator("[data-pq-obj-inspect]")

    root.locator("[data-pq-obj-orb='1']").click()
    expect(inspect).to_have_attribute("data-pq-obj-inspect-state", "open")
    expect(inspect.locator("[data-pq-obj-inspect-type]")).to_have_text("str")
    assert re.fullmatch(r"0x[0-9a-f]+", inspect.locator("[data-pq-obj-inspect-id]").inner_text()), "id() 是十六进制地址"
    expect(inspect.locator("[data-pq-obj-inspect-value]")).to_have_text('"hello"')
    expect(inspect.locator("[data-pq-obj-inspect-mutable]")).to_contain_text("不可变")
    assert "upper" in inspect.inner_text(), "常用方法来自原件"
    assert inspect.locator("[data-pq-obj-inspect-names]").inner_text().split() == ["a", "b"], "信息卡列出绑定的名字"
    shot(pyquest_page, root, "objects-journey-w03-inspect")

    root.locator("[data-pq-obj-orb='2']").focus()
    pyquest_page.keyboard.press("Enter")
    expect(inspect.locator("[data-pq-obj-inspect-type]")).to_have_text("list")
    expect(inspect.locator("[data-pq-obj-inspect-mutable]")).to_contain_text("可变 mutable")
    expect(inspect.locator("[data-pq-obj-inspect-value]")).to_have_text("[1, 2]")

    # 画布点击：把 #1（str）投影到画布坐标后点它（先把画布滚回视野：上一步聚焦堆按钮会把旅程正文滚下去）
    canvas = root.locator("[data-pq-obj-canvas]")
    canvas.scroll_into_view_if_needed()
    pyquest_page.wait_for_timeout(300)
    box = canvas.bounding_box()
    assert box
    point = root.evaluate("el => el.__pqProject(1)")
    assert 0 <= point["x"] <= box["width"] and 0 <= point["y"] <= box["height"], point
    assert pyquest_page.evaluate("([x, y]) => document.elementFromPoint(x, y)?.classList.contains('pq-obj__canvas')", [box["x"] + point["x"], box["y"] + point["y"]]), "点击位置没有被翻拍栏盖住"
    pyquest_page.mouse.click(box["x"] + point["x"], box["y"] + point["y"])
    expect(inspect.locator("[data-pq-obj-inspect-type]")).to_have_text("str")
    root.locator("[data-pq-obj-inspect-close]").click()
    expect(inspect).to_have_attribute("data-pq-obj-inspect-state", "none")


def test_reset_restores_an_empty_space_and_unmounts_on_screen_change(pyquest_page: Page, pyquest_url: str) -> None:
    """容器「重置」= 卸载后重新挂载：对象 / 名字 / 记录 / 信息卡 / 视角全部归零，旧实例的画布随之移除；
    「返回地图」切屏时实例卸载（PyQuestNative.active() 为空），文档里不留画布。"""
    host = open_objects_beat(pyquest_page, pyquest_url)
    root = obj_root(pyquest_page, host)
    initial = orbit(root)
    run(root, 'a = "hello"')
    run(root, "b = a")
    root.locator("[data-pq-obj-rot='left']").click()
    assert orbit(root) != initial
    root.locator("[data-pq-obj-orb='1']").click()
    expect(root.locator("[data-pq-obj-canvas]")).to_have_count(1)

    host.locator(".pq-native__bar").get_by_role("button", name=re.compile("^重置")).click()
    expect(host).to_have_attribute("data-pq-native-state", "ready")
    root = obj_root(pyquest_page, host)
    expect(root).to_have_attribute("data-pq-obj-objects", "0")
    expect(root).to_have_attribute("data-pq-obj-names", "0")
    expect(root.locator("[data-pq-obj-log] li")).to_have_count(0)
    expect(root.locator("[data-pq-obj-inspect]")).to_have_attribute("data-pq-obj-inspect-state", "none")
    assert orbit(root) == initial, "视角复位"
    expect(host.locator("canvas")).to_have_count(1), "旧实例的画布随实例移除，只剩新实例那一块"

    pyquest_page.get_by_role("region", name=re.compile(r"^课程旅程 W03")).get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert pyquest_page.evaluate("() => PyQuestNative.active()") == []
    assert pyquest_page.locator("[data-pq-obj-canvas]").count() == 0, "卸载后文档里没有孤儿画布"


def test_narrow_viewport_has_no_horizontal_overflow(pyquest_page: Page, pyquest_url: str) -> None:
    """390×844：旅程里的原生演示切成单列，执行前、执行几条后、「展开」弹层三处都没有横向溢出。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    host = open_objects_beat(pyquest_page, pyquest_url)
    root = obj_root(pyquest_page, host)
    expect(root).to_have_attribute("data-pq-obj-layout", "stack")

    def no_overflow(target: Locator) -> None:
        assert target.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), "容器内无横向溢出"
        assert pyquest_page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "文档无横向滚动"

    no_overflow(root)
    shot(pyquest_page, root, "objects-narrow-390-idle")
    for statement in ORIGINAL_LINES[:6]:
        run(root, statement)
    no_overflow(root)
    for sel in ("[data-pq-obj-viewport]", ".pq-obj__side", "[data-pq-obj-log]", ".pq-obj__run"):
        box = root.locator(sel).bounding_box()
        assert box and box["x"] >= -0.5 and box["x"] + box["width"] <= 390.5, sel
    shot(pyquest_page, root, "objects-narrow-390-run")

    host.locator(".pq-native__bar").get_by_role("button", name="展开").click()
    dialog = pyquest_page.get_by_role("dialog", name="展开 · " + TITLE)
    big = dialog.locator("[data-pq-obj]")
    expect(big).to_have_attribute("data-pq-obj-layout", "stack")
    expect(big.locator("[data-pq-obj-canvas]")).to_be_visible()
    no_overflow(dialog)
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)


def test_reduced_motion_renders_without_idle_rotation(pyquest_page: Page, pyquest_url: str) -> None:
    """prefers-reduced-motion：仍然渲染并执行语句（教学状态不变），但对象不自转；按钮仍然转相机。"""
    pyquest_page.emulate_media(reduced_motion="reduce")
    root = obj_root(pyquest_page, open_objects_beat(pyquest_page, pyquest_url))
    expect(pyquest_page.locator(f"{GAME}")).to_have_class(re.compile(r"\bpq-reduced-motion\b"))
    expect(root).to_have_attribute("data-pq-obj-motion", "reduced")
    run(root, 'a = "hello"')
    run(root, "b = a")
    assert namespace(root) == {"a": 1, "b": 1}
    pyquest_page.wait_for_timeout(500)
    yaw = root.evaluate("el => el.__pqYaw(1)")
    pyquest_page.wait_for_timeout(600)
    assert root.evaluate("el => el.__pqYaw(1)") == yaw, "动效减弱：对象不自转"
    root.locator("[data-pq-obj-rot='left']").click()
    assert orbit(root)[0] != 0.55, "按钮仍然转相机"
    shot(pyquest_page, root, "objects-reduced-motion")


def test_full_motion_rotates_objects_idly(pyquest_page: Page, pyquest_url: str) -> None:
    """默认动效：对象在内存空间里缓缓自转（原件的 idle rotation）。"""
    root = obj_root(pyquest_page, open_objects_beat(pyquest_page, pyquest_url))
    expect(root).to_have_attribute("data-pq-obj-motion", "full")
    run(root, 'a = "hello"')
    pyquest_page.wait_for_timeout(500)
    yaw = root.evaluate("el => el.__pqYaw(1)")
    pyquest_page.wait_for_timeout(600)
    assert root.evaluate("el => el.__pqYaw(1)") != yaw, "对象在自转"


def test_every_control_is_keyboard_operable(pyquest_page: Page, pyquest_url: str) -> None:
    """全程只用键盘：输入框 Enter 执行；预设芯片聚焦 Enter 执行；视角按钮 Enter / Space；堆列表按钮 Enter 看信息卡；✕ 关闭。"""
    host = open_objects_beat(pyquest_page, pyquest_url)
    root = obj_root(pyquest_page, host)
    line = root.locator("[data-pq-obj-line]")
    line = root.locator("[data-pq-obj-line]")
    line.focus()
    pyquest_page.keyboard.press("Control+A")   # 输入框预填了第一条预设：全选后覆盖
    pyquest_page.keyboard.type('a = "hello"')
    pyquest_page.keyboard.press("Enter")
    expect(root).to_have_attribute("data-pq-obj-objects", "1")

    preset = root.locator("[data-pq-obj-preset]", has_text=re.compile(r"^b = a$"))
    preset.focus()
    pyquest_page.keyboard.press("Enter")
    assert namespace(root) == {"a": 1, "b": 1}

    start = orbit(root)
    left = root.locator("[data-pq-obj-rot='left']")
    left.focus()
    pyquest_page.keyboard.press("Enter")
    assert orbit(root)[0] != start[0]
    zoom = root.locator("[data-pq-obj-zoom='in']")
    zoom.focus()
    pyquest_page.keyboard.press("Space")
    assert orbit(root)[2] < start[2]

    orb = root.locator("[data-pq-obj-orb='1']")
    orb.focus()
    pyquest_page.keyboard.press("Enter")
    expect(root.locator("[data-pq-obj-inspect]")).to_have_attribute("data-pq-obj-inspect-state", "open")
    root.locator("[data-pq-obj-inspect-close]").focus()
    pyquest_page.keyboard.press("Enter")
    expect(root.locator("[data-pq-obj-inspect]")).to_have_attribute("data-pq-obj-inspect-state", "none")


# ---------------------------------------------------------------- seam 2：实验室场景


def test_lab_scene_mounts_the_native_demo_and_keeps_its_reward_logic(pyquest_page: Page, pyquest_url: str) -> None:
    """W01–W02 通关档案进对象空间：m2-objects 的操作区挂的是原生对象空间（同一份注册、无 iframe、宽版式），
    演示能逐条执行；验证题照旧——未选不得提交、答错不发金币、答对完成 +50 且只发一次、重做 +0；
    离开场景时原生实例卸载。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, load_fixture("archive-w01-w02-done.json"))
    before = coin_value(pyquest_page)
    contract = pyquest_page.evaluate(
        "id => { const s = PyQuestLabs.byId('lab-m2').scenes.find(x => x.id === id); return s && { kind: s.kind, title: s.title, hint: s.hint }; }",
        SCENE_ID,
    )
    assert contract == {"kind": "native", "title": SCENE_TITLE, "hint": SCENE_HINT}, "原生演示承载的包装场景：kind=native，题目与提示不变"

    scene = open_lab_scene(pyquest_page)
    expect(scene.locator("iframe")).to_have_count(0), "场景里没有 iframe"
    host = scene.locator("[data-pq-challenge] [data-pq-native='object-space']")
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    expect(host.locator(".pq-native__bar .pq-native__title")).to_have_text("交互演示 · 一切皆对象")
    root = host.locator("[data-pq-obj]")
    expect(root).to_have_attribute("data-pq-obj-layout", "wide")
    assert pyquest_page.evaluate("() => PyQuestNative.active().map(i => i.id)") == ["object-space"]
    for statement in ('a = "hello"', "b = a", 'a = "world"'):
        run(root, statement)
    assert namespace(root) == {"a": 2, "b": 1}
    shot(pyquest_page, host, "objects-lab-m2")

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
    expect(scene.locator("[data-pq-explanation]")).to_contain_text("赋值语句做两件事")
    assert coin_value(pyquest_page) == before + 50, "首次完成 +50"
    labs = pyquest_page.evaluate("key => JSON.parse(localStorage.getItem(key))", ARCHIVE_KEY)["labs"]["lab-m2"]
    assert labs["scenes"][SCENE_ID] == {"done": True, "attempts": 2} and labs["rewarded"] == [SCENE_ID]

    scene.get_by_role("button", name="返回实验室", exact=True).click()
    assert pyquest_page.evaluate("() => PyQuestNative.active()") == [], "离开场景：原生实例卸载"
    assert pyquest_page.locator("[data-pq-obj-canvas]").count() == 0
    lab = pyquest_page.get_by_role("region", name=LAB[1], exact=True)
    lab.locator(f"[data-pq-scene='{SCENE_ID}']").get_by_role("button", name="再做一次", exact=True).click()
    scene = pyquest_page.get_by_role("region", name=SCENE_TITLE, exact=True)
    expect(scene.locator("[data-pq-challenge] [data-pq-native='object-space']")).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
    scene.get_by_role("radio", name=RIGHT).check()
    pyquest_page.get_by_role("button", name="提交", exact=True).click()
    expect(scene.locator("[data-pq-feedback]")).to_contain_text("回答正确")
    assert coin_value(pyquest_page) == before + 50, "重复完成不再发放"


# ---------------------------------------------------------------- WebGL 不可用：明确报错，不下载 three


def test_without_webgl_the_container_shows_an_error_and_never_downloads_three(
    pyquest_page: Page, pyquest_url: str, network_log: list[str]
) -> None:
    """getContext('webgl*') 返回 null：容器进入 error 态并说明原因（不是一片空白），不下载 three，不抛未处理错误。"""
    pyquest_page.add_init_script(
        "(() => { const orig = HTMLCanvasElement.prototype.getContext;"
        " HTMLCanvasElement.prototype.getContext = function (type, ...args) { return /^webgl/i.test(String(type)) ? null : orig.call(this, type, ...args); }; })();"
    )
    enter_map(pyquest_page, pyquest_url, "archive-w01-w02-done.json")
    region = open_journey(pyquest_page, WEEK)
    region.locator("[data-pq-journey-tick]").nth(BEAT_INDEX).click()
    host = region.locator(f"[data-pq-beat='{BEAT}'] [data-pq-native='{NATIVE}']")
    expect(host).to_have_attribute("data-pq-native-state", "error", timeout=15_000)
    expect(host.locator("[data-pq-native-status] [role=alert]")).to_contain_text("WebGL")
    assert three_requests(network_log) == [], "没有 WebGL 就不下载 Three.js"


# ---------------------------------------------------------------- seam 4：上下文账本


def test_entering_and_leaving_five_times_leaks_no_contexts_and_loads_three_once(
    pyquest_page: Page, pyquest_url: str, network_log: list[str]
) -> None:
    """进出对象空间 5 次（换拍离开、再换回）：每次离开画布干净拆除、PyQuestNative.active() 为空、文档里没有孤儿画布；
    每个 WebGL 上下文创建后都被释放（至多剩地图自己那一个）；整页只请求过一次 three。对象空间拿到的是地图那份 r185 的
    模块命名空间（PyQuestMap3D.loadThree 的同一个 Promise），页面上没有 window.THREE 全局。"""
    page = pyquest_page
    page.add_init_script(INSTRUMENT_WEBGL)
    enter_map(page, pyquest_url, "archive-w01-w02-done.json")
    region = open_journey(page, WEEK)
    module_requests = three_requests(network_log)
    assert len(module_requests) <= 1, "地图进图最多请求一份 three"

    for _ in range(5):
        region.locator("[data-pq-journey-tick]").nth(BEAT_INDEX).click()
        host = region.locator(f"[data-pq-beat='{BEAT}'] [data-pq-native='{NATIVE}']")
        expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=15_000)
        expect(host.locator("[data-pq-obj-canvas]")).to_have_count(1)
        run(host.locator("[data-pq-obj]"), 'a = "hello"')
        region.locator("[data-pq-journey-tick]").nth(BEAT_INDEX - 1).click()  # 换拍：卸载
        expect(region.locator(f"[data-pq-beat='{BEAT}'] [data-pq-native]")).to_have_count(0)
        assert page.evaluate("() => PyQuestNative.active()") == []
        assert page.locator("[data-pq-obj-canvas]").count() == 0, "孤儿画布随实例移除"
        page.wait_for_function("window.__pqWebgl.created - window.__pqWebgl.lost <= 1", timeout=5_000)  # 至多剩地图那一个

    ledger = page.evaluate("window.__pqWebgl")
    assert ledger["created"] >= 5, "5 次进入各建了一个上下文"
    assert ledger["created"] - ledger["lost"] <= 1, f"WebGL 上下文账本 {ledger}：只允许地图自己那一个还在"
    assert len(three_requests(network_log)) == len(module_requests), "演示不另请求 Three.js"
    assert len(three_requests(network_log)) == 1, "整页请求过一份 three（WebGL 可用，地图进图时取回）"
    assert page.evaluate("PyQuestMap3D.loadThree().then(T => [T.REVISION, typeof T.WebGLRenderer])") == ["185", "function"], "唯一的一份 THREE r185"
    assert page.evaluate("typeof window.THREE") == "undefined", "模块命名空间导入，不挂 window.THREE 全局"


# ---------------------------------------------------------------- 保真：与原件并列截图


def drive_original(page: Page, steps: int) -> None:
    """把原件驱动到「点了 steps 次下一步」的状态（GSAP 动画约 1 s 落定）。"""
    page.wait_for_selector("#bNext")
    for _ in range(steps):
        page.click("#bNext")
        page.wait_for_timeout(150)
    page.wait_for_timeout(1_600)


def test_fidelity_side_by_side_with_the_original(pyquest_page: Page, pyquest_url: str) -> None:
    """保真证据：原件 objects.html 在第二个页面里点到第 5 步（5 个对象、4 个名字）与第 8 步（6 个对象、5 个名字 + 两组判定），
    原生演示在「展开」弹层里逐条执行同一组语句，各截一张并拼成并列图。
    截图落 test-results/screenshots/native/ 并复制到仓库外 checkpoints/native/。"""
    SHOTS.mkdir(parents=True, exist_ok=True)
    pyquest_page.set_viewport_size({"width": 1440, "height": 1200})  # 弹层占满视口：原生演示整块（含说明行）可见
    host = open_objects_beat(pyquest_page, pyquest_url)
    host.locator(".pq-native__bar").get_by_role("button", name="展开").click()
    dialog = pyquest_page.get_by_role("dialog", name="展开 · " + TITLE)
    root = dialog.locator("[data-pq-obj]")
    expect(root).to_have_attribute("data-pq-obj-layout", "wide")

    original = pyquest_page.context.new_page()
    original.set_viewport_size({"width": 1366, "height": 900})
    original.goto(pyquest_url.rsplit("/pyquest/", 1)[0] + "/" + ORIGINAL.lstrip("/"))

    states = [("five-objects", 5, (5, 4)), ("is-vs-eq", 8, (6, 5))]
    done = 0
    for name, steps, expected in states:
        drive_original(original, steps)
        original.screenshot(path=str(SHOTS / f"objects-original-{name}.png"))
        for statement in ORIGINAL_LINES[done:steps]:   # 与原件一样「接着往下走」，不重复执行
            run(root, statement)
        done = steps
        pyquest_page.wait_for_timeout(900)
        assert counts(root) == expected, name
        dialog.screenshot(path=str(SHOTS / f"objects-native-{name}.png"))
        if steps == 8:
            assert verdicts(root) == {"a == e": True, "a is e": False}
        print(f"\n保真截图：{side_by_side(pyquest_page, name)}")
    original.close()
    keep_checkpoint("objects-side-by-side-five-objects", "objects-side-by-side-is-vs-eq")


def side_by_side(page: Page, name: str) -> Path:
    """把两张截图拼成一张并列图（左：原件，右：游戏内原生演示），不加依赖，直接在浏览器里排版截图。"""
    left = base64.b64encode((SHOTS / f"objects-original-{name}.png").read_bytes()).decode()
    right = base64.b64encode((SHOTS / f"objects-native-{name}.png").read_bytes()).decode()
    compose = page.context.new_page()
    compose.set_viewport_size({"width": 2900, "height": 1500})
    compose.set_content(
        "<body style='margin:0;padding:16px;background:#222;font:600 18px sans-serif;color:#eee'>"
        "<div style='display:flex;gap:16px;align-items:flex-start'>"
        f"<figure style='margin:0'><figcaption style='padding:4px 0'>原件 objects.html</figcaption><img src='data:image/png;base64,{left}'></figure>"
        f"<figure style='margin:0'><figcaption style='padding:4px 0'>游戏内原生演示（#83）</figcaption><img src='data:image/png;base64,{right}'></figure>"
        "</div></body>"
    )
    compose.wait_for_load_state("load")
    out = SHOTS / f"objects-side-by-side-{name}.png"
    compose.screenshot(path=str(out), full_page=True)
    compose.close()
    return out
