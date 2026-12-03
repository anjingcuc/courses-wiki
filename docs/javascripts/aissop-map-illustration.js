/* 《智域守望》视觉 T08：WebGL 不可用时的等距插画降级。
   手工绘制的三大区域（曙光港区港口、系统中枢工业平台、暗潮深渊坑洞）与十二处地标的剪影，一次绘制；
   坐标系与 .zg-map-field 的内容盒同为 1468×620（1600×900 舞台 inset 220/64/56 再去掉 1px 边框），桌面端逐像素对位。
   由 aissop-game.js 的 renderIllustratedMap 挂载；标签、面板与反馈动效沿用三维模式同一套。
   坐标与生成脚本见 tests/game/tools/gen_map_illustration.py（手工调参后生成，勿直接改本文件）。 */
(function () {
  "use strict";

  var VIEWBOX = { width: 1468, height: 620 };
  /* 每处地标的标签锚点（剪影顶部）与落脚锚点（剪影底部，异常信号入口用），单位为 viewBox 像素。 */
  var ANCHORS = {
    "terminal-rift": { label: [300, 94], foot: [300, 254] },
    "zero-gate": { label: [480, 130], foot: [480, 246] },
    "core-district": { label: [644, 124], foot: [644, 258] },
    "data-repair": { label: [820, 166], foot: [820, 226] },
    "pipeline-foundry": { label: [850, 272], foot: [850, 352] },
    "mirror-isle": { label: [740, 316], foot: [740, 398] },
    "boot-gate": { label: [590, 296], foot: [590, 404] },
    "process-tower": { label: [480, 250], foot: [480, 368] },
    "automation-workshop": { label: [950, 342], foot: [950, 424] },
    "plague-zone": { label: [336, 462], foot: [336, 552] },
    "hunter-core": { label: [490, 464], foot: [490, 532] },
    "old-world-archive": { label: [700, 488], foot: [700, 592] }
  };
  var MARKUP =
    "<svg data-map=\"illustration\" viewBox=\"0 0 1468 620\" preserveAspectRatio=\"xMidYMid slice\" role=\"img\" aria-label=\"\u6d6e\u7a7a\u5927\u9646\u77e2\u91cf\u5730\u56fe\" xmlns=\"http://www.w3.org/2000/svg\">" +
    "<title>\u66d9\u5149\u6e2f\u533a\u3001\u7cfb\u7edf\u4e2d\u67a2\u4e0e\u6697\u6f6e\u6df1\u6e0a\u7684\u7b49\u8ddd\u63d2\u753b\u5730\u56fe</title>><<defs>><<linearGradient id=\"zg-iso-sky\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">" +
    "<stop offset=\"0\" stop-color=\"#0c1a3a\"/>><<stop offset=\"0.55\" stop-color=\"#1b3466\"/>" +
    "<stop offset=\"1\" stop-color=\"#2a4f82\"/>><</linearGradient>" +
    "<linearGradient id=\"zg-iso-sea\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">" +
    "<stop offset=\"0\" stop-color=\"#1a5a82\" stop-opacity=\"0\"/>" +
    "<stop offset=\"0.45\" stop-color=\"#1a5a82\" stop-opacity=\"0.85\"/>><<stop offset=\"1\" stop-color=\"#0b2440\"/>" +
    "</linearGradient>><<linearGradient id=\"zg-iso-water\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"1\">" +
    "<stop offset=\"0\" stop-color=\"#1e7fa8\"/>><<stop offset=\"1\" stop-color=\"#2ac7e8\" stop-opacity=\"0.8\"/>" +
    "</linearGradient>><<radialGradient id=\"zg-iso-fog\">><<stop offset=\"0\" stop-color=\"#c9a6ff\" stop-opacity=\"0.8\"/>" +
    "<stop offset=\"0.6\" stop-color=\"#8a5cc8\" stop-opacity=\"0.45\"/>" +
    "<stop offset=\"1\" stop-color=\"#6a3ca8\" stop-opacity=\"0\"/>><</radialGradient>><<radialGradient id=\"zg-iso-mist\">" +
    "<stop offset=\"0\" stop-color=\"#ff9eb8\" stop-opacity=\"0.22\"/>" +
    "<stop offset=\"1\" stop-color=\"#ff9eb8\" stop-opacity=\"0\"/>><</radialGradient>><</defs>" +
    "<rect width=\"1468\" height=\"620\" fill=\"url(#zg-iso-sky)\"/>" +
    "<ellipse cx=\"740\" cy=\"590\" rx=\"920\" ry=\"200\" fill=\"url(#zg-iso-sea)\"/>><<g fill=\"#dfe9ff\" opacity=\"0.07\">" +
    "<ellipse cx=\"240\" cy=\"86\" rx=\"170\" ry=\"22\"/>><<ellipse cx=\"1180\" cy=\"120\" rx=\"210\" ry=\"26\"/>" +
    "<ellipse cx=\"760\" cy=\"58\" rx=\"150\" ry=\"18\"/>><<ellipse cx=\"1340\" cy=\"300\" rx=\"120\" ry=\"20\"/>><</g>" +
    "<g fill=\"#ffffff\" opacity=\"0.6\">><<circle cx=\"120\" cy=\"40\" r=\"1.5\"/>><<circle cx=\"300\" cy=\"28\" r=\"1\"/>" +
    "<circle cx=\"520\" cy=\"70\" r=\"1.2\"/>><<circle cx=\"1050\" cy=\"40\" r=\"1.5\"/>><<circle cx=\"1280\" cy=\"60\" r=\"1\"/>" +
    "<circle cx=\"1420\" cy=\"150\" r=\"1.2\"/>><<circle cx=\"60\" cy=\"180\" r=\"1\"/>><<circle cx=\"900\" cy=\"30\" r=\"1\"/>><</g>" +
    "<path d=\"M0,300 V250 h40 v-30 h30 v30 h50 v-50 h36 v50 h60 v-20 h40 v70 Z M1180,300 v-40 h40 v-30 h30 v30 h50 v-46 h30 v46 h60 v-24 h40 v64 Z\" fill=\"#0d1b3a\" opacity=\"0.9\"/>" +
    "<g data-region=\"dawn\" class=\"zg-iso-region\">" +
    "<path d=\"M40,200 L470,70 L920,190 L800,340 L300,372Z\" fill=\"url(#zg-iso-water)\" stroke=\"#54f4ff\" stroke-opacity=\"0.3\" stroke-width=\"2\"/>" +
    "<g fill=\"none\" stroke=\"#9ef7ff\" stroke-opacity=\"0.25\" stroke-width=\"1.5\">><<path d=\"M90,250 q40,-8 80,0\"/>" +
    "<path d=\"M760,300 q40,-8 80,0\"/>><<path d=\"M200,330 q50,-8 100,0\"/>><<path d=\"M120,300 q40,-8 80,0\"/>><</g>" +
    "<path d=\"M120,210 470,86 840,186 760,276 300,296Z\" fill=\"#1f6f8f\" stroke=\"#54f4ff\" stroke-opacity=\"0.45\" stroke-width=\"1.5\"/>" +
    "<path d=\"M760,276 300,296 300,322 760,302Z\" fill=\"#123d57\"/>" +
    "<path d=\"M300,296 120,210 120,236 300,322Z\" fill=\"#123d57\"/>" +
    "<path d=\"M392,198 L560,150 L642,166 L470,220Z\" fill=\"url(#zg-iso-water)\" stroke=\"#54f4ff\" stroke-opacity=\"0.5\" stroke-width=\"1.5\"/>" +
    "<g fill=\"none\" stroke=\"#9ef7ff\" stroke-opacity=\"0.12\" stroke-width=\"1\">" +
    "<path d=\"M160,232 L520,118 M200,250 L580,128 M260,268 L640,144 M320,286 L700,160 M380,300 L760,184 M440,310 L820,206\"/>" +
    "</g>><<path d=\"M165,214 181,222 165,230 149,222Z\" fill=\"#2a7fa3\"/>" +
    "<path d=\"M149,222 165,230 165,244 149,236Z\" fill=\"#123d57\"/>" +
    "<path d=\"M165,230 181,222 181,236 165,244Z\" fill=\"#0c2a3f\"/>><<g fill=\"#ffe9a8\" opacity=\"0.9\">" +
    "<rect x=\"154\" y=\"220\" width=\"3\" height=\"3\"/>><<rect x=\"167\" y=\"217\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M196,195 210,202 196,209 182,202Z\" fill=\"#2a7fa3\"/>" +
    "<path d=\"M182,202 196,209 196,233 182,226Z\" fill=\"#123d57\"/>" +
    "<path d=\"M196,209 210,202 210,226 196,233Z\" fill=\"#0c2a3f\"/>><<g fill=\"#ffe9a8\" opacity=\"0.9\">" +
    "<rect x=\"187\" y=\"201\" width=\"3\" height=\"3\"/>><<rect x=\"198\" y=\"198\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M600,156 616,164 600,172 584,164Z\" fill=\"#2a7fa3\"/>" +
    "<path d=\"M584,164 600,172 600,184 584,176Z\" fill=\"#123d57\"/>" +
    "<path d=\"M600,172 616,164 616,176 600,184Z\" fill=\"#0c2a3f\"/>><<g fill=\"#ffe9a8\" opacity=\"0.9\">" +
    "<rect x=\"589\" y=\"162\" width=\"3\" height=\"3\"/>><<rect x=\"602\" y=\"159\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M640,163 654,170 640,177 626,170Z\" fill=\"#2a7fa3\"/>" +
    "<path d=\"M626,170 640,177 640,197 626,190Z\" fill=\"#123d57\"/>" +
    "<path d=\"M640,177 654,170 654,190 640,197Z\" fill=\"#0c2a3f\"/>><<g fill=\"#ffe9a8\" opacity=\"0.9\">" +
    "<rect x=\"631\" y=\"169\" width=\"3\" height=\"3\"/>><<rect x=\"642\" y=\"166\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M700,192 716,200 700,208 684,200Z\" fill=\"#2a7fa3\"/>" +
    "<path d=\"M684,200 700,208 700,222 684,214Z\" fill=\"#123d57\"/>" +
    "<path d=\"M700,208 716,200 716,214 700,222Z\" fill=\"#0c2a3f\"/>><<g fill=\"#ffe9a8\" opacity=\"0.9\">" +
    "<rect x=\"689\" y=\"198\" width=\"3\" height=\"3\"/>><<rect x=\"702\" y=\"195\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M790,220 806,228 790,236 774,228Z\" fill=\"#2a7fa3\"/>" +
    "<path d=\"M774,228 790,236 790,254 774,246Z\" fill=\"#123d57\"/>" +
    "<path d=\"M790,236 806,228 806,246 790,254Z\" fill=\"#0c2a3f\"/>><<g fill=\"#ffe9a8\" opacity=\"0.9\">" +
    "<rect x=\"779\" y=\"226\" width=\"3\" height=\"3\"/>><<rect x=\"792\" y=\"223\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M350,259 364,266 350,273 336,266Z\" fill=\"#2a7fa3\"/>" +
    "<path d=\"M336,266 350,273 350,289 336,282Z\" fill=\"#123d57\"/>" +
    "<path d=\"M350,273 364,266 364,282 350,289Z\" fill=\"#0c2a3f\"/>><<g fill=\"#ffe9a8\" opacity=\"0.9\">" +
    "<rect x=\"341\" y=\"265\" width=\"3\" height=\"3\"/>><<rect x=\"352\" y=\"262\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M250,254 262,260 250,266 238,260Z\" fill=\"#2a7fa3\"/>" +
    "<path d=\"M238,260 250,266 250,288 238,282Z\" fill=\"#123d57\"/>" +
    "<path d=\"M250,266 262,260 262,282 250,288Z\" fill=\"#0c2a3f\"/>><<g fill=\"#ffe9a8\" opacity=\"0.9\">" +
    "<rect x=\"243\" y=\"260\" width=\"3\" height=\"3\"/>><<rect x=\"252\" y=\"257\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M540,220 552,226 540,232 528,226Z\" fill=\"#2a7fa3\"/>" +
    "<path d=\"M528,226 540,232 540,246 528,240Z\" fill=\"#123d57\"/>" +
    "<path d=\"M540,232 552,226 552,240 540,246Z\" fill=\"#0c2a3f\"/>><<g fill=\"#ffe9a8\" opacity=\"0.9\">" +
    "<rect x=\"533\" y=\"226\" width=\"3\" height=\"3\"/>><<rect x=\"542\" y=\"223\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M222,244 V170 L270,170 V186 M194,194 L222,170 L250,194 M266,186 V214\" fill=\"none\" stroke=\"#ffd36a\" stroke-width=\"4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>" +
    "<path d=\"M704,254 V180 L752,180 V196 M676,204 L704,180 L732,204 M748,196 V224\" fill=\"none\" stroke=\"#ffd36a\" stroke-width=\"4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"terminal-rift\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"terminal-rift\" data-anchor-x=\"300\" data-anchor-y=\"94\" d=\"M300,157 326,170 326,240 300,253 274,240 274,170ZM300,121 314,128 314,158 300,165 286,158 286,128ZM297,128 303,128 303,96 297,96Z\"/>" +
    "<g class=\"zg-iso-lights\" fill=\"#ffe9a8\">><<rect x=\"288\" y=\"190\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"300\" y=\"182\" width=\"3\" height=\"3\"/>><<rect x=\"312\" y=\"194\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"290\" y=\"212\" width=\"3\" height=\"3\"/>><<rect x=\"308\" y=\"216\" width=\"3\" height=\"3\"/>><</g>><</g>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"zero-gate\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"zero-gate\" data-anchor-x=\"480\" data-anchor-y=\"130\" d=\"M462,145 472,150 472,238 462,243 452,238 452,150ZM498,145 508,150 508,238 498,243 488,238 488,150ZM452,150 508,150 508,134 452,134ZM470,134 490,134 490,120 470,120Z\"/>" +
    "<g class=\"zg-iso-lights\" fill=\"#ffe9a8\">><<rect x=\"458\" y=\"170\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"458\" y=\"196\" width=\"3\" height=\"3\"/>><<rect x=\"494\" y=\"170\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"494\" y=\"196\" width=\"3\" height=\"3\"/>><</g>><</g>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"core-district\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"core-district\" data-anchor-x=\"644\" data-anchor-y=\"124\" d=\"M618,159 636,168 636,246 618,255 600,246 600,168ZM650,125 668,134 668,244 650,253 632,244 632,134ZM680,167 694,174 694,236 680,243 666,236 666,174Z\"/>" +
    "<g class=\"zg-iso-lights\" fill=\"#ffe9a8\">><<rect x=\"612\" y=\"180\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"612\" y=\"200\" width=\"3\" height=\"3\"/>><<rect x=\"644\" y=\"160\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"644\" y=\"184\" width=\"3\" height=\"3\"/>><<rect x=\"644\" y=\"208\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"674\" y=\"200\" width=\"3\" height=\"3\"/>><</g>><</g>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"data-repair\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"data-repair\" data-anchor-x=\"820\" data-anchor-y=\"166\" d=\"M850,204 849,207 847,211 844,213 840,216 835,218 829,219 823,220 817,220 811,219 805,218 800,216 796,213 793,211 791,207 790,204 791,201 793,197 796,195 800,192 805,190 811,189 817,188 823,188 829,189 835,190 840,192 844,195 847,197 849,201 837,202 836,200 834,199 831,197 828,196 825,195 822,195 818,195 815,195 812,196 809,197 806,199 804,200 803,202 803,204 803,206 804,208 806,209 809,211 812,212 815,213 818,213 822,213 825,213 828,212 831,211 834,209 836,208 837,206 837,204ZM820,162 827,166 827,196 820,200 813,196 813,166Z\"/>" +
    "<path d=\"M810,204 h20 M820,194 v20\" stroke=\"#c99cff\" stroke-width=\"3\"/>><</g>><</g>" +
    "<g data-region=\"system\" class=\"zg-iso-region\">" +
    "<path d=\"M440,300 900,156 1190,232 1110,356 990,422 560,406Z\" fill=\"#3d4d80\" stroke=\"#8fa8ff\" stroke-opacity=\"0.45\" stroke-width=\"1.5\"/>" +
    "<path d=\"M1110,356 990,422 990,452 1110,386Z\" fill=\"#171d3c\"/>" +
    "<path d=\"M990,422 560,406 560,436 990,452Z\" fill=\"#171d3c\"/>" +
    "<path d=\"M560,406 440,300 440,330 560,436Z\" fill=\"#242e56\"/>" +
    "<g fill=\"none\" stroke=\"#c9d4ff\" stroke-opacity=\"0.1\" stroke-width=\"1\">" +
    "<path d=\"M520,318 L1000,236 M600,338 L1080,262 M680,362 L1120,300 M760,388 L1100,356 M560,400 L860,440\"/>><</g>" +
    "<path d=\"M556,336 L720,296 L760,274 L820,256\" fill=\"none\" stroke=\"#1b2d5a\" stroke-width=\"10\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>" +
    "<path d=\"M556,336 L720,296 L760,274 L820,256\" fill=\"none\" stroke=\"#8fa8ff\" stroke-width=\"1.5\" stroke-opacity=\"0.65\" stroke-dasharray=\"12 9\"/>" +
    "<path d=\"M640,404 L700,384 L760,336 L820,314\" fill=\"none\" stroke=\"#1b2d5a\" stroke-width=\"8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>" +
    "<path d=\"M640,404 L700,384 L760,336 L820,314\" fill=\"none\" stroke=\"#8fa8ff\" stroke-width=\"1.5\" stroke-opacity=\"0.65\" stroke-dasharray=\"12 9\"/>" +
    "<path d=\"M760,274 L800,330 L850,346\" fill=\"none\" stroke=\"#1b2d5a\" stroke-width=\"6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>" +
    "<path d=\"M760,274 L800,330 L850,346\" fill=\"none\" stroke=\"#8fa8ff\" stroke-width=\"1.5\" stroke-opacity=\"0.65\" stroke-dasharray=\"12 9\"/>" +
    "<path d=\"M900,410 L960,392 L1000,372\" fill=\"none\" stroke=\"#1b2d5a\" stroke-width=\"6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>" +
    "<path d=\"M900,410 L960,392 L1000,372\" fill=\"none\" stroke=\"#8fa8ff\" stroke-width=\"1.5\" stroke-opacity=\"0.65\" stroke-dasharray=\"12 9\"/>" +
    "<path d=\"M560,308 575,316 560,324 545,316Z\" fill=\"#4d5f96\"/>" +
    "<path d=\"M545,316 560,324 560,360 545,352Z\" fill=\"#242e56\"/>" +
    "<path d=\"M560,324 575,316 575,352 560,360Z\" fill=\"#171d3c\"/>><<g fill=\"#ffd36a\" opacity=\"0.85\">" +
    "<rect x=\"550\" y=\"313\" width=\"3\" height=\"3\"/>><<rect x=\"562\" y=\"310\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M604,339 617,346 604,353 591,346Z\" fill=\"#4d5f96\"/>" +
    "<path d=\"M591,346 604,353 604,375 591,368Z\" fill=\"#242e56\"/>" +
    "<path d=\"M604,353 617,346 617,368 604,375Z\" fill=\"#171d3c\"/>><<g fill=\"#ffd36a\" opacity=\"0.85\">" +
    "<rect x=\"596\" y=\"344\" width=\"3\" height=\"3\"/>><<rect x=\"606\" y=\"341\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M1060,270 1075,278 1060,286 1045,278Z\" fill=\"#4d5f96\"/>" +
    "<path d=\"M1045,278 1060,286 1060,312 1045,304Z\" fill=\"#242e56\"/>" +
    "<path d=\"M1060,286 1075,278 1075,304 1060,312Z\" fill=\"#171d3c\"/>><<g fill=\"#ffd36a\" opacity=\"0.85\">" +
    "<rect x=\"1050\" y=\"275\" width=\"3\" height=\"3\"/>><<rect x=\"1062\" y=\"272\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M1100,260 1112,266 1100,272 1088,266Z\" fill=\"#4d5f96\"/>" +
    "<path d=\"M1088,266 1100,272 1100,306 1088,300Z\" fill=\"#242e56\"/>" +
    "<path d=\"M1100,272 1112,266 1112,300 1100,306Z\" fill=\"#171d3c\"/>><<g fill=\"#ffd36a\" opacity=\"0.85\">" +
    "<rect x=\"1093\" y=\"265\" width=\"3\" height=\"3\"/>><<rect x=\"1102\" y=\"262\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M1020,303 1033,310 1020,317 1007,310Z\" fill=\"#4d5f96\"/>" +
    "<path d=\"M1007,310 1020,317 1020,337 1007,330Z\" fill=\"#242e56\"/>" +
    "<path d=\"M1020,317 1033,310 1033,330 1020,337Z\" fill=\"#171d3c\"/>><<g fill=\"#ffd36a\" opacity=\"0.85\">" +
    "<rect x=\"1012\" y=\"308\" width=\"3\" height=\"3\"/>><<rect x=\"1022\" y=\"305\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M520,292 532,298 520,304 508,298Z\" fill=\"#4d5f96\"/>" +
    "<path d=\"M508,298 520,304 520,328 508,322Z\" fill=\"#242e56\"/>" +
    "<path d=\"M520,304 532,298 532,322 520,328Z\" fill=\"#171d3c\"/>><<g fill=\"#ffd36a\" opacity=\"0.85\">" +
    "<rect x=\"513\" y=\"297\" width=\"3\" height=\"3\"/>><<rect x=\"522\" y=\"294\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M1140,262 1152,268 1140,274 1128,268Z\" fill=\"#4d5f96\"/>" +
    "<path d=\"M1128,268 1140,274 1140,292 1128,286Z\" fill=\"#242e56\"/>" +
    "<path d=\"M1140,274 1152,268 1152,286 1140,292Z\" fill=\"#171d3c\"/>><<g fill=\"#ffd36a\" opacity=\"0.85\">" +
    "<rect x=\"1133\" y=\"267\" width=\"3\" height=\"3\"/>><<rect x=\"1142\" y=\"264\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M680,378 692,384 680,390 668,384Z\" fill=\"#4d5f96\"/>" +
    "<path d=\"M668,384 680,390 680,406 668,400Z\" fill=\"#242e56\"/>" +
    "<path d=\"M680,390 692,384 692,400 680,406Z\" fill=\"#171d3c\"/>><<g fill=\"#ffd36a\" opacity=\"0.85\">" +
    "<rect x=\"673\" y=\"383\" width=\"3\" height=\"3\"/>><<rect x=\"682\" y=\"380\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M770,300 V242\" stroke=\"#242e56\" stroke-width=\"10\"/>" +
    "<path d=\"M770,300 V242\" stroke=\"#8fa8ff\" stroke-width=\"1.5\" stroke-opacity=\"0.6\"/>" +
    "<g fill=\"#c9d4ff\" opacity=\"0.2\">><<circle cx=\"774\" cy=\"230\" r=\"8\"/>><<circle cx=\"782\" cy=\"216\" r=\"11\"/>" +
    "<circle cx=\"794\" cy=\"202\" r=\"14\"/>><</g>><<path d=\"M1040,272 V228\" stroke=\"#242e56\" stroke-width=\"10\"/>" +
    "<path d=\"M1040,272 V228\" stroke=\"#8fa8ff\" stroke-width=\"1.5\" stroke-opacity=\"0.6\"/>" +
    "<g fill=\"#c9d4ff\" opacity=\"0.2\">><<circle cx=\"1044\" cy=\"216\" r=\"8\"/>><<circle cx=\"1052\" cy=\"202\" r=\"11\"/>" +
    "<circle cx=\"1064\" cy=\"188\" r=\"14\"/>><</g>><<g class=\"zg-iso-landmark-group\" data-landmark=\"pipeline-foundry\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"pipeline-foundry\" data-anchor-x=\"850\" data-anchor-y=\"272\" d=\"M830,281 852,292 852,352 830,363 808,352 808,292ZM866,264 882,272 882,350 866,358 850,350 850,272ZM816,292 886,292 886,282 816,282ZM830,254 837,258 837,282 830,286 823,282 823,258Z\"/>" +
    "<g class=\"zg-iso-lights\" fill=\"#ffe9a8\">><<rect x=\"820\" y=\"320\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"820\" y=\"336\" width=\"3\" height=\"3\"/>><<rect x=\"858\" y=\"310\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"858\" y=\"328\" width=\"3\" height=\"3\"/>><</g>><</g>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"mirror-isle\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"mirror-isle\" data-anchor-x=\"740\" data-anchor-y=\"316\" d=\"M714,352 740,322 766,352 740,384ZM729,338 740,322 751,338 740,354Z\"/>" +
    "<path d=\"M740,384 v12\" stroke=\"#6ee7b7\" stroke-width=\"2\" stroke-dasharray=\"4 4\"/>><</g>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"boot-gate\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"boot-gate\" data-anchor-x=\"590\" data-anchor-y=\"296\" d=\"M572,317 581,322 581,404 572,409 563,404 563,322ZM608,317 617,322 617,404 608,409 599,404 599,322ZM562,322 618,322 618,308 562,308ZM582,308 598,308 598,294 582,294Z\"/>" +
    "<g class=\"zg-iso-lights\" fill=\"#ffe9a8\">><<rect x=\"568\" y=\"346\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"568\" y=\"370\" width=\"3\" height=\"3\"/>><<rect x=\"604\" y=\"346\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"604\" y=\"370\" width=\"3\" height=\"3\"/>><</g>><</g>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"process-tower\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"process-tower\" data-anchor-x=\"480\" data-anchor-y=\"250\" d=\"M462,288 477,296 477,368 462,376 447,368 447,296ZM486,251 499,258 499,366 486,373 473,366 473,258ZM479,258 486,253 486,232 479,232Z\"/>" +
    "<g class=\"zg-iso-lights\" fill=\"#ffe9a8\">><<rect x=\"478\" y=\"290\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"478\" y=\"310\" width=\"3\" height=\"3\"/>><<rect x=\"478\" y=\"330\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"456\" y=\"326\" width=\"3\" height=\"3\"/>><<rect x=\"456\" y=\"346\" width=\"3\" height=\"3\"/>><</g>><</g>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"automation-workshop\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"automation-workshop\" data-anchor-x=\"950\" data-anchor-y=\"342\" d=\"M916,400 916,368 950,352 984,368 984,410 950,424ZM952,352 952,326 958,322 958,350Z\"/>" +
    "<g class=\"zg-iso-lights\" fill=\"#ffe9a8\">><<rect x=\"930\" y=\"380\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"966\" y=\"374\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M958,326 L982,318 L992,328\" fill=\"none\" stroke=\"#ffd36a\" stroke-width=\"3\" stroke-linecap=\"round\"/>" +
    "</g>><</g>><<g data-region=\"abyss\" class=\"zg-iso-region\">" +
    "<ellipse cx=\"470\" cy=\"520\" rx=\"390\" ry=\"94\" fill=\"#2a1030\" stroke=\"#ff3d7f\" stroke-opacity=\"0.4\" stroke-width=\"2\"/>" +
    "<ellipse cx=\"470\" cy=\"524\" rx=\"300\" ry=\"70\" fill=\"#1a0a20\"/>" +
    "<ellipse cx=\"470\" cy=\"528\" rx=\"210\" ry=\"46\" fill=\"#0f0516\"/>" +
    "<g fill=\"none\" stroke=\"#ff3d7f\" stroke-width=\"2\" stroke-opacity=\"0.75\" stroke-linecap=\"round\">" +
    "<path d=\"M160,520 L250,508 L320,530 L400,518\"/>><<path d=\"M560,540 L640,528 L700,546 L760,534\"/>" +
    "<path d=\"M430,486 L470,500 L520,492\"/>><<path d=\"M300,560 L380,552 M520,566 L590,556\"/>><</g>" +
    "<ellipse class=\"zg-iso-mist\" cx=\"470\" cy=\"480\" rx=\"380\" ry=\"40\" fill=\"url(#zg-iso-mist)\"/>" +
    "<path d=\"M180,471 193,478 180,485 167,478Z\" fill=\"#5a2a4a\"/>" +
    "<path d=\"M167,478 180,485 180,507 167,500Z\" fill=\"#2e1530\"/>" +
    "<path d=\"M180,485 193,478 193,500 180,507Z\" fill=\"#1d0c22\"/>" +
    "<path d=\"M240,500 251,506 240,512 229,506Z\" fill=\"#5a2a4a\"/>" +
    "<path d=\"M229,506 240,512 240,526 229,520Z\" fill=\"#2e1530\"/>" +
    "<path d=\"M240,512 251,506 251,520 240,526Z\" fill=\"#1d0c22\"/>" +
    "<path d=\"M620,442 632,448 620,454 608,448Z\" fill=\"#5a2a4a\"/>" +
    "<path d=\"M608,448 620,454 620,480 608,474Z\" fill=\"#2e1530\"/>" +
    "<path d=\"M620,454 632,448 632,474 620,480Z\" fill=\"#1d0c22\"/>" +
    "<path d=\"M700,474 711,480 700,486 689,480Z\" fill=\"#5a2a4a\"/>" +
    "<path d=\"M689,480 700,486 700,504 689,498Z\" fill=\"#2e1530\"/>" +
    "<path d=\"M700,486 711,480 711,498 700,504Z\" fill=\"#1d0c22\"/>" +
    "<path d=\"M760,505 770,510 760,515 750,510Z\" fill=\"#5a2a4a\"/>" +
    "<path d=\"M750,510 760,515 760,527 750,522Z\" fill=\"#2e1530\"/>" +
    "<path d=\"M760,515 770,510 770,522 760,527Z\" fill=\"#1d0c22\"/>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"plague-zone\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"plague-zone\" data-anchor-x=\"336\" data-anchor-y=\"462\" d=\"M300,546 300,502 336,484 372,502 372,546ZM312,504 336,492 360,504 360,478 336,466 312,478ZM370,520 384,514 384,494 370,500Z\"/>" +
    "<g class=\"zg-iso-lights\" fill=\"#ffe9a8\">><<rect x=\"326\" y=\"516\" width=\"3\" height=\"3\"/>" +
    "<rect x=\"344\" y=\"516\" width=\"3\" height=\"3\"/>><</g>" +
    "<path d=\"M336,484 v-10\" stroke=\"#7dff6a\" stroke-width=\"3\" stroke-linecap=\"round\"/>><</g>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"hunter-core\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"hunter-core\" data-anchor-x=\"490\" data-anchor-y=\"464\" d=\"M526,508 525,512 523,516 519,520 514,523 508,525 501,527 494,528 486,528 479,527 472,525 466,523 461,520 457,516 455,512 454,508 455,504 457,500 461,496 466,493 472,491 479,489 486,488 494,488 501,489 508,491 514,493 519,496 523,500 525,504 512,506 510,503 508,501 505,499 501,498 497,497 492,496 488,496 483,497 479,498 475,499 472,501 470,503 468,506 468,508 468,510 470,513 472,515 475,517 479,518 483,519 488,520 492,520 497,519 501,518 505,517 508,515 510,513 512,510 512,508ZM490,462 497,466 497,500 490,504 483,500 483,466Z\"/>" +
    "<path d=\"M482,508 h16 M490,500 v16\" stroke=\"#ff3d7f\" stroke-width=\"3\"/>><</g>" +
    "<g class=\"zg-iso-landmark-group\" data-landmark=\"old-world-archive\">" +
    "<path class=\"zg-iso-landmark\" data-landmark=\"old-world-archive\" data-anchor-x=\"700\" data-anchor-y=\"488\" d=\"M672,590 680,506 714,496 710,584ZM680,506 714,496 722,508 688,518Z\"/>" +
    "<path d=\"M688,526 l18,-4 M686,542 l18,-4 M684,558 l18,-4\" stroke=\"#ffe9a8\" stroke-width=\"2\" stroke-opacity=\"0.7\"/>" +
    "</g>><</g>" +
    "<path class=\"zg-iso-route\" d=\"M300,250 480,250 644,250 820,226 850,356 740,396 590,408 480,372 336,556 490,530 700,596\" fill=\"none\" stroke=\"#54f4ff\" stroke-width=\"2.5\" stroke-dasharray=\"8 10\" stroke-opacity=\"0.55\"/>" +
    "<ellipse class=\"zg-iso-fog\" cx=\"700\" cy=\"546\" rx=\"78\" ry=\"44\" fill=\"url(#zg-iso-fog)\"/>><</svg>";

  window.ZhiyuMapIllustration = {
    viewBox: VIEWBOX,
    anchors: ANCHORS,
    markup: MARKUP
  };
}());
