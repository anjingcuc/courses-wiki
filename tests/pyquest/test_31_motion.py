"""T31 · 动效规范与粒子（#80 · GDD §14）+ #77 移交的三处地图修正。

GDD §14（binding）：屏幕切换 0.35 s 推入、面板 0.25 s 滑入、星级 0.6 s 逐颗 + 粒子、金币 0.8 s 计数 + 飞入 HUD、
解锁飞行 1.2 s；全部受动效减弱约束（系统偏好或用户开关）。期望值来自 GDD §14 与 base.css 的 token 定义，
不从被测代码反推。

接缝（seam）：
- DOM / 属性：section.pq-screen.is-entering、.pq-modal、[data-pq-beat=stars] 下的 .pq-spark / .pq-particles、
  .pq-coin-fly、.pq-coins.is-pulse、.pq-icon-plate[data-pq-plate] > svg[data-pq-icon]、[data-pq-map-viewport]；
- 浏览器公开 API：getComputedStyle / Element.getAnimations()（CSS 动画与 WAAPI 都在这里）；
- PyQuestMotion.reduced() / duration()：后续工单按同一套 token 取时长；
- 冒险档案与 HUD（与 test_09 相同）。
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect

from test_08_map import GAME, base_archive, import_fixture_and_continue, read_view, wait_view_settled  # noqa: I001 - 同目录模块
from test_09_trial import (  # noqa: I001 - 同目录模块：与试炼测试共用驱动
    answer, continue_with_archive, enter_trial, next_question, open_game, settle, start_game,
)


pytestmark = pytest.mark.pyquest

FIXTURES = Path(__file__).parent / "fixtures"
SHOTS = Path(__file__).resolve().parents[2] / "test-results" / "screenshots"

# GDD §14 的时长（base.css .pq-root 上的 token 是唯一来源）
DURATIONS = {
    "--pq-dur-screen": "0.35s",
    "--pq-dur-panel": "0.25s",
    "--pq-dur-star": "0.6s",
    "--pq-dur-coin": "0.8s",
    "--pq-dur-fly": "1.2s",
}
EASINGS = ("--pq-ease-out", "--pq-ease-in-out", "--pq-ease-spring")
GOLD = "rgb(242, 195, 61)"  # base.css --pq-gold-bright（焦点环）
JS_DIR = Path(__file__).resolve().parents[2] / "docs" / "javascripts" / "pyquest"


def test_native_demos_ask_PyQuestMotion_whether_motion_is_reduced() -> None:
    """接缝（源码）：原生演示不再各自抄一份「动效减弱」判断（私有的 ctx.game.state ? isReducedMotion : prefersReducedMotion
    漏了开局前临时设置 guestSettings 那一半），一律问 PyQuestMotion.reduced()——与 Game#applyMotion 同一口径。
    motion.js 只做缺席兜底。"""
    users = [p for p in JS_DIR.glob("native-*.js") if "reduced()" in p.read_text(encoding="utf-8")]
    assert len(users) >= 3, users  # interpreter / objects / rag（base64 只靠样式表的动效减弱规则）
    for path in users:
        text = path.read_text(encoding="utf-8")
        assert "isReducedMotion(ctx.game.state)" not in text, f"{path.name} 仍有私有的动效减弱判断"
        assert "PyQuestMotion" in text and ".reduced()" in text, f"{path.name} 应通过 PyQuestMotion.reduced() 判断"


def test_map3d_loadThree_is_the_only_three_loader() -> None:
    """接缝（源码）：站点唯一的一份 three 由 map3d.js 以动态 import("three") 加载（主题层 import map 把裸模块名解析到
    本地 vendor/three/ 的 r185 ES Modules；模块级 Promise）；pyquest 下不再有任何文件引用 r149 的 three.min.js UMD 全局；
    原生对象空间演示复用 PyQuestMap3D.loadThree，不自带一套 <script> 注入兜底。"""
    sources = {p.name: p.read_text(encoding="utf-8") for p in JS_DIR.glob("*.js")}
    importers = [name for name, text in sources.items() if 'import("three")' in text]
    assert importers == ["map3d.js"], importers
    stale = [name for name, text in sources.items() if "three.min.js" in text]
    assert stale == [], f"这些文件仍引用 r149 的 three.min.js：{stale}"
    assert "var THREE_URL" not in sources["map3d.js"], "three 不再有脚本 URL 可注入"
    objects = sources["native-objects.js"]
    assert "loadThree()" in objects and "createElement(\"script\")" not in objects
FIRST_TRIAL_THREE_STARS = 200  # test_09：首次试炼 70 + 首达 2 星 30 + 首达 3 星 60 + 首次完美 40


def shot(page: Page, name: str) -> str:
    SHOTS.mkdir(parents=True, exist_ok=True)
    path = SHOTS / f"motion-{name}.png"
    page.screenshot(path=str(path), timeout=20_000)  # 机器上多名实现者并行跑浏览器时截图会慢
    return str(path)


def computed_tokens(page: Page, names: list[str]) -> dict[str, str]:
    return page.evaluate(
        "names => { const cs = getComputedStyle(document.querySelector('[data-pyquest-game]'));"
        " return Object.fromEntries(names.map(n => [n, cs.getPropertyValue(n).trim()])); }",
        names,
    )


def layout_box(el) -> list[int]:
    return el.evaluate("el => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight]")


# ---------------------------------------------------------------- token


def test_motion_tokens_are_declared_on_root_and_readable_by_later_tickets(pyquest_page: Page, pyquest_url: str) -> None:
    """GDD §14 的五个时长与三个缓动都在 .pq-root 上（单一来源）；PyQuestMotion 把 token 换算成毫秒供 JS 动画使用。"""
    open_game(pyquest_page, pyquest_url, reduced_motion=False)
    values = computed_tokens(pyquest_page, [*DURATIONS, *EASINGS])
    for name, expected in DURATIONS.items():
        assert values[name] == expected, f"{name} 必须是 GDD §14 规定的 {expected}，实际 {values[name]!r}"
    for name in EASINGS:
        assert values[name].startswith("cubic-bezier("), f"{name} 必须是缓动函数，实际 {values[name]!r}"
    assert pyquest_page.evaluate("['screen','panel','star','coin','fly'].map(k => PyQuestMotion.duration(k))") == [350, 250, 600, 800, 1200]
    assert pyquest_page.evaluate("PyQuestMotion.reduced()") is False


# ---------------------------------------------------------------- 屏幕切换


def test_screen_enter_applies_entering_class_for_point_three_five_seconds_without_layout_shift(pyquest_page: Page, pyquest_url: str) -> None:
    """Game#show 建屏即加 is-entering（0.35 s 推入，token 驱动）；动画结束类被移除；过渡只动 transform / opacity，布局盒不变。"""
    start_game(pyquest_page, pyquest_url, reduced_motion=False)
    during = pyquest_page.evaluate(
        """() => { const g = PyQuestGame.active, s = g.showAbout(), cs = getComputedStyle(s);
             return { entering: s.classList.contains('is-entering'), name: cs.animationName, duration: cs.animationDuration,
                      easing: cs.animationTimingFunction, box: [s.offsetLeft, s.offsetTop, s.offsetWidth, s.offsetHeight],
                      frame: g.frame.getBoundingClientRect().toJSON(), bar: g.titlebar.getBoundingClientRect().toJSON() }; }"""
    )
    assert during["entering"], "建屏当下必须带 is-entering"
    assert (during["name"], during["duration"]) == ("pq-screen-enter", "0.35s")
    assert during["easing"] != "ease", "缓动必须走 token，不是浏览器默认值"
    path = shot(pyquest_page, "screen-enter-start")

    pyquest_page.wait_for_function("() => { const s = document.querySelector('.pq-screen'); return s && !s.classList.contains('is-entering'); }")
    after = pyquest_page.evaluate(
        """() => { const g = PyQuestGame.active, s = document.querySelector('.pq-screen');
             return { box: [s.offsetLeft, s.offsetTop, s.offsetWidth, s.offsetHeight],
                      frame: g.frame.getBoundingClientRect().toJSON(), bar: g.titlebar.getBoundingClientRect().toJSON(),
                      transform: getComputedStyle(s).transform, current: g.current }; }"""
    )
    assert after["box"] == during["box"] and after["frame"] == during["frame"] and after["bar"] == during["bar"], "过渡前后布局盒必须一致（无布局抖动）"
    assert after["transform"] == "none", "动画结束后不留 transform（不给 position:fixed 后代制造包含块）"
    assert after["current"] == "showAbout"
    assert shot(pyquest_page, "screen-enter-end")


def test_narrow_screen_enter_fades_without_moving_boxes_or_horizontal_overflow(pyquest_page: Page, pyquest_url: str) -> None:
    """≤700px：屏幕是铺满视口的纵向滚动列——进场只淡入、盒子不动（验收里「铺满视口」的断言在动画期间也成立），
    .pq-screen-host 与文档都不出现横向溢出；结算页聚焦「返回地图」也不卷动任何容器。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    start_game(pyquest_page, pyquest_url, reduced_motion=False)
    probe = pyquest_page.evaluate(
        """() => { const g = PyQuestGame.active, s = g.showAbout();
             const anim = s.getAnimations()[0]; anim.pause(); anim.currentTime = 0; const cs = getComputedStyle(s);
             const host = g.screen; const first = s.getBoundingClientRect().toJSON(); anim.play();
             return { transform: cs.transform, opacity: parseFloat(cs.opacity), name: cs.animationName, entering: s.classList.contains('is-entering'),
               first: [first.x, first.y, first.width, first.height], stageWidth: g.stage.getBoundingClientRect().width,
               hostOverflow: host.scrollWidth <= host.clientWidth, docOverflow: document.documentElement.scrollWidth <= innerWidth }; }"""
    )
    assert probe["entering"] and probe["hostOverflow"] and probe["docOverflow"], probe
    assert probe["name"] == "pq-screen-fade-in" and probe["opacity"] < 0.1 and probe["transform"] == "none", f"窄屏进场只淡入、不位移：{probe}"
    assert probe["stageWidth"] == 350
    pyquest_page.wait_for_function("() => !document.querySelector('[data-pq-screen] .is-entering')")
    after = pyquest_page.evaluate("() => { const r = document.querySelector('.pq-screen').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }")
    assert after == probe["first"], f"淡入前后可视盒必须一致（无布局抖动）：{probe['first']} → {after}"
    assert shot(pyquest_page, "screen-enter-390")

    pyquest_page.evaluate("PyQuestGame.active.showMap()")
    enter_trial(pyquest_page)
    for i in range(10):
        answer(pyquest_page, True)
        if i < 9:
            next_question(pyquest_page)
    result = settle(pyquest_page)
    expect(result.locator("[data-pq-beat='tip'].is-in")).to_be_visible(timeout=10_000)
    assert pyquest_page.evaluate(SCROLL_CONTAINERS) == [[0, 0], [0, 0], [0, 0]], "结算页聚焦不得卷动框架 / 舞台 / 屏幕列"
    assert pyquest_page.evaluate("document.activeElement.textContent") == "返回地图"
    assert shot(pyquest_page, "result-390")


# ---------------------------------------------------------------- 面板 / 弹窗


def test_modal_slides_in_over_a_quarter_second(pyquest_page: Page, pyquest_url: str) -> None:
    """openModal 的弹窗 0.25 s 滑入（transform 在两帧间变化），遮罩同步淡入；终态 transform 为 none。"""
    open_game(pyquest_page, pyquest_url, reduced_motion=False)
    pyquest_page.locator(f"{GAME} [data-pq-settings]").click()
    dialog = pyquest_page.get_by_role("dialog", name="设置", exact=True)
    expect(dialog).to_be_visible()
    frames = dialog.evaluate(
        """dlg => { const anims = dlg.getAnimations(); const anim = anims.find(a => a.animationName === 'pq-panel-in');
             if (!anim) return null; anim.pause(); anim.currentTime = 0; const first = getComputedStyle(dlg).transform;
             anim.currentTime = anim.effect.getTiming().duration / 2; const mid = getComputedStyle(dlg).transform;
             anim.currentTime = anim.effect.getTiming().duration; const last = getComputedStyle(dlg).transform;
             const backdrop = dlg.parentElement.getAnimations().find(a => a.animationName === 'pq-backdrop-in');
             return { first, mid, last, duration: anim.effect.getTiming().duration,
                      backdropDuration: backdrop ? backdrop.effect.getTiming().duration : null }; }"""
    )
    assert frames, "弹窗必须有 pq-panel-in 滑入动画"
    assert frames["duration"] == 250 and frames["backdropDuration"] == 250, frames
    assert frames["first"] != frames["mid"] != frames["last"], f"transform 必须在帧间变化：{frames}"
    # fill-mode forwards 下 to { transform: none } 的计算值是单位矩阵，动画结束后（类仍在、动画已完）回到 none
    assert frames["first"] != "none" and frames["last"] in ("none", "matrix(1, 0, 0, 1, 0, 0)"), frames
    assert shot(pyquest_page, "modal-mid")


def test_button_press_scales_down_with_a_ripple(pyquest_page: Page, pyquest_url: str) -> None:
    """按压 .pq-btn：120 ms 内缩到 0.97（保留原有 1px 下压）并闪一层径向高光；松开即恢复。"""
    open_game(pyquest_page, pyquest_url, reduced_motion=False)
    btn = pyquest_page.get_by_role("button", name="关于", exact=True)
    before = btn.evaluate("b => ({ transform: getComputedStyle(b).transform, duration: getComputedStyle(b).transitionDuration })")
    assert "0.12s" in before["duration"], before
    btn.hover()
    pyquest_page.mouse.down()
    pyquest_page.wait_for_timeout(60)  # :active 的样式在下一帧才落：等 pq-press-ripple 启动（它只有 120 ms）
    ripple = btn.evaluate(
        """b => { const a = b.getAnimations({ subtree: true }).find(x => x.animationName === 'pq-press-ripple'); if (!a) return null;
             a.pause(); a.currentTime = a.effect.getTiming().duration / 2;
             return { duration: a.effect.getTiming().duration, opacity: parseFloat(getComputedStyle(b, '::after').opacity) }; }"""
    )
    pyquest_page.wait_for_timeout(200)
    pressed = btn.evaluate("b => getComputedStyle(b).transform")
    assert shot(pyquest_page, "button-pressed")
    pyquest_page.mouse.move(0, 0)  # 按住移开再松开：不触发 click，留在主菜单
    pyquest_page.mouse.up()
    pyquest_page.wait_for_timeout(250)
    released = btn.evaluate("b => getComputedStyle(b).transform")
    assert ripple and ripple["duration"] == 120 and ripple["opacity"] > 0, f"按压必须启动 120 ms 的径向高光动画：{ripple}"
    m = [float(v) for v in re.findall(r"[-\d.]+", pressed)]
    assert 0.95 <= m[0] <= 0.99 and 0.95 <= m[3] <= 0.99 and m[5] == 1, f"按压：缩到 0.97 且下压 1px：{pressed}"
    assert before["transform"] == released == "none", (before, released)


def record_waapi(page: Page) -> None:
    """从平台侧包一层 Element.prototype.animate，记录页面发起的每个 WAAPI 动画（不动模块内部；与 test_09 的 record_sfx 同法）。"""
    page.evaluate(
        """() => { const orig = Element.prototype.animate; window.__pqAnimate = [];
             Element.prototype.animate = function (kf, opts) {
               window.__pqAnimate.push({ focused: this === document.activeElement, tag: this.tagName, duration: opts && opts.duration,
                                         keys: JSON.stringify(kf) });
               return orig.call(this, kf, opts); }; }"""
    )


def test_focus_ring_fades_in_over_150_ms_on_keyboard_focus(pyquest_page: Page, pyquest_url: str) -> None:
    """键盘聚焦：焦点环 150 ms 淡入（WAAPI，不抢元素自己的 animation / transition），落定后仍是 3px 金环。"""
    open_game(pyquest_page, pyquest_url, reduced_motion=False)
    record_waapi(pyquest_page)
    for _ in range(12):
        pyquest_page.keyboard.press("Tab")
        if pyquest_page.evaluate("document.activeElement && document.activeElement.closest('[data-pyquest-game]') !== null"):
            break
    focused = pyquest_page.evaluate("document.activeElement.tagName")
    fades = [a for a in pyquest_page.evaluate("window.__pqAnimate") if a["focused"] and "outlineColor" in a["keys"]]
    assert fades and fades[-1]["tag"] == focused and fades[-1]["duration"] == 150, f"键盘聚焦必须对被聚焦元素发起一个 150 ms 的 outline-color 淡入：{fades}"
    # 等被聚焦元素上的动画（淡入 + 焦点衬边的 box-shadow 过渡）真正跑完，而不是睡固定毫秒（无头渲染器在机器繁忙时可能几帧不出帧）
    pyquest_page.evaluate("async () => { await Promise.all(document.activeElement.getAnimations().map(a => a.finished.catch(() => {}))); }")
    ring = pyquest_page.evaluate(
        "el => ({ color: getComputedStyle(el).outlineColor, width: getComputedStyle(el).outlineWidth, running: el.getAnimations().length })",
        pyquest_page.evaluate_handle("document.activeElement"),
    )
    assert ring == {"color": GOLD, "width": "3px", "running": 0}, ring
    assert shot(pyquest_page, "focus-ring")


# ---------------------------------------------------------------- 结算：星级粒子 / 金币飞入


SAMPLER = """() => {
  const root = document.querySelector('[data-pyquest-game]');
  const s = window.__pqMotion = { stars: [], sparks: 0, sparkView: null, flies: 0, fly: null, coinTexts: [], coinStamps: [], hudPulse: false, frames: 0 };
  const tick = now => {
    const on = root.querySelectorAll(".pq-result__star[data-pq-star='on']").length;
    if (s.stars[s.stars.length - 1] !== on) s.stars.push(on);
    const sparks = root.querySelectorAll(".pq-spark");
    if (sparks.length && s.sparkView === null) s.sparkView = { opacity: parseFloat(getComputedStyle(sparks[0]).opacity), w: sparks[0].getBoundingClientRect().width };
    s.sparks = Math.max(s.sparks, sparks.length);
    const flies = root.querySelectorAll(".pq-coin-fly");
    if (flies.length && s.fly === null) {
      const kf = flies[0].getAnimations()[0].effect.getKeyframes();
      s.fly = { from: kf[0].transform, to: kf[kf.length - 1].transform };
      s.flyIcon = flies[0].firstElementChild.getBoundingClientRect().width; // 精灵里的金币图标必须真的有尺寸（不是 0 宽）
    }
    s.flies = Math.max(s.flies, flies.length);
    const count = root.querySelector("[data-pq-coin-count]");
    if (count && s.coinTexts[s.coinTexts.length - 1] !== count.textContent) { s.coinTexts.push(count.textContent); if (count.textContent.charAt(0) === '+') s.coinStamps.push(now); }
    if (root.querySelector(".pq-coins.is-pulse")) s.hudPulse = true;
    if (++s.frames < 900) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}"""


def play_three_star_trial(page: Page, pyquest_url: str) -> None:
    start_game(page, pyquest_url, reduced_motion=False)
    enter_trial(page)
    for i in range(10):
        answer(page, True)
        if i < 9:
            next_question(page)
    page.evaluate(SAMPLER)
    settle(page)


SCROLL_CONTAINERS = """() => ['.pq-frame', '.pq-stage', '.pq-screen-host'].map(c => { const e = document.querySelector('[data-pyquest-game] ' + c); return [e.scrollLeft, e.scrollTop]; })"""


def test_trial_result_pops_stars_with_gold_sparks_and_flies_coins_into_the_hud(pyquest_page: Page, pyquest_url: str) -> None:
    """3★ 结算：星逐颗点亮（≥2 个不同帧）且每颗迸出金色火花；金币 0.8 s 计数，若干金币精灵从计数器飞进标题栏金币，HUD 到达时脉冲。"""
    play_three_star_trial(pyquest_page, pyquest_url)
    result = pyquest_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result.locator("[data-pq-beat='stars'] .pq-result__star[data-pq-star='on']")).to_have_count(3, timeout=10_000)
    assert shot(pyquest_page, "result-stars")
    expect(result.locator("[data-pq-beat='tip'].is-in")).to_be_visible(timeout=10_000)
    pyquest_page.wait_for_timeout(1600)  # 最后几枚金币与 HUD 脉冲落定
    s = pyquest_page.evaluate("window.__pqMotion")
    # 推入途中结算页就把焦点交给「返回地图」：浏览器不得为此原生卷动框架 / 舞台（否则整块舞台错位、节拍左侧被裁掉）
    assert pyquest_page.evaluate(SCROLL_CONTAINERS) == [[0, 0], [0, 0], [0, 0]], "屏幕推入不得让任何 overflow 容器原生卷动"

    assert len(s["stars"]) >= 3 and s["stars"][-1] == 3, f"星级必须逐颗点亮（至少 0→1→…→3 的多个帧）：{s['stars']}"
    assert s["sparks"] >= 6, f"每颗星点亮时必须有火花粒子：{s}"
    # 首帧采样可能落在迸出后几百毫秒（机器繁忙），所以只排除「透明 / 0 尺寸」这种真失效，不卡具体大小
    assert s["sparkView"]["opacity"] > 0.3 and s["sparkView"]["w"] >= 2, f"火花迸出后必须真的看得见（不透明、有尺寸）：{s['sparkView']}"
    star_timing = result.locator(".pq-result__star[data-pq-star='on']").first.evaluate("el => getComputedStyle(el).animationDuration")
    assert star_timing == "0.6s", star_timing

    assert len(s["coinTexts"]) >= 3 and s["coinTexts"][-1] == f"+{FIRST_TRIAL_THREE_STARS}", f"金币必须逐枚计数：{s['coinTexts']}"
    span = s["coinStamps"][-1] - s["coinStamps"][0]
    # 标称 0.8 s 已由 token 断言（PyQuestMotion.duration('coin') == 800）；这里只做墙钟 sanity：不是瞬间、也没有拖到数秒
    assert 500 <= span <= 1500, f"计数时长必须是 0.8 s（token --pq-dur-coin），实测 {span:.0f} ms"

    assert 3 <= s["flies"] <= 12, f"金币精灵数量应随金额有上限：{s}"
    assert s["flyIcon"] >= 20, f"金币精灵里的图标必须有尺寸（不能被 svg max-width 压成 0 宽）：{s['flyIcon']}"
    hud = pyquest_page.evaluate(
        """() => { const r = document.querySelector('[data-pyquest-game] [data-pq-coins] svg').getBoundingClientRect();
             const c = document.querySelector('[data-pq-coin-count]').getBoundingClientRect();
             return { to: [r.left + r.width / 2, r.top + r.height / 2], from: [c.left + c.width / 2, c.top + c.height / 2] }; }"""
    )
    to = [float(v) for v in re.findall(r"[-\d.]+", s["fly"]["to"])]
    frm = [float(v) for v in re.findall(r"[-\d.]+", s["fly"]["from"])]
    assert abs(to[0] - hud["to"][0]) <= 2 and abs(to[1] - hud["to"][1]) <= 2, f"金币精灵的终点必须是标题栏金币：{to} vs {hud['to']}"
    assert abs(frm[0] - hud["from"][0]) <= 60 and abs(frm[1] - hud["from"][1]) <= 60, f"起点是结算页的计数器：{frm} vs {hud['from']}"
    assert s["hudPulse"], "金币到达时 HUD 必须脉冲（.pq-coins.is-pulse）"
    expect(pyquest_page.locator(f"{GAME} .pq-coins")).not_to_have_class(re.compile(r"\bis-pulse\b"))
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text(str(FIRST_TRIAL_THREE_STARS))
    assert pyquest_page.locator(f"{GAME} .pq-coin-fly").count() == 0, "飞行结束后精灵必须清理"
    assert shot(pyquest_page, "result-coins")


@pytest.mark.parametrize("mode", ["system", "toggle"])
def test_reduced_motion_shows_identical_final_states_with_zero_running_animations(pyquest_page: Page, pyquest_url: str, mode: str) -> None:
    """动效减弱（系统偏好 / 用户开关）：屏幕不进场、弹窗不滑、星与金币即刻到位、没有火花与飞行精灵，根节点内 getAnimations() 为零；
    最终 DOM 与动画路径一致。"""
    if mode == "system":
        start_game(pyquest_page, pyquest_url, reduced_motion=True)
    else:
        archive = base_archive()
        archive["settings"]["reducedMotion"] = True
        continue_with_archive(pyquest_page, pyquest_url, archive, reduced_motion=False)
    assert pyquest_page.evaluate("PyQuestMotion.reduced()") is True

    record_waapi(pyquest_page)
    for _ in range(12):
        pyquest_page.keyboard.press("Tab")
        if pyquest_page.evaluate("document.activeElement && document.activeElement.closest('[data-pyquest-game]') !== null"):
            break
    ring = pyquest_page.evaluate(
        "el => ({ color: getComputedStyle(el).outlineColor, width: getComputedStyle(el).outlineWidth, running: el.getAnimations().length })",
        pyquest_page.evaluate_handle("document.activeElement"),
    )
    assert ring == {"color": GOLD, "width": "3px", "running": 0}, f"动效减弱：焦点环直接完整显示，不淡入：{ring}"
    assert not [a for a in pyquest_page.evaluate("window.__pqAnimate") if "outlineColor" in a["keys"]]

    pyquest_page.evaluate("PyQuestGame.active.showAbout()")
    settled = pyquest_page.evaluate(
        """() => { const s = document.querySelector('.pq-screen'); return { entering: s.classList.contains('is-entering'), anims: s.getAnimations().length }; }"""
    )
    assert settled["entering"] is False and settled["anims"] == 0, settled
    pyquest_page.locator(f"{GAME} [data-pq-settings]").click()
    dialog = pyquest_page.get_by_role("dialog", name="设置", exact=True)
    expect(dialog).to_be_visible()
    assert dialog.evaluate("d => d.getAnimations().concat(d.parentElement.getAnimations()).length") == 0
    assert dialog.evaluate("d => getComputedStyle(d).transform") == "none"
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)

    pyquest_page.evaluate("PyQuestGame.active.showMap()")
    enter_trial(pyquest_page)
    for i in range(10):
        answer(pyquest_page, True)
        if i < 9:
            next_question(pyquest_page)
    pyquest_page.evaluate(SAMPLER)
    result = settle(pyquest_page)
    expect(result.locator("[data-pq-beat='tip'].is-in")).to_be_visible()
    pyquest_page.wait_for_timeout(1200)
    s = pyquest_page.evaluate("window.__pqMotion")
    assert s["sparks"] == 0 and s["flies"] == 0 and s["hudPulse"] is False, s
    assert len(s["stars"]) <= 2 and s["stars"][-1] == 3 and s["coinTexts"][-1] == f"+{FIRST_TRIAL_THREE_STARS}", s
    running = pyquest_page.evaluate("host => document.getAnimations().filter(a => a.effect && a.effect.target && host.contains(a.effect.target)).length", pyquest_page.locator(GAME).element_handle())
    assert running == 0, "动效减弱：游戏根节点内不得有运行中的动画"
    assert result.locator("[data-pq-beat='stars'] .pq-result__star[data-pq-star='on']").count() == 3
    expect(result.locator("[data-pq-coin-count]")).to_have_text(f"+{FIRST_TRIAL_THREE_STARS}")
    expect(pyquest_page.locator(f"{GAME} [data-pq-coin-value]")).to_have_text(str(FIRST_TRIAL_THREE_STARS))
    assert shot(pyquest_page, f"result-reduced-{mode}")


# ---------------------------------------------------------------- 地图修正（#77 移交）


def test_focusing_an_offscreen_node_never_scrolls_the_map_viewport_natively(pyquest_page: Page, pyquest_url: str) -> None:
    """390px：聚焦视口外（下方 / 右方）的节点时，浏览器不得原生卷动 .pq-map__viewport（scrollLeft/Top 恒为 0），而是由地图自己的平移把节点带入视野。"""
    pyquest_page.set_viewport_size({"width": 390, "height": 844})
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    before = wait_view_settled(pyquest_page)
    focus_scroll = pyquest_page.evaluate(
        """() => { const vp = document.querySelector('[data-pq-map-viewport]'); document.querySelector('.pq-node[data-pq-level="w01"]').focus();
             return { left: vp.scrollLeft, top: vp.scrollTop, overflow: getComputedStyle(vp).overflowX, anim: document.querySelector('.pq-map').hasAttribute('data-pq-anim') }; }"""
    )
    assert focus_scroll["left"] == 0 and focus_scroll["top"] == 0, f"聚焦不得让视口原生卷动：{focus_scroll}"
    assert focus_scroll["overflow"] == "clip", "视口必须是 overflow: clip（不是可编程卷动的 hidden）"
    assert focus_scroll["anim"] is True, "节点在视口外：地图应正在平移过去"
    x, y, _ = wait_view_settled(pyquest_page)
    assert y > before[1] + 500, f"W01 在大陆左下：视口必须向下平移到它（before y={before[1]}，after y={y}）"
    after = pyquest_page.evaluate("vp => [vp.scrollLeft, vp.scrollTop]", pyquest_page.locator(f"{GAME} [data-pq-map-viewport]").element_handle())
    assert after == [0, 0]
    assert shot(pyquest_page, "map-focus-390")


def test_focusing_during_an_active_pan_retargets_the_pan_to_the_focused_node(pyquest_page: Page, pyquest_url: str) -> None:
    """平移进行中聚焦另一关：ensureVisible 以平移的目的地为参照，必要时取消并改道——最终落在被聚焦的节点，而不是原目的地。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-w08-done.json")
    wait_view_settled(pyquest_page)  # 前沿 W09
    overview = pyquest_page.get_by_role("button", name="总览", exact=True)
    overview.click()
    wait_view_settled(pyquest_page)
    # 退出总览（700 ms 平移回 W09）并在同一任务里立刻聚焦 W01：保证聚焦发生在平移进行中，不受机器负载影响
    mid = pyquest_page.evaluate(
        """() => { const btn = [...document.querySelectorAll('[data-pyquest-game] .pq-map__bar button')].find(b => b.textContent.trim() === '总览');
             btn.click();
             const flying = document.querySelector('.pq-map').hasAttribute('data-pq-anim');
             document.querySelector('.pq-node[data-pq-level="w01"]').focus();
             return flying; }"""
    )
    assert mid is True, "聚焦必须发生在平移进行中"
    x, y, scale = wait_view_settled(pyquest_page)
    assert (x, scale) == (0, 1) and abs(y - (4320 - 900)) <= 0.5, f"平移必须改道到 W01（左下角夹紧）而不是继续去 W09：{(x, y, scale)}"
    focused = pyquest_page.evaluate("document.activeElement.getAttribute('data-pq-level')")
    assert focused == "w01"
    assert shot(pyquest_page, "map-retarget")


def test_map_bar_plates_use_the_v2_shell_icons(pyquest_page: Page, pyquest_url: str) -> None:
    """集市 / 荣耀殿堂 / 实验室的钢板图标按钮换成 #77 的外壳图标 shop / hall / labs（data-pq-plate 与 svg[data-pq-icon] 一致）；
    「待领取」保持卷轴 scroll（它不是冒险档案入口）。"""
    import_fixture_and_continue(pyquest_page, pyquest_url, "archive-w01-cleared.json")
    plates = pyquest_page.evaluate(
        """() => [...document.querySelectorAll('[data-pyquest-game] .pq-icon-plate')].map(p => [p.getAttribute('data-pq-plate'), p.querySelector('svg[data-pq-icon]')?.getAttribute('data-pq-icon')])"""
    )
    icons = dict(plates)
    assert icons.get("shop") == "shop" and icons.get("hall") == "hall" and icons.get("labs") == "labs", plates
    assert icons.get("scroll") == "scroll", plates
    assert shot(pyquest_page, "map-plates")
