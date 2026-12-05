"""T01：从真实构建产物驱动《智域守望》最小完整远征。"""

from conftest import assert_projected_label_is_operable
from playwright.sync_api import Page, expect
import json
from pathlib import Path
import pytest
import re


pytestmark = pytest.mark.game


def open_game(page: Page, game_url: str) -> None:
    page.goto(game_url)
    page.wait_for_load_state("networkidle")


def test_menu_map_continue_and_new_expedition_confirmation(game_page: Page, game_url: str) -> None:
    """无存档可开始，回访可继续，新的远征不会在第一次点击时清档。"""
    open_game(game_page, game_url)

    expect(game_page.get_by_role("heading", name="智域守望", exact=True)).to_be_visible()
    expect(game_page.get_by_role("heading", name="智域守望", exact=True)).to_have_css("color", "rgb(243, 253, 255)")
    game_page.screenshot(path="test-results/t01-menu-1366.png", full_page=True)
    start = game_page.get_by_role("button", name="开始游戏", exact=True)
    expect(start).to_be_visible()
    expect(game_page.get_by_role("button", name="继续远征", exact=True)).to_have_count(0)

    game_text = game_page.locator("[data-aissop-game]").inner_text()
    for forbidden in ("课件", "学习", "刷题"):
        assert forbidden not in game_text

    start.click()
    expect(game_page.get_by_role("region", name="世界地图", exact=True)).to_be_visible()
    expect(game_page.get_by_role("button", name="终端裂谷", exact=True)).to_be_visible()

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    expect(game_page.get_by_role("button", name="继续远征", exact=True)).to_be_visible()
    new_expedition = game_page.get_by_role("button", name="新的远征", exact=True)
    expect(new_expedition).to_be_visible()

    new_expedition.click()
    expect(game_page.get_by_role("dialog", name="新的远征", exact=True)).to_be_visible()
    expect(game_page.get_by_role("button", name="导出旧档案", exact=True)).to_be_visible()
    game_page.get_by_role("button", name="保留当前档案", exact=True).click()
    expect(game_page.get_by_role("button", name="继续远征", exact=True)).to_be_visible()

    new_expedition.click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    expect(game_page.get_by_role("button", name="开始游戏", exact=True)).to_be_visible()


def test_local_2_5d_map_and_webgl_fallback_fit_desktop_viewports(game_page: Page, game_url: str) -> None:
    """1600×900 舞台等比露出；WebGL 不可用时保留等价节点导航。"""
    open_game(game_page, game_url)
    game_page.get_by_role("button", name="开始游戏", exact=True).click()
    expect(game_page.get_by_role("img", name="浮空大陆立体地图", exact=True)).to_be_visible()

    for width, height in ((1366, 768), (1920, 1080)):
        game_page.set_viewport_size({"width": width, "height": height})
        # 投影贴附在尺寸变化后的下一帧由 ResizeObserver 重算；等一帧再核对，否则读到的是上一视口的位置。
        game_page.wait_for_timeout(600)
        # 标签由三维投影贴在建筑上方：完整露出且可点击，而不是钉在某个网格百分比上。
        assert_projected_label_is_operable(game_page, "terminal-rift", f"{width}×{height}")

    game_page.screenshot(path="test-results/t01-map-1920.png", full_page=True)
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
    node = game_page.get_by_role("button", name="终端裂谷", exact=True)
    expect(node).to_be_enabled()
    node.focus()
    expect(node).to_be_focused()
    node.click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    complete_current_trial(game_page, answer_key())
    expect(game_page.get_by_role("region", name="试炼结算", exact=True)).to_contain_text("10 / 10")


def enter_terminal_intel(page: Page, game_url: str) -> None:
    open_game(page, game_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    page.get_by_role("button", name="终端裂谷", exact=True).click()
    page.get_by_role("button", name="进入情报站", exact=True).click()
    expect(page.get_by_role("region", name="终端裂谷情报站", exact=True)).to_be_visible()


def advance_until_heading(page: Page, heading: str) -> None:
    for _ in range(30):
        target = page.get_by_role("heading", name=heading, exact=True)
        if target.count() and target.first.is_visible():
            return
        page.get_by_role("button", name="下一页", exact=True).click()
    raise AssertionError(f"未在情报页中找到标题：{heading}")


def test_intel_reads_original_cli_pages_with_safe_structured_content(game_page: Page, game_url: str) -> None:
    """原正文经异步适配保留纵向子页、图片、表格与代码，资源按部署前缀解析。"""
    enter_terminal_intel(game_page, game_url)
    expect(game_page.get_by_role("heading", name="从 CLI 到 Agent", exact=True)).to_be_visible()

    advance_until_heading(game_page, "图形用户界面")
    intel_text = game_page.locator("[data-aissop-game]").inner_text()
    # 情报正文是原章节资料原文（规格 §4 / US14）：原讲稿的「学习成本」逐字保留，§1 措辞禁令只约束游戏自身文案。
    assert "学习成本更低" in intel_text
    assert "上手成本" not in intel_text

    advance_until_heading(game_page, "命令行界面")
    image = game_page.get_by_role("img", name="黑客与命令行界面", exact=True)
    expect(image).to_be_visible()
    assert "/courses-wiki/img/hacker-with-CLI.jpg" in image.get_attribute("src")
    assert image.evaluate("img => { return img.decode().then(() => img.naturalWidth); }") > 0

    advance_until_heading(game_page, "常见终端模拟器")
    expect(game_page.get_by_role("table")).to_be_visible()
    expect(game_page.get_by_role("cell", name="控制台 / Windows Terminal", exact=True)).to_be_visible()

    advance_until_heading(game_page, "CLI 下操作环境变量")
    code = game_page.locator("pre code")
    expect(code).to_be_visible()
    assert "$env:Path += \";C:\\Temp\"" in code.inner_text()
    expect(game_page.get_by_role("button", name="返回地图", exact=True)).to_be_enabled()


def answer_key() -> dict[str, str]:
    """从两个权威来源推导正确答案文本，适应界面中的题目和选项乱序。"""
    root = Path(__file__).resolve().parents[2]
    chapter_html = (root / "site" / "aissop" / "cli-to-agent" / "index.html").read_text(encoding="utf-8")
    match = re.search(
        r'<script type="application/json" class="quiz-data">(.*?)</script>',
        chapter_html,
        flags=re.DOTALL,
    )
    assert match is not None
    original = json.loads(match.group(1))["questions"]
    supplement = json.loads(
        (root / "docs" / "aissop" / "game" / "terminal-rift.supplement.json").read_text(encoding="utf-8")
    )["questions"]
    return {question["q"]: question["opts"][question["a"]] for question in original + supplement}


def current_question(page: Page) -> str:
    return page.get_by_role("group", name="当前题目", exact=True).get_by_role("heading").inner_text()


def choose_answer(page: Page, answers: dict[str, str], correct: bool = True) -> None:
    question = current_question(page)
    right_answer = answers[question]
    if correct:
        page.get_by_role("radio", name=right_answer, exact=True).check()
        return
    radios = page.get_by_role("radio")
    for index in range(radios.count()):
        radio = radios.nth(index)
        if radio.get_attribute("aria-label") != right_answer:
            radio.check()
            return
    raise AssertionError("未找到错误选项")


def test_trial_shuffle_draft_resume_scoring_explanations_and_best_score(game_page: Page, game_url: str) -> None:
    """完整 10 题闭环通过可见 UI 完成，刷新保留草稿，低分重试不覆盖历史。"""
    enter_terminal_intel(game_page, game_url)
    game_page.get_by_role("button", name="前往试炼", exact=True).click()
    expect(game_page.get_by_role("region", name="终端裂谷试炼", exact=True)).to_be_visible()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    assert "1 / 10" in game_page.get_by_role("status", name="试炼进度", exact=True).inner_text()
    assert game_page.get_by_text("卷后解析", exact=True).count() == 0

    answers = answer_key()
    first_question = current_question(game_page)
    choose_answer(game_page, answers)
    first_draft = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).draft")
    assert len(set(first_draft["questionOrder"])) == 10
    assert len([qid for qid in first_draft["questionOrder"] if qid.startswith("cli-original-")]) == 3
    for question_id, option_order in first_draft["optionOrder"].items():
        assert sorted(option_order) == [0, 1, 2, 3]
    assert any(order != [0, 1, 2, 3] for order in first_draft["optionOrder"].values())

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("region", name="终端裂谷试炼", exact=True)).to_be_visible()
    assert current_question(game_page) == first_question
    expect(game_page.get_by_role("radio", name=answers[first_question], exact=True)).to_be_checked()

    choose_answer(game_page, answers, correct=False)
    choose_answer(game_page, answers, correct=True)
    game_page.get_by_role("button", name="下一题", exact=True).click()
    game_page.get_by_role("button", name="上一题", exact=True).click()
    expect(game_page.get_by_role("radio", name=answers[first_question], exact=True)).to_be_checked()
    game_page.get_by_role("button", name="下一题", exact=True).click()

    for position in range(2, 11):
        choose_answer(game_page, answers)
        if position < 10:
            game_page.get_by_role("button", name="下一题", exact=True).click()
        else:
            game_page.get_by_role("button", name="提交试炼", exact=True).click()

    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_be_visible()
    assert "10 / 10" in result.inner_text()
    assert "3 星" in result.inner_text()
    expect(result.get_by_text("完美通关", exact=True)).to_be_visible()
    expect(result.get_by_role("heading", name="卷后解析", exact=True)).to_be_visible()
    expect(result.locator("details")).to_have_count(10)
    # 复盘条目是终端层的小卡片：半透明炭黑填充（视觉第三轮 T04 起由 aissop-ui.css 的小卡片组给出）。
    expect(result.locator("details").first).to_have_css("background-color", "rgba(15, 20, 27, 0.8)")
    expect(result.locator("summary").first).to_have_css("color", "rgb(230, 244, 255)")
    assert "+200" in result.inner_text()
    game_page.screenshot(path="test-results/t01-result-1366.png", full_page=True)

    game_page.get_by_role("button", name="再次挑战", exact=True).click()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    second_draft = game_page.evaluate("JSON.parse(localStorage.getItem('zhiyu-watch:archive:v1')).draft")
    assert second_draft["questionOrder"] != first_draft["questionOrder"]
    for position in range(1, 11):
        choose_answer(game_page, answers, correct=False)
        if position < 10:
            game_page.get_by_role("button", name="下一题", exact=True).click()
        else:
            game_page.get_by_role("button", name="提交试炼", exact=True).click()
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    assert "0 / 10" in result.inner_text()
    assert "1 星" in result.inner_text()
    assert "历史最佳：10 / 10 · 原始 3 星" in result.inner_text()
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    expect(game_page.get_by_text("历史最高 10 / 10 · 原始 3 星", exact=True)).to_be_visible()


def test_reduced_motion_setting_survives_reload(game_page: Page, game_url: str) -> None:
    open_game(game_page, game_url)
    game_page.get_by_role("button", name="设置", exact=True).click()
    setting = game_page.get_by_role("checkbox", name="减少动态效果", exact=True)
    expect(setting).not_to_be_checked()
    setting.check()
    game_page.get_by_role("button", name="完成", exact=True).click()
    expect(game_page.get_by_role("button", name="继续远征", exact=True)).to_be_visible()

    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="设置", exact=True).click()
    expect(game_page.get_by_role("checkbox", name="减少动态效果", exact=True)).to_be_checked()
    expect(game_page.locator("[data-aissop-game]")).to_have_class(re.compile(r"zg-reduced-motion"))


def complete_current_trial(page: Page, answers: dict[str, str]) -> None:
    expect(page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    for position in range(1, 11):
        choose_answer(page, answers)
        if position < 10:
            page.get_by_role("button", name="下一题", exact=True).click()
        else:
            page.get_by_role("button", name="提交试炼", exact=True).click()
    expect(page.get_by_role("region", name="试炼结算", exact=True)).to_be_visible()


def test_archive_export_rejects_invalid_versions_and_import_roundtrip(game_page: Page, game_url: str) -> None:
    open_game(game_page, game_url)
    game_page.get_by_role("button", name="开始游戏", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="设置", exact=True).click()
    game_page.get_by_role("checkbox", name="减少动态效果", exact=True).check()
    game_page.get_by_role("button", name="完成", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    game_page.get_by_role("button", name="终端裂谷", exact=True).click()
    game_page.get_by_role("button", name="开始试炼", exact=True).click()
    complete_current_trial(game_page, answer_key())
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    archive_screen = game_page.get_by_role("region", name="冒险档案", exact=True)
    expect(archive_screen).to_be_visible()
    assert "历史最佳 10 / 10" in archive_screen.inner_text()

    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    downloaded = download_info.value
    exported_bytes = Path(downloaded.path()).read_bytes()
    exported = json.loads(exported_bytes)
    assert exported["version"] == 1
    assert exported["best"]["correct"] == 10
    assert exported["best"]["stars"] == 3
    assert exported["settings"]["reducedMotion"] is True

    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    before_invalid = game_page.evaluate("localStorage.getItem('zhiyu-watch:archive:v1')")
    picker.set_input_files({"name": "broken.json", "mimeType": "application/json", "buffer": b"{broken"})
    expect(game_page.get_by_role("alert")).to_contain_text("档案损坏")
    assert game_page.evaluate("localStorage.getItem('zhiyu-watch:archive:v1')") == before_invalid

    future = json.dumps({"version": 999}).encode()
    picker.set_input_files({"name": "future.json", "mimeType": "application/json", "buffer": future})
    expect(game_page.get_by_role("alert")).to_contain_text("未知档案版本")
    assert game_page.evaluate("localStorage.getItem('zhiyu-watch:archive:v1')") == before_invalid

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({"name": "valid.json", "mimeType": "application/json", "buffer": exported_bytes})
    expect(game_page.get_by_role("dialog", name="导入冒险档案", exact=True)).to_be_visible()
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    expect(game_page.get_by_role("status")).to_contain_text("导入完成")
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_text("历史最高 10 / 10 · 原始 3 星", exact=True)).to_be_visible()
    expect(game_page.locator("[data-aissop-game]")).to_have_class(re.compile(r"zg-reduced-motion"))


def start_trial_from_fresh_game(page: Page, game_url: str) -> None:
    open_game(page, game_url)
    page.get_by_role("button", name="开始游戏", exact=True).click()
    page.get_by_role("button", name="终端裂谷", exact=True).click()
    page.get_by_role("button", name="开始试炼", exact=True).click()
    expect(page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()


def test_two_star_boundary_and_narrow_viewport_complete_trial(game_page: Page, game_url: str) -> None:
    """70% 获得原始 2 星；窄屏重排后仍能完成全部主线操作。"""
    game_page.set_viewport_size({"width": 390, "height": 844})
    start_trial_from_fresh_game(game_page, game_url)
    answers = answer_key()
    assert len(answers) == 10
    for position in range(1, 11):
        choose_answer(game_page, answers, correct=position <= 7)
        if position < 10:
            game_page.get_by_role("button", name="下一题", exact=True).click()
        else:
            game_page.get_by_role("button", name="提交试炼", exact=True).click()
    result = game_page.get_by_role("region", name="试炼结算", exact=True)
    expect(result).to_be_visible()
    assert "7 / 10" in result.inner_text()
    assert "2 星" in result.inner_text()
    assert result.get_by_text("完美通关", exact=True).count() == 0
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    best = game_page.get_by_text("历史最高 7 / 10 · 原始 2 星", exact=True)
    expect(best).to_be_visible()
    box = best.bounding_box()
    assert box is not None and box["x"] >= 0 and box["x"] + box["width"] <= 390


def test_hostile_intel_markup_is_inert_and_code_remains_text(game_page: Page, game_url: str) -> None:
    hostile = """# 安全样本

--

### 清理验证

<script>window.__zgCompromised = true</script>

<img src=x onerror="window.__zgCompromised = true">

[危险入口](javascript:window.__zgCompromised = true)

```powershell
<fake-tag> | Write-Output "safe"
```
"""
    game_page.route("**/courses-wiki/aissop/cli-to-agent/slide.txt", lambda route: route.fulfill(
        status=200,
        content_type="text/plain; charset=utf-8",
        body=hostile,
    ))
    enter_terminal_intel(game_page, game_url)
    game_page.get_by_role("button", name="下一页", exact=True).click()
    expect(game_page.get_by_role("heading", name="清理验证", exact=True)).to_be_visible()
    expect(game_page.locator("pre code")).to_contain_text("<fake-tag>")
    assert game_page.evaluate("window.__zgCompromised === undefined")
    assert game_page.locator("[data-aissop-game] script").count() == 0
    assert game_page.locator("[data-aissop-game] [onerror], [data-aissop-game] [onclick]").count() == 0
    assert game_page.get_by_role("link", name="危险入口", exact=True).count() == 0
    expect(game_page.get_by_text("危险入口", exact=True)).to_be_visible()


def test_missing_image_becomes_signal_missing_without_blocking_pages(game_page: Page, game_url: str) -> None:
    game_page.route("**/courses-wiki/img/asr-33.jpg", lambda route: route.abort())
    enter_terminal_intel(game_page, game_url)
    advance_until_heading(game_page, "终端与控制台")
    expect(game_page.get_by_text("信号缺失 · 当前资源不可用", exact=True)).to_be_visible()
    expect(game_page.get_by_role("button", name="下一页", exact=True)).to_be_enabled()


def test_original_cli_chapter_and_sources_remain_available(game_page: Page, game_server: str) -> None:
    game_page.goto(f"{game_server}aissop/cli-to-agent/")
    game_page.wait_for_load_state("networkidle")
    expect(game_page.get_by_title("从 CLI 到 Agent 课件", exact=True)).to_be_visible()
    expect(game_page.get_by_role("heading", name="随堂小测", exact=True)).to_be_visible()
    chapter_response = game_page.request.get(f"{game_server}aissop/cli-to-agent/")
    assert chapter_response.ok
    quiz_match = re.search(
        r'<script type="application/json" class="quiz-data">(.*?)</script>',
        chapter_response.text(),
        flags=re.DOTALL,
    )
    assert quiz_match is not None
    assert len(json.loads(quiz_match.group(1))["questions"]) == 3
    response = game_page.request.get(f"{game_server}aissop/cli-to-agent/slide.txt")
    assert response.ok
    assert "# 从 CLI 到 Agent" in response.text()


def test_unsubmitted_draft_roundtrips_through_exported_archive(game_page: Page, game_url: str) -> None:
    start_trial_from_fresh_game(game_page, game_url)
    answers = answer_key()
    question = current_question(game_page)
    choose_answer(game_page, answers)
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    with game_page.expect_download() as download_info:
        game_page.get_by_role("button", name="导出冒险档案", exact=True).click()
    exported = Path(download_info.value.path()).read_bytes()
    assert json.loads(exported)["draft"]["currentIndex"] == 0

    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="新的远征", exact=True).click()
    game_page.get_by_role("button", name="确认开启新的远征", exact=True).click()
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    picker = game_page.get_by_label("选择要导入的 JSON 档案", exact=True)
    picker.set_input_files({"name": "draft.json", "mimeType": "application/json", "buffer": exported})
    game_page.get_by_role("button", name="确认导入并替换", exact=True).click()
    game_page.get_by_role("button", name="返回主菜单", exact=True).click()
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    expect(game_page.get_by_role("group", name="当前题目", exact=True)).to_be_visible()
    assert current_question(game_page) == question
    expect(game_page.get_by_role("radio", name=answers[question], exact=True)).to_be_checked()
