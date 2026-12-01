"""构建产物浏览器测试夹具：仅通过真实 /courses-wiki/ 子路径提供页面。"""

from __future__ import annotations

import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pytest


ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
PREFIX = "/courses-wiki/"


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
