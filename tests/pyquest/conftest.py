"""《蟒蛇远征》构建产物浏览器测试夹具。

只通过真实的 /courses-wiki/ 子路径提供 site/ —— 与线上部署形态一致，
相对资源与 currentScript 推导的站点根才不会错位。
"""

from __future__ import annotations

import re
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pytest


ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site"
PREFIX = "/courses-wiki/"

# 游戏自身的样式/脚本一旦加载失败必须让测试失败（而不是被当作无关的 404 忽略）
_PYQUEST_ASSET = re.compile(r"/(javascripts/pyquest|stylesheets/pyquest|javascripts/pyquest-loader)")
# 三维库（站点本地的 r185 ES Modules，地图与对象空间共用）缺失（4xx）同样判失败；但它是进图时才动态导入的，
# 「进图后立刻跳转 / 重载」的用例会主动中止这次在途导入——被中止的请求（requestfailed）不算它
_PYQUEST_LIB = re.compile(r"/javascripts/vendor/three/")


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    report = outcome.get_result()
    setattr(item, f"rep_{report.when}", report)


@pytest.fixture(scope="session")
def pyquest_server():
    """在随机空闲端口上把 site/ 映射为部署子路径，而非站点根路径。"""
    if not (SITE / "pyquest" / "index.html").is_file():
        raise RuntimeError("缺少构建产物 site/pyquest/index.html；请先运行 uv run mkdocs build")

    site = SITE.resolve()
    ctx = {"base": ""}

    class QuietHandler(SimpleHTTPRequestHandler):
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

        def do_GET(self):  # noqa: N802 - stdlib 回调签名
            # Material 的 navigation.instant 只拦截 sitemap.xml 中列出的同源 URL；
            # 构建产物里的 <loc> 指向线上域名，本地不起作用。改写成本服务地址，
            # 让测试服务与线上行为一致（线上两处 origin 天然相同）。
            if unquote(urlsplit(self.path).path) == PREFIX + "sitemap.xml" and ctx["base"]:
                xml = (site / "sitemap.xml").read_text(encoding="utf-8")
                body = re.sub(r"<loc>https?://[^/]+/courses-wiki/", "<loc>" + ctx["base"], xml).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/xml; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            super().do_GET()

        def log_message(self, format, *args):  # noqa: A002 - stdlib 回调签名
            return

    class SiteServer(ThreadingHTTPServer):
        # Chromium 打开页面时会并发发起十余个连接；Python 默认 backlog=5，
        # 在 Windows 上队列一满就直接拒绝连接（ERR_CONNECTION_REFUSED），造成偶发失败。
        request_queue_size = 128
        daemon_threads = True

    server = SiteServer(("127.0.0.1", 0), QuietHandler)
    ctx["base"] = f"http://127.0.0.1:{server.server_port}{PREFIX}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}{PREFIX}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


@pytest.fixture
def pyquest_url(pyquest_server):
    """挂载页地址：/courses-wiki/pyquest/"""
    return f"{pyquest_server}pyquest/"


@pytest.fixture
def network_log():
    """记录页面发出的全部请求 URL，供「非游戏页不加载游戏资源」类断言使用。"""
    return []


@pytest.fixture
def pyquest_page(page, request, network_log):
    """1366×768 的游戏页面：任何 pageerror / console.error 即失败，失败时落截图与日志。"""
    page.set_viewport_size({"width": 1366, "height": 768})
    page.set_default_timeout(10_000)
    # Material 外壳从 Google Fonts 拉 ~120 个字体分片；外网慢时 load / networkidle 要等 30 s 以上，
    # 与游戏无关也没有任何断言依赖它们——拦掉，页面 load 只取决于本地站点资源
    page.route("**/fonts.googleapis.com/**", lambda route: route.abort())
    page.route("**/fonts.gstatic.com/**", lambda route: route.abort())
    diagnostics: list[str] = []
    page.on("console", lambda message: diagnostics.append(f"console.{message.type}: {message.text}"))
    page.on("pageerror", lambda error: diagnostics.append(f"pageerror: {error}"))
    page.on("request", lambda req: network_log.append(req.url))
    page.on(
        "response",
        lambda res: diagnostics.append(f"http {res.status}: {res.url}")
        if res.status >= 400 and (_PYQUEST_ASSET.search(res.url) or _PYQUEST_LIB.search(res.url))
        else None,
    )
    page.on(
        "requestfailed",
        lambda req: diagnostics.append(f"requestfailed: {req.url}")
        if _PYQUEST_ASSET.search(req.url)
        else None,
    )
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

    # 字体等站点外围资源离线时会报 "Failed to load resource"，与游戏无关；
    # 游戏资源失败已在上面单独记录为 http/requestfailed 行。
    critical = [
        line for line in diagnostics
        if line.startswith("pageerror:")
        or line.startswith(("http ", "requestfailed: "))
        or (line.startswith("console.error:") and "Failed to load resource" not in line)
    ]
    if critical and (report is None or not report.failed):
        pytest.fail("浏览器出现未处理错误：\n" + "\n".join(critical))
