"""T09：引导之门（05 系统安装）与进程高塔（06 Windows 组件）的构建后浏览器验收。"""

from __future__ import annotations

import json
from pathlib import Path
import re

import pytest
from playwright.sync_api import Page, expect

from test_t07_dawn_expansion import (
    choose_wrong_answer,
    complete_with_one_star,
    current_question,
    open_fresh_map,
)
from test_t08_system_expansion import advance_system_heading, completed_level_state


pytestmark = pytest.mark.game


NEW_SOURCES = {
    "boot-gate": ("windows-install", "boot-gate.supplement.json", "install-original-"),
    "process-tower": ("windows-components", "process-tower.supplement.json", "components-original-"),
}

# 引导之门与进程高塔之前的全部主线节点；按稳定 levelId 顺序排列。
PREDECESSORS = (
    "terminal-rift",
    "zero-gate",
    "core-district",
    "data-repair",
    "pipeline-foundry",
    "mirror-isle",
)


def new_answer_key(level_id: str) -> tuple[dict[str, str], set[str]]:
    """答案文本来自原小测与独立补充题库两个公开内容源，不在测试里另写答案。"""
    chapter, supplement_name, original_prefix = NEW_SOURCES[level_id]
    root = Path(__file__).resolve().parents[2]
    chapter_html = (root / "site" / "aissop" / chapter / "index.html").read_text(encoding="utf-8")
    match = re.search(
        r'<script type="application/json" class="quiz-data">(.*?)</script>',
        chapter_html,
        flags=re.DOTALL,
    )
    assert match is not None
    original = json.loads(match.group(1))["questions"]
    supplement_document = json.loads(
        (root / "docs" / "aissop" / "game" / supplement_name).read_text(encoding="utf-8")
    )
    assert supplement_document["levelId"] == level_id
    supplement = supplement_document["questions"]
    answers = {question["q"]: question["opts"][question["a"]] for question in original + supplement}
    supplement_ids = {question["id"] for question in supplement}
    assert len(original) == 3
    assert len(supplement) == 7
    assert len(answers) == 10
    assert all(not question_id.startswith(original_prefix) for question_id in supplement_ids)
    return answers, supplement_ids


def seed_completed_mainline(page: Page, game_url: str, level_ids: tuple[str, ...]) -> None:
    """用浏览器存档把既有主线节点标记为已完成，避免每个用例重玩六关。"""
    page.goto(game_url)
    page.wait_for_load_state("networkidle")
    page.evaluate("localStorage.clear()")
    open_fresh_map(page, game_url)
    archive = page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    for index, level_id in enumerate(level_ids):
        archive["levels"][level_id] = completed_level_state(index + 1)
    archive["levelId"] = level_ids[-1]
    archive["best"] = archive["levels"]["terminal-rift"]["best"]
    archive["draft"] = None
    archive["lastQuestionOrder"] = []
    archive["settledAttempts"] = archive["levels"]["terminal-rift"]["settledAttempts"]
    page.evaluate(
        "archive => localStorage.setItem('zhiyu-watch:archive:v1', JSON.stringify(archive))",
        archive,
    )
    page.reload()
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="继续远征", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def enter_intel(page: Page, name: str) -> None:
    page.get_by_role("button", name=name, exact=True).click()
    page.get_by_role("button", name="进入情报站", exact=True).click()
    expect(page.get_by_role("region", name=f"{name}情报站", exact=True)).to_be_visible()


def iter_all_intel_pages(page: Page) -> int:
    """逐页翻到最后一页，返回翻页次数。"""
    steps = 0
    for _ in range(80):
        next_button = page.get_by_role("button", name="下一页", exact=True)
        if next_button.is_disabled():
            return steps
        next_button.click()
        steps += 1
    raise AssertionError("情报页数量异常")


def test_boot_gate_and_process_tower_have_stable_identities_and_sequential_locks(
    game_page: Page,
    game_url: str,
) -> None:
    """两关沿用稳定 levelId 进入主线第 7、8 位；锁定节点说明具体前序条件。"""
    open_fresh_map(game_page, game_url)

    for level_id, name in (("boot-gate", "引导之门"), ("process-tower", "进程高塔")):
        node = game_page.locator(f"[data-level-id='{level_id}']")
        expect(node).to_be_visible()
        expect(node).to_have_attribute("data-state", "locked")
        expect(game_page.get_by_role("button", name=name, exact=True)).to_be_visible()

    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    game_page.get_by_role("button", name="引导之门", exact=True).click()
    expect(details).to_contain_text("引导之门")
    expect(details).to_contain_text("第 05 章 · 系统安装")
    expect(details).to_contain_text("完成镜像浮岛试炼后开放")
    expect(details).to_contain_text("节点锁定")
    expect(details.get_by_role("button", name="开始试炼", exact=True)).to_have_count(0)

    game_page.get_by_role("button", name="进程高塔", exact=True).click()
    expect(details).to_contain_text("进程高塔")
    expect(details).to_contain_text("第 06 章 · Windows 组件")
    expect(details).to_contain_text("完成引导之门试炼后开放")
    expect(details).to_contain_text("节点锁定")

    metadata = game_page.evaluate(
        """() => ({
          mainline: ZhiyuCampaign.order.slice(),
          nodeOrder: ZhiyuCampaign.nodeOrder.slice(),
          bootPrevious: ZhiyuCampaign.previous('boot-gate'),
          towerPrevious: ZhiyuCampaign.previous('process-tower'),
          boot: ZhiyuCampaign.get('boot-gate').kind,
          tower: ZhiyuCampaign.get('process-tower').kind
        })"""
    )
    # T10 之后主线扩为十处：引导之门与进程高塔仍是第 7、8 位，其后依次为暗潮疫区与猎手核心。
    assert len(metadata["mainline"]) == 10
    assert metadata["mainline"][:6] == list(PREDECESSORS)
    assert metadata["mainline"][6:8] == ["boot-gate", "process-tower"]
    assert "boot-gate" in metadata["nodeOrder"] and "process-tower" in metadata["nodeOrder"]
    assert metadata["bootPrevious"] == "mirror-isle"
    assert metadata["towerPrevious"] == "boot-gate"
    assert metadata["boot"] == "mainline"
    assert metadata["tower"] == "mainline"
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_contain_text("十处主线节点")


def test_boot_gate_and_process_tower_trials_merge_original_and_new_questions_then_unlock(
    game_page: Page,
    game_url: str,
) -> None:
    """镜像浮岛完成后开放引导之门；两关各真实完成 3 道原题 + 7 道补充题，1 星也按顺序开放下一关。"""
    seed_completed_mainline(game_page, game_url, PREDECESSORS)
    expect(game_page.locator("[data-level-id='boot-gate']")).to_have_attribute("data-state", "available")
    expect(game_page.locator("[data-level-id='process-tower']")).to_have_attribute("data-state", "locked")

    coins_before = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).coins")

    game_page.get_by_role("button", name="引导之门", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(game_page.get_by_role("region", name="引导之门试炼", exact=True)).to_be_visible()
    expect(game_page.get_by_role("status", name="试炼进度", exact=True)).to_contain_text("1 / 10")
    boot_answers, boot_supplement = new_answer_key("boot-gate")
    boot_draft = game_page.evaluate(
        "JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).levels['boot-gate'].draft"
    )
    assert len(boot_draft["questionOrder"]) == len(set(boot_draft["questionOrder"])) == 10
    assert boot_supplement.issubset(set(boot_draft["questionOrder"]))
    assert len([qid for qid in boot_draft["questionOrder"] if qid.startswith("install-original-")]) == 3
    complete_with_one_star(game_page, boot_answers)
    expect(game_page.get_by_role("region", name="试炼结算", exact=True)).to_contain_text("本次金币 +20")
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.locator("[data-level-id='boot-gate']")).to_have_attribute("data-state", "completed")
    expect(game_page.locator("[data-level-id='process-tower']")).to_have_attribute("data-state", "available")

    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    game_page.get_by_role("button", name="引导之门", exact=True).click()
    expect(details).to_contain_text("历史最高 0 / 10 · 原始 1 星")
    game_page.get_by_role("button", name="进程高塔", exact=True).click()
    expect(details).to_contain_text("原始星级尚未建立，可直接进入试炼")
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(game_page.get_by_role("region", name="进程高塔试炼", exact=True)).to_be_visible()
    expect(game_page.get_by_role("status", name="试炼进度", exact=True)).to_contain_text("1 / 10")
    tower_answers, tower_supplement = new_answer_key("process-tower")
    tower_draft = game_page.evaluate(
        "JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).levels['process-tower'].draft"
    )
    assert tower_supplement.issubset(set(tower_draft["questionOrder"]))
    assert len([qid for qid in tower_draft["questionOrder"] if qid.startswith("components-original-")]) == 3
    complete_with_one_star(game_page, tower_answers)
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result.locator("details")).to_have_count(10)
    expect(result).to_contain_text("本次金币 +20")
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.locator("[data-level-id='process-tower']")).to_have_attribute("data-state", "completed")

    archive = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert archive["coins"] == coins_before + 40
    for level_id in NEW_SOURCES:
        best = archive["levels"][level_id]["best"]
        assert best["correct"] == 0
        assert best["stars"] == 1
        assert best["perfect"] is False
        assert best["attempts"] == 1
        assert len(archive["levels"][level_id]["settledAttempts"]) == 1
        assert archive["levels"][level_id]["draft"] is None


def test_boot_gate_intel_preserves_boot_flow_images_tables_and_safe_html(
    game_page: Page,
    game_url: str,
) -> None:
    """05 章的 BIOS/UEFI 图片、品牌快捷键表格、Rufus 步骤与外部链接按部署前缀解析，reveal 注释与样式不进入界面。"""
    seed_completed_mainline(game_page, game_url, PREDECESSORS)
    enter_intel(game_page, "引导之门")
    expect(game_page.get_by_role("heading", name="Windows 安装", exact=True)).to_be_visible()
    card = game_page.locator(".zg-intel-card")

    advance_system_heading(game_page, "引导程序")
    expect(card).to_contain_text("BIOS (Basic Input/Output System)")
    expect(card).to_contain_text("UEFI (Unified Extensible Firmware Interface)")
    bios_link = game_page.get_by_role("link", name="BIOS", exact=True)
    assert bios_link.get_attribute("href").startswith("https://zh.wikipedia.org/wiki/BIOS")
    assert bios_link.get_attribute("target") == "_blank"
    assert card.locator("style, script, [onclick], [style]").count() == 0

    advance_system_heading(game_page, "BIOS (Legacy) 启动程序")
    boot_image = game_page.get_by_role("img", name="启动过程", exact=True)
    assert boot_image.get_attribute("src").endswith("/courses-wiki/img/boot-process.jpg")
    assert boot_image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "UEFI 启动程序")
    uefi_image = game_page.get_by_role("img", name="启动过程", exact=True)
    assert uefi_image.get_attribute("src").endswith("/courses-wiki/img/uefi-process.jpg")
    assert uefi_image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "UEFI 的好处")
    expect(game_page.get_by_role("list")).to_contain_text("Secure Boot")
    expect(game_page.get_by_role("list")).to_contain_text("启动速度更快")

    advance_system_heading(game_page, "启动类型")
    post_image = game_page.get_by_role("img", name="POST Screen", exact=True)
    assert post_image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0
    expect(game_page.get_by_role("columnheader", name="启动菜单", exact=True)).to_be_visible()
    expect(game_page.get_by_role("cell", name="F12", exact=True)).to_have_count(2)
    expect(game_page.get_by_role("cell", name="ESC / F9", exact=True)).to_be_visible()

    advance_system_heading(game_page, "BIOS 与 UEFI")
    expect(game_page.get_by_role("img", name="BIOS", exact=True)).to_be_visible()
    expect(game_page.get_by_role("img", name="UEFI", exact=True)).to_be_visible()

    advance_system_heading(game_page, "判断引导方式")
    judge_image = game_page.get_by_role("img", name="判断", exact=True)
    assert judge_image.get_attribute("src").endswith("/courses-wiki/img/dellbios.png")

    advance_system_heading(game_page, "磁盘分区类型")
    expect(game_page.get_by_role("list")).to_contain_text("最多支持 128 个分区")

    advance_system_heading(game_page, "启动程序与磁盘分区类型")
    expect(game_page.get_by_role("list")).to_contain_text("UEFI 与 GPT 对应，但也兼容 MBR")
    warning = game_page.get_by_text("注意：新版本的 Windows 10 仅支持 UEFI 启动与 GPT 分区。", exact=True)
    assert warning.evaluate("node => node.tagName") == "STRONG"
    assert warning.get_attribute("style") is None

    advance_system_heading(game_page, "检查分区类型")
    check_image = game_page.get_by_role("img", name="检查分区类型", exact=True)
    assert check_image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "所需材料")
    rufus_link = game_page.get_by_role("link", name="Rufus", exact=True)
    assert rufus_link.get_attribute("href") == "https://rufus.ie/"
    assert rufus_link.get_attribute("rel").find("noopener") >= 0
    expect(game_page.get_by_role("list")).to_contain_text("8G 以上")

    advance_system_heading(game_page, "操作步骤")
    steps = game_page.get_by_role("list").locator("li")
    assert steps.count() == 5
    expect(steps.nth(0)).to_contain_text("资料会被抹除")
    expect(steps.nth(1)).to_contain_text("管理员权限运行 Rufus")
    expect(steps.nth(3)).to_contain_text("GPT+UEFI")
    rufus_image = game_page.get_by_role("img", name="Rufus", exact=True)
    assert rufus_image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "U 盘启动")
    expect(game_page.get_by_role("list")).to_contain_text("关闭安全启动")
    expect(game_page.get_by_role("list")).to_contain_text("选择 U 盘上的启动项")


def test_process_tower_intel_keeps_commands_as_text_and_procmon_action_shows_missing_attachment(
    game_page: Page,
    game_url: str,
) -> None:
    """06 章的 net 命令与 tasklist 输出只作为文本呈现；ProcMon 作业进入行动须知，本地缺失附件显示信号缺失而非伪造下载。"""
    game_page.route("**/courses-wiki/aissop/windows-components/homework.exe", lambda route: route.abort())
    seed_completed_mainline(game_page, game_url, PREDECESSORS + ("boot-gate",))
    enter_intel(game_page, "进程高塔")
    expect(game_page.get_by_role("heading", name="Windows 组件", exact=True)).to_be_visible()
    card = game_page.locator(".zg-intel-card")

    advance_system_heading(game_page, "Windows 内置用户帐号")
    administrator = game_page.get_by_text("Administrator", exact=True).first
    assert administrator.evaluate("node => node.tagName") == "STRONG"
    assert administrator.get_attribute("style") is None
    expect(card).to_contain_text("默认禁用")

    advance_system_heading(game_page, "用户组")
    for group in ("Administrators", "Power Users", "Users", "Guests", "Everyone", "SYSTEM"):
        expect(game_page.get_by_role("list")).to_contain_text(group)

    advance_system_heading(game_page, "操作用户命令")
    expect(game_page.locator("pre code")).to_contain_text("net user <username> <password> /add")
    assert card.locator("username, password").count() == 0

    advance_system_heading(game_page, "操作用户组命令")
    expect(game_page.locator("pre code")).to_contain_text("net localgroup <groupname> <username> /add")
    assert card.locator("groupname").count() == 0

    advance_system_heading(game_page, "使用命令行 tasklist")
    tasklist_code = game_page.locator("pre code")
    expect(tasklist_code).to_contain_text("System Idle Process")
    expect(tasklist_code).to_contain_text("Procmon.exe")
    expect(tasklist_code).to_contain_text("explorer.exe")

    advance_system_heading(game_page, "进程")
    expect(game_page.get_by_role("list")).to_contain_text("“可执行程序”是静态的文件")
    expect(game_page.get_by_role("list")).to_contain_text("“进程”则是操作系统加载可执行程序后管理的对象")

    advance_system_heading(game_page, "线程")
    expect(game_page.get_by_role("list")).to_contain_text("TID")
    expect(game_page.get_by_role("list")).to_contain_text("指令执行最小调度单位")

    advance_system_heading(game_page, "常见进程简介")
    for process in ("Lsass", "Svchost", "Winlogon", "Explorer"):
        expect(game_page.get_by_role("list")).to_contain_text(process)

    advance_system_heading(game_page, "Process Explorer")
    explorer_image = game_page.get_by_role("img", name="PE", exact=True)
    assert explorer_image.get_attribute("src").endswith("/courses-wiki/img/procexp.png")
    assert explorer_image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "Process Monitor")
    monitor_image = game_page.get_by_role("img", name="PM", exact=True)
    assert monitor_image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "行动须知 · 作业② 进程行为观察")
    action_card = game_page.locator(".zg-intel-card")
    expect(action_card).to_contain_text("使用 Process Monitor 观察 homework.exe 的文件操作过程，找到对应的 jpg 文件")
    expect(action_card).to_contain_text("使用 Markdown 撰写实验报告")
    expect(game_page.get_by_role("note", name="行动安全边界", exact=True)).to_contain_text("不会运行 homework.exe")

    ftp_links = game_page.get_by_role("link", name="校内 FTP 下载", exact=True)
    assert ftp_links.count() == 2
    assert ftp_links.nth(0).get_attribute("href") == "http://202.205.24.235/ftp/softwares/ProcessMonitor.zip"
    assert ftp_links.nth(1).get_attribute("href") == "http://202.205.24.235/ftp/homework/homework.exe"
    official = game_page.get_by_role("link", name="官网下载", exact=True)
    assert official.get_attribute("href") == "https://download.sysinternals.com/files/ProcessMonitor.zip"
    assert official.get_attribute("target") == "_blank"

    local_attachment = game_page.get_by_role("link", name="当前站点下载", exact=True)
    assert local_attachment.get_attribute("href").endswith("/courses-wiki/aissop/windows-components/homework.exe")
    expect(game_page.get_by_text("信号缺失 · 当前资源不可用", exact=True)).to_be_visible()
    expect(game_page.get_by_text("资源信号可用", exact=True)).to_have_count(0)
    assert action_card.locator("a[download], iframe, script, form, button").count() == 0
    expect(game_page.get_by_role("button", name="下一页", exact=True)).to_be_disabled()
    expect(game_page.get_by_role("button", name="上一页", exact=True)).to_be_enabled()


def test_new_intel_completion_records_content_ids_and_pays_once_per_level(
    game_page: Page,
    game_url: str,
) -> None:
    """两处情报站各自以内容派生 ID 记录浏览；首通各 +20 金币且刷新后不重复发放。"""
    seed_completed_mainline(game_page, game_url, PREDECESSORS + ("boot-gate",))
    coins_before = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).coins")

    expected_prefixes = {"引导之门": "boot-gate-intel-", "进程高塔": "tower-intel-"}
    for name, prefix in expected_prefixes.items():
        enter_intel(game_page, name)
        complete_button = game_page.get_by_role("button", name="完成破译", exact=True)
        expect(complete_button).to_be_disabled()
        first_archive = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
        assert first_archive["coins"] == coins_before
        visited_first = first_archive["levels"]["boot-gate" if name == "引导之门" else "process-tower"]["intel"]["visited"]
        assert len(visited_first) == 1 and visited_first[0].startswith(prefix)

        iter_all_intel_pages(game_page)
        expect(complete_button).to_be_enabled()
        complete_button.click()
        expect(game_page.get_by_text("破译完成，档案已更新。", exact=True)).to_be_visible()
        expect(game_page.get_by_text("情报首通 +20 金币", exact=True)).to_be_visible()
        coins_before += 20
        game_page.get_by_role("button", name="返回地图", exact=True).click()

    completed = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert completed["coins"] == coins_before
    for level_id, prefix in (("boot-gate", "boot-gate-"), ("process-tower", "tower-")):
        intel = completed["levels"][level_id]["intel"]
        assert intel["completed"] is True
        assert intel["rewardClaimed"] is True
        assert len(intel["visited"]) == len(set(intel["visited"]))
        assert all(page_id.startswith(prefix) for page_id in intel["visited"])
        assert all(re.match(r"^[a-z0-9-]+$", page_id) for page_id in intel["visited"])
        assert any(page_id.startswith(prefix + "intel-") for page_id in intel["visited"])
    # 进程高塔的行动须知页也是内容派生 ID，并与正文页不同；引导之门原章节没有作业标题，不生成行动须知。
    assert any(page_id.startswith("tower-action-") for page_id in completed["levels"]["process-tower"]["intel"]["visited"])
    assert not any(page_id.startswith("boot-gate-action-") for page_id in completed["levels"]["boot-gate"]["intel"]["visited"])
    assert completed["levels"]["mirror-isle"]["intel"]["completed"] is False

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    for name in ("引导之门", "进程高塔"):
        enter_intel(game_page, name)
        expect(game_page.get_by_role("button", name="已完成破译", exact=True)).to_be_disabled()
        game_page.get_by_role("button", name="返回地图", exact=True).click()
    reloaded = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert reloaded["coins"] == coins_before
    for level_id in ("boot-gate", "process-tower"):
        assert reloaded["levels"][level_id]["intel"]["visited"] == completed["levels"][level_id]["intel"]["visited"]


ALL_NODES = PREDECESSORS + ("boot-gate", "process-tower", "automation-workshop")


def assert_detail_panel_does_not_cover(page: Page, level_id: str, label: str) -> None:
    """节点详情面板（含裂隙入口后更高）不得盖住被选中的节点本身。"""
    node_box = page.locator(f"[data-level-id='{level_id}']").bounding_box()
    detail_box = page.get_by_role("complementary", name="节点详情", exact=True).bounding_box()
    assert node_box and detail_box
    overlaps = not (
        node_box["x"] + node_box["width"] <= detail_box["x"]
        or detail_box["x"] + detail_box["width"] <= node_box["x"]
        or node_box["y"] + node_box["height"] <= detail_box["y"]
        or detail_box["y"] + detail_box["height"] <= node_box["y"]
    )
    assert not overlaps, f"节点详情面板盖住了 {level_id}（{label}）"


def test_new_node_visuals_fit_desktop_and_survive_svg_and_narrow_layouts(
    game_page: Page,
    game_url: str,
) -> None:
    """两处新节点拥有独立视觉；桌面完整露出，SVG 与窄屏仍保留等价节点导航。"""
    open_fresh_map(game_page, game_url)
    backgrounds = [
        game_page.locator(f"[data-level-id='{level_id}']").evaluate(
            "node => getComputedStyle(node).backgroundImage"
        )
        for level_id in PREDECESSORS + ("boot-gate", "process-tower")
    ]
    assert len(set(backgrounds)) == 8
    markers = [
        game_page.locator(f"[data-level-id='{level_id}'] .zg-node-marker").inner_text()
        for level_id in ("boot-gate", "process-tower")
    ]
    assert markers == ["05", "06"]

    # 锁定态：九处节点在两种桌面视口都完整露出，且选中后不被详情面板遮挡。
    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        for level_id in ALL_NODES:
            node = game_page.locator(f"[data-level-id='{level_id}']")
            node.click()
            expect(node).to_be_visible()
            box = node.bounding_box()
            assert box is not None
            assert box["x"] >= 0 and box["y"] >= 0
            assert box["x"] + box["width"] <= width
            assert box["y"] + box["height"] <= height
            assert_detail_panel_does_not_cover(game_page, level_id, f"锁定态 {width}×{height}")

    # 解锁态面板更高（含情报站、试炼与裂隙入口三枚按钮），同样不得遮挡新节点。
    seed_completed_mainline(game_page, game_url, PREDECESSORS + ("boot-gate",))
    game_page.set_viewport_size({"width": 1920, "height": 1080})
    for level_id in ("boot-gate", "process-tower"):
        game_page.locator(f"[data-level-id='{level_id}']").click()
        expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_contain_text(
            "进入裂隙模式" if level_id == "boot-gate" else "裂隙模式（完成普通试炼后开放）"
        )
        assert_detail_panel_does_not_cover(game_page, level_id, "解锁态 1920×1080")
    # 地图上的历史最高一行在锁定态不出现，解锁后不得被顶排节点盖住。
    best_line = game_page.locator(".zg-map-best")
    expect(best_line).to_contain_text("历史最高")
    best_box = best_line.bounding_box()
    for level_id in ("terminal-rift", "zero-gate", "core-district"):
        node_box = game_page.locator(f"[data-level-id='{level_id}']").bounding_box()
        assert node_box["y"] >= best_box["y"] + best_box["height"], f"{level_id} 盖住了历史最高一行"
    # 已完成节点的详情更长（补星记录 + 加星卡 + 裂隙入口），仍须留在地图区域内，不遮挡顶栏按钮。
    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        game_page.locator("[data-level-id='terminal-rift']").click()
        expect(game_page.get_by_role("button", name=re.compile("使用加星卡"), exact=False)).to_be_attached()
        field_box = game_page.locator(".zg-map-field").bounding_box()
        panel_box = game_page.get_by_role("complementary", name="节点详情", exact=True).bounding_box()
        assert panel_box["y"] >= field_box["y"], f"详情面板越出地图区域（{width}×{height}）"
        menu_button = game_page.get_by_role("button", name="返回主菜单", exact=True)
        menu_box = menu_button.bounding_box()
        overlaps_panel = not (
            menu_box["x"] + menu_box["width"] <= panel_box["x"]
            or panel_box["x"] + panel_box["width"] <= menu_box["x"]
            or menu_box["y"] + menu_box["height"] <= panel_box["y"]
            or panel_box["y"] + panel_box["height"] <= menu_box["y"]
        )
        assert not overlaps_panel, f"详情面板盖住了顶栏按钮（{width}×{height}）"
    game_page.set_viewport_size({"width": 1920, "height": 1080})
    game_page.locator("[data-level-id='process-tower']").click()
    game_page.screenshot(path="test-results/t09-system-map-1920.png", full_page=True)

    game_page.evaluate("localStorage.clear()")
    game_page.set_viewport_size({"width": 1366, "height": 768})
    game_page.add_init_script(
        """
        const originalGetContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          if (String(type).includes('webgl')) return null;
          return originalGetContext.call(this, type, ...args);
        };
        """
    )
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(game_page.get_by_role("img", name="浮空大陆矢量地图", exact=True)).to_be_visible()
    for level_id in ("boot-gate", "process-tower"):
        expect(game_page.locator(f"[data-level-id='{level_id}']")).to_be_visible()
    game_page.get_by_role("button", name="引导之门", exact=True).click()
    expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_contain_text(
        "完成镜像浮岛试炼后开放"
    )
    for level_id in ("boot-gate", "process-tower", "pipeline-foundry"):
        game_page.locator(f"[data-level-id='{level_id}']").click()
        assert_detail_panel_does_not_cover(game_page, level_id, "SVG 1366×768")
    game_page.locator("[data-level-id='boot-gate']").click()
    game_page.screenshot(path="test-results/t09-system-svg-1366.png", full_page=True)

    game_page.set_viewport_size({"width": 390, "height": 844})
    tower = game_page.get_by_role("button", name="进程高塔", exact=True)
    tower.scroll_into_view_if_needed()
    expect(tower).to_be_visible()
    tower.focus()
    expect(tower).to_be_focused()
    box = tower.bounding_box()
    assert box is not None and box["x"] >= 0 and box["x"] + box["width"] <= 390
    tower.click()
    expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_contain_text(
        "完成引导之门试炼后开放"
    )
    game_page.screenshot(path="test-results/t09-system-map-narrow.png", full_page=True)


def test_new_level_drafts_and_intel_fields_survive_archive_roundtrip(
    game_page: Page,
    game_url: str,
) -> None:
    """两关草稿可恢复并导出导入；新关卡情报字段独立保留，导入不重复发放金币。"""
    seed_completed_mainline(game_page, game_url, PREDECESSORS + ("boot-gate",))
    archive = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    archive["levels"]["boot-gate"]["intel"] = {
        "visited": ["boot-gate-intel-sample"],
        "completed": True,
        "rewardClaimed": True,
    }
    archive["coins"] = 135
    game_page.evaluate(
        "archive => localStorage.setItem('zhiyu-watch:archive:v1', JSON.stringify(archive))",
        archive,
    )
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()

    saved: dict[str, tuple[str, str]] = {}
    for name, level_id in (("引导之门", "boot-gate"), ("进程高塔", "process-tower")):
        game_page.get_by_role("button", name=name, exact=True).click()
        game_page.get_by_role("button", name="开始试炼", exact=True).click()
        answers, _ = new_answer_key(level_id)
        choose_wrong_answer(game_page, answers)
        saved[level_id] = (
            current_question(game_page),
            game_page.get_by_role("radio", checked=True).get_attribute("aria-label"),
        )
        game_page.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    tower_row = game_page.locator("[data-archive-level='process-tower']")
    expect(tower_row).to_contain_text("进程高塔")
    expect(tower_row).to_contain_text("尚未建立试炼记录")
    expect(tower_row).to_contain_text("试炼草稿待续")
    boot_row = game_page.locator("[data-archive-level='boot-gate']")
    expect(boot_row).to_contain_text("情报已破译")
    expect(boot_row).to_contain_text("试炼草稿待续")

    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    exported_bytes = Path(download_info.value.path()).read_bytes()
    exported = json.loads(exported_bytes)
    assert exported["levels"]["boot-gate"]["draft"] is not None
    assert exported["levels"]["process-tower"]["draft"] is not None
    assert exported["levels"]["boot-gate"]["intel"]["completed"] is True
    assert exported["levels"]["process-tower"]["intel"]["completed"] is False

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({"name": "t09-boot-tower.json", "mimeType": "application/json", "buffer": exported_bytes})
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()

    # 最后停留的节点是进程高塔，继续远征应直接恢复其草稿。
    expect(game_page.get_by_role("region", name="进程高塔试炼", exact=True)).to_be_visible()
    question, checked = saved["process-tower"]
    assert current_question(game_page) == question
    expect(game_page.get_by_role("radio", name=checked, exact=True)).to_be_checked()
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="引导之门", exact=True).click()
    game_page.get_by_role("button", name="继续试炼", exact=True).click()
    question, checked = saved["boot-gate"]
    assert current_question(game_page) == question
    expect(game_page.get_by_role("radio", name=checked, exact=True)).to_be_checked()

    restored = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert restored["coins"] == 135
    assert restored["levels"]["boot-gate"]["intel"] == exported["levels"]["boot-gate"]["intel"]
    assert restored["levels"]["process-tower"]["intel"]["completed"] is False


GAME_ROOT_MARKUP = (
    '<div class="zg-frame" data-game-frame>'
    '<div class="zg-stage" data-game-stage>'
    '<div class="zg-screen-host" data-game-screen></div>'
    "</div>"
    "</div>"
    '<div data-game-modal></div>'
)


def instant_document_event(page: Page, game_present: bool) -> None:
    """复现 Material 即时导航对游戏的影响：内容区被替换后 document$ 发出通知。

    测试服务使用随机端口，Material 的 sitemap 匹配不会接管点击，因此直接驱动同一个
    document$ 可观察对象；发出的文档是与页面脱离的副本，Material 自身组件不会受影响。
    """
    page.evaluate(
        """({ markup, gamePresent }) => {
          const old = document.querySelector('[data-aissop-game]');
          if (old) {
            window.__t09GameSlot = document.createComment('t09-game-slot');
            old.parentNode.insertBefore(window.__t09GameSlot, old);
            old.remove();
          }
          if (gamePresent) {
            const root = document.createElement('div');
            root.className = 'zg-root';
            root.setAttribute('data-aissop-game', '');
            root.innerHTML = markup;
            window.__t09GameSlot.replaceWith(root);
            window.__t09GameSlot = null;
          }
          window.document$.next(document.implementation.createHTMLDocument('即时导航'));
        }""",
        {"markup": GAME_ROOT_MARKUP, "gamePresent": game_present},
    )


def test_instant_navigation_reentry_does_not_stack_games(game_page: Page, game_url: str) -> None:
    """模拟即时导航离开再回到课程主页：旧实例被销毁，新实例只有一个地图、一套节点。"""
    open_fresh_map(game_page, game_url)
    expect(game_page.locator("[data-aissop-game]")).to_have_count(1)
    expect(game_page.locator(".zg-map-canvas, .zg-render-host svg").first).to_be_visible()
    # 十处主线 + 自动化工坊支线；旧世界档案在全部主线完成前隐藏，因此地图上共 11 处节点。
    expect(game_page.locator(".zg-node")).to_have_count(11)

    # 即时导航离开：游戏根节点被新页面替换，旧实例必须随 document$ 通知被销毁。
    instant_document_event(game_page, game_present=False)
    expect(game_page.locator("[data-aissop-game]")).to_have_count(0)
    expect(game_page.locator(".zg-node, .zg-frame, .zg-render-host")).to_have_count(0)
    expect(game_page.locator(".zg-map-canvas")).to_have_count(0)
    assert game_page.evaluate("document.body.classList.contains('zg-active')") is False

    # 即时导航回到课程主页：游戏只初始化一次，不叠加渲染层或节点。
    instant_document_event(game_page, game_present=True)
    expect(game_page.locator("[data-aissop-game]")).to_have_count(1)
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    expect(game_page.locator(".zg-map-field")).to_have_count(1)
    expect(game_page.locator(".zg-render-host")).to_have_count(1)
    expect(game_page.locator(".zg-node")).to_have_count(11)
    expect(game_page.locator("[data-level-id='boot-gate']")).to_be_visible()
    expect(game_page.locator("[data-level-id='process-tower']")).to_be_visible()

    # 再离开一次，确认窗口级监听不会残留：Esc 与 resize 均无异常且页面不再受游戏布局影响。
    instant_document_event(game_page, game_present=False)
    expect(game_page.locator(".zg-node, .zg-frame, .zg-render-host")).to_have_count(0)
    game_page.keyboard.press("Escape")
    game_page.set_viewport_size({"width": 1920, "height": 1080})
    assert game_page.evaluate("document.body.classList.contains('zg-active')") is False
    expect(game_page.locator(".zg-frame")).to_have_count(0)


@pytest.mark.parametrize("target_name", ["引导之门", "进程高塔"])
def test_new_chapters_have_no_unexpected_broken_resources(
    game_page: Page,
    game_url: str,
    game_server: str,
    target_name: str,
) -> None:
    """逐页加载 05/06 正文资源；同源 4xx/5xx 与失败请求均为 0，本地 LFS 幽灵附件的 404 只允许降级。"""
    broken: list[str] = []
    expected_missing_lfs = f"{game_server}aissop/windows-components/homework.exe"

    def on_response(response) -> None:
        if response.url == expected_missing_lfs and response.status == 404:
            return
        if response.url.startswith(game_server) and response.status >= 400:
            broken.append(f"{response.status} {response.url}")

    def on_request_failed(request) -> None:
        if request.url.startswith(game_server):
            broken.append(f"FAILED {request.url} {request.failure}")

    game_page.on("response", on_response)
    game_page.on("requestfailed", on_request_failed)
    seed_completed_mainline(game_page, game_url, PREDECESSORS + ("boot-gate",))
    enter_intel(game_page, target_name)
    for _ in range(80):
        images = game_page.locator(".zg-intel-card img")
        for index in range(images.count()):
            image = images.nth(index)
            image.scroll_into_view_if_needed()
            assert image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0
        next_button = game_page.get_by_role("button", name="下一页", exact=True)
        if next_button.is_disabled():
            break
        next_button.click()
    else:
        raise AssertionError("情报页数量异常")
    assert broken == []
