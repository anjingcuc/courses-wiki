"""T12：终端管线组装台与虚拟网络配置室的真实构建产物浏览器验收。"""

from __future__ import annotations

import copy
import json
from pathlib import Path

from playwright.sync_api import Page, expect
import pytest


pytestmark = pytest.mark.game

ARCHIVE_KEY = "zhiyu-watch:archive:v1"
LABS = {
    "file-signatures": ("sig-pe-as-jpg", "sig-zip-as-7z", "sig-pe-driver-sys"),
    "powershell-pipeline": ("ps-filter-names", "ps-redirect-append", "ps-merge-stderr"),
    "virtual-network": ("net-nat-outbound", "net-host-only-lab", "net-bridged-lan-peer"),
}
LAB_REGIONS = {
    "file-signatures": "文件签名鉴定所",
    "powershell-pipeline": "终端管线组装台",
    "virtual-network": "虚拟网络配置室",
}


def open_fresh_map(page: Page, game_url: str) -> None:
    page.goto(game_url)
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def open_hub(page: Page) -> None:
    page.get_by_role("button", name="实验室", exact=True).click()
    expect(page.get_by_role("region", name="实验室枢纽", exact=True)).to_be_visible()


def enter_scene(page: Page, lab_id: str, scene_id: str) -> None:
    hub = page.get_by_role("region", name="实验室枢纽", exact=True)
    hub.locator(f"[data-lab-id='{lab_id}'] [data-scene-id='{scene_id}']").click()
    expect(page.locator(f"[data-lab-id='{lab_id}'][data-active-scene='{scene_id}']")).to_be_visible()


def read_archive(page: Page) -> dict:
    return page.evaluate(f"JSON.parse(localStorage.getItem('{ARCHIVE_KEY}'))")


def lab_region(page: Page, lab_id: str):
    return page.get_by_role("region", name=LAB_REGIONS[lab_id], exact=True)


def displayed_scene_order(page: Page, lab_id: str) -> list[str]:
    hub = page.get_by_role("region", name="实验室枢纽", exact=True)
    return hub.locator(f"[data-lab-id='{lab_id}'] [data-scene-id]").evaluate_all(
        "nodes => nodes.map(node => node.dataset.sceneId)"
    )


def test_hub_lists_three_labs_with_stable_scene_ids_and_seed_driven_order(game_page: Page, game_url: str) -> None:
    """枢纽复用 T11 接缝列出三个实验室；场景顺序由持久种子决定，刷新与重进不重排。"""
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    for lab_id, scene_ids in LABS.items():
        card = hub.locator(f"[data-lab-id='{lab_id}']")
        expect(card.get_by_role("heading", name=LAB_REGIONS[lab_id], exact=True)).to_be_visible()
        expect(card.locator(".zg-lab-progress")).to_have_text(f"0 / {len(scene_ids)}")
        for scene_id in scene_ids:
            expect(card.locator(f"[data-scene-id='{scene_id}']")).to_contain_text("未完成")

    archive = read_archive(game_page)
    orders = {}
    for lab_id, scene_ids in LABS.items():
        lab = archive["labs"][lab_id]
        assert sorted(lab["completedScenes"]) == []
        assert lab["rewardClaimed"] is False
        orders[lab_id] = lab["sceneOrder"]
        assert sorted(orders[lab_id]) == sorted(scene_ids), "场景顺序必须是有限场景 ID 的排列"
        assert displayed_scene_order(game_page, lab_id) == orders[lab_id]

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    open_hub(game_page)
    reread = read_archive(game_page)
    for lab_id in LABS:
        assert reread["labs"][lab_id]["sceneOrder"] == orders[lab_id], "刷新不得重排场景顺序"
        assert displayed_scene_order(game_page, lab_id) == orders[lab_id]

def pipeline_scene(page: Page, scene_id: str):
    return page.locator(f"[data-lab-id='powershell-pipeline'][data-active-scene='{scene_id}']")


def track_ids(page: Page, scene_id: str) -> list[str]:
    return pipeline_scene(page, scene_id).locator("[data-lab-track] [data-card-id]").evaluate_all(
        "nodes => nodes.map(node => node.dataset.cardId)"
    )


def pool(page: Page, scene_id: str):
    return pipeline_scene(page, scene_id).locator("[data-lab-pool]")


def track(page: Page, scene_id: str):
    return pipeline_scene(page, scene_id).locator("[data-lab-track]")


def click_add(page: Page, scene_id: str, *card_ids: str) -> None:
    for card_id in card_ids:
        pool(page, scene_id).locator(f"[data-card-id='{card_id}']").click()


def run_pipeline(page: Page, scene_id: str) -> None:
    pipeline_scene(page, scene_id).get_by_role("button", name="运行模拟", exact=True).click()


def mouse_drag(page: Page, source, target, target_position: dict | str | None = None) -> None:
    """真实 HTML5 拖放：先把两端滚入视口并断言可见，再用带步进的鼠标序列，避免跳过拖拽启动阈值。
    target_position="end" 表示放到目标右端（追加语义）；字典表示目标内偏移。"""
    target.scroll_into_view_if_needed()
    source.scroll_into_view_if_needed()
    source_box = source.bounding_box()
    target_box = target.bounding_box()
    viewport_height = page.viewport_size["height"]
    for box in (source_box, target_box):
        assert box["y"] >= 0 and box["y"] + box["height"] <= viewport_height, "拖放源与目标必须同时在视口内"
    if target_position == "end":
        offset = {"x": target_box["width"] - 8, "y": target_box["height"] / 2}
    else:
        offset = target_position or {"x": target_box["width"] / 2, "y": target_box["height"] / 2}
    page.mouse.move(source_box["x"] + source_box["width"] / 2, source_box["y"] + source_box["height"] / 2)
    page.mouse.down()
    page.mouse.move(target_box["x"] + offset["x"], target_box["y"] + offset["y"], steps=12)
    page.mouse.up()


def test_pipeline_first_scene_click_wrong_order_feedback_then_fifty_and_repeat_zero(game_page: Page, game_url: str) -> None:
    """鼠标点击加入卡片：封存卡与错误顺序有可理解反馈且不发币；正确顺序首通 +50，重复 +0。"""
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    enter_scene(game_page, "powershell-pipeline", "ps-filter-names")
    scene = pipeline_scene(game_page, "ps-filter-names")
    expect(scene.locator("[data-sim-out]")).to_contain_text("app.log")
    expect(scene.locator("[data-lab-output]")).to_contain_text("不调用 PowerShell")

    pool(game_page, "ps-filter-names").locator("[data-card-id='remove-item']").click()
    expect(scene.get_by_role("alert")).to_contain_text("已封存")
    expect(track(game_page, "ps-filter-names").locator("[data-card-id]")).to_have_count(0)
    assert read_archive(game_page)["labs"]["powershell-pipeline"]["attempts"] == {}

    click_add(game_page, "ps-filter-names", "gci-name", "expand-line", "select-string-log")
    assert track_ids(game_page, "ps-filter-names") == ["gci-name", "expand-line", "select-string-log"]
    assert read_archive(game_page)["labs"]["powershell-pipeline"]["drafts"]["ps-filter-names"] == ["gci-name", "expand-line", "select-string-log"]
    run_pipeline(game_page, "ps-filter-names")
    alert = scene.get_by_role("alert")
    expect(alert).to_contain_text("第 2 段")
    expect(alert).to_contain_text("Select-Object -ExpandProperty Line")
    expect(alert).to_contain_text("Line 属性")
    expect(scene.locator("[data-lab-output]")).to_contain_text("app.log")
    archive = read_archive(game_page)
    assert archive["coins"] == 0
    assert archive["labs"]["powershell-pipeline"]["completedScenes"] == []
    assert archive["labs"]["powershell-pipeline"]["attempts"] == {"ps-filter-names": 1}

    track(game_page, "ps-filter-names").locator("[data-card-id='expand-line']").click()
    click_add(game_page, "ps-filter-names", "expand-line")
    assert track_ids(game_page, "ps-filter-names") == ["gci-name", "select-string-log", "expand-line"]
    run_pipeline(game_page, "ps-filter-names")
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    archive = read_archive(game_page)
    assert archive["coins"] == 50
    lab = archive["labs"]["powershell-pipeline"]
    assert lab["completedScenes"] == ["ps-filter-names"]
    assert lab["rewardClaimed"] is True
    assert lab["bestResults"]["ps-filter-names"] == 2
    assert "ps-filter-names" not in lab["drafts"]
    expect(scene.locator(".zg-lab-balance")).to_have_text("金币：50")
    expect(scene.locator(".zg-lab-explanation")).to_contain_text("Select-String")
    expect(scene.locator("[data-output-stream]")).to_have_text("app.log\nsystem.log\nlogin.log")
    expect(scene.get_by_role("button", name="运行模拟", exact=True)).to_be_disabled()

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(game_page.get_by_role("region", name="实验室枢纽", exact=True).locator("[data-lab-id='powershell-pipeline'] .zg-lab-progress")).to_have_text("1 / 3")
    enter_scene(game_page, "powershell-pipeline", "ps-filter-names")
    assert track_ids(game_page, "ps-filter-names") == []
    click_add(game_page, "ps-filter-names", "gci-name", "select-string-log", "expand-line")
    run_pipeline(game_page, "ps-filter-names")
    expect(scene.get_by_role("status").filter(has_text="重复完成 +0 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 50

def key_add(page: Page, scene_id: str, card_id: str, key: str = "Enter") -> None:
    card = pool(page, scene_id).locator(f"[data-card-id='{card_id}']")
    card.focus()
    expect(card).to_be_focused()
    page.keyboard.press(key)


def test_pipeline_keyboard_reordering_and_redirect_scene_complete_with_fifty(game_page: Page, game_url: str) -> None:
    """键盘加入、← → 重排、Delete 取下；> 覆盖与 >> 追加的模拟结果可区分，正确时首通 +50。"""
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    enter_scene(game_page, "powershell-pipeline", "ps-redirect-append")
    scene_id = "ps-redirect-append"
    scene = pipeline_scene(game_page, scene_id)
    expect(scene.locator("[data-sim-file='report.txt']")).to_contain_text("# 2026-11-30 巡检完成")

    key_add(game_page, scene_id, "get-content")
    key_add(game_page, scene_id, "out-null", "Space")
    assert track_ids(game_page, scene_id) == ["get-content", "out-null"]
    null_card = track(game_page, scene_id).locator("[data-card-id='out-null']")
    null_card.focus()
    game_page.keyboard.press("ArrowRight")
    assert track_ids(game_page, scene_id) == ["get-content", "out-null"], "末段右移应保持不动"
    game_page.keyboard.press("ArrowLeft")
    assert track_ids(game_page, scene_id) == ["out-null", "get-content"]
    expect(null_card).to_be_focused()
    game_page.keyboard.press("ArrowRight")
    assert track_ids(game_page, scene_id) == ["get-content", "out-null"]

    key_add(game_page, scene_id, "redirect-append")
    assert track_ids(game_page, scene_id) == ["get-content", "out-null", "redirect-append"]
    run_pipeline(game_page, scene_id)
    expect(scene.get_by_role("alert")).to_contain_text("进入重定向的输出为空")
    assert read_archive(game_page)["coins"] == 0
    assert read_archive(game_page)["labs"]["powershell-pipeline"]["completedScenes"] == []

    null_card.focus()
    game_page.keyboard.press("Delete")
    assert track_ids(game_page, scene_id) == ["get-content", "redirect-append"]
    expect(pool(game_page, scene_id).locator("[data-card-id='out-null']")).to_be_focused()
    run_pipeline(game_page, scene_id)
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 50
    assert read_archive(game_page)["labs"]["powershell-pipeline"]["bestResults"]["ps-redirect-append"] == 2
    expect(scene.locator("[data-output-file='report.txt']")).to_contain_text("# 2026-11-30 巡检完成\n无异常\n# 2026-12-01 巡检开始\n发现 1 个可疑进程")
    expect(scene.locator(".zg-lab-explanation")).to_contain_text(">>")

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(game_page.get_by_role("region", name="实验室枢纽", exact=True).locator("[data-lab-id='powershell-pipeline'] .zg-lab-progress")).to_have_text("1 / 3")
    expect(game_page.get_by_role("region", name="实验室枢纽", exact=True)).to_contain_text("金币：50")

def test_pipeline_mouse_drag_drop_second_scene_fifteen_without_network_or_shell(game_page: Page, game_url: str) -> None:
    """鼠标拖放完成合并错误流与筛选场景：首通 50、新场景 15、重复 0；期间没有任何网络请求。"""
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    requests: list[str] = []
    game_page.on("request", lambda request: requests.append(request.url))
    scene_id = "ps-merge-stderr"
    enter_scene(game_page, "powershell-pipeline", scene_id)
    scene = pipeline_scene(game_page, scene_id)
    expect(scene.locator("[data-sim-err]")).to_contain_text("访问被拒绝")

    mouse_drag(game_page, pool(game_page, scene_id).locator("[data-card-id='gci-recurse']"), track(game_page, scene_id), "end")
    mouse_drag(game_page, pool(game_page, scene_id).locator("[data-card-id='redirect-scan']"), track(game_page, scene_id), "end")
    assert track_ids(game_page, scene_id) == ["gci-recurse", "redirect-scan"]
    run_pipeline(game_page, scene_id)
    expect(scene.get_by_role("alert")).to_contain_text("只有正常输出")
    expect(scene.locator("[data-output-file='scan.txt']")).not_to_contain_text("访问被拒绝")
    expect(scene.locator("[data-output-stderr]")).to_contain_text("访问被拒绝")
    assert read_archive(game_page)["coins"] == 0

    mouse_drag(
        game_page,
        pool(game_page, scene_id).locator("[data-card-id='merge-stderr']"),
        track(game_page, scene_id).locator("[data-card-id='redirect-scan']"),
        target_position={"x": 6, "y": 24},
    )
    assert track_ids(game_page, scene_id) == ["gci-recurse", "merge-stderr", "redirect-scan"]
    run_pipeline(game_page, scene_id)
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    expect(scene.locator("[data-output-file='scan.txt']")).to_contain_text("logs/app.log\nlogs/locked\nlogs/readme.md\nGet-ChildItem : 对 logs\\locked\\vault 的访问被拒绝。")
    assert read_archive(game_page)["coins"] == 50

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, "powershell-pipeline", "ps-filter-names")
    scene_id = "ps-filter-names"
    scene = pipeline_scene(game_page, scene_id)
    mouse_drag(game_page, pool(game_page, scene_id).locator("[data-card-id='gci-name']"), track(game_page, scene_id), "end")
    mouse_drag(game_page, pool(game_page, scene_id).locator("[data-card-id='select-string-log']"), track(game_page, scene_id), "end")
    mouse_drag(game_page, pool(game_page, scene_id).locator("[data-card-id='expand-line']"), track(game_page, scene_id), "end")
    assert track_ids(game_page, scene_id) == ["gci-name", "select-string-log", "expand-line"]
    mouse_drag(game_page, track(game_page, scene_id).locator("[data-card-id='expand-line']"), pool(game_page, scene_id))
    assert track_ids(game_page, scene_id) == ["gci-name", "select-string-log"]
    expect(pool(game_page, scene_id).locator("[data-card-id='expand-line']")).to_be_visible()
    mouse_drag(game_page, pool(game_page, scene_id).locator("[data-card-id='expand-line']"), track(game_page, scene_id), "end")
    run_pipeline(game_page, scene_id)
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 65
    assert sorted(read_archive(game_page)["labs"]["powershell-pipeline"]["completedScenes"]) == ["ps-filter-names", "ps-merge-stderr"]

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, "powershell-pipeline", "ps-merge-stderr")
    scene_id = "ps-merge-stderr"
    scene = pipeline_scene(game_page, scene_id)
    for card_id in ("gci-recurse", "merge-stderr", "redirect-scan"):
        mouse_drag(game_page, pool(game_page, scene_id).locator(f"[data-card-id='{card_id}']"), track(game_page, scene_id), "end")
    run_pipeline(game_page, scene_id)
    expect(scene.get_by_role("status").filter(has_text="重复完成 +0 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 65
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(game_page.get_by_role("region", name="实验室枢纽", exact=True).locator("[data-lab-id='powershell-pipeline'] .zg-lab-progress")).to_have_text("2 / 3")
    # 站点在 mkdocs.yml 配置了 Google Fonts（Noto Sans SC / JetBrains Mono），新字形会按需加载；除此之外不得有任何请求。
    lab_requests = [url for url in requests if not url.startswith(("https://fonts.gstatic.com/", "https://fonts.googleapis.com/"))]
    assert lab_requests == [], "组装台运行模拟不得产生任何网络请求（无 Shell、无上传）"

def test_pipeline_partial_assembly_recovers_after_leaving_scene_and_reloading(game_page: Page, game_url: str) -> None:
    """退出恢复：未完成的管线草稿随冒险档案保存，枢纽标记进行中，重进与刷新后原样恢复。"""
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    enter_scene(game_page, "powershell-pipeline", "ps-filter-names")
    scene_id = "ps-filter-names"
    click_add(game_page, scene_id, "gci-name", "select-string-log")
    assert read_archive(game_page)["labs"]["powershell-pipeline"]["drafts"]["ps-filter-names"] == ["gci-name", "select-string-log"]

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub.locator("[data-lab-id='powershell-pipeline'] [data-scene-id='ps-filter-names']")).to_contain_text("进行中")
    expect(hub.locator("[data-lab-id='powershell-pipeline'] [data-scene-id='ps-redirect-append']")).to_contain_text("未完成")
    enter_scene(game_page, "powershell-pipeline", scene_id)
    assert track_ids(game_page, scene_id) == ["gci-name", "select-string-log"]
    expect(pool(game_page, scene_id).locator("[data-card-id='gci-name']")).to_have_count(0)

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    # 实验草稿经共享枢纽恢复（T15 偿还技术债）：「继续远征」直接回到进行中的管线场景。
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(pipeline_scene(game_page, scene_id)).to_be_visible()
    assert track_ids(game_page, scene_id) == ["gci-name", "select-string-log"]
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub.locator("[data-lab-id='powershell-pipeline'] [data-scene-id='ps-filter-names']")).to_contain_text("进行中")
    enter_scene(game_page, "powershell-pipeline", scene_id)
    assert track_ids(game_page, scene_id) == ["gci-name", "select-string-log"]
    click_add(game_page, scene_id, "expand-line")
    run_pipeline(game_page, scene_id)
    expect(pipeline_scene(game_page, scene_id).get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    assert read_archive(game_page)["labs"]["powershell-pipeline"]["bestResults"]["ps-filter-names"] == 1
    assert read_archive(game_page)["labs"]["powershell-pipeline"]["drafts"] == {}

def network_scene(page: Page, scene_id: str):
    return page.locator(f"[data-lab-id='virtual-network'][data-active-scene='{scene_id}']")


def apply_network(page: Page, scene_id: str) -> None:
    network_scene(page, scene_id).get_by_role("button", name="应用配置", exact=True).click()


def test_network_lab_matrix_feedback_keyboard_modes_and_rewards(game_page: Page, game_url: str) -> None:
    """三场景按课件连通矩阵判定：错误模式给出矩阵依据且不发币，正确模式 50/15，键盘可选，返回地图。"""
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    enter_scene(game_page, "virtual-network", "net-nat-outbound")
    scene_id = "net-nat-outbound"
    scene = network_scene(game_page, scene_id)
    expect(scene.locator("[data-requirement='lan-to-guest']")).to_contain_text("其他主机 → 客机：需要不通")
    expect(scene.locator("[data-lab-matrix]")).to_have_count(0)
    expect(scene).to_contain_text("不控制真实虚拟机")

    scene.get_by_role("radio", name="桥接（Bridged）", exact=True).check()
    assert read_archive(game_page)["labs"]["virtual-network"]["drafts"]["net-nat-outbound"] == {"mode": "bridged"}
    expect(scene.locator("[data-lab-topology]")).to_contain_text("物理网卡网桥")
    apply_network(game_page, scene_id)
    alert = scene.get_by_role("alert")
    expect(alert).to_contain_text("桥接（Bridged）")
    expect(alert).to_contain_text("其他主机 → 客机")
    expect(alert).to_contain_text("客机之间")
    expect(scene.locator("[data-lab-matrix] [data-direction='lan-to-guest']")).to_contain_text("通")
    expect(scene.locator("[data-lab-matrix] [data-direction='guest-to-host']")).to_contain_text("通")
    expect(scene.locator("[data-lab-matrix] [data-direction='guest-to-guest'] .is-bad")).to_have_text("不符")
    expect(scene.locator("[data-lab-matrix] [data-direction='host-to-guest']")).to_contain_text("未要求")
    assert read_archive(game_page)["coins"] == 0
    assert read_archive(game_page)["labs"]["virtual-network"]["completedScenes"] == []

    scene.get_by_role("radio", name="NAT", exact=True).check()
    apply_network(game_page, scene_id)
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 50
    lab = read_archive(game_page)["labs"]["virtual-network"]
    assert lab["completedScenes"] == ["net-nat-outbound"] and lab["rewardClaimed"] is True
    assert lab["bestResults"]["net-nat-outbound"] == 2 and "net-nat-outbound" not in lab["drafts"]
    expect(scene.locator(".zg-lab-explanation")).to_contain_text("NAT")
    expect(scene.locator("[data-lab-matrix] [data-direction='guest-to-guest']")).to_contain_text("不通")
    expect(scene.locator("[data-lab-matrix] [data-direction='guest-to-guest']")).to_contain_text("符合")
    expect(scene.locator("[data-lab-matrix] [data-direction='host-to-guest']")).to_contain_text("不通")
    expect(scene.get_by_role("radio", name="NAT", exact=True)).to_be_disabled()

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, "virtual-network", "net-host-only-lab")
    scene_id = "net-host-only-lab"
    scene = network_scene(game_page, scene_id)
    first = scene.get_by_role("radio", name="NAT", exact=True)
    first.focus()
    game_page.keyboard.press("ArrowDown")
    expect(scene.get_by_role("radio", name="仅主机（Host-Only）", exact=True)).to_be_checked()
    scene.get_by_role("button", name="应用配置", exact=True).focus()
    game_page.keyboard.press("Enter")
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 65

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, "virtual-network", "net-bridged-lan-peer")
    scene_id = "net-bridged-lan-peer"
    scene = network_scene(game_page, scene_id)
    scene.get_by_role("radio", name="仅主机（Host-Only）", exact=True).check()
    apply_network(game_page, scene_id)
    expect(scene.get_by_role("alert")).to_contain_text("其他主机 → 客机")
    expect(scene.get_by_role("alert")).to_contain_text("不通")
    scene.get_by_role("radio", name="桥接（Bridged）", exact=True).check()
    apply_network(game_page, scene_id)
    expect(scene.get_by_role("status").filter(has_text="新场景首通 +15 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 80

    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub.locator("[data-lab-id='virtual-network'] .zg-lab-progress")).to_have_text("3 / 3")
    expect(hub).to_contain_text("金币：80")
    enter_scene(game_page, "virtual-network", "net-nat-outbound")
    assert network_scene(game_page, "net-nat-outbound").get_by_role("radio", name="NAT", exact=True).is_checked() is False
    network_scene(game_page, "net-nat-outbound").get_by_role("radio", name="NAT", exact=True).check()
    apply_network(game_page, "net-nat-outbound")
    expect(network_scene(game_page, "net-nat-outbound").get_by_role("status").filter(has_text="重复完成 +0 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 80
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()

def export_archive(game_page: Page) -> dict:
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    return json.loads(Path(download_info.value.path()).read_bytes())


def import_archive(game_page: Page, payload: dict, name: str) -> None:
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({"name": name, "mimeType": "application/json", "buffer": json.dumps(payload).encode()})


def test_network_draft_recovers_and_archives_roundtrip_validates_drafts_and_scene_order(game_page: Page, game_url: str) -> None:
    """网络草稿退出后恢复；公开档案导出含两实验进度，非法草稿/顺序被拒绝且存档不变，合法乱序可导入且不重复发币。"""
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    enter_scene(game_page, "virtual-network", "net-host-only-lab")
    network_scene(game_page, "net-host-only-lab").get_by_role("radio", name="仅主机（Host-Only）", exact=True).check()
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub.locator("[data-lab-id='virtual-network'] [data-scene-id='net-host-only-lab']")).to_contain_text("进行中")
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    # 「继续远征」经共享枢纽恢复网络草稿：直接回到场景，已选接入方式与拓扑原样还原。
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(network_scene(game_page, "net-host-only-lab")).to_be_visible()
    expect(network_scene(game_page, "net-host-only-lab").get_by_role("radio", name="仅主机（Host-Only）", exact=True)).to_be_checked()
    expect(network_scene(game_page, "net-host-only-lab").locator("[data-lab-topology]")).to_contain_text("仅主机虚拟交换机")
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    expect(game_page.get_by_role("region", name="实验室枢纽", exact=True)).to_be_visible()

    enter_scene(game_page, "powershell-pipeline", "ps-redirect-append")
    click_add(game_page, "ps-redirect-append", "get-content", "redirect-append")
    run_pipeline(game_page, "ps-redirect-append")
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, "virtual-network", "net-nat-outbound")
    network_scene(game_page, "net-nat-outbound").get_by_role("radio", name="NAT", exact=True).check()
    apply_network(game_page, "net-nat-outbound")
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    assert read_archive(game_page)["coins"] == 100

    exported = export_archive(game_page)
    assert exported["labs"]["powershell-pipeline"]["completedScenes"] == ["ps-redirect-append"]
    assert exported["labs"]["virtual-network"]["completedScenes"] == ["net-nat-outbound"]
    assert exported["labs"]["virtual-network"]["drafts"]["net-host-only-lab"] == {"mode": "hostonly"}
    assert exported["labs"]["powershell-pipeline"]["rewardClaimed"] is True
    assert exported["labs"]["virtual-network"]["rewardClaimed"] is True

    before = game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')")
    bad_draft = copy.deepcopy(exported)
    bad_draft["labs"]["powershell-pipeline"]["drafts"]["ps-filter-names"] = ["gci-name", "not-a-card"]
    import_archive(game_page, bad_draft, "bad-draft.json")
    expect(game_page.get_by_role("alert")).to_contain_text("管线草稿卡片无效")
    assert game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')") == before

    bad_mode = copy.deepcopy(exported)
    bad_mode["labs"]["virtual-network"]["drafts"]["net-host-only-lab"] = {"mode": "internal-network"}
    import_archive(game_page, bad_mode, "bad-mode.json")
    expect(game_page.get_by_role("alert")).to_contain_text("网络接入方式无效")
    assert game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')") == before

    bad_order = copy.deepcopy(exported)
    bad_order["labs"]["virtual-network"]["sceneOrder"] = ["net-nat-outbound", "net-nat-outbound", "net-host-only-lab"]
    import_archive(game_page, bad_order, "bad-order.json")
    expect(game_page.get_by_role("alert")).to_contain_text("实验场景顺序无效")
    assert game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')") == before

    reordered = copy.deepcopy(exported)
    reordered["labs"]["virtual-network"]["sceneOrder"].reverse()
    reordered["labs"]["powershell-pipeline"]["sceneOrder"].reverse()
    import_archive(game_page, reordered, "reordered.json")
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    # 乱序档案里的网络草稿被「继续远征」恢复；回到枢纽后场景顺序与导入一致。
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(network_scene(game_page, "net-host-only-lab")).to_be_visible()
    expect(network_scene(game_page, "net-host-only-lab").get_by_role("radio", name="仅主机（Host-Only）", exact=True)).to_be_checked()
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    hub = game_page.get_by_role("region", name="实验室枢纽", exact=True)
    expect(hub).to_contain_text("金币：100")
    expect(hub.locator("[data-lab-id='powershell-pipeline'] .zg-lab-progress")).to_have_text("1 / 3")
    expect(hub.locator("[data-lab-id='virtual-network'] .zg-lab-progress")).to_have_text("1 / 3")
    assert displayed_scene_order(game_page, "virtual-network") == reordered["labs"]["virtual-network"]["sceneOrder"]
    assert displayed_scene_order(game_page, "powershell-pipeline") == reordered["labs"]["powershell-pipeline"]["sceneOrder"]
    enter_scene(game_page, "virtual-network", "net-host-only-lab")
    expect(network_scene(game_page, "net-host-only-lab").get_by_role("radio", name="仅主机（Host-Only）", exact=True)).to_be_checked()
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    enter_scene(game_page, "powershell-pipeline", "ps-redirect-append")
    click_add(game_page, "ps-redirect-append", "get-content", "redirect-append")
    run_pipeline(game_page, "ps-redirect-append")
    expect(pipeline_scene(game_page, "ps-redirect-append").get_by_role("status").filter(has_text="重复完成 +0 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 100

def test_narrow_viewport_keyboard_completes_both_labs_and_returns_to_map(game_page: Page, game_url: str) -> None:
    """390×844 窄屏重排后，两实验都能只用键盘完成并返回地图，奖励照常入账。"""
    game_page.set_viewport_size({"width": 390, "height": 844})
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    enter_scene(game_page, "powershell-pipeline", "ps-merge-stderr")
    scene_id = "ps-merge-stderr"
    key_add(game_page, scene_id, "gci-recurse")
    key_add(game_page, scene_id, "merge-stderr", "Space")
    key_add(game_page, scene_id, "redirect-scan", "Space")
    assert track_ids(game_page, scene_id) == ["gci-recurse", "merge-stderr", "redirect-scan"]
    run_pipeline(game_page, scene_id)
    expect(pipeline_scene(game_page, scene_id).get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    game_page.get_by_role("button", name="返回实验室", exact=True).click()

    enter_scene(game_page, "virtual-network", "net-bridged-lan-peer")
    scene = network_scene(game_page, "net-bridged-lan-peer")
    scene.get_by_role("radio", name="NAT", exact=True).focus()
    game_page.keyboard.press("ArrowDown")
    game_page.keyboard.press("ArrowDown")
    expect(scene.get_by_role("radio", name="桥接（Bridged）", exact=True)).to_be_checked()
    scene.get_by_role("button", name="应用配置", exact=True).focus()
    game_page.keyboard.press("Enter")
    expect(scene.get_by_role("status").filter(has_text="实验首通 +50 金币")).to_be_visible()
    assert read_archive(game_page)["coins"] == 100
    game_page.get_by_role("button", name="返回实验室", exact=True).click()
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()

def test_scene_order_follows_persistent_archive_seed_rather_than_page_load(game_page: Page, game_url: str) -> None:
    """场景顺序由冒险档案的持久随机状态决定：不同 rngState 的公开档案导入后顺序不同，但仍是有限场景的排列。"""
    open_fresh_map(game_page, game_url)
    open_hub(game_page)
    default_orders = {lab_id: displayed_scene_order(game_page, lab_id) for lab_id in LABS}
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    legacy = {
        "version": 1,
        "levelId": "terminal-rift",
        "settings": {"reducedMotion": False},
        "coins": 0,
        "best": {"correct": 0, "stars": 0, "perfect": False, "attempts": 0},
        "draft": None,
        "rngState": 1,
        "lastQuestionOrder": [],
        "settledAttempts": [],
    }
    import_archive(game_page, legacy, "seed-1.json")
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    open_hub(game_page)
    archive = read_archive(game_page)
    for lab_id, scene_ids in LABS.items():
        order = displayed_scene_order(game_page, lab_id)
        assert order != default_orders[lab_id], "不同持久种子应产生不同场景顺序"
        assert sorted(order) == sorted(scene_ids)
        assert archive["labs"][lab_id]["sceneOrder"] == order
