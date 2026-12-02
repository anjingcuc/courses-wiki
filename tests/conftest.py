"""构建产物浏览器测试夹具：仅通过真实 /courses-wiki/ 子路径提供页面。"""

from __future__ import annotations

import datetime as dt
import os
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pytest
from PIL import Image, ImageChops


ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
PREFIX = "/courses-wiki/"
SCREENSHOTS = ROOT / "tests" / "game" / "screenshots"
BASELINE_DIR = SCREENSHOTS / "baseline"
DELIVERED_DIR = SCREENSHOTS / "delivered"

# 截图比对容差：逐通道像素均方差（MSE，0–255 标度，RGB 三通道平均）。
# 标定依据（同一台机器、同一夹具，见 tests/game/test_visual_baseline.py）：
#   - 同一构建两次采集：MSE = 0（字节级一致），所以任何非零偏差都来自渲染结果本身；
#   - r185 重调光强与贴图色彩空间之后：objects ≈ …，地图 ≈ …（见 ADR-0003 落地记录）；
#   - 肉眼可辨的变化（例如主光强偏离一倍）：MSE 数十到上百。
# 阈值取在「重调后的残差」与「可见变化」之间，留一个数量级余量；升级后的微小残差主要来自
# 着色器重排与抗锯齿采样差异，不是观感变化。
BASELINE_MSE_LIMIT = 16.0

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


def mean_squared_error(current: bytes, reference: bytes) -> float:
    """逐通道像素均方差（0–255 标度），RGB 三通道平均；尺寸不同直接报错。"""
    with Image.open(BytesIO(current)) as image:
        actual = image.convert("RGB")
    with Image.open(BytesIO(reference)) as image:
        expected = image.convert("RGB")
    assert actual.size == expected.size, f"截图尺寸不同：{actual.size} 与基线 {expected.size}"
    histogram = ImageChops.difference(actual, expected).histogram()
    pixels = actual.size[0] * actual.size[1]
    total = 0
    for channel in range(3):
        total += sum(value * value * count for value, count in enumerate(histogram[channel * 256 : (channel + 1) * 256]))
    return total / (3 * pixels)


class ScreenshotBaseline:
    """固定机位截图与入库基线的像素比对；SCREENSHOT_RECORD=baseline|delivered 时把本次采集写入对应目录。"""

    def assert_matches(self, name: str, shot: bytes) -> float:
        record = os.environ.get("SCREENSHOT_RECORD")
        if record == "baseline":
            self._write(BASELINE_DIR, name, shot)
        elif record == "delivered":
            self._write(DELIVERED_DIR, name, shot)
        reference = BASELINE_DIR / f"{name}.png"
        if not reference.is_file():
            pytest.fail(f"缺少基线 {reference.relative_to(ROOT)}；先在升级前用 SCREENSHOT_RECORD=baseline 采集并入库")
        mse = mean_squared_error(shot, reference.read_bytes())
        if mse > BASELINE_MSE_LIMIT:
            self._write_diff(name, shot, reference.read_bytes())
            pytest.fail(f"{name} 与基线偏差 MSE={mse:.2f} 超过容差 {BASELINE_MSE_LIMIT}；差异图见 test-results/{name}-diff.png")
        return mse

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
