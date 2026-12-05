"""视觉 V3-T02（规格 #86 §5–§6、工单 #88）：城市光云与湿地反光——「黑色大球」变成亮的大气件，水面真正反光。

城市光云（GLOSSARY「城市光云」「色编码」）：悬浮在区域上空、被该区人造光染色的半透明云层，按区域色编码染色——
曙光港区暖橙灰、系统中枢青绿灰、暗潮深渊品红灰。此前它是背对主光的受光椭球（半透明 0.36–0.42），62% 透出被遮蔽
压黑的水面，渲染成边缘生硬的黑团；现在它不受光（自发光）、边缘用径向渐变柔和衰减，云本体亮度不低于画面均值，
仍投下软阴影。各区声明的云色由区域模块导出 cloudColor（与 fogColor 同为公开数据）；云心投影写在画布
data-cloud-points 上（"dawn:x,y,x,y;system:…;abyss:…"，与标签的 data-anchor-x/y 同一布局像素空间），只在该处没有被标签盖住时才采样。
湿地反光：铺满画面的水面本色提亮、更镜面、自发光底色抬高，环境反射强度翻倍且环境贴图改从真实场景烘出（云与霓虹的自发光
进入环境贴图，水面才映出它们的颜色），保留并加强缓慢的法线扰动。等距低多边形管线没有屏幕空间反射，三区又沿 z 轴前后排开、
一区的镜面点常被下一区的平台挡住，所以霓虹点光源在水面镜面点处的倒影用贴在水面上的加色光带表现，并以画布
data-water-points（按等距视线把光源镜像到水面）为采样依据：跨四个视图找可见的反射点，那里可测得反射亮度。总览右侧空水面
（T01 实测均值 24.8）显著上升。采样方式同 test_visual_brightness：镜头停稳后截画布盒子做 Rec.709 统计，不写死像素位置。
不读取私有函数。
"""

from __future__ import annotations

import colorsys
from io import BytesIO

import pytest
from PIL import Image
from playwright.sync_api import Page

from test_visual_brightness import REGION_MODULES, VIEWS, canvas_brightness, channels, record, show_view
from test_visual_region import open_map


pytestmark = pytest.mark.game

# 色编码（规格 #86 §2）：曙光港区暖橙、系统中枢青绿、暗潮深渊品红。云色是各区带灰调的版本，色相仍落在该区扇区（HSV 度）。
CLOUD_HUE_SECTORS = {"dawn": (10, 60), "system": (130, 200), "abyss": (275, 350)}
CLOUD_HUE_GAP = 40.0
# 总览右侧空水面（画布盒子的比例，避开右上角的区域视图条）：T01 交付时实测均值 24.8，是画面最大的暗源。
OPEN_WATER_BOX = (0.70, 0.12, 0.97, 0.92)
OPEN_WATER_MEAN_FLOOR = 40.0
# 霓虹在水面的镜面反射点：窗口取反射点周围 ±REFLECTION_HALF 像素。倒影光带是细长的加色亮带，用高分位亮度
# （REFLECTION_PEAK_PERCENTILE）衡量它的亮核，应明显高于水面本体（40–50）。
REFLECTION_HALF = 16
REFLECTION_PEAK_PERCENTILE = 0.98
REFLECTION_PEAK_FLOOR = 100.0

SETTLE_JS = "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
# 投影坐标与标签的 data-anchor-x/y 同一布局像素空间（地图内容盒的布局尺寸，1366×768 下为 1468×620）；游戏界面可能整体
# 缩放（地图区域的 CSS 尺寸 ≠ 布局尺寸），按画布盒子的宽度比例换算成页面坐标——同 conftest 的 PROJECTED_ANCHOR_JS。
CANVAS_SCALE_JS = "node => node.getBoundingClientRect().width / node.offsetWidth"
# 采样点正上方的元素仍是画布本身才算没被标签盖住（与 conftest 的 CLICKABLE_JS 同一判据）。
UNCOVERED_JS = """
([x, y]) => document.elementFromPoint(x, y) === document.querySelector('canvas.zg-map-canvas')
"""


def settle(page: Page) -> None:
    page.evaluate(SETTLE_JS)


def canvas_box(page: Page) -> dict:
    box = page.locator("canvas.zg-map-canvas").bounding_box()
    assert box is not None, "地图画布不可见"
    return box


def projected_points(page: Page, name: str) -> dict[str, list[tuple[float, float]]]:
    """画布 data-<name>-points 上的投影结果（"dawn:x,y,x,y;system:…"，布局像素，原点在画布左上角）。"""
    text = page.locator("canvas.zg-map-canvas").get_attribute(f"data-{name}-points") or ""
    points: dict[str, list[tuple[float, float]]] = {}
    for group in text.split(";"):
        if not group:
            continue
        region, _, numbers = group.partition(":")
        values = [float(value) for value in numbers.split(",") if value]
        points[region] = list(zip(values[0::2], values[1::2]))
    return points


def uncovered_points(page: Page, points: list[tuple[float, float]]) -> list[dict]:
    """落在画布内且没有被标签盖住的投影点，换算成页面坐标。"""
    box = canvas_box(page)
    scale = page.locator("canvas.zg-map-canvas").evaluate(CANVAS_SCALE_JS)
    found = []
    for x, y in points:
        page_point = {"x": box["x"] + x * scale, "y": box["y"] + y * scale}
        inside = box["x"] + 24 < page_point["x"] < box["x"] + box["width"] - 24 and box["y"] + 24 < page_point["y"] < box["y"] + box["height"] - 24
        if inside and page.evaluate(UNCOVERED_JS, [page_point["x"], page_point["y"]]):
            found.append(page_point)
    return found


def luma_stats(page: Page, clip: dict, peak_percentile: float = 0.95) -> dict:
    """截图区域的 Rec.709 亮度：均值 RGB（转 HSV 取色相）、均值亮度与 peak_percentile 分位亮度。"""
    with Image.open(BytesIO(page.screenshot(clip=clip))) as image:
        rgb = image.convert("RGB")
        luma = rgb.convert("L", (0.2126, 0.7152, 0.0722, 0))
        pixels = rgb.width * rgb.height
        histogram = luma.histogram()
        total = sum(index * count for index, count in enumerate(histogram))
        threshold = pixels * peak_percentile
        seen = 0
        peak = 0
        for index, count in enumerate(histogram):
            seen += count
            if seen >= threshold:
                peak = index
                break
        mean_rgb = [sum(channel) / pixels for channel in zip(*rgb.getdata())]
    hue = colorsys.rgb_to_hsv(*(value / 255 for value in mean_rgb))[0] * 360
    return {"rgb": [round(value) for value in mean_rgb], "hue": round(hue, 1), "mean": round(total / pixels, 1), "peak": peak}


def window(page: Page, point: dict, half: int) -> dict:
    return {"x": point["x"] - half, "y": point["y"] - half, "width": half * 2, "height": half * 2}


def declared_cloud_color(page: Page, region: str) -> dict:
    hex_color = page.evaluate("name => window[name].cloudColor.toString(16).padStart(6, '0')", REGION_MODULES[region])
    hue = colorsys.rgb_to_hsv(*(value / 255 for value in channels(hex_color)))[0] * 360
    return {"hex": hex_color, "hue": round(hue, 1)}


def sampled_clouds(page: Page, region: str) -> list[dict]:
    """该区在当前视图里可见的每朵云：云心周围 9×9 的亮度与色相。"""
    samples = []
    for point in uncovered_points(page, projected_points(page, "cloud").get(region, [])):
        samples.append(luma_stats(page, window(page, point, 4)))
    return samples


def test_each_region_declares_its_own_cloud_color_code(game_page: Page, game_url: str) -> None:
    """三区各自导出云色 cloudColor：互不相同，且色相落在该区色编码的扇区里（暖橙 / 青绿 / 品红）。"""
    open_map(game_page, game_url, reduced=True)
    declared = {}
    for region in REGION_MODULES:
        declared[region] = declared_cloud_color(game_page, region)
        low, high = CLOUD_HUE_SECTORS[region]
        assert low <= declared[region]["hue"] <= high, f"{region} 的云色 {declared[region]['hex']} 色相 {declared[region]['hue']}° 不在该区色编码扇区 {low}–{high}°"
    assert len({entry["hex"] for entry in declared.values()}) == 3, f"三区云色应互不相同：{declared}"
    record("clouds", "declared", declared)


@pytest.mark.parametrize("region", list(REGION_MODULES))
def test_city_clouds_glow_with_their_region_color(game_page: Page, game_url: str, region: str) -> None:
    """区域视图里的城市光云：每朵可见的云，云本体亮度不低于画面均值，色相落在该区色编码扇区内——
    此前是背光受光椭球透出暗水面的黑团，比画面均值还暗。"""
    open_map(game_page, game_url, reduced=True)
    show_view(game_page, region)
    settle(game_page)
    frame = canvas_brightness(game_page)
    clouds = sampled_clouds(game_page, region)
    assert clouds, f"{region} 视图里没有一朵可见的城市光云可供采样"
    low, high = CLOUD_HUE_SECTORS[region]
    for cloud in clouds:
        assert cloud["mean"] >= frame["mean"], f"{region} 的云本体亮度 {cloud['mean']} 低于画面均值 {frame['mean']}：{cloud}"
        assert low <= cloud["hue"] <= high, f"{region} 的云色相 {cloud['hue']}° 不在该区色编码扇区 {low}–{high}°：{cloud}"
    record("clouds", region, {"frame_mean": frame["mean"], "clouds": clouds, "declared": declared_cloud_color(game_page, region)})


def test_cloud_colors_differ_between_regions(game_page: Page, game_url: str) -> None:
    """切换区域视图时画面里的云色随之变化：三区实际渲染出的云色两两至少相差 CLOUD_HUE_GAP 度。"""
    open_map(game_page, game_url, reduced=True)
    hues = {}
    for region in REGION_MODULES:
        show_view(game_page, region)
        settle(game_page)
        clouds = sampled_clouds(game_page, region)
        assert clouds, f"{region} 视图里没有一朵可见的城市光云可供采样"
        hues[region] = sum(cloud["hue"] for cloud in clouds) / len(clouds)
    names = list(hues)
    for index, first in enumerate(names):
        for second in names[index + 1 :]:
            gap = abs(hues[first] - hues[second])
            assert gap >= CLOUD_HUE_GAP, f"{first} 与 {second} 的云色相只差 {gap:.1f}°：{hues}"
    record("clouds", "regions", hues)


def test_open_water_in_the_overview_is_no_longer_a_dark_slab(game_page: Page, game_url: str) -> None:
    """地图总览右侧的空水面（T01 实测均值 24.8，最大暗源）随湿地反光显著上升：均值不低于 OPEN_WATER_MEAN_FLOOR。"""
    open_map(game_page, game_url, reduced=True)
    show_view(game_page, "overview")
    settle(game_page)
    box = canvas_box(page=game_page)
    fx0, fy0, fx1, fy1 = OPEN_WATER_BOX
    clip = {"x": box["x"] + box["width"] * fx0, "y": box["y"] + box["height"] * fy0, "width": box["width"] * (fx1 - fx0), "height": box["height"] * (fy1 - fy0)}
    water = luma_stats(game_page, clip)
    record("water", "overview_open", {**water, "box": OPEN_WATER_BOX, "before_mean": 24.8})
    assert water["mean"] >= OPEN_WATER_MEAN_FLOOR, f"总览右侧空水面均值 {water['mean']} 仍偏暗（下限 {OPEN_WATER_MEAN_FLOOR}，T01 实测 24.8）"


@pytest.mark.parametrize("region", list(REGION_MODULES))
def test_neon_lights_leave_measurable_reflections_on_the_water(game_page: Page, game_url: str, region: str) -> None:
    """该区的霓虹点光源在水面的镜面反射点（画布 data-water-points）周围有可测的反射亮斑：±REFLECTION_HALF 像素窗口的
    REFLECTION_PEAK_PERCENTILE 分位亮度不低于 REFLECTION_PEAK_FLOOR（水面本体在 40–50 之间，亮核来自倒影光带与低粗糙度的
    镜面高光）。三区沿 z 轴前后排开，一区的倒影常被下一区的平台挡住——所以要跨四个视图找可见的反射点，取其中最亮的一处，
    而不是固定在某一视图。"""
    open_map(game_page, game_url, reduced=True)
    best = None
    for view in VIEWS:
        show_view(game_page, view)
        settle(game_page)
        for point in uncovered_points(game_page, projected_points(game_page, "water").get(region, [])):
            sample = luma_stats(game_page, window(game_page, point, REFLECTION_HALF), peak_percentile=REFLECTION_PEAK_PERCENTILE)
            sample["view"] = view
            if best is None or sample["peak"] > best["peak"]:
                best = sample
    assert best is not None, f"{region} 的水面反射点在四个视图里都不可见"
    record("water", region, best)
    assert best["peak"] >= REFLECTION_PEAK_FLOOR, f"{region} 的水面在霓虹反射点没有可测的反射亮斑：{REFLECTION_PEAK_PERCENTILE:.0%} 分位 {best['peak']}（下限 {REFLECTION_PEAK_FLOOR}）：{best}"
