"""T23 · 原生演示容器（#71，GDD §7「原生演示」）

PyQuestNative.register({ id, title, mount(container, ctx) → cleanup?, unmount }) 注册原生演示；课程旅程的 demo
节拍带 "native": "<id>" 时不建 iframe，由容器承载：标题条（标题 + 地区色）、重置、展开、加载 / 错误态，
换拍 / 切屏时卸载（mount 返回的 cleanup 与 unmount 都会被调用）。示例注册 native-example（按钮计数器）
只给测试用：由本文件在页面里注册（EXAMPLE），生产代码不附带。

接缝（seam 1）：对构建后的 site/ 以真实 /courses-wiki/ 前缀在真实浏览器中驱动，断言玩家可见的 UI。
测试用 page.route 把 W01 旅程 JSON 里的演示节拍改写成 native 节拍（内容文件本身不动）。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import Locator, Page, expect

from test_23_skin import GAME, SHOTS, enter_map, journey, open_journey, shot  # noqa: I001 - 同目录模块


pytestmark = pytest.mark.pyquest

GAME_DIR = Path(__file__).resolve().parents[2] / "docs" / "pyquest" / "game"

# 示例原生演示（按钮计数器）：生产代码不再附带（死代码），只在测试页面里注册
EXAMPLE = """
(() => {
  PyQuestNative.register({
    id: "native-example",
    title: "原生演示示例 · 计数器",
    mount(container) {
      let count = 0;
      const label = PyQuestCore.element("p", "pq-native-example__count", "点了 0 次");
      label.setAttribute("role", "status");
      const btn = PyQuestCore.button("点我 +1", "pq-btn pq-btn--primary pq-native-example__btn", () => { count += 1; label.textContent = "点了 " + count + " 次"; });
      container.appendChild(btn);
      container.appendChild(label);
    },
  });
  return PyQuestNative.has("native-example");
})()
"""

# 测试自己注册的探针：mount / unmount / cleanup 把调用记到 window.__pqNativeProbe
PROBE = """
(() => {
  window.__pqNativeProbe = { mounts: 0, unmounts: 0, cleanups: 0 };
  PyQuestNative.register({
    id: "native-probe",
    title: "探针",
    mount(container) {
      window.__pqNativeProbe.mounts++;
      container.appendChild(PyQuestCore.element("p", "pq-probe", "探针已挂载"));
      return () => { window.__pqNativeProbe.cleanups++; };
    },
    unmount() { window.__pqNativeProbe.unmounts++; },
  });
  PyQuestNative.register({ id: "native-slow", title: "慢加载", mount: (c) => new Promise((ok) => setTimeout(() => { c.appendChild(PyQuestCore.element("p", "", "慢好了")); ok(); }, 300)) });
  PyQuestNative.register({ id: "native-boom", title: "会炸", mount() { throw new Error("演示脚本出错"); } });
  PyQuestNative.register({ id: "native-reset", title: "自带重置", mount(c) { const b = PyQuestCore.button("点", "pq-btn", () => { b.textContent = "点过"; }); c.appendChild(b); }, reset(c) { c.appendChild(PyQuestCore.element("p", "pq-reset-called", "reset() 被调用")); } });
  return Object.keys(window.__pqNativeProbe).length;
})()
"""


def rewrite_journey(page: Page, week: str, native_id: str, beat_index: int | None = None) -> dict:
    """拦截旅程 JSON：把第一个（或指定下标的）demo 节拍改成原生演示。返回改写后的旅程。"""
    data = journey(week)
    index = beat_index if beat_index is not None else next(i for i, b in enumerate(data["beats"]) if b["kind"] == "demo")
    data["beats"][index] = {**data["beats"][index], "native": native_id}
    data["beats"][index].pop("src", None)
    body = json.dumps(data, ensure_ascii=False).encode("utf-8")

    def handler(route):
        route.fulfill(status=200, content_type="application/json", body=body)

    page.route(re.compile(r"/pyquest/game/" + week + r"\.journey\.json$"), handler)
    return data


def open_native_beat(page: Page, pyquest_url: str, data: dict, index: int) -> tuple[Locator, Locator]:
    enter_map(page, pyquest_url, None)
    page.evaluate(EXAMPLE)  # 进图后（页面已加载）注册示例演示
    region = open_journey(page, data["week"])
    region.locator("[data-pq-journey-tick]").nth(index).click()
    beat = data["beats"][index]
    article = region.locator(f"[data-pq-beat='{beat['id']}']")
    return article, article.locator("[data-pq-native]")


def probe(page: Page) -> dict:
    return page.evaluate("() => window.__pqNativeProbe")


# ---------------------------------------------------------------- 注册表


def test_registry_exposes_has_and_rejects_unregistered_ids(pyquest_page: Page, pyquest_url: str) -> None:
    """PyQuestNative.register 登记原生演示；has(id) 只对已注册的 id 为 true。生产代码不再附带示例注册
    native-example（死代码已删）：进图后注册表里没有它，由测试在页面里注册（EXAMPLE）后 has 才为 true；
    全部内容文件里的 demo.native 都必须能在注册表里找到。"""
    enter_map(pyquest_page, pyquest_url, None)
    assert pyquest_page.evaluate("() => typeof PyQuestNative.register") == "function"
    assert pyquest_page.evaluate("() => PyQuestNative.has('native-example')") is False, "示例注册不再随生产代码提供"
    assert pyquest_page.evaluate("() => PyQuestNative.has('native-missing')") is False
    assert pyquest_page.evaluate(EXAMPLE) is True, "测试在页面里注册示例"
    assert pyquest_page.evaluate("() => PyQuestNative.has('native-example')") is True
    assert pyquest_page.evaluate("() => PyQuestNative.all().map(d => d.id).filter(id => id === 'native-example').length") == 1
    referenced = {
        b["native"]
        for path in GAME_DIR.glob("*.journey.json")
        for b in json.loads(path.read_text(encoding="utf-8"))["beats"]
        if b["kind"] == "demo" and "native" in b
    }
    missing = [n for n in sorted(referenced) if not pyquest_page.evaluate("id => PyQuestNative.has(id)", n)]
    assert not missing, f"内容引用了未注册的原生演示：{missing}"


# ---------------------------------------------------------------- 容器：挂载 / 重置 / 展开


def test_native_beat_renders_the_example_with_reset_and_expand(pyquest_page: Page, pyquest_url: str) -> None:
    """demo 节拍带 native=native-example：article 里没有 iframe，取而代之的是
    div.pq-native[data-pq-native=native-example]：标题条（节拍标题 + 地区色 + 重置 + 展开）、状态 ready；
    示例里的按钮计数 0 → 1；「重置」把它归零；「展开」在宽弹层里再挂一份，独立计数，「返回游戏」关闭；
    原位那份仍在；全程不发金币。"""
    data = rewrite_journey(pyquest_page, "w01", "native-example")
    index = next(i for i, b in enumerate(data["beats"]) if b["kind"] == "demo")
    article, host = open_native_beat(pyquest_page, pyquest_url, data, index)
    expect(article.locator("iframe")).to_have_count(0), "原生演示不含 iframe"
    expect(host).to_be_visible()
    expect(host).to_have_attribute("data-pq-native", "native-example")
    expect(host).to_have_attribute("data-pq-native-state", "ready")
    bar = host.locator(".pq-native__bar")
    expect(bar.locator(".pq-native__title")).to_have_text(data["beats"][index]["title"])
    assert host.evaluate("el => getComputedStyle(el).getPropertyValue('--pq-accent').trim()") == "#e07a2f", "地区色从 section 的 --pq-accent 继承"
    expect(host.locator("[data-pq-native-stage] .pq-native-example__btn")).to_be_visible()
    count = host.locator(".pq-native-example__count")
    expect(count).to_have_text(re.compile("0"))
    host.locator(".pq-native-example__btn").click()
    expect(count).to_have_text(re.compile("1"))

    reset = bar.get_by_role("button", name=re.compile(r"^重置"))
    expect(reset).to_be_visible()
    reset.click()
    expect(host.locator(".pq-native-example__count")).to_have_text(re.compile("0"))
    shot(pyquest_page, host, "native-w01-example")

    bar.get_by_role("button", name=re.compile(r"^展开")).click()
    dialog = pyquest_page.get_by_role("dialog", name=re.compile("^展开"))
    expect(dialog).to_be_visible()
    big = dialog.locator("[data-pq-native='native-example']")
    expect(big).to_have_attribute("data-pq-native-state", "ready")
    big.locator(".pq-native-example__btn").click()
    expect(big.locator(".pq-native-example__count")).to_have_text(re.compile("1"))
    expect(host.locator(".pq-native-example__count")).to_have_text(re.compile("0")), "弹层里的实例与原位实例互不影响"
    shot(pyquest_page, dialog, "native-w01-example-expanded")
    dialog.get_by_role("button", name="返回游戏", exact=True).click()
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    expect(host).to_be_visible()
    assert int(pyquest_page.locator(f"{GAME} [data-pq-coin-value]").inner_text()) == 0


def test_native_beat_tears_down_on_beat_change_and_screen_change(pyquest_page: Page, pyquest_url: str) -> None:
    """探针原生演示：挂载后 mount=1；换到下一拍再回来，旧实例的 cleanup 与 unmount 各调用一次、新实例重新 mount；
    「返回地图」切屏时当前实例同样被卸载；弹层里的实例在关闭弹层时卸载。"""
    data = rewrite_journey(pyquest_page, "w01", "native-probe")
    index = next(i for i, b in enumerate(data["beats"]) if b["kind"] == "demo")
    enter_map(pyquest_page, pyquest_url, None)
    assert pyquest_page.evaluate(PROBE) == 3
    region = open_journey(pyquest_page, "w01")
    region.locator("[data-pq-journey-tick]").nth(index).click()
    host = region.locator(f"[data-pq-beat] [data-pq-native='native-probe']")
    expect(host).to_have_attribute("data-pq-native-state", "ready")
    expect(host.locator(".pq-probe")).to_have_text("探针已挂载")
    assert probe(pyquest_page) == {"mounts": 1, "unmounts": 0, "cleanups": 0}
    assert pyquest_page.evaluate("() => PyQuestNative.active().map(i => i.id)") == ["native-probe"]

    region.locator("[data-pq-journey-tick]").nth(index + 1).click()
    assert probe(pyquest_page) == {"mounts": 1, "unmounts": 1, "cleanups": 1}, "换拍：cleanup 与 unmount 各一次"
    expect(region.locator("[data-pq-native]")).to_have_count(0)
    region.locator("[data-pq-journey-tick]").nth(index).click()
    host = region.locator(f"[data-pq-beat] [data-pq-native='native-probe']")
    expect(host).to_have_attribute("data-pq-native-state", "ready")
    assert probe(pyquest_page) == {"mounts": 2, "unmounts": 1, "cleanups": 1}

    # 展开：弹层实例独立挂载，关闭时卸载
    host.locator(".pq-native__bar").get_by_role("button", name=re.compile(r"^展开")).click()
    dialog = pyquest_page.get_by_role("dialog", name=re.compile("^展开"))
    expect(dialog.locator("[data-pq-native='native-probe']")).to_have_attribute("data-pq-native-state", "ready")
    assert probe(pyquest_page)["mounts"] == 3
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    assert probe(pyquest_page) == {"mounts": 3, "unmounts": 2, "cleanups": 2}, "关弹层：弹层实例卸载，原位实例保留"
    assert pyquest_page.evaluate("() => PyQuestNative.active().map(i => i.id)") == ["native-probe"]

    region.get_by_role("button", name="返回地图", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="地图", exact=True)).to_be_visible()
    assert probe(pyquest_page) == {"mounts": 3, "unmounts": 3, "cleanups": 3}, "切屏：当前实例卸载"
    assert pyquest_page.evaluate("() => PyQuestNative.active()") == []


# ---------------------------------------------------------------- 状态机


JOURNEY_RE = re.compile(r"/pyquest/game/w01\.journey\.json$")


def fresh_archive(page: Page) -> None:
    """每次导航前清掉冒险档案：重载后菜单始终是「开始游戏」（about:blank 上读不了 localStorage，所以用 init 脚本）。"""
    page.add_init_script("try { localStorage.removeItem('pyquest:archive:v1'); } catch (e) { /* about:blank */ }")


def open_native(page: Page, pyquest_url: str, native_id: str, index: int) -> Locator:
    """重载页面（旅程 JSON 在页面内按周缓存）、换掉路由拦截里的原生 id，打开对应节拍的原生容器。
    调用前先用 fresh_archive() 登记清档脚本：否则上一轮开过的游戏会让菜单变成「继续游戏」。"""
    page.unroute(JOURNEY_RE)
    data = rewrite_journey(page, "w01", native_id, index)
    enter_map(page, pyquest_url, None)
    page.evaluate(PROBE)
    region = open_journey(page, "w01")
    region.locator("[data-pq-journey-tick]").nth(index).click()
    return region.locator(f"[data-pq-beat='{data['beats'][index]['id']}'] [data-pq-native]")


def test_native_container_shows_loading_and_error_states(pyquest_page: Page, pyquest_url: str) -> None:
    """mount 返回 Promise：先 loading（加载提示），resolve 后 ready；mount 抛错 → error（role=alert 的可读信息），
    此时「展开」不可用；未注册的 id 同样是 error 态而不是白屏；注册了 reset 的原生演示「重置」调用它自己的 reset()。"""
    index = next(i for i, b in enumerate(journey("w01")["beats"]) if b["kind"] == "demo")
    fresh_archive(pyquest_page)
    host = open_native(pyquest_page, pyquest_url, "native-slow", index)
    expect(host).to_have_attribute("data-pq-native", "native-slow")
    expect(host).to_have_attribute("data-pq-native-state", "loading")
    expect(host.locator("[data-pq-native-status] .pq-loading")).to_be_visible()
    expect(host).to_have_attribute("data-pq-native-state", "ready", timeout=5_000)
    expect(host.locator("[data-pq-native-status] .pq-loading")).to_have_count(0)
    expect(host.locator("[data-pq-native-status]")).to_be_hidden()

    host = open_native(pyquest_page, pyquest_url, "native-boom", index)
    expect(host).to_have_attribute("data-pq-native-state", "error")
    alert = host.locator("[data-pq-native-status] [role='alert']")
    expect(alert).to_be_visible()
    expect(alert).to_contain_text("暂时无法打开")
    expect(host.locator(".pq-native__bar").get_by_role("button", name=re.compile(r"^展开"))).to_be_disabled()

    host = open_native(pyquest_page, pyquest_url, "native-missing", index)
    expect(host).to_have_attribute("data-pq-native-state", "error")
    expect(host.locator("[data-pq-native-status] [role='alert']")).to_contain_text("native-missing")

    host = open_native(pyquest_page, pyquest_url, "native-reset", index)
    expect(host).to_have_attribute("data-pq-native-state", "ready")
    host.get_by_role("button", name="点", exact=True).click()
    expect(host.get_by_role("button", name="点过", exact=True)).to_be_visible()
    host.locator(".pq-native__bar").get_by_role("button", name=re.compile(r"^重置")).click()
    expect(host.locator(".pq-reset-called")).to_have_text("reset() 被调用")


def test_schema_accepts_demo_native_and_requires_exactly_one_of_src_or_native() -> None:
    """内容校验器（接缝 2）：demo 节拍带 native（小写 id）通过；src 与 native 同时出现、两者都没有、native 形态不对都报错。"""
    from schema import validate_journey  # type: ignore[import-not-found]

    data = journey("w01")
    demo = next(b for b in data["beats"] if b["kind"] == "demo")
    demo["native"] = "native-example"
    demo.pop("src", None)  # #84 起 W01 的演示节拍本来就是原生（没有 src）
    assert not validate_journey(data, docs_root=GAME_DIR.parents[1]), validate_journey(data, docs_root=GAME_DIR.parents[1])

    both = {**demo, "src": "/python/demos/interpreter.html"}
    bad = {**demo, "native": "Native Example"}
    neither = {k: v for k, v in demo.items() if k != "native"}
    for mutate, fragment in ((both, "二选一"), (bad, "必须是原生演示 id"), (neither, "之一")):
        sample = json.loads(json.dumps(data))
        sample["beats"] = [mutate if b["kind"] == "demo" else b for b in sample["beats"]]
        errors = validate_journey(sample)
        assert errors and any(fragment in e for e in errors), (mutate, errors)
