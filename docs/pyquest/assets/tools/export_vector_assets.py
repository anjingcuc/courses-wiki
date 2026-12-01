"""从 art.js 导出化身皮肤 SVG 文件，并渲染图标 / 皮肤对照表（美术资产工具，不被站点加载）。

为什么走浏览器：皮肤与图标的单一事实源是 art.js 里的几何与配色；在真实浏览器里调用
PyQuestArt.skinSvg(key) 再落盘，集市 <img src=skinUrl(key)> 与地图化身内联 SVG 永远一致。

用法（仓库根目录）：
    uv run python docs/pyquest/assets/tools/export_vector_assets.py [--sheet <对照表 png>]

输出：docs/pyquest/assets/skins/<key>.svg × 8；可选 --sheet 生成全部图标（24 / 48 px）与皮肤的对照表。
"""

from __future__ import annotations

import argparse
import http.server
import socketserver
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[4]
DOCS = ROOT / "docs"
SKINS_DIR = DOCS / "pyquest" / "assets" / "skins"
MODULES = ["javascripts/pyquest/core.js", "javascripts/pyquest/art.js"]


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # noqa: D102 - 静默
        return


def serve(directory: Path) -> tuple[socketserver.TCPServer, str]:
    handler = lambda *args, **kwargs: _Quiet(*args, directory=str(directory), **kwargs)  # noqa: E731
    server = socketserver.TCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}/"


SHEET_HTML = """
<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; padding: 24px; font: 13px/1.3 "Segoe UI", system-ui, sans-serif; background: #f3e7c9; color: #2b1d0e; }
  h2 { margin: 0 0 12px; font-size: 15px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 20px; }
  .cell { display: flex; flex-direction: column; align-items: center; gap: 4px; width: 76px; padding: 6px 2px;
          background: #fff8e8; border: 1.5px solid #d9c27a; border-radius: 10px; text-align: center; word-break: break-all; }
  .cell svg { display: block; }
  .small svg { width: 24px; height: 24px; }
  .big svg { width: 48px; height: 48px; }
  .skin svg { width: 72px; height: 96px; }
  .on .pq-node__star { color: #e3a33b; } .off .pq-node__star { color: rgba(43,29,14,.28); }
  .badge { width: 46px; height: 46px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;
           background: var(--a); border: 2px solid #2b1d0e; box-shadow: inset 0 2px 0 rgba(255,255,255,.35); }
  .badge svg { width: 28px; height: 28px; }
</style></head><body>
<h2>图标 · 24 px（HUD 实际尺寸）</h2><div class="row small" id="small"></div>
<h2>图标 · 48 px</h2><div class="row big" id="big"></div>
<h2>地区据点徽章（关卡节点实际样式）</h2><div class="row" id="badges"></div>
<h2>星：亮 / 灭</h2><div class="row" id="stars"></div>
<h2>化身皮肤</h2><div class="row skin" id="skins"></div>
</body></html>
"""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--sheet", type=Path, help="可选：输出图标 / 皮肤对照表 PNG")
    args = parser.parse_args()

    server, base = serve(DOCS)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": 1400, "height": 900})
            scripts = "".join(f'<script src="{base}{path}"></script>' for path in MODULES)
            page.set_content(f"<!doctype html><html><head>{scripts}</head><body></body></html>", wait_until="load")

            SKINS_DIR.mkdir(parents=True, exist_ok=True)
            exported = page.evaluate(
                """() => PyQuestArt.skinKeys.map((key) => {
                    const svg = PyQuestArt.skinSvg(key);
                    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
                    return [key, svg.outerHTML + '\\n'];
                })"""
            )
            for key, markup in exported:
                (SKINS_DIR / f"{key}.svg").write_text(markup, encoding="utf-8", newline="\n")
                print(f"wrote skins/{key}.svg ({len(markup.encode('utf-8'))} bytes)")

            if args.sheet:
                page.set_content(SHEET_HTML + scripts.replace("<script", "<script async=false "), wait_until="load")
                page.wait_for_function("window.PyQuestArt")
                page.evaluate(
                    """() => {
                        const cell = (parent, label, svg, cls) => {
                            const d = document.createElement('div'); d.className = 'cell ' + (cls || '');
                            if (svg) d.appendChild(svg);
                            d.appendChild(document.createTextNode(label)); parent.appendChild(d);
                        };
                        for (const name of PyQuestArt.iconNames) {
                            cell(document.getElementById('small'), name, PyQuestArt.icon(name));
                            cell(document.getElementById('big'), name, PyQuestArt.icon(name));
                        }
                        const accents = { camp: '#e07a2f', forge: '#b5651d', crown: '#6b3fa0', harbor: '#2b7bbf',
                                          fort: '#5a6b7a', spire: '#19b3b3', lair: '#b23a3a', triumph: '#d4a017' };
                        for (const [name, color] of Object.entries(accents)) {
                            const d = document.createElement('div'); d.className = 'cell';
                            const b = document.createElement('span'); b.className = 'badge'; b.style.setProperty('--a', color);
                            b.appendChild(PyQuestArt.icon(name, 'pq-node__icon')); d.appendChild(b);
                            d.appendChild(document.createTextNode(name)); document.getElementById('badges').appendChild(d);
                        }
                        ['on', 'off'].forEach((state) => {
                            const d = document.createElement('div'); d.className = 'cell ' + state;
                            for (let i = 0; i < 3; i++) { const s = PyQuestArt.icon('star', 'pq-node__star'); s.setAttribute('data-pq-star', state); s.style.width = '24px'; s.style.height = '24px'; d.appendChild(s); }
                            document.getElementById('stars').appendChild(d);
                        });
                        for (const key of PyQuestArt.skinKeys) cell(document.getElementById('skins'), key + ' · ' + PyQuestArt.skinMeta(key).name, PyQuestArt.skinSvg(key));
                    }"""
                )
                page.screenshot(path=str(args.sheet), full_page=True)
                print(f"sheet: {args.sheet}")
            browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
