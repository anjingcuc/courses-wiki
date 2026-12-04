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
 *   舞台坐标 = ((世界 x − view.x) × scale, (世界 y − view.y) × scale)——SVG 模式下节点就按这个仿射公式定位。
 *   WebGL 模式（PyQuestMap3D.active，map3d.js 真实透视相机）：节点 / 化身的舞台像素改取
 *   PyQuestMap3D.project(PyQuestMap3D.anchorAt(wx, wy))（脚下点 = 地形上出现在该大陆坐标处的表面点，近大远小），
 *   每次视口变化与 PyQuestMap3D 的每一帧（Map.syncNodes，俯角缓动 / 指针视差）都重摆；data-pq-view 不变：
 *   仍是地面平面的卷动 / 缩放契约，视图中心 = 相机焦点。
 *   当前视口写在 section.pq-map[data-pq-view="x,y,scale"]。
 *   SVG 浮雕降级（#69，仅 WebGL 不可用时玩家看到的就是这张图；动效减弱改为静态 3D，见 map3d.js）：buildContinentSvg 画羊皮纸浮雕——
 *   分层 g[data-pq-relief=sea|land|cliff|hills|forest|river|road|props|vignette]，地区地标 g[data-pq-prop=<region>]，
 *   山体 data-pq-face="lit|shade"、崖面 data-pq-face="cliff"、雪帽 [data-pq-snow]、木桥 [data-pq-bridge]、
 *   脚印串 [data-pq-trail]；不用 SVG 滤镜（低端机），阴影与高光直接画。
 *
 * 状态推导（只读档案，不写）
 *   PyQuestMap.isUnlocked(state, id)     主线解锁：W01 恒开；W(n+1) 在 levels[W(n)].trial.best.attempts > 0 时开放
 *   PyQuestMap.stateOf(state, id)        'locked' | 'available' | 'cleared' | 'mastered'
 *   PyQuestMap.displayStars(state, id)   0–3（地图星 = best.displayStars）
 *   PyQuestMap.riftStateOf(state, id)    'locked'（无试炼记录）| 'available'（有记录、裂隙未完成）| 'done'（已完成）
 *                                         节点上 data-pq-rift="available"|"done"（locked 无属性）；角标 role=img：
 *                                         available = 线稿「裂隙可挑战」（PyQuestArt rift-available），done = 实心「裂隙徽记」（rift-done）
 *                                         （样式在 rift.css；#77 起图形随状态换，位置在 map.css 节点段）
 *   节点徽章（#77）：button.pq-node[data-pq-level] > span.pq-node__badge[aria-hidden]（svg.pq-node__medallion 盾形浮雕
 *                                         + svg.pq-node__icon 地区徽章 + svg.pq-node__lock 锁 + span.pq-node__week 周次缎带）
 *                                         + span.pq-node__body（.pq-node__region / .pq-node__title / .pq-node__stars[role=img] /
 *                                         .pq-node__hint[data-pq-node-hint]）+ span.pq-node__rift > svg.pq-node__rift-icon。
 *                                         四态类 is-locked / is-available / is-cleared / is-mastered 驱动 rim / face 配色（map.css）。
 *   PyQuestMap.frontier(state)           第一个未通关（attempts === 0）的关卡；全部通关则为 W16
 *   PyQuestMap.view(game)                当前视口或 null
 *   PyQuestMap.focusLevel(game, id, { instant, duration, onDone })  把视口平移到某关（试炼结束回地图时用；
 *                                         缺省 600 ms 飞行，instant 瞬时落位；onDone 在自然落定后调用一次）
 *   PyQuestMap.syncNodes(game)           PyQuestMap3D 每帧调用：WebGL 模式下节点按透视投影重摆
 *   PyQuestMap.refresh(game)             档案变化后重算节点四态 / 星级 / 化身
 *   点击已解锁节点（GDD §6）：镜头先飞到该关（1.2 s），落定后面板才打开；已在该关上 / 动效减弱则直接开。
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
   * 浮雕风构件（#69 · GDD §6「SVG 浮雕降级」）
   * 每件 2–3 色阶 + 墨线 + 接触阴影；受光面在西南（左）、背光面在东北（右）。
   * 不用逐元素 SVG 滤镜：低端机上每个滤镜都是一张离屏缓冲，阴影与高光都直接画出来。
   * t37 轻打磨：建筑 / 地标再加一道投向东北的投影（castShadow），林子整簇垫一团地面阴影，丘陵的受光 / 背光面各再压一档。
   * ============================================================ */

  // shape()：带墨线描边的平涂图形（fill 为 "none" 即纯线稿）；flat()：无描边的平涂（可带透明度）
  function shape(g, tag, attrs, fill, width, stroke) {
    var el = svgEl(tag, attrs, g);
    el.setAttribute("fill", fill || "none");
    el.setAttribute("stroke", stroke || INK);
    el.setAttribute("stroke-width", width === undefined ? 3 : width);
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

  var TONE = {
    seaFoam: "#eaf7fb", sand: "#ecd9a8",
    cliffLit: "#c9915a", cliffMid: "#a0693c", cliffDark: "#7a4a28",
    rockLit: "#c9d6e6", rockMid: "#8e96a3", rockShade: "#5a6270", snow: "#f4f7fb",
    grassLit: "#b5d67c", grassMid: "#8fbd5c", grassShade: "#6ca03f",
    scorchLit: "#d08a62", scorchMid: "#a85a3e", scorchShade: "#7a3f2c",
    canopyDark: "#3f7d26", canopyMid: "#5fa338", canopyLit: "#9ed65a", pineDark: "#2c5a1b", pineLit: "#4f9130", dead: "#3a2a1c",
    trunk: "#6b4a2c", wood: "#b4834a", woodDark: "#7a4a28", woodLit: "#d9b26a",
    riverBank: "#a08f78", riverDeep: "#2f8fa8", riverMid: "#3aa7b8", riverLight: "#bfe9ee",
    road: "#d9b26a", roadLit: "#e8c98a", trail: "#e07a2f",
    stone: "#8a9099", stoneLit: "#b4bac2", stoneDark: "#5a6169", plaster: "#f3e7c9", plasterShade: "#d8c9a3",
    roof: "#b5651d", roofLit: "#d98a3a", roofDark: "#7a3f14",
    indigo: "#6b3fa0", indigoLit: "#8a5fc0", indigoDark: "#43296a",
    teal: "#19b3b3", tealLit: "#4fd0cf", tealDark: "#0f6f6f",
    red: "#b23a3a", redLit: "#d9605a", redDark: "#7a2222",
    gold: "#d4a017", goldLit: "#f2c33d", goldDark: "#946a0a",
    iron: "#5a6b7a", ironLit: "#8a99a8", ironDark: "#3b4550",
  };
  var GRASS = { lit: TONE.grassLit, mid: TONE.grassMid, shade: TONE.grassShade };
  var ROCK = { lit: TONE.rockLit, mid: TONE.rockMid, shade: TONE.rockShade };
  var SCORCH = { lit: TONE.scorchLit, mid: TONE.scorchMid, shade: TONE.scorchShade };

  function mark(el, key, value) { el.setAttribute("data-pq-" + key, value || ""); return el; }

  // 同一样式的许多小图形（浪纹、接触阴影、板缝、凿痕…）合成一条多子路径：一个元素代替几十个，低端机上的
  // DOM 与绘制对象都少一半以上
  function pen() {
    var parts = [];
    return {
      add: function (d) { parts.push(d); },
      ellipse: function (cx, cy, rx, ry) {
        cx = fmt(cx); cy = fmt(cy); rx = fmt(rx); ry = fmt(ry);
        parts.push("M" + (cx - rx) + " " + cy + " a" + rx + " " + ry + " 0 1 0 " + (2 * rx) + " 0 a" + rx + " " + ry + " 0 1 0 " + (-2 * rx) + " 0 Z");
      },
      rect: function (x, y, w, h) { parts.push("M" + x + " " + y + " h" + w + " v" + h + " h" + (-w) + " Z"); },
      size: function () { return parts.length; },
      // 画成一条路径：有 fill 即平涂，width 给了就描墨线（stroke 可换色）
      draw: function (parent, fill, width, opacity, stroke) {
        var el = shape(parent, "path", { d: parts.join(" ") }, fill, width || 0, stroke);
        if (opacity !== undefined) el.setAttribute("opacity", opacity);
        return el;
      },
    };
  }

  // 接触阴影：贴地的扁椭圆（低透明度墨色），略向右下偏移
  function contactShadow(parent, rx, ry, dx, dy, opacity) {
    return mark(flat(parent, "ellipse", { cx: dx || 0, cy: dy || 0, rx: fmt(rx), ry: fmt(ry) }, INK, opacity === undefined ? 0.2 : opacity), "shadow");
  }
  // 投影（t37 轻打磨）：浮雕的光从西南来（受光面在左、背光面在右），高 h 的物件沿东北方向再投一道更长更淡的影子——
  // 与 3D 场景里平行光（西偏南）把影子拉向画面右上同一方向；比接触阴影淡，只让建筑 / 地标「坐」在地上
  function castShadow(parent, rx, ry, h) {
    return mark(flat(parent, "ellipse", { cx: fmt(h * 0.42), cy: fmt(-h * 0.2), rx: fmt(rx * 0.85 + h * 0.3), ry: fmt(ry * 0.85) }, INK, 0.13), "shadow", "cast");
  }

  // 炊烟：三缕由 CSS 动画上升淡出；静态时（<img> 栅格化 / 动效减弱）透明
  function smoke(parent, x, y, s) {
    var g = group(parent, x, y, s);
    for (var i = 0; i < 3; i++) {
      var c = flat(g, "circle", { cx: (i - 1) * 10, cy: -i * 22, r: 9 + i * 4 }, "#ffffff", 0);
      c.setAttribute("class", "pq-relief__smoke");
      c.style.animationDelay = (i * 1.3) + "s";
    }
    return g;
  }

  function cloud(parent, x, y, s, delay) {
    // 外层 g 用 transform 属性定位，内层 g 才做 CSS 漂移动画（CSS transform 会覆盖属性 transform）
    var outer = group(parent, x, y, s);
    var g = svgEl("g", { class: "pq-cloud" }, outer);
    g.style.animationDelay = delay + "s";
    [[0, 0, 46], [40, 8, 34], [-42, 10, 30], [14, -18, 30]].forEach(function (c) {
      flat(g, "circle", { cx: c[0], cy: c[1], r: c[2] }, "#ffffff", 0.8);
    });
    flat(g, "rect", { x: -70, y: 10, width: 140, height: 28, rx: 14 }, "#ffffff", 0.8);
    return outer;
  }

  function flag(parent, x, y, s, color) {
    var g = group(parent, x, y, s);
    shape(g, "path", { d: "M0 0 L0 -70" }, "none", 4);
    shape(g, "path", { d: "M0 -70 L46 -58 L0 -44 Z" }, color || GOLD, 2);
    return g;
  }

  /* 地形：圆丘（阴阳面）与雪帽山峰。接触阴影由调用方汇总成一条路径（见 buildContinentSvg） */
  function hill(parent, x, y, rx, ry, tone, rnd) {
    var g = group(parent, x, y, 1);
    g.setAttribute("data-pq-hill", "");
    var pts = [];
    for (var i = 0; i < 10; i++) {
      var a = (i / 10) * Math.PI * 2, r = 1 + (rnd() - 0.5) * 0.16;
      pts.push([Math.cos(a) * rx * r, Math.sin(a) * ry * r]);
    }
    shape(g, "path", { d: smoothPath(pts, true) }, tone.mid, 3);
    // 脊线从山顶弯向右下：左下（西南）是宽的受光面，右上（东北）是窄的背光面
    var ex = fmt(rx * 0.96), ey = fmt(ry * 0.96), px = fmt(ex * 0.6), py = fmt(ey * 0.8), cx = fmt(rx * 0.5), cy = fmt(-ry * 0.25);
    var ridge = " Q" + cx + " " + cy + " 0 " + (-ey) + " Z";
    var litD = "M0 " + (-ey) + " A" + ex + " " + ey + " 0 1 0 " + px + " " + py + ridge, shadeD = "M0 " + (-ey) + " A" + ex + " " + ey + " 0 0 1 " + px + " " + py + ridge;
    mark(shape(g, "path", { d: litD }, tone.lit, 0), "face", "lit");
    mark(shape(g, "path", { d: shadeD }, tone.shade, 0), "face", "shade");
    // 明暗再压一档（t37 轻打磨）：受光面提亮、背光面压暗，起伏在总览里也读得出
    flat(g, "path", { d: litD }, "#ffffff", 0.12);
    flat(g, "path", { d: shadeD }, INK, 0.1);
    var lines = pen();
    lines.add("M0 " + (-ey) + " Q" + cx + " " + cy + " " + px + " " + py); // 脊线
    lines.add("M" + fmt(-rx * 0.42) + " " + fmt(-ry * 0.5) + " Q" + fmt(-rx * 0.78) + " 0 " + fmt(-rx * 0.42) + " " + fmt(ry * 0.5)); // 等高线
    lines.draw(g, "none", 2, 0.4);
    flat(g, "ellipse", { cx: -rx * 0.38, cy: -ry * 0.1, rx: rx * 0.26, ry: ry * 0.3 }, "#ffffff", 0.16);
    return g;
  }

  function peak(parent, x, y, s, snow, rnd) {
    var g = group(parent, x, y, s);
    g.setAttribute("data-pq-peak", "");
    var w = 110 + rnd() * 40, h = 150 + rnd() * 50;
    var lx = -w * (0.3 + rnd() * 0.1), ly = -h * (0.52 + rnd() * 0.08), rx = w * (0.36 + rnd() * 0.1), ry = -h * (0.56 + rnd() * 0.08);
    contactShadow(g, w, 16, 8, 6);
    shape(g, "path", { d: "M" + fmt(-w) + " 0 L" + fmt(lx) + " " + fmt(ly) + " L0 " + fmt(-h) + " L" + fmt(rx) + " " + fmt(ry) + " L" + fmt(w) + " 0 Z" }, TONE.rockMid, 3);
    mark(shape(g, "path", { d: "M" + fmt(-w) + " 0 L" + fmt(lx) + " " + fmt(ly) + " L0 " + fmt(-h) + " L" + fmt(-w * 0.06) + " 0 Z" }, TONE.rockLit, 0), "face", "lit");
    mark(shape(g, "path", { d: "M0 " + fmt(-h) + " L" + fmt(rx) + " " + fmt(ry) + " L" + fmt(w) + " 0 L" + fmt(w * 0.22) + " 0 Z" }, TONE.rockShade, 0), "face", "shade");
    shape(g, "path", { d: "M0 " + fmt(-h) + " L" + fmt(-w * 0.06) + " 0 M0 " + fmt(-h) + " L" + fmt(w * 0.22) + " 0" }, "none", 2).setAttribute("opacity", 0.5);
    if (snow) {
      // 雪帽：沿着两条山坡往下到六成处，下缘锯齿状
      var sr = function (t) { return fmt(rx * t) + " " + fmt(-h + t * (ry + h)); };
      var sl = function (t) { return fmt(lx * t) + " " + fmt(-h + t * (ly + h)); };
      mark(shape(g, "path", { d: "M0 " + fmt(-h) + " L" + sr(0.62) + " L" + fmt(rx * 0.32) + " " + fmt(-h + 0.4 * (ry + h)) + " L" + fmt(rx * 0.08) + " " + fmt(-h + 0.32 * (ry + h))
        + " L" + fmt(lx * 0.2) + " " + fmt(-h + 0.46 * (ly + h)) + " L" + sl(0.66) + " Z" }, TONE.snow, 2), "snow", "cap");
    }
    return g;
  }

  // 台地：顶面 + 南缘两级崖面（受光的上带 / 背光的下带）+ 短竖线凿痕
  function plateau(parent, x, y, rx, ry, topFill) {
    var g = group(parent, x, y, 1);
    mark(shape(g, "ellipse", { cx: 0, cy: 30, rx: rx, ry: ry }, TONE.cliffDark, 3), "face", "cliff");
    mark(svgEl("ellipse", { cx: 0, cy: 14, rx: rx, ry: ry, fill: TONE.cliffMid }, g), "face", "cliff");
    var hatch = pen();
    for (var i = -rx + 50; i < rx - 30; i += 46) {
      var yy = ry * Math.sqrt(Math.max(0, 1 - (i * i) / (rx * rx)));
      hatch.add("M" + fmt(i) + " " + fmt(yy + 8) + " l0 18");
    }
    hatch.draw(g, "none", 2, 0.4);
    shape(g, "ellipse", { cx: 0, cy: 0, rx: rx, ry: ry }, topFill, 3);
    flat(g, "ellipse", { cx: -rx * 0.08, cy: -ry * 0.14, rx: rx * 0.88, ry: ry * 0.8 }, "#ffffff", 0.14);
    return g;
  }

  // 木桥：桥面在下（路从上面过）、栏杆在上
  function bridgeDeck(parent, x, y, angle) {
    var g = group(parent, x, y, 1);
    g.setAttribute("transform", "translate(" + fmt(x) + " " + fmt(y) + ") rotate(" + fmt(angle) + ")");
    g.setAttribute("data-pq-bridge", "");
    shape(g, "rect", { x: -92, y: -52, width: 184, height: 104, rx: 4 }, TONE.wood, 3);
    var planks = pen();
    for (var px = -76; px < 90; px += 16) planks.add("M" + px + " -50 L" + px + " 50");
    planks.draw(g, "none", 2, 0.45);
    flat(g, "rect", { x: -88, y: -48, width: 176, height: 10 }, TONE.woodLit, 0.7);
    return g;
  }
  function bridgeRails(parent, x, y, angle) {
    var g = group(parent, x, y, 1);
    g.setAttribute("transform", "translate(" + fmt(x) + " " + fmt(y) + ") rotate(" + fmt(angle) + ")");
    var rails = pen();
    [-60, 50].forEach(function (ry) {
      rails.rect(-96, ry, 192, 10);
      rails.rect(-100, ry - 6, 12, 20);
      rails.rect(88, ry - 6, 12, 20);
    });
    rails.draw(g, TONE.woodDark, 2.5);
    return g;
  }

  /* 树：冠底暗部 + 三团冠叶 + 受光高光；针叶三层各分阴阳；北境针叶积雪；龙巢枯树。
   * 接触阴影由调用方汇总成一条路径垫在整片林子下面（见 buildContinentSvg） */
  function tree(parent, x, y, s, kind) {
    var g = group(parent, x, y, s);
    g.setAttribute("data-pq-tree", kind);
    if (kind === "dead") {
      shape(g, "path", { d: "M-5 0 L-3 -50 L5 -50 L6 0 Z M-3 -34 L-26 -62 M-3 -34 L-20 -70 M4 -42 L28 -66 M4 -42 L20 -76" }, TONE.dead, 2.5);
      return g;
    }
    if (kind === "pine") {
      shape(g, "rect", { x: -4, y: -10, width: 8, height: 12 }, TONE.trunk, 2);
      var dark = pen(), lit = pen();
      [[-30, -8, 54], [-24, -28, 46], [-17, -48, 36]].forEach(function (t) {
        dark.add("M" + t[0] + " " + t[1] + " L0 " + (t[1] - t[2]) + " L" + (-t[0]) + " " + t[1] + " Z");
        lit.add("M" + (t[0] + 3) + " " + (t[1] - 1) + " L0 " + (t[1] - t[2] + 2) + " L0 " + (t[1] - 1) + " Z");
      });
      dark.draw(g, TONE.pineDark, 2.5);
      lit.draw(g, TONE.pineLit, 0, 0.85);
      if (y < 370) flat(g, "path", { d: "M-15 -50 L0 -84 L15 -50 L7 -50 L0 -60 L-7 -50 Z" }, TONE.snow, 0.9);
      return g;
    }
    shape(g, "rect", { x: -4, y: -14, width: 8, height: 16 }, TONE.trunk, 2);
    shape(g, "circle", { cx: 0, cy: -30, r: 27 }, TONE.canopyDark, 3);
    var lobes = pen();
    [[-13, -36, 15], [11, -40, 16], [-1, -50, 14]].forEach(function (c) { lobes.ellipse(c[0], c[1], c[2], c[2]); });
    lobes.draw(g, TONE.canopyMid, 2.5);
    flat(g, "ellipse", { cx: -10, cy: -50, rx: 12, ry: 7 }, TONE.canopyLit, 0.9);
    return g;
  }

  /* 各地区据点意象（GDD §2） */
  function tent(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 92, 16, 6, 4);
    castShadow(g, 92, 16, 92);
    shape(g, "path", { d: "M0 -92 L74 0 L22 0 Z" }, TONE.plasterShade);
    shape(g, "path", { d: "M-74 0 L0 -92 L22 0 Z" }, TONE.plaster);
    shape(g, "path", { d: "M-2 0 L-12 -50 L10 -52 L22 0 Z" }, INK, 2);
    shape(g, "path", { d: "M0 -92 L0 -108 M-74 0 L-96 10 M74 0 L96 10" }, "none", 2.5);
    flat(g, "path", { d: "M-70 0 L-4 -86 L-2 -60 L-50 0 Z" }, "#ffffff", 0.18);
    return g;
  }
  function campfire(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 46, 12, 0, 4);
    shape(g, "ellipse", { cx: 0, cy: 10, rx: 40, ry: 11 }, TONE.stoneDark, 2.5);
    flat(g, "ellipse", { cx: 0, cy: 8, rx: 28, ry: 7 }, "#1a120c", 0.6);
    [-22, 22].forEach(function (deg) {
      shape(g, "rect", { x: -30, y: -6, width: 60, height: 12, rx: 6, transform: "rotate(" + deg + ")" }, TONE.woodDark, 2.5);
      flat(g, "rect", { x: -26, y: -5, width: 52, height: 4, rx: 2, transform: "rotate(" + deg + ")" }, TONE.woodLit, 0.8);
    });
    flat(g, "ellipse", { cx: 0, cy: -8, rx: 30, ry: 22 }, TONE.goldLit, 0.22);
    var flame = svgEl("g", { class: "pq-relief__flame" }, g);
    shape(flame, "path", { d: "M0 -62 C22 -36 26 -20 12 -4 C4 2 -8 0 -14 -6 C-26 -20 -14 -40 0 -62 Z" }, "#e07a2f", 2.5);
    shape(flame, "path", { d: "M2 -34 C12 -24 12 -14 6 -6 C-2 -10 -6 -18 2 -34 Z" }, TONE.goldLit, 2);
    smoke(g, -6, -70, 0.8);
    return g;
  }
  function signpost(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 16, 6, 2, 2);
    shape(g, "rect", { x: -5, y: -84, width: 10, height: 86 }, TONE.wood, 2.5);
    flat(g, "rect", { x: -3, y: -82, width: 4, height: 82 }, TONE.woodLit, 0.8);
    shape(g, "path", { d: "M-46 -86 L46 -86 L60 -70 L46 -54 L-46 -54 Z" }, TONE.plasterShade);
    shape(g, "path", { d: "M-46 -86 L30 -86 L30 -54 L-46 -54 Z" }, TONE.plaster, 2);
    shape(g, "path", { d: "M-34 -70 L18 -70" }, "none", 3);
    return g;
  }
  function house(parent, x, y, s, roofLit, roofDark) {
    var g = group(parent, x, y, s);
    roofLit = roofLit || TONE.roofLit; roofDark = roofDark || TONE.roofDark;
    contactShadow(g, 84, 16, 8, 4);
    castShadow(g, 84, 16, 108);
    shape(g, "rect", { x: 30, y: -56, width: 46, height: 58 }, TONE.plasterShade, 3);
    shape(g, "rect", { x: -70, y: -56, width: 100, height: 58 }, TONE.plaster, 3);
    shape(g, "path", { d: "M-82 -56 L-20 -108 L40 -56 Z" }, roofLit, 3);
    shape(g, "path", { d: "M-20 -108 L76 -66 L82 -58 L40 -56 Z" }, roofDark, 3);
    shape(g, "rect", { x: -14, y: -104, width: 16, height: 30 }, TONE.stone, 2.5);
    flat(g, "rect", { x: -12, y: -102, width: 6, height: 26 }, TONE.stoneLit, 0.8);
    shape(g, "rect", { x: -18, y: -34, width: 24, height: 36 }, TONE.woodDark, 2.5);
    shape(g, "rect", { x: 14, y: -42, width: 18, height: 18 }, TONE.goldLit, 2.5);
    shape(g, "path", { d: "M14 -33 L32 -33 M23 -42 L23 -24" }, "none", 2);
    smoke(g, -6, -112, 0.9);
    return g;
  }
  function anvil(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 50, 10, 4, 3);
    shape(g, "rect", { x: -30, y: -2, width: 60, height: 16 }, TONE.woodDark, 2.5);
    shape(g, "path", { d: "M-48 -34 L46 -34 L30 -16 L14 -16 L14 -2 L-14 -2 L-14 -16 L-32 -16 Z" }, TONE.iron, 2.5);
    flat(g, "path", { d: "M-46 -32 L44 -32 L42 -28 L-46 -28 Z" }, TONE.stoneLit, 0.9);
    return g;
  }
  function castle(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 230, 26, 10, 6);
    castShadow(g, 230, 26, 200);
    shape(g, "rect", { x: -120, y: -92, width: 240, height: 92 }, TONE.plasterShade, 3);
    flat(g, "rect", { x: -118, y: -90, width: 168, height: 88 }, TONE.plaster);
    for (var cx = -120; cx < 120; cx += 36) {
      shape(g, "rect", { x: cx + 4, y: -106, width: 26, height: 18 }, TONE.plasterShade, 2.5);
      flat(g, "rect", { x: cx + 6, y: -104, width: 14, height: 14 }, TONE.plaster);
    }
    function tower(tx, w, h) {
      shape(g, "rect", { x: tx, y: -h, width: w, height: h }, TONE.plasterShade, 3);
      flat(g, "rect", { x: tx + 2, y: -h + 2, width: w * 0.58 - 2, height: h - 4 }, TONE.plaster);
      shape(g, "path", { d: "M" + (tx - 8) + " " + (-h) + " L" + (tx + w / 2) + " " + (-h - 52) + " L" + (tx + w + 8) + " " + (-h) + " Z" }, TONE.indigoDark, 3);
      flat(g, "path", { d: "M" + (tx - 8) + " " + (-h) + " L" + (tx + w / 2) + " " + (-h - 52) + " L" + (tx + w / 2) + " " + (-h) + " Z" }, TONE.indigoLit);
      shape(g, "rect", { x: tx + w / 2 - 7, y: -h + 30, width: 14, height: 24, rx: 7 }, INK, 2);
    }
    tower(-120, 44, 150); tower(76, 44, 150); tower(-22, 44, 200);
    shape(g, "path", { d: "M-30 0 L-30 -50 A30 30 0 0 1 30 -50 L30 0 Z" }, TONE.woodDark, 3);
    flag(g, -98, -202, 0.9, TONE.indigoLit); flag(g, 98, -202, 0.9, TONE.goldLit); flag(g, 0, -252, 1, TONE.goldLit);
    return g;
  }
  function lighthouse(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 44, 10, 4, 3);
    castShadow(g, 44, 10, 150);
    flat(svgEl("g", { class: "pq-relief__beam" }, g), "path", { d: "M0 -138 L260 -190 L260 -88 Z" }, "#ffe9a0", 0.55);
    var xw = function (yy) { return 28 + 0.0806 * yy; }; // 塔身在高度 yy 处的半宽（上窄下宽）
    var band = function (y1, y2) {
      flat(g, "path", { d: "M" + fmt(-xw(y1)) + " " + y1 + " L0 " + y1 + " L0 " + y2 + " L" + fmt(-xw(y2)) + " " + y2 + " Z" }, TONE.redLit);
      flat(g, "path", { d: "M0 " + y1 + " L" + fmt(xw(y1)) + " " + y1 + " L" + fmt(xw(y2)) + " " + y2 + " L0 " + y2 + " Z" }, TONE.redDark);
    };
    shape(g, "path", { d: "M-28 0 L-18 -124 L18 -124 L28 0 Z" }, TONE.plasterShade, 3);
    flat(g, "path", { d: "M-28 0 L-18 -124 L0 -124 L0 0 Z" }, TONE.plaster);
    band(-52, -34); band(-92, -74);
    shape(g, "rect", { x: -24, y: -150, width: 48, height: 26 }, TONE.goldLit, 3);
    flat(g, "rect", { x: -18, y: -146, width: 18, height: 18 }, "#ffffff", 0.6);
    shape(g, "path", { d: "M-32 -150 L0 -178 L32 -150 Z" }, TONE.redDark, 3);
    flat(g, "path", { d: "M-32 -150 L0 -178 L0 -150 Z" }, TONE.redLit);
    shape(g, "rect", { x: -34, y: -126, width: 68, height: 8 }, TONE.ironDark, 2.5);
    return g;
  }
  function boat(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 56, 10, 2, 6);
    shape(g, "path", { d: "M-52 -4 L52 -4 L34 22 L-34 22 Z" }, TONE.woodDark, 3);
    flat(g, "path", { d: "M-52 -4 L10 -4 L4 22 L-34 22 Z" }, TONE.wood);
    shape(g, "path", { d: "M0 -6 L0 -78" }, "none", 4);
    shape(g, "path", { d: "M0 -76 L44 -10 L0 -10 Z" }, TONE.plasterShade, 2.5);
    shape(g, "path", { d: "M0 -76 L-36 -10 L0 -10 Z" }, TONE.plaster, 2.5);
    return g;
  }
  function dock(parent, x, y, s, angle) {
    var g = group(parent, x, y, s);
    if (angle) g.setAttribute("transform", "translate(" + x + " " + y + ") rotate(" + angle + ")");
    var posts = pen(), seams = pen();
    for (var i = -96; i <= 72; i += 34) posts.rect(i, -4, 10, 46);
    posts.draw(g, TONE.woodDark, 2.5);
    shape(g, "rect", { x: -110, y: -14, width: 220, height: 18, rx: 3 }, TONE.wood, 2.5);
    flat(g, "rect", { x: -106, y: -12, width: 212, height: 5 }, TONE.woodLit, 0.8);
    for (var px = -92; px < 100; px += 22) seams.add("M" + px + " -14 L" + px + " 4");
    seams.draw(g, "none", 2, 0.4);
    return g;
  }
  function wall(parent, x, y, s, width) {
    var g = group(parent, x, y, s);
    var w = width || 300;
    contactShadow(g, w / 2 + 10, 12, 6, 6);
    shape(g, "rect", { x: -w / 2, y: -70, width: w, height: 70 }, TONE.iron, 3);
    flat(g, "rect", { x: -w / 2 + 2, y: -68, width: w - 4, height: 26 }, TONE.ironLit, 0.9);
    flat(g, "rect", { x: -w / 2 + 2, y: -14, width: w - 4, height: 12 }, TONE.ironDark, 0.9);
    for (var cx = -w / 2; cx < w / 2 - 10; cx += 44) {
      shape(g, "rect", { x: cx + 6, y: -92, width: 28, height: 26 }, TONE.iron, 2.5);
      flat(g, "rect", { x: cx + 8, y: -90, width: 12, height: 22 }, TONE.ironLit, 0.9);
    }
    var joints = pen();
    for (var sx = -w / 2 + 30; sx < w / 2 - 20; sx += 60) joints.add("M" + sx + " -60 L" + (sx + 22) + " -60 M" + (sx - 12) + " -34 L" + (sx + 10) + " -34");
    joints.draw(g, "none", 2, 0.4);
    return g;
  }
  function gate(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 70, 12, 4, 4);
    castShadow(g, 70, 12, 148);
    shape(g, "path", { d: "M-64 0 L-64 -84 A64 64 0 0 1 64 -84 L64 0 L36 0 L36 -70 A36 36 0 0 0 -36 -70 L-36 0 Z" }, TONE.iron, 3);
    flat(g, "path", { d: "M-64 0 L-64 -84 A64 64 0 0 1 0 -148 L0 -106 A36 36 0 0 0 -36 -70 L-36 0 Z" }, TONE.ironLit);
    flat(g, "path", { d: "M64 0 L64 -84 A64 64 0 0 0 0 -148 L0 -106 A36 36 0 0 1 36 -70 L36 0 Z" }, TONE.ironDark);
    shape(g, "path", { d: "M-36 0 L-36 -70 A36 36 0 0 1 36 -70 L36 0 Z" }, "#1a120c", 3);
    return g;
  }
  function watchtower(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 44, 10, 4, 3);
    castShadow(g, 44, 10, 196);
    shape(g, "path", { d: "M-36 0 L-28 -124 L28 -124 L36 0 Z" }, TONE.ironDark, 3);
    flat(g, "path", { d: "M-36 0 L-28 -124 L0 -124 L0 0 Z" }, TONE.ironLit);
    flat(g, "path", { d: "M0 0 L0 -124 L10 -124 L14 0 Z" }, TONE.iron, 0.9);
    shape(g, "rect", { x: -42, y: -156, width: 84, height: 32 }, TONE.woodDark, 3);
    flat(g, "rect", { x: -40, y: -154, width: 50, height: 28 }, TONE.wood);
    shape(g, "path", { d: "M-48 -156 L0 -196 L48 -156 Z" }, TONE.redDark, 3);
    flat(g, "path", { d: "M-48 -156 L0 -196 L0 -156 Z" }, TONE.redLit);
    shape(g, "rect", { x: -10, y: -100, width: 20, height: 28, rx: 10 }, INK, 2);
    flag(g, 36, -192, 0.8, TONE.ironLit);
    return g;
  }
  function spireTower(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 56, 12, 6, 4);
    castShadow(g, 56, 12, 300);
    shape(g, "path", { d: "M-46 0 L-32 -196 L32 -196 L46 0 Z" }, TONE.tealDark, 3);
    flat(g, "path", { d: "M-46 0 L-32 -196 L-4 -196 L-8 0 Z" }, TONE.tealLit);
    flat(g, "path", { d: "M-8 0 L-4 -196 L14 -196 L18 0 Z" }, TONE.teal, 0.95);
    shape(g, "rect", { x: -52, y: -206, width: 104, height: 14 }, TONE.ironDark, 3);
    flat(g, "rect", { x: -50, y: -204, width: 60, height: 10 }, TONE.iron);
    shape(g, "path", { d: "M-54 -206 L0 -300 L54 -206 Z" }, TONE.tealDark, 3);
    flat(g, "path", { d: "M-54 -206 L0 -300 L0 -206 Z" }, TONE.tealLit);
    shape(g, "rect", { x: -12, y: -160, width: 24, height: 40, rx: 12 }, INK, 2);
    flat(g, "circle", { cx: 4, cy: -100, r: 30 }, TONE.goldLit, 0.18);
    shape(g, "circle", { cx: 4, cy: -100, r: 16 }, TONE.goldLit, 2.5);
    shape(g, "path", { d: "M-12 -60 L4 -88 L20 -60 M-8 -44 L16 -44 M0 -60 L0 -44" }, "none", 3, TONE.goldLit);
    flag(g, 0, -298, 0.8, TONE.tealLit);
    return g;
  }
  function astrolabe(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 60, 12, 4, 4);
    shape(g, "path", { d: "M-44 0 L-36 -34 L36 -34 L44 0 Z" }, TONE.stoneDark, 3);
    flat(g, "path", { d: "M-44 0 L-36 -34 L0 -34 L-4 0 Z" }, TONE.stoneLit);
    shape(g, "circle", { cx: 0, cy: -96, r: 66 }, "none", 5);
    svgEl("circle", { cx: 0, cy: -96, r: 58, fill: "none", stroke: TONE.goldLit, "stroke-width": 4, "stroke-dasharray": "10 14" }, g);
    svgEl("ellipse", { cx: 0, cy: -96, rx: 66, ry: 24, fill: "none", stroke: INK, "stroke-width": 3, transform: "rotate(-24 0 -96)" }, g);
    svgEl("ellipse", { cx: 0, cy: -96, rx: 66, ry: 24, fill: "none", stroke: INK, "stroke-width": 3, transform: "rotate(38 0 -96)" }, g);
    shape(g, "circle", { cx: 0, cy: -96, r: 10 }, TONE.goldLit, 2.5);
    return g;
  }
  function cave(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 100, 16, 6, 4);
    castShadow(g, 100, 16, 124);
    shape(g, "path", { d: "M-96 0 L-76 -92 L-22 -124 L44 -104 L86 -30 L96 0 Z" }, TONE.rockShade, 3);
    flat(g, "path", { d: "M-96 0 L-76 -92 L-22 -124 L-4 -118 L-10 0 Z" }, TONE.rockLit);
    flat(g, "path", { d: "M-10 0 L-4 -118 L30 -110 L40 0 Z" }, TONE.rockMid, 0.9);
    shape(g, "path", { d: "M-44 0 L-38 -58 A40 40 0 0 1 38 -58 L44 0 L28 0 L26 -30 L16 -8 L4 -34 L-8 -10 L-20 -32 L-28 0 Z" }, "#1a120c", 3);
    return g;
  }
  function bones(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 150, 14, 6, 4);
    shape(g, "path", { d: "M-120 0 C-60 -44 60 -44 120 0" }, "none", 10, TONE.plasterShade);
    shape(g, "path", { d: "M-120 0 C-80 -30 -20 -44 20 -40" }, "none", 4, TONE.plaster);
    var ribs = pen(), ribsLit = pen();
    for (var i = -90; i <= 60; i += 50) {
      ribs.add("M" + i + " -30 L" + (i - 16) + " 28");
      ribsLit.add("M" + (i - 2) + " -30 L" + (i - 18) + " 26");
    }
    ribs.draw(g, "none", 9, 1, TONE.plasterShade);
    ribsLit.draw(g, "none", 3, 1, TONE.plaster);
    shape(g, "path", { d: "M120 0 L196 -20 L176 8 L206 20 L152 36 L120 20 Z" }, TONE.plaster, 3);
    flat(g, "path", { d: "M150 6 L196 -20 L176 8 L206 20 L152 36 Z" }, TONE.plasterShade, 0.8);
    flat(g, "circle", { cx: 170, cy: 4, r: 7 }, INK);
    return g;
  }
  function triumphArch(parent, x, y, s) {
    var g = group(parent, x, y, s);
    contactShadow(g, 120, 16, 8, 4);
    castShadow(g, 120, 16, 182);
    shape(g, "path", { d: "M-104 0 L-104 -156 L104 -156 L104 0 L54 0 L54 -84 A54 54 0 0 0 -54 -84 L-54 0 Z" }, TONE.goldDark, 3);
    flat(g, "path", { d: "M-104 0 L-104 -156 L0 -156 L0 -138 A54 54 0 0 0 -54 -84 L-54 0 Z" }, TONE.goldLit);
    shape(g, "rect", { x: -116, y: -182, width: 232, height: 28, rx: 3 }, TONE.gold, 3);
    flat(g, "rect", { x: -112, y: -179, width: 224, height: 10 }, TONE.goldLit, 0.8);
    shape(g, "rect", { x: -118, y: -10, width: 236, height: 12 }, TONE.stoneDark, 3);
    flat(g, "rect", { x: -114, y: -8, width: 150, height: 6 }, TONE.stoneLit, 0.7);
    shape(g, "path", { d: "M-14 -156 L-14 -124 L14 -124 L14 -156" }, "none", 2.5);
    flag(g, -92, -182, 1, TONE.goldLit); flag(g, 92, -182, 1, TONE.redLit);
    return g;
  }

  /* ============================================================
   * 大陆底图（纯程序化，无外部资源；羊皮纸浮雕）
   * ============================================================ */

  var ISLAND = [
    [1280, 150], [1900, 220], [2300, 600], [2380, 1100], [2250, 1600], [2400, 2100], [2300, 2600], [2380, 3100],
    [2150, 3500], [2200, 3900], [1700, 4180], [1100, 4100], [600, 4200], [200, 3800], [150, 3200], [300, 2700],
    [120, 2200], [250, 1700], [100, 1200], [300, 700], [700, 250],
  ];
  // 地区色带的上缘 y（与北侧相邻地区的分界）；下缘 = 南侧相邻地区的上缘，最南到大陆底
  var REGION_BAND_TOPS = { camp: 3800, forge: 3520, crown: 2730, harbor: 2140, fort: 1880, spire: 810, lair: 370, triumph: 140 };
  var REGION_ORDER_SOUTH = ["camp", "forge", "crown", "harbor", "fort", "spire", "lair", "triumph"];
  var BAND_OPACITY = { camp: 0.16, forge: 0.14, crown: 0.07, harbor: 0.1, fort: 0.14, spire: 0.14, lair: 0.2, triumph: 0.16 };
  // 河：从北境山中向南，穿过魔导塔与要塞，经港口东流入海（世界坐标；不是契约，可随美术调整）
  var RIVER = [[1420, 640], [1400, 800], [1400, 960], [1380, 1130], [1290, 1300], [1180, 1480], [1170, 1660], [1270, 1840],
    [1330, 2030], [1310, 2230], [1300, 2430], [1340, 2600], [1500, 2700], [1750, 2720], [2000, 2700], [2290, 2600]];
  var PEAKS = [ // x, y, 缩放, 雪帽
    [640, 420, 0.9, true], [900, 350, 1.05, true], [1530, 330, 0.9, true], [1720, 390, 0.75, true],
    [1620, 700, 0.8, false], [1270, 650, 0.7, false], [2270, 900, 0.8, false], [2210, 1060, 0.75, false], [2240, 1760, 0.7, false],
    [330, 1480, 0.9, false], [300, 2600, 0.7, false], [320, 3320, 0.85, false],
  ];
  var HILL_BANDS = [ // y0, y1, 尝试次数
    [420, 810, 16], [810, 1880, 30], [1880, 2730, 14], [2730, 3520, 26], [3520, 4320, 26],
  ];
  var CLUSTER_BANDS = [ // y0, y1, 想要的簇数, 簇半径
    [300, 810, 6, 150], [810, 1880, 9, 160], [1880, 2730, 5, 130], [2730, 3520, 10, 170], [3520, 4320, 9, 160],
  ];
  var PROP_ZONES = [ // [x, y, rx, ry] 椭圆禁区：丘陵与树不进入地标
    [760, 3920, 170, 110], [880, 4040, 90, 60], [1120, 4000, 80, 60], [1320, 3530, 140, 110], [1460, 3770, 120, 100], [700, 3510, 90, 60],
    [1820, 3250, 230, 150], [2250, 2540, 110, 100], [1700, 2700, 380, 100], [1100, 1910, 660, 120], [1500, 1600, 100, 90], [2280, 1320, 150, 100],
    [500, 740, 170, 100], [1800, 920, 150, 90], [1150, 790, 140, 90], [2180, 450, 200, 110],
  ];

  var svgSeq = 0; // defs id 按次编号：Three.js 工单在离屏再建一份大陆做贴图时不会与页面内的 id 冲突

  // 与 smoothPath 同一条 Catmull-Rom 曲线的折线采样（距离 / 交点计算用）
  function smoothPolyline(points, steps) {
    var out = [], n = points.length;
    var at = function (i) { return points[Math.min(Math.max(i, 0), n - 1)]; };
    for (var i = 0; i < n - 1; i++) {
      var p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
      for (var s = 0; s < steps; s++) {
        var t = s / steps, t2 = t * t, t3 = t2 * t;
        out.push([
          0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
          0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
        ]);
      }
    }
    out.push(points[n - 1]);
    return out;
  }
  function polylineDistance(poly, x, y) {
    var best = Infinity;
    for (var i = 0; i < poly.length - 1; i++) {
      var ax = poly[i][0], ay = poly[i][1], dx = poly[i + 1][0] - ax, dy = poly[i + 1][1] - ay;
      var len2 = dx * dx + dy * dy || 1;
      var t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
      var ex = ax + dx * t - x, ey = ay + dy * t - y, d = ex * ex + ey * ey;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }
  function polylineIntersections(a, b) {
    var hits = [];
    for (var i = 0; i < a.length - 1; i++) {
      for (var j = 0; j < b.length - 1; j++) {
        var p = a[i], r = [a[i + 1][0] - p[0], a[i + 1][1] - p[1]], q = b[j], s = [b[j + 1][0] - q[0], b[j + 1][1] - q[1]];
        var den = r[0] * s[1] - r[1] * s[0];
        if (!den) continue;
        var t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den, u = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) hits.push({ x: p[0] + r[0] * t, y: p[1] + r[1] * t, angle: (Math.atan2(r[1], r[0]) * 180) / Math.PI });
      }
    }
    return hits;
  }
  // 到海岸线的带符号距离：正 = 在岛内（离海的距离），负 = 在海上
  function coastDistance(outline, x, y) {
    var inside = false, best = Infinity, n = outline.length;
    for (var i = 0, j = n - 1; i < n; j = i++) {
      var a = outline[i], b = outline[j];
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
      var dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy || 1;
      var t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2));
      var ex = a[0] + dx * t - x, ey = a[1] + dy * t - y, d = ex * ex + ey * ey;
      if (d < best) best = d;
    }
    var dist = Math.sqrt(best);
    return inside ? dist : -dist;
  }
  function inZone(x, y, pad) {
    return PROP_ZONES.some(function (z) {
      var dx = (x - z[0]) / (z[2] + pad), dy = (y - z[1]) / (z[3] + pad);
      return dx * dx + dy * dy < 1;
    });
  }
  function linearGrad(id, parent, stops) {
    var grad = svgEl("linearGradient", { id: id, x1: 0, y1: 0, x2: 0, y2: 1 }, parent);
    stops.forEach(function (s) { svgEl("stop", { offset: s[0], "stop-color": s[1], "stop-opacity": s[2] === undefined ? 1 : s[2] }, grad); });
    return grad;
  }
  function treeKind(y, rnd) {
    if (y < 370) return "pine";
    if (y < 810) return rnd() < 0.4 ? "dead" : "pine";
    if (y < 1880) return rnd() < 0.5 ? "pine" : "round";
    return rnd() < 0.22 ? "pine" : "round";
  }

  function buildContinentSvg(doc) {
    var rnd = mulberry32(20261201);
    var uid = ++svgSeq;
    var ids = { sea: "pq-sea-" + uid, land: "pq-land-" + uid, snow: "pq-snow-" + uid, vignette: "pq-vignette-" + uid,
      clip: "pq-island-clip-" + uid, mask: "pq-sea-mask-" + uid, foam: "pq-foam-mask-" + uid };
    var svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pq-map__continent");
    svg.setAttribute("viewBox", "0 0 " + WORLD.width + " " + WORLD.height);
    svg.setAttribute("width", WORLD.width);
    svg.setAttribute("height", WORLD.height);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "奇幻大陆浮雕图：从左下的启程营地蜿蜒到右上的凯旋门");

    var defs = svgEl("defs", null, svg);
    linearGrad(ids.sea, defs, [[0, "#2a7494"], [1, "#388fb2"]]);
    linearGrad(ids.land, defs, [[0, "#e1e8da"], [0.1, "#b7d09a"], [0.3, "#8fbf62"], [0.6, "#93c365"], [0.85, "#a9c56c"], [1, "#c6b96c"]]);
    linearGrad(ids.snow, defs, [[0, "#ffffff", 0.5], [1, "#ffffff", 0]]);
    var vignette = svgEl("radialGradient", { id: ids.vignette, gradientUnits: "userSpaceOnUse", cx: 1280, cy: 2160, r: 2900 }, defs);
    [[0, 0], [0.72, 0], [1, 0.32]].forEach(function (s) { svgEl("stop", { offset: s[0], "stop-color": "#4a2e12", "stop-opacity": s[1] }, vignette); });

    // 海岸线：控制点之间再插一个中点并向内外抖动，让海岸有湾岬（种子固定，外观可复现）
    var outline = [];
    for (var i = 0; i < ISLAND.length; i++) {
      var a = ISLAND[i], b = ISLAND[(i + 1) % ISLAND.length];
      var len = Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1])), amp = Math.min(45, len * 0.12);
      outline.push([a[0] + (rnd() - 0.5) * 40, a[1] + (rnd() - 0.5) * 40]);
      outline.push([(a[0] + b[0]) / 2 + (rnd() - 0.5) * amp * 2, (a[1] + b[1]) / 2 + (rnd() - 0.5) * amp * 2]);
    }
    var islandD = smoothPath(outline, true);
    var clipRef = "url(#" + ids.clip + ")";
    // 第一个 clipPath 必须是岛屿轮廓：map3d.js 用它做海面遮罩
    var clip = svgEl("clipPath", { id: ids.clip }, defs);
    svgEl("path", { d: islandD }, clip);
    var mask = svgEl("mask", { id: ids.mask }, defs);
    svgEl("rect", { x: 0, y: 0, width: WORLD.width, height: WORLD.height, fill: "#fff" }, mask);
    svgEl("path", { d: islandD, fill: "#000", stroke: "#000", "stroke-width": 140 }, mask);
    var foamMask = svgEl("mask", { id: ids.foam }, defs);
    svgEl("rect", { x: 0, y: 0, width: WORLD.width, height: WORLD.height, fill: "#fff" }, foamMask);
    svgEl("path", { d: islandD, fill: "#000" }, foamMask);

    var pathPoints = Campaign.LEVELS.map(function (level) { return level.coordinate; });
    var roadPoly = smoothPolyline(pathPoints, 8), riverPoly = smoothPolyline(RIVER, 8);

    // 海：深海底色 + 阶梯式浅滩 + 岸外浪纹 + 贴岸泡沫线
    var sea = svgEl("g", { "data-pq-relief": "sea" }, svg);
    svgEl("rect", { x: 0, y: 0, width: WORLD.width, height: WORLD.height, fill: "url(#" + ids.sea + ")" }, sea);
    [[460, "#3f93b1"], [340, "#58a9c6"], [230, "#79c2dc"], [140, "#9cd4e7"], [70, "#bfe5f1"]].forEach(function (step) {
      svgEl("path", { d: islandD, fill: step[1], stroke: step[1], "stroke-width": step[0], "stroke-linejoin": "round" }, sea);
    });
    var waves = svgEl("g", { mask: "url(#" + ids.mask + ")" }, sea);
    var wavePen = pen();
    for (var w = 0; w < 90; w++) wavePen.add("M" + fmt(rnd() * WORLD.width) + " " + fmt(rnd() * WORLD.height) + " q12 -10 24 0 q12 10 24 0");
    wavePen.draw(waves, "none", 3, 0.45, "#ffffff");
    var foam = svgEl("g", { mask: "url(#" + ids.foam + ")" }, sea);
    mark(svgEl("path", { d: islandD, fill: "none", stroke: TONE.seaFoam, "stroke-width": 76, "stroke-linejoin": "round" }, foam), "foam");
    mark(svgEl("path", { d: islandD, fill: "none", stroke: "#ffffff", "stroke-width": 110, "stroke-linejoin": "round", "stroke-dasharray": "28 96", opacity: 0.4 }, foam), "foam");

    // 海岸崖面：整岛向下错位的两级棕色副本，在南向海岸露出立面
    var coastCliff = svgEl("g", { "data-pq-relief": "cliff" }, svg);
    mark(svgEl("path", { d: islandD, fill: TONE.cliffDark, stroke: INK, "stroke-width": 3, "stroke-linejoin": "round", transform: "translate(0 44)" }, coastCliff), "face", "cliff");
    svgEl("path", { d: islandD, fill: TONE.cliffMid, transform: "translate(0 20)" }, coastCliff);

    // 陆地：沙滩 + 地面渐变 + 地区色带（波浪边）+ 北境雪原 + 羊皮纸暖调
    var landOuter = svgEl("g", { "data-pq-relief": "land" }, svg);
    svgEl("path", { d: islandD, fill: TONE.sand, stroke: TONE.sand, "stroke-width": 56, "stroke-linejoin": "round" }, landOuter);
    var landGroup = svgEl("g", { "clip-path": clipRef }, landOuter);
    svgEl("path", { d: islandD, fill: "url(#" + ids.land + ")" }, landGroup);
    var bandWave = function (top) { return [[0, top + 30], [640, top - 30], [1280, top + 30], [1920, top - 30], [2560, top + 30]]; };
    REGION_ORDER_SOUTH.forEach(function (key, index) {
      var top = REGION_BAND_TOPS[key];
      var pts = bandWave(top);
      pts = pts.concat(index > 0 ? bandWave(REGION_BAND_TOPS[REGION_ORDER_SOUTH[index - 1]]).reverse() : [[2560, WORLD.height + 80], [0, WORLD.height + 80]]);
      svgEl("path", { d: smoothPath(pts, true), fill: Campaign.REGIONS[key].accent, opacity: BAND_OPACITY[key] }, landGroup);
      if (index < REGION_ORDER_SOUTH.length - 1) {
        svgEl("path", { d: smoothPath(bandWave(top), false), fill: "none", stroke: INK, "stroke-width": 3, "stroke-dasharray": "14 18", opacity: 0.3 }, landGroup);
      }
    });
    svgEl("rect", { x: 0, y: 0, width: WORLD.width, height: 640, fill: "url(#" + ids.snow + ")" }, landGroup);
    svgEl("rect", { x: 0, y: 0, width: WORLD.width, height: WORLD.height, fill: PARCHMENT, opacity: 0.1 }, landGroup);

    // 台地：要塞山脊、龙巢岩台、凯旋门崖顶、魔导塔孤峰
    var plateaus = svgEl("g", { "data-pq-relief": "cliff", "clip-path": clipRef }, svg);
    plateau(plateaus, 1100, 1915, 640, 95, "#a9cf6a");
    plateau(plateaus, 500, 750, 175, 85, TONE.rockMid);
    plateau(plateaus, 1800, 930, 155, 72, TONE.rockMid);
    plateau(plateaus, 2180, 462, 200, 95, "#e3e9ee");
    plateau(plateaus, 2280, 1350, 135, 78, TONE.rockMid);

    // 山峰与丘陵（种子散布，避开节点卡片、地区名、河、路、地标与彼此）
    var hillsGroup = svgEl("g", { "data-pq-relief": "hills", "clip-path": clipRef }, svg);
    PEAKS.forEach(function (p) { peak(hillsGroup, p[0], p[1], p[2], p[3], rnd); });
    var placed = [];
    HILL_BANDS.forEach(function (band) {
      for (var k = 0; k < band[2]; k++) {
        var hx = 120 + rnd() * 2320, hy = band[0] + rnd() * (band[1] - band[0]);
        var rx = 80 + rnd() * 80, ry = rx * (0.5 + rnd() * 0.18);
        if (coastDistance(outline, hx, hy) < rx * 0.5 + 40) continue;
        if (nearNodes(hx, hy, 230 + rx) || nearLabel(hx, hy, 300) || inZone(hx, hy, rx * 0.6)) continue;
        if (polylineDistance(riverPoly, hx, hy) < rx * 0.5 + 70 || polylineDistance(roadPoly, hx, hy) < rx * 0.3 + 60) continue;
        if (placed.some(function (h) { var dx = h.x - hx, dy = h.y - hy, min = (h.rx + rx) * 0.75; return dx * dx + dy * dy < min * min; })) continue;
        placed.push({ x: hx, y: hy, rx: rx, ry: ry, tone: hy < 370 ? ROCK : hy < 810 ? SCORCH : GRASS });
      }
    });
    placed.sort(function (a, b) { return a.y - b.y; });
    // 整片丘陵 / 整片林子的接触阴影各合成一条路径垫在最下面：阴影落在地上，本来就该被前面的树压住
    var hillShadows = pen();
    placed.forEach(function (h) { hillShadows.ellipse(h.x + h.rx * 0.1, h.y + h.ry * 0.3, h.rx * 0.98, h.ry * 0.9); });
    mark(hillShadows.draw(hillsGroup, INK, 0, 0.24), "shadow", "hills");
    placed.forEach(function (h) { hill(hillsGroup, h.x, h.y, h.rx, h.ry, h.tone, rnd); });

    // 森林：成簇的树冠，簇内按 y 排序让前排压住后排
    var forest = svgEl("g", { "data-pq-relief": "forest", "clip-path": clipRef }, svg);
    var clusters = [];
    CLUSTER_BANDS.forEach(function (band) {
      for (var k = 0; k < band[2] * 4 && clusters.length < 100; k++) {
        var cx = 120 + rnd() * 2320, cy = band[0] + rnd() * (band[1] - band[0]);
        if (coastDistance(outline, cx, cy) < 90 || nearNodes(cx, cy, 260) || nearLabel(cx, cy, 250) || inZone(cx, cy, 40)) continue;
        if (polylineDistance(riverPoly, cx, cy) < 160 || polylineDistance(roadPoly, cx, cy) < 120) continue;
        if (clusters.some(function (c) { var dx = c.x - cx, dy = c.y - cy; return dx * dx + dy * dy < 220 * 220; })) continue;
        clusters.push({ x: cx, y: cy, n: 4 + Math.floor(rnd() * 5), r: band[3] });
      }
    });
    var trees = [];
    clusters.forEach(function (c) {
      for (var t = 0; t < c.n; t++) {
        var a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * c.r;
        var tx = c.x + Math.cos(a) * d, ty = c.y + Math.sin(a) * d * 0.7;
        if (coastDistance(outline, tx, ty) < 50 || nearNodes(tx, ty, 190) || nearLabel(tx, ty, 200) || inZone(tx, ty, 20)) continue;
        if (polylineDistance(riverPoly, tx, ty) < 85 || polylineDistance(roadPoly, tx, ty) < 55) continue;
        trees.push({ x: tx, y: ty, kind: treeKind(ty, rnd), s: (0.85 + rnd() * 0.5) * (0.85 + rnd() * 0.3) });
      }
    });
    trees.sort(function (a, b) { return a.y - b.y; });
    // 整簇林子先垫一团更淡的地面阴影（簇的投影，略向东北偏）：树各自的小接触阴影之外，林子整体也坐在地上
    var clusterShadows = pen();
    clusters.forEach(function (c) { clusterShadows.ellipse(c.x + c.r * 0.18, c.y - c.r * 0.08, c.r * 1.12, c.r * 0.72); });
    mark(clusterShadows.draw(forest, INK, 0, 0.1), "shadow", "clusters");
    var treeShadows = pen();
    trees.forEach(function (t) {
      var k = (t.kind === "dead" ? 0.75 : t.kind === "pine" ? 0.9 : 1) * t.s;
      treeShadows.ellipse(t.x + 4 * k, t.y + 3 * k, 30 * k, 9 * k);
    });
    mark(treeShadows.draw(forest, INK, 0, 0.2), "shadow", "trees");
    trees.forEach(function (t) { tree(forest, t.x, t.y, t.s, t.kind); });

    // 河：湿土河岸 → 深水 → 中层 → 流动高光；源头一泓泉水，入海口泡沫
    var river = svgEl("g", { "data-pq-relief": "river", "clip-path": clipRef }, svg);
    var riverD = smoothPath(RIVER, false);
    [[86, INK, 0.45, "bank"], [78, TONE.riverBank, 1, "bank"], [60, TONE.riverDeep, 1, "water"], [44, TONE.riverMid, 1, "water"]].forEach(function (l) {
      mark(svgEl("path", { d: riverD, fill: "none", stroke: l[1], "stroke-width": l[0], "stroke-linecap": "round", "stroke-linejoin": "round", opacity: l[2] }, river), "river", l[3]);
    });
    var flow = mark(svgEl("path", { d: riverD, fill: "none", stroke: TONE.riverLight, "stroke-width": 14, "stroke-linecap": "round", "stroke-dasharray": "70 110", opacity: 0.7, class: "pq-relief__river-highlight" }, river), "river", "highlight");
    flow.style.animationDelay = "-" + fmt(rnd() * 3) + "s";
    mark(svgEl("ellipse", { cx: RIVER[0][0], cy: RIVER[0][1], rx: 54, ry: 34, fill: TONE.riverDeep, stroke: INK, "stroke-width": 3 }, river), "river", "spring");
    svgEl("ellipse", { cx: RIVER[0][0], cy: RIVER[0][1], rx: 38, ry: 22, fill: TONE.riverMid }, river);
    var mouth = RIVER[RIVER.length - 1];
    for (var m = 0; m < 4; m++) {
      svgEl("path", { d: "M" + (mouth[0] - 60 + m * 34) + " " + (mouth[1] - 40 + m * 26) + " q17 -12 34 0", fill: "none", stroke: TONE.seaFoam, "stroke-width": 5, "stroke-linecap": "round" }, river);
    }

    // 路：阴影 → 墨线包边 → 土黄路面 → 受光的路面中线 → 橙色脚印串；过河处木桥（桥面在路下、栏杆在路上）
    var road = svgEl("g", { "data-pq-relief": "road", "clip-path": clipRef }, svg);
    var roadD = smoothPath(pathPoints, false);
    var crossings = [];
    polylineIntersections(roadPoly, riverPoly).forEach(function (hit) {
      if (!crossings.some(function (c) { var dx = c.x - hit.x, dy = c.y - hit.y; return dx * dx + dy * dy < 80 * 80; })) crossings.push(hit);
    });
    crossings.forEach(function (c) { bridgeDeck(road, c.x, c.y, c.angle); });
    var roadLayers = [[64, INK, 0.22, 1], [58, INK, 1, 0], [52, TONE.road, 1, 0], [30, TONE.roadLit, 0.8, 0]];
    roadLayers.forEach(function (l) {
      svgEl("path", { d: roadD, fill: "none", stroke: l[1], "stroke-width": l[0], "stroke-linecap": "round", "stroke-linejoin": "round", opacity: l[2], transform: l[3] ? "translate(5 9)" : "" }, road);
    });
    crossings.forEach(function (c) { bridgeRails(road, c.x, c.y, c.angle); });
    var trail = svgEl("path", { d: roadD, fill: "none", stroke: TONE.trail, "stroke-width": 11, "stroke-linecap": "round", "stroke-dasharray": "0.5 46" }, road);
    trail.setAttribute("data-pq-trail", "road");

    // 地标：八座地区据点意象（GDD §2），每座一组 data-pq-prop
    var props = svgEl("g", { "data-pq-relief": "props" }, svg);
    function prop(key, draw) { var g = svgEl("g", { "data-pq-prop": key }, props); draw(g); return g; }
    prop("camp", function (g) { tent(g, 760, 3910, 1); tent(g, 1000, 3840, 0.8); campfire(g, 880, 4040, 1); signpost(g, 1120, 4000, 1); });
    prop("forge", function (g) { house(g, 1320, 3530, 1); house(g, 1460, 3770, 0.85, TONE.ironDark, TONE.iron); anvil(g, 700, 3510, 1); });
    prop("crown", function (g) { castle(g, 1820, 3270, 1); });
    prop("harbor", function (g) { lighthouse(g, 2250, 2540, 1); dock(g, 1400, 2450, 1); boat(g, 1300, 2540, 0.6); boat(g, 1900, 2715, 0.8); boat(g, 2080, 2680, 0.7); });
    prop("fort", function (g) { wall(g, 640, 1910, 1, 320); gate(g, 880, 1910, 1); wall(g, 1080, 1910, 1, 200); wall(g, 1560, 1910, 1, 200); watchtower(g, 1440, 1920, 1); });
    prop("spire", function (g) { spireTower(g, 2280, 1300, 1); astrolabe(g, 1500, 1600, 1); });
    prop("lair", function (g) { cave(g, 500, 740, 1); cave(g, 1800, 920, 0.85); bones(g, 1150, 790, 1); });
    prop("triumph", function (g) { triumphArch(g, 2180, 450, 1); });

    // 地区名（paint-order:stroke 让羊皮纸色描边垫在字下，保证在浮雕上可读；pq-display = 展示字体，#52）
    // 浮雕地面明暗不一：再垫一层淡墨晕（宽描边），橙色 / 金色的地区名在土黄地面上也读得清
    var font = "Noto Sans SC, PingFang SC, Microsoft YaHei, system-ui, sans-serif";
    Campaign.REGION_ORDER.forEach(function (key) {
      var region = Campaign.REGIONS[key];
      var g = group(svg, region.center[0], region.center[1], 1, "pq-map__label");
      g.setAttribute("text-anchor", "middle");
      var halo = svgEl("text", { class: "pq-display", x: 0, y: 0, fill: "none", stroke: INK, "stroke-width": 22, "paint-order": "stroke", "stroke-linejoin": "round", opacity: 0.22, "font-size": 72, "font-weight": 800, "letter-spacing": 6, "font-family": font, "aria-hidden": "true" }, g);
      halo.textContent = region.name;
      var title = svgEl("text", { class: "pq-display", x: 0, y: 0, fill: region.accent, stroke: PARCHMENT, "stroke-width": 10, "paint-order": "stroke", "stroke-linejoin": "round", "font-size": 72, "font-weight": 800, "letter-spacing": 6, "font-family": font }, g);
      title.textContent = region.name;
      var sub = svgEl("text", { x: 0, y: 48, fill: INK, stroke: PARCHMENT, "stroke-width": 8, "paint-order": "stroke", "font-size": 30, "font-weight": 600, opacity: 0.85, "font-family": font }, g);
      sub.textContent = region.module + " · " + region.levels.map(function (week) { return Campaign.weekLabel(Campaign.levelById(week)); }).join(" ");
    });

    // 羊皮纸暗角 + 云
    svgEl("rect", { x: 0, y: 0, width: WORLD.width, height: WORLD.height, fill: "url(#" + ids.vignette + ")" }, svgEl("g", { "data-pq-relief": "vignette" }, svg));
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

  // 关卡奖章（#77 立体徽章）：64 格盾形——rim（地区色浮雕，四态由 CSS 换色）+ face + 右半暗部 + 左上高光 + 精通流光
  // 颜色全部走 map.css 的类（token），这里只写几何；clipPath id 按关卡唯一（同一页面只有一张地图）
  var MEDAL = "M32 3 L57 11 V33 C57 46 46 56 32 61 C18 56 7 46 7 33 V11 Z";
  var MEDAL_IN = "M32 8 L52 14.6 V33 C52 43.5 43.5 51.6 32 55.8 C20.5 51.6 12 43.5 12 33 V14.6 Z";
  function buildMedallion(level) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pq-node__medallion");
    svg.setAttribute("viewBox", "0 0 64 64");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var clipId = "pq-medal-face-" + level.id;
    var clip = svgEl("clipPath", { id: clipId }, svgEl("defs", null, svg));
    svgEl("path", { d: MEDAL_IN }, clip);
    svgEl("path", { d: MEDAL, "class": "pq-node__medallion-rim" }, svg);
    svgEl("path", { d: "M32 3 L57 11 V33 C57 46 46 56 32 61 Z", "class": "pq-node__medallion-rim-shade" }, svg);
    svgEl("path", { d: MEDAL_IN, "class": "pq-node__medallion-face" }, svg);
    svgEl("path", { d: "M13.5 16.5 L30 10.5 L30 14 L15.5 19.5 Z", "class": "pq-node__medallion-gloss" }, svg);
    svgEl("path", { d: "M-20 36 L20 -4 L34 -4 L-6 36 Z", "class": "pq-node__medallion-shine", "clip-path": "url(#" + clipId + ")" }, svg);
    return svg;
  }

  // 裂隙角标的图形随状态换：available = 线稿闪电（rift-available），done = 实心徽记（rift-done）；门面缺席时回退本文件线稿
  function setRiftGlyph(rift, riftState) {
    var name = "rift-" + riftState;
    var current = rift.querySelector(".pq-node__rift-icon");
    if (current && current.getAttribute("data-pq-icon") === name) return;
    var next = artIcon(name, "pq-node__rift-icon", RIFT_PATH);
    if (current) current.replaceWith(next); else rift.appendChild(next);
  }

  function buildNode(level) {
    var region = Campaign.REGIONS[level.region];
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pq-node is-locked";
    btn.setAttribute("data-pq-level", level.id);
    btn.style.setProperty("--pq-accent", region.accent);
    // 奖章：盾形浮雕 + 地区徽章（脸）+ 锁（锁定态）+ 周次缎带；投影落在地图上（map.css 给 .pq-node__badge 加 drop-shadow）
    var badge = Core.element("span", "pq-node__badge");
    badge.setAttribute("aria-hidden", "true");
    badge.appendChild(buildMedallion(level));
    badge.appendChild(artIcon("region-" + level.region, "pq-node__icon", ICONS[level.region]));
    badge.appendChild(artIcon("lock", "pq-node__lock", LOCK_PATH));
    badge.appendChild(Core.element("span", "pq-node__week", Campaign.weekLabel(level)));
    // 铭牌：地区名 / 标题 / 0–3 星 / 状态提示（周次在缎带上，标题不再重复）
    var body = Core.element("span", "pq-node__body");
    body.appendChild(Core.element("span", "pq-node__region", region.name));
    body.appendChild(Core.element("span", "pq-node__title", level.title));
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
    // 裂隙角标（GDD §6：裂隙可用时加角标），挂在按钮上而不是 aria-hidden 的奖章里（可见时 role=img 说出状态）：
    // refreshNode 按 riftStateOf 换图形——available = 线稿「裂隙可挑战」；done = 实心「裂隙徽记」；locked 时隐藏
    var rift = Core.element("span", "pq-node__rift");
    rift.setAttribute("aria-hidden", "true");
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
    var starRow = btn.querySelector(".pq-node__stars");
    if (starRow) starRow.setAttribute("aria-label", stars + " 星");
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
        setRiftGlyph(rift, riftState);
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
    this.target = null; // 进行中的视口动画的目的地（animateTo 写、cancelAnim 清）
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
    // 不做滚动容器：聚焦视口外的节点时，浏览器会把 overflow:hidden 的容器原生卷动到节点处，这个偏移叠在
    // transform 投影上就让整张地图错位（#77 移交）。overflow:clip 不可卷动；旧浏览器退回样式表的 hidden，
    // 由 applyView / ensureVisible 里的 resetScroll() 清零兜底。
    viewport.style.overflow = "clip";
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
    var base = this.clampView({ x: 0, y: 0, scale: this.overviewScale() });
    // WebGL（真实透视）下近端放大、远端压缩，仿射总览的南端会出画：由渲染器把焦点平移到整块大陆（含节点徽章）都在舞台内
    var m3d = window.PyQuestMap3D;
    return m3d && m3d.active && typeof m3d.fitOverview === "function" ? m3d.fitOverview(base) : base;
  };

  MapView.prototype.layout = function () {
    var width = this.section.clientWidth, height = this.section.clientHeight;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.view = this.overview ? this.overviewTarget() : this.clampView(this.view);
    this.applyView();
  };

  // 大陆坐标 → 节点叠层的舞台像素。WebGL 场景挂着时取透视相机的投影（PyQuestMap3D.project(anchorAt)：脚下点 = 地形上
  // 出现在该大陆坐标处的表面点，近大远小由相机决定）；否则回地面平面的仿射公式 ((wx − x)·scale, (wy − y)·scale)——
  // data-pq-view 两种模式共用，视图中心都是焦点
  MapView.prototype.stagePoint = function (wx, wy) {
    var m3d = window.PyQuestMap3D;
    if (m3d && m3d.active && typeof m3d.project === "function") {
      var p = m3d.project(m3d.anchorAt(wx, wy));
      if (p) return p;
    }
    var v = this.view;
    return { x: (wx - v.x) * v.scale, y: (wy - v.y) * v.scale };
  };

  // 节点坐标是「脚下的点」：细节模式卡片悬在点上方 44px，化身站在点上；远景两者都收成徽章
  MapView.prototype.positionNodes = function () {
    var v = this.view, self = this, far = v.scale < FAR_SCALE;
    var nodeShift = far ? " translate(-50%,-50%)" : " translate(-50%,calc(-100% - 44px))";
    Campaign.LEVELS.forEach(function (level) {
      var p = self.stagePoint(level.coordinate[0], level.coordinate[1]);
      self.nodes[level.id].style.transform = "translate(" + p.x.toFixed(2) + "px," + p.y.toFixed(2) + "px)" + nodeShift;
    });
    if (this.avatarLevel) {
      var c = Campaign.levelById(this.avatarLevel).coordinate, a = this.stagePoint(c[0], c[1]);
      this.avatar.style.transform = "translate(" + a.x.toFixed(2) + "px," + (a.y + (far ? 58 : 30)).toFixed(2) + "px) translate(-50%,-100%)";
    }
  };

  // PyQuestMap3D 每帧相机落定后调用（俯角缓动 / 指针视差不经过视口动画）：节点与化身按当前透视重新摆一次
  MapView.prototype.syncNodes = function () {
    if (!this.section.isConnected) return;
    this.positionNodes();
  };

  MapView.prototype.applyView = function () {
    var v = this.view, s = v.scale;
    var far = s < FAR_SCALE;
    this.worldEl.style.transform = "translate(" + (-v.x * s) + "px," + (-v.y * s) + "px) scale(" + s + ")";
    this.positionNodes();
    this.section.classList.toggle("is-far", far);
    this.section.setAttribute("data-pq-view", fmt(v.x) + "," + fmt(v.y) + "," + fmt(s * 1000) / 1000);
    this.resetScroll();
  };

  // overflow:clip 的兜底（退回 hidden 的浏览器里它仍是可编程卷动的容器）：每次投影后把原生卷动偏移清零
  MapView.prototype.resetScroll = function () {
    var el = this.viewportEl;
    if (el && (el.scrollLeft || el.scrollTop)) { el.scrollLeft = 0; el.scrollTop = 0; }
  };

  MapView.prototype.setOverview = function (on) {
    this.overview = on;
    this.overviewBtn.setAttribute("aria-pressed", on ? "true" : "false");
    this.section.classList.toggle("is-overview", on);
  };

  // 取消进行中的视口动画（拖拽 / 滚轮 / 新动画 / 销毁前调用）；被取消的动画不再触发它的 onDone
  MapView.prototype.cancelAnim = function () {
    cancelAnimationFrame(this.anim);
    this.anim = 0;
    this.target = null;
    this.onDone = null;
    this.section.removeAttribute("data-pq-anim");
  };

  // onDone：动画自然落定后调用一次（被新动画 / 拖拽 / 销毁取消则不调）；duration 为 0 或动效减弱时立即落位。
  // free = true：目标与中途各帧都不经 clampView 夹紧（飞向总览时目标是渲染器取好景的透视总览，可能在大陆矩形之外）
  MapView.prototype.animateTo = function (target, duration, onDone, free) {
    this.cancelAnim();
    var reduced = Core.isReducedMotion(this.game.state);
    if (!duration || reduced) { this.view = free ? target : this.clampView(target); this.applyView(); if (onDone) onDone(); return; }
    var self = this, from = this.view, start = performance.now();
    this.target = free ? target : this.clampView(target); // 进行中动画的目的地：ensureVisible 以它为参照
    this.onDone = onDone || null;
    // data-pq-anim 标记动画进行中：测试与后续工单据此等待镜头落定
    this.section.setAttribute("data-pq-anim", "true");
    var step = function (now) {
      if (!self.section.isConnected) { self.destroy(); return; }
      var t = Math.max(0, Math.min(1, (now - start) / duration)); // 首帧时间戳可能早于 start
      var e = 1 - Math.pow(1 - t, 3); // ease-out cubic
      var next = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, scale: from.scale + (target.scale - from.scale) * e };
      self.view = free ? next : self.clampView(next);
      self.applyView();
      if (t < 1) { self.anim = requestAnimationFrame(step); }
      else {
        self.anim = 0; self.target = null; self.section.removeAttribute("data-pq-anim");
        var done = self.onDone; self.onDone = null;
        if (done) done();
      }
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

  // 点击已解锁节点（GDD §6 / Spec a3）：镜头先飞到该关（1.2 s，复用 focusLevel），飞行落定后面板才打开；
  // 已经停在该关上（或动效减弱：瞬时落位）就直接开面板。飞行被拖拽 / 滚轮 / 新动画 / 切屏打断时不再开面板
  MapView.prototype.activate = function (id) {
    var state = stateOf(this.game.state, id);
    if (state === "locked") {
      var prev = Campaign.prevLevel(id);
      this.announce("完成「" + Campaign.weekLabel(prev) + " " + prev.title + "」的试炼后开放");
      return;
    }
    var game = this.game, target = this.focusTarget(id), v = this.view;
    var here = !this.overview && !this.anim && v.scale === target.scale && Math.abs(v.x - target.x) < 0.5 && Math.abs(v.y - target.y) < 0.5;
    if (Core.isReducedMotion(game.state)) { this.focusLevel(id, { instant: true }); openLevelPanel(game, id); return; }
    if (here) { openLevelPanel(game, id); return; }
    this.focusLevel(id, { duration: flyMs(), onDone: function () { if (currentView && currentView.game === game && currentView.section.isConnected) openLevelPanel(game, id); } });
  };

  // 解锁飞行 1.2 s（GDD §14 动效规范的 fly token；motion.js 晚于本文件加载，调用时才读）
  function flyMs() {
    var motion = window.PyQuestMotion;
    return motion && typeof motion.duration === "function" ? motion.duration("fly") : 1200;
  }

  MapView.prototype.toggleOverview = function () {
    if (this.overview) {
      this.setOverview(false);
      var front = frontier(this.game.state).id;
      this.animateTo(this.focusTarget(front), 700);
      this.announce("已回到前沿 " + Campaign.weekLabel(Campaign.levelById(front)));
    } else {
      this.setOverview(true);
      this.animateTo(this.overviewTarget(), 700, null, true);
      this.announce("总览：整块大陆");
    }
  };

  // options: { instant } 瞬时落位（动效减弱 / 解锁演出）；{ duration } 飞行时长（缺省 600 ms）；{ onDone } 落定回调
  MapView.prototype.focusLevel = function (id, options) {
    options = options || {};
    this.setOverview(false);
    this.animateTo(this.focusTarget(id), options.instant ? 0 : (options.duration || 600), options.onDone);
  };

  MapView.prototype.ensureVisible = function (id) {
    if (this.overview) return;
    this.resetScroll(); // 聚焦可能已让浏览器原生卷动（overflow:clip 不可用时的兜底）：先归零再判断
    var c = Campaign.levelById(id).coordinate, m3d = window.PyQuestMap3D, visible;
    if (m3d && m3d.active && !this.anim && typeof m3d.project === "function") {
      // WebGL（真实透视）：按脚下点的实际投影判断——近端放大后，仿射坐标在视口内的节点也可能出画。
      // 边距 = 节点卡片悬在脚下点上方、宽约 140px：左右各留 90px、上方 150px、下方 30px
      var p = m3d.project(m3d.anchorAt(c[0], c[1]));
      visible = !!p && p.x >= 90 && p.x <= this.width - 90 && p.y >= 150 && p.y <= this.height - 30;
    } else {
      // 平移进行中以目的地为参照，而不是中途的位置：进图动画（总览→前沿）途中是远景，整块大陆都「可见」，
      // 若按当时的位置判断就不会改道，落定后节点却留在视口外。需要移动时 animateTo 先取消进行中的动画。
      var v = this.anim && this.target ? this.target : this.view, margin = 120 / v.scale;
      visible = c[0] >= v.x + margin && c[0] <= v.x + this.width / v.scale - margin && c[1] >= v.y + margin && c[1] <= v.y + this.height / v.scale - margin;
    }
    if (!visible) this.animateTo(this.focusTarget(id), 450);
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
    // PyQuestMap3D 每帧相机落定后调用：WebGL 模式下节点 / 化身按当前透视投影重新摆位（SVG 模式下无事可做）
    syncNodes: function (game) {
      if (!currentView || (game && currentView.game !== game)) return false;
      currentView.syncNodes();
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
