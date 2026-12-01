/* ============================================================
 * map.js — PyQuestMap：程序化 SVG 大陆 + 关卡节点叠层 + 纵向卷动 + 关卡面板
 *
 * ------------------------------------------------------------
 * 接缝（后续工单只依赖这里公开的东西）
 * ------------------------------------------------------------
 * 坐标空间
 *   PyQuestCampaign.WORLD = 2560×4320（原点左上，启程营地在左下、凯旋门在右上）。
 *   视口 view = { x, y, scale }：(x, y) 是舞台左上角对应的大陆坐标，
 *   scale = 舞台像素 / 大陆像素（细节 1、总览 min(舞台宽/2560, 舞台高/4320)）。
 *   舞台坐标 = ((世界 x − view.x) × scale, (世界 y − view.y) × scale)。
 *   节点用 campaign 的 level.coordinate 投影定位； continent SVG 与节点共用同一坐标，
 *   Three.js 半边（#50）用 PyQuestMap.buildContinentSvg(document).outerHTML →
 *   <img> → canvas → CanvasTexture 即可得到同一张底图（2560×4320）。
 *   当前视口写在 section.pq-map[data-pq-view="x,y,scale"]。
 *
 * 状态推导（只读档案，不写）
 *   PyQuestMap.isUnlocked(state, id)     主线解锁：W01 恒开；W(n+1) 在 levels[W(n)].trial.best.attempts > 0 时开放
 *   PyQuestMap.stateOf(state, id)        'locked' | 'available' | 'cleared' | 'mastered'
 *   PyQuestMap.displayStars(state, id)   0–3（地图星 = best.displayStars）
 *   PyQuestMap.riftStateOf(state, id)    'locked'（无试炼记录）| 'available'（有记录、裂隙未完成）| 'done'（已完成）
 *                                         节点上 data-pq-rift="available"|"done"（locked 无属性）；角标 role=img：
 *                                         available = 线稿「裂隙可挑战」，done = 实心「裂隙徽记」（样式在 rift.css）
 *   PyQuestMap.frontier(state)           第一个未通关（attempts === 0）的关卡；全部通关则为 W16
 *   PyQuestMap.view(game)                当前视口或 null
 *   PyQuestMap.focusLevel(game, id, { instant })  把视口平移到某关（试炼结束回地图时用）
 *   PyQuestMap.refresh(game)             档案变化后重算节点四态 / 星级 / 化身
 *
 * 关卡面板
 *   PyQuestMap.openLevelPanel(game, id) → 上下文对象或 null（锁定关不开面板）
 *   钩子：hooks.before('showLevelPanel', fn) / hooks.after('showLevelPanel', fn)
 *   fn 收到上下文 { game, id, level, region, state, stars, dialog, close }（after 时才有 dialog/close）。
 *   后续工单在 after 钩子里启用占位按钮：面板内
 *     button[data-pq-action="journey"|"trial"|"rift"|"labs"]   默认 disabled + 说明文字
 *     button[data-pq-action="crossref"][data-pq-chapter]        对照章节（本工单已启用）
 *   面板是 Core.openModal 弹窗（role=dialog，焦点陷阱 / Esc / 焦点归还），
 *   dialog 上有 data-pq-level-panel="<id>"，标题 id 形如 pq-dialog-title-N。
 *
 * 挂载
 *   hooks.after('showMap', fn)：替换 [data-pq-placeholder]，在 .pq-map__bar 追加「总览」。
 *   地图只读档案：不补形、不落盘（isUnlocked / stateOf / displayStars 对缺失的周记录按默认值处理）。
 *   要写 levels 的工单（试炼 / 旅程 / 裂隙 / 实验室）先调 Core.ensureArchiveShape(state) 再写字段。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Campaign = window.PyQuestCampaign;
  if (!Core || !Campaign) { console.error("[pyquest] core.js / campaign.js 未加载"); return; }

  var SVG_NS = "http://www.w3.org/2000/svg";
  var WORLD = Campaign.WORLD;
  var INK = "#2b1d0e", PARCHMENT = "#f3e7c9", FOREST = "#2f6b3a", RIVER = "#3aa7b8", ROCK = "#8a7a66", GOLD = "#e3a33b";
  var FAR_SCALE = 0.5; // 视口缩放低于此值时节点收成徽章（总览 / 进图动画的前半段）
  var STATE_TEXT = { locked: "未开放", available: "可挑战", cleared: "已通关", mastered: "已精通" };

  /* ============================================================
   * 状态推导
   * ============================================================ */

  function levelsOf(state) { return state && state.levels && typeof state.levels === "object" ? state.levels : {}; }

  function isUnlocked(state, id) {
    var prev = Campaign.prevLevel(id);
    if (!prev) return Campaign.levelById(id) !== null; // 表首（W01）恒开放
    var record = levelsOf(state)[prev.id];
    return !!(record && record.trial && record.trial.best && record.trial.best.attempts > 0);
  }

  function displayStars(state, id) {
    var record = levelsOf(state)[id];
    var best = record && record.trial && record.trial.best;
    return best && typeof best.displayStars === "number" ? Math.max(0, Math.min(3, best.displayStars)) : 0;
  }

  function stateOf(state, id) {
    if (!isUnlocked(state, id)) return "locked";
    var record = levelsOf(state)[id];
    var best = record && record.trial && record.trial.best;
    if (!best || !(best.attempts > 0)) return "available";
    return displayStars(state, id) >= 3 ? "mastered" : "cleared";
  }

  function frontier(state) {
    var map = levelsOf(state);
    for (var i = 0; i < Campaign.LEVELS.length; i++) {
      var record = map[Campaign.LEVELS[i].id];
      var best = record && record.trial && record.trial.best;
      if (!best || !(best.attempts > 0)) return Campaign.LEVELS[i];
    }
    return Campaign.LEVELS[Campaign.LEVELS.length - 1];
  }

  /* ============================================================
   * SVG 小工具
   * ============================================================ */

  function svgEl(tag, attrs, parent) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (key) { el.setAttribute(key, String(attrs[key])); });
    if (parent) parent.appendChild(el);
    return el;
  }
  function group(parent, x, y, scale, className) {
    var g = svgEl("g", { transform: "translate(" + x + " " + y + ")" + (scale && scale !== 1 ? " scale(" + scale + ")" : "") }, parent);
    if (className) g.setAttribute("class", className);
    return g;
  }
  // 固定种子的装饰随机：地图外观必须可复现（与档案 rngState 无关，不消耗玩家种子）
  function mulberry32(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) >>> 0;
      var t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function fmt(n) { return Math.round(n * 10) / 10; }
  // Catmull-Rom → 三次贝塞尔：过点的平滑曲线（闭合 = 岛屿轮廓，开放 = 路径）
  function smoothPath(points, closed) {
    var n = points.length;
    var at = function (i) { return closed ? points[(i + n) % n] : points[Math.min(Math.max(i, 0), n - 1)]; };
    var d = "M" + fmt(points[0][0]) + " " + fmt(points[0][1]);
    var segments = closed ? n : n - 1;
    for (var i = 0; i < segments; i++) {
      var p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
      d += " C" + fmt(p1[0] + (p2[0] - p0[0]) / 6) + " " + fmt(p1[1] + (p2[1] - p0[1]) / 6)
         + " " + fmt(p2[0] - (p3[0] - p1[0]) / 6) + " " + fmt(p2[1] - (p3[1] - p1[1]) / 6)
         + " " + fmt(p2[0]) + " " + fmt(p2[1]);
    }
    return closed ? d + " Z" : d;
  }

  /* ============================================================
   * 手绘贴纸风构件（2px 墨线 + 平涂）
   * ============================================================ */

  // 贴纸风构件：shape() 把带墨线描边的平涂图形追加进组 g（fill 为 "none" 即纯线稿）
  function shape(g, tag, attrs, fill, width, stroke) {
    var el = svgEl(tag, attrs, g);
    el.setAttribute("fill", fill || "none");
    el.setAttribute("stroke", stroke || INK);
    el.setAttribute("stroke-width", width || 3);
    el.setAttribute("stroke-linejoin", "round");
    el.setAttribute("stroke-linecap", "round");
    return el;
  }
  function flat(g, tag, attrs, fill, opacity) {
    var el = svgEl(tag, attrs, g);
    el.setAttribute("fill", fill);
    if (opacity !== undefined) el.setAttribute("opacity", opacity);
    return el;
  }

  function tree(parent, x, y, s, kind, rnd) {
    var g = group(parent, x, y, s * (0.8 + rnd() * 0.5));
    if (kind === "pine") {
      shape(g, "path", { d: "M-22 0 L0 -58 L22 0 Z" }, "#2f6b3a");
      shape(g, "path", { d: "M-17 -26 L0 -72 L17 -26 Z" }, "#3b7d47");
      shape(g, "rect", { x: -4, y: 0, width: 8, height: 14 }, "#8a7a66", 2);
    } else {
      shape(g, "rect", { x: -4, y: -8, width: 8, height: 22 }, "#8a7a66", 2);
      shape(g, "circle", { cx: 0, cy: -30, r: 26 }, "#5a9a4a");
      shape(g, "circle", { cx: -14, cy: -18, r: 16 }, "#6fae5a", 2);
      flat(g, "circle", { cx: 6, cy: -38, r: 7 }, "#ffffff", 0.35);
    }
    return g;
  }

  function mountain(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-110 0 L-20 -150 L40 -60 L70 -100 L130 0 Z" }, "#8a7a66");
    shape(g, "path", { d: "M-20 -150 L-40 -110 L-14 -118 L0 -96 L18 -120 L40 -60" }, "#ffffff", 2);
    return g;
  }

  function cloud(parent, x, y, s, delay) {
    // 外层 g 用 transform 属性定位，内层 g 才做 CSS 漂移动画（CSS transform 会覆盖属性 transform）
    var outer = group(parent, x, y, s);
    var g = svgEl("g", { class: "pq-cloud" }, outer);
    g.style.animationDelay = delay + "s";
    [[0, 0, 46], [40, 8, 34], [-42, 10, 30], [14, -18, 30]].forEach(function (c) {
      flat(g, "circle", { cx: c[0], cy: c[1], r: c[2] }, "#ffffff", 0.85);
    });
    flat(g, "rect", { x: -70, y: 10, width: 140, height: 28, rx: 14 }, "#ffffff", 0.85);
    return outer;
  }

  function flag(parent, x, y, s, color) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M0 0 L0 -70" }, "none", 4);
    shape(g, "path", { d: "M0 -70 L46 -58 L0 -44 Z" }, color || GOLD, 2);
    return g;
  }

  /* 各地区据点意象（GDD §2） */
  function tent(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-70 0 L0 -90 L70 0 Z" }, "#e8d5a8");
    shape(g, "path", { d: "M0 0 L0 -90 L-26 0 Z" }, "#c9a86a", 2);
    shape(g, "path", { d: "M-70 0 L-90 10 M70 0 L90 10" }, "none", 2);
    return g;
  }
  function campfire(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "ellipse", { cx: 0, cy: 10, rx: 38, ry: 10 }, ROCK, 2);
    shape(g, "path", { d: "M-30 8 L30 -4 M-30 -4 L30 8" }, "none", 6);
    shape(g, "path", { d: "M0 -58 C18 -34 24 -22 12 -4 C-4 -10 -20 -18 0 -58 Z" }, "#e07a2f", 2);
    shape(g, "path", { d: "M2 -34 C10 -24 10 -16 6 -8 C-2 -12 -6 -18 2 -34 Z" }, GOLD, 2);
    return g;
  }
  function signpost(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M0 0 L0 -80" }, "none", 5);
    shape(g, "path", { d: "M-44 -80 L44 -80 L58 -66 L44 -52 L-44 -52 Z" }, PARCHMENT);
    return g;
  }
  function house(parent, x, y, s, wall) {
    var g = group(parent, x, y, s);
    shape(g, "rect", { x: -50, y: -60, width: 100, height: 60 }, wall || "#e8d5a8");
    shape(g, "path", { d: "M-62 -60 L0 -110 L62 -60 Z" }, "#b5651d");
    shape(g, "rect", { x: 22, y: -104, width: 16, height: 34 }, ROCK, 2);
    shape(g, "rect", { x: -12, y: -34, width: 24, height: 34 }, "#8a7a66", 2);
    flat(g, "circle", { cx: 30, cy: -120, r: 9 }, "#ffffff", 0.7);
    flat(g, "circle", { cx: 42, cy: -136, r: 6 }, "#ffffff", 0.5);
    return g;
  }
  function anvil(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-46 -30 L46 -30 L30 -14 L14 -14 L14 0 L-14 0 L-14 -14 L-30 -14 Z" }, "#5a6b7a");
    shape(g, "rect", { x: -30, y: 0, width: 60, height: 14 }, ROCK, 2);
    return g;
  }
  function castle(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "rect", { x: -110, y: -90, width: 220, height: 90 }, "#d9cfe6");
    [[-110, -130, 44], [66, -130, 44], [-22, -170, 44]].forEach(function (t) {
      shape(g, "rect", { x: t[0], y: t[1], width: t[2], height: t[1] === -170 ? 170 : 130 }, "#e6def0");
      shape(g, "path", { d: "M" + (t[0] - 6) + " " + t[1] + " L" + (t[0] + t[2] / 2) + " " + (t[1] - 46) + " L" + (t[0] + t[2] + 6) + " " + t[1] + " Z" }, "#6b3fa0");
    });
    shape(g, "path", { d: "M-22 0 L-22 -50 A22 22 0 0 1 22 -50 L22 0 Z" }, "#6b3fa0", 2);
    flag(g, -88, -176, 0.9, "#6b3fa0");
    flag(g, 88, -176, 0.9, GOLD);
    return g;
  }
  function lighthouse(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-26 0 L-16 -120 L16 -120 L26 0 Z" }, PARCHMENT);
    shape(g, "path", { d: "M-20 -30 L20 -30 L18 -56 L-18 -56 Z M-17 -82 L17 -82 L16 -100 L-16 -100 Z" }, "#b23a3a", 2);
    shape(g, "rect", { x: -20, y: -146, width: 40, height: 26 }, GOLD, 2);
    shape(g, "path", { d: "M-26 -146 L0 -172 L26 -146 Z" }, "#b23a3a");
    shape(g, "path", { d: "M-44 -140 L-30 -136 M44 -140 L30 -136" }, "none", 4, GOLD);
    return g;
  }
  function boat(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-50 0 L50 0 L30 24 L-30 24 Z" }, ROCK);
    shape(g, "path", { d: "M0 0 L0 -70 L40 -8 Z" }, PARCHMENT, 2);
    shape(g, "path", { d: "M0 -70 L-34 -8 L0 -8 Z" }, "#e8d5a8", 2);
    return g;
  }
  function dock(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "rect", { x: -100, y: -10, width: 200, height: 16 }, "#b5651d", 2);
    for (var i = -90; i <= 80; i += 34) shape(g, "rect", { x: i, y: -10, width: 8, height: 44 }, ROCK, 2);
    return g;
  }
  function wall(parent, x, y, s, width) {
    var g = group(parent, x, y, s);
    var w = width || 300;
    shape(g, "rect", { x: -w / 2, y: -70, width: w, height: 70 }, "#5a6b7a");
    for (var cx = -w / 2; cx < w / 2; cx += 44) shape(g, "rect", { x: cx + 6, y: -92, width: 28, height: 24 }, "#7a8a98", 2);
    return g;
  }
  function gate(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-60 0 L-60 -80 A60 60 0 0 1 60 -80 L60 0 Z" }, "#7a8a98");
    shape(g, "path", { d: "M-38 0 L-38 -62 A38 38 0 0 1 38 -62 L38 0 Z" }, "#3d2a1a");
    return g;
  }
  function watchtower(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-34 0 L-26 -120 L26 -120 L34 0 Z" }, "#7a8a98");
    shape(g, "rect", { x: -36, y: -150, width: 72, height: 30 }, "#5a6b7a");
    shape(g, "path", { d: "M-40 -150 L0 -186 L40 -150 Z" }, "#b23a3a");
    shape(g, "rect", { x: -10, y: -100, width: 20, height: 28 }, INK, 2);
    flag(g, 30, -184, 0.8, "#5a6b7a");
    return g;
  }
  function spireTower(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-44 0 L-30 -190 L30 -190 L44 0 Z" }, "#1f8a8a");
    shape(g, "path", { d: "M-36 0 L-24 -190 L0 -190 L0 0 Z" }, "#19b3b3", 2);
    shape(g, "path", { d: "M-48 -190 L0 -280 L48 -190 Z" }, "#0f6f6f");
    flat(g, "circle", { cx: 0, cy: -150, r: 16, stroke: INK, "stroke-width": 2 }, GOLD);
    flat(g, "path", { d: "M-14 -60 L0 -90 L14 -60 M-10 -40 L10 -40", fill: "none", stroke: PARCHMENT, "stroke-width": 4, "stroke-linecap": "round" }, "none");
    flag(g, 0, -278, 0.8, "#19b3b3");
    return g;
  }
  function astrolabe(parent, x, y, s) {
    var g = group(parent, x, y, s);
    flat(g, "circle", { cx: 0, cy: 0, r: 70, fill: "none", stroke: INK, "stroke-width": 5 }, "none");
    flat(g, "ellipse", { cx: 0, cy: 0, rx: 70, ry: 26, fill: "none", stroke: INK, "stroke-width": 3, transform: "rotate(-24)" }, "none");
    flat(g, "ellipse", { cx: 0, cy: 0, rx: 70, ry: 26, fill: "none", stroke: INK, "stroke-width": 3, transform: "rotate(38)" }, "none");
    flat(g, "circle", { cx: 0, cy: 0, r: 9, stroke: INK, "stroke-width": 2 }, GOLD);
    shape(g, "path", { d: "M-40 70 L0 40 L40 70" }, "none", 5);
    return g;
  }
  function cave(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-90 0 L-70 -90 L-20 -120 L40 -100 L80 -30 L90 0 Z" }, ROCK);
    shape(g, "path", { d: "M-40 0 L-34 -56 A36 36 0 0 1 34 -56 L40 0 Z" }, INK, 2);
    return g;
  }
  function bones(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-120 0 C-60 -40 60 -40 120 0" }, "none", 10, PARCHMENT);
    for (var i = -90; i <= 60; i += 50) shape(g, "path", { d: "M" + i + " -22 L" + (i - 14) + " 26" }, "none", 8, PARCHMENT);
    shape(g, "path", { d: "M120 0 L190 -18 L170 10 L200 20 L150 34 L120 20 Z" }, PARCHMENT, 2);
    flat(g, "circle", { cx: 168, cy: 4, r: 6 }, INK);
    return g;
  }
  function triumphArch(parent, x, y, s) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M-100 0 L-100 -150 L100 -150 L100 0 L50 0 L50 -80 A50 50 0 0 0 -50 -80 L-50 0 Z" }, "#d9c27a");
    shape(g, "rect", { x: -112, y: -170, width: 224, height: 24 }, GOLD, 2);
    flag(g, -84, -170, 1, GOLD);
    flag(g, 84, -170, 1, "#b23a3a");
    return g;
  }

  /* ============================================================
   * 大陆底图（纯程序化，无外部资源）
   * ============================================================ */

  var ISLAND = [
    [1280, 150], [1900, 220], [2300, 600], [2380, 1100], [2250, 1600], [2400, 2100], [2300, 2600], [2380, 3100],
    [2150, 3500], [2200, 3900], [1700, 4180], [1100, 4100], [600, 4200], [200, 3800], [150, 3200], [300, 2700],
    [120, 2200], [250, 1700], [100, 1200], [300, 700], [700, 250],
  ];
  // 地区色带的上缘 y（与北侧相邻地区的分界）；下缘 = 南侧相邻地区的上缘，最南到大陆底
  var REGION_BAND_TOPS = { camp: 3800, forge: 3520, crown: 2730, harbor: 2140, fort: 1880, spire: 810, lair: 370, triumph: 140 };
  var REGION_ORDER_SOUTH = ["camp", "forge", "crown", "harbor", "fort", "spire", "lair", "triumph"];

  var svgSeq = 0; // defs id 按次编号：Three.js 工单在离屏再建一份大陆做贴图时不会与页面内的 id 冲突

  function buildContinentSvg(doc) {
    var rnd = mulberry32(20261201);
    var uid = ++svgSeq;
    var ids = { sea: "pq-sea-" + uid, land: "pq-land-" + uid, clip: "pq-island-clip-" + uid, mask: "pq-sea-mask-" + uid };
    var svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pq-map__continent");
    svg.setAttribute("viewBox", "0 0 " + WORLD.width + " " + WORLD.height);
    svg.setAttribute("width", WORLD.width);
    svg.setAttribute("height", WORLD.height);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "奇幻大陆：从左下的启程营地蜿蜒到右上的凯旋门");

    var defs = svgEl("defs", null, svg);
    var sea = svgEl("linearGradient", { id: ids.sea, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    svgEl("stop", { offset: 0, "stop-color": "#bfe4ea" }, sea);
    svgEl("stop", { offset: 1, "stop-color": "#8fcbd6" }, sea);
    var land = svgEl("linearGradient", { id: ids.land, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    svgEl("stop", { offset: 0, "stop-color": "#e9e2c6" }, land);
    svgEl("stop", { offset: 0.5, "stop-color": "#d8e2bd" }, land);
    svgEl("stop", { offset: 1, "stop-color": "#cfe3b5" }, land);

    var outline = ISLAND.map(function (p) { return [p[0] + (rnd() - 0.5) * 60, p[1] + (rnd() - 0.5) * 60]; });
    var islandD = smoothPath(outline, true);
    var clip = svgEl("clipPath", { id: ids.clip }, defs);
    svgEl("path", { d: islandD }, clip);
    var mask = svgEl("mask", { id: ids.mask }, defs);
    svgEl("rect", { x: 0, y: 0, width: WORLD.width, height: WORLD.height, fill: "#fff" }, mask);
    svgEl("path", { d: islandD, fill: "#000", stroke: "#000", "stroke-width": 140 }, mask);

    svgEl("rect", { x: 0, y: 0, width: WORLD.width, height: WORLD.height, fill: "url(#" + ids.sea + ")" }, svg);
    // 近岸浪纹只画在岛屿之外（mask 挖掉陆地与浅滩）
    var waves = svgEl("g", { mask: "url(#" + ids.mask + ")" }, svg);
    for (var i = 0; i < 120; i++) {
      var wx = rnd() * WORLD.width, wy = rnd() * WORLD.height;
      svgEl("path", { d: "M" + fmt(wx) + " " + fmt(wy) + " q12 -10 24 0 q12 10 24 0", fill: "none", stroke: "#ffffff", "stroke-width": 3, opacity: 0.5, "stroke-linecap": "round" }, waves);
    }
    // 浅滩 + 沙滩 + 陆地
    svgEl("path", { d: islandD, fill: "#a9d8d2", stroke: "#a9d8d2", "stroke-width": 160, "stroke-linejoin": "round" }, svg);
    svgEl("path", { d: islandD, fill: "#ecd9a8", stroke: "#ecd9a8", "stroke-width": 70, "stroke-linejoin": "round" }, svg);

    var landGroup = svgEl("g", { "clip-path": "url(#" + ids.clip + ")" }, svg);
    svgEl("path", { d: islandD, fill: "url(#" + ids.land + ")" }, landGroup);
    // 地区色带（GDD §2 强调色，低透明度）与分界虚线
    REGION_ORDER_SOUTH.forEach(function (key, index) {
      var top = REGION_BAND_TOPS[key];
      var bottom = index > 0 ? REGION_BAND_TOPS[REGION_ORDER_SOUTH[index - 1]] : WORLD.height;
      svgEl("rect", { x: 0, y: top, width: WORLD.width, height: bottom - top, fill: Campaign.REGIONS[key].accent, opacity: 0.11 }, landGroup);
      if (index < REGION_ORDER_SOUTH.length - 1) {
        svgEl("path", { d: smoothPath([[0, top + 30], [640, top - 30], [1280, top + 30], [1920, top - 30], [2560, top + 30]], false), fill: "none", stroke: INK, "stroke-width": 3, "stroke-dasharray": "14 18", opacity: 0.28 }, landGroup);
      }
    });
    // 装饰：山脉贴两岸、树成林、云在上方漂
    var decor = svgEl("g", null, landGroup);
    [[330, 1500], [300, 3300], [2230, 1250], [2260, 3350], [300, 800], [2180, 2300], [2250, 3800]].forEach(function (p) { mountain(decor, p[0], p[1], 1); });
    [[1500, 900, 0.8], [700, 2850, 0.7]].forEach(function (p) { mountain(decor, p[0], p[1], p[2]); });
    var treeKinds = ["pine", "round"];
    for (var t = 0; t < 90; t++) {
      var tx = 180 + rnd() * 2200, ty = 220 + rnd() * 3880;
      if (nearNodes(tx, ty, 190) || nearLabel(tx, ty, 200)) continue;
      tree(decor, tx, ty, 0.9 + rnd() * 0.6, treeKinds[rnd() < 0.55 ? 0 : 1], rnd);
    }
    // 据点与地貌意象（位置避开节点卡片与路径）
    tent(landGroup, 760, 3900, 1); tent(landGroup, 1000, 3830, 0.8); campfire(landGroup, 880, 4030, 1); signpost(landGroup, 1180, 3990, 1);
    house(landGroup, 1320, 3520, 1); house(landGroup, 1460, 3760, 0.9, "#e2cfa0"); anvil(landGroup, 700, 3500, 1);
    castle(landGroup, 1880, 3260, 1);
    lighthouse(landGroup, 300, 2420, 1); dock(landGroup, 1260, 2440, 1); boat(landGroup, 300, 2200, 0.9); boat(landGroup, 1440, 2720, 0.7);
    wall(landGroup, 760, 1900, 1, 480); gate(landGroup, 1080, 1900, 1); wall(landGroup, 1480, 1900, 1, 300); watchtower(landGroup, 1720, 1900, 1);
    spireTower(landGroup, 2280, 1320, 1); astrolabe(landGroup, 1280, 1740, 1);
    cave(landGroup, 420, 720, 1); cave(landGroup, 1880, 940, 0.8); bones(landGroup, 1340, 840, 1);
    triumphArch(landGroup, 2300, 420, 1);

    // 路径：穿过 16 个节点坐标的平滑丝带
    var pathPoints = Campaign.LEVELS.map(function (level) { return level.coordinate; });
    var pathD = smoothPath(pathPoints, false);
    svgEl("path", { d: pathD, fill: "none", stroke: INK, "stroke-width": 60, "stroke-linecap": "round", opacity: 0.18 }, landGroup);
    svgEl("path", { d: pathD, fill: "none", stroke: "#efe0b8", "stroke-width": 52, "stroke-linecap": "round" }, landGroup);
    svgEl("path", { d: pathD, fill: "none", stroke: ROCK, "stroke-width": 4, "stroke-dasharray": "18 16", opacity: 0.6 }, landGroup);

    // 地区名（paint-order:stroke 让羊皮纸色描边垫在字下，保证在色带上可读；pq-display = 展示字体，#52）
    var font = "Noto Sans SC, PingFang SC, Microsoft YaHei, system-ui, sans-serif";
    Campaign.REGION_ORDER.forEach(function (key) {
      var region = Campaign.REGIONS[key];
      var g = group(landGroup, region.center[0], region.center[1], 1, "pq-map__label");
      g.setAttribute("text-anchor", "middle");
      var title = svgEl("text", { class: "pq-display", x: 0, y: 0, fill: region.accent, stroke: PARCHMENT, "stroke-width": 10, "paint-order": "stroke", "stroke-linejoin": "round", "font-size": 72, "font-weight": 800, "letter-spacing": 6, "font-family": font }, g);
      title.textContent = region.name;
      var sub = svgEl("text", { x: 0, y: 48, fill: INK, stroke: PARCHMENT, "stroke-width": 8, "paint-order": "stroke", "font-size": 30, "font-weight": 600, opacity: 0.85, "font-family": font }, g);
      sub.textContent = region.module + " · " + region.levels.map(function (week) { return Campaign.weekLabel(Campaign.levelById(week)); }).join(" ");
    });

    var clouds = svgEl("g", { class: "pq-clouds" }, svg);
    [[600, 420, 1.2, 0], [1900, 1600, 1, -6], [500, 2200, 1.1, -12], [2100, 2900, 1.3, -3], [900, 3700, 1, -9], [2200, 650, 0.9, -15]].forEach(function (c) { cloud(clouds, c[0], c[1], c[2], c[3]); });
    return svg;
  }

  function nearNodes(x, y, r) {
    return Campaign.LEVELS.some(function (level) {
      var dx = level.coordinate[0] - x, dy = level.coordinate[1] - y;
      return dx * dx + dy * dy < r * r;
    });
  }
  function nearLabel(x, y, r) {
    return Campaign.REGION_ORDER.some(function (key) {
      var c = Campaign.REGIONS[key].center, dx = c[0] - x, dy = c[1] - y;
      return dx * dx + dy * dy < r * r;
    });
  }

  /* ============================================================
   * 节点与化身（HTML 叠层）
   * ============================================================ */

  var ICONS = {
    camp: "M3 20 L12 5 L21 20 Z M12 20 L12 5 M3 20 L1 22 M21 20 L23 22",
    forge: "M4 11 L20 11 L17 15 L14 15 L14 19 L10 19 L10 15 L7 15 Z M7 20 L17 20",
    crown: "M4 20 L4 10 L8 13 L12 6 L16 13 L20 10 L20 20 Z M12 20 L12 16",
    harbor: "M9 21 L10 7 L14 7 L15 21 Z M9 7 L12 3 L15 7 Z",
    fort: "M5 21 L5 8 L8 8 L8 11 L11 11 L11 8 L13 8 L13 11 L16 11 L16 8 L19 8 L19 21 Z M10 21 L10 15 L14 15 L14 21",
    spire: "M8 21 L10 6 L14 6 L16 21 Z M7 6 L12 2 L17 6 Z",
    lair: "M3 21 L5 10 L10 5 L18 7 L21 14 L21 21 Z M10 21 L10 15 A2 2 0 0 1 14 15 L14 21",
    triumph: "M5 21 L5 6 L19 6 L19 21 M8 21 L8 12 A4 4 0 0 1 16 12 L16 21",
  };
  var LOCK_PATH = "M7 11 L7 8 A5 5 0 0 1 17 8 L17 11 M5 11 L19 11 L19 20 L5 20 Z M12 15 L12 17";
  var STAR_PATH = "M12 2.5 L14.9 8.6 L21.5 9.5 L16.7 14.1 L17.9 20.7 L12 17.5 L6.1 20.7 L7.3 14.1 L2.5 9.5 L9.1 8.6 Z";
  var RIFT_PATH = "M13 2 L8 10 L12 11 L7 22 L17 9 L12.5 9.5 L16 2 Z"; // 裂隙角标（#55：PyQuestArt rift 的线稿回退）

  // 地区据点徽章 / 锁 / 星：24×24 线稿（path 常量是本文件内容，不是用户输入）
  function iconSvg(path, className) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", className);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svgEl("path", { d: path, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" }, svg);
    return svg;
  }

  // 贴纸图标（#52 art.js）：门面缺席或未知名时回退到本文件的线稿
  function artIcon(name, className, fallbackPath) {
    var art = window.PyQuestArt;
    return art && art.iconNames.indexOf(name) >= 0 ? art.icon(name, className) : iconSvg(fallbackPath, className);
  }

  function buildAvatar() {
    var avatar = Core.element("div", "pq-avatar");
    avatar.setAttribute("data-pq-avatar", "");
    avatar.setAttribute("aria-hidden", "true");
    return avatar;
  }

  // 门面缺席时的默认小蟒线稿（与 art.js 的 default 皮肤同形）
  function defaultAvatarSvg() {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 48 64");
    svg.setAttribute("class", "pq-avatar__body");
    svg.setAttribute("aria-hidden", "true");
    flat(svg, "ellipse", { cx: 24, cy: 58, rx: 18, ry: 5 }, INK, 0.22);
    shape(svg, "path", { d: "M8 52 C8 40 40 40 40 52 C40 60 8 60 8 52 Z" }, "#3b8a4a", 2);
    shape(svg, "path", { d: "M31 48 C36 40 31 30 25 26 C19 22 19 16 24 12" }, "#3b8a4a", 2);
    flat(svg, "circle", { cx: 24, cy: 13, r: 9.5, stroke: INK, "stroke-width": 2 }, "#3b8a4a");
    flat(svg, "circle", { cx: 27.5, cy: 11, r: 2.3 }, INK);
    flat(svg, "path", { d: "M33 14 L43 15 L38 18 Z" }, "#b23a3a");
    shape(svg, "path", { d: "M14 7 L34 7 L30 1 L18 1 Z" }, GOLD, 2);
    flat(svg, "path", { d: "M14 50 C18 52 22 52 26 50 M22 56 C26 58 30 57 33 55", fill: "none", stroke: "#2f6b3a", "stroke-width": 2, "stroke-linecap": "round" }, "none");
    return svg;
  }

  // 化身外观 = archive.activeSkin（纯装饰）；未知键由门面回退 default，data-pq-skin 记录实际渲染的皮肤
  function renderAvatar(avatar, skinKey) {
    var art = window.PyQuestArt;
    var key = art ? art.skinMeta(skinKey).key : "default";
    avatar.setAttribute("data-pq-skin", key);
    Core.clear(avatar);
    avatar.appendChild(art ? art.skinSvg(key, "pq-avatar__body") : defaultAvatarSvg());
  }

  function buildNode(level) {
    var region = Campaign.REGIONS[level.region];
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pq-node is-locked";
    btn.setAttribute("data-pq-level", level.id);
    btn.style.setProperty("--pq-accent", region.accent);
    var badge = Core.element("span", "pq-node__badge");
    badge.setAttribute("aria-hidden", "true");
    badge.appendChild(artIcon(level.region, "pq-node__icon", ICONS[level.region]));
    badge.appendChild(artIcon("lock", "pq-node__lock", LOCK_PATH));
    var body = Core.element("span", "pq-node__body");
    body.appendChild(Core.element("span", "pq-node__region", region.name));
    body.appendChild(Core.element("span", "pq-node__title", Campaign.weekLabel(level) + " · " + level.title));
    var stars = Core.element("span", "pq-node__stars");
    stars.setAttribute("role", "img");
    for (var i = 0; i < 3; i++) {
      var star = artIcon("star", "pq-node__star", STAR_PATH);
      star.setAttribute("data-pq-star", "off");
      stars.appendChild(star);
    }
    body.appendChild(stars);
    var hint = Core.element("span", "pq-node__hint", STATE_TEXT.locked);
    hint.setAttribute("data-pq-node-hint", "");
    body.appendChild(hint);
    btn.appendChild(badge);
    btn.appendChild(body);
    // 裂隙角标（GDD §6：裂隙可用时加角标）：refreshNode 按 riftStateOf 点亮——
    // available（试炼有记录、裂隙未完成）= 线稿「裂隙可挑战」；done（已完成）= 实心「裂隙徽记」；locked 时隐藏
    var rift = Core.element("span", "pq-node__rift");
    rift.setAttribute("aria-hidden", "true");
    rift.appendChild(artIcon("rift", "pq-node__rift-icon", RIFT_PATH));
    btn.appendChild(rift);
    return btn;
  }

  // 裂隙三态：没有试炼记录 → locked；有记录但未完成 → available；completed → done
  function riftStateOf(state, id) {
    var record = levelsOf(state)[id];
    var best = record && record.trial && record.trial.best;
    if (!best || !(best.attempts > 0)) return "locked";
    return record.rift && record.rift.completed === true ? "done" : "available";
  }
  var RIFT_TEXT = { available: "裂隙可挑战", done: "裂隙徽记" };

  function refreshNode(btn, state, stars, riftState) {
    btn.classList.toggle("is-locked", state === "locked");
    btn.classList.toggle("is-available", state === "available");
    btn.classList.toggle("is-cleared", state === "cleared");
    btn.classList.toggle("is-mastered", state === "mastered");
    if (state === "locked") btn.setAttribute("aria-disabled", "true"); else btn.removeAttribute("aria-disabled");
    var starEls = btn.querySelectorAll(".pq-node__star");
    for (var i = 0; i < starEls.length; i++) starEls[i].setAttribute("data-pq-star", i < stars ? "on" : "off");
    var hint = btn.querySelector("[data-pq-node-hint]");
    var text = STATE_TEXT[state];
    hint.textContent = text;
    var level = Campaign.levelById(btn.getAttribute("data-pq-level"));
    riftState = RIFT_TEXT[riftState] ? riftState : "locked";
    if (riftState === "locked") btn.removeAttribute("data-pq-rift"); else btn.setAttribute("data-pq-rift", riftState);
    var rift = btn.querySelector(".pq-node__rift");
    if (rift) {
      // 角标是 role=img 的图形：可见时用 aria-label 说出状态，隐藏时对辅助技术隐藏
      if (riftState === "locked") {
        rift.setAttribute("aria-hidden", "true");
        rift.removeAttribute("role");
        rift.removeAttribute("aria-label");
      } else {
        rift.removeAttribute("aria-hidden");
        rift.setAttribute("role", "img");
        rift.setAttribute("aria-label", RIFT_TEXT[riftState]);
      }
    }
    btn.setAttribute("aria-label", Campaign.weekLabel(level) + " " + level.title + "，" + text + (state === "locked" ? "" : "，" + stars + " 星") + (riftState === "locked" ? "" : "，" + RIFT_TEXT[riftState]));
  }

  /* ============================================================
   * 地图视图（卷动 / 总览 / 节点投影）
   * ============================================================ */

  var currentView = null;

  function MapView(game, section) {
    this.game = game;
    this.section = section;
    this.nodes = {};
    this.view = { x: 0, y: 0, scale: 1 };
    this.anim = 0;
    this.width = 0;
    this.height = 0;
    this.overview = false;
    this.pointer = null;
    this.onPointerDown = this.pointerDown.bind(this);
    this.onPointerMove = this.pointerMove.bind(this);
    this.onPointerUp = this.pointerUp.bind(this);
    this.onWheel = this.wheel.bind(this);
    this.onKeydown = this.keydown.bind(this);
  }

  MapView.prototype.mount = function () {
    var self = this;
    var section = this.section;
    section.setAttribute("data-pq-view", "0,0,1");
    section.setAttribute("aria-describedby", "pq-map-help");
    var help = Core.element("p", "pq-visually-hidden", "拖拽或滚动滚轮卷动大陆；Tab 在关卡间移动，上下方向键切换关卡，Enter 打开关卡面板。");
    help.id = "pq-map-help";
    section.appendChild(help);

    var viewport = Core.element("div", "pq-map__viewport");
    viewport.setAttribute("data-pq-map-viewport", "");
    var world = Core.element("div", "pq-map__world");
    world.appendChild(buildContinentSvg(document));
    viewport.appendChild(world);
    var layer = Core.element("div", "pq-map__nodes");
    Campaign.LEVELS.forEach(function (level) {
      var btn = buildNode(level);
      btn.addEventListener("click", function () { self.activate(level.id); });
      btn.addEventListener("focus", function () { self.ensureVisible(level.id); });
      self.nodes[level.id] = btn;
      layer.appendChild(btn);
    });
    this.avatar = buildAvatar();
    layer.appendChild(this.avatar);
    viewport.appendChild(layer);
    section.appendChild(viewport);

    var bar = section.querySelector(".pq-map__bar");
    this.overviewBtn = Core.button("总览", "pq-btn pq-btn--ghost pq-btn--sm", function () { self.toggleOverview(); });
    this.overviewBtn.setAttribute("aria-pressed", "false");
    if (window.PyQuestArt && window.PyQuestArt.icon("map")) this.overviewBtn.prepend(window.PyQuestArt.icon("map"));
    bar.appendChild(this.overviewBtn);
    this.status = Core.element("p", "pq-map__status");
    this.status.setAttribute("role", "status");
    this.status.setAttribute("aria-live", "polite");
    this.status.setAttribute("data-pq-map-status", "");
    section.appendChild(this.status);

    this.viewportEl = viewport;
    this.worldEl = world;
    this.layerEl = layer;
    viewport.addEventListener("pointerdown", this.onPointerDown);
    viewport.addEventListener("pointermove", this.onPointerMove); // 捕获指针后 move/up 都回到视口
    viewport.addEventListener("pointerup", this.onPointerUp);
    viewport.addEventListener("pointercancel", this.onPointerUp);
    viewport.addEventListener("wheel", this.onWheel, { passive: false });
    layer.addEventListener("keydown", this.onKeydown);

    this.resizeObserver = new ResizeObserver(function () {
      if (!section.isConnected) { self.destroy(); return; }
      self.layout();
    });
    this.resizeObserver.observe(section);
    this.layout();
    this.refresh();
    this.enter();
    currentView = this;
    setAmbient(Campaign.regionOf(frontier(this.game.state).id).audioKey);
    return this;
  };

  MapView.prototype.destroy = function () {
    this.cancelAnim();
    if (this.resizeObserver) { this.resizeObserver.disconnect(); this.resizeObserver = null; }
    if (currentView === this) currentView = null;
  };

  MapView.prototype.detailScale = function () {
    return Math.max(0.55, Math.min(1, this.width / 1600));
  };
  MapView.prototype.overviewScale = function () {
    return Math.min(this.width / WORLD.width, this.height / WORLD.height);
  };

  MapView.prototype.clampView = function (view) {
    var vw = this.width / view.scale, vh = this.height / view.scale;
    return {
      x: vw >= WORLD.width ? (WORLD.width - vw) / 2 : Math.min(Math.max(view.x, 0), WORLD.width - vw),
      y: vh >= WORLD.height ? (WORLD.height - vh) / 2 : Math.min(Math.max(view.y, 0), WORLD.height - vh),
      scale: view.scale,
    };
  };

  MapView.prototype.focusTarget = function (id) {
    var level = Campaign.levelById(id);
    var scale = this.detailScale();
    return this.clampView({ x: level.coordinate[0] - this.width / scale / 2, y: level.coordinate[1] - this.height / scale / 2, scale: scale });
  };

  MapView.prototype.overviewTarget = function () {
    return this.clampView({ x: 0, y: 0, scale: this.overviewScale() });
  };

  MapView.prototype.layout = function () {
    var width = this.section.clientWidth, height = this.section.clientHeight;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.view = this.overview ? this.overviewTarget() : this.clampView(this.view);
    this.applyView();
  };

  MapView.prototype.applyView = function () {
    var v = this.view, s = v.scale;
    var far = s < FAR_SCALE;
    this.worldEl.style.transform = "translate(" + (-v.x * s) + "px," + (-v.y * s) + "px) scale(" + s + ")";
    var self = this;
    // 节点坐标是「脚下的点」：细节模式卡片悬在点上方 44px，化身站在点上；远景两者都收成徽章
    var nodeShift = far ? " translate(-50%,-50%)" : " translate(-50%,calc(-100% - 44px))";
    Campaign.LEVELS.forEach(function (level) {
      var btn = self.nodes[level.id];
      btn.style.transform = "translate(" + ((level.coordinate[0] - v.x) * s) + "px," + ((level.coordinate[1] - v.y) * s) + "px)" + nodeShift;
    });
    if (this.avatarLevel) {
      var c = Campaign.levelById(this.avatarLevel).coordinate;
      this.avatar.style.transform = "translate(" + ((c[0] - v.x) * s) + "px," + ((c[1] - v.y) * s + (far ? 58 : 30)) + "px) translate(-50%,-100%)";
    }
    this.section.classList.toggle("is-far", far);
    this.section.setAttribute("data-pq-view", fmt(v.x) + "," + fmt(v.y) + "," + fmt(s * 1000) / 1000);
  };

  MapView.prototype.setOverview = function (on) {
    this.overview = on;
    this.overviewBtn.setAttribute("aria-pressed", on ? "true" : "false");
    this.section.classList.toggle("is-overview", on);
  };

  // 取消进行中的视口动画（拖拽 / 滚轮 / 新动画 / 销毁前调用）
  MapView.prototype.cancelAnim = function () {
    cancelAnimationFrame(this.anim);
    this.anim = 0;
    this.section.removeAttribute("data-pq-anim");
  };

  MapView.prototype.animateTo = function (target, duration) {
    this.cancelAnim();
    var reduced = Core.isReducedMotion(this.game.state);
    if (!duration || reduced) { this.view = this.clampView(target); this.applyView(); return; }
    var self = this, from = this.view, start = performance.now();
    // data-pq-anim 标记动画进行中：测试与后续工单据此等待镜头落定
    this.section.setAttribute("data-pq-anim", "true");
    var step = function (now) {
      if (!self.section.isConnected) { self.destroy(); return; }
      var t = Math.max(0, Math.min(1, (now - start) / duration)); // 首帧时间戳可能早于 start
      var e = 1 - Math.pow(1 - t, 3); // ease-out cubic
      self.view = self.clampView({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, scale: from.scale + (target.scale - from.scale) * e });
      self.applyView();
      if (t < 1) { self.anim = requestAnimationFrame(step); }
      else { self.anim = 0; self.section.removeAttribute("data-pq-anim"); }
    };
    this.anim = requestAnimationFrame(step);
  };

  MapView.prototype.enter = function () {
    // 进入：先总览一眼整块大陆，再平滑平移到前沿（动效减弱时直接落位）
    this.setOverview(false);
    this.view = this.overviewTarget();
    this.applyView();
    var target = this.focusTarget(frontier(this.game.state).id);
    if (Core.isReducedMotion(this.game.state)) { this.view = target; this.applyView(); return; }
    this.animateTo(target, 1100);
  };

  MapView.prototype.refresh = function () {
    var state = this.game.state;
    var self = this;
    Campaign.LEVELS.forEach(function (level) {
      refreshNode(self.nodes[level.id], stateOf(state, level.id), displayStars(state, level.id), riftStateOf(state, level.id));
    });
    var front = frontier(state);
    this.avatarLevel = front.id;
    this.avatar.setAttribute("data-pq-level", front.id);
    var skinKey = state && typeof state.activeSkin === "string" ? state.activeSkin : "default";
    var art = window.PyQuestArt;
    if (this.avatar.getAttribute("data-pq-skin") !== (art ? art.skinMeta(skinKey).key : "default")) renderAvatar(this.avatar, skinKey);
    this.applyView();
  };

  MapView.prototype.announce = function (message) {
    this.status.textContent = message;
  };

  MapView.prototype.activate = function (id) {
    var state = stateOf(this.game.state, id);
    if (state === "locked") {
      var prev = Campaign.prevLevel(id);
      this.announce("完成「" + Campaign.weekLabel(prev) + " " + prev.title + "」的试炼后开放");
      return;
    }
    if (this.overview) { this.setOverview(false); this.animateTo(this.focusTarget(id), 600); }
    openLevelPanel(this.game, id);
  };

  MapView.prototype.toggleOverview = function () {
    if (this.overview) {
      this.setOverview(false);
      var front = frontier(this.game.state).id;
      this.animateTo(this.focusTarget(front), 700);
      this.announce("已回到前沿 " + Campaign.weekLabel(Campaign.levelById(front)));
    } else {
      this.setOverview(true);
      this.animateTo(this.overviewTarget(), 700);
      this.announce("总览：整块大陆");
    }
  };

  MapView.prototype.focusLevel = function (id, options) {
    this.setOverview(false);
    this.animateTo(this.focusTarget(id), options && options.instant ? 0 : 600);
  };

  MapView.prototype.ensureVisible = function (id) {
    if (this.overview) return;
    var v = this.view, c = Campaign.levelById(id).coordinate;
    var margin = 120 / v.scale;
    if (c[0] < v.x + margin || c[0] > v.x + this.width / v.scale - margin || c[1] < v.y + margin || c[1] > v.y + this.height / v.scale - margin) {
      this.animateTo(this.focusTarget(id), 450);
    }
  };

  MapView.prototype.keydown = function (event) {
    var btn = event.target.closest ? event.target.closest(".pq-node") : null;
    if (!btn) return;
    var id = btn.getAttribute("data-pq-level");
    var target = null;
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") target = Campaign.prevLevel(id);
    else if (event.key === "ArrowDown" || event.key === "ArrowRight") target = Campaign.nextLevel(id);
    else if (event.key === "Home") target = Campaign.LEVELS[0];
    else if (event.key === "End") target = Campaign.LEVELS[Campaign.LEVELS.length - 1];
    if (!target) return;
    event.preventDefault();
    this.nodes[target.id].focus();
  };

  /* ---------- 拖拽 / 滚轮 ---------- */

  MapView.prototype.exitOverviewAt = function (clientX, clientY) {
    if (!this.overview) return;
    var rect = this.viewportEl.getBoundingClientRect();
    var stageScale = rect.width ? rect.width / this.width : 1;
    var px = (clientX - rect.left) / stageScale, py = (clientY - rect.top) / stageScale;
    var wx = this.view.x + px / this.view.scale, wy = this.view.y + py / this.view.scale;
    var scale = this.detailScale();
    this.setOverview(false);
    this.view = this.clampView({ x: wx - px / scale, y: wy - py / scale, scale: scale });
    this.applyView();
  };

  MapView.prototype.pointerDown = function (event) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (event.target.closest && event.target.closest(".pq-node")) return; // 节点上的按下交给点击
    this.cancelAnim();
    this.exitOverviewAt(event.clientX, event.clientY);
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, viewX: this.view.x, viewY: this.view.y };
    this.viewportEl.setPointerCapture(event.pointerId);
    this.section.classList.add("is-dragging");
  };
  MapView.prototype.pointerMove = function (event) {
    var p = this.pointer;
    if (!p || p.id !== event.pointerId) return;
    var rect = this.viewportEl.getBoundingClientRect();
    var stageScale = rect.width ? rect.width / this.width : 1;
    this.view = this.clampView({ x: p.viewX - (event.clientX - p.x) / stageScale / this.view.scale, y: p.viewY - (event.clientY - p.y) / stageScale / this.view.scale, scale: this.view.scale });
    this.applyView();
  };
  MapView.prototype.pointerUp = function (event) {
    if (!this.pointer || this.pointer.id !== event.pointerId) return;
    this.pointer = null;
    this.section.classList.remove("is-dragging");
    try { this.viewportEl.releasePointerCapture(event.pointerId); } catch (error) { /* 指针已释放 */ }
  };
  MapView.prototype.wheel = function (event) {
    event.preventDefault(); // 地图自己消费滚轮：卷动大陆而不是滚动页面
    this.cancelAnim();
    this.exitOverviewAt(event.clientX, event.clientY);
    var unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1;
    this.view = this.clampView({ x: this.view.x + event.deltaX * unit / this.view.scale, y: this.view.y + event.deltaY * unit / this.view.scale, scale: this.view.scale });
    this.applyView();
  };

  /* ============================================================
   * 关卡面板 / 对照章节
   * ============================================================ */

  var ACTIONS = [
    { key: "journey", title: "课程旅程", hint: "即将开放" },
    { key: "trial", title: "试炼", hint: "即将开放" },
    { key: "rift", title: "裂隙", hint: "完成试炼后开放" },
    { key: "labs", title: "实验室", hint: "即将开放" },
  ];

  function openLevelPanel(game, id) {
    var level = Campaign.levelById(id);
    if (!level) return null;
    var state = stateOf(game.state, id);
    if (state === "locked") return null; // 锁定关不开面板（地图只给提示）
    var region = Campaign.regionOf(id);
    var stars = displayStars(game.state, id);
    var ctx = { game: game, id: id, level: level, region: region, state: state, stars: stars, dialog: null, close: null };
    Core.hooks.runBefore("showLevelPanel", ctx);

    var content = Core.element("div", "pq-level");
    content.style.setProperty("--pq-accent", region.accent);
    var eyebrow = Core.element("p", "pq-level__eyebrow", region.name + " · " + region.module);
    content.appendChild(eyebrow);
    content.appendChild(Core.element("p", "pq-level__summary", level.summary));
    var statusText = STATE_TEXT[state] + (state === "available" ? "" : " · " + stars + " 星") + (state === "mastered" ? "（地图三星）" : "");
    var status = Core.element("p", "pq-level__status", statusText);
    status.setAttribute("role", "status");
    var starRow = Core.element("span", "pq-level__stars");
    starRow.setAttribute("aria-hidden", "true");
    for (var i = 0; i < 3; i++) { var st = artIcon("star", "pq-node__star", STAR_PATH); st.setAttribute("data-pq-star", i < stars ? "on" : "off"); starRow.appendChild(st); }
    status.insertBefore(starRow, status.firstChild);
    content.appendChild(status);

    var actions = Core.element("div", "pq-level__actions");
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", "关卡内容");
    ACTIONS.forEach(function (action) {
      var card = Core.element("div", "pq-level__action");
      var text = Core.element("div", "pq-level__action-text");
      text.appendChild(Core.element("strong", "pq-level__action-title", action.title));
      var hint = Core.element("span", "pq-level__hint", action.key === "labs" ? region.labTitle + " · " + action.hint : action.hint);
      hint.id = "pq-action-hint-" + action.key;
      text.appendChild(hint);
      var btn = Core.button("进入", "pq-btn pq-btn--sm pq-btn--primary");
      btn.setAttribute("data-pq-action", action.key);
      btn.setAttribute("aria-describedby", hint.id);
      btn.disabled = true; // #48/#49/#50/#51 在 hooks.after('showLevelPanel') 里换成真实入口
      card.appendChild(text);
      card.appendChild(btn);
      actions.appendChild(card);
    });
    content.appendChild(actions);

    var cross = Core.element("div", "pq-level__crossrefs");
    if (level.primaryCrossRef) {
      var btn = Core.button("对照章节 · " + Campaign.chapterLabel(level.primaryCrossRef), "pq-btn pq-btn--sm");
      btn.setAttribute("data-pq-action", "crossref");
      btn.setAttribute("data-pq-chapter", level.primaryCrossRef);
      btn.addEventListener("click", function () { openCrossRef(game, level); });
      cross.appendChild(btn);
    }
    if (level.secondaryCrossRef && level.secondaryCrossRef.length) {
      cross.appendChild(Core.element("span", "pq-level__secondary", "次对照：" + level.secondaryCrossRef.map(Campaign.chapterLabel).join("、")));
    }
    content.appendChild(cross);

    var api = Core.openModal({
      title: Campaign.weekLabel(level) + " · " + level.title,
      content: content,
      host: game.modalHost,
      actions: [{ label: "关闭", className: "pq-btn pq-btn--ghost" }],
    });
    api.dialog.classList.add("pq-modal--level");
    api.dialog.setAttribute("data-pq-level-panel", id);
    ctx.dialog = api.dialog;
    ctx.close = api.close;
    Core.hooks.runAfter("showLevelPanel", ctx);
    return ctx;
  }

  function openCrossRef(game, level) {
    var chapter = level.primaryCrossRef;
    var label = Campaign.chapterLabel(chapter);
    var box = Core.element("div", "pq-deck");
    var iframe = document.createElement("iframe");
    iframe.className = "pq-deck__frame";
    iframe.title = "经典课件 " + label;
    iframe.src = Campaign.crossRefUrl(chapter);
    iframe.setAttribute("allowfullscreen", "");
    iframe.setAttribute("allow", "fullscreen");
    iframe.setAttribute("loading", "lazy");
    box.appendChild(iframe);
    box.appendChild(Core.element("p", "pq-deck__note", "经典课件在游戏窗口内播放；关闭此窗口回到关卡面板。"));
    var api = Core.openModal({
      title: "对照章节 · " + label,
      content: box,
      host: game.modalHost,
      actions: [{ label: "关闭", className: "pq-btn pq-btn--ghost" }],
    });
    api.dialog.classList.add("pq-modal--deck");
    return api;
  }

  function setAmbient(audioKey) {
    // 音频工单（#46 audio.js）：PyQuestAudio.setAmbient(地区音层键 = region.audioKey)；缺席时静默
    if (window.PyQuestAudio && typeof window.PyQuestAudio.setAmbient === "function") {
      try { window.PyQuestAudio.setAmbient(audioKey); } catch (error) { console.error("[pyquest] setAmbient", error); }
    }
  }

  /* ============================================================
   * 挂载
   * ============================================================ */

  Core.hooks.after("showMap", function (game) {
    var section = game.screen.querySelector(".pq-map");
    if (!section) return;
    var placeholder = section.querySelector("[data-pq-placeholder]");
    if (placeholder) placeholder.remove();
    if (currentView) currentView.destroy();
    new MapView(game, section).mount();
  });

  window.PyQuestMap = {
    isUnlocked: isUnlocked,
    stateOf: stateOf,
    displayStars: displayStars,
    frontier: frontier,
    riftStateOf: riftStateOf,
    openLevelPanel: openLevelPanel,
    buildContinentSvg: buildContinentSvg,
    view: function (game) {
      var v = currentView && (!game || currentView.game === game) ? currentView.view : null;
      return v ? { x: v.x, y: v.y, scale: v.scale } : null;
    },
    focusLevel: function (game, id, options) {
      if (!currentView || currentView.game !== game) return false;
      currentView.focusLevel(id, options);
      return true;
    },
    refresh: function (game) {
      if (!currentView || currentView.game !== game) return false;
      currentView.refresh();
      setAmbient(Campaign.regionOf(frontier(game.state).id).audioKey);
      return true;
    },
  };
})();
