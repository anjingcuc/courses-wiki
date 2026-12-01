"""T10：暗潮疫区（07 恶意代码介绍）、猎手核心（08 恶意代码分析）与旧世界档案的构建后浏览器验收。"""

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
from test_t09_boot_tower_expansion import (
    enter_intel,
    iter_all_intel_pages,
    seed_completed_mainline,
)


pytestmark = pytest.mark.game


NEW_SOURCES = {
    "plague-zone": ("malware-introduction", "plague-zone.supplement.json", "malware-original-"),
    "hunter-core": ("malware-analysis", "hunter-core.supplement.json", "analysis-original-"),
}

# 暗潮深渊之前的全部主线节点；按稳定 levelId 顺序排列。
PREDECESSORS = (
    "terminal-rift",
    "zero-gate",
    "core-district",
    "data-repair",
    "pipeline-foundry",
    "mirror-isle",
    "boot-gate",
    "process-tower",
)

ALL_MAINLINE = PREDECESSORS + ("plague-zone", "hunter-core")
ALL_RATED_LEVELS = ALL_MAINLINE + ("automation-workshop",)
ARCHIVE_ID = "old-world-archive"


def abyss_answer_key(level_id: str) -> tuple[dict[str, str], set[str]]:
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


def test_abyss_nodes_and_archive_have_stable_identities_and_sequential_locks(
    game_page: Page,
    game_url: str,
) -> None:
    """两关沿用稳定 levelId 进入主线第 9、10 位；档案不在主线序列内，锁定节点说明具体前序条件。"""
    open_fresh_map(game_page, game_url)

    for level_id, name in (("plague-zone", "暗潮疫区"), ("hunter-core", "猎手核心")):
        node = game_page.locator(f"[data-level-id='{level_id}']")
        expect(node).to_be_visible()
        expect(node).to_have_attribute("data-state", "locked")
        expect(game_page.get_by_role("button", name=name, exact=True)).to_be_visible()

    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    game_page.get_by_role("button", name="暗潮疫区", exact=True).click()
    expect(details).to_contain_text("暗潮疫区")
    expect(details).to_contain_text("第 07 章 · 恶意代码介绍")
    expect(details).to_contain_text("完成进程高塔试炼后开放")
    expect(details).to_contain_text("节点锁定")
    expect(details.get_by_role("button", name="开始试炼", exact=True)).to_have_count(0)

    game_page.get_by_role("button", name="猎手核心", exact=True).click()
    expect(details).to_contain_text("猎手核心")
    expect(details).to_contain_text("第 08 章 · 恶意代码分析")
    expect(details).to_contain_text("完成暗潮疫区试炼后开放")
    expect(details).to_contain_text("节点锁定")

    metadata = game_page.evaluate(
        """() => ({
          mainline: ZhiyuCampaign.order.slice(),
          nodeOrder: ZhiyuCampaign.nodeOrder.slice(),
          plaguePrevious: ZhiyuCampaign.previous('plague-zone'),
          hunterPrevious: ZhiyuCampaign.previous('hunter-core'),
          plagueKind: ZhiyuCampaign.get('plague-zone').kind,
          hunterKind: ZhiyuCampaign.get('hunter-core').kind,
          archiveKind: ZhiyuCampaign.get('old-world-archive').kind,
          hasArchive: ZhiyuCampaign.has('old-world-archive')
        })"""
    )
    assert len(metadata["mainline"]) == 10
    assert metadata["mainline"][:8] == list(PREDECESSORS)
    assert metadata["mainline"][8:] == ["plague-zone", "hunter-core"]
    assert "plague-zone" in metadata["nodeOrder"] and "hunter-core" in metadata["nodeOrder"]
    assert metadata["plaguePrevious"] == "process-tower"
    assert metadata["hunterPrevious"] == "plague-zone"
    assert metadata["plagueKind"] == "mainline"
    assert metadata["hunterKind"] == "mainline"
    assert metadata["archiveKind"] == "archive"
    assert metadata["hasArchive"] is True
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_contain_text("十处主线节点")

def test_abyss_trials_merge_questions_unlock_archive_and_total_110(
    game_page: Page,
    game_url: str,
) -> None:
    """两关各真实完成 3 道原题 + 7 道补充题并逐关解锁；猎手核心完成后旧世界档案出现且不发金币；11 个评星关卡合计 110 道唯一题。"""
    seed_completed_mainline(game_page, game_url, PREDECESSORS)
    expect(game_page.locator("[data-level-id='plague-zone']")).to_have_attribute("data-state", "available")
    expect(game_page.locator("[data-level-id='hunter-core']")).to_have_attribute("data-state", "locked")
    expect(game_page.locator(f"[data-level-id='{ARCHIVE_ID}']")).to_have_count(0)
    expect(game_page.get_by_role("button", name="旧世界档案", exact=True)).to_have_count(0)

    coins_before = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).coins")

    for level_id, name, original_prefix in (
        ("plague-zone", "暗潮疫区", "malware-original-"),
        ("hunter-core", "猎手核心", "analysis-original-"),
    ):
        game_page.get_by_role("button", name=name, exact=True).click()
        expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_contain_text(
            "原始星级尚未建立，可直接进入试炼"
        )
        game_page.get_by_role("button", name="开始试炼", exact=True).click()
        expect(game_page.get_by_role("region", name=f"{name}试炼", exact=True)).to_be_visible()
        expect(game_page.get_by_role("status", name="试炼进度", exact=True)).to_contain_text("1 / 10")
        answers, supplement_ids = abyss_answer_key(level_id)
        draft = game_page.evaluate(
            "id => JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).levels[id].draft",
            level_id,
        )
        assert len(draft["questionOrder"]) == len(set(draft["questionOrder"])) == 10
        assert supplement_ids.issubset(set(draft["questionOrder"]))
        assert len([qid for qid in draft["questionOrder"] if qid.startswith(original_prefix)]) == 3
        complete_with_one_star(game_page, answers)
        result = game_page.get_by_role("region", name="试炼结算", exact=True)
        expect(result).to_contain_text("本次金币 +20")
        expect(result.locator("details")).to_have_count(10)
        game_page.get_by_role("button", name="返回地图", exact=True).click()
        expect(game_page.locator(f"[data-level-id='{level_id}']")).to_have_attribute("data-state", "completed")

    # 暗潮疫区完成后猎手核心开放，但旧世界档案仍隐藏；猎手核心完成后档案才出现。
    expect(game_page.locator("[data-level-id='hunter-core']")).to_have_attribute("data-state", "completed")
    archive_node = game_page.locator(f"[data-level-id='{ARCHIVE_ID}']")
    expect(archive_node).to_have_attribute("data-kind", "archive")
    expect(archive_node).to_have_attribute("data-state", "available")
    expect(game_page.locator(".zg-node")).to_have_count(12)

    archive = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert archive["coins"] == coins_before + 40
    for level_id in NEW_SOURCES:
        best = archive["levels"][level_id]["best"]
        assert best["correct"] == 0 and best["stars"] == 1 and best["attempts"] == 1
        assert archive["levels"][level_id]["draft"] is None
    assert ARCHIVE_ID not in archive["levels"]
    assert archive["legacyArchive"]["viewed"] is False

    # 11 个评星关卡（10 主线 + 1 支线）各 10 题，合计 110 道全局唯一题目；档案不在评星关卡之列。
    totals = game_page.evaluate(
        """async (ids) => {
          const all = [];
          const perLevel = {};
          for (const id of ids) {
            const questions = await ZhiyuIntel.loadQuestions(id);
            perLevel[id] = questions.length;
            questions.forEach(q => all.push(q.id));
          }
          return { perLevel, total: all.length, unique: new Set(all).size };
        }""",
        list(ALL_RATED_LEVELS),
    )
    assert all(count == 10 for count in totals["perLevel"].values())
    assert totals["total"] == 110 and totals["unique"] == 110

def assert_card_is_inert(game_page: Page) -> None:
    card = game_page.locator(".zg-intel-card")
    assert card.locator("style, script, iframe, form, [onclick], [style]").count() == 0
    assert card.evaluate("c => /<p |<span |<\\/p>|<\\/span>|&nbsp;|<!--/.test(c.innerText)") is False


def test_plague_zone_intel_preserves_lists_images_and_strips_reveal_markup(
    game_page: Page,
    game_url: str,
) -> None:
    """07 章的概念强调、三组分类列表、命名规则与四张示意图按部署前缀解析；reveal 样式与内联标签不进入界面。"""
    seed_completed_mainline(game_page, game_url, PREDECESSORS)
    enter_intel(game_page, "暗潮疫区")
    expect(game_page.get_by_role("heading", name="恶意代码", exact=True)).to_be_visible()
    card = game_page.locator(".zg-intel-card")

    advance_system_heading(game_page, "概念")
    concept = game_page.get_by_text("恶意代码：Malicious Code", exact=True)
    assert concept.evaluate("node => node.tagName") == "STRONG"
    assert concept.get_attribute("style") is None
    expect(card).to_contain_text("执行结果非用户期望且包含恶意目的")

    advance_system_heading(game_page, "高级持续性威胁（APT）")
    expect(game_page.get_by_role("list")).to_contain_text("不是一种病毒")
    expect(game_page.get_by_role("list")).to_contain_text("2010 年 伊朗核电站遭到 Stuxnet 蠕虫（震网）攻击")

    advance_system_heading(game_page, "动机分类")
    motive = game_page.get_by_role("img", name="分类", exact=True)
    assert motive.get_attribute("src").endswith("/courses-wiki/img/malicious-code.png")
    assert motive.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "植入方式分类")
    for kind in ("源码型", "嵌入型", "外壳型", "操作系统型"):
        expect(game_page.get_by_role("list")).to_contain_text(kind)

    advance_system_heading(game_page, "命名规则")
    naming = game_page.get_by_role("img", name="命名", exact=True)
    assert naming.get_attribute("src").endswith("/courses-wiki/img/malwarenaming.png")
    assert naming.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0
    expect(game_page.get_by_role("list")).to_contain_text("Type: 恶意代码类型/分类")
    expect(game_page.get_by_role("list")).to_contain_text("Family: 恶意代码家族名")
    assert_card_is_inert(game_page)

    advance_system_heading(game_page, "触发规则")
    steps = game_page.get_by_role("list").locator("li")
    assert steps.count() == 6
    expect(steps.nth(0)).to_contain_text("日期触发")
    expect(steps.nth(5)).to_contain_text("磁盘访问触发")

    advance_system_heading(game_page, "自我复制")
    social = game_page.get_by_role("img", name="社会工程学", exact=True)
    assert social.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "隐藏")
    expect(game_page.get_by_role("list")).to_contain_text("Rootkit 技术")

    advance_system_heading(game_page, "恶意代码分析方法")
    expect(card).to_contain_text("静态分析是指利用反汇编工具")
    expect(card).to_contain_text("动态分析是指在恶意代码执行的情况下")

    advance_system_heading(game_page, "行为监测法")
    expect(game_page.get_by_role("list")).to_contain_text("可发现未知病毒")
    assert_card_is_inert(game_page)
    # 07 章原章节没有综合实验，因此不生成行动须知。
    completed = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).levels['plague-zone'].intel.visited")
    assert not any(page_id.startswith("plague-action-") for page_id in completed)
    expect(game_page.get_by_role("note", name="行动安全边界", exact=True)).to_have_count(0)


def test_hunter_core_intel_keeps_registry_code_and_action_notice_carries_vm_warnings(
    game_page: Page,
    game_url: str,
    game_server: str,
) -> None:
    """08 章注册表路径只作文本呈现；完整综合实验说明与“必须在虚拟机中”警告进入行动须知，缺失可执行显示信号缺失，真实样本压缩包不接入。"""
    sample_requests: list[str] = []
    game_page.on("request", lambda request: sample_requests.append(request.url) if ".rar" in request.url.lower() else None)
    game_page.route("**/courses-wiki/aissop/malware-analysis/hrsword.exe", lambda route: route.abort())
    seed_completed_mainline(game_page, game_url, PREDECESSORS + ("plague-zone",))
    enter_intel(game_page, "猎手核心")
    expect(game_page.get_by_role("heading", name="恶意代码常见行为与检测", exact=True)).to_be_visible()
    card = game_page.locator(".zg-intel-card")

    advance_system_heading(game_page, "简介")
    expect(card).to_contain_text("注册表在windows系统的配置和控制方面扮演了一个非常关键的角色")
    assert_card_is_inert(game_page)

    advance_system_heading(game_page, "打开方式")
    regedit_code = game_page.get_by_text("regedit", exact=True)
    assert regedit_code.evaluate("node => node.tagName") == "CODE"
    assert game_page.get_by_text("UAC", exact=True).evaluate("node => node.tagName") == "CODE"
    regedit_image = game_page.get_by_role("img", name="注册表", exact=True)
    assert regedit_image.get_attribute("src").endswith("/courses-wiki/img/regedit.png")
    assert regedit_image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "五个根节点")
    for root in ("HKEY_CLASSES_ROOT", "HKEY_CURRENT_USER", "HKEY_LOCAL_MACHINE", "HKEY_USERS", "HKEY_CURRENT_CONFIG"):
        expect(game_page.get_by_role("list")).to_contain_text(root)

    advance_system_heading(game_page, "注册表-当前用户启动")
    expect(game_page.locator("pre code")).to_contain_text("HKEY_CURRENT_USER")
    expect(game_page.locator("pre code")).to_contain_text("Run")
    hcu = game_page.get_by_role("img", name="注册表自启动", exact=True)
    assert hcu.get_attribute("src").endswith("/courses-wiki/img/regedit_hcu_run.png")
    assert hcu.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "注册表-所有用户启动")
    expect(game_page.locator("pre code")).to_contain_text("HKEY_LOCAL_MACHINE")

    advance_system_heading(game_page, "注册表-AppInit_DLLs")
    expect(game_page.locator("pre code")).to_contain_text("AppInit_DLLs")
    assert_card_is_inert(game_page)

    advance_system_heading(game_page, "系统路径")
    expect(game_page.get_by_role("list")).to_contain_text("Windows / System32 / Temp")
    expect(game_page.get_by_role("list")).to_contain_text("替换或伪装成系统文件来实现自动加载")

    advance_system_heading(game_page, "PC Hunter")
    expect(game_page.get_by_role("list")).to_contain_text("采用了很多内核级的方法和手段")

    advance_system_heading(game_page, "管理文件")
    manage = game_page.get_by_role("img", name="管理文件", exact=True)
    assert manage.get_attribute("src").endswith("/courses-wiki/img/manage_files.png")
    assert manage.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_system_heading(game_page, "安全卫士时代手动分析工具")
    for tool in ("IceSword", "PowerTool", "Win64AST"):
        expect(game_page.get_by_role("list")).to_contain_text(tool)

    # 行动须知：完整综合实验说明 + 三次虚拟机警告 + 安全边界说明。
    advance_system_heading(game_page, "行动须知 · 综合实验 恶意代码分析")
    action_card = game_page.locator(".zg-intel-card")
    safety = game_page.get_by_role("note", name="行动安全边界", exact=True)
    expect(safety).to_contain_text("必须在虚拟机中进行")
    expect(safety).to_contain_text("不会下载、解压或运行任何病毒样本")
    expect(safety).to_contain_text("不会读取真实系统进程或注册表")
    warnings = game_page.get_by_text("警告：在虚拟机中进行本次实验。", exact=True)
    assert warnings.count() == 3
    for index in range(3):
        assert warnings.nth(index).evaluate("node => node.tagName") == "STRONG"
        assert warnings.nth(index).get_attribute("style") is None
    for step in (
        "下载或安装 Windows 7 或 Windows 10 虚拟机，在虚拟机中进行本次实验",
        "使用 Process Monitor 设置过滤器捕获 1.exe 的行为",
        "右键管理员权限运行 1.exe",
        "对比两次执行病毒的执行过程，观察并记录病毒在进程、注册表、文件等方面的行为",
        "管理员权限执行火绒剑",
    ):
        expect(action_card).to_contain_text(step)
    # 综合实验的三个小节以真实标题呈现，而不是把 markdown 井号当成文字。
    for section in ("文件下载", "作业要求及过程提示", "附件"):
        expect(game_page.get_by_role("heading", name=section, exact=True)).to_be_visible()
    assert action_card.evaluate("c => /^\\s*#{1,6}\\s/m.test(c.innerText)") is False

    ftp_links = game_page.get_by_role("link", name="校内 FTP 下载", exact=True)
    assert ftp_links.count() == 5
    official = game_page.get_by_role("link", name="官网下载", exact=True)
    assert official.count() == 3
    assert official.nth(0).get_attribute("href") == "https://download.sysinternals.com/files/ProcessMonitor.zip"
    assert official.nth(1).get_attribute("href") == "https://www.7-zip.org/a/7z2107-x64.exe"
    local_sword = official.nth(2)
    assert local_sword.get_attribute("href").endswith("/courses-wiki/aissop/malware-analysis/hrsword.exe")
    expect(game_page.get_by_text("信号缺失 · 当前资源不可用", exact=True)).to_be_visible()
    expect(game_page.get_by_text("资源信号可用", exact=True)).to_have_count(0)

    # 真实样本压缩包：本地与校内 FTP 两条地址都只保留文字说明，不生成链接、不显示可用，也绝不发出请求。
    blocked = game_page.get_by_text("样本附件未接入 · 游戏不提供真实恶意样本", exact=True)
    expect(blocked).to_have_count(2)
    expect(action_card).to_contain_text("病毒样本")
    expect(action_card).to_contain_text("校园网访问")
    assert action_card.locator("a[href*='.rar'], a[href*='%E8%AD%A6'], a[href*='病毒']").count() == 0
    assert action_card.locator("a[download], iframe, script, form, button").count() == 0
    assert sample_requests == []
    expect(game_page.get_by_role("button", name="下一页", exact=True)).to_be_disabled()

def test_old_world_archive_unlocks_only_after_every_mainline_and_has_no_trial(
    game_page: Page,
    game_url: str,
) -> None:
    """九处主线完成后档案仍隐藏；猎手核心完成后才出现，仅供查阅：原慕课资料完整呈现，不设试炼、不评星、不发金币，“已查阅”标记随档案导出导入。"""
    seed_completed_mainline(game_page, game_url, PREDECESSORS + ("plague-zone",))
    expect(game_page.locator(f"[data-level-id='{ARCHIVE_ID}']")).to_have_count(0)
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    archive_row = game_page.locator(f"[data-archive-level='{ARCHIVE_ID}']")
    expect(archive_row).to_contain_text("旧世界档案 · 隐藏档案")
    expect(archive_row).to_contain_text("尚未开放 · 完成全部十处主线试炼后开放")
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()

    # 完成最后一处主线（猎手核心）后档案才出现，且成为唯一最强提示目标。
    coins_before = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).coins")
    game_page.get_by_role("button", name="猎手核心", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(game_page.get_by_role("region", name="猎手核心试炼", exact=True)).to_be_visible()
    answers, _ = abyss_answer_key("hunter-core")
    complete_with_one_star(game_page, answers)

    # 卷后解析中的“虚拟机”原题可带着错题回到行动须知。
    vm_item = game_page.locator("details").filter(has_text="实验明确要求「在虚拟机中进行」的根本原因是").first
    vm_item.get_by_role("button", name=re.compile("回到相关情报：实验明确要求")).click()
    expect(game_page.get_by_role("heading", name="行动须知 · 综合实验 恶意代码分析", exact=True)).to_be_visible()
    expect(game_page.get_by_role("note", name="行动安全边界", exact=True)).to_contain_text("必须在虚拟机中进行")
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    archive_node = game_page.locator(f"[data-level-id='{ARCHIVE_ID}']")
    expect(archive_node).to_be_visible()
    expect(archive_node).to_have_attribute("data-kind", "archive")
    expect(archive_node).to_have_attribute("data-state", "available")
    expect(archive_node).to_have_class(re.compile(r"\bis-next\b"))
    expect(game_page.locator(".zg-node.is-next")).to_have_count(1)
    # 档案入口位于暗潮深渊底行：在猎手核心右侧、自动化工坊左侧，与两处深渊节点同一行。
    def left_of(level_id: str) -> float:
        return float(game_page.locator(f"[data-level-id='{level_id}']").evaluate("node => parseFloat(node.style.left)"))
    def top_of(level_id: str) -> float:
        return float(game_page.locator(f"[data-level-id='{level_id}']").evaluate("node => parseFloat(node.style.top)"))
    assert left_of("hunter-core") < left_of(ARCHIVE_ID) < left_of("automation-workshop")
    assert top_of(ARCHIVE_ID) == top_of("plague-zone") == top_of("hunter-core")
    expect(game_page.get_by_text("旧世界档案", exact=True)).to_have_count(1)

    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    archive_node.click()
    expect(details).to_contain_text("隐藏档案 · 已开放")
    expect(details).to_contain_text("旧慕课分享 · 《计算机安全与维护》慕课建设")
    expect(details).to_contain_text("档案已开放 · 不设试炼与星级")
    expect(details).to_contain_text("不设试炼、不评星、不发金币")
    expect(details.get_by_role("button", name="开始试炼", exact=True)).to_have_count(0)
    expect(details.get_by_role("button", name="继续试炼", exact=True)).to_have_count(0)
    expect(details.get_by_role("button", name=re.compile("加星卡"))).to_have_count(0)
    expect(details.get_by_role("button", name=re.compile("裂隙"))).to_have_count(0)
    expect(details.get_by_role("button", name="进入情报站", exact=True)).to_have_count(0)
    details.get_by_role("button", name="查阅旧世界档案", exact=True).click()

    archive_screen = game_page.get_by_role("region", name="旧世界档案", exact=True)
    expect(archive_screen).to_be_visible()
    expect(game_page.get_by_role("heading", name="旧世界档案 · 旧慕课分享 · 《计算机安全与维护》慕课建设", exact=True)).to_be_visible()
    expect(game_page.get_by_role("note").filter(has_text="全部主线完成后开放的旧世界档案")).to_be_visible()
    expect(game_page.get_by_role("button", name="完成破译", exact=True)).to_have_count(0)
    expect(game_page.get_by_role("button", name="前往试炼", exact=True)).to_have_count(0)
    expect(game_page.get_by_text("情报首通", exact=False)).to_have_count(0)
    expect(game_page.locator(".zg-intel-heading")).not_to_contain_text("已浏览")
    expect(game_page.get_by_role("heading", name="《计算机安全与维护》 慕课建设", exact=True)).to_be_visible()

    card = game_page.locator(".zg-intel-card")
    advance_system_heading(game_page, "让学生学会专业地使用计算机")
    expect(card).to_contain_text("MIT 课程 “计算机教育中缺失的一课”")
    missing = game_page.get_by_role("img", name="缺失一课", exact=True)
    assert missing.get_attribute("src").endswith("/courses-wiki/img/ppt-missing-semester.png")
    assert missing.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0
    mit = game_page.get_by_role("link", name="MIT 计算机教育中缺失的一课", exact=True)
    assert mit.get_attribute("href") == "https://missing-semester-cn.github.io/"
    assert mit.get_attribute("target") == "_blank"
    advance_system_heading(game_page, "让学生初步了解网络空间安全")
    expect(game_page.get_by_role("list")).to_contain_text("介绍各种网络空间安全事件的原理")

    advance_system_heading(game_page, "内容梳理")
    cms = game_page.get_by_role("img", name="课程内容组织", exact=True)
    assert cms.get_attribute("src").endswith("/courses-wiki/img/cms.png")
    assert cms.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0
    advance_system_heading(game_page, "视频分解")
    part = game_page.get_by_role("img", name="视频分集", exact=True)
    assert part.get_attribute("src").endswith("/courses-wiki/img/ppt-part.png")

    advance_system_heading(game_page, "设备软件")
    for gear in ("有线/无线麦克风", "摄像头", "手写板", "绿幕", "tightvnc", "Epic Pen / gInk", "Microsoft Whiteboard", "obs"):
        expect(card).to_contain_text(gear)
    advance_system_heading(game_page, "制作过程")
    studio = game_page.get_by_role("img", name="录制", exact=True)
    assert studio.get_attribute("src").endswith("/courses-wiki/img/ppt-studio.jpg")
    assert studio.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0
    advance_system_heading(game_page, "课外资源")
    expect(card).to_contain_text("Python123")
    advance_system_heading(game_page, "谢谢大家！")
    assert card.locator("style, script, iframe, form, [onclick], [style]").count() == 0
    assert card.evaluate("c => /<p |<span |<\\/p>|<!--/.test(c.innerText)") is False
    expect(game_page.get_by_role("button", name="下一页", exact=True)).to_be_disabled()

    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.locator(f"[data-level-id='{ARCHIVE_ID}']")).to_have_attribute("data-state", "completed")
    expect(game_page.locator(".zg-node.is-next")).to_have_count(0)
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    expect(archive_row).to_contain_text("已查阅 · 不设试炼与星级")
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()

    archive = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert archive["legacyArchive"] == {"viewed": True}
    assert ARCHIVE_ID not in archive["levels"]
    assert archive["coins"] == coins_before + 20

    # 已查阅标记随冒险档案导出导入往返；导入后档案仍可见且不再提示。
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    exported_bytes = Path(download_info.value.path()).read_bytes()
    assert json.loads(exported_bytes)["legacyArchive"] == {"viewed": True}
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({"name": "t10-archive.json", "mimeType": "application/json", "buffer": exported_bytes})
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.locator(f"[data-level-id='{ARCHIVE_ID}']")).to_have_attribute("data-state", "completed")
    expect(game_page.locator(".zg-node.is-next")).to_have_count(0)
    restored = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert restored["legacyArchive"] == {"viewed": True}
    assert ARCHIVE_ID not in restored["levels"]
    game_page.screenshot(path="test-results/t10-abyss-archive-map-1366.png", full_page=True)

    # 把“最近停留节点”改成档案再导入：回落到首节点，不生成档案关卡记录，其他进度不变。
    tampered = json.loads(exported_bytes)
    tampered["levelId"] = ARCHIVE_ID
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    picker.set_input_files({"name": "t10-archive-levelid.json", "mimeType": "application/json", "buffer": json.dumps(tampered).encode("utf-8")})
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    neutralized = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert neutralized["levelId"] == "terminal-rift"
    assert ARCHIVE_ID not in neutralized["levels"]
    assert neutralized["legacyArchive"] == {"viewed": True}
    assert neutralized["coins"] == restored["coins"]

ALL_NODES = ALL_RATED_LEVELS + (ARCHIVE_ID,)


def assert_detail_panel_does_not_cover(page: Page, level_id: str, label: str) -> None:
    """节点详情面板不得盖住被选中的节点本身。"""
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


def assert_node_fits(page: Page, level_id: str, width: int, height: int, label: str) -> None:
    node = page.locator(f"[data-level-id='{level_id}']")
    node.click()
    expect(node).to_be_visible()
    box = node.bounding_box()
    assert box is not None
    assert box["x"] >= 0 and box["y"] >= 0
    assert box["x"] + box["width"] <= width, f"{level_id} 右侧越出视口（{label}）"
    assert box["y"] + box["height"] <= height, f"{level_id} 底部越出视口（{label}）"
    assert_detail_panel_does_not_cover(page, level_id, label)


def test_abyss_visuals_fit_desktop_and_survive_svg_and_narrow_layouts(
    game_page: Page,
    game_url: str,
) -> None:
    """暗潮深渊三处节点拥有原创视觉与独立底色；十二处节点在两种桌面视口完整露出且不被详情面板遮挡；SVG 与窄屏仍可操作。"""
    open_fresh_map(game_page, game_url)
    markers = [
        game_page.locator(f"[data-level-id='{level_id}'] .zg-node-marker").inner_text()
        for level_id in ("plague-zone", "hunter-core")
    ]
    assert markers == ["07", "08"]
    for level_id in ("plague-zone", "hunter-core"):
        expect(game_page.locator(f"[data-level-id='{level_id}']")).to_have_attribute("data-state", "locked")
        expect(game_page.locator(f"[data-level-id='{level_id}'] .zg-node-state")).to_have_text("锁定")

    # 锁定态：十一处可见节点（档案隐藏）在两种桌面视口都完整露出，选中后不被详情面板遮挡。
    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        expect(game_page.locator(".zg-node")).to_have_count(11)
        for level_id in ALL_RATED_LEVELS:
            assert_node_fits(game_page, level_id, width, height, f"锁定态 {width}×{height}")

    # 全部主线完成：档案出现，共十二处节点；十二种独立底色与十一种独立徽记形状。
    seed_completed_mainline(game_page, game_url, ALL_MAINLINE)
    backgrounds = [
        game_page.locator(f"[data-level-id='{level_id}']").evaluate(
            "node => getComputedStyle(node).backgroundImage"
        )
        for level_id in ALL_NODES
    ]
    assert len(set(backgrounds)) == 12
    shapes = {
        level_id: game_page.locator(f"[data-level-id='{level_id}'] .zg-node-marker").evaluate(
            "m => getComputedStyle(m).borderRadius + '|' + getComputedStyle(m).borderStyle"
        )
        for level_id in ALL_RATED_LEVELS
    }
    assert len(set(shapes.values())) == 11
    assert shapes["plague-zone"] != shapes["hunter-core"]
    archive_border = game_page.locator(f"[data-level-id='{ARCHIVE_ID}']").evaluate("n => getComputedStyle(n).borderStyle")
    assert archive_border == "dotted"

    # 已完成的详情面板更高（补星记录 + 加星卡 + 裂隙入口），同样不得遮挡。
    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        expect(game_page.locator(".zg-node")).to_have_count(12)
        for level_id in ALL_NODES:
            assert_node_fits(game_page, level_id, width, height, f"完成态 {width}×{height}")
        details = game_page.get_by_role("complementary", name="节点详情", exact=True)
        game_page.locator("[data-level-id='hunter-core']").click()
        expect(details.get_by_role("button", name="进入裂隙模式", exact=True)).to_be_attached()
        assert_detail_panel_does_not_cover(game_page, "hunter-core", f"裂隙入口 {width}×{height}")
        game_page.locator(f"[data-level-id='{ARCHIVE_ID}']").click()
        expect(details.get_by_role("button", name="查阅旧世界档案", exact=True)).to_be_attached()
        expect(details.locator("button")).to_have_count(1)
        assert_detail_panel_does_not_cover(game_page, ARCHIVE_ID, f"档案 {width}×{height}")

    # 历史最高一行不得被顶排节点盖住；详情面板留在地图区域内，不遮挡顶栏按钮。
    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        best_line = game_page.locator(".zg-map-best")
        expect(best_line).to_contain_text("历史最高")
        best_box = best_line.bounding_box()
        for level_id in ("terminal-rift", "zero-gate", "core-district", "data-repair"):
            node_box = game_page.locator(f"[data-level-id='{level_id}']").bounding_box()
            assert node_box["y"] >= best_box["y"] + best_box["height"], f"{level_id} 盖住了历史最高一行"
        game_page.locator("[data-level-id='terminal-rift']").click()
        expect(game_page.get_by_role("button", name=re.compile("使用加星卡"), exact=False)).to_be_attached()
        field_box = game_page.locator(".zg-map-field").bounding_box()
        panel_box = game_page.get_by_role("complementary", name="节点详情", exact=True).bounding_box()
        assert panel_box["y"] >= field_box["y"], f"详情面板越出地图区域（{width}×{height}）"
        assert panel_box["y"] + panel_box["height"] <= field_box["y"] + field_box["height"], f"详情面板越出地图区域底部（{width}×{height}）"
        for button_name in ("补给站", "实验室", "冒险档案", "返回主菜单"):
            menu_box = game_page.get_by_role("button", name=button_name, exact=True).bounding_box()
            overlaps_panel = not (
                menu_box["x"] + menu_box["width"] <= panel_box["x"]
                or panel_box["x"] + panel_box["width"] <= menu_box["x"]
                or menu_box["y"] + menu_box["height"] <= panel_box["y"]
                or panel_box["y"] + panel_box["height"] <= menu_box["y"]
            )
            assert not overlaps_panel, f"详情面板盖住了顶栏按钮 {button_name}（{width}×{height}）"
    game_page.set_viewport_size({"width": 1920, "height": 1080})
    game_page.locator(f"[data-level-id='{ARCHIVE_ID}']").click()
    game_page.screenshot(path="test-results/t10-abyss-map-1920.png", full_page=True)

    # WebGL 不可用：SVG 地图仍有十二处节点，可选中并查看条件，不被详情面板遮挡。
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
    for level_id in ("plague-zone", "hunter-core"):
        expect(game_page.locator(f"[data-level-id='{level_id}']")).to_be_visible()
    expect(game_page.locator(f"[data-level-id='{ARCHIVE_ID}']")).to_have_count(0)
    game_page.get_by_role("button", name="暗潮疫区", exact=True).click()
    expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_contain_text("完成进程高塔试炼后开放")
    for level_id in ("plague-zone", "hunter-core", "process-tower", "automation-workshop"):
        game_page.locator(f"[data-level-id='{level_id}']").click()
        assert_detail_panel_does_not_cover(game_page, level_id, "SVG 1366×768")
    # SVG 降级地图中，开放后的档案也有独立图形而非空白。
    game_page.evaluate("""() => {
      const a = JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'));
      for (const id of ZhiyuCampaign.order) {
        a.levels[id] = { best: {correct: 0, stars: 1, perfect: false, attempts: 1, unassistedCorrect: 0, unassistedStars: 1}, draft: null, lastQuestionOrder: [], settledAttempts: ['s'], intel: {visited: [], completed: false, rewardClaimed: false} };
      }
      localStorage.setItem('zhiyu-watch:archive:v1', JSON.stringify(a));
    }""")
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.locator(f"[data-level-id='{ARCHIVE_ID}']")).to_be_visible()
    game_page.locator(f"[data-level-id='{ARCHIVE_ID}']").click()
    assert_detail_panel_does_not_cover(game_page, ARCHIVE_ID, "SVG 档案 1366×768")
    game_page.screenshot(path="test-results/t10-abyss-svg-1366.png", full_page=True)

    # 窄屏：节点可滚动、可聚焦、可点击，档案入口同样可达。
    game_page.set_viewport_size({"width": 390, "height": 844})
    for level_id in ("plague-zone", "hunter-core", ARCHIVE_ID):
        node = game_page.get_by_role("button", name=game_page.locator(f"[data-level-id='{level_id}']").get_attribute("aria-label"), exact=True)
        node.scroll_into_view_if_needed()
        expect(node).to_be_visible()
        node.focus()
        expect(node).to_be_focused()
        box = node.bounding_box()
        assert box is not None and box["x"] >= 0 and box["x"] + box["width"] <= 390
        node.click()
        expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_be_attached()
    game_page.locator(f"[data-level-id='{ARCHIVE_ID}']").click()
    expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_contain_text("档案已开放")
    game_page.screenshot(path="test-results/t10-abyss-narrow-390.png", full_page=True)

@pytest.mark.parametrize(
    ("target_name", "predecessors"),
    [
        ("暗潮疫区", PREDECESSORS),
        ("猎手核心", PREDECESSORS + ("plague-zone",)),
    ],
)
def test_abyss_chapters_have_no_unexpected_broken_resources(
    game_page: Page,
    game_url: str,
    game_server: str,
    target_name: str,
    predecessors: tuple[str, ...],
) -> None:
    """逐页加载 07/08 正文与行动须知资源；同源 4xx/5xx 与失败请求为 0，本地 LFS 幽灵附件 hrsword.exe 的失败只允许降级为信号缺失。"""
    broken: list[str] = []
    expected_missing_lfs = f"{game_server}aissop/malware-analysis/hrsword.exe"

    def on_response(response) -> None:
        if response.url == expected_missing_lfs and response.status == 404:
            return
        if response.url.startswith(game_server) and response.status >= 400:
            broken.append(f"{response.status} {response.url}")

    def on_request_failed(request) -> None:
        if request.url == expected_missing_lfs:
            return
        if request.url.startswith(game_server):
            broken.append(f"FAILED {request.url} {request.failure}")

    game_page.on("response", on_response)
    game_page.on("requestfailed", on_request_failed)
    seed_completed_mainline(game_page, game_url, predecessors)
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


def test_old_world_archive_has_no_unexpected_broken_resources(
    game_page: Page,
    game_url: str,
    game_server: str,
) -> None:
    """旧慕课资料的四张示意图与外链按部署前缀解析；同源失败请求为 0。"""
    broken: list[str] = []
    game_page.on("response", lambda response: broken.append(f"{response.status} {response.url}") if response.url.startswith(game_server) and response.status >= 400 else None)
    game_page.on("requestfailed", lambda request: broken.append(f"FAILED {request.url}") if request.url.startswith(game_server) else None)
    seed_completed_mainline(game_page, game_url, ALL_MAINLINE)
    game_page.locator(f"[data-level-id='{ARCHIVE_ID}']").click()
    game_page.get_by_role("button", name="查阅旧世界档案", exact=True).click()
    expect(game_page.get_by_role("region", name="旧世界档案", exact=True)).to_be_visible()
    for _ in range(40):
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
        raise AssertionError("档案页数量异常")
    assert broken == []
