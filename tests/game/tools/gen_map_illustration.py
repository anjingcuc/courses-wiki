"""《智域守望》等距插画降级（视觉 T08）的生成器：把手工调好的坐标写成 docs/javascripts/aissop-map-illustration.js。

插画本身是手工绘制——每处地标的剪影、平台轮廓与装饰都在下面的坐标里逐个调过——这里只负责把坐标编译成
一段静态 SVG 标记（按元素边界切块成 JS 字符串，保证不切开属性名）并做布局自检：标签互不重叠、不出地图区域、
不压详情面板列与星尘彩蛋。改动后运行：uv run python tests/game/tools/gen_map_illustration.py，再 mkdocs build。
Screen space = the .zg-map-field content box (1468×620 = 1472×624 inset box minus the 1px border). Iso box helper: rhombus top with half-width w, half-depth d.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

OUT = Path(__file__).resolve().parents[3] / "docs" / "javascripts" / "aissop-map-illustration.js"
W, H = 1468, 620  # the field's content box: 1600x900 stage, inset 220/64/56, minus the 1px border
LABEL_W, LABEL_H = 140, 44  # the compact glass chip (aissop-game.css .is-projected/.is-illustrated rules)
PANEL_LEFT = 1472 * 0.96 - 390  # node detail panel: right 4%, width 390
STAR = (966, 94, 1010, 138)  # stardust egg: left 65.6%, top 15%, 44px

PAL = {
    "dawn": {"top": "#1f6f8f", "left": "#123d57", "right": "#0c2a3f", "edge": "#54f4ff", "filler": "#2a7fa3"},
    "system": {"top": "#3d4d80", "left": "#242e56", "right": "#171d3c", "edge": "#8fa8ff", "filler": "#4d5f96"},
    "abyss": {"top": "#4a2440", "left": "#2e1530", "right": "#1d0c22", "edge": "#ff3d7f", "filler": "#5a2a4a"},
}


def pts(points):
    return " ".join(f"{round(px)},{round(py)}" for px, py in points)


def poly(points, fill, extra=""):
    tail = (" " + extra) if extra else ""
    return f'<path d="M{pts(points)}Z" fill="{fill}"{tail}/>'


def slab(outline, thickness, pal, front):
    """Platform: top polygon (screen coords) + the visible front side faces (edges listed in `front`)."""
    top = [(x, y - thickness) for x, y in outline]
    out = [poly(top, pal["top"], f'stroke="{pal["edge"]}" stroke-opacity="0.45" stroke-width="1.5"')]
    for i, face in front:
        a, b = outline[i], outline[(i + 1) % len(outline)]
        out.append(poly([(a[0], a[1] - thickness), (b[0], b[1] - thickness), b, a], pal[face]))
    return "".join(out)


def iso_box(cx, base_y, w, d, h, pal, top=None):
    """Shaded iso box centered at screen x with base center at base_y."""
    T, R, B, L = (cx, base_y - h - d), (cx + w, base_y - h), (cx, base_y - h + d), (cx - w, base_y - h)
    Rp, Bp, Lp = (cx + w, base_y), (cx, base_y + d), (cx - w, base_y)
    return "".join([poly([T, R, B, L], top or pal["filler"]), poly([L, B, Bp, Lp], pal["left"]), poly([B, R, Rp, Bp], pal["right"])])


def hex_box(cx, base_y, w, d, h):
    T, R, B, L = (cx, base_y - h - d), (cx + w, base_y - h), (cx, base_y - h + d), (cx - w, base_y - h)
    return [T, R, (cx + w, base_y), (cx, base_y + d), (cx - w, base_y), L]


def rect(x, y, w=3, h=3):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}"/>'


def landmark(level_id, anchor, silhouettes, lights="", deco=""):
    """One silhouette path per landmark (data-landmark, with the label anchor), optional lit windows and accent details.

    The attribute is deliberately not data-level-id: that selector belongs to the DOM landmark buttons."""
    ax, ay = anchor
    d = "".join(f"M{pts(sp)}Z" for sp in silhouettes)
    light = f'<g class="zg-iso-lights" fill="#ffe9a8">{lights}</g>' if lights else ""
    return (
        f'<g class="zg-iso-landmark-group" data-landmark="{level_id}">'
        f'<path class="zg-iso-landmark" data-landmark="{level_id}" data-anchor-x="{round(ax)}" data-anchor-y="{round(ay)}" d="{d}"/>'
        f"{light}{deco}</g>"
    )


def ring_path(cx, cy, rx, ry, irx, iry, steps=12):
    outer = [(cx + rx * math.cos(math.radians(a)), cy + ry * math.sin(math.radians(a))) for a in range(0, 360, steps)]
    inner = [(cx + irx * math.cos(math.radians(a)), cy + iry * math.sin(math.radians(a))) for a in range(0, 360, steps)]
    return outer + inner[::-1]


def main() -> None:
    dawn, system, abyss = PAL["dawn"], PAL["system"], PAL["abyss"]
    anchors: dict[str, tuple] = {}
    foot: dict[str, tuple] = {}
    parts: list[str] = []

    # ---------- sky, sea, clouds, stars, skyline ----------
    parts.append(f'<rect width="{W}" height="{H}" fill="url(#zg-iso-sky)"/>')
    parts.append('<ellipse cx="740" cy="590" rx="920" ry="200" fill="url(#zg-iso-sea)"/>')
    parts.append('<g fill="#dfe9ff" opacity="0.07"><ellipse cx="240" cy="86" rx="170" ry="22"/><ellipse cx="1180" cy="120" rx="210" ry="26"/><ellipse cx="760" cy="58" rx="150" ry="18"/><ellipse cx="1340" cy="300" rx="120" ry="20"/></g>')
    parts.append('<g fill="#ffffff" opacity="0.6"><circle cx="120" cy="40" r="1.5"/><circle cx="300" cy="28" r="1"/><circle cx="520" cy="70" r="1.2"/><circle cx="1050" cy="40" r="1.5"/><circle cx="1280" cy="60" r="1"/><circle cx="1420" cy="150" r="1.2"/><circle cx="60" cy="180" r="1"/><circle cx="900" cy="30" r="1"/></g>')
    parts.append('<path d="M0,300 V250 h40 v-30 h30 v30 h50 v-50 h36 v50 h60 v-20 h40 v70 Z M1180,300 v-40 h40 v-30 h30 v30 h50 v-46 h30 v46 h60 v-24 h40 v64 Z" fill="#0d1b3a" opacity="0.9"/>')

    # ---------- 曙光港区：港口平台、运河、水面、吊机 ----------
    g = ['<g data-region="dawn" class="zg-iso-region">']
    g.append('<path d="M40,200 L470,70 L920,190 L800,340 L300,372Z" fill="url(#zg-iso-water)" stroke="#54f4ff" stroke-opacity="0.3" stroke-width="2"/>')
    g.append('<g fill="none" stroke="#9ef7ff" stroke-opacity="0.25" stroke-width="1.5"><path d="M90,250 q40,-8 80,0"/><path d="M760,300 q40,-8 80,0"/><path d="M200,330 q50,-8 100,0"/><path d="M120,300 q40,-8 80,0"/></g>')
    quay = [(120, 236), (470, 112), (840, 212), (760, 302), (300, 322)]
    g.append(slab(quay, 26, dawn, [(3, "left"), (4, "left")]))
    g.append('<path d="M392,198 L560,150 L642,166 L470,220Z" fill="url(#zg-iso-water)" stroke="#54f4ff" stroke-opacity="0.5" stroke-width="1.5"/>')
    g.append('<g fill="none" stroke="#9ef7ff" stroke-opacity="0.12" stroke-width="1"><path d="M160,232 L520,118 M200,250 L580,128 M260,268 L640,144 M320,286 L700,160 M380,300 L760,184 M440,310 L820,206"/></g>')
    for cx, by, w, d, h in [(165, 236, 16, 8, 14), (196, 226, 14, 7, 24), (600, 176, 16, 8, 12), (640, 190, 14, 7, 20), (700, 214, 16, 8, 14), (790, 246, 16, 8, 18), (350, 282, 14, 7, 16), (250, 282, 12, 6, 22), (540, 240, 12, 6, 14)]:
        g.append(iso_box(cx, by, w, d, h, dawn))
        g.append(f'<g fill="#ffe9a8" opacity="0.9">{rect(cx - w + 5, by - h - d + 6)}{rect(cx + 2, by - h - d + 3)}</g>')
    for cx, cy in [(222, 244), (704, 254)]:
        g.append(f'<path d="M{cx},{cy} V{cy - 74} L{cx + 48},{cy - 74} V{cy - 58} M{cx - 28},{cy - 50} L{cx},{cy - 74} L{cx + 28},{cy - 50} M{cx + 44},{cy - 58} V{cy - 30}" fill="none" stroke="#ffd36a" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>')
    anchors["terminal-rift"], foot["terminal-rift"] = (300, 94), (300, 254)
    g.append(landmark("terminal-rift", anchors["terminal-rift"], [hex_box(300, 240, 26, 13, 70), hex_box(300, 158, 14, 7, 30), [(297, 128), (303, 128), (303, 96), (297, 96)]],
                      rect(288, 190) + rect(300, 182) + rect(312, 194) + rect(290, 212) + rect(308, 216)))
    anchors["zero-gate"], foot["zero-gate"] = (480, 130), (480, 246)
    g.append(landmark("zero-gate", anchors["zero-gate"], [hex_box(462, 238, 10, 5, 88), hex_box(498, 238, 10, 5, 88), [(452, 150), (508, 150), (508, 134), (452, 134)], [(470, 134), (490, 134), (490, 120), (470, 120)]],
                      rect(458, 170) + rect(458, 196) + rect(494, 170) + rect(494, 196)))
    anchors["core-district"], foot["core-district"] = (644, 124), (644, 258)
    g.append(landmark("core-district", anchors["core-district"], [hex_box(618, 246, 18, 9, 78), hex_box(650, 244, 18, 9, 110), hex_box(680, 236, 14, 7, 62)],
                      rect(612, 180) + rect(612, 200) + rect(644, 160) + rect(644, 184) + rect(644, 208) + rect(674, 200)))
    anchors["data-repair"], foot["data-repair"] = (820, 166), (820, 226)
    g.append(landmark("data-repair", anchors["data-repair"], [ring_path(820, 204, 30, 16, 17, 9), hex_box(820, 196, 7, 4, 30)], "",
                      '<path d="M810,204 h20 M820,194 v20" stroke="#c99cff" stroke-width="3"/>'))
    g.append("</g>")
    parts.extend(g)

    # ---------- 系统中枢：工业平台、管线、烟囱 ----------
    g = ['<g data-region="system" class="zg-iso-region">']
    plat = [(440, 330), (900, 186), (1190, 262), (1110, 386), (990, 452), (560, 436)]
    g.append(slab(plat, 30, system, [(3, "right"), (4, "right"), (5, "left")]))
    g.append('<g fill="none" stroke="#c9d4ff" stroke-opacity="0.1" stroke-width="1"><path d="M520,318 L1000,236 M600,338 L1080,262 M680,362 L1120,300 M760,388 L1100,356 M560,400 L860,440"/></g>')
    for d_path, width in [("M556,336 L720,296 L760,274 L820,256", 10), ("M640,404 L700,384 L760,336 L820,314", 8), ("M760,274 L800,330 L850,346", 6), ("M900,410 L960,392 L1000,372", 6)]:
        g.append(f'<path d="{d_path}" fill="none" stroke="#1b2d5a" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"/>')
        g.append(f'<path d="{d_path}" fill="none" stroke="#8fa8ff" stroke-width="1.5" stroke-opacity="0.65" stroke-dasharray="12 9"/>')
    for cx, by, w, d, h in [(560, 352, 15, 8, 36), (604, 368, 13, 7, 22), (1060, 304, 15, 8, 26), (1100, 300, 12, 6, 34), (1020, 330, 13, 7, 20), (520, 322, 12, 6, 24), (1140, 286, 12, 6, 18), (680, 400, 12, 6, 16)]:
        g.append(iso_box(cx, by, w, d, h, system))
        g.append(f'<g fill="#ffd36a" opacity="0.85">{rect(cx - w + 5, by - h - d + 5)}{rect(cx + 2, by - h - d + 2)}</g>')
    for cx, cy, h in [(770, 300, 58), (1040, 272, 44)]:
        g.append(f'<path d="M{cx},{cy} V{cy - h}" stroke="#242e56" stroke-width="10"/>')
        g.append(f'<path d="M{cx},{cy} V{cy - h}" stroke="#8fa8ff" stroke-width="1.5" stroke-opacity="0.6"/>')
        g.append(f'<g fill="#c9d4ff" opacity="0.2"><circle cx="{cx + 4}" cy="{cy - h - 12}" r="8"/><circle cx="{cx + 12}" cy="{cy - h - 26}" r="11"/><circle cx="{cx + 24}" cy="{cy - h - 40}" r="14"/></g>')
    anchors["pipeline-foundry"], foot["pipeline-foundry"] = (850, 272), (850, 352)
    g.append(landmark("pipeline-foundry", anchors["pipeline-foundry"], [hex_box(830, 352, 22, 11, 60), hex_box(866, 350, 16, 8, 78), [(816, 292), (886, 292), (886, 282), (816, 282)], hex_box(830, 282, 7, 4, 24)],
                      rect(820, 320) + rect(820, 336) + rect(858, 310) + rect(858, 328)))
    anchors["mirror-isle"], foot["mirror-isle"] = (740, 316), (740, 398)
    g.append(landmark("mirror-isle", anchors["mirror-isle"], [[(714, 352), (740, 322), (766, 352), (740, 384)], [(729, 338), (740, 322), (751, 338), (740, 354)]], "",
                      '<path d="M740,384 v12" stroke="#6ee7b7" stroke-width="2" stroke-dasharray="4 4"/>'))
    anchors["boot-gate"], foot["boot-gate"] = (590, 296), (590, 404)
    g.append(landmark("boot-gate", anchors["boot-gate"], [hex_box(572, 404, 9, 5, 82), hex_box(608, 404, 9, 5, 82), [(562, 322), (618, 322), (618, 308), (562, 308)], [(582, 308), (598, 308), (598, 294), (582, 294)]],
                      rect(568, 346) + rect(568, 370) + rect(604, 346) + rect(604, 370)))
    anchors["process-tower"], foot["process-tower"] = (480, 250), (480, 368)
    g.append(landmark("process-tower", anchors["process-tower"], [hex_box(462, 368, 15, 8, 72), hex_box(486, 366, 13, 7, 108), [(479, 258), (486, 253), (486, 232), (479, 232)]],
                      rect(478, 290) + rect(478, 310) + rect(478, 330) + rect(456, 326) + rect(456, 346)))
    anchors["automation-workshop"], foot["automation-workshop"] = (950, 342), (950, 424)
    g.append(landmark("automation-workshop", anchors["automation-workshop"], [[(916, 400), (916, 368), (950, 352), (984, 368), (984, 410), (950, 424)], [(952, 352), (952, 326), (958, 322), (958, 350)]],
                      rect(930, 380) + rect(966, 374), '<path d="M958,326 L982,318 L992,328" fill="none" stroke="#ffd36a" stroke-width="3" stroke-linecap="round"/>'))
    g.append("</g>")
    parts.extend(g)

    # ---------- 暗潮深渊：坑洞、红色裂隙、低雾 ----------
    g = ['<g data-region="abyss" class="zg-iso-region">']
    g.append('<ellipse cx="470" cy="520" rx="390" ry="94" fill="#2a1030" stroke="#ff3d7f" stroke-opacity="0.4" stroke-width="2"/>')
    g.append('<ellipse cx="470" cy="524" rx="300" ry="70" fill="#1a0a20"/>')
    g.append('<ellipse cx="470" cy="528" rx="210" ry="46" fill="#0f0516"/>')
    g.append('<g fill="none" stroke="#ff3d7f" stroke-width="2" stroke-opacity="0.75" stroke-linecap="round"><path d="M160,520 L250,508 L320,530 L400,518"/><path d="M560,540 L640,528 L700,546 L760,534"/><path d="M430,486 L470,500 L520,492"/><path d="M300,560 L380,552 M520,566 L590,556"/></g>')
    g.append('<ellipse class="zg-iso-mist" cx="470" cy="480" rx="380" ry="40" fill="url(#zg-iso-mist)"/>')
    for cx, by, w, d, h in [(180, 500, 13, 7, 22), (240, 520, 11, 6, 14), (620, 474, 12, 6, 26), (700, 498, 11, 6, 18), (760, 522, 10, 5, 12)]:
        g.append(iso_box(cx, by, w, d, h, abyss))
    anchors["plague-zone"], foot["plague-zone"] = (336, 462), (336, 552)
    g.append(landmark("plague-zone", anchors["plague-zone"], [[(300, 546), (300, 502), (336, 484), (372, 502), (372, 546)], [(312, 504), (336, 492), (360, 504), (360, 478), (336, 466), (312, 478)], [(370, 520), (384, 514), (384, 494), (370, 500)]],
                      rect(326, 516) + rect(344, 516), '<path d="M336,484 v-10" stroke="#7dff6a" stroke-width="3" stroke-linecap="round"/>'))
    anchors["hunter-core"], foot["hunter-core"] = (490, 464), (490, 532)
    g.append(landmark("hunter-core", anchors["hunter-core"], [ring_path(490, 508, 36, 20, 22, 12), hex_box(490, 500, 7, 4, 34)], "",
                      '<path d="M482,508 h16 M490,500 v16" stroke="#ff3d7f" stroke-width="3"/>'))
    anchors["old-world-archive"], foot["old-world-archive"] = (700, 488), (700, 592)
    g.append(landmark("old-world-archive", anchors["old-world-archive"], [[(672, 590), (680, 506), (714, 496), (710, 584)], [(680, 506), (714, 496), (722, 508), (688, 518)]], "",
                      '<path d="M688,526 l18,-4 M686,542 l18,-4 M684,558 l18,-4" stroke="#ffe9a8" stroke-width="2" stroke-opacity="0.7"/>'))
    g.append("</g>")
    parts.extend(g)

    # ---------- mainline route + archive fog ----------
    route = [(300, 250), (480, 250), (644, 250), (820, 226), (850, 356), (740, 396), (590, 408), (480, 372), (336, 556), (490, 530), (700, 596)]
    parts.append(f'<path class="zg-iso-route" d="M{pts(route)}" fill="none" stroke="#54f4ff" stroke-width="2.5" stroke-dasharray="8 10" stroke-opacity="0.55"/>')
    parts.append('<ellipse class="zg-iso-fog" cx="700" cy="546" rx="78" ry="44" fill="url(#zg-iso-fog)"/>')

    defs = (
        '<defs>'
        '<linearGradient id="zg-iso-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0c1a3a"/><stop offset="0.55" stop-color="#1b3466"/><stop offset="1" stop-color="#2a4f82"/></linearGradient>'
        '<linearGradient id="zg-iso-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a5a82" stop-opacity="0"/><stop offset="0.45" stop-color="#1a5a82" stop-opacity="0.85"/><stop offset="1" stop-color="#0b2440"/></linearGradient>'
        '<linearGradient id="zg-iso-water" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1e7fa8"/><stop offset="1" stop-color="#2ac7e8" stop-opacity="0.8"/></linearGradient>'
        '<radialGradient id="zg-iso-fog"><stop offset="0" stop-color="#c9a6ff" stop-opacity="0.8"/><stop offset="0.6" stop-color="#8a5cc8" stop-opacity="0.45"/><stop offset="1" stop-color="#6a3ca8" stop-opacity="0"/></radialGradient>'
        '<radialGradient id="zg-iso-mist"><stop offset="0" stop-color="#ff9eb8" stop-opacity="0.22"/><stop offset="1" stop-color="#ff9eb8" stop-opacity="0"/></radialGradient>'
        '</defs>'
    )
    markup = (
        f'<svg data-map="illustration" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="浮空大陆矢量地图" xmlns="http://www.w3.org/2000/svg">'
        '<title>曙光港区、系统中枢与暗潮深渊的等距插画地图</title>' + defs + "".join(parts) + "</svg>"
    )
    assert "data-level-id" not in markup
    assert markup.count('class="zg-iso-landmark"') == 12 and markup.count("<g data-region=") == 3

    # ---------- layout sanity: label chips must not overlap each other, the panel column, or the stardust egg ----------
    boxes = {k: (v[0] - LABEL_W / 2, v[1] - LABEL_H, v[0] + LABEL_W / 2, v[1]) for k, v in anchors.items()}
    for k, b in boxes.items():
        assert b[0] >= 0 and b[1] >= 0 and b[2] <= PANEL_LEFT and b[3] <= 600, f"{k} label out of bounds: {b}"
        assert not (b[0] < STAR[2] and STAR[0] < b[2] and b[1] < STAR[3] and STAR[1] < b[3]), f"{k} label hits the stardust egg"
    keys = list(boxes)
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            ba, bb = boxes[a], boxes[b]
            assert not (ba[0] < bb[2] and bb[0] < ba[2] and ba[1] < bb[3] and bb[1] < ba[3]), f"labels overlap: {a} {b}"

    anchors_js = ",\n".join(f'    "{k}": {{ label: [{v[0]}, {v[1]}], foot: [{foot[k][0]}, {foot[k][1]}] }}' for k, v in anchors.items())
    # chunk on element boundaries so no attribute name is ever split across two JS string literals
    elements = markup.replace("><", ">\n<").split("\n")
    chunks: list[str] = []
    current = ""
    for element in elements:
        if current and len(current) + len(element) + 1 > 110:
            chunks.append(current)
            current = ""
        current = element if not current else current + "><" + element
    if current:
        chunks.append(current)
    body = "\n".join(f'    {json.dumps(c)} +' for c in chunks[:-1]) + f'\n    {json.dumps(chunks[-1])};'
    module = f"""/* 《智域守望》视觉 T08：WebGL 不可用时的等距插画降级。
   手工绘制的三大区域（曙光港区港口、系统中枢工业平台、暗潮深渊坑洞）与十二处地标的剪影，一次绘制；
   坐标系与 .zg-map-field 的内容盒同为 1468×620（1600×900 舞台 inset 220/64/56 再去掉 1px 边框），桌面端逐像素对位。
   由 aissop-game.js 的 renderIllustratedMap 挂载；标签、面板与反馈动效沿用三维模式同一套。
   坐标与生成脚本见 tests/game/tools/gen_map_illustration.py（手工调参后生成，勿直接改本文件）。 */
(function () {{
  "use strict";

  var VIEWBOX = {{ width: {W}, height: {H} }};
  /* 每处地标的标签锚点（剪影顶部）与落脚锚点（剪影底部，异常信号入口用），单位为 viewBox 像素。 */
  var ANCHORS = {{
{anchors_js}
  }};
  var MARKUP =
{body}

  window.ZhiyuMapIllustration = {{
    viewBox: VIEWBOX,
    anchors: ANCHORS,
    markup: MARKUP
  }};
}}());
"""
    OUT.write_text(module, encoding="utf-8")
    print(f"wrote {OUT} ({len(module.encode('utf-8'))} bytes; markup {len(markup.encode('utf-8'))} bytes; {len(chunks)} chunks)")


if __name__ == "__main__":
    main()
