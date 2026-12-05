"""T07：曙光港区 00–02 节点的真实构建产物浏览器验收。"""

from playwright.sync_api import Page, expect
import json
from pathlib import Path
import pytest
import re


pytestmark = pytest.mark.game


def open_fresh_map(page: Page, game_url: str) -> None:
    page.goto(game_url)
    page.wait_for_load_state("networkidle")
    page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()


def test_dawn_nodes_have_independent_identities_and_sequential_locks(game_page: Page, game_url: str) -> None:
    """00–02 都有正式身份；未通关时仅终端裂谷可进入，锁定节点说明条件。"""
    open_fresh_map(game_page, game_url)

    expected = (
        ("terminal-rift", "终端裂谷", "available"),
        ("zero-gate", "零号城门", "locked"),
        ("core-district", "核心街区", "locked"),
        ("data-repair", "数据维修带", "locked"),
    )
    for level_id, name, state in expected:
        node = game_page.locator(f"[data-level-id='{level_id}']")
        expect(node).to_be_visible()
        expect(node).to_have_attribute("data-state", state)
        expect(game_page.get_by_role("button", name=name, exact=True)).to_be_visible()

    game_page.get_by_role("button", name="零号城门", exact=True).click()
    details = game_page.get_by_role("complementary", name="节点详情", exact=True)
    expect(details).to_contain_text("零号城门")
    expect(details).to_contain_text("第 00 章 · 课程概述")
    expect(details).to_contain_text("完成终端裂谷试炼后开放")

    game_page.get_by_role("button", name="核心街区", exact=True).click()
    expect(details).to_contain_text("第 01 章 · Windows 基础")
    expect(details).to_contain_text("完成零号城门试炼后开放")

    game_page.get_by_role("button", name="数据维修带", exact=True).click()
    expect(details).to_contain_text("第 02 章 · 系统维护")
    expect(details).to_contain_text("完成核心街区试炼后开放")


LEVEL_SOURCES = {
    "terminal-rift": ("cli-to-agent", "terminal-rift.supplement.json", "cli-original-"),
    "zero-gate": ("introduction", "zero-gate.supplement.json", "intro-original-"),
    "core-district": ("windows-intro", "core-district.supplement.json", "windows-original-"),
    "data-repair": ("maintain", "data-repair.supplement.json", "maintain-original-"),
}


def answer_key(level_id: str) -> tuple[dict[str, str], set[str], set[str]]:
    """答案文本来自原小测和独立补充题库两个公开内容源。"""
    chapter, supplement_name, original_prefix = LEVEL_SOURCES[level_id]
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
    original_ids = {question["id"] for question in original if "id" in question}
    # 原题 ID 由公开适配规则生成；数量与补充 ID 则直接核验权威数据。
    assert len(original) == 3
    assert len(supplement) == 7
    assert len(answers) == 10
    supplement_ids = {question["id"] for question in supplement}
    assert all(not question_id.startswith(original_prefix) for question_id in supplement_ids)
    return answers, original_ids, supplement_ids


def current_question(page: Page) -> str:
    return page.get_by_role("group", name="当前题目", exact=True).get_by_role("heading").inner_text()


def choose_wrong_answer(page: Page, answers: dict[str, str]) -> None:
    right_answer = answers[current_question(page)]
    radios = page.get_by_role("radio")
    for index in range(radios.count()):
        radio = radios.nth(index)
        if radio.get_attribute("aria-label") != right_answer:
            radio.check()
            return
    raise AssertionError("未找到错误选项")


def complete_with_one_star(page: Page, answers: dict[str, str]) -> None:
    for position in range(1, 11):
        choose_wrong_answer(page, answers)
        if position < 10:
            page.get_by_role("button", name="下一题", exact=True).click()
        else:
            page.get_by_role("button", name="提交试炼", exact=True).click()
    result = page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_be_visible()
    expect(result).to_contain_text("0 / 10")
    expect(result).to_contain_text("1 星")
    expect(result.locator("details")).to_have_count(10)


def test_complete_all_four_trials_with_one_star_and_unlock_in_order(game_page: Page, game_url: str) -> None:
    """每关真实完成 3 道原题 + 7 道补充题；即使 1 星也逐关开放下一节点。"""
    open_fresh_map(game_page, game_url)
    campaign = (
        ("terminal-rift", "终端裂谷"),
        ("zero-gate", "零号城门"),
        ("core-district", "核心街区"),
        ("data-repair", "数据维修带"),
    )
    for index, (level_id, name) in enumerate(campaign):
        node = game_page.locator(f"[data-level-id='{level_id}']")
        expect(node).to_have_attribute("data-state", "available")
        game_page.get_by_role("button", name=name, exact=True).click()
        game_page.get_by_role("button", name="开始试炼", exact=True).click()
        expect(game_page.get_by_role("region", name=f"{name}试炼", exact=True)).to_be_visible()
        expect(game_page.get_by_role("status", name="试炼进度", exact=True)).to_contain_text("1 / 10")

        answers, _, supplement_ids = answer_key(level_id)
        draft = game_page.evaluate(
            "levelId => JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).levels[levelId].draft",
            level_id,
        )
        assert len(draft["questionOrder"]) == 10
        assert len(set(draft["questionOrder"])) == 10
        assert supplement_ids.issubset(set(draft["questionOrder"]))
        original_prefix = LEVEL_SOURCES[level_id][2]
        assert len([qid for qid in draft["questionOrder"] if qid.startswith(original_prefix)]) == 3
        complete_with_one_star(game_page, answers)
        game_page.get_by_role("button", name="返回地图", exact=True).click()
        expect(game_page.locator(f"[data-level-id='{level_id}']")).to_have_attribute("data-state", "completed")
        if index + 1 < len(campaign):
            next_id = campaign[index + 1][0]
            expect(game_page.locator(f"[data-level-id='{next_id}']")).to_have_attribute("data-state", "available")

    archive = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    for level_id, _ in campaign:
        best = archive["levels"][level_id]["best"]
        assert best["correct"] == 0
        assert best["stars"] == 1
        assert best["perfect"] is False
        assert best["attempts"] == 1
        assert len(archive["levels"][level_id]["settledAttempts"]) == 1
    assert archive["best"] == archive["levels"]["terminal-rift"]["best"]


CAMPAIGN = (
    ("terminal-rift", "终端裂谷"),
    ("zero-gate", "零号城门"),
    ("core-district", "核心街区"),
    ("data-repair", "数据维修带"),
)


def enter_level_intel(page: Page, game_url: str, target_index: int) -> None:
    """通过真实试炼开放目标节点，再进入其情报站。"""
    open_fresh_map(page, game_url)
    for level_id, name in CAMPAIGN[:target_index]:
        page.get_by_role("button", name=name, exact=True).click()
        page.get_by_role("button", name="开始试炼", exact=True).click()
        answers, _, _ = answer_key(level_id)
        complete_with_one_star(page, answers)
        page.get_by_role("button", name="返回地图", exact=True).click()
    target_name = CAMPAIGN[target_index][1]
    page.get_by_role("button", name=target_name, exact=True).click()
    page.get_by_role("button", name="进入情报站", exact=True).click()
    expect(page.get_by_role("region", name=f"{target_name}情报站", exact=True)).to_be_visible()


def advance_until_heading(page: Page, heading: str) -> None:
    for _ in range(60):
        target = page.get_by_role("heading", name=heading, exact=True)
        if target.count() and target.first.is_visible():
            return
        page.get_by_role("button", name="下一页", exact=True).click()
    raise AssertionError(f"未在情报页中找到标题：{heading}")


def test_zero_gate_preserves_original_structure_html_and_resources(game_page: Page, game_url: str) -> None:
    """00 章原 slide 的结构与允许 HTML 保留；根绝对和章节相对资源均按部署前缀解析。"""
    enter_level_intel(game_page, game_url, 1)
    expect(game_page.get_by_role("heading", name="课程概述", exact=True)).to_be_visible()

    advance_until_heading(game_page, "安排与考核")
    expect(game_page.get_by_role("list")).to_contain_text("上课方式")
    expect(game_page.locator(".zg-intel-heading")).to_contain_text("当前区域子页 2 / 3")

    advance_until_heading(game_page, "线上平台")
    attachment = game_page.get_by_role("link", name="中国大学慕课学校云本校学生身份认证方法", exact=True)
    attachment_url = attachment.get_attribute("href")
    assert "/courses-wiki/aissop/introduction/" in attachment_url
    assert attachment_url.endswith(".pdf")
    expect(game_page.get_by_text("资源信号可用", exact=True)).to_be_visible()

    advance_until_heading(game_page, "黑客是什么")
    broad = game_page.get_by_text("广义上的黑客文化", exact=True)
    expect(broad).to_be_visible()
    assert broad.evaluate("node => node.tagName") == "STRONG"
    assert broad.get_attribute("style") is None

    advance_until_heading(game_page, "黑客与程序员的区别")
    expect(game_page.locator("pre code")).to_contain_text("os.popen")

    advance_until_heading(game_page, "好玩的 CTF")
    image = game_page.get_by_role("img", name="Def CON CTF", exact=True)
    expect(image).to_be_visible()
    assert "/courses-wiki/img/def_con.png" in image.get_attribute("src")
    assert image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_until_heading(game_page, "PWN Everything")
    video_url = game_page.get_by_role("link", name="视频资源地址", exact=True).get_attribute("href")
    assert video_url.endswith("/courses-wiki/aissop/introduction/badbarcode.mp4")
    # 这条用例守的是"原始结构与资源地址被保留"。附件在不在取决于本机 LFS 是否拉取：
    # 真实文件存在时探针不写任何状态行，缺失时才写"信号缺失"——两种都合法，不能拿来当断言。
    # 降级路径由下面两条受控 404 用例验收。
    expect(game_page.get_by_role("button", name="下一页", exact=True)).to_be_enabled()


def test_missing_attachment_degrades_without_blocking_zero_gate(game_page: Page, game_url: str) -> None:
    """受控 404 附件显示信号缺失，原链接与后续翻页仍可用。"""
    game_page.route("**/courses-wiki/aissop/introduction/*.pdf", lambda route: route.abort())
    enter_level_intel(game_page, game_url, 1)
    advance_until_heading(game_page, "线上平台")
    expect(game_page.get_by_text("信号缺失 · 当前资源不可用", exact=True)).to_be_visible()
    expect(game_page.get_by_role("link", name="中国大学慕课学校云本校学生身份认证方法", exact=True)).to_be_visible()
    expect(game_page.get_by_role("button", name="下一页", exact=True)).to_be_enabled()


def test_core_district_preserves_tables_native_html_and_images(game_page: Page, game_url: str) -> None:
    """01 章保留硬件表格、原生强调及多幅根绝对图片。"""
    enter_level_intel(game_page, game_url, 2)
    expect(game_page.get_by_role("heading", name="Windows 基础", exact=True)).to_be_visible()

    advance_until_heading(game_page, "硬件与操作系统")
    expect(game_page.get_by_role("table")).to_be_visible()
    expect(game_page.get_by_role("cell", name=re.compile("CPU 与硬盘的桥梁"))).to_be_visible()

    advance_until_heading(game_page, "操作系统查看硬件信息")
    image = game_page.get_by_role("img", name="硬件信息", exact=True)
    assert "/courses-wiki/img/devices_info.png" in image.get_attribute("src")
    assert image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_until_heading(game_page, "市场占有情况")
    windows_xp = game_page.locator("strong", has_text="Windows XP")
    expect(windows_xp).to_be_visible()
    assert windows_xp.get_attribute("style") is None

    advance_until_heading(game_page, "Windows 10 版本划分")
    editions = game_page.get_by_role("img", name="Window消费者版本选择", exact=True)
    assert editions.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_until_heading(game_page, "任务管理器")
    task_manager = game_page.get_by_role("img", name="任务管理器", exact=True)
    assert task_manager.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0


def test_data_repair_preserves_paths_ntfs_code_tables_and_network_images(game_page: Page, game_url: str) -> None:
    """02 章保留路径代码、$MFT 表格、文件恢复原理和网络结构。"""
    enter_level_intel(game_page, game_url, 3)
    expect(game_page.get_by_role("heading", name="系统维护", exact=True)).to_be_visible()

    advance_until_heading(game_page, "绝对路径")
    path_image = game_page.get_by_role("img", name="绝对路径", exact=True)
    assert "/courses-wiki/img/path.png" in path_image.get_attribute("src")
    assert path_image.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_until_heading(game_page, "路径切换")
    expect(game_page.locator("pre code")).to_contain_text("cd ..\\")

    advance_until_heading(game_page, "NTFS 元文件")
    expect(game_page.get_by_role("cell", name="$MFT", exact=True)).to_be_visible()
    expect(game_page.get_by_role("cell", name="主文件表", exact=True)).to_be_visible()

    advance_until_heading(game_page, "文件恢复")
    expect(game_page.locator(".zg-intel-card")).to_contain_text("只是简单的将该文件对应的文件记录")

    advance_until_heading(game_page, "NAT - 网络地址转换")
    nat = game_page.get_by_role("img", name="NAT", exact=True)
    assert nat.evaluate("img => img.decode().then(() => img.naturalWidth)") > 0

    advance_until_heading(game_page, "子网")
    expect(game_page.get_by_role("list")).to_contain_text("10.66.4.122/24")


def test_intel_completion_uses_content_ids_and_survives_reload(game_page: Page, game_url: str) -> None:
    """全部内容页浏览后才可主动完成破译；零号城门记录独立于终端裂谷。"""
    enter_level_intel(game_page, game_url, 1)
    complete_button = game_page.get_by_role("button", name="完成破译", exact=True)
    expect(complete_button).to_be_disabled()

    first_archive = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    first_visited = first_archive["levels"]["zero-gate"]["intel"]["visited"]
    assert len(first_visited) == 1
    assert first_visited[0].startswith("zero-gate-intel-")

    for _ in range(60):
        next_button = game_page.get_by_role("button", name="下一页", exact=True)
        if next_button.is_disabled():
            break
        next_button.click()
    else:
        raise AssertionError("情报页数量异常")

    expect(complete_button).to_be_enabled()
    complete_button.click()
    expect(game_page.get_by_text("破译完成，档案已更新。", exact=True)).to_be_visible()
    completed = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    visited = completed["levels"]["zero-gate"]["intel"]["visited"]
    assert len(visited) == len(set(visited)) == 18
    assert completed["levels"]["zero-gate"]["intel"]["completed"] is True
    assert completed["levels"]["zero-gate"]["intel"]["rewardClaimed"] is True
    assert completed["coins"] == first_archive["coins"] + 20
    assert completed["levels"]["terminal-rift"]["intel"]["completed"] is False

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    game_page.get_by_role("button", name="零号城门", exact=True).click()
    game_page.get_by_role("button", name="进入情报站", exact=True).click()
    expect(game_page.get_by_role("button", name="已完成破译", exact=True)).to_be_disabled()
    reloaded = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert reloaded["levels"]["zero-gate"]["intel"]["visited"] == visited
    assert reloaded["coins"] == completed["coins"]


def test_independent_level_drafts_survive_reload_and_archive_roundtrip(game_page: Page, game_url: str) -> None:
    """终端与零号城门可同时保留未交卷草稿，导出导入不会互相覆盖。"""
    open_fresh_map(game_page, game_url)
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    terminal_answers, _, _ = answer_key("terminal-rift")
    complete_with_one_star(game_page, terminal_answers)
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="零号城门", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    zero_answers, _, _ = answer_key("zero-gate")
    zero_question = current_question(game_page)
    choose_wrong_answer(game_page, zero_answers)
    zero_checked = game_page.get_by_role("radio", checked=True).get_attribute("aria-label")
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    terminal_question = current_question(game_page)
    choose_wrong_answer(game_page, terminal_answers)
    terminal_checked = game_page.get_by_role("radio", checked=True).get_attribute("aria-label")
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    assert current_question(game_page) == terminal_question
    expect(game_page.get_by_role("radio", name=terminal_checked, exact=True)).to_be_checked()
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="零号城门", exact=True).click()
    game_page.get_by_role("button", name="继续试炼", exact=True).click()
    assert current_question(game_page) == zero_question
    expect(game_page.get_by_role("radio", name=zero_checked, exact=True)).to_be_checked()
    game_page.get_by_role("button", name="返回地图", exact=True).click()

    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    exported = Path(download_info.value.path()).read_bytes()
    exported_archive = json.loads(exported)
    assert exported_archive["levels"]["zero-gate"]["draft"] is not None
    assert exported_archive["levels"]["terminal-rift"]["draft"] is not None

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({"name": "multi-level.json", "mimeType": "application/json", "buffer": exported})
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(game_page.get_by_role("status")).to_contain_text("导入完成")
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    assert current_question(game_page) == zero_question
    expect(game_page.get_by_role("radio", name=zero_checked, exact=True)).to_be_checked()
    restored = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert restored["levels"]["terminal-rift"]["draft"] is not None


def test_legacy_t01_archive_unlocks_zero_gate_without_losing_coins(game_page: Page, game_url: str) -> None:
    """没有 levels 字段的 T01 v1 档案按终端裂谷权威记录接入新战役。"""
    game_page.goto(game_url)
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    legacy = {
        "version": 1,
        "levelId": "terminal-rift",
        "settings": {"reducedMotion": False},
        "coins": 80,
        "best": {"correct": 6, "stars": 1, "perfect": False, "attempts": 1},
        "draft": None,
        "rngState": 1831565813,
        "lastQuestionOrder": [],
        "settledAttempts": ["legacy-attempt"],
    }
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({
        "name": "legacy-t01.json",
        "mimeType": "application/json",
        "buffer": json.dumps(legacy).encode(),
    })
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(game_page.get_by_role("status")).to_contain_text("导入完成")
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.locator("[data-level-id='terminal-rift']")).to_have_attribute("data-state", "completed")
    expect(game_page.locator("[data-level-id='zero-gate']")).to_have_attribute("data-state", "available")
    restored = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1'))")
    assert restored["coins"] == 80
    assert restored["levels"]["terminal-rift"]["best"]["correct"] == 6
    assert restored["levels"]["terminal-rift"]["settledAttempts"] == ["legacy-attempt"]


def test_dawn_region_has_distinct_visuals_and_full_svg_fallback(game_page: Page, game_url: str) -> None:
    """四种节点视觉不只靠锁定时灰色区分；WebGL 禁用后仍显示完整 SVG 战役。"""
    open_fresh_map(game_page, game_url)
    backgrounds = []
    for level_id, _ in CAMPAIGN:
        node = game_page.locator(f"[data-level-id='{level_id}']")
        backgrounds.append(node.evaluate("node => getComputedStyle(node).backgroundImage"))
    assert len(set(backgrounds)) == 4
    game_page.screenshot(path="test-results/t07-dawn-map-1366.png", full_page=True)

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
    for _, name in CAMPAIGN:
        expect(game_page.get_by_role("button", name=name, exact=True)).to_be_visible()
    game_page.get_by_role("button", name="零号城门", exact=True).click()
    expect(game_page.get_by_role("complementary", name="节点详情", exact=True)).to_contain_text("完成终端裂谷试炼后开放")
    game_page.screenshot(path="test-results/t07-dawn-svg-1366.png", full_page=True)


def test_zero_gate_hostile_markup_and_video_attributes_are_inert(game_page: Page, game_url: str) -> None:
    """新章节同样清理脚本、事件属性、危险 URL；伪标签代码保持纯文本。"""
    hostile = """# 安全样本

--

### 清理验证

<script>window.__zgT07Compromised = true</script>
<img src=x onerror="window.__zgT07Compromised = true">
[危险入口](javascript:window.__zgT07Compromised = true)
<b style="color:red" onclick="window.__zgT07Compromised = true">允许强调</b>

```powershell
<fake-tag> | Write-Output "safe"
```

--

### 视频清理

<video src="badbarcode.mp4" controls onerror="window.__zgT07Compromised = true"></video>
"""
    game_page.route("**/courses-wiki/aissop/introduction/slide.txt", lambda route: route.fulfill(
        status=200,
        content_type="text/plain; charset=utf-8",
        body=hostile,
    ))
    # 正文里的 <video src="badbarcode.mp4"> 解析到真实附件；本机 LFS 是否拉取决定了它 200 还是 404。
    # 这里要验的是"视频被安全处理 + 缺失时降级"，把它拦成 404 让结果与本机状态无关。
    game_page.route("**/courses-wiki/aissop/introduction/badbarcode.mp4", lambda route: route.fulfill(status=404, body=""))
    enter_level_intel(game_page, game_url, 1)
    game_page.get_by_role("button", name="下一页", exact=True).click()
    expect(game_page.get_by_role("heading", name="清理验证", exact=True)).to_be_visible()
    expect(game_page.locator("pre code")).to_contain_text("<fake-tag>")
    strong = game_page.get_by_text("允许强调", exact=True)
    assert strong.evaluate("node => node.tagName") == "STRONG"
    assert strong.get_attribute("style") is None
    assert strong.get_attribute("onclick") is None
    assert game_page.evaluate("window.__zgT07Compromised === undefined")
    assert game_page.locator("[data-aissop-game] script").count() == 0
    assert game_page.locator("[data-aissop-game] [onerror], [data-aissop-game] [onclick]").count() == 0
    assert game_page.get_by_role("link", name="危险入口", exact=True).count() == 0

    game_page.get_by_role("button", name="下一页", exact=True).click()
    expect(game_page.get_by_role("heading", name="视频清理", exact=True)).to_be_visible()
    expect(game_page.get_by_text("信号缺失 · 当前资源不可用", exact=True)).to_be_visible()
    assert game_page.locator("[data-aissop-game] video[onerror]").count() == 0
    assert game_page.evaluate("window.__zgT07Compromised === undefined")


@pytest.mark.parametrize("target_index", [1, 2, 3])
def test_new_chapters_have_no_unexpected_broken_resources(
    game_page: Page,
    game_url: str,
    game_server: str,
    target_index: int,
) -> None:
    """逐页加载 00–02 正文资源；同源 4xx/5xx 与失败请求均为 0。"""
    broken: list[str] = []
    expected_missing_lfs = f"{game_server}aissop/introduction/badbarcode.mp4"

    def on_response(response) -> None:
        # 既有本地 LFS 缺失只允许 404 降级；“信号缺失”由专项测试验收。
        if response.url == expected_missing_lfs and response.status == 404:
            return
        if response.url.startswith(game_server) and response.status >= 400:
            broken.append(f"{response.status} {response.url}")

    def on_request_failed(request) -> None:
        if request.url.startswith(game_server):
            broken.append(f"FAILED {request.url} {request.failure}")

    game_page.on("response", on_response)
    game_page.on("requestfailed", on_request_failed)
    enter_level_intel(game_page, game_url, target_index)
    for _ in range(60):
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
