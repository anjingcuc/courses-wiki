"""T07 · 音效与设置：Web Audio 合成音效、100 bpm 的 D 大调五声轻快环境乐、设置里的音效 / 音乐开关。

接缝（seam 1，工单已约定）：只通过 window.PyQuestAudio 的公开接口与玩家可见的
设置 UI / 冒险档案断言，不碰模块内部。headless Chromium 的自动播放策略可能让
AudioContext 停在 suspended，因此只断言模块自己的状态标志与干净的控制台，
不断言 context.state（夹具把任何 pageerror / console.error 判为失败）。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from playwright.sync_api import Page, expect


pytestmark = pytest.mark.pyquest

GAME = "[data-pyquest-game]"
ARCHIVE_KEY = "pyquest:archive:v1"
SFX_NAMES = ["click", "open", "close", "correct", "wrong", "coin", "star", "unlock", "achievement", "tick", "error"]
REGION_KEYS = ["camp", "town", "capital", "harbor", "fortress", "tower", "lair", "arch"]

# 从平台侧观察：数 AudioContext 构造次数与振荡器 / 缓冲源节点的创建次数，
# 证明「首次手势前一个都没建过」以及「每个音效 / 地区层确实合成了声音」
INSTRUMENT_AUDIO = """
(() => {
  window.__pqAudioContexts = 0;
  window.__pqAudioNodes = 0;
  const Native = window.AudioContext || window.webkitAudioContext;
  if (!Native) return;
  const Counting = class extends Native {
    constructor(...args) { super(...args); window.__pqAudioContexts += 1; }
  };
  window.AudioContext = Counting;
  window.webkitAudioContext = Counting;
  for (const method of ["createOscillator", "createBufferSource"]) {
    const original = Native.prototype[method];
    Native.prototype[method] = function (...args) {
      window.__pqAudioNodes += 1;
      return original.apply(this, args);
    };
  }
})();
"""


def open_game(page: Page, pyquest_url: str) -> None:
    page.goto(pyquest_url)
    page.wait_for_load_state("networkidle")
    expect(page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    page.wait_for_function("window.PyQuestAudio !== undefined")


def audio(page: Page, expression: str):
    """读 PyQuestAudio 的公开状态 / 调用公开方法。"""
    return page.evaluate(f"window.PyQuestAudio.{expression}")


def archive_in_browser(page: Page) -> dict | None:
    raw = page.evaluate("key => window.localStorage.getItem(key)", ARCHIVE_KEY)
    return None if raw is None else json.loads(raw)


def menu_button(page: Page, name: str):
    """主菜单里的按钮（标题栏也有一个「设置」，需限定在主菜单区域内）。"""
    return page.get_by_role("region", name="主菜单", exact=True).get_by_role("button", name=name, exact=True)


def test_silent_until_first_gesture_then_bed_follows_archive(pyquest_page: Page, pyquest_url: str) -> None:
    """首次手势前不建 AudioContext；点开始游戏后环境乐开启，音乐 / 音效状态与冒险档案的设置一致。"""
    pyquest_page.add_init_script(INSTRUMENT_AUDIO)
    open_game(pyquest_page, pyquest_url)

    assert audio(pyquest_page, "started") is False
    assert audio(pyquest_page, "active") is False
    assert audio(pyquest_page, "isPaused") is False
    assert pyquest_page.evaluate("window.__pqAudioContexts") == 0, "首次手势前不得创建音频上下文"
    assert pyquest_page.evaluate("window.__pqAudioNodes") == 0, "首次手势前不得创建任何振荡器 / 噪声源"

    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.wait_for_function("window.PyQuestAudio.started === true")
    assert audio(pyquest_page, "active") is True
    assert pyquest_page.evaluate("window.__pqAudioContexts") == 1, "init 幂等：只建一个上下文"
    assert pyquest_page.evaluate("window.__pqAudioNodes") > 0, "垫底声部开始发声"
    settings = archive_in_browser(pyquest_page)["settings"]
    assert audio(pyquest_page, "music") is settings["music"] is True
    assert audio(pyquest_page, "sfx") is settings["sfx"] is True
    # #47 的地图按前沿所在地区挂音层：新档案前沿 W01 在启程营地（camp）
    assert audio(pyquest_page, "region") == "camp", "进入地图：地区层 = 前沿所在地区"

    # 回到主菜单：环境乐仍在，地区层清空（菜单 = 只有垫底）
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    assert audio(pyquest_page, "started") is True
    assert audio(pyquest_page, "region") is None
    assert pyquest_page.evaluate("window.__pqAudioContexts") == 1


def test_settings_toggles_are_live_persist_and_export(pyquest_page: Page, pyquest_url: str) -> None:
    """设置里的音效 / 音乐开关立即可用（键盘可操作）、立即生效、随档案持久化并出现在导出文件里；标题栏弹窗路径同样生效。"""
    open_game(pyquest_page, pyquest_url)
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    menu_button(pyquest_page, "设置").click()
    screen = pyquest_page.get_by_role("region", name="设置", exact=True)
    sfx = screen.get_by_role("checkbox", name="音效", exact=True)
    music = screen.get_by_role("checkbox", name="音乐", exact=True)
    for box in (sfx, music):
        expect(box).to_be_checked()
        expect(box).not_to_be_disabled()

    # 鼠标关音乐：立即生效并写入档案
    music.uncheck()
    assert audio(pyquest_page, "music") is False
    assert archive_in_browser(pyquest_page)["settings"]["music"] is False
    # 键盘关音效：空格切换焦点处的开关
    sfx.focus()
    pyquest_page.keyboard.press("Space")
    expect(sfx).not_to_be_checked()
    assert audio(pyquest_page, "sfx") is False
    assert archive_in_browser(pyquest_page)["settings"]["sfx"] is False

    # 刷新后保持；首次手势前状态就已与档案一致（模块加载后由挂载时的菜单钩子同步）
    pyquest_page.reload()
    pyquest_page.wait_for_load_state("networkidle")
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    assert archive_in_browser(pyquest_page)["settings"] == {"reducedMotion": False, "sfx": False, "music": False}
    assert audio(pyquest_page, "started") is False
    assert audio(pyquest_page, "sfx") is False and audio(pyquest_page, "music") is False

    # 导出的档案带着设置
    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    pyquest_page.wait_for_function("window.PyQuestAudio.started === true")
    assert audio(pyquest_page, "sfx") is False and audio(pyquest_page, "music") is False, "init 后仍按档案：都关着"
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.get_by_role("button", name="冒险档案", exact=True).click()
    with pyquest_page.expect_download() as download_info:
        pyquest_page.get_by_role("button", name="导出档案", exact=True).click()
    exported = json.loads(Path(download_info.value.path()).read_bytes())
    assert exported["settings"]["sfx"] is False and exported["settings"]["music"] is False

    # 标题栏 ⚙ 以弹窗打开设置：里面的开关同样生效
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    trigger = pyquest_page.locator(f"{GAME} [data-pq-settings]")
    trigger.click()
    dialog = pyquest_page.get_by_role("dialog", name="设置", exact=True)
    dialog.get_by_role("checkbox", name="音乐", exact=True).check()
    assert audio(pyquest_page, "music") is True
    assert archive_in_browser(pyquest_page)["settings"]["music"] is True
    pyquest_page.keyboard.press("Escape")
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)


def test_every_sfx_and_region_layer_runs_cleanly(pyquest_page: Page, pyquest_url: str) -> None:
    """暴露给后续工单的契约：SFX_NAMES / REGION_KEYS 精确匹配；逐个触发音效与地区层都真正合成了声源、
    不抛错、控制台干净；菜单清空地区层；音乐关着时换地区不建层，重开后当前地区层跟上。"""
    pyquest_page.add_init_script(INSTRUMENT_AUDIO)
    open_game(pyquest_page, pyquest_url)
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.wait_for_function("window.PyQuestAudio.started === true")

    assert audio(pyquest_page, "SFX_NAMES") == SFX_NAMES
    assert audio(pyquest_page, "REGION_KEYS") == REGION_KEYS

    # 每个音效至少创建一个振荡器 / 噪声源（计数来自平台侧包装，不是模块自报）
    silent = pyquest_page.evaluate(
        """names => names.map(n => { const before = window.__pqAudioNodes; window.PyQuestAudio.play(n); return [n, window.__pqAudioNodes - before]; })""",
        SFX_NAMES,
    )
    assert all(delta > 0 for _, delta in silent), f"未合成声源的音效：{[n for n, d in silent if d <= 0]}"

    # 每个地区等到调度器真的建出声源为止（鸟鸣 / 铃音 / 海鸥在首个 tick 发声，风 / 浪 / 炭火持续发声），上限 3 s：
    # 固定 300 ms 在机器高负载下会让首个 tick 落到窗口之外，造成假失败。
    # 垫底本身也按节拍建声源，所以这里只做「有声音、不抛错」的冒烟计数；按总线精确归属每个地区层的断言在 test_35。
    result = pyquest_page.evaluate(
        """async regions => {
            const A = window.PyQuestAudio; const errors = []; const seen = []; const deltas = [];
            for (const r of regions) {
              const before = window.__pqAudioNodes;
              try { A.setAmbient(r); seen.push(A.region); } catch (e) { errors.push(r + ': ' + e.message); }
              const deadline = performance.now() + 3000;
              while (window.__pqAudioNodes <= before && performance.now() < deadline) {
                await new Promise(res => setTimeout(res, 50));
              }
              deltas.push([r, window.__pqAudioNodes - before]);
            }
            try { A.setAmbient(null); } catch (e) { errors.push('null: ' + e.message); }
            return { errors, seen, deltas, region: A.region, active: A.active };
        }""",
        REGION_KEYS,
    )
    assert result["errors"] == []
    assert result["seen"] == REGION_KEYS, "setAmbient 后 region 立即反映新地区"
    assert all(delta > 0 for _, delta in result["deltas"]), f"未合成声源的地区层：{[r for r, d in result['deltas'] if d <= 0]}"
    assert result["region"] is None and result["active"] is True

    # 地区层在身上时回到菜单：菜单只有垫底
    pyquest_page.evaluate("window.PyQuestAudio.setAmbient('harbor')")
    assert audio(pyquest_page, "region") == "harbor"
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    assert audio(pyquest_page, "region") is None

    # 关掉音乐再换地区：不建层；重新打开后当前地区层跟上（平台侧计数增加）
    settled = pyquest_page.evaluate("window.PyQuestAudio.setMusic(false); window.__pqAudioNodes")
    pyquest_page.evaluate("window.PyQuestAudio.setAmbient('tower')")
    assert audio(pyquest_page, "music") is False and audio(pyquest_page, "region") == "tower"
    assert pyquest_page.evaluate("window.__pqAudioNodes") == settled, "音乐关着时不得为地区层建声源"
    pyquest_page.evaluate("window.PyQuestAudio.setMusic(true)")
    pyquest_page.wait_for_function("n => window.__pqAudioNodes > n", arg=settled)  # 垫底与当前地区层的声源建起来（夹具收尾时断言控制台无错误）
    assert pyquest_page.evaluate("window.__pqAudioNodes") > settled, "重开音乐后建垫底与当前地区层"


VISIBILITY = """hidden => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
}"""


def test_pause_resume_and_visibility_change_flip_is_paused(pyquest_page: Page, pyquest_url: str) -> None:
    """pause()/resume() 翻转 isPaused；页面隐藏自动暂停、可见自动恢复；用户显式 pause 时不因页面可见而恢复；暂停中 play() 不建声源。"""
    pyquest_page.add_init_script(INSTRUMENT_AUDIO)
    open_game(pyquest_page, pyquest_url)
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.wait_for_function("window.PyQuestAudio.started === true")
    assert audio(pyquest_page, "isPaused") is False

    audio(pyquest_page, "pause()")
    assert audio(pyquest_page, "isPaused") is True
    audio(pyquest_page, "resume()")
    assert audio(pyquest_page, "isPaused") is False

    # 页面隐藏 → 暂停；可见 → 恢复（不断言 context.state，只看自己的标志）
    pyquest_page.evaluate(VISIBILITY, True)
    assert audio(pyquest_page, "isPaused") is True
    pyquest_page.evaluate(VISIBILITY, False)
    assert audio(pyquest_page, "isPaused") is False

    # 用户显式暂停优先：页面重新可见也不恢复
    audio(pyquest_page, "pause()")
    pyquest_page.evaluate(VISIBILITY, True)
    pyquest_page.evaluate(VISIBILITY, False)
    assert audio(pyquest_page, "isPaused") is True
    audio(pyquest_page, "resume()")
    assert audio(pyquest_page, "isPaused") is False

    # 暂停期间 play() 静默：不建任何声源；恢复后照常
    audio(pyquest_page, "pause()")
    before = pyquest_page.evaluate("window.__pqAudioNodes")
    pyquest_page.evaluate("window.PyQuestAudio.play('coin')")
    assert pyquest_page.evaluate("window.__pqAudioNodes") == before
    audio(pyquest_page, "resume()")
    pyquest_page.evaluate("window.PyQuestAudio.play('coin')")
    assert pyquest_page.evaluate("window.__pqAudioNodes") > before
    assert audio(pyquest_page, "active") is True


def test_modals_play_open_and_close_automatically(pyquest_page: Page, pyquest_url: str) -> None:
    """弹窗开 / 关自动发音（不待人调）：标题栏 ⚙ 打开设置弹窗建声源，Esc 关闭再建声源；禁用按钮点击不出声。"""
    pyquest_page.add_init_script(INSTRUMENT_AUDIO)
    open_game(pyquest_page, pyquest_url)
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.wait_for_function("window.PyQuestAudio.started === true")
    nodes = pyquest_page.evaluate("window.__pqAudioNodes")
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.wait_for_function("n => window.__pqAudioNodes > n", arg=nodes)  # 这次点击的音效声源已落定，不会混进下面的计数

    before = pyquest_page.evaluate("window.__pqAudioNodes")
    pyquest_page.locator(f"{GAME} [data-pq-settings]").click()  # 一次点击 = click + open
    expect(pyquest_page.get_by_role("dialog", name="设置", exact=True)).to_be_visible()
    opened = pyquest_page.evaluate("window.__pqAudioNodes")
    assert opened - before >= 4, "click 与 open 各自合成声源"

    pyquest_page.keyboard.press("Escape")  # 关闭弹窗 = close
    expect(pyquest_page.get_by_role("dialog")).to_have_count(0)
    assert pyquest_page.evaluate("window.__pqAudioNodes") > opened, "关闭弹窗应播放 close"


def test_instant_navigation_destroys_audio_and_return_reinitialises_cleanly(pyquest_page: Page, pyquest_server: str) -> None:
    """即时导航离开游戏页：AudioContext 关闭、监听移除（active === false）；返回后下一次手势重新建上下文，且监听不重复。"""
    pyquest_page.add_init_script(INSTRUMENT_AUDIO)
    # 从经典课程笔记页（无内联 JSON 脚本）经侧栏入口即时进入，与 test_01 的导航路径一致
    pyquest_page.goto(f"{pyquest_server}python/introduction/")
    pyquest_page.wait_for_load_state("networkidle")
    pyquest_page.get_by_role("link", name="蟒蛇远征 · 闯关", exact=True).click()
    pyquest_page.wait_for_function("location.pathname === '/courses-wiki/pyquest/'")
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()

    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.wait_for_function("window.PyQuestAudio.started === true")
    pyquest_page.evaluate("window.PyQuestAudio.setAmbient('lair')")
    nodes = pyquest_page.evaluate("window.__pqAudioNodes")
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.wait_for_function("n => window.__pqAudioNodes > n", arg=nodes)  # 点击音效落定
    # 记下「点 ⚙ 开弹窗」建多少声源，返回后必须一样（监听 / 观察者不得翻倍）
    base = pyquest_page.evaluate("window.__pqAudioNodes")
    pyquest_page.locator(f"{GAME} [data-pq-settings]").click()
    expect(pyquest_page.get_by_role("dialog", name="设置", exact=True)).to_be_visible()
    nodes_per_open = pyquest_page.evaluate("window.__pqAudioNodes") - base
    pyquest_page.keyboard.press("Escape")
    assert nodes_per_open >= 4

    pyquest_page.go_back()
    pyquest_page.wait_for_function("location.pathname === '/courses-wiki/python/introduction/'")
    pyquest_page.wait_for_function("window.PyQuestAudio && window.PyQuestAudio.active === false")
    assert audio(pyquest_page, "started") is False
    assert audio(pyquest_page, "isPaused") is False
    assert pyquest_page.evaluate("document.documentElement.outerHTML.includes('[data-pyquest-game]')") is False

    pyquest_page.go_forward()
    pyquest_page.wait_for_function("location.pathname === '/courses-wiki/pyquest/'")
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    assert audio(pyquest_page, "started") is False, "返回后首次手势前仍然静音"
    assert pyquest_page.evaluate("window.__pqAudioContexts") == 1

    pyquest_page.get_by_role("button", name="继续游戏", exact=True).click()
    pyquest_page.wait_for_function("window.PyQuestAudio.started === true")
    assert pyquest_page.evaluate("window.__pqAudioContexts") == 2, "返回后重新建一个上下文"
    assert audio(pyquest_page, "region") == "camp", "返回地图后地区层重新挂上（#47：前沿 W01 在启程营地）"
    nodes = pyquest_page.evaluate("window.__pqAudioNodes")
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    pyquest_page.wait_for_function("n => window.__pqAudioNodes > n", arg=nodes)  # 点击音效落定
    base = pyquest_page.evaluate("window.__pqAudioNodes")
    pyquest_page.locator(f"{GAME} [data-pq-settings]").click()
    expect(pyquest_page.get_by_role("dialog", name="设置", exact=True)).to_be_visible()
    assert pyquest_page.evaluate("window.__pqAudioNodes") - base == nodes_per_open, "返回后监听不得重复"
