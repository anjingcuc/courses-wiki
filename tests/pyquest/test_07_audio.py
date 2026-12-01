"""T07 · 音效与设置：Web Audio 合成音效、D 宫五声生成式环境乐、设置里的音效 / 音乐开关。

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

# 统计页面一共构造过几个 AudioContext：证明首次手势前一个都没建过
COUNT_AUDIO_CONTEXTS = """
(() => {
  window.__pqAudioContexts = 0;
  const Native = window.AudioContext || window.webkitAudioContext;
  if (!Native) return;
  const Counting = class extends Native {
    constructor(...args) { super(...args); window.__pqAudioContexts += 1; }
  };
  window.AudioContext = Counting;
  window.webkitAudioContext = Counting;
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
    pyquest_page.add_init_script(COUNT_AUDIO_CONTEXTS)
    open_game(pyquest_page, pyquest_url)

    assert audio(pyquest_page, "started") is False
    assert audio(pyquest_page, "active") is False
    assert audio(pyquest_page, "isPaused") is False
    assert pyquest_page.evaluate("window.__pqAudioContexts") == 0, "首次手势前不得创建音频上下文"

    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.wait_for_function("window.PyQuestAudio.started === true")
    assert audio(pyquest_page, "active") is True
    assert pyquest_page.evaluate("window.__pqAudioContexts") == 1, "init 幂等：只建一个上下文"
    settings = archive_in_browser(pyquest_page)["settings"]
    assert audio(pyquest_page, "music") is settings["music"] is True
    assert audio(pyquest_page, "sfx") is settings["sfx"] is True
    assert audio(pyquest_page, "region") is None, "菜单 / 尚未指定地区：只有垫底"

    # 回到主菜单：环境乐仍在，地区层清空（菜单 = 只有垫底）
    pyquest_page.get_by_role("button", name="返回主菜单", exact=True).click()
    expect(pyquest_page.get_by_role("region", name="主菜单", exact=True)).to_be_visible()
    assert audio(pyquest_page, "started") is True
    assert audio(pyquest_page, "region") is None
    assert pyquest_page.evaluate("window.__pqAudioContexts") == 1
