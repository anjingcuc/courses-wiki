"""视觉 T08：渲染档位（自动 / 高 / 中 / 低）、公开设置入口与性能目标。

接缝与 T02–T07 相同：构建后的真实课程主页（game_url），只通过公开结果观察——
设置对话框里的「渲染档位」单选组、画布上的 data-render-* 档位声明、冒险档案 settings.renderTier，
以及用 requestAnimationFrame 计数得到的帧率。不读取任何私有函数，不为视觉层新增调试参数：
切换档位只走玩家看得到的那一个设置入口。
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

import pytest
from playwright.sync_api import Locator, Page, expect

from conftest import DELIVERED_DIR
from test_t01_expedition import answer_key
from test_t02_economy import answer_trial, read_archive
from test_t15_finale import callout, open_fresh_map, wait_for_canvas


pytestmark = pytest.mark.game

ROOT = Path(__file__).resolve().parents[2]
RESULTS = ROOT / "test-results"
ARCHIVE_KEY = "zhiyu-watch:archive:v1"

# 三档的公开声明（画布 data-render-*）：高档全部后处理与 2048 阴影；中档关环境光遮蔽、阴影降到 1024；
# 低档泛光减半、关阴影与色彩锚点的点光源、粒子与水面细分减半（V3-T05）。三档都保留泛光。
TIERS = {
    "high": {"sao": "on", "shadows": "2048", "particles": "full", "bloom": "full", "anchor_lights": "9"},
    "mid": {"sao": "off", "shadows": "1024", "particles": "full", "bloom": "full", "anchor_lights": "9"},
    "low": {"sao": "off", "shadows": "off", "particles": "half", "bloom": "half", "anchor_lights": "0"},
}
RADIO = {"auto": "自动", "high": "高档", "mid": "中档", "low": "低档"}
STATUS_LINE = {"high": "高档", "mid": "中档", "low": "低档"}

FPS_JS = """
(ms) => new Promise((resolve) => {
  let frames = 0;
  let worst = 0;
  const start = performance.now();
  let last = start;
  function tick(now) {
    frames += 1;
    worst = Math.max(worst, now - last);
    last = now;
    if (now - start >= ms) resolve({ frames, ms: now - start, worst });
    else requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})
"""

RENDERER_JS = """
() => {
  const canvas = document.querySelector('canvas.zg-map-canvas');
  const gl = canvas && (canvas.getContext('webgl2') || canvas.getContext('webgl'));
  if (!gl) return null;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
}
"""


def canvas(page: Page) -> Locator:
    return page.locator("canvas.zg-map-canvas")


def open_map_settings(page: Page) -> None:
    page.get_by_role("region", name="世界地图", exact=True).get_by_role("button", name="设置", exact=True).click()
    expect(page.get_by_role("dialog", name="设置", exact=True)).to_be_visible()


def tier_group(page: Page) -> Locator:
    return page.get_by_role("dialog", name="设置", exact=True).get_by_role("group", name="渲染档位", exact=True)


def choose_tier(page: Page, preference: str) -> None:
    """玩家切换渲染档位的唯一入口：设置对话框里的「渲染档位」单选组，选完点「完成」。"""
    open_map_settings(page)
    tier_group(page).get_by_role("radio", name=RADIO[preference], exact=True).check()
    page.get_by_role("dialog", name="设置", exact=True).get_by_role("button", name="完成", exact=True).click()
    expect(page.get_by_role("dialog", name="设置", exact=True)).to_have_count(0)


def wait_for_tier(page: Page, tier: str) -> None:
    wait_for_canvas(page)
    expect(canvas(page)).to_have_attribute("data-render-tier", tier)
    expect(canvas(page)).to_have_attribute("data-render-preference", re.compile(r"^(auto|high|mid|low)$"))
    expect(canvas(page)).to_have_attribute("data-render-sao", TIERS[tier]["sao"])
    expect(canvas(page)).to_have_attribute("data-render-shadows", TIERS[tier]["shadows"])
    expect(canvas(page)).to_have_attribute("data-render-particles", TIERS[tier]["particles"])
    expect(canvas(page)).to_have_attribute("data-render-bloom", TIERS[tier]["bloom"])
    expect(canvas(page)).to_have_attribute("data-render-anchor-lights", TIERS[tier]["anchor_lights"])


def assert_tier_declaration(page: Page, tier: str, preference: str) -> None:
    expect(canvas(page)).to_have_attribute("data-render-tier", tier)
    expect(canvas(page)).to_have_attribute("data-render-preference", preference)


def measure_fps(page: Page, ms: int = 2000) -> dict:
    """在当前档位下用 requestAnimationFrame 计数约 ms 毫秒：帧数 / 用时 = 帧率，另记最长的两帧间隔。"""
    sample = page.evaluate(FPS_JS, ms)
    return {"fps": round(sample["frames"] * 1000 / sample["ms"], 1), "frames": sample["frames"], "ms": round(sample["ms"]), "worst_frame_ms": round(sample["worst"])}


def start_trial_and_complete(page: Page) -> dict:
    """从地图进入终端裂谷试炼并全对交卷，返回玩家可见的结算结果与档案里的成绩。"""
    page.get_by_role("button", name="终端裂谷", exact=True).click()
    page.get_by_role("button", name="开始试炼", exact=True).click()
    answer_trial(page, answer_key(), correct_answers=10)
    result = page.get_by_role("region", name="试炼结算", exact=True)
    stars = result.locator(".zg-result-stars")
    outcome = {
        "stars_text": stars.inner_text().strip(),
        "coins_text": result.locator(".zg-reward").inner_text().strip(),
        "drop": result.locator(".zg-drop-item-name").first.inner_text().strip() if result.locator(".zg-drop-item-name").count() else None,
    }
    archive = read_archive(page)
    best = archive["levels"]["terminal-rift"]["best"]
    outcome["coins"] = archive["coins"]
    outcome["stars"] = best["stars"]
    outcome["correct"] = best["correct"]
    outcome["perfect"] = best["perfect"]
    outcome["question_order"] = archive["levels"]["terminal-rift"]["lastQuestionOrder"]
    outcome["rng_state"] = archive["rngState"]
    return outcome


def test_render_tier_is_detected_from_the_renderer_and_overridable_in_settings(game_page: Page, game_url: str) -> None:
    """新档案按渲染器自动分档（软件渲染低档，否则高档）；设置面板里的「渲染档位」四选一可手动覆盖，
    选择随冒险档案保存并在刷新后生效；选回「自动」恢复检测档位。"""
    open_fresh_map(game_page, game_url)
    wait_for_canvas(game_page)
    detected = canvas(game_page).get_attribute("data-render-tier")
    assert detected in TIERS, f"自动分档应落在三档之内，实际 {detected}"
    assert_tier_declaration(game_page, detected, "auto")
    assert "renderTier" not in read_archive(game_page)["settings"], "未改动偏好前档案里不应有渲染档位字段"

    # 设置面板里的单选组：四项，默认选中「自动」，状态行报出当前生效档位。
    open_map_settings(game_page)
    group = tier_group(game_page)
    for name in RADIO.values():
        expect(group.get_by_role("radio", name=name, exact=True)).to_be_visible()
    expect(group.get_by_role("radio", name="自动", exact=True)).to_be_checked()
    expect(game_page.get_by_role("status", name="渲染档位状态", exact=True)).to_contain_text(STATUS_LINE[detected])
    group.get_by_role("radio", name="中档", exact=True).check()
    expect(game_page.get_by_role("status", name="渲染档位状态", exact=True)).to_contain_text("中档")
    game_page.get_by_role("dialog", name="设置", exact=True).get_by_role("button", name="完成", exact=True).click()
    wait_for_tier(game_page, "mid")
    assert_tier_declaration(game_page, "mid", "mid")
    assert read_archive(game_page)["settings"]["renderTier"] == "mid"
    # 设置对话框开着时地图已按新档位重建；关闭后焦点回到顶栏「设置」。
    expect(game_page.get_by_role("region", name="世界地图", exact=True).get_by_role("button", name="设置", exact=True)).to_be_focused()

    # 刷新后仍是中档；非法的档位值在导入时被拒绝，且不改动当前进度。
    game_page.reload()
    game_page.wait_for_load_state("networkidle")
    game_page.get_by_role("button", name="继续远征", exact=True).click()
    wait_for_tier(game_page, "mid")
    assert_tier_declaration(game_page, "mid", "mid")

    choose_tier(game_page, "low")
    wait_for_tier(game_page, "low")
    assert_tier_declaration(game_page, "low", "low")
    choose_tier(game_page, "high")
    wait_for_tier(game_page, "high")
    assert_tier_declaration(game_page, "high", "high")
    choose_tier(game_page, "auto")
    wait_for_tier(game_page, detected)
    assert_tier_declaration(game_page, detected, "auto")
    assert read_archive(game_page)["settings"]["renderTier"] == "auto"


# 场景里的点光源是有账可查的（画布 data-render-lights）：三区霓虹源 3 + 3 + 2、暗潮深渊两盏前脸补光、色彩锚点每块一盏共 9 盏——
# 高档 19 盏。此前曙光港区与系统中枢的每块锚点在 colorAnchor 自建的泼色灯之外，还各有一盏同位同色的 1 cd 补灯（T03 调色时
# 就在）：同位的两盏灯在着色上就是一盏，却多付六份片元开销（每盏灯都进全部受光材质的着色循环）。
POINT_LIGHTS_HIGH = 19
ANCHOR_LIGHTS = 9


def test_each_color_anchor_carries_a_single_point_light(game_page: Page, game_url: str) -> None:
    """高档场景里的点光源总数是 POINT_LIGHTS_HIGH 盏、其中色彩锚点 ANCHOR_LIGHTS 盏：每块锚点只带一盏灯（补灯的强度并进主灯），
    没有同位叠放的补灯；中档与高档同一份光源，低档撤掉的正好是这 9 盏锚点灯，其余光源不动。"""
    open_fresh_map(game_page, game_url)
    wait_for_canvas(game_page)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    declared = {}
    for tier in ("high", "mid", "low"):
        choose_tier(game_page, tier)
        wait_for_tier(game_page, tier)
        declared[tier] = (int(canvas(game_page).get_attribute("data-render-lights")), int(canvas(game_page).get_attribute("data-render-anchor-lights")))
    assert declared["high"] == (POINT_LIGHTS_HIGH, ANCHOR_LIGHTS), f"高档的点光源应为 {POINT_LIGHTS_HIGH} 盏（锚点 {ANCHOR_LIGHTS} 盏，每块一盏）：{declared}"
    assert declared["mid"] == declared["high"], f"高中两档的光源配置应一致：{declared}"
    assert declared["low"] == (POINT_LIGHTS_HIGH - ANCHOR_LIGHTS, 0), f"低档应只撤掉 {ANCHOR_LIGHTS} 盏锚点灯：{declared}"


def test_invalid_render_tier_in_an_imported_archive_is_rejected_without_touching_progress(game_page: Page, game_url: str) -> None:
    """导入 settings.renderTier 不在四选一之内的档案：文件校验即被拒绝并提示，当前进度原样保留。"""
    open_fresh_map(game_page, game_url)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    before = game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')")
    broken = json.loads(before)
    broken["settings"]["renderTier"] = "ultra"
    game_page.get_by_role("button", name="冒险档案", exact=True).click()
    game_page.get_by_label("选择要导入的 JSON 档案", exact=True).set_input_files({
        "name": "broken-tier.json",
        "mimeType": "application/json",
        "buffer": json.dumps(broken).encode(),
    })
    expect(game_page.get_by_role("alert")).to_contain_text("渲染档位设置无效")
    expect(game_page.get_by_role("button", name="确认导入并替换", exact=True)).to_have_count(0)
    assert game_page.evaluate(f"localStorage.getItem('{ARCHIVE_KEY}')") == before


def test_same_archive_completes_the_same_trial_with_identical_rewards_in_every_tier(game_page: Page, game_url: str) -> None:
    """同一份存档（相同的随机状态与进度）在高、中、低三档下各完成一次终端裂谷试炼：金币、星级、正确数、
    题序与掉落完全一致——渲染档位只影响画面，不影响玩法与奖励。"""
    outcomes = {}
    for tier in ("high", "mid", "low"):
        game_page.goto(game_url)
        game_page.wait_for_load_state("networkidle")
        game_page.evaluate("localStorage.clear()")
        game_page.reload()
        game_page.wait_for_load_state("networkidle")
        game_page.get_by_role("button", name="开始游戏", exact=True).click()
        wait_for_canvas(game_page)
        callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
        choose_tier(game_page, tier)
        wait_for_tier(game_page, tier)
        outcomes[tier] = start_trial_and_complete(game_page)
        game_page.get_by_role("button", name="返回地图", exact=True).click()
        wait_for_tier(game_page, tier)
        expect(game_page.locator("[data-level-id='terminal-rift']")).to_have_attribute("data-state", "mastered")
    reference = outcomes["high"]
    assert reference["correct"] == 10 and reference["stars"] == 3, reference
    for tier in ("mid", "low"):
        assert outcomes[tier] == reference, f"{tier} 档的结算与高档不一致：{outcomes[tier]} != {reference}"


def test_fps_at_1366x768_in_each_tier(game_page: Page, game_url: str) -> None:
    """1366×768 下各档用 requestAnimationFrame 计数约 2 秒：本机 GPU 上高档应 ≥45fps（核显笔记本的 45fps 目标
    无法在本机验证，列为风险）；中低档只记录数据。结果写入 test-results/render-tier-fps.json。"""
    open_fresh_map(game_page, game_url)
    wait_for_canvas(game_page)
    detected = canvas(game_page).get_attribute("data-render-tier")
    renderer = game_page.evaluate(RENDERER_JS)
    software = bool(re.search(r"swiftshader|llvmpipe|software|mesa offscreen", renderer or "", re.I))
    report = {"viewport": "1366x768", "renderer": renderer, "detected": detected, "gpu_disabled": os.environ.get("GAME_TEST_GPU") == "0", "tiers": {}}
    for tier in ("high", "mid", "low"):
        choose_tier(game_page, tier)
        wait_for_tier(game_page, tier)
        # 等重建后的地图跑稳一帧（着色器编译在首帧），再计数。
        game_page.wait_for_timeout(600)
        report["tiers"][tier] = measure_fps(game_page)
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / "render-tier-fps.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    for tier, sample in report["tiers"].items():
        assert sample["frames"] > 0 and sample["fps"] > 0, f"{tier} 档应持续出帧：{sample}"
    if not software and not report["gpu_disabled"]:
        assert report["tiers"]["high"]["fps"] >= 45, f"本机 GPU 上高档应 ≥45fps：{report}"


def test_software_rendering_auto_selects_low_tier_and_the_map_stays_operable(game_url: str, playwright) -> None:
    """软件渲染（无 GPU 参数的无头 Chromium）：自动落到低档，地图仍可完成一次完整远征且测试不卡死；
    帧率只记录不断言。控制台不得出现未处理错误。"""
    browser = playwright.chromium.launch()
    try:
        context = browser.new_context(viewport={"width": 1366, "height": 768})
        page = context.new_page()
        page.set_default_timeout(180_000)
        page.set_default_navigation_timeout(180_000)
        expect.set_options(timeout=180_000)
        diagnostics: list[str] = []
        page.on("console", lambda message: diagnostics.append(f"console.{message.type}: {message.text}"))
        page.on("pageerror", lambda error: diagnostics.append(f"pageerror: {error}"))
        page.goto(game_url)
        page.wait_for_load_state("networkidle")
        page.get_by_role("button", name="开始游戏", exact=True).click()
        wait_for_canvas(page)
        renderer = page.evaluate(RENDERER_JS)
        assert re.search(r"swiftshader|llvmpipe|software|mesa offscreen", renderer or "", re.I), f"本用例应在软件渲染下运行：{renderer}"
        wait_for_tier(page, "low")
        assert_tier_declaration(page, "low", "auto")
        sample = measure_fps(page, 1500)
        callout(page).get_by_role("button", name="跳过引导", exact=True).click()
        outcome = start_trial_and_complete(page)
        assert outcome["correct"] == 10 and outcome["stars"] == 3, outcome
        page.get_by_role("button", name="返回地图", exact=True).click()
        wait_for_tier(page, "low")
        expect(page.locator("[data-level-id='terminal-rift']")).to_have_attribute("data-state", "mastered")
        critical = [line for line in diagnostics if line.startswith("pageerror:") or (line.startswith("console.error:") and "Failed to load resource" not in line)]
        assert not critical, "软件渲染下出现未处理错误：\n" + "\n".join(critical)
        RESULTS.mkdir(parents=True, exist_ok=True)
        (RESULTS / "render-tier-fps-software.json").write_text(json.dumps({"viewport": "1366x768", "renderer": renderer, "tier": "low", **sample}, ensure_ascii=False, indent=2), encoding="utf-8")
    finally:
        browser.close()


def test_tier_views_are_delivered_at_1366(game_page: Page, game_url: str) -> None:
    """固定机位交付截图：高 / 中 / 低三档下的地图总览与设置对话框里的「渲染档位」入口（1366×768）；
    SCREENSHOT_RECORD=delivered 时写入 screenshots/delivered/。"""
    record = os.environ.get("SCREENSHOT_RECORD")
    open_fresh_map(game_page, game_url)
    wait_for_canvas(game_page)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    game_page.evaluate("document.fonts.ready")
    for tier in ("high", "mid", "low"):
        choose_tier(game_page, tier)
        wait_for_tier(game_page, tier)
        game_page.wait_for_timeout(600)
        if record == "delivered":
            DELIVERED_DIR.mkdir(parents=True, exist_ok=True)
            game_page.screenshot(path=str(DELIVERED_DIR / f"map-tier-{tier}-1366x768.png"), full_page=True)
    open_map_settings(game_page)
    # 对话框与遮罩以 200ms 淡入：等动画走完再截固定机位。
    game_page.wait_for_timeout(450)
    if record == "delivered":
        game_page.screenshot(path=str(DELIVERED_DIR / "settings-render-tier-1366x768.png"), full_page=True)

