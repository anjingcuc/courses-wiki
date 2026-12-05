"""视觉 V3-T01（规格 #86 §8、工单 #87）：亮度门槛——「不阴暗」是像素数字。

三个渲染缺陷（环境光遮蔽参数写在渲染器不读的位置、泛光阈值远高于场景里任何像素、三区雾色只有一区被读取）修复后：
地图总览与三区视图的画面里，亮度低于 20 的像素不超过 15%（已守住）；画面均值不低于 70 由曙光港区与系统中枢守住（V3-T03 后
76.4 / 78.1），地图总览（63.1）与暗潮深渊（69.2）仍是已知未达项（xfail strict；剩余暗源是水面的结构占比与只吃到环境光的坑底，
见 XFAIL_MEAN）；发光件的 HDR 辐射越过泛光阈值（线性 1.0）并经 ACES 曝光到达画面上的对应电平；
每个区域视图取自己的雾色，地图总览取三区中间调，可从画布的 data-fog-color 观察。采样只走玩家看得到的画面：
镜头停稳后截取画布盒子（按画布的页面盒子取，不写死像素）做 Rec.709 加权统计，或紧接游戏自己的动画帧用
readPixels 读回画布；各视图实测写入 test-results/map-brightness.json，供交付报告与后续工单量化暗源。
不读取任何私有函数，不为视觉层新增调试接口。
"""

from __future__ import annotations

import json
from io import BytesIO

import pytest
from PIL import Image
from playwright.sync_api import Page, expect

from conftest import ROOT
from test_visual_region import open_map, region_button, wait_for_stable_anchors


pytestmark = pytest.mark.game

RESULTS = ROOT / "test-results"
REPORT_PATH = RESULTS / "map-brightness.json"
REPORT: dict = {}

# 门槛（规格 #86 §8）：亮度低于 20 的像素占比不超过 15%，画面均值亮度不低于 70。
DARK_LEVEL = 20
DARK_SHARE_LIMIT = 0.15
MEAN_FLOOR = 70
# 泛光：阈值 1.0（线性 HDR，大于它才晕开），画面里至少有一批像素到达它；「一批」按画布像素的 0.2% 计。
BLOOM_THRESHOLD = 1.0
BLOOM_BATCH_SHARE = 0.002
TONE_MAPPING_EXPOSURE = 1.1

VIEWS = {"overview": "地图总览", "dawn": "曙光港区", "system": "系统中枢", "abyss": "暗潮深渊"}
REGION_MODULES = {"dawn": "ZhiyuRegionDawn", "system": "ZhiyuRegionSystem", "abyss": "ZhiyuRegionAbyss"}

# 紧接在游戏自己的动画帧之后读回画布：游戏的循环在回调末尾登记下一帧，这里在两帧之间登记，于是同帧内总排在它后面，
# drawingBuffer 仍是刚绘制的画面（合成之后会被清空）。连续读 8 帧取最大值，避开信号灯的闪烁。
READ_PIXELS_JS = """
(level) => new Promise((resolve) => {
  const canvas = document.querySelector('canvas.zg-map-canvas');
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  const pixels = new Uint8Array(width * height * 4);
  let best = 0;
  let frames = 8;
  function sample() {
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] >= level || pixels[i + 1] >= level || pixels[i + 2] >= level) count += 1;
    }
    best = Math.max(best, count);
    if (frames-- > 1) requestAnimationFrame(sample);
    else resolve({ width, height, above: best });
  }
  requestAnimationFrame(sample);
})
"""

# 切换视图后逐帧记录画布上的雾色（去重），用来核对过渡是一段插值而不是直切。
FOG_TRACE_JS = """
(ms) => new Promise((resolve) => {
  const canvas = document.querySelector('canvas.zg-map-canvas');
  const seen = [];
  const start = performance.now();
  function tick() {
    const value = canvas.dataset.fogColor;
    if (seen[seen.length - 1] !== value) seen.push(value);
    if (performance.now() - start < ms) requestAnimationFrame(tick);
    else resolve(seen);
  }
  requestAnimationFrame(tick);
})
"""


def record(section: str, key: str, value: dict) -> None:
    """把一组实测数字并入报告文件：任一用例失败后报告里仍留着已测得的数字。"""
    REPORT.setdefault(section, {})[key] = value
    RESULTS.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(REPORT, ensure_ascii=False, indent=2), encoding="utf-8")


def show_view(page: Page, view: str) -> None:
    region_button(page, VIEWS[view]).click()
    expect(page.locator(".zg-map-field")).to_have_attribute("data-view", view)


def canvas_brightness(page: Page) -> dict:
    """画布区域的亮度统计（玩家看到的画面，含贴附的标签与视图条）：Rec.709 均值亮度与低于 DARK_LEVEL 的像素占比。"""
    box = page.locator("canvas.zg-map-canvas").bounding_box()
    assert box is not None, "地图画布不可见"
    # 内缩 1px 去掉画布自己的描边；盒子按画布的页面盒子取，随视口与界面缩放变化。
    shot = page.screenshot(clip={"x": box["x"] + 1, "y": box["y"] + 1, "width": box["width"] - 2, "height": box["height"] - 2})
    with Image.open(BytesIO(shot)) as image:
        luma = image.convert("RGB").convert("L", (0.2126, 0.7152, 0.0722, 0))
    histogram = luma.histogram()
    total = luma.width * luma.height
    return {
        "mean": round(sum(level * count for level, count in enumerate(histogram)) / total, 1),
        "dark_share": round(sum(histogram[:DARK_LEVEL]) / total, 4),
        "size": list(luma.size),
    }


def tone_mapped_level(linear: float) -> int:
    """线性 HDR 值经 three.js 的 ACESFilmicToneMapping（曝光 1.1）与 sRGB 编码后的输出电平（0–255）。

    灰阶输入下 ACES 输入 / 输出矩阵的行和都是 1，只剩 RRTAndODTFit 这条曲线；泛光阈值 1.0 落在约 229：
    画布上任一通道到达这个电平，说明该处至少有一个颜色通道的 HDR 辐射越过了泛光阈值（发光件的顶点色按通道写）。"""
    value = linear * TONE_MAPPING_EXPOSURE / 0.6
    fitted = (value * (value + 0.0245786) - 0.000090537) / (value * (0.983729 * value + 0.4329510) + 0.238081)
    srgb = 12.92 * fitted if fitted <= 0.0031308 else 1.055 * fitted ** (1 / 2.4) - 0.055
    return round(min(1.0, max(0.0, srgb)) * 255)


def fog_color(page: Page) -> str:
    return page.locator("canvas.zg-map-canvas").get_attribute("data-fog-color")


def channels(hex_color: str) -> tuple[int, ...]:
    return tuple(int(hex_color[index : index + 2], 16) for index in (0, 2, 4))


@pytest.mark.parametrize("view", list(VIEWS))
def test_map_views_have_no_large_dark_areas(game_page: Page, game_url: str, view: str) -> None:
    """地图总览与三区视图（减少动态效果下镜头即时切换、画面静止）里，亮度低于 20 的像素不超过 15%——
    守住「没有大片死黑」：此前环境光遮蔽的遮蔽量超过 1，水面与接触区整片被压成纯黑（38–44%）。"""
    open_map(game_page, game_url, reduced=True)
    show_view(game_page, view)
    game_page.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    stats = canvas_brightness(game_page)
    record("brightness", view, stats)
    assert stats["dark_share"] <= DARK_SHARE_LIMIT, f"{VIEWS[view]}阴暗：亮度低于 {DARK_LEVEL} 的像素占 {stats['dark_share']:.1%}（上限 {DARK_SHARE_LIMIT:.0%}）"


# 已知未达项（规格 #86 §8 的第二道门槛）：T01 交付时四视图实测 41.4 / 57.0 / 59.7 / 48.6，四条全部 xfail。T02（城市光云与
# 湿地反光）提亮后曙光港区 72.9、系统中枢 72.2 越过 70——标记摘除，成为正式回归。T03（三区色编码与底色提亮）接管剩余暗源：
# 道路、崖面、台地侧面与坑底岩面从近黑提到中灰，雾色按区提到相对亮度 0.25 以上，每区再加 2–3 块带同色点光源的广告牌锚点——
# 曙光港区 76.4、系统中枢 78.1；地图总览 57.5 → 63.1、暗潮深渊 61.0 → 69.2 仍差一线，门槛不放宽，两条继续 xfail（strict）。
# 剩余暗源已不是近黑材质（四视图亮度低于 20 的像素都不超过 1.5%），而是画面本身的结构：总览约 57% 的画面是水面、本体 48 左右
# （T02 的湿地反光，夜空很暗，环境反射只给水面添几分亮度，自发光底色再提就会变成亮得发假的色块）；深渊视图约两成是水面、
# 另有背对主光的中枢甲板侧面，坑底岩面反照率已与建筑墙体同级（再提就分不开地面与建筑），只吃到环境光。实测见 test-results/map-brightness.json。
XFAIL_MEAN = pytest.mark.xfail(
    strict=True,
    reason="画面均值亮度尚未到 70（T03 后总览 63.1、暗潮深渊 69.2）：剩余暗源是水面的结构占比与只吃到环境光的坑底，不是近黑材质，见 test-results/map-brightness.json",
)
MEAN_VIEWS = [
    pytest.param("overview", marks=XFAIL_MEAN),
    "dawn",
    "system",
    pytest.param("abyss", marks=XFAIL_MEAN),
]


@pytest.mark.parametrize("view", MEAN_VIEWS)
def test_map_views_are_bright_on_average(game_page: Page, game_url: str, view: str) -> None:
    """地图总览与三区视图的画面均值亮度不低于 70（规格 #86 §8）。采样方式同上一条用例。"""
    open_map(game_page, game_url, reduced=True)
    show_view(game_page, view)
    game_page.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    stats = canvas_brightness(game_page)
    record("brightness", view, stats)
    assert stats["mean"] >= MEAN_FLOOR, f"{VIEWS[view]}偏暗：均值亮度 {stats['mean']}（下限 {MEAN_FLOOR}）"


def test_emissive_parts_reach_the_bloom_threshold(game_page: Page, game_url: str) -> None:
    """泛光阈值 1.0 落在 HDR 范围内：四个视图里都有一批像素的通道电平到达阈值经 ACES 曝光后的输出值，
    即霓虹窗格、广告牌与光柱的 HDR 辐射确实越过了泛光阈值（此前阈值 50 高于场景里任何像素，泛光从未生效）。"""
    level = tone_mapped_level(BLOOM_THRESHOLD)
    assert 220 <= level <= 235, f"泛光阈值的输出电平应在 220–235 之间，实际 {level}"
    open_map(game_page, game_url, reduced=False)
    for view in VIEWS:
        show_view(game_page, view)
        wait_for_stable_anchors(game_page)
        sample = game_page.evaluate(READ_PIXELS_JS, level)
        share = sample["above"] / (sample["width"] * sample["height"])
        record("bloom", view, {"level": level, "above": sample["above"], "share": round(share, 4)})
        assert share >= BLOOM_BATCH_SHARE, f"{VIEWS[view]}没有一批像素到达泛光阈值：{sample['above']} 像素（{share:.2%}）"


def test_each_region_view_takes_its_own_fog_color(game_page: Page, game_url: str) -> None:
    """三区雾色各自生效：区域视图的雾色等于该区模块导出的 fogColor，三区互不相同；地图总览取三区中间调——
    与三区都不同，且每个通道落在三区之间。减少动态效果下切换是直切。"""
    open_map(game_page, game_url, reduced=True)
    region_colors = {}
    for region, module in REGION_MODULES.items():
        show_view(game_page, region)
        exported = game_page.evaluate("name => window[name].fogColor.toString(16).padStart(6, '0')", module)
        shown = fog_color(game_page)
        record("fog", region, {"shown": shown, "exported": exported})
        assert shown == exported, f"{VIEWS[region]}视图的雾色应为该区导出的 {exported}，实际 {shown}"
        region_colors[region] = shown
    assert len(set(region_colors.values())) == 3, f"三区雾色应互不相同：{region_colors}"

    show_view(game_page, "overview")
    overview = fog_color(game_page)
    record("fog", "overview", {"shown": overview, "regions": region_colors})
    assert overview not in region_colors.values(), f"地图总览应取三区中间调，而不是某一区的雾色：{overview}"
    for index, name in enumerate("RGB"):
        low = min(channels(color)[index] for color in region_colors.values())
        high = max(channels(color)[index] for color in region_colors.values())
        assert low <= channels(overview)[index] <= high, f"总览雾色的{name}通道应落在三区之间（{low}–{high}），实际 {overview}"


def test_fog_color_cross_fades_between_views(game_page: Page, game_url: str) -> None:
    """切换区域视图时雾色是一段线性插值（约 600ms）而不是直切：逐帧记录到的雾色介于起点与终点之间，最终停在该区雾色。"""
    open_map(game_page, game_url, reduced=False)
    show_view(game_page, "dawn")
    wait_for_stable_anchors(game_page)
    start = fog_color(game_page)
    game_page.evaluate("ms => { window.__fogTrace = (%s)(ms); }" % FOG_TRACE_JS.strip(), 1400)
    show_view(game_page, "system")
    trace = game_page.evaluate("window.__fogTrace")
    target = game_page.evaluate("name => window[name].fogColor.toString(16).padStart(6, '0')", REGION_MODULES["system"])
    record("fog", "transition", {"from": start, "trace": trace, "to": target})
    assert trace[0] == start, f"过渡应从曙光港区的雾色出发：{trace}"
    assert trace[-1] == target, f"过渡应停在该区雾色 {target}：{trace}"
    between = [value for value in trace if value not in (start, target)]
    assert len(between) >= 2, f"雾色切换应是逐帧插值而不是直切：{trace}"
