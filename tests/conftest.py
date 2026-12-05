"""构建产物浏览器测试夹具：仅通过真实 /courses-wiki/ 子路径提供页面。"""

from __future__ import annotations

import datetime as dt
import os
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pytest
from PIL import Image, ImageChops, ImageDraw, ImageStat
from playwright.sync_api import Page, expect


ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
PREFIX = "/courses-wiki/"
SCREENSHOTS = ROOT / "tests" / "game" / "screenshots"
BASELINE_DIR = SCREENSHOTS / "baseline"
DELIVERED_DIR = SCREENSHOTS / "delivered"

# 截图比对容差：逐通道像素均方差（MSE，0–255 标度，RGB 三通道平均）。
# 标定依据（同一台机器、同一夹具，1366×768，见 tests/game/test_visual_baseline.py）：
#   - 同一构建两次采集：MSE = 0（字节级一致），任何非零偏差都来自渲染结果本身；
#   - r185 重调光强后相对 r149 基线的残差：地图 10.8、Python 演示 5.4。残差来自色彩管线迁移本身
#     （旧管线在 sRGB 数值空间做光照、高光逐通道裁剪发白；新管线线性空间计算后 sRGB 输出），不是观感回归；
#   - 只按 π 倍标定而不做截图比对：地图 69.5、演示 61.1；完全不标定：地图 185.8、演示 61.1——都会被拒。
#   阈值取残差的 ≈2.2 倍，既吸收字体回退等平台差异，又低于最小的人为错标定一个数量级。
# 画布贴图漏标 sRGB 只让文字变淡，在整幅 MSE 里仅 +3，抓不住；由测试里的两条局部断言兜底。
# 基线来源：objects-1366x768 仍是三维库升级前（r149）采集；map-1366x768 在视觉 T02 重定——地标标签改为
# 三维投影贴附、取景与行距按投影重排后画面必然变化（相对旧基线 MSE 2740），这是预期的对位变化而非回归；
# 此后 T03（曙光港区）、T04（系统中枢）、T05（暗潮深渊坑洞与档案石碑，相对 T04 基线 MSE 1163）各随区域重建重定一次，
# V3-T04（终端层直角化：顶栏与地图视口的区域码）再随界面重定一次，
# 每次重定它守住的是「当前三大区域的投影布局与地貌」本身；Python 演示基线始终不动。
BASELINE_MSE_LIMIT = 24.0

# objects.html 的 320 颗星尘与游戏地图的漂浮粒子都由 Math.random() 生成，每次加载不同；
# 预置一个确定性的 PRNG（mulberry32），让同一夹具采集字节级一致。
SEEDED_RANDOM_JS = """
(() => {
  let seed = 0x9e3779b9 >>> 0;
  Math.random = function () {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})();
"""
FROZEN_CLOCK_START = dt.datetime(2026, 1, 1, tzinfo=dt.timezone.utc)


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    report = outcome.get_result()
    setattr(item, f"rep_{report.when}", report)


@pytest.fixture(scope="session")
def browser_type_launch_args(browser_type_launch_args):
    """Windows 上让无头 Chromium 走本机 GPU（ANGLE/D3D11），而不是 SwiftShader 软件渲染。

    视觉 T03 起地图启用阴影、环境光遮蔽与泛光后处理：软件渲染下每帧要数百毫秒，Playwright 的点击会因
    元素两帧间位置不稳定而等待，整套用例逼近超时；GPU 下同一场景以正常帧率运行，交付截图也是玩家实际看到的
    高档画面。没有 GPU 的环境（CI、其它系统）保持默认参数。设 GAME_TEST_GPU=0 可强制回到软件渲染。
    """
    args = list(browser_type_launch_args.get("args", []))
    if sys.platform == "win32" and os.environ.get("GAME_TEST_GPU", "1") != "0":
        args += ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]
    return {**browser_type_launch_args, "args": args}


@pytest.fixture(scope="session")
def game_server():
    """在随机空闲端口上把 site/ 映射为部署子路径，而非站点根路径。"""
    if not (SITE / "aissop" / "index.html").is_file():
        raise RuntimeError("缺少构建产物；请先运行 uv run mkdocs build")

    site = SITE.resolve()

    class PrefixHandler(SimpleHTTPRequestHandler):
        def translate_path(self, path):
            url_path = unquote(urlsplit(path).path)
            if url_path == PREFIX.rstrip("/"):
                relative = ""
            elif url_path.startswith(PREFIX):
                relative = url_path[len(PREFIX) :]
            else:
                return str(site / "__outside_courses_wiki_prefix__")

            target = site
            for part in relative.split("/"):
                if part in ("", ".", ".."):
                    continue
                target = target / part
            return str(target)

        def log_message(self, format, *args):  # noqa: A002 - stdlib callback name
            return

    # 高负载下整套 180+ 浏览器用例会同时打开数十个连接：加大监听队列，避免本机静态服务拒绝连接造成偶发启动超时。
    class Server(ThreadingHTTPServer):
        daemon_threads = True
        request_queue_size = 128

    server = Server(("127.0.0.1", 0), PrefixHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}{PREFIX}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


@pytest.fixture
def game_url(game_server):
    return f"{game_server}aissop/"


@pytest.fixture
def game_page(page, request):
    """提供可见 UI 接缝，并在失败时保留截图和控制台诊断。"""
    page.set_viewport_size({"width": 1366, "height": 768})
    # 统一等待策略：所有定位器动作共用同一超时；高负载下 Three.js 加载与文件选择器偶发超过 10 秒，
    # 放宽到 20 秒只改变等待上限，不放宽任何断言。
    page.set_default_timeout(20_000)
    page.set_default_navigation_timeout(30_000)
    # expect() 有独立的 5 秒默认超时：套件第一条用例要冷启动整张三维地图（着色器编译 + 首帧，T05 起三区约 4–7 秒），
    # 与定位器动作一样放宽到 20 秒——只改变等待上限，不放宽任何断言。
    expect.set_options(timeout=20_000)
    diagnostics: list[str] = []
    page.on("console", lambda message: diagnostics.append(f"console.{message.type}: {message.text}"))
    page.on("pageerror", lambda error: diagnostics.append(f"pageerror: {error}"))
    yield page

    report = getattr(request.node, "rep_call", None)
    if report is not None and report.failed:
        output = ROOT / "test-results"
        output.mkdir(parents=True, exist_ok=True)
        stem = request.node.name.replace("/", "_").replace("\\", "_")
        try:
            page.screenshot(path=str(output / f"{stem}.png"), full_page=True)
        except Exception as error:  # 浏览器本身失败时仍保留已有日志
            diagnostics.append(f"screenshot error: {error}")
        (output / f"{stem}.log").write_text("\n".join(diagnostics), encoding="utf-8")

    critical = [
        line for line in diagnostics
        if line.startswith("pageerror:")
        or (line.startswith("console.error:") and "Failed to load resource" not in line)
    ]
    if critical and (report is None or not report.failed):
        pytest.fail("浏览器出现未处理错误：\n" + "\n".join(critical))


@pytest.fixture
def scene_page(game_page):
    """在 game_page 之上固定三维场景的随机源：种子化 Math.random，视口 1366×768 已由 game_page 设定。"""
    game_page.add_init_script(SEEDED_RANDOM_JS)
    return game_page


@pytest.fixture
def frozen_scene_page(scene_page):
    """冻结页面时钟：rAF、setTimeout、GSAP 只在 page.clock.run_for 时推进。

    objects.html 的相机无输入时静止、动画纯帧计数驱动，冻结后画面是「已渲染帧数」的确定函数。
    游戏地图不要用本夹具：Material 订阅 document$ 时的 setTimeout(boot, 0) 会被推迟到 run_for 才触发并重建游戏。
    """
    scene_page.clock.install(time=FROZEN_CLOCK_START)
    scene_page.clock.pause_at(FROZEN_CLOCK_START + dt.timedelta(seconds=1))
    return scene_page


def mean_squared_error(current: bytes, reference: bytes, mask: Image.Image | None = None) -> float:
    """逐通道像素均方差（0–255 标度），RGB 三通道平均；mask 为可选的 8 位区域掩码（255 参与统计）。"""
    with Image.open(BytesIO(current)) as image:
        actual = image.convert("RGB")
    with Image.open(BytesIO(reference)) as image:
        expected = image.convert("RGB")
    assert actual.size == expected.size, f"截图尺寸不同：{actual.size} 与基线 {expected.size}"
    difference = ImageChops.difference(actual, expected)
    if mask is not None:
        return sum(value * value for value in ImageStat.Stat(difference, mask=mask).rms) / 3
    histogram = difference.histogram()
    pixels = actual.size[0] * actual.size[1]
    total = 0
    for channel in range(3):
        total += sum(value * value * count for value, count in enumerate(histogram[channel * 256 : (channel + 1) * 256]))
    return total / (3 * pixels)


def ring_mask(size: tuple[int, int], center: tuple[int, int], inner: int, outer: int) -> Image.Image:
    """以 center 为圆心、半径 inner..outer 的圆环掩码，用于只统计光晕环区域。"""
    mask = Image.new("L", size, 0)
    draw = ImageDraw.Draw(mask)
    cx, cy = center
    draw.ellipse((cx - outer, cy - outer, cx + outer, cy + outer), fill=255)
    draw.ellipse((cx - inner, cy - inner, cx + inner, cy + inner), fill=0)
    return mask


# Rec.709 亮度加权的系数：最暗像素、亮度门槛、云与锚点光晕的采样共用同一把尺（PIL 的 convert("L", matrix) 与逐像素计算都用它）。
REC_709 = (0.2126, 0.7152, 0.0722, 0)


def rec709_luma(image: Image.Image) -> Image.Image:
    """RGB 截图转 Rec.709 加权亮度的 8 位灰度图。"""
    return image.convert("L", REC_709)


def darkest_luminance(shot: bytes, box: tuple[int, int, int, int]) -> float:
    """区域內最暗像素的亮度（Rec.709），用来断言标签文字没有被色彩空间问题冲淡。"""
    with Image.open(BytesIO(shot)) as image:
        region = image.convert("RGB").crop(box)
    raw = region.tobytes()
    return min(REC_709[0] * raw[i] + REC_709[1] * raw[i + 1] + REC_709[2] * raw[i + 2] for i in range(0, len(raw), 3))


class ScreenshotBaseline:
    """固定机位截图与入库基线的像素比对；SCREENSHOT_RECORD=baseline|delivered 时把本次采集写入对应目录。"""

    def assert_matches(self, name: str, shot: bytes, mask: Image.Image | None = None, limit: float = BASELINE_MSE_LIMIT) -> float:
        record = os.environ.get("SCREENSHOT_RECORD")
        if record == "baseline":
            self._write(BASELINE_DIR, name, shot)
        elif record == "delivered":
            self._write(DELIVERED_DIR, name, shot)
        reference = BASELINE_DIR / f"{name}.png"
        if not reference.is_file():
            pytest.fail(f"缺少基线 {reference.relative_to(ROOT)}；先在升级前用 SCREENSHOT_RECORD=baseline 采集并入库")
        mse = mean_squared_error(shot, reference.read_bytes(), mask)
        scope = "区域" if mask is not None else "整幅"
        if mse > limit:
            if mask is None:
                self._write_diff(name, shot, reference.read_bytes())
            pytest.fail(f"{name} 与基线{scope}偏差 MSE={mse:.2f} 超过容差 {limit}；差异图见 test-results/{name}-diff.png")
        return mse

    @staticmethod
    def reference(name: str) -> bytes:
        return (BASELINE_DIR / f"{name}.png").read_bytes()

    @staticmethod
    def darkest(shot: bytes, box: tuple[int, int, int, int]) -> float:
        return darkest_luminance(shot, box)

    @staticmethod
    def ring_mask(center: tuple[int, int], inner: int, outer: int) -> Image.Image:
        """1366×768 画面里以 center 为圆心、半径 inner..outer 的圆环掩码，用于只统计光晕环区域。"""
        return ring_mask((1366, 768), center, inner, outer)

    @staticmethod
    def _write(directory: Path, name: str, shot: bytes) -> None:
        directory.mkdir(parents=True, exist_ok=True)
        (directory / f"{name}.png").write_bytes(shot)

    @staticmethod
    def _write_diff(name: str, current: bytes, reference: bytes) -> None:
        output = ROOT / "test-results"
        output.mkdir(parents=True, exist_ok=True)
        with Image.open(BytesIO(current)) as image:
            actual = image.convert("RGB")
        with Image.open(BytesIO(reference)) as image:
            expected = image.convert("RGB")
        ImageChops.difference(actual, expected).point(lambda value: min(255, value * 8)).save(output / f"{name}-diff.png")


@pytest.fixture
def baseline():
    return ScreenshotBaseline()


# ---------- 视觉 T02：节点由三维投影驱动 ----------
# 地图进入三维模式后，投影层每帧把建筑顶部（名称标签的锚点）与建筑轮廓环投影到地图区域的 CSS 像素，
# 分别写在标签的 data-anchor-x/y 与轮廓环 <polygon data-level-id> 的 points 上。
# 测试只读这些公开结果与元素盒子，不硬编码任何像素位置；SVG 降级与窄屏没有投影，不要对这些布局使用。


def landmark_geometry(page: Page, level_id: str) -> dict:
    """地标的公开投影结果：标签盒子与投影锚点（建筑顶部）的页面坐标。未投影时 anchor 为 None。"""
    return projected_geometry(page, page.locator(f"[data-level-id='{level_id}']"))


# 锚点换算的唯一实现：data-anchor-x/y 相对地图区域的内容边缘（与画布原点相同），而 getBoundingClientRect 从边框盒起算，
# 故要加上 clientLeft/Top；游戏界面可能整体缩放（地图区域的 CSS 尺寸 ≠ 布局尺寸），按宽度比例换算。
# 测试里凡是把锚点换成页面坐标都经由这里（projected_geometry / projected_anchors），不要再手写第四种变体。
PROJECTED_ANCHOR_JS = """
(node) => {
  const field = node.closest(".zg-map-field");
  if (!field) return null;
  const fieldBox = field.getBoundingClientRect();
  const scale = fieldBox.width / field.offsetWidth;
  const anchorX = Number.parseFloat(node.dataset.anchorX);
  const anchorY = Number.parseFloat(node.dataset.anchorY);
  return Number.isFinite(anchorX) && Number.isFinite(anchorY)
    ? { x: fieldBox.x + (field.clientLeft + anchorX) * scale, y: fieldBox.y + (field.clientTop + anchorY) * scale }
    : null;
}
"""

PROJECTED_GEOMETRY_JS = (
    """
(node) => {
  const box = node.getBoundingClientRect();
  return { label: { x: box.x, y: box.y, width: box.width, height: box.height }, anchor: (%s)(node) };
}
"""
    % PROJECTED_ANCHOR_JS.strip()
)

PROJECTED_ANCHORS_JS = (
    """
(selectors) => {
  const anchorOf = (%s);
  const out = {};
  for (const [key, selector] of Object.entries(selectors)) {
    const node = document.querySelector(selector);
    const anchor = node && anchorOf(node);
    out[key] = anchor ? [anchor.x, anchor.y] : null;
  }
  return out;
}
"""
    % PROJECTED_ANCHOR_JS.strip()
)


def projected_geometry(page: Page, locator) -> dict:
    """任意贴附元素（地标标签、异常入口、星尘彩蛋）的投影结果：元素盒子与 data-anchor 锚点的页面坐标。
    锚点换算见 PROJECTED_ANCHOR_JS。"""
    return locator.evaluate(PROJECTED_GEOMETRY_JS)


def projected_anchors(page: Page, selectors: dict[str, str]) -> dict:
    """同一帧读取多个贴附元素的锚点页面坐标（键为传入的名字，值为 [x, y] 或 None）。
    镜头冲击或运镜进行中比较多个锚点时必须用这个：分两次 evaluate 会落在不同帧，抖动几帧就差出十几像素。"""
    return page.evaluate(PROJECTED_ANCHORS_JS, selectors)


def assert_label_hovers_above_building(page: Page, level_id: str, label: str = "") -> None:
    """名称标签由投影贴附：底边中点落在建筑顶部的投影锚点上。

    允许 4px：锚点按画布 CSS 像素取整、标签盒按布局取整，两者各自取整后可差半个像素；再叠加浮岛漂浮的
    亚像素位移与运镜停稳后的取景变化，实测最大 3.16px。这是取整误差的容忍，不是对"贴在建筑上方"的放宽——
    真实偏离（如定位被拖走）会是几十像素。"""
    geometry = landmark_geometry(page, level_id)
    box = geometry["label"]
    where = f"{level_id}（{label}）" if label else level_id
    assert geometry["anchor"] is not None, f"{where} 的标签没有投影锚点"
    anchor = geometry["anchor"]
    center_x = box["x"] + box["width"] / 2
    bottom = box["y"] + box["height"]
    assert abs(center_x - anchor["x"]) <= 4, f"{where} 的标签水平偏离建筑：中点 {center_x:.1f}，锚点 {anchor['x']:.1f}"
    assert abs(bottom - anchor["y"]) <= 4, f"{where} 的标签没有贴在建筑上方：底边 {bottom:.1f}，锚点 {anchor['y']:.1f}"


def assert_label_is_clickable(page: Page, level_id: str, label: str = "") -> None:
    """标签可点击：试点击通过可操作性检查（可见、稳定、未被其它元素盖住）。

    试点击前先等镜头停稳：调用方常在"点开某节点 → 推近运镜启动 → 立刻断言可点"的时序里，
    此时该节点正处在运镜中心，Playwright 的稳定性判定会一直失败。等待只改变时机，不改变断言。"""
    wait_for_labels_settled(page)
    node = page.locator(f"[data-level-id='{level_id}']")
    node.click(trial=True)
    assert node.evaluate(
        "el => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return el === hit || el.contains(hit); }"
    ), f"{level_id}（{label}）的标签中心被其它元素盖住"


def wait_for_labels_settled(page: Page, gap_ms: int = 400, timeout: int = 12000) -> None:
    """等镜头运镜结束再操作地图：相隔 gap_ms 连续三次读到的全部地标标签与异常入口盒子一致。
    返回地图后的点击若抢在运镜途中，元素会在两帧之间移动（Playwright 判为不稳定），还可能被尚未落位的投影入口截住。
    gap 取 400ms 而非 150ms：推近与跨区飞越的缓动中段有短暂匀速段，150ms 采样三次可能都落在同一段平台里
    （实测 450ms 间隔时读数与 3 秒后差 20px），400ms 足以跨越平台段。只改变等待时机，不放宽任何断言。"""
    page.wait_for_function(
        """(gap) => new Promise((resolve) => {
            const read = () => Array.from(document.querySelectorAll('.zg-map-field .zg-node, .zg-map-field .zg-anomaly-entry'), (node) => {
              const r = node.getBoundingClientRect();
              return [r.x, r.y, r.width, r.height].map((value) => value.toFixed(1)).join(',');
            }).join(';');
            const samples = [];
            const tick = () => {
              samples.push(read());
              if (samples.length < 3) { setTimeout(tick, gap); return; }
              if (samples[0] === samples[1] && samples[1] === samples[2] && samples[0].length > 0) resolve(true);
              else { samples.shift(); setTimeout(tick, gap); }
            };
            tick();
        })""",
        arg=gap_ms,
        timeout=timeout,
    )


def assert_detail_panel_does_not_cover(page: Page, level_id: str, label: str = "") -> None:
    """节点详情面板不得盖住被选中地标自己的名称标签。"""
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


def assert_projected_label_is_operable(page: Page, level_id: str, label: str = "") -> None:
    """三维模式下地标的对位三件事：标签在建筑上方、完整落在视口内、不被已打开的详情面板盖住且可点击。"""
    node = page.locator(f"[data-level-id='{level_id}']")
    expect(node).to_be_visible()
    assert_label_hovers_above_building(page, level_id, label)
    box = node.bounding_box()
    assert box is not None and box["x"] >= 0 and box["y"] >= 0, f"{level_id}（{label}）越出视口左上"
    viewport = page.viewport_size
    assert viewport is not None
    assert box["x"] + box["width"] <= viewport["width"] and box["y"] + box["height"] <= viewport["height"], (
        f"{level_id}（{label}）越出视口右下"
    )
    if page.locator(".zg-node-detail").count():
        assert_detail_panel_does_not_cover(page, level_id, label)
    assert_label_is_clickable(page, level_id, label)


# 由 building_click_point 注入：试探点落在画布上才点击。
CLICKABLE_JS = """
([x, y]) => {
  const canvas = document.querySelector("canvas.zg-map-canvas");
  if (!canvas) return false;
  const hit = document.elementFromPoint(x, y);
  return hit === canvas;
}
"""


def building_click_point(page: Page, level_id: str) -> dict:
    """建筑本身的可见点（页面坐标）：在轮廓环内按「中上部优先」的候选位置试探，返回第一个落在画布上、
    点击后打开该地标自己详情的点。等轴视角下右前方（z 更大）的地标总在画面前排：T03 时只有岛面前缘稳定可见；
    T04 重建后的系统中枢是 4–5 层的工业建筑，前排高塔盖住了后排曙光港区建筑的基座与前缘，而前排的名称标签
    又盖住了后排建筑的中部——没有一组固定的比例对全部地标成立，所以改为用玩家真实点击逐点核实。
    候选不写死像素，只按环盒子的比例取点；详情面板开合会让区域视图重新取景，每次试探都重读环盒子。"""
    ring = page.locator(f".zg-focus-ring[data-ring-level='{level_id}']")
    box = ring.bounding_box()
    assert box is not None and box["width"] > 0 and box["height"] > 0, f"{level_id} 没有地标轮廓环"
    label = page.locator(f"[data-level-id='{level_id}']")
    heading = label.locator(".zg-node-name").inner_text().strip()
    details = page.get_by_role("complementary", name="节点详情", exact=True)
    wanted = details.get_by_role("heading", name=heading, exact=True)
    candidates = ((0.5, 0.3), (0.5, 0.45), (0.6, 0.5), (0.4, 0.5), (0.5, 0.6), (0.35, 0.4), (0.65, 0.4), (0.3, 0.65), (0.7, 0.65), (0.5, 0.7), (0.5, 0.2), (0.5, 0.8))
    for _round in range(3):
        verified = None
        for fx, fy in candidates:
            box = ring.bounding_box()
            assert box is not None, f"{level_id} 的地标轮廓环消失"
            point = {"x": box["x"] + box["width"] * fx, "y": box["y"] + box["height"] * fy}
            if not page.evaluate(CLICKABLE_JS, [point["x"], point["y"]]):
                continue
            page.mouse.click(point["x"], point["y"])
            try:
                wanted.wait_for(state="visible", timeout=1500)
            except Exception:  # noqa: BLE001 - 试探失败（点到别的建筑或空处）就换下一个候选
                if details.count():
                    page.keyboard.press("Escape")
                    page.wait_for_timeout(700)
                continue
            page.keyboard.press("Escape")
            page.wait_for_timeout(700)
            after = ring.bounding_box()
            verified = point
            # 区域视图里详情面板的开合会让镜头重新取景：第一次试探把滚轮放大的机位复位了，返回的点已失效，
            # 复位后的机位在开合一整轮后保持不变——再按同一候选核一轮，拿稳定机位下的点。
            if after and abs(after["x"] - box["x"]) < 1 and abs(after["y"] - box["y"]) < 1 and abs(after["width"] - box["width"]) < 1:
                return verified
            break
        if verified is None:
            pytest.fail(f"{level_id} 的建筑在轮廓环内找不到可见可点击的点")
    pytest.fail(f"{level_id} 的建筑点击后镜头持续移动，找不到稳定的可见点")


# ---------- 视觉采样的公共助手 ----------
# 各视觉用例共用的几样：1366×768 与 1920×1080 两种视口、一色一职的两种颜色、等两帧动画落定，以及画布
# data-<name>-points（cloud / water / billboard，"dawn:x,y,x,y;system:…"，与 data-anchor-x/y 同一布局像素空间）的投影点。

VIEWPORTS = ((1366, 768), (1920, 1080))
CYAN = "rgb(84, 244, 255)"
AMBER = "rgb(255, 211, 106)"

# 紧跟游戏自己的动画帧之后再等一帧：减少动态效果下镜头直切后的首帧绘制、样式过渡的落定都发生在这一帧里。
SETTLE_JS = "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))"

CANVAS_SCALE_JS = "node => node.getBoundingClientRect().width / node.offsetWidth"


def settle(page: Page) -> None:
    page.evaluate(SETTLE_JS)


def projected_points(page: Page, name: str) -> dict[str, list[tuple[float, float]]]:
    """画布 data-<name>-points 上的投影结果：{区域: [(x, y), …]}，布局像素、原点在画布左上角。"""
    text = page.locator("canvas.zg-map-canvas").get_attribute(f"data-{name}-points") or ""
    points: dict[str, list[tuple[float, float]]] = {}
    for group in text.split(";"):
        if not group:
            continue
        region, _, numbers = group.partition(":")
        values = [float(value) for value in numbers.split(",") if value]
        points[region] = list(zip(values[0::2], values[1::2]))
    return points


def page_points(page: Page, points: list[tuple[float, float]]) -> list[dict]:
    """布局像素的投影点换成页面坐标。游戏界面可能整体缩放（画布的 CSS 尺寸 ≠ 布局尺寸），按画布盒子的宽度比例换算。"""
    box = page.locator("canvas.zg-map-canvas").bounding_box()
    assert box is not None, "地图画布不可见"
    scale = page.locator("canvas.zg-map-canvas").evaluate(CANVAS_SCALE_JS)
    return [{"x": box["x"] + x * scale, "y": box["y"] + y * scale} for x, y in points]
