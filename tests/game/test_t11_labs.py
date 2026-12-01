"""T11：实验室枢纽与文件签名鉴定所的真实构建产物浏览器验收。"""

from __future__ import annotations

import copy
import json
from pathlib import Path

from playwright.sync_api import Page, expect
import pytest


pytestmark = pytest.mark.game

ARCHIVE_KEY = "zhiyu-watch:archive:v1"
SCENES = ("sig-pe-as-jpg", "sig-zip-as-7z", "sig-pe-driver-sys")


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


def test_lab_hub_lists_stable_scenes_and_supports_game_navigation(game_page: Page, game_url: str) -> None:
    """地图 HUD 可进入退出枢纽，三个有限场景具有稳定 ID 与完成状态。"""
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)

    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub.get_by_role("heading", name="文件签名鉴定所", exact=True)).to_be_visible()
    expect(hub).to_contain_text("0 / 3")
    for scene_id in SCENES:
        scene = hub.locator(f"[data-scene-id='{scene_id}']")
        expect(scene).to_be_visible()
        expect(scene).to_contain_text("未完成")

    hub.locator("[data-scene-id='sig-pe-as-jpg']").click()
    expect(game_page.get_by_role("region", name="文件签名鉴定所", exact=True)).to_be_visible()
    expect(game_page.locator("[data-active-scene='sig-pe-as-jpg']")).to_be_visible()
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(hub).to_be_visible()
    hub.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def enter_scene(page: Page, scene_id: str) -> None:
    page.locator(f"[data-scene-id='{scene_id}']").click()
    expect(page.locator(f"[data-active-scene='{scene_id}']")).to_be_visible()


def test_original_challenges_award_first_scene_fifty_then_new_scenes_fifteen_idempotently(
    game_page: Page, game_url: str
) -> None:
    """原三类挑战均从 UI 完成；50 含首场景，新场景 +15，重复与刷新不重复入账。"""
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)
    enter_scene(game_page, "sig-pe-as-jpg")

    scene = game_page.get_by_role("region", name="文件签名鉴定所", exact=True)
    expect(scene).to_contain_text("holiday_photo.jpg")
    expect(scene.locator("[data-sample-hex]")).to_contain_text("4D 5A")
    scene.get_by_role("button", name="正常的 JPEG 图片", exact=True).click()
    expect(scene.get_by_role("alert")).to_contain_text("鉴定未通过")
    assert read_archive(game_page)["coins"] == 0
    assert read_archive(game_page)["labs"]["file-signatures"]["completedScenes"] == []

    correct = scene.get_by_role("button", name="PE 可执行文件伪装成图片", exact=True)
    correct.evaluate("button => { button.click(); button.click(); }")
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    archive = read_archive(game_page)
    assert archive["coins"] == 50
    lab = archive["labs"]["file-signatures"]
    assert lab["completedScenes"] == ["sig-pe-as-jpg"]
    assert lab["rewardClaimed"] is True
    assert lab["bestResults"]["sig-pe-as-jpg"] == 2
    expect(scene).to_contain_text("金币：50")

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(game_page.get_by_role("region", name="实验室枢纽", exact=True)).to_contain_text("1 / 3")
    enter_scene(game_page, "sig-zip-as-7z")
    scene.get_by_role("button", name="ZIP 压缩包", exact=True).click()
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 65

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, "sig-pe-driver-sys")
    scene.get_by_role("button", name="正常情况：.sys 与 .exe 同为 PE 格式", exact=True).click()
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 80

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    open_lab_hub(game_page)
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub).to_contain_text("3 / 3")
    expect(hub).to_contain_text("金币：80")
    enter_scene(game_page, "sig-pe-driver-sys")
    scene.get_by_role("button", name="正常情况：.sys 与 .exe 同为 PE 格式", exact=True).click()
    expect(scene.get_by_role("status").filter(has_text="重复完成 +0 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 80
    assert len(read_archive(game_page)["labs"]["file-signatures"]["completedScenes"]) == 3


def test_visible_file_chooser_reads_header_locally_without_upload_or_filename_dom_injection(
    game_page: Page, game_url: str
) -> None:
    """点击真实可见按钮触发文件选择器；合成 PNG 仅本地读取且文件名按文本渲染。"""
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)
    enter_scene(game_page, "sig-pe-as-jpg")
    scene = game_page.get_by_role("region", name="文件签名鉴定所", exact=True)
    before_archive = read_archive(game_page)
    requests = []
    game_page.on("request", lambda request: requests.append(request))

    with game_page.expect_file_chooser() as chooser_info:
        scene.get_by_role("button", name="选择本地文件", exact=True).click()
    chooser = chooser_info.value
    chooser.set_files({
        "name": "<img src=x onerror=window.__labFileXss=1>.png",
        "mimeType": "image/png",
        "buffer": bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x01]),
    })

    expect(scene.locator("[data-file-name]")).to_contain_text("<img src=x onerror=window.__labFileXss=1>.png")
    expect(scene.locator("[data-file-hex]")).to_contain_text("89 50 4E 47 0D 0A 1A 0A")
    expect(scene.locator("[data-file-verdict]")).to_contain_text("匹配：PNG 图片")
    expect(scene.locator("[data-file-name] img")).to_have_count(0)
    assert game_page.evaluate("window.__labFileXss") is None
    assert requests == []
    assert read_archive(game_page) == before_archive


def choose_local_file(page: Page, name: str, payload: bytes) -> None:
    """所有正常文件输入都经过可见按钮与浏览器文件选择器，而非绕过入口。"""
    with page.expect_file_chooser() as chooser_info:
        page.get_by_role("button", name="选择本地文件", exact=True).click()
    chooser_info.value.set_files({"name": name, "mimeType": "application/octet-stream", "buffer": payload})


def test_empty_short_unknown_and_cancelled_files_have_explicit_safe_feedback(
    game_page: Page, game_url: str
) -> None:
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)
    enter_scene(game_page, "sig-pe-as-jpg")
    scene = game_page.get_by_role("region", name="文件签名鉴定所", exact=True)
    verdict = scene.locator("[data-file-verdict]")
    before_archive = read_archive(game_page)

    choose_local_file(game_page, "empty.bin", b"")
    expect(verdict).to_contain_text("空文件")
    expect(scene.locator("[data-file-hex]")).to_be_empty()

    choose_local_file(game_page, "short.bin", b"A")
    expect(verdict).to_contain_text("文件过短")
    expect(scene.locator("[data-file-hex]")).to_have_text("41")

    choose_local_file(game_page, "notes.txt", b"plain text without a known signature")
    expect(verdict).to_contain_text("不支持的格式")
    expect(verdict).to_contain_text("不能据此判定文件安全")

    game_page.locator(".zg-lab-inspector input[type='file']").set_input_files([])
    expect(verdict).to_contain_text("未选择文件")
    assert read_archive(game_page) == before_archive


def test_format_matching_covers_original_knowledge_and_extension_regressions(
    game_page: Page, game_url: str
) -> None:
    """OLE 正确扩展名、PE .scr、完整 RAR 与伪装签名均按头部而非字符串包含判断。"""
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)
    enter_scene(game_page, "sig-pe-as-jpg")
    verdict = game_page.locator("[data-file-verdict]")

    cases = (
        ("legacy.doc", bytes([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]), "匹配：OLE 复合文档"),
        ("screen.scr", bytes([0x4D, 0x5A, 0x90, 0x00]), "匹配：PE 可执行文件"),
        ("archive.rar", bytes([0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x00]), "匹配：RAR 压缩包"),
        ("archive5.rar", bytes([0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x01, 0x00]), "匹配：RAR 压缩包"),
        ("disguised.jpg", bytes([0x4D, 0x5A, 0x90, 0x00]), "扩展名与头部签名不符：检测到PE 可执行文件"),
        ("disguised.7z", bytes([0x50, 0x4B, 0x03, 0x04]), "扩展名与头部签名不符：检测到ZIP 容器"),
    )
    for name, payload, expected in cases:
        choose_local_file(game_page, name, payload)
        expect(verdict).to_contain_text(expected)
        if "不符" in expected:
            expect(verdict).to_contain_text("不要直接双击运行")
            expect(verdict).to_contain_text("不等于必然恶意")


def test_lab_archive_roundtrip_rejects_unknown_scene_ids_and_preserves_idempotency(
    game_page: Page, game_url: str
) -> None:
    """公开冒险档案携带实验进度；非法场景拒绝导入，乱序合法集合仍按 ID 幂等。"""
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)
    enter_scene(game_page, "sig-pe-as-jpg")
    game_page.get_by_role("button", name="PE 可执行文件伪装成图片", exact=True).click()
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, "sig-zip-as-7z")
    game_page.get_by_role("button", name="ZIP 压缩包", exact=True).click()
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()

    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    exported_bytes = Path(download_info.value.path()).read_bytes()
    exported = json.loads(exported_bytes)
    lab = exported["labs"]["file-signatures"]
    assert lab["completedScenes"] == ["sig-pe-as-jpg", "sig-zip-as-7z"]
    assert lab["rewardClaimed"] is True
    assert exported["coins"] == 65

    before_invalid = game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')")
    invalid = copy.deepcopy(exported)
    invalid["labs"]["file-signatures"]["completedScenes"].append("sig-array-index-2")
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({
        "name": "invalid-lab.json",
        "mimeType": "application/json",
        "buffer": json.dumps(invalid).encode(),
    })
    expect(game_page.get_by_role("alert")).to_contain_text("实验场景 ID 无效")
    assert game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')") == before_invalid

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    reordered = copy.deepcopy(exported)
    reordered["labs"]["file-signatures"]["completedScenes"].reverse()
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({
        "name": "valid-lab.json",
        "mimeType": "application/json",
        "buffer": json.dumps(reordered).encode(),
    })
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    open_lab_hub(game_page)
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub).to_contain_text("2 / 3")
    expect(hub).to_contain_text("金币：65")
    for scene_id in ("sig-pe-as-jpg", "sig-zip-as-7z"):
        expect(hub.locator(f"[data-scene-id='{scene_id}']")).to_contain_text("已完成")

    enter_scene(game_page, "sig-zip-as-7z")
    game_page.get_by_role("button", name="ZIP 压缩包", exact=True).click()
    expect(game_page.get_by_role("status").filter(has_text="重复完成 +0 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 65


def test_narrow_viewport_and_keyboard_keep_real_file_entry_operable(game_page: Page, game_url: str) -> None:
    """390px 窄屏重排后，键盘可聚焦可见选择按钮并触发同一个真实文件选择器。"""
    game_page.set_viewport_size({"width": 390, "height": 844})
    open_fresh_map(game_page, game_url)
    open_lab_hub(game_page)
    enter_scene(game_page, "sig-pe-driver-sys")
    picker = game_page.get_by_role("button", name="选择本地文件", exact=True)
    picker.focus()
    expect(picker).to_be_focused()
    # 窄屏下 Three.js 重排与键盘触发可能竞争；只放宽等待上限，不放宽断言。
    with game_page.expect_file_chooser(timeout=20_000) as chooser_info:
        game_page.keyboard.press("Enter")
    chooser_info.value.set_files({
        "name": "driver.sys",
        "mimeType": "application/octet-stream",
        "buffer": bytes([0x4D, 0x5A, 0x90, 0x00]),
    })
    expect(game_page.locator("[data-file-verdict]")).to_contain_text("匹配：PE 可执行文件")
    game_page.get_by_role("button", name="正常情况：.sys 与 .exe 同为 PE 格式", exact=True).click()
    expect(game_page.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
