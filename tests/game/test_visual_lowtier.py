"""视觉第三轮 T05（工单 #91 §2）：低档渲染——泛光减半、遮蔽关闭、锚点点光源不下发，画面仍可操作。

接缝与 T08（test_visual_tiers.py）相同：构建后的真实课程主页（game_url），切换档位只走设置对话框里的「渲染档位」，
只读画布上的公开声明：data-render-tier / data-render-preference / data-render-sao / data-render-shadows / data-render-particles，
以及本票新增的 data-render-bloom（full / half / off）、data-render-lights（场景点光源总数）与 data-render-anchor-lights
（其中色彩锚点的盏数）。画面结果只从玩家看得到的截图采样：色彩锚点牌心四周的光晕亮度（牌心位置取自画布的
data-billboard-points，与 data-anchor-x/y 同一布局像素空间），不写死像素。
T03 的 9 盏锚点点光源（每区 3 盏，无阴影）在低档不下发：点光源按片元计价，每盏都进全部受光材质的着色循环；
低档只留自发光牌面与倒影光带承载色编码（V3-T03）。三档的玩法与奖励完全一致由 T08 的同一存档三档对照守住，这里核对低档仍可操作。
不读取任何私有函数，不为视觉层新增调试接口。
"""

from __future__ import annotations

import json
import statistics
from io import BytesIO

import pytest
from PIL import Image
from playwright.sync_api import Page, expect

from conftest import ROOT, assert_projected_label_is_operable, wait_for_labels_settled
from test_t15_finale import callout, open_fresh_map, wait_for_canvas
from test_visual_region import open_map, region_button, wait_for_stable_anchors
from test_visual_tiers import canvas, choose_tier, start_trial_and_complete, wait_for_tier


pytestmark = pytest.mark.game

RESULTS = ROOT / "test-results"
REGION_VIEWS = {"dawn": "曙光港区", "system": "系统中枢", "abyss": "暗潮深渊"}
ANCHOR_LIGHTS_PER_REGION = 3
BLOOM_BY_TIER = {"high": "full", "mid": "full", "low": "half"}

# 色彩锚点牌心的页面坐标：data-billboard-points 形如 "dawn:x,y,x,y;system:…"，坐标相对地图区域的内容边缘（与 data-anchor-x/y 同一空间）。
BILLBOARD_POINTS_JS = """
() => {
  const field = document.querySelector('.zg-map-field');
  const box = field.getBoundingClientRect();
  const scale = box.width / field.offsetWidth;
  const out = {};
  for (const group of (document.querySelector('canvas.zg-map-canvas').dataset.billboardPoints || '').split(';')) {
    if (!group) continue;
    const [region, flat] = group.split(':');
    const numbers = flat.split(',').map(Number);
    out[region] = [];
    for (let index = 0; index + 1 < numbers.length; index += 2) {
      out[region].push([box.x + (field.clientLeft + numbers[index]) * scale, box.y + (field.clientTop + numbers[index + 1]) * scale]);
    }
  }
  return out;
}
"""


def halo_brightness(shot: bytes, points: dict[str, list[list[float]]], *, inner: int = 8, outer: int = 20) -> dict[str, float]:
    """每块色彩锚点牌心四周（半径 inner–outer 的圆环）的平均亮度，按区取均值：泛光把发光件的晕开到这一圈，锚点灯把墙照亮到这里。"""
    with Image.open(BytesIO(shot)) as image:
        luma = image.convert("L", (0.2126, 0.7152, 0.0722, 0))
    data = luma.tobytes()
    width, height = luma.size
    out = {}
    for region, coordinates in points.items():
        rings = []
        for x, y in coordinates:
            total = count = 0
            for dy in range(-outer, outer + 1):
                for dx in range(-outer, outer + 1):
                    squared = dx * dx + dy * dy
                    if inner * inner <= squared <= outer * outer:
                        px, py = int(x) + dx, int(y) + dy
                        if 0 <= px < width and 0 <= py < height:
                            total += data[py * width + px]
                            count += 1
            rings.append(total / max(1, count))
        out[region] = round(statistics.fmean(rings), 1)
    return out


def test_low_tier_declares_halved_bloom_off_sao_and_no_anchor_lights(game_page: Page, game_url: str) -> None:
    """高 / 中 / 低三档的公开声明：低档 data-render-sao=off、shadows=off、particles=half、bloom=half，锚点点光源 0 盏；
    高中两档 bloom=full、锚点 9 盏；低档场景点光源总数比高档少至少 9 盏。低档画面仍可操作：远处地标的标签照旧贴在建筑上方、
    可点击、不被面板盖住；设置里的状态行照实说明低档开关了什么。"""
    open_fresh_map(game_page, game_url)
    wait_for_canvas(game_page)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    lights = {}
    for tier in ("high", "mid", "low"):
        choose_tier(game_page, tier)
        wait_for_tier(game_page, tier)
        expect(canvas(game_page)).to_have_attribute("data-render-bloom", BLOOM_BY_TIER[tier])
        expect(canvas(game_page)).to_have_attribute("data-render-anchor-lights", "0" if tier == "low" else "9")
        lights[tier] = int(canvas(game_page).get_attribute("data-render-lights"))
        assert lights[tier] > 0, f"{tier} 档的场景里应有点光源：{lights}"
        if tier == "low":
            assert_projected_label_is_operable(game_page, "zero-gate", "零号城门")
    assert lights["high"] == lights["mid"], f"高中两档的光源配置应一致：{lights}"
    assert lights["high"] - lights["low"] >= ANCHOR_LIGHTS_PER_REGION * len(REGION_VIEWS), f"低档应撤掉全部锚点点光源：{lights}"

    game_page.get_by_role("region", name="世界地图", exact=True).get_by_role("button", name="设置", exact=True).click()
    status = game_page.get_by_role("status", name="渲染档位状态", exact=True)
    expect(status).to_contain_text("低档")
    expect(status).to_contain_text("泛光减半")
    game_page.get_by_role("dialog", name="设置", exact=True).get_by_role("button", name="完成", exact=True).click()


def test_low_tier_still_completes_a_trial_with_full_rewards(game_page: Page, game_url: str) -> None:
    """低档下从地图点地标、开详情、进入试炼并全对交卷：星级、正确数与金币照常入档，地标显示已精通——画面降级不动玩法。"""
    open_fresh_map(game_page, game_url)
    wait_for_canvas(game_page)
    callout(game_page).get_by_role("button", name="跳过引导", exact=True).click()
    choose_tier(game_page, "low")
    wait_for_tier(game_page, "low")
    wait_for_labels_settled(game_page)
    outcome = start_trial_and_complete(game_page)
    assert outcome["correct"] == 10 and outcome["stars"] == 3, outcome
    game_page.get_by_role("button", name="返回地图", exact=True).click()
    wait_for_tier(game_page, "low")
    expect(game_page.locator("[data-level-id='terminal-rift']")).to_have_attribute("data-state", "mastered")


def test_low_tier_glows_less_around_emissive_anchors_than_high_tier(game_page: Page, game_url: str) -> None:
    """画面结果：三个区域视图里，色彩锚点牌心四周的光晕在低档都比高档暗（泛光减半、锚点灯不下发）；
    各区实测写入 test-results/low-tier-halo.json，供交付报告引用。"""
    open_map(game_page, game_url, reduced=True)
    report = {"halo": {}}
    for tier in ("high", "low"):
        choose_tier(game_page, tier)
        wait_for_tier(game_page, tier)
        for region, name in REGION_VIEWS.items():
            region_button(game_page, name).click()
            expect(game_page.locator(".zg-map-field")).to_have_attribute("data-view", region)
            wait_for_stable_anchors(game_page, lead_ms=300)
            game_page.wait_for_timeout(700)
            points = game_page.evaluate(BILLBOARD_POINTS_JS)
            assert len(points[region]) == ANCHOR_LIGHTS_PER_REGION, f"{name} 应有三块色彩锚点：{points}"
            report["halo"].setdefault(region, {})[tier] = halo_brightness(game_page.screenshot(), {region: points[region]})[region]
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / "low-tier-halo.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    for region, name in REGION_VIEWS.items():
        assert report["halo"][region]["low"] < report["halo"][region]["high"], f"{name}：低档牌心四周的光晕应比高档暗：{report['halo'][region]}"
