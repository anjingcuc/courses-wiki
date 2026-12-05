"""视觉 V3-T03（规格 #86 §2 / §7、工单 #89）：三区色编码与底色提亮——每区一个色彩身份，暗部是留给高饱和人造光的负空间。

色编码（GLOSSARY「色编码」）：每个区域拥有一个明确的色彩身份——曙光港区暖橙调靛蓝、系统中枢青绿偏琥珀、暗潮深渊品红偏紫
（不再是血红）——体现在天空底色（雾色）、云层染色与广告牌高亮上。雾色由区域模块导出 fogColor，T01 起按视图生效、T02 让云色
按区染色，本票只改雾色的色值：每区的相对亮度不低于约 0.25，色相落在该区的扇区里。亮度与亮度门槛（test_visual_brightness）
用同一把尺——8 位 sRGB 值的 Rec.709 加权亮度 / 255——所以「雾色亮度 0.25」就是「天空像素亮度 64」。此前的暗潮深渊雾色
0x3a2030 只有 0.15：最暗、最偏血红。
色彩锚点：每区 2–3 块高饱和自发光广告牌（曙光偏橙、中枢偏青绿、深渊偏品红），复用 aissop-lowpoly 的 billboard / drawBillboard
与 waterLights 机制（泼色 = 同色点光源照到周围的建筑与地面 + 水面倒影光带），HDR 倍率仍受 glowMaterial 的上限 3 约束。
牌心投影写在画布 data-billboard-points 上（"dawn:x,y,x,y;system:…"，与 data-cloud-points 同一布局像素空间），只在该处没有被
标签盖住时才采样。不读取任何私有函数，不为视觉层新增调试接口。
"""

from __future__ import annotations

import colorsys
from io import BytesIO

import pytest
from PIL import Image
from playwright.sync_api import Page

from conftest import REC_709, projected_points, settle
from test_visual_brightness import REGION_MODULES, canvas_brightness, channels, record, show_view
from test_visual_lightcloud import canvas_box, uncovered_points
from test_visual_region import open_map


pytestmark = pytest.mark.game

# 雾色的色编码（规格 #86 §4）：曙光港区暖橙调靛蓝、系统中枢青绿偏琥珀、暗潮深渊品红偏紫——色相落在该区扇区（HSV 度），
# 相对亮度（8 位 sRGB 值的 Rec.709 加权亮度 / 255，与亮度门槛同一把尺）不低于 FOG_LUMA_FLOOR。
FOG_HUE_SECTORS = {"dawn": (220, 250), "system": (155, 200), "abyss": (275, 330)}
FOG_LUMA_FLOOR = 0.25
# 三区的雾色是三种色彩身份：色相两两至少相差 FOG_HUE_GAP 度。
FOG_HUE_GAP = 40.0


def luma(hex_color: str) -> float:
    r, g, b = channels(hex_color)
    return (REC_709[0] * r + REC_709[1] * g + REC_709[2] * b) / 255


def hue(hex_color: str) -> float:
    return colorsys.rgb_to_hsv(*(value / 255 for value in channels(hex_color)))[0] * 360


def declared_color(page: Page, region: str, key: str) -> str:
    return page.evaluate("([name, key]) => window[name][key].toString(16).padStart(6, '0')", [REGION_MODULES[region], key])


def test_each_region_declares_its_color_code_in_fog(game_page: Page, game_url: str) -> None:
    """三区各自导出的雾色 fogColor：相对亮度不低于 FOG_LUMA_FLOOR，色相落在该区色编码的扇区里（暖橙调靛蓝 / 青绿偏琥珀 /
    品红偏紫），三区色相两两至少相差 FOG_HUE_GAP 度——雾色是天空底色，也是该区大面积的底调，必须有明度而不是近黑。"""
    open_map(game_page, game_url, reduced=True)
    declared = {}
    for region in REGION_MODULES:
        hex_color = declared_color(game_page, region, "fogColor")
        entry = {"hex": hex_color, "hue": round(hue(hex_color), 1), "luma": round(luma(hex_color), 3)}
        declared[region] = entry
        low, high = FOG_HUE_SECTORS[region]
        assert low <= entry["hue"] <= high, f"{region} 的雾色 {hex_color} 色相 {entry['hue']}° 不在该区色编码扇区 {low}–{high}°"
        assert entry["luma"] >= FOG_LUMA_FLOOR, f"{region} 的雾色 {hex_color} 相对亮度 {entry['luma']} 低于 {FOG_LUMA_FLOOR}"
    names = list(declared)
    for index, first in enumerate(names):
        for second in names[index + 1 :]:
            gap = abs(declared[first]["hue"] - declared[second]["hue"])
            assert gap >= FOG_HUE_GAP, f"{first} 与 {second} 的雾色色相只差 {gap:.1f}°：{declared}"
    record("fogcode", "declared", declared)


# 色彩锚点（规格 #86 §2「广告牌高亮」、工单 #89）：每区 2–3 块高饱和自发光广告牌，色相落在该区扇区（曙光偏橙 / 中枢偏青绿 /
# 深渊偏品红），牌面亮度不低于画面均值（它是光源）。HDR 倍率受 glowMaterial 的上限 3 约束。
ANCHOR_HUE_SECTORS = {"dawn": (15, 55), "system": (140, 200), "abyss": (280, 335)}
ANCHOR_COUNT = (2, 3)
# 牌面饱和度下限按区：橙与品红经 ACES 色调映射后仍然饱和（实测 0.5–0.6）；青绿不行——ACES 的输入矩阵把约三分之一的绿通道
# 折进红通道，青绿越亮越被压成近白（暗潮深渊把高动态范围光的最高通道压在 1.8 左右是同一条规律）。中枢的牌面因此只把
# HDR 倍率推到刚过泛光阈值，饱和度守住「不是白块」（实测约 0.25–0.35）。
ANCHOR_SATURATION_FLOOR = {"dawn": 0.45, "system": 0.2, "abyss": 0.45}
# 泼色：先从牌心向四边扫出牌面盒子（颜色与牌面相近的连续像素），再在盒子每一边外 SPLASH_NEAR..SPLASH_FAR 像素处各取一块
# （避开泛光晕主导的紧贴区）——贴墙的牌采到左右与上方的墙面，立柱的牌采到下方的地面，等距投影里靠前的建筑可能盖住其中
# 几边，所以取染得最强的那一边。该边的色相应比整幅画面更靠近牌面色相至少 SPLASH_HUE_GAIN 度，且自身带色（饱和度不低于
# SPLASH_TINT_FLOOR）——牌不是一张孤立的亮贴纸，它的颜色落到了周围。
BOARD_COLOR_TOLERANCE = 70.0
SPLASH_NEAR = 18
SPLASH_FAR = 30
SPLASH_HUE_GAIN = 15.0
SPLASH_TINT_FLOOR = 0.1


def hsv(rgb: tuple[float, ...]) -> tuple[float, float, float]:
    return colorsys.rgb_to_hsv(*(value / 255 for value in rgb))


def hue_of(rgb: tuple[float, ...]) -> float:
    return hsv(rgb)[0] * 360


def hue_distance(first: float, second: float) -> float:
    gap = abs(first - second)
    return min(gap, 360 - gap)


def mean_rgb(page: Page, clip: dict) -> tuple[float, ...]:
    with Image.open(BytesIO(page.screenshot(clip=clip))) as image:
        rgb = image.convert("RGB")
        return tuple(round(sum(channel) / (rgb.width * rgb.height)) for channel in zip(*rgb.getdata()))


def board_sides(page: Page, point: dict, face: tuple[float, ...]) -> dict[str, tuple[float, ...]]:
    """牌面四周（盒子每边外 SPLASH_NEAR..SPLASH_FAR 像素）的平均颜色：left / right / above / below。
    牌面盒子从牌心向四边扫出：颜色与牌面相近（RGB 距离不超过 BOARD_COLOR_TOLERANCE）的连续像素就是牌面；沿几条平行线各扫
    一次取最远，免得停在牌面的暗色斜纹上。"""
    half_w, half_h = 80, 60
    with Image.open(BytesIO(page.screenshot(clip={"x": point["x"] - half_w, "y": point["y"] - half_h, "width": half_w * 2, "height": half_h * 2}))) as image:
        rgb = image.convert("RGB")
        width, height = rgb.size
        pixels = rgb.load()
    center = (half_w, half_h)

    def close(x: int, y: int) -> bool:
        if not (0 <= x < width and 0 <= y < height):
            return False
        r, g, b = pixels[x, y]
        return ((r - face[0]) ** 2 + (g - face[1]) ** 2 + (b - face[2]) ** 2) ** 0.5 <= BOARD_COLOR_TOLERANCE

    def extent(dx: int, dy: int, lines: tuple[int, ...]) -> int:
        best = 0
        for offset in lines:
            step = 1
            while step < 60 and close(center[0] + dx * step + (offset if dx == 0 else 0), center[1] + dy * step + (offset if dy == 0 else 0)):
                step += 1
            best = max(best, step - 1)
        return best

    left, right = extent(-1, 0, (-3, 0, 3)), extent(1, 0, (-3, 0, 3))
    up, down = extent(0, -1, (-6, 0, 6)), extent(0, 1, (-6, 0, 6))

    def side_mean(box: tuple[int, int, int, int]) -> tuple[float, ...]:
        r = g = b = 0
        for x in range(box[0], box[2]):
            for y in range(box[1], box[3]):
                r += pixels[x, y][0]
                g += pixels[x, y][1]
                b += pixels[x, y][2]
        count = max(1, (box[2] - box[0]) * (box[3] - box[1]))
        return (r / count, g / count, b / count)

    x0, y0 = center
    return {
        "left": side_mean((x0 - left - SPLASH_FAR, y0 - 6, x0 - left - SPLASH_NEAR, y0 + 6)),
        "right": side_mean((x0 + right + SPLASH_NEAR, y0 - 6, x0 + right + SPLASH_FAR, y0 + 6)),
        "above": side_mean((x0 - 8, y0 - up - SPLASH_FAR, x0 + 8, y0 - up - SPLASH_NEAR)),
        "below": side_mean((x0 - 8, y0 + down + SPLASH_NEAR, x0 + 8, y0 + down + SPLASH_FAR)),
    }


def patch(page: Page, point: dict, size: tuple[int, int]) -> tuple[float, ...]:
    return mean_rgb(page, {"x": point["x"] - size[0] / 2, "y": point["y"] - size[1] / 2, "width": size[0], "height": size[1]})


@pytest.mark.parametrize("region", list(REGION_MODULES))
def test_each_region_has_color_anchor_billboards_that_splash_their_color(game_page: Page, game_url: str, region: str) -> None:
    """区域视图里该区有 2–3 块色彩锚点广告牌（牌心投影在画布 data-billboard-points 上）：每块可见的牌面带该区色相、够饱和、
    亮度不低于画面均值；牌面四周至少一边比整幅画面更靠近牌面色相——锚点向周围泼色，暗部是留给它的负空间。"""
    open_map(game_page, game_url, reduced=True)
    show_view(game_page, region)
    settle(game_page)
    frame = canvas_brightness(game_page)
    points = projected_points(game_page, "billboard").get(region, [])
    low, high = ANCHOR_COUNT
    assert low <= len(points) <= high, f"{region} 应有 {low}–{high} 块色彩锚点广告牌，实际 {len(points)}"
    visible = uncovered_points(game_page, points)
    assert visible, f"{region} 视图里没有一块可见的色彩锚点广告牌可供采样"
    box = canvas_box(game_page)
    frame_rgb = mean_rgb(game_page, {"x": box["x"] + 1, "y": box["y"] + 1, "width": box["width"] - 2, "height": box["height"] - 2})
    frame_hue = hue_of(frame_rgb)
    low, high = ANCHOR_HUE_SECTORS[region]
    samples = []
    for point in visible:
        face = patch(game_page, point, (6, 4))
        face_hue, saturation, _ = hsv(face)
        face_hue *= 360
        face_luma = REC_709[0] * face[0] + REC_709[1] * face[1] + REC_709[2] * face[2]
        sides = {name: {"rgb": tuple(round(value) for value in rgb), "hue": round(hue_of(rgb), 1), "saturation": round(hsv(rgb)[1], 2)} for name, rgb in board_sides(game_page, point, face).items()}
        tinted = [(hue_distance(frame_hue, face_hue) - hue_distance(side["hue"], face_hue), name) for name, side in sides.items() if side["saturation"] >= SPLASH_TINT_FLOOR]
        gain, best = max(tinted, default=(-1.0, "none"))
        samples.append({"face": face, "hue": round(face_hue, 1), "saturation": round(saturation, 2), "luma": round(face_luma, 1), "sides": sides, "splash_side": best, "splash_gain": round(gain, 1)})
        assert low <= face_hue <= high, f"{region} 的广告牌色相 {face_hue:.1f}° 不在该区扇区 {low}–{high}°：{samples[-1]}"
        assert saturation >= ANCHOR_SATURATION_FLOOR[region], f"{region} 的广告牌饱和度 {saturation:.2f} 低于 {ANCHOR_SATURATION_FLOOR[region]}：{samples[-1]}"
        assert face_luma >= frame["mean"], f"{region} 的广告牌亮度 {face_luma:.1f} 低于画面均值 {frame['mean']}：{samples[-1]}"
        assert gain >= SPLASH_HUE_GAIN, f"{region} 的广告牌没有向周围泼色：四周染得最强的一边（{best}）的色相只比整幅画面靠近牌面 {gain:.1f}°（下限 {SPLASH_HUE_GAIN}°）：{samples[-1]}"
    record("anchors", region, {"frame_mean": frame["mean"], "frame_rgb": frame_rgb, "count": len(points), "samples": samples})
