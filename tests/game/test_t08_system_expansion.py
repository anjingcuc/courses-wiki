"""T08：管线铸厂、自动化工坊与镜像浮岛的构建后浏览器验收。"""

from __future__ import annotations

from playwright.sync_api import Page, expect
import json
from pathlib import Path
import pytest
import re

from test_t07_dawn_expansion import (
    answer_key as dawn_answer_key,
    choose_wrong_answer,
    complete_with_one_star,
    open_fresh_map,
)


pytestmark = pytest.mark.game


def test_system_nodes_have_stable_mainline_and_side_identities(game_page: Page, game_url: str) -> None:
    """第三章与第四章进入主线；实践支线有独立类型，且不在主线前驱链中。"""
    open_fresh_map(game_page, game_url)

    expected = (
        ("pipeline-foundry", "管线铸厂"),
        ("automation-workshop", "自动化工坊"),
        ("mirror-isle", "镜像浮岛"),
    )
    for level_id, name in expected:
        node = game_page.locator(f"[data-level-id='{level_id}']")
        expect(node).to_be_visible()
        expect(node).to_have_attribute("data-state", "locked")
        expect(game_page.get_by_role("button", name=name, exact=True)).to_be_visible()

    game_page.get_by_role("button", name="管线铸厂", exact=True).click()
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details).to_contain_text("第 03 章 · Shell 与脚本")
    expect(details).to_contain_text("完成数据维修带试炼后开放")

    game_page.get_by_role("button", name="自动化工坊", exact=True).click()
    expect(details).to_contain_text("第 03 章实践 · 自动化与脚本")
    expect(details).to_contain_text("完成管线铸厂试炼后开放")
    expect(details).to_contain_text("支线不影响镜像浮岛主线")

    game_page.get_by_role("button", name="镜像浮岛", exact=True).click()
    expect(details).to_contain_text("第 04 章 · 虚拟机")
    expect(details).to_contain_text("完成管线铸厂试炼后开放")

    metadata = game_page.evaluate(
        """() => ({
          mainline: ZhiyuCampaign.order.slice(),
          pipeline: ZhiyuCampaign.get('pipeline-foundry').kind,
          workshop: ZhiyuCampaign.get('automation-workshop').kind,
          mirrorPrevious: ZhiyuCampaign.previous('mirror-isle'),
          workshopPrevious: ZhiyuCampaign.previous('automation-workshop'),
          mainlineKinds: ZhiyuCampaign.order.map(levelId => ZhiyuCampaign.get(levelId).kind)
        })"""
    )
    # 第三章与第四章固定占据主线的第 5、6 位；后续章节可在其后继续扩展主线。
    assert metadata["mainline"][4:6] == ["pipeline-foundry", "mirror-isle"]
    assert "automation-workshop" not in metadata["mainline"]
    assert metadata["pipeline"] == "mainline"
    assert metadata["workshop"] == "side"
    assert metadata["mirrorPrevious"] == "pipeline-foundry"
    assert metadata["workshopPrevious"] is None
    assert metadata["mainlineKinds"] == ["mainline"] * len(metadata["mainline"])


SYSTEM_SOURCES = {
    "pipeline-foundry": ("shell", "pipeline-foundry.supplement.json", "shell-original-"),
    "automation-workshop": ("cmd-scripts", "automation-workshop.supplement.json", "cmd-original-"),
    "mirror-isle": ("virtualbox", "mirror-isle.supplement.json", "virtualbox-original-"),
}


def system_answer_key(level_id: str) -> tuple[dict[str, str], set[str]]:
    """三关答案均来自原小测与独立补充题库，不在测试里另写答案。"""
    chapter, supplement_name, _ = SYSTEM_SOURCES[level_id]
    root = Path(__file__).resolve().parents[2]
    chapter_html = (root / "site" / "aissop" / chapter / "index.html").read_text(encoding="utf-8")
    match = re.search(
        r'<script type="application/json" class="quiz-data">(.*?)</script>',
        chapter_html,
        flags=re.DOTALL,
    )
    assert match is not None
    original = json.loads(match.group(1))["questions"]
    supplement = json.loads(
        (root / "docs" / "aissop" / "game" / supplement_name).read_text(encoding="utf-8")
    )["questions"]
    answers = {question["q"]: question["opts"][question["a"]] for question in original + supplement}
    assert len(original) == 3
    assert len(supplement) == 7
    assert len(answers) == 10
    return answers, {question["id"] for question in supplement}


def complete_dawn_level(page: Page, level_id: str, name: str) -> None:
    page.get_by_role("button", name=name, exact=True).click()
    page.get_by_role("button", name="开始试炼", exact=True).click()
    answers, _, _ = dawn_answer_key(level_id)
    complete_with_one_star(page, answers)
    page.get_by_role("button", name="返回地图", exact=True).click()


def test_three_trials_merge_thirty_unique_questions_and_unlock_side_without_blocking_mainline(
    game_page: Page,
    game_url: str,
) -> None:
    """真实完成三关各 3+7 题；管线同时开放镜像与支线，支线独立完成并入账。"""
    open_fresh_map(game_page, game_url)
    for level_id, name in (
        ("terminal-rift", "终端裂谷"),
        ("zero-gate", "零号城门"),
        ("core-district", "核心街区"),
        ("data-repair", "数据维修带"),
    ):
        complete_dawn_level(game_page, level_id, name)

    game_page.get_by_role("button", name="管线铸厂", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(game_page.get_by_role("region", name="管线铸厂试炼", exact=True)).to_be_visible()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    pipeline_answers, pipeline_supplement = system_answer_key("pipeline-foundry")
    pipeline_draft = game_page.evaluate(
        "JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).levels['pipeline-foundry'].draft"
    )
    assert len(set(pipeline_draft["questionOrder"])) == 10
    assert pipeline_supplement.issubset(set(pipeline_draft["questionOrder"]))
    assert len([qid for qid in pipeline_draft["questionOrder"] if qid.startswith("shell-original-")]) == 3
    complete_with_one_star(game_page, pipeline_answers)
    expect(game_page.get_by_role("region", name="试炼结算", exact=True).locator("details")).to_have_count(10)
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    expect(game_page.locator("[data-level-id='mirror-isle']")).to_have_attribute("data-state", "available")
    expect(game_page.locator("[data-level-id='automation-workshop']")).to_have_attribute("data-state", "available")

    # 先走镜像浮岛，证明自动化工坊不是第四章的主线前置条件。
    game_page.get_by_role("button", name="镜像浮岛", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    mirror_answers, mirror_supplement = system_answer_key("mirror-isle")
    mirror_draft = game_page.evaluate(
        "JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).levels['mirror-isle'].draft"
    )
    assert mirror_supplement.issubset(set(mirror_draft["questionOrder"]))
    assert len([qid for qid in mirror_draft["questionOrder"] if qid.startswith("virtualbox-original-")]) == 3
    complete_with_one_star(game_page, mirror_answers)
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="自动化工坊", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    workshop_answers, workshop_supplement = system_answer_key("automation-workshop")
    workshop_draft = game_page.evaluate(
        "JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).levels['automation-workshop'].draft"
    )
    assert workshop_supplement.issubset(set(workshop_draft["questionOrder"]))
    assert len([qid for qid in workshop_draft["questionOrder"] if qid.startswith("cmd-original-")]) == 3
    coins_before_workshop = game_page.evaluate(
        "JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).coins"
    )
    complete_with_one_star(game_page, workshop_answers)
    expect(game_page.get_by_role("region", name="试炼结算", exact=True)).to_contain_text("本次金币 +20")

    archive = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert archive["coins"] == coins_before_workshop + 20
    for level_id in SYSTEM_SOURCES:
        best = archive["levels"][level_id]["best"]
        assert best["correct"] == 0
        assert best["stars"] == 1
        assert best["attempts"] == 1
        assert len(archive["levels"][level_id]["settledAttempts"]) == 1


def enter_pipeline_intel(page: Page, game_url: str) -> None:
    open_fresh_map(page, game_url)
    for level_id, name in (
        ("terminal-rift", "终端裂谷"),
        ("zero-gate", "零号城门"),
        ("core-district", "核心街区"),
        ("data-repair", "数据维修带"),
    ):
        complete_dawn_level(page, level_id, name)
    page.get_by_role("button", name="管线铸厂", exact=True).click()
    page.get_by_role("button", name="进入情报站", exact=True).click()
    expect(page.get_by_role("region", name="管线铸厂情报站", exact=True)).to_be_visible()
    expect(page.get_by_role("heading", name="Shell 与脚本", exact=True)).to_be_visible()


def advance_system_heading(page: Page, heading: str) -> None:
    for _ in range(100):
        target = page.get_by_role("heading", name=heading, exact=True)
        if target.count() and target.first.is_visible():
            return
        next_button = page.get_by_role("button", name="下一页", exact=True)
        if next_button.is_disabled():
            break
        next_button.click()
    raise AssertionError(f"未在情报页中找到标题：{heading}")


def test_system_intel_preserves_code_tables_resources_and_action_notices(
    game_page: Page,
    game_url: str,
) -> None:
    """复杂代码只作为文本呈现，原始截屏邮件作业进入行动须知且不会触发真实服务。"""
    enter_pipeline_intel(game_page, game_url)

    advance_system_heading(game_page, "标准流")
    expect(game_page.locator(".zg-intel-card")).to_contain_text("stdin")
    expect(game_page.locator(".zg-intel-card")).to_contain_text("stdout")
    expect(game_page.locator(".zg-intel-card")).to_contain_text("stderr")

    advance_system_heading(game_page, "重定向")
    expect(game_page.get_by_role("table")).to_be_visible()
    expect(game_page.get_by_role("cell", name=">", exact=True)).to_be_visible()
    expect(game_page.locator(".zg-intel-card")).to_contain_text("2>&1")

    advance_system_heading(game_page, "管道")
    pipeline_code = game_page.locator("pre code")
    expect(pipeline_code).to_contain_text("dir -Name | grep <keyword> | Select-Object -ExpandProperty Line | rm")
    assert game_page.locator(".zg-intel-card keyword").count() == 0

    advance_system_heading(game_page, "行动须知 · 脚本实例：定时截屏并发送邮件")
    action_card = game_page.locator(".zg-intel-card")
    action_code = "\n".join(action_card.locator("pre code").all_inner_texts())
    assert '[Reflection.Assembly]::LoadWithPartialName("System.Drawing")' in action_code
    assert "$graphics.CopyFromScreen" in action_code
    assert "$smtp.EnableSSL = $true" in action_code
    assert "param ($UserName, $Password, $Mail)" in action_code
    expect(action_card).to_contain_text("练习")
    expect(game_page.get_by_role("note", name="行动安全边界", exact=True)).to_contain_text(
        "不会执行 Shell、截屏或邮件发送"
    )
    relative = game_page.get_by_role("link", name="自动化与脚本", exact=True)
    assert relative.get_attribute("href").endswith("/courses-wiki/aissop/cmd-scripts/")
    assert action_card.locator("iframe, script, form").count() == 0

    # 完成第三章后进入支线，核验原批处理表格与作业全文。
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="管线铸厂", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    pipeline_answers, _ = system_answer_key("pipeline-foundry")
    complete_with_one_star(game_page, pipeline_answers)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="自动化工坊", exact=True).click()
    game_page.get_by_role("button", name="进入情报站", exact=True).click()

    advance_system_heading(game_page, "内部命令的帮助文档")
    help_image = game_page.get_by_role("img", name="CMD帮助", exact=True)
    assert "/courses-wiki/img/cmd_help.png" in help_image.get_attribute("src")
    assert help_image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "批处理中的符号")
    expect(game_page.get_by_role("cell", name="||", exact=True)).to_be_visible()
    game_page.get_by_role("button", name="下一页", exact=True).click()
    expect(game_page.get_by_role("heading", name="批处理中的符号", exact=True)).to_be_visible()
    expect(game_page.get_by_role("cell", name="|", exact=True)).to_be_visible()
    expect(game_page.get_by_role("cell", name="<", exact=True)).to_be_visible()
    expect(game_page.get_by_role("cell", name=">", exact=True)).to_be_visible()

    advance_system_heading(game_page, "行动须知 · 作业① 自动化脚本")
    workshop_action = game_page.locator(".zg-intel-card")
    expect(workshop_action).to_contain_text("编写一个自动截屏并发邮件的批处理脚本")
    expect(workshop_action).to_contain_text("注意用参数传递账号信息，不要把密码写进脚本")
    expect(game_page.get_by_role("link", name="作业链接", exact=True)).to_be_visible()
    expect(game_page.get_by_role("note", name="行动安全边界", exact=True)).to_contain_text(
        "不会执行 Shell、截屏或邮件发送"
    )
    assert workshop_action.locator("iframe, script, form").count() == 0

    # 第四章仍保留原网络表格与共享文件夹命令。
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="镜像浮岛", exact=True).click()
    game_page.get_by_role("button", name="进入情报站", exact=True).click()
    advance_system_heading(game_page, "虚拟网络")
    expect(game_page.get_by_role("table")).to_be_visible()
    expect(game_page.get_by_role("columnheader", name="Host-Only", exact=True)).to_be_visible()
    expect(game_page.get_by_role("cell", name="其他主机->客机", exact=True)).to_be_visible()
    advance_system_heading(game_page, "共享文件夹")
    expect(game_page.locator(".zg-intel-card")).to_contain_text("\\\\vboxsvr\\share_name")
    expect(game_page.locator("pre code")).to_contain_text("sudo mount -t vboxsf share_name /mnt/share")


def test_archive_displays_independent_mainline_side_and_rift_states(game_page: Page, game_url: str) -> None:
    """冒险档案按稳定 levelId 展示三关，不再把终端裂谷当成全部远征进度。"""
    open_fresh_map(game_page, game_url)
    archive = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    archive["levels"]["pipeline-foundry"] = {
        "best": {"correct": 8, "stars": 2, "perfect": False, "attempts": 2},
        "draft": None,
        "lastQuestionOrder": [],
        "settledAttempts": ["pipe-1", "pipe-2"],
        "intel": {"visited": ["pipeline-action"], "completed": True, "rewardClaimed": True},
        "rift": {"completed": True, "bestCorrect": 8},
    }
    archive["levels"]["automation-workshop"] = {
        "best": {"correct": 10, "stars": 3, "perfect": True, "attempts": 1},
        "draft": None,
        "lastQuestionOrder": [],
        "settledAttempts": ["workshop-1"],
        "intel": {"visited": [], "completed": False, "rewardClaimed": False},
        "rift": {"completed": False, "bestCorrect": 0},
    }
    archive["levels"]["mirror-isle"] = {
        "best": {"correct": 0, "stars": 0, "perfect": False, "attempts": 0},
        "draft": None,
        "lastQuestionOrder": [],
        "settledAttempts": [],
        "intel": {"visited": [], "completed": False, "rewardClaimed": False},
    }
    archive["inventory"] = {"clue": 2, "solution": {"I": 1, "II": 1, "III": 0}, "doubleCore": 0}
    game_page.evaluate(
        "archive => localStorage.setItem('zhiyu-watch:archive:v1', JSON.stringify(archive))",
        archive,
    )
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()

    pipeline = game_page.locator("[data-archive-level='pipeline-foundry']")
    expect(pipeline).to_contain_text("管线铸厂")
    expect(pipeline).to_contain_text("8 / 10")
    expect(pipeline).to_contain_text("原始 2 星")
    expect(pipeline).to_contain_text("情报已破译")
    expect(pipeline).to_contain_text("裂隙已记录")

    workshop = game_page.locator("[data-archive-level='automation-workshop']")
    expect(workshop).to_contain_text("自动化工坊")
    expect(workshop).to_contain_text("支线")
    expect(workshop).to_contain_text("10 / 10")
    expect(workshop).to_contain_text("原始 3 星")
    expect(workshop).to_contain_text("完美通关")
    expect(workshop).to_contain_text("裂隙未记录")

    mirror = game_page.locator("[data-archive-level='mirror-isle']")
    expect(mirror).to_contain_text("镜像浮岛")
    expect(mirror).to_contain_text("尚未建立试炼记录")


def test_system_visuals_fit_desktop_and_survive_svg_and_narrow_layouts(game_page: Page, game_url: str) -> None:
    """三处新节点有独立视觉；桌面完整露出，SVG 与窄屏仍保留等价节点导航。"""
    open_fresh_map(game_page, game_url)
    new_nodes = ("pipeline-foundry", "automation-workshop", "mirror-isle")
    backgrounds = [
        game_page.locator(f"[data-level-id='{level_id}']").evaluate(
            "node => getComputedStyle(node).backgroundImage"
        )
        for level_id in new_nodes
    ]
    assert len(set(backgrounds)) == 3

    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        for level_id in new_nodes:
            node = game_page.locator(f"[data-level-id='{level_id}']")
            expect(node).to_be_visible()
            box = node.bounding_box()
            assert box is not None
            assert box["x"] >= 0 and box["y"] >= 0
            assert box["x"] + box["width"] <= width
            assert box["y"] + box["height"] <= height
    game_page.screenshot(path="test-results/t08-system-map-1920.png", full_page=True)

    game_page.evaluate("localStorage.clear()")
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
    for level_id in new_nodes:
        expect(game_page.locator(f"[data-level-id='{level_id}']")).to_be_visible()
    game_page.get_by_role("button", name="自动化工坊", exact=True).click()
    expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_contain_text(
        "支线不影响镜像浮岛主线"
    )

    game_page.set_viewport_size({"width": 390, "height": 844})
    workshop = game_page.get_by_role("button", name="自动化工坊", exact=True)
    workshop.scroll_into_view_if_needed()
    expect(workshop).to_be_visible()
    workshop.focus()
    expect(workshop).to_be_focused()
    box = workshop.bounding_box()
    assert box is not None and box["x"] >= 0 and box["x"] + box["width"] <= 390
    game_page.screenshot(path="test-results/t08-system-map-narrow.png", full_page=True)


def completed_level_state(correct: int = 0) -> dict:
    return {
        "best": {
            "correct": correct,
            "stars": 1,
            "perfect": False,
            "attempts": 1,
            "unassistedCorrect": correct,
            "unassistedStars": 1,
        },
        "draft": None,
        "lastQuestionOrder": [],
        "settledAttempts": [f"settled-{correct}"],
        "intel": {"visited": [], "completed": False, "rewardClaimed": False},
    }


def test_side_draft_inventory_and_rift_fields_survive_archive_roundtrip(game_page: Page, game_url: str) -> None:
    """支线草稿可恢复，主线/支线情报与裂隙字段独立，导入不重复发放金币。"""
    open_fresh_map(game_page, game_url)
    archive = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    for index, level_id in enumerate(("terminal-rift", "zero-gate", "core-district", "data-repair", "pipeline-foundry")):
        archive["levels"][level_id] = completed_level_state(index + 1)
    archive["levels"]["pipeline-foundry"]["intel"] = {
        "visited": ["pipeline-action"],
        "completed": True,
        "rewardClaimed": True,
    }
    archive["levels"]["pipeline-foundry"]["rift"] = {"completed": True, "bestCorrect": 7}
    archive["levels"]["automation-workshop"] = completed_level_state()
    archive["levels"]["automation-workshop"]["best"] = {
        "correct": 0,
        "stars": 0,
        "perfect": False,
        "attempts": 0,
        "unassistedCorrect": 0,
        "unassistedStars": 0,
    }
    archive["levels"]["automation-workshop"]["settledAttempts"] = []
    archive["levels"]["automation-workshop"]["rift"] = {"completed": False, "bestCorrect": 0}
    archive["coins"] = 135
    archive["inventory"] = {"clue": 2, "solution": {"I": 1, "II": 1, "III": 0}, "doubleCore": 0}
    archive["doubleCorePending"] = False
    archive["levelId"] = "pipeline-foundry"
    archive["best"] = archive["levels"]["terminal-rift"]["best"]
    archive["draft"] = None
    archive["lastQuestionOrder"] = []
    archive["settledAttempts"] = archive["levels"]["terminal-rift"]["settledAttempts"]
    game_page.evaluate(
        "archive => localStorage.setItem('zhiyu-watch:archive:v1', JSON.stringify(archive))",
        archive,
    )
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.locator("[data-level-id='automation-workshop']")).to_have_attribute("data-state", "available")

    game_page.get_by_role("button", name="自动化工坊", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    answers, _ = system_answer_key("automation-workshop")
    choose_wrong_answer(game_page, answers)
    question = game_page.get_by_role("group", name="当前题目", exact=True).get_by_role("heading").inner_text()
    checked = game_page.get_by_role("radio", checked=True).get_attribute("aria-label")
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()

    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    exported_bytes = Path(download_info.value.path()).read_bytes()
    exported = json.loads(exported_bytes)
    assert exported["levels"]["automation-workshop"]["draft"] is not None
    # 归一化会补齐全部品类；导出必须保留导入的每个品类，且新增品类结构完整。
    for item, count in archive["inventory"].items():
        assert exported["inventory"][item] == count
    assert exported["inventory"]["timeChip"] == {"I": 0, "II": 0, "III": 0}
    assert exported["levels"]["pipeline-foundry"]["rift"]["completed"] is True
    assert exported["levels"]["automation-workshop"]["rift"]["completed"] is False

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({"name": "t08-side.json", "mimeType": "application/json", "buffer": exported_bytes})
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()

    expect(game_page.get_by_role("region", name="自动化工坊试炼", exact=True)).to_be_visible()
    assert game_page.get_by_role("group", name="当前题目", exact=True).get_by_role("heading").inner_text() == question
    expect(game_page.get_by_role("radio", name=checked, exact=True)).to_be_checked()
    restored = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert restored["coins"] == 135
    assert restored["levels"]["pipeline-foundry"]["intel"]["completed"] is True
    assert restored["levels"]["automation-workshop"]["intel"]["completed"] is False
    assert restored["levels"]["pipeline-foundry"]["rift"] == exported["levels"]["pipeline-foundry"]["rift"]
    assert restored["levels"]["automation-workshop"]["rift"] == exported["levels"]["automation-workshop"]["rift"]
