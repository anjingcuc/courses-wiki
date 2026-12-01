"""T15：首次引导、原创音频、减少动态效果、键盘与焦点、全屏与多视口、SVG 降级远征、即时导航稳定性与无占位交付。"""

from __future__ import annotations

import json
import re
from pathlib import Path

from playwright.sync_api import Locator, Page, expect
import pytest


pytestmark = pytest.mark.game

ARCHIVE_KEY = "zhiyu-watch:archive:v1"
ROOT = Path(__file__).resolve().parents[2]
SCREENSHOTS = ROOT / "tests" / "game" / "screenshots" / "t15"

GAME_ROOT_MARKUP = (
    '<div class="zg-frame" data-game-frame>'
    '<div class="zg-stage" data-game-stage>'
    '<div class="zg-screen-host" data-game-screen></div>'
    "</div>"
    "</div>"
    '<div data-game-modal></div>'
)

WEBGL_OFF = """
const originalGetContext = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function (type, ...args) {
  if (String(type).includes('webgl')) return null;
  return originalGetContext.call(this, type, ...args);
};
"""

AUDIO_PROBE = """
(() => {
  window.__audioContexts = [];
  window.__oscillators = 0;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return;
  const Wrapped = function (...args) {
    const context = new Ctor(...args);
    window.__audioContexts.push(context);
    if (window.__audioContextHook) window.__audioContextHook(context);
    return context;
  };
  Wrapped.prototype = Ctor.prototype;
  window.AudioContext = Wrapped;
  window.webkitAudioContext = Wrapped;
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...args) {
    window.__oscillators += 1;
    return start.apply(this, args);
  };
})();
"""

# 模拟浏览器自动播放限制：上下文保持“已挂起”，resume() 被策略拒绝。
AUTOPLAY_BLOCK = """
(() => {
  window.__audioContextHook = (context) => {
    Object.defineProperty(context, 'state', { configurable: true, get: () => 'suspended' });
    context.resume = () => Promise.reject(new Error('autoplay blocked by policy'));
  };
})();
"""

RAF_PROBE = """
(() => {
  window.__rafCount = 0;
  /* 记录已排队但尚未触发的动画帧回调：每条运行中的 rAF 循环在任意时刻恰好占 1 个名额，
     循环被取消（页面隐藏 / 实例销毁）即释放；叠加第二条循环会稳定地显示 2 个。 */
  window.__rafPending = new Set();
  const raf = window.requestAnimationFrame.bind(window);
  const caf = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => {
    const id = raf((time) => { window.__rafPending.delete(id); window.__rafCount += 1; callback(time); });
    window.__rafPending.add(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => { window.__rafPending.delete(id); caf(id); };
})();
"""

VISIBILITY_PROBE = """
(() => {
  window.__hiddenFlag = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hiddenFlag });
  window.__setHidden = (hidden) => {
    window.__hiddenFlag = hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  };
})();
"""


def open_game(page: Page, game_url: str) -> None:
    page.goto(game_url)
    page.wait_for_load_state("networkidle")


def open_fresh_map(page: Page, game_url: str) -> None:
    open_game(page, game_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def read_archive(page: Page) -> dict:
    return page.evaluate(f"JSON.parse(localStorage.getItem('{ARCHIVE_KEY}'))")


def callout(page: Page) -> Locator:
    return page.get_by_role("note", name="首次引导", exact=True)


def wait_for_canvas(page: Page) -> None:
    expect(page.get_by_role("img", name="浮空大陆立体地图", exact=True)).to_be_visible()


def open_map_settings(page: Page) -> None:
    page.get_by_role("region", name="世界地图", exact=True).get_by_role("button", name="设置", exact=True).click()
    expect(page.get_by_role("dialog", name="设置", exact=True)).to_be_visible()


def raf_pending(page: Page) -> int:
    return page.evaluate("window.__rafPending.size")


def max_raf_pending(page: Page, samples: int = 6, gap: int = 60) -> int:
    """连续采样已排队的动画帧回调数，取最大值：一条循环恒为 1，叠加循环稳定显示 2 以上，与机器负载无关。"""
    values = []
    for _ in range(samples):
        page.wait_for_timeout(gap)
        values.append(raf_pending(page))
    return max(values)


def answer_key() -> dict[str, str]:
    """与 T01 相同的两个权威来源：原小测 JSON + 补充题库。"""
    chapter_html = (ROOT / "site" / "aissop" / "cli-to-agent" / "index.html").read_text(encoding="utf-8")
    match = re.search(r'<script type="application/json" class="quiz-data">(.*?)</script>', chapter_html, flags=re.DOTALL)
    assert match is not None
    original = json.loads(match.group(1))["questions"]
    supplement = json.loads((ROOT / "docs" / "aissop" / "game" / "terminal-rift.supplement.json").read_text(encoding="utf-8"))["questions"]
    return {question["q"]: question["opts"][question["a"]] for question in original + supplement}


def complete_current_trial(page: Page, answers: dict[str, str]) -> None:
    for position in range(1, 11):
        question = page.get_by_role("group", name="当前题目", exact=True).get_by_role("heading").inner_text()
        page.get_by_role("radio", name=answers[question], exact=True).check()
        if position < 10:
            page.get_by_role("button", name="下一题", exact=True).click()
        else:
            page.get_by_role("button", name="提交试炼", exact=True).click()
    expect(page.get_by_role("region", name="试炼结算", exact=True)).to_be_visible()


def shot(page: Page, name: str, key: bool = False) -> None:
    """关键截图（视口、引导、SVG 降级、全屏）以 JPEG 留存于仓库供视觉验收；其余只写入被忽略的 test-results/ 作诊断。"""
    if key:
        SCREENSHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(SCREENSHOTS / f"{name}.jpg"), full_page=True, type="jpeg", quality=85)
        return
    target = ROOT / "test-results" / "t15"
    target.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(target / f"{name}.png"), full_page=True)


def test_first_run_tutorial_is_three_short_steps_skippable_and_replayable(game_page: Page, game_url: str) -> None:
    """全新档案进入三步引导：选中首节点 → 识别情报站与试炼 → 模拟选择与金币反馈预览；可跳过、刷新续接、从设置重播。"""
    open_fresh_map(game_page, game_url)
    expect(callout(game_page)).to_have_attribute("data-tutorial-step", "1")
    expect(callout(game_page)).to_contain_text("终端裂谷")
    node = game_page.locator("[data-level-id='terminal-rift']")
    expect(node).to_have_class(re.compile(r"is-tutorial-target"))
    assert read_archive(game_page)["onboarding"] == {"done": False, "step": 1}
    shot(game_page, "t15-tutorial-step1-1366", key=True)

    node.click()
    expect(callout(game_page)).to_have_attribute("data-tutorial-step", "2")
    expect(callout(game_page)).to_contain_text("情报站")
    expect(callout(game_page)).to_contain_text("试炼")
    details = game_page.locator(".zg-node-detail")
    expect(details.get_by_role("button", name="进入情报站", exact=True)).to_have_class(re.compile(r"zg-tutorial-target"))
    expect(details.get_by_role("button", name="开始试炼", exact=True)).to_have_class(re.compile(r"zg-tutorial-target"))
    assert read_archive(game_page)["onboarding"] == {"done": False, "step": 2}

    # 中途刷新：引导停在第 2 步，回到地图后提示重新打开详情，而不是从头再来或直接消失。
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(callout(game_page)).to_have_attribute("data-tutorial-step", "2")
    expect(callout(game_page)).to_contain_text("重新打开详情")
    node.click()
    expect(callout(game_page)).to_contain_text("下一步")

    callout(game_page).get_by_role("button", name="下一步", exact=True).click()
    expect(callout(game_page)).to_have_attribute("data-tutorial-step", "3")
    mock = callout(game_page).get_by_role("group", name="模拟选择", exact=True)
    expect(callout(game_page)).to_contain_text("命令行界面")
    expect(mock.get_by_role("button")).to_have_count(2)
    shot(game_page, "t15-tutorial-step3-1366", key=True)

    mock.get_by_role("button", name="GUI", exact=True).click()
    expect(callout(game_page)).to_contain_text("回答错误")
    assert read_archive(game_page)["coins"] == 0
    mock.get_by_role("button", name="CLI", exact=True).click()
    expect(game_page.get_by_label("金币反馈", exact=True)).to_contain_text("金币反馈预览 +20")
    expect(callout(game_page)).to_contain_text("回答正确")
    done = callout(game_page).get_by_role("button", name="完成引导", exact=True)
    expect(done).to_be_visible()
    expect(done).to_be_focused()
    # 预览不改经济：金币仍为 0，引导尚未标记完成。
    assert read_archive(game_page)["coins"] == 0
    assert read_archive(game_page)["onboarding"] == {"done": False, "step": 3}

    done.click()
    expect(callout(game_page)).to_have_count(0)
    expect(game_page.get_by_role("region", name="世界地图", exact=True).get_by_role("status")).to_contain_text("引导完成")
    assert read_archive(game_page)["onboarding"] == {"done": True, "step": 3}
    expect(node).not_to_have_class(re.compile(r"is-tutorial-target"))

    # 从设置重播：回到第 1 步，随时可跳过。
    open_map_settings(game_page)
    game_page.get_by_role("button", name="重播首次引导", exact=True).click()
    expect(callout(game_page)).to_have_attribute("data-tutorial-step", "1")
    assert read_archive(game_page)["onboarding"] == {"done": False, "step": 1}
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    expect(callout(game_page)).to_have_count(0)
    expect(game_page.get_by_role("region", name="世界地图", exact=True).get_by_role("status")).to_contain_text("已跳过")
    assert read_archive(game_page)["onboarding"] == {"done": True, "step": 3}
    # 已完成的引导不再打扰：刷新回到地图时没有引导提示。
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(callout(game_page)).to_have_count(0)


def test_tutorial_leaves_existing_archives_alone(game_page: Page, game_url: str) -> None:
    """没有引导记录的既有档案视为已完成：导入后不会突然弹出引导。"""
    open_game(game_page, game_url)
    legacy = {
        "version": 1,
        "levelId": "terminal-rift",
        "settings": {"reducedMotion": False},
        "coins": 0,
        "best": {"correct": 0, "stars": 0, "perfect": False, "attempts": 0},
        "draft": None,
        "rngState": 1831565813,
        "lastQuestionOrder": [],
        "settledAttempts": [],
    }
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    game_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "legacy.json",
        "mimeType": "application/json",
        "buffer": json.dumps(legacy).encode(),
    })
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(callout(game_page)).to_have_count(0)
    assert "onboarding" not in read_archive(game_page)
    # 非法的引导记录被拒绝导入，且不改动当前进度。
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    before = game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')")
    broken = json.loads(before)
    broken["onboarding"] = {"done": "yes", "step": 9}
    game_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "broken.json",
        "mimeType": "application/json",
        "buffer": json.dumps(broken).encode(),
    })
    expect(game_page.get_by_role("alert")).to_contain_text("首次引导记录无效")
    assert game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')") == before


def test_music_and_sfx_default_off_persist_separately_and_play_only_after_opt_in(game_page: Page, game_url: str) -> None:
    """音乐与音效默认关闭；分别开启后由 Web Audio 即时合成，刷新后设置保留；金币入账触发短音效。"""
    game_page.add_init_script(AUDIO_PROBE)
    game_page.add_init_script(VISIBILITY_PROBE)
    open_game(game_page, game_url)
    game_page.get_by_role("button", name="设置", exact=True).click()
    music = game_page.get_by_role("checkbox", name="背景音乐（原创合成）", exact=True)
    sfx = game_page.get_by_role("checkbox", name="短音效", exact=True)
    expect(music).not_to_be_checked()
    expect(sfx).not_to_be_checked()
    status = game_page.get_by_role("status", name="音频状态", exact=True)
    expect(status).to_contain_text("默认")
    assert game_page.evaluate("window.__audioContexts.length") == 0
    # 尚未改动任何偏好：没有档案落盘，也没有音频上下文被创建。
    assert game_page.evaluate("localStorage.getItem('zhiyu-watch:archive:v1')") is None

    music.check()
    expect(status).to_contain_text("背景音乐播放中")
    game_page.wait_for_function("window.__oscillators >= 11")
    assert game_page.evaluate("window.__audioContexts[0].state") == "running"
    assert read_archive(game_page)["settings"] == {"reducedMotion": False, "music": True, "sfx": False}

    # 页面隐藏：音乐上下文挂起、停止排程；恢复可见后继续播放，不叠加第二套调度。
    scheduled = game_page.evaluate("window.__oscillators")
    game_page.evaluate("window.__setHidden(true)")
    game_page.wait_for_function("window.__audioContexts[0].state === 'suspended'")
    game_page.wait_for_timeout(600)
    assert game_page.evaluate("window.__oscillators") == scheduled
    game_page.evaluate("window.__setHidden(false)")
    expect(status).to_contain_text("背景音乐播放中")
    game_page.wait_for_function("window.__audioContexts[0].state === 'running'")
    assert game_page.evaluate("window.__audioContexts.length") == 1

    music.uncheck()
    expect(status).to_contain_text("背景音乐关闭")
    sfx.check()
    expect(status).to_contain_text("短音效开启")
    game_page.get_by_role("button", name="完成", exact=True).click()
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="设置", exact=True).click()
    expect(game_page.get_by_role("checkbox", name="背景音乐（原创合成）", exact=True)).not_to_be_checked()
    expect(game_page.get_by_role("checkbox", name="短音效", exact=True)).to_be_checked()
    exported_settings = read_archive(game_page)["settings"]
    assert exported_settings["music"] is False and exported_settings["sfx"] is True

    # 音效只在入账时响起：文件签名鉴定所首通 +50 金币时合成短音效（金币 + 成功）。
    game_page.get_by_role("button", name="完成", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    game_page.get_by_role("button", name="实验室", exact=True).click()
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    hub.locator("[data-lab-id='file-signatures'] [data-scene-id='sig-pe-as-jpg']").click()
    before = game_page.evaluate("window.__oscillators")
    scene = game_page.locator("[data-lab-id='file-signatures'][data-active-scene='sig-pe-as-jpg']")
    scene.get_by_role("button", name="PE 可执行文件伪装成图片", exact=True).click()
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    expect(game_page.get_by_label("金币反馈", exact=True)).to_contain_text("金币 +50")
    game_page.wait_for_function(f"window.__oscillators >= {before + 5}")


def test_autoplay_restriction_yields_a_status_not_an_unhandled_error(game_page: Page, game_url: str) -> None:
    """浏览器拒绝恢复音频上下文时只提示“暂时阻止了播放”，控制台无未处理错误，设置仍被记住。"""
    game_page.add_init_script(AUDIO_PROBE)
    game_page.add_init_script(AUTOPLAY_BLOCK)
    open_game(game_page, game_url)
    game_page.get_by_role("button", name="设置", exact=True).click()
    game_page.get_by_role("checkbox", name="背景音乐（原创合成）", exact=True).check()
    status = game_page.get_by_role("status", name="音频状态", exact=True)
    expect(status).to_contain_text("浏览器暂时阻止了播放")
    expect(status).not_to_contain_text("播放中")
    game_page.get_by_role("checkbox", name="短音效", exact=True).check()
    expect(status).to_contain_text("短音效开启")
    game_page.get_by_role("button", name="完成", exact=True).click()
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="设置", exact=True).click()
    expect(game_page.get_by_role("checkbox", name="背景音乐（原创合成）", exact=True)).to_be_checked()
    expect(game_page.get_by_role("checkbox", name="短音效", exact=True)).to_be_checked()
    assert game_page.evaluate("window.__audioContexts.every(context => context.state !== 'running')")


def test_reduced_motion_stops_floating_loop_and_toggles_live_from_map_settings(game_page: Page, game_url: str) -> None:
    """默认持续漂浮驱动动画帧；开启减少动态效果后循环立即停止，再关闭即恢复，偏好随档案保存。"""
    game_page.add_init_script(RAF_PROBE)
    open_fresh_map(game_page, game_url)
    wait_for_canvas(game_page)
    game_page.wait_for_function("window.__rafPending.size >= 1")
    baseline = max_raf_pending(game_page)
    assert baseline >= 1, "默认模式下地图应有一条持续运行的动画循环"

    open_map_settings(game_page)
    reduced = game_page.get_by_role("checkbox", name="减少动态效果", exact=True)
    reduced.check()
    expect(game_page.locator("[data-aissop-game]")).to_have_class(re.compile(r"zg-reduced-motion"))
    game_page.get_by_role("button", name="完成", exact=True).click()
    wait_for_canvas(game_page)
    game_page.wait_for_function(f"window.__rafPending.size < {baseline}")
    assert max_raf_pending(game_page) < baseline, "减少动态效果后不应再有排队中的动画帧"
    assert read_archive(game_page)["settings"]["reducedMotion"] is True

    open_map_settings(game_page)
    game_page.get_by_role("checkbox", name="减少动态效果", exact=True).uncheck()
    expect(game_page.locator("[data-aissop-game]")).not_to_have_class(re.compile(r"zg-reduced-motion"))
    game_page.get_by_role("button", name="完成", exact=True).click()
    wait_for_canvas(game_page)
    game_page.wait_for_function(f"window.__rafPending.size >= {baseline}")
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    assert read_archive(game_page)["settings"]["reducedMotion"] is False


def focus_outline_is_visible(page: Page, locator: Locator) -> None:
    locator.focus()
    expect(locator).to_be_focused()
    styles = locator.evaluate("node => { const style = getComputedStyle(node); return { outline: style.outlineStyle, width: style.outlineWidth, shadow: style.boxShadow }; }")
    assert (styles["outline"] not in ("none", "") and styles["width"] != "0px") or styles["shadow"] not in ("none", ""), styles


def test_escape_returns_focus_to_the_trigger_across_every_screen(game_page: Page, game_url: str) -> None:
    """地图、情报站、试炼、补给站、实验室、实验场景、冒险档案与设置均支持键盘：Esc 返回并把焦点交还给触发元素。"""
    open_fresh_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    node = game_page.get_by_role("button", name="终端裂谷", exact=True)
    focus_outline_is_visible(game_page, node)
    game_page.keyboard.press("Enter")
    details = game_page.locator(".zg-node-detail")
    enter_intel = details.get_by_role("button", name="进入情报站", exact=True)
    expect(enter_intel).to_be_visible()
    focus_outline_is_visible(game_page, enter_intel)
    game_page.keyboard.press("Enter")
    intel = game_page.get_by_role("region", name="终端裂谷情报站", exact=True)
    expect(intel).to_be_visible()
    game_page.keyboard.press("Escape")
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    expect(game_page.locator(".zg-node-detail")).to_be_visible()
    expect(enter_intel).to_be_focused()

    # 试炼：Esc 回到地图并重新打开详情，焦点落在「开始试炼」；再 Esc 收起详情并把焦点还给节点。
    start_trial = details.get_by_role("button", name="开始试炼", exact=True)
    start_trial.focus()
    game_page.keyboard.press("Enter")
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    game_page.keyboard.press("Escape")
    expect(details.get_by_role("button", name="继续试炼", exact=True)).to_be_focused()
    game_page.keyboard.press("Escape")
    expect(game_page.locator(".zg-node-detail")).to_have_count(0)
    expect(node).to_be_focused()

    # 补给站 / 实验室 / 荣耀殿堂：Esc 回地图并把焦点交给顶栏入口。
    for label in ("补给站", "实验室"):
        entry = game_page.get_by_role("region", name="世界地图", exact=True).get_by_role("button", name=label, exact=True)
        entry.focus()
        game_page.keyboard.press("Enter")
        game_page.wait_for_timeout(100)
        game_page.keyboard.press("Escape")
        expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
        expect(entry).to_be_focused()

    # 实验场景：Esc 回枢纽，焦点落回该场景按钮。
    game_page.get_by_role("button", name="实验室", exact=True).click()
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    scene_button = hub.locator("[data-lab-id='file-signatures'] [data-scene-id='sig-pe-as-jpg']")
    scene_button.focus()
    game_page.keyboard.press("Enter")
    expect(game_page.locator("[data-active-scene='sig-pe-as-jpg']")).to_be_visible()
    game_page.keyboard.press("Escape")
    expect(hub).to_be_visible()
    expect(scene_button).to_be_focused()
    hub.get_by_role("button", name="返回地图", exact=True).click()

    # 设置弹层：Esc 关闭并把焦点交还给顶栏「设置」。
    settings_entry = game_page.get_by_role("region", name="世界地图", exact=True).get_by_role("button", name="设置", exact=True)
    settings_entry.focus()
    game_page.keyboard.press("Enter")
    expect(game_page.get_by_role("dialog", name="设置", exact=True)).to_be_visible()
    game_page.keyboard.press("Escape")
    expect(game_page.get_by_role("dialog", name="设置", exact=True)).to_have_count(0)
    expect(settings_entry).to_be_focused()

    # 冒险档案：Esc 回主菜单并把焦点交给「冒险档案」。
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    expect(game_page.get_by_role("region", name="冒险档案", exact=True)).to_be_visible()
    game_page.keyboard.press("Escape")
    archive_entry = game_page.get_by_role("button", name="冒险档案", exact=True)
    expect(archive_entry).to_be_focused()


def inside_viewport(box: dict | None, width: int, height: int) -> bool:
    return box is not None and box["x"] >= 0 and box["y"] >= 0 and box["x"] + box["width"] <= width and box["y"] + box["height"] <= height


def operate_core_flow(page: Page, width: int, height: int, label: str) -> None:
    """在给定视口完成一次可操作闭环：节点详情 → 情报站翻页 → 试炼作答 → 地图 → 补给站；关键控件都在视口内。"""
    page.set_viewport_size({"width": width, "height": height})
    page.get_by_role("button", name="开始游戏", exact=True).click()
    world = page.get_by_role("region", name="世界地图", exact=True)
    expect(world).to_be_visible()
    if callout(page).count():
        callout(page).get_by_role("button", name="跳过引导", exact=True).click()
    node = page.get_by_role("button", name="终端裂谷", exact=True)
    if width <= 700:
        node.scroll_into_view_if_needed()
    assert inside_viewport(node.bounding_box(), width, height)
    shot(page, f"t15-map-{label}", key=True)
    node.click()
    details = page.locator(".zg-node-detail")
    enter_intel = details.get_by_role("button", name="进入情报站", exact=True)
    enter_intel.scroll_into_view_if_needed()
    assert inside_viewport(enter_intel.bounding_box(), width, height)
    shot(page, f"t15-node-details-{label}")
    enter_intel.click()
    intel = page.get_by_role("region", name="终端裂谷情报站", exact=True)
    expect(intel).to_be_visible()
    next_page = intel.get_by_role("button", name="下一页", exact=True)
    next_page.click()
    shot(page, f"t15-intel-{label}")
    intel.get_by_role("button", name="前往试炼", exact=True).click()
    trial = page.get_by_role("region", name="终端裂谷试炼", exact=True)
    expect(trial).to_be_visible()
    first_radio = trial.get_by_role("radio").first
    first_radio.check()
    assert "已作答 1 / 10" in page.get_by_role("status", name="试炼进度", exact=True).inner_text()
    shot(page, f"t15-trial-{label}")
    trial.get_by_role("button", name="返回地图", exact=True).click()
    expect(world).to_be_visible()
    shop_entry = world.get_by_role("button", name="补给站", exact=True)
    shop_entry.click()
    shop = page.get_by_role("region", name="补给站", exact=True)
    expect(shop).to_be_visible()
    buy = shop.get_by_role("button", name=re.compile("购买 线索卡"))
    buy.scroll_into_view_if_needed()
    assert inside_viewport(buy.bounding_box(), width, height)
    shot(page, f"t15-shop-{label}")
    shop.get_by_role("button", name="返回地图", exact=True).click()
    expect(world).to_be_visible()
    for name in ("补给站", "实验室", "冒险档案", "设置", "返回主菜单"):
        button = world.get_by_role("button", name=name, exact=True)
        button.scroll_into_view_if_needed()
        assert inside_viewport(button.bounding_box(), width, height), name


@pytest.mark.parametrize(
    ("width", "height", "label"),
    [(1366, 768, "1366x768"), (1920, 1080, "1920x1080"), (390, 844, "narrow-390x844")],
)
def test_core_flow_stays_fully_operable_at_each_viewport(game_page: Page, game_url: str, width: int, height: int, label: str) -> None:
    """1366×768、1920×1080 与 390×844 窄屏：地图、详情、情报站、试炼与补给站的关键控件都完整落在视口内且可操作。"""
    open_game(game_page, game_url)
    operate_core_flow(game_page, width, height, label)


def test_fullscreen_enters_and_exits_with_the_game_still_operable(game_page: Page, game_url: str) -> None:
    """在设置里点击「全屏」进入浏览器全屏并照常操作；退出后恢复原始等比布局；窄屏下同样可切换。"""
    open_fresh_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    world = game_page.get_by_role("region", name="世界地图", exact=True)
    dialog = game_page.get_by_role("dialog", name="设置", exact=True)
    toggle = dialog.get_by_role("button", name="切换全屏", exact=True)

    def switch_fullscreen(enter: bool) -> None:
        """用真实点击切换全屏，并等待浏览器报告目标状态后再核对按钮文案。"""
        # headed 模式下全屏切换要求浏览器窗口处于前台：先把页面置前，再触发 Fullscreen API。
        game_page.bring_to_front()
        open_map_settings(game_page)
        expect(toggle).to_have_text("全屏" if enter else "退出全屏")
        toggle.click()
        game_page.wait_for_function(("!!" if enter else "!") + "document.fullscreenElement")
        expect(toggle).to_have_text("退出全屏" if enter else "全屏")
        dialog.get_by_role("button", name="完成", exact=True).click()
        expect(dialog).to_have_count(0)

    switch_fullscreen(enter=True)
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    expect(game_page.get_by_role("button", name="开始试炼", exact=True)).to_be_visible()
    shot(game_page, "t15-fullscreen-1366", key=True)
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(world).to_be_visible()
    # 退出全屏：舞台尺寸回到等比缩放（1366×768 下为 1600×900 的 0.853 倍）。
    switch_fullscreen(enter=False)
    frame_box = game_page.locator("[data-game-frame]").bounding_box()
    assert frame_box is not None and abs(frame_box["height"] - 768) < 2 and abs(frame_box["width"] - 1365.3) < 2

    # Chromium 在退出全屏后的约 1 秒内会忽略新的全屏请求（防止页面立刻把玩家锁回全屏），窄屏复测前稍等。
    game_page.wait_for_timeout(1500)
    game_page.set_viewport_size({"width": 390, "height": 844})
    switch_fullscreen(enter=True)
    world.get_by_role("button", name="终端裂谷", exact=True).click()
    expect(game_page.get_by_role("button", name="进入情报站", exact=True)).to_be_visible()
    switch_fullscreen(enter=False)
    assert game_page.evaluate("!document.fullscreenElement") is True
    expect(world.get_by_role("button", name="进入情报站", exact=True)).to_be_visible()

def test_webgl_disabled_svg_map_completes_a_full_expedition(game_page: Page, game_url: str) -> None:
    """WebGL 不可用时 SVG 地图承接完整远征：情报破译 +20、10 题试炼结算与补给站都可用，没有黑屏。"""
    game_page.add_init_script(WEBGL_OFF)
    open_fresh_map(game_page, game_url)
    expect(game_page.get_by_role("img", name="浮空大陆矢量地图", exact=True)).to_be_visible()
    expect(game_page.locator("canvas")).to_have_count(0)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    shot(game_page, "t15-svg-map-1366", key=True)
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="进入情报站", exact=True).click()
    intel = game_page.get_by_role("region", name="终端裂谷情报站", exact=True)
    expect(intel).to_be_visible()
    complete = intel.get_by_role("button", name="完成破译", exact=True)
    for _ in range(40):
        if complete.is_enabled():
            break
        intel.get_by_role("button", name="下一页", exact=True).click()
    complete.click()
    expect(game_page.get_by_label("金币反馈", exact=True)).to_contain_text("金币 +20")
    assert read_archive(game_page)["coins"] == 20
    intel.get_by_role("button", name="前往试炼", exact=True).click()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    complete_current_trial(game_page, answer_key())
    expect(game_page.get_by_role("region", name="试炼结算", exact=True)).to_contain_text("10 / 10")
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.locator("[data-level-id='terminal-rift']")).to_have_attribute("data-state", "mastered")
    expect(game_page.locator("[data-level-id='zero-gate']")).to_have_attribute("data-state", "available")
    game_page.get_by_role("button", name="补给站", exact=True).click()
    shop = game_page.get_by_role("region", name="补给站", exact=True)
    expect(shop).to_contain_text("金币：")
    shop.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.get_by_role("img", name="浮空大陆矢量地图", exact=True)).to_be_visible()


def instant_document_event(page: Page, game_present: bool) -> None:
    """复现 Material 即时导航对游戏的影响：内容区被替换后 document$ 发出通知（与 T09 同一驱动方式）。"""
    page.evaluate(
        """({ markup, gamePresent }) => {
          const old = document.querySelector('[data-aissop-game]');
          if (old) {
            window.__t15GameSlot = document.createComment('t15-game-slot');
            old.parentNode.insertBefore(window.__t15GameSlot, old);
            old.remove();
          }
          if (gamePresent) {
            const root = document.createElement('div');
            root.className = 'zg-root';
            root.setAttribute('data-aissop-game', '');
            root.innerHTML = markup;
            window.__t15GameSlot.replaceWith(root);
            window.__t15GameSlot = null;
          }
          window.document$.next(document.implementation.createHTMLDocument('即时导航'));
        }""",
        {"markup": GAME_ROOT_MARKUP, "gamePresent": game_present},
    )


def test_hidden_page_and_repeated_instant_navigation_never_stack_animation_frames(game_page: Page, game_url: str) -> None:
    """页面隐藏时停止动画帧、恢复可见后继续；反复即时导航离开再回来只保留一套地图与一条动画循环。
    判据是“已排队的动画帧回调数”：一条运行中的循环恒占 1 个名额，隐藏或销毁即释放，叠加循环会稳定显示 2 以上。"""
    game_page.add_init_script(RAF_PROBE)
    game_page.add_init_script(VISIBILITY_PROBE)
    open_fresh_map(game_page, game_url)
    wait_for_canvas(game_page)
    game_page.wait_for_function("window.__rafPending.size >= 1")
    baseline = max_raf_pending(game_page)
    assert baseline >= 1
    game_page.evaluate("window.__setHidden(true)")
    game_page.wait_for_function(f"window.__rafPending.size < {baseline}")
    assert max_raf_pending(game_page) < baseline, "页面隐藏后不应继续排队动画帧"
    game_page.evaluate("window.__setHidden(false)")
    game_page.wait_for_function(f"window.__rafPending.size >= {baseline}")

    for _ in range(3):
        instant_document_event(game_page, game_present=False)
        expect(game_page.locator("[data-aissop-game]")).to_have_count(0)
        instant_document_event(game_page, game_present=True)
        expect(game_page.locator("[data-aissop-game]")).to_have_count(1)
        game_page.get_by_role("button", name="继续远征", exact=True).click()
        wait_for_canvas(game_page)
        game_page.wait_for_function("window.__rafPending.size >= 1")
        assert max_raf_pending(game_page) <= baseline, "重复进入不得叠加动画循环"
    expect(game_page.locator(".zg-render-host")).to_have_count(1)
    expect(game_page.locator("canvas.zg-map-canvas")).to_have_count(1)
    expect(game_page.locator(".zg-node")).to_have_count(11)
    game_page.evaluate("window.__setHidden(true)")
    game_page.wait_for_function(f"window.__rafPending.size < {baseline}")
    assert max_raf_pending(game_page) < baseline
    game_page.evaluate("window.__setHidden(false)")
    game_page.wait_for_function(f"window.__rafPending.size >= {baseline}")


def test_every_button_is_real_and_no_placeholder_remains(game_page: Page, game_url: str) -> None:
    """最终核对：地图 10 主线 + 1 支线、补给站五种道具、五个实验、裂隙入口、16 项成就均可达，所有按钮都有可访问名称，没有敬请期待。"""
    open_fresh_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    expect(game_page.locator(".zg-node")).to_have_count(11)
    assert game_page.locator(".zg-node[data-kind='side']").count() == 1
    assert game_page.locator(".zg-node[data-kind='mainline']").count() == 10
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    expect(game_page.locator(".zg-rift-entry")).to_contain_text("裂隙模式")

    game_page.get_by_role("button", name="补给站", exact=True).click()
    shop = game_page.get_by_role("region", name="补给站", exact=True)
    for item in ("线索卡", "延时芯片", "解题卡", "双倍核心", "加星卡"):
        expect(shop.locator(".zg-shop-item").filter(has_text=item)).to_have_count(1)
    shop.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="实验室", exact=True).click()
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub.locator(".zg-lab-card")).to_have_count(5)
    for lab_id in ("file-signatures", "powershell-pipeline", "virtual-network", "process-anomaly", "malware-static"):
        expect(hub.locator(f"[data-lab-id='{lab_id}'] .zg-lab-scene")).to_have_count(3)
    hub.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="荣耀殿堂", exact=True).click()
    hall = game_page.get_by_role("region", name="荣耀殿堂", exact=True)
    expect(hall.locator(".zg-achievement")).to_have_count(16)
    expect(hall.locator(".zg-achievement[data-achievement-visibility='public']")).to_have_count(12)
    expect(hall.locator(".zg-achievement[data-achievement-visibility='hidden']")).to_have_count(4)
    hall.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    expect(game_page.get_by_role("region", name="冒险档案", exact=True)).to_be_visible()
    game_page.keyboard.press("Escape")

    for screen_name in ("主菜单", "世界地图"):
        expect(game_page.get_by_role("region" if screen_name == "世界地图" else "main", name=screen_name, exact=True)).to_be_visible()
        text = game_page.locator("[data-aissop-game]").inner_text()
        for placeholder in ("敬请期待", "即将推出", "coming soon", "TODO"):
            assert placeholder not in text
        unnamed = game_page.locator("[data-aissop-game] button").evaluate_all(
            "nodes => nodes.filter(node => !(node.textContent || '').trim() && !node.getAttribute('aria-label')).length"
        )
        assert unnamed == 0
        if screen_name == "主菜单":
            game_page.get_by_role("button", name="继续远征", exact=True).click()


def test_question_bank_totals_one_hundred_ten_across_eleven_rated_nodes() -> None:
    """11 个评星关卡各 10 题：原小测 3 题 + 补充题库 7 题，共 110 题，答案索引有效且解析非空。"""
    chapters = {
        "terminal-rift": "cli-to-agent", "zero-gate": "introduction", "core-district": "windows-intro",
        "data-repair": "maintain", "pipeline-foundry": "shell", "automation-workshop": "cmd-scripts",
        "mirror-isle": "virtualbox", "boot-gate": "windows-install", "process-tower": "windows-components",
        "plague-zone": "malware-introduction", "hunter-core": "malware-analysis",
    }
    total = 0
    for level_id, chapter in chapters.items():
        html = (ROOT / "site" / "aissop" / chapter / "index.html").read_text(encoding="utf-8")
        original = json.loads(re.search(r'<script type="application/json" class="quiz-data">(.*?)</script>', html, flags=re.DOTALL).group(1))["questions"]
        supplement = json.loads((ROOT / "docs" / "aissop" / "game" / f"{level_id}.supplement.json").read_text(encoding="utf-8"))["questions"]
        questions = original + supplement
        assert len(questions) == 10, level_id
        assert len({question["q"] for question in questions}) == 10, level_id
        for question in questions:
            assert 0 <= question["a"] < len(question["opts"])
            assert question["explain"].strip()
        total += len(questions)
    assert total == 110
