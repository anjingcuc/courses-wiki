"""T13：进程异常侦查站与恶意代码静态分析台的真实构建产物浏览器验收。"""

from __future__ import annotations

import copy
import json
import re
from pathlib import Path

from playwright.sync_api import Page, expect
import pytest


pytestmark = pytest.mark.game

ARCHIVE_KEY = "zhiyu-watch:archive:v1"
PROCESS_LAB = "进程异常侦查站"
MALWARE_LAB = "恶意代码静态分析台"
PROCESS_SCENES = ("proc-parent-child", "proc-file-write", "proc-privilege-diff")
MALWARE_SCENES = ("mal-static-strings", "mal-autorun-run-keys", "mal-behavior-chain")


def open_fresh_map(page: Page, game_url: str) -> None:
    page.goto(game_url)
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def open_lab_hub(page: Page) -> None:
    page.get_by_role("button", name="实验室", exact=True).click()
    expect(page.get_by_role("region", name="实验室枢纽", exact=True)).to_be_visible()


def read_archive(page: Page) -> dict:
    return page.evaluate(f"JSON.parse(localStorage.getItem('{ARCHIVE_KEY}'))")


def enter_scene(page: Page, lab_name: str, scene_id: str) -> None:
    page.locator(f"[data-scene-id='{scene_id}']").click()
    expect(page.locator(f"[data-active-scene='{scene_id}']")).to_be_visible()
    expect(page.get_by_role("region", name=lab_name, exact=True)).to_be_visible()


def test_hub_lists_both_analysis_labs_with_stable_scenes_and_real_completion(
    game_page: Page, game_url: str
) -> None:
    """枢纽在文件签名鉴定所之外显示两个新实验室；六个稳定场景 ID 初始均为 0 / 3。"""
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)

    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub.get_by_role("heading", name="文件签名鉴定所", exact=True)).to_be_visible()
    process_card = hub.locator("[data-lab-id='process-anomaly']")
    malware_card = hub.locator("[data-lab-id='malware-static']")
    expect(process_card.get_by_role("heading", name=PROCESS_LAB, exact=True)).to_be_visible()
    expect(process_card.locator(".zg-lab-progress")).to_have_text("0 / 3")
    expect(malware_card.get_by_role("heading", name=MALWARE_LAB, exact=True)).to_be_visible()
    expect(malware_card.locator(".zg-lab-progress")).to_have_text("0 / 3")
    for scene_id in PROCESS_SCENES + MALWARE_SCENES:
        expect(hub.locator(f"[data-scene-id='{scene_id}']")).to_contain_text("未完成")

    enter_scene(game_page, PROCESS_LAB, "proc-parent-child")
    process_scene = game_page.get_by_role("region", name=PROCESS_LAB, exact=True)
    expect(process_scene.locator(".zg-lab-notice")).to_contain_text("模拟")
    expect(process_scene.locator(".zg-lab-notice")).to_contain_text("不读取真实系统进程")
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(hub).to_be_visible()

    enter_scene(game_page, MALWARE_LAB, "mal-static-strings")
    malware_scene = game_page.get_by_role("region", name=MALWARE_LAB, exact=True)
    expect(malware_scene.locator(".zg-lab-notice")).to_contain_text("警告：在虚拟机中进行本次实验。")
    expect(malware_scene.locator(".zg-lab-notice")).to_contain_text("不运行任何真实样本")
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    hub.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def toggle(page: Page, choice_id: str) -> None:
    page.locator(f"[data-choice-id='{choice_id}']").click()


def test_process_scenes_need_evidence_not_names_and_award_fifty_then_fifteen_idempotently(
    game_page: Page, game_url: str
) -> None:
    """三场景均以模拟树/日志为依据；名字可疑不成立，证据错选有反馈；50 含首场景，新场景 15，重复 0。"""
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)
    enter_scene(game_page, PROCESS_LAB, "proc-parent-child")
    scene = game_page.get_by_role("region", name=PROCESS_LAB, exact=True)
    expect(scene.locator("[data-panel-id='tree'] .zg-lab-panel-tag")).to_contain_text("模拟")
    expect(scene.locator("[data-panel-id='tree'] .zg-lab-log")).to_contain_text("updater.exe")
    expect(scene.locator("[data-panel-id='events'] .zg-lab-panel-tag")).to_contain_text("模拟")
    expect(scene.locator("[data-panel-id='events'] .zg-lab-log")).to_contain_text("Process Create")
    submit = scene.get_by_role("button", name="提交侦查结论", exact=True)

    submit.click()
    expect(scene.get_by_role("alert")).to_contain_text("尚未选择")
    assert read_archive(game_page)["labs"]["process-anomaly"]["attempts"] == {}

    toggle(game_page, "svchost-896")
    expect(scene.locator("[data-choice-id='svchost-896']")).to_have_attribute("aria-pressed", "true")
    submit.click()
    expect(scene.get_by_role("alert")).to_contain_text("侦查未通过")
    expect(scene.get_by_role("alert")).to_contain_text("同名进程")
    archive = read_archive(game_page)
    assert archive["coins"] == 0
    assert archive["labs"]["process-anomaly"]["completedScenes"] == []
    assert archive["labs"]["process-anomaly"]["attempts"] == {"proc-parent-child": 1}

    toggle(game_page, "updater-5240")
    expect(scene.locator("[data-choice-id='svchost-896']")).to_have_attribute("aria-pressed", "false")
    toggle(game_page, "many-svchost")
    submit.click()
    expect(scene.get_by_role("alert")).to_contain_text("证据")
    assert read_archive(game_page)["coins"] == 0
    assert read_archive(game_page)["labs"]["process-anomaly"]["attempts"] == {"proc-parent-child": 2}

    toggle(game_page, "many-svchost")
    toggle(game_page, "parent")
    toggle(game_page, "path")
    toggle(game_page, "runkey")
    submit.evaluate("button => { button.click(); button.click(); }")
    expect(scene.get_by_role("status").filter(has_text="侦查正确 · 场景完成 · 实验首通 +50 金币")).to_be_visible()
    expect(scene.locator(".zg-lab-explanation")).to_contain_text("svchost")
    expect(scene).to_contain_text("金币：50")
    expect(submit).to_be_disabled()
    expect(scene.locator("[data-choice-id='parent']")).to_be_disabled()
    archive = read_archive(game_page)
    lab = archive["labs"]["process-anomaly"]
    assert archive["coins"] == 50
    assert lab["completedScenes"] == ["proc-parent-child"]
    assert lab["rewardClaimed"] is True
    assert lab["bestResults"] == {"proc-parent-child": 3}
    assert lab["attempts"] == {"proc-parent-child": 0}
    assert lab["drafts"] == {}

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(game_page.get_by_role("region", name="实验室枢纽", exact=True).locator("[data-lab-id='process-anomaly'] .zg-lab-progress")).to_have_text("1 / 3")
    enter_scene(game_page, PROCESS_LAB, "proc-file-write")
    toggle(game_page, "notes")
    toggle(game_page, "create-write")
    toggle(game_page, "writefile")
    submit.click()
    expect(scene.get_by_role("alert")).to_contain_text("侦查未通过")
    toggle(game_page, "img0142")
    submit.click()
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 65

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, PROCESS_LAB, "proc-privilege-diff")
    expect(scene.locator("[data-panel-id='log-a'] .zg-lab-log")).to_contain_text("ACCESS DENIED")
    expect(scene.locator("[data-panel-id='log-b'] .zg-lab-log")).to_contain_text("CreateService")
    toggle(game_page, "temp")
    toggle(game_page, "hklm-harmless")
    submit.click()
    expect(scene.get_by_role("alert")).to_contain_text("侦查未通过")
    toggle(game_page, "temp")
    toggle(game_page, "hklm")
    toggle(game_page, "system32")
    toggle(game_page, "service")
    toggle(game_page, "hkcu-no-admin")
    submit.click()
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 80

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(game_page.get_by_role("region", name="实验室枢纽", exact=True).locator("[data-lab-id='process-anomaly'] .zg-lab-progress")).to_have_text("3 / 3")
    enter_scene(game_page, PROCESS_LAB, "proc-parent-child")
    toggle(game_page, "updater-5240")
    toggle(game_page, "parent")
    toggle(game_page, "path")
    toggle(game_page, "runkey")
    submit.click()
    expect(scene.get_by_role("status").filter(has_text="重复完成 +0 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 80
    assert read_archive(game_page)["labs"]["process-anomaly"]["completedScenes"] == list(PROCESS_SCENES)

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    open_lab_hub(game_page)
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub.locator("[data-lab-id='process-anomaly'] .zg-lab-progress")).to_have_text("3 / 3")
    expect(hub).to_contain_text("金币：80")


def chain_order(page: Page) -> list[str]:
    return page.locator("[data-chain] [data-event-id]").evaluate_all("items => items.map(item => item.dataset.eventId)")


def move_event(page: Page, direction: str, event_id: str, times: int = 1) -> None:
    for _ in range(times):
        page.locator(f"[data-chain] [data-event-id='{event_id}']").get_by_role("button", name=f"{direction}：{event_id}", exact=True).click()


def test_malware_scenes_warn_first_use_fictional_static_data_and_never_touch_real_samples(
    game_page: Page, game_url: str
) -> None:
    """警告先于分析可见；字符串/自启动项/行为链均为虚构静态数据，无真实样本链接、请求或运行入口。"""
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)
    requests: list[str] = []
    game_page.on("request", lambda request: requests.append(request.url))
    enter_scene(game_page, MALWARE_LAB, "mal-static-strings")
    scene = game_page.get_by_role("region", name=MALWARE_LAB, exact=True)
    notice = scene.locator(".zg-lab-notice")
    expect(notice).to_contain_text("警告：在虚拟机中进行本次实验。")
    assert notice.evaluate("node => !!(node.compareDocumentPosition(node.parentElement.querySelector('.zg-lab-challenge')) & Node.DOCUMENT_POSITION_FOLLOWING)")
    expect(scene.locator("a")).to_have_count(0)
    expect(scene.get_by_role("button", name=re.compile("运行|解压|下载|清理"))).to_have_count(0)

    strings = scene.locator("[data-panel-id='sample'] .zg-lab-strings")
    expect(strings).to_contain_text("CurrentVersion\\Run")
    expect(strings).to_contain_text("<script>")
    expect(scene.locator("[data-panel-id='sample'] script, [data-panel-id='sample'] img")).to_have_count(0)
    assert game_page.evaluate("window.__malSampleRan") is None
    submit = scene.get_by_role("button", name="提交分析结论", exact=True)
    toggle(game_page, "kernel32")
    toggle(game_page, "dos")
    submit.click()
    expect(scene.get_by_role("alert")).to_contain_text("分析未通过")
    assert read_archive(game_page)["coins"] == 0
    toggle(game_page, "kernel32")
    toggle(game_page, "dos")
    toggle(game_page, "runkey")
    toggle(game_page, "url")
    toggle(game_page, "firewall")
    toggle(game_page, "clues-not-proof")
    submit.click()
    expect(scene.get_by_role("status").filter(has_text="分析正确 · 场景完成 · 实验首通 +50 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 50

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, MALWARE_LAB, "mal-autorun-run-keys")
    expect(scene.locator("[data-panel-id='hkcu'] .zg-lab-log")).to_contain_text("HKEY_CURRENT_USER")
    expect(scene.locator("[data-panel-id='hklm'] .zg-lab-log")).to_contain_text("HKEY_LOCAL_MACHINE")
    toggle(game_page, "hkcu-ctfmon")
    toggle(game_page, "hkcu-helper")
    toggle(game_page, "both-admin")
    submit.click()
    expect(scene.get_by_role("alert")).to_contain_text("权限")
    toggle(game_page, "hkcu-ctfmon")
    toggle(game_page, "hklm-rundll")
    toggle(game_page, "hkcu-user-hklm-admin")
    submit.click()
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 65

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, MALWARE_LAB, "mal-behavior-chain")
    expect(scene.locator("[data-panel-id='capture'] .zg-lab-panel-tag")).to_contain_text("虚构")
    assert chain_order(game_page) == ["e2", "e4", "e1", "e5", "e3"]
    toggle(game_page, "e3")
    submit.click()
    expect(scene.get_by_role("alert")).to_contain_text("行为链")
    move_event(game_page, "上移", "e1", times=2)
    assert chain_order(game_page) == ["e1", "e2", "e4", "e5", "e3"]
    move_event(game_page, "上移", "e3", times=2)
    assert chain_order(game_page) == ["e1", "e2", "e3", "e4", "e5"]
    submit.click()
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 80
    assert read_archive(game_page)["labs"]["malware-static"]["completedScenes"] == list(MALWARE_SCENES)

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(game_page.get_by_role("region", name="实验室枢纽", exact=True).locator("[data-lab-id='malware-static'] .zg-lab-progress")).to_have_text("3 / 3")
    assert not [url for url in requests if any(token in url.lower() for token in (".exe", ".rar", "hrsword", "homework", "%e7%97%85"))]


def archive_screen(page: Page) -> None:
    page.get_by_role("button", name="冒险档案", exact=True).click()
    expect(page.get_by_role("button", name="导出冒险档案", exact=True)).to_be_visible()


def export_archive(page: Page) -> dict:
    with page.expect_download() as download_info:
        page.get_by_role("button", name="导出冒险档案", exact=True).click()
    return json.loads(Path(download_info.value.path()).read_bytes())


def import_archive(page: Page, payload: dict) -> None:
    page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "t13-archive.json",
        "mimeType": "application/json",
        "buffer": json.dumps(payload).encode(),
    })


def test_analysis_labs_restore_the_scene_in_progress_after_exit_or_reload_and_validate_the_archive(
    game_page: Page, game_url: str
) -> None:
    """进行中的场景与已选依据随冒险档案保存：退出、刷新、导入后原样恢复；完成即清草稿；非法草稿拒绝导入。"""
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)
    enter_scene(game_page, PROCESS_LAB, "proc-parent-child")
    toggle(game_page, "parent")
    toggle(game_page, "path")
    assert read_archive(game_page)["labs"]["process-anomaly"]["drafts"] == {
        "proc-parent-child": {"selection": {"evidence": ["parent", "path"]}},
    }

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub.locator("[data-scene-id='proc-parent-child']")).to_contain_text("进行中")
    enter_scene(game_page, PROCESS_LAB, "proc-parent-child")
    scene = game_page.get_by_role("region", name=PROCESS_LAB, exact=True)
    expect(scene.locator("[data-choice-id='parent']")).to_have_attribute("aria-pressed", "true")
    expect(scene.locator("[data-choice-id='path']")).to_have_attribute("aria-pressed", "true")
    expect(scene.locator("[data-choice-id='runkey']")).to_have_attribute("aria-pressed", "false")

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.locator("[data-active-scene='proc-parent-child']")).to_be_visible()
    expect(scene.locator("[data-choice-id='path']")).to_have_attribute("aria-pressed", "true")
    toggle(game_page, "runkey")
    toggle(game_page, "updater-5240")
    scene.get_by_role("button", name="提交侦查结论", exact=True).click()
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    assert "proc-parent-child" not in read_archive(game_page)["labs"]["process-anomaly"]["drafts"]
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(hub.locator("[data-scene-id='proc-parent-child']")).to_contain_text("已完成")
    hub.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()

    open_lab_hub(game_page)
    enter_scene(game_page, MALWARE_LAB, "mal-behavior-chain")
    move_event(game_page, "上移", "e1")
    assert chain_order(game_page) == ["e2", "e1", "e4", "e5", "e3"]
    assert read_archive(game_page)["labs"]["malware-static"]["drafts"] == {
        "mal-behavior-chain": {"selection": {"chain": ["e2", "e1", "e4", "e5", "e3"]}},
    }
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.locator("[data-active-scene='mal-behavior-chain']")).to_be_visible()
    assert chain_order(game_page) == ["e2", "e1", "e4", "e5", "e3"]

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    hub.get_by_role("button", name="返回地图", exact=True).click()
    archive_screen(game_page)
    exported = export_archive(game_page)
    assert exported["coins"] == 50
    assert exported["labs"]["process-anomaly"]["completedScenes"] == ["proc-parent-child"]
    assert exported["labs"]["malware-static"]["drafts"]["mal-behavior-chain"]["selection"]["chain"] == ["e2", "e1", "e4", "e5", "e3"]

    before_invalid = game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')")
    broken = copy.deepcopy(exported)
    broken["labs"]["malware-static"]["drafts"]["mal-behavior-chain"]["selection"]["chain"] = ["e2", "e1", "e4", "e5", "e9"]
    import_archive(game_page, broken)
    expect(game_page.locator("[data-archive-alert]")).to_contain_text("实验草稿")
    broken = copy.deepcopy(exported)
    broken["labs"]["process-anomaly"]["completedScenes"].append("proc-array-index-3")
    import_archive(game_page, broken)
    expect(game_page.locator("[data-archive-alert]")).to_contain_text("实验场景 ID 无效")
    assert game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')") == before_invalid

    reordered = copy.deepcopy(exported)
    reordered["labs"]["process-anomaly"]["completedScenes"].reverse()
    import_archive(game_page, reordered)
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(game_page.get_by_text("导入完成，当前进度已替换。")).to_be_visible()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.locator("[data-active-scene='mal-behavior-chain']")).to_be_visible()
    assert chain_order(game_page) == ["e2", "e1", "e4", "e5", "e3"]
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(hub.locator("[data-lab-id='process-anomaly'] .zg-lab-progress")).to_have_text("1 / 3")
    expect(hub.locator("[data-scene-id='mal-behavior-chain']")).to_contain_text("进行中")
    enter_scene(game_page, PROCESS_LAB, "proc-parent-child")
    toggle(game_page, "updater-5240")
    toggle(game_page, "parent")
    toggle(game_page, "path")
    toggle(game_page, "runkey")
    scene.get_by_role("button", name="提交侦查结论", exact=True).click()
    expect(scene.get_by_role("status").filter(has_text="重复完成 +0 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 50

def test_narrow_viewport_and_keyboard_complete_analysis_scenes(game_page: Page, game_url: str) -> None:
    """390×844 重排后，仅用键盘即可排序行为链、切换依据并提交；焦点跟随被移动的事件。"""
    game_page.set_viewport_size({"width": 390, "height": 844})
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    scene_button = hub.locator("[data-scene-id='mal-behavior-chain']")
    scene_button.focus()
    expect(scene_button).to_be_focused()
    game_page.keyboard.press("Enter")
    expect(game_page.locator("[data-active-scene='mal-behavior-chain']")).to_be_visible()
    scene = game_page.get_by_role("region", name=MALWARE_LAB, exact=True)
    chain_box = scene.locator("[data-chain]").bounding_box()
    assert chain_box is not None and chain_box["x"] >= 0 and chain_box["x"] + chain_box["width"] <= 390

    up = scene.get_by_role("button", name="上移：e1", exact=True)
    up.focus()
    game_page.keyboard.press("Enter")
    expect(up).to_be_focused()
    game_page.keyboard.press("Enter")
    expect(scene.get_by_role("button", name="下移：e1", exact=True)).to_be_focused()
    assert chain_order(game_page) == ["e1", "e2", "e4", "e5", "e3"]
    choice = scene.locator("[data-choice-id='e3']")
    choice.focus()
    game_page.keyboard.press(" ")
    expect(choice).to_have_attribute("aria-pressed", "true")
    move_event(game_page, "上移", "e3", times=2)
    submit = scene.get_by_role("button", name="提交分析结论", exact=True)
    submit.focus()
    game_page.keyboard.press("Enter")
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 50

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, PROCESS_LAB, "proc-parent-child")
    scene = game_page.get_by_role("region", name=PROCESS_LAB, exact=True)
    for choice_id in ("updater-5240", "parent", "path", "runkey"):
        scene.locator(f"[data-choice-id='{choice_id}']").focus()
        game_page.keyboard.press("Enter")
    submit = scene.get_by_role("button", name="提交侦查结论", exact=True)
    submit.focus()
    submit_box = submit.bounding_box()
    assert submit_box is not None and submit_box["x"] >= 0 and submit_box["x"] + submit_box["width"] <= 390
    game_page.keyboard.press("Enter")
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 100


def unlocked_side_quest_archive(page: Page) -> dict:
    """从真实新档案构造已通关终端裂谷与管线铸厂的公开可导入档案，零号城门与自动化工坊随之开放。"""
    archive = read_archive(page)
    best = {
        "correct": 6,
        "stars": 1,
        "perfect": False,
        "attempts": 1,
        "unassistedCorrect": 6,
        "unassistedStars": 1,
        "displayStars": 1,
        "starBoosted": False,
        "assisted": False,
    }
    for level_id, attempt_id in (("terminal-rift", "t13-unlock-terminal"), ("pipeline-foundry", "t13-unlock-pipeline")):
        # 新档案只为 terminal-rift 预置条目，其余关卡按需创建；这里按 freshLevel() 的结构给出完整条目。
        archive["levels"][level_id] = {
            "best": best.copy(),
            "draft": None,
            "lastQuestionOrder": [],
            "settledAttempts": [attempt_id],
            "intel": {"completed": False, "rewardClaimed": False, "visited": []},
        }
    archive["settledAttempts"] = ["t13-unlock-terminal", "t13-unlock-pipeline"]
    return archive


def import_and_return_to_map(page: Page, payload: dict) -> None:
    """经公开导入入口替换档案后回到世界地图。"""
    archive_screen(page)
    import_archive(page, payload)
    page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(page.get_by_text("导入完成，当前进度已替换。")).to_be_visible()
    page.get_by_role("button", name="返回主菜单", exact=True).click()
    page.get_by_role("button", name="继续远征", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def leave_trial_draft(page: Page, node_name: str) -> None:
    """从真实界面进入试炼、作答一题后返回地图，留下未交卷的普通试炼草稿。"""
    page.get_by_role("button", name=node_name, exact=True).click()
    page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(page.get_by_role("region", name=node_name + "试炼", exact=True)).to_be_visible()
    page.get_by_role("group", name="当前题目", exact=True).get_by_role("radio").first.check()
    page.get_by_role("button", name="返回地图", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def leave_lab_draft(page: Page, scene_id: str, choice_id: str) -> None:
    """进入侦查站并选一个依据，留下实验草稿。"""
    open_lab_hub(page)
    enter_scene(page, PROCESS_LAB, scene_id)
    toggle(page, choice_id)


def resume_expedition(page: Page) -> None:
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()


def test_continue_expedition_restores_trial_drafts_before_analysis_lab_drafts(
    game_page: Page, game_url: str
) -> None:
    """「继续远征」恢复优先级为 裂隙 > 普通试炼 > 实验草稿：主线与支线试炼草稿都压过实验草稿，实验草稿原样保留。"""
    open_fresh_map(game_page, game_url)
    unlocked = unlocked_side_quest_archive(game_page)
    import_and_return_to_map(game_page, unlocked)
    expect(game_page.locator("[data-level-id='automation-workshop']")).to_have_attribute("data-state", "available")

    # 主线：零号城门试炼草稿 + 侦查站草稿 → 恢复的是试炼，实验草稿不被清空。
    leave_trial_draft(game_page, "零号城门")
    leave_lab_draft(game_page, "proc-parent-child", "parent")
    archive = read_archive(game_page)
    assert len(archive["levels"]["zero-gate"]["draft"]["answers"]) == 1
    assert archive["labs"]["process-anomaly"]["drafts"]["proc-parent-child"]["selection"] == {"evidence": ["parent"]}
    resume_expedition(game_page)
    expect(game_page.get_by_role("region", name="零号城门试炼", exact=True)).to_be_visible()
    expect(game_page.get_by_role("status", name="试炼进度", exact=True)).to_contain_text("已作答 1 / 10")
    expect(game_page.locator("[data-active-scene]")).to_have_count(0)
    assert read_archive(game_page)["labs"]["process-anomaly"]["drafts"]["proc-parent-child"]["selection"] == {"evidence": ["parent"]}

    # 支线：留下自动化工坊草稿后仅点击其他节点查看详情（levelId 被改写并落盘），再留下实验草稿。
    # 主流程按 nodeOrder 扫描普通试炼草稿，实验草稿不得抢先。
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    import_and_return_to_map(game_page, unlocked)
    leave_trial_draft(game_page, "自动化工坊")
    game_page.get_by_role("button", name="零号城门", exact=True).click()
    expect(game_page.get_by_role("button", name="开始试炼", exact=True)).to_be_visible()
    leave_lab_draft(game_page, "proc-file-write", "img0142")
    archive = read_archive(game_page)
    assert len(archive["levels"]["automation-workshop"]["draft"]["answers"]) == 1
    assert archive["levelId"] == "zero-gate"
    assert list(archive["labs"]["process-anomaly"]["drafts"]) == ["proc-file-write"]
    resume_expedition(game_page)
    expect(game_page.get_by_role("region", name="自动化工坊试炼", exact=True)).to_be_visible()
    expect(game_page.get_by_role("status", name="试炼进度", exact=True)).to_contain_text("已作答 1 / 10")
    expect(game_page.locator("[data-active-scene]")).to_have_count(0)
    assert list(read_archive(game_page)["labs"]["process-anomaly"]["drafts"]) == ["proc-file-write"]