"""把 map.js 的程序化 SVG 大陆渲染成 2560×4320 的参考栅格（美术资产工具，不被站点加载）。

为什么需要它：GDD §14 要求美术资产与 SVG 布局「同一坐标」——16 个关卡节点与 8 条地区色带
都按 campaign.js 的坐标落位。先用真实浏览器把 buildContinentSvg 原样栅格化，得到一张
坐标精确的参考图，供后续按地区对位的 AI 资产（image2image）或人工核对节点落点使用。
（首版手绘底图 continent.webp 及其裁图工具 make_base_map.py 已随 #69 程序化浮雕 / 真实 3D 地形退出。）

用法（仓库根目录）：
    uv run python scripts/pyquest/render_continent_reference.py --out <目录>

输出：<目录>/continent-reference.svg（去文字、去云的独立 SVG）与 continent-reference.png（2560×4320）。
"""

from __future__ import annotations

import argparse
import http.server
import socketserver
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]  # scripts/pyquest/ → 仓库根
DOCS = ROOT / "docs"
MODULES = ["javascripts/pyquest/core.js", "javascripts/pyquest/campaign.js", "javascripts/pyquest/map.js"]


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # noqa: D102 - 静默
        return


def serve(directory: Path) -> tuple[socketserver.TCPServer, str]:
    handler = lambda *args, **kwargs: _Quiet(*args, directory=str(directory), **kwargs)  # noqa: E731
    server = socketserver.TCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}/"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", required=True, type=Path, help="输出目录")
    parser.add_argument("--width", type=int, default=2560)
    parser.add_argument("--height", type=int, default=4320)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    server, base = serve(DOCS)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": args.width, "height": args.height})
            scripts = "".join(f'<script src="{base}{path}"></script>' for path in MODULES)
            page.set_content(
                "<!doctype html><html><head><meta charset='utf-8'>"
                "<style>html,body{margin:0;padding:0;background:#8fcbd6}svg{display:block}</style>"
                f"</head><body>{scripts}</body></html>",
                wait_until="load",
            )
            svg = page.evaluate(
                """([w, h]) => {
                    const svg = PyQuestMap.buildContinentSvg(document);
                    // 文字与云是运行时叠层（地区名由 SVG 实时绘制、云缓慢漂移）：底图里不能重复出现
                    svg.querySelectorAll('text').forEach(t => t.remove());
                    svg.querySelectorAll('g.pq-clouds').forEach(g => g.remove());
                    svg.querySelectorAll('[class*=pq-cloud]').forEach(g => g.remove());
                    svg.setAttribute('width', w); svg.setAttribute('height', h);
                    svg.setAttribute('class', '');
                    document.body.appendChild(svg);
                    return svg.outerHTML;
                }""",
                [args.width, args.height],
            )
            (args.out / "continent-reference.svg").write_text(svg, encoding="utf-8")
            page.screenshot(path=str(args.out / "continent-reference.png"), full_page=False)
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print(f"wrote {args.out / 'continent-reference.svg'}")
    print(f"wrote {args.out / 'continent-reference.png'} ({args.width}x{args.height})")


if __name__ == "__main__":
    main()
