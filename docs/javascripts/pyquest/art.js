/* ============================================================
 * art.js — PyQuestArt：美术资产门面（大陆底图 URL 探测 / 图标 v2 / 化身皮肤 / 展示字体）
 *
 * ------------------------------------------------------------
 * 接缝（#50 Three.js / #53 集市 / #58 成就 等后续工单只依赖这里公开的东西）
 * ------------------------------------------------------------
 * 资源 URL
 *   PyQuestArt.assetUrl(path)        站点根 + "pyquest/assets/" + path + ?v=版本号
 *                                    （Core.siteRoot 由加载器在模块加载完后写入，所以调用时才拼）
 *
 * 大陆底图（2560×4320，像素坐标即 PyQuestCampaign.WORLD 世界坐标）
 *   PyQuestArt.baseMapUrl            string | null —— 探测成功前与底图缺失时均为 null
 *   PyQuestArt.loadBaseMap()         Promise<string | null>；同一页面只探测一次（Image 探测，结果缓存）
 *   PyQuestArt.onBaseMap(fn)         底图 URL 可用时回调一次 fn(url)，返回取消函数
 *   PyQuestArt.applyBaseTexture()    若 URL 已就绪且 window.PyQuestMap3D.setBaseTexture 存在则调用之
 *   挂载：本文件在 hooks.after('showMap') 里懒探测底图并交给渲染器（#50 未落地时静默）。
 *   底图缺失：loadBaseMap() 解析为 null，SVG 大陆（PyQuestMap.buildContinentSvg）照常渲染。
 *
 * 图标 v2（#77，GDD §14：统一左上光源与浮雕——2px 墨线 #1f1a17 圆角接合 + 2–3 平涂 + 右下暗部 + 左上高光，viewBox 24）
 *   PyQuestArt.icon(name, extraClass?) → SVGSVGElement（class 含 pq-icon、data-pq-icon=<name>、aria-hidden；只用 DOM API，无 innerHTML）
 *                                     每枚都有 [data-pq-part="shade"]（右下暗部）与 [data-pq-part="highlight"]（左上高光）
 *                                     未知名返回 null
 *   PyQuestArt.iconNames            全部图标名（数组副本，54 枚）
 *   PyQuestArt.iconUrl(name)        data: URL（供 <img> / CSS 使用；未知名返回 null）
 *   名单——HUD：coin star star-empty lock check close back settings fullscreen sound music map
 *          道具：solve-card star-boost double-coin hourglass scroll shield compass skin
 *          成就：tier-intro tier-stage tier-lab tier-master tier-hidden
 *          其它：phantom rift rift-available rift-done lab journey trial
 *          地区据点（空态插画 / 标题）：camp forge crown harbor fort spire lair triumph
 *          地区徽章（关卡奖章的脸）：region-camp region-forge region-crown region-harbor region-fort region-spire region-lair region-triumph
 *          外壳按钮：shop（集市）hall（荣耀殿堂）labs（实验室）archive（冒险档案）expand（展开）reset（重置）
 *   星形：star 的身体填 currentColor（关卡卡片上由 CSS color 驱动亮 / 灭，见 art.css），墨线是身体自带的；star-empty 是石色星。
 *   裂隙：rift 紫色闪电（裂隙屏幕徽记）；rift-available 羊皮纸闪电 + 紫线（可挑战线稿角标）；rift-done 紫圆盘徽记（已完成角标）。
 *
 * 化身皮肤（小蟒，viewBox 48×64；纯装饰，不影响数值）
 *   PyQuestArt.skinKeys             ['default', 7 款集市皮肤…]
 *   PyQuestArt.skinMeta(key)        { key, name, body, belly, band, spot, accessory }；未知键回退 default
 *   PyQuestArt.skinSvg(key, extraClass?)  SVGSVGElement（class pq-skin，data-pq-skin=<key>，[data-pq-skin-part="body"] 为主色）
 *   PyQuestArt.skinUrl(key)         pyquest/assets/skins/<key>.svg（集市 <img> 预览；未知键回退 default）
 *   地图化身 [data-pq-avatar] 按 archive.activeSkin 渲染（map.js）。
 *
 * 展示字体 / 衬线（#78）
 *   .pq-display（art.css）—— 挂在游戏标题、全部屏幕标题、面板标题牌、主按钮文案（.pq-btn--primary）、标题栏 LOGO 与 SVG 地区名上；
 *   .pq-serif —— 挂在小蟒旁白、课堂实录、解析与结算小贴士上；
 *   字体文件缺失时 @font-face 不生效，自动回退系统字体栈，正文不受影响。
 *
 * 界面壳
 *   PyQuestArt.decorateTitlebar(root)  把标题栏里的线稿占位（金币 / 设置 / 全屏）换成图标 v2（幂等）
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  if (!Core) { console.error("[pyquest] core.js 未加载"); return; }

  var SVG_NS = "http://www.w3.org/2000/svg";
  // INK 是皮肤 / SVG 大陆沿用的站内墨色；图标 v2 用 refs/README.md §3 采样的墨线 ICON_INK
  var INK = "#2b1d0e", PARCHMENT = "#f3e7c9", PARCHMENT_DEEP = "#e8d5a8", CREAM = "#fff8e8", GOLD = "#e3a33b", FOREST = "#2f6b3a",
      RIVER = "#3aa7b8", ROCK = "#8a7a66", IRON = "#5a6b7a", RED = "#b23a3a", PURPLE = "#6b3fa0",
      ORANGE = "#e07a2f", TEAL = "#19b3b3", WHITE = "#ffffff";
  var ICON_INK = "#1f1a17", GOLD_BRIGHT = "#f2c33d", GOLD_DEEP = "#b8831f", FOREST_LIGHT = "#5a9a4a", STEEL = "#8a9099", STEEL_DARK = "#565e68",
      WOOD = "#6b4a2c", TEAL_DEEP = "#0f6f6f", PURPLE_LIGHT = "#b89ee0", LILAC = "#d9cfe6", HARBOR_BLUE = "#2b7bbf", SAND = "#d9c27a";
  var ASSET_ROOT = "pyquest/assets/";

  function svgEl(tag, attrs, parent) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (key) { el.setAttribute(key, String(attrs[key])); });
    if (parent) parent.appendChild(el);
    return el;
  }

  /* ---------- 资源 URL ---------- */

  function assetUrl(path) {
    var root = Core.siteRoot || "";
    var version = Core.assetVersion || "";
    return root + ASSET_ROOT + path + (version ? "?v=" + version : "");
  }

  /* ============================================================
   * 图标 v2（GDD §14 / refs/README.md §2–3：Kingdom Rush 式钢板上的大插画）
   * ============================================================
   * 统一画法（左上光源）：平涂主体 → 右下暗部（data-pq-part="shade"，墨色 25%）→ 2px 墨线（ICON_INK，圆角接合）
   * → 左上高光（data-pq-part="highlight"，白 45% 的面或 1px 内浮雕亮线）。24 格，不出格（星 / 闪光的尖端除外）。
   * 部件名供 CSS 按状态控制：关卡星「灭」= body 只剩线稿 + 隐藏高光 / 暗部（art.css / map.css）。
   * ============================================================ */

  // 形状 = [标签, 属性, 填充, 墨线宽（null = 不描边）, 部件名（可选，供 CSS 按状态控制）, 描边色（可选，默认图标墨线）]
  function P(d, fill, width, part, stroke) { return ["path", { d: d }, fill, width, part, stroke]; }
  function C(cx, cy, r, fill, width, part, stroke) { return ["circle", { cx: cx, cy: cy, r: r }, fill, width, part, stroke]; }
  function R(x, y, w, h, rx, fill, width, part, stroke) { return ["rect", { x: x, y: y, width: w, height: h, rx: rx || 0 }, fill, width, part, stroke]; }
  function E(cx, cy, rx, ry, fill, width, part, stroke) { return ["ellipse", { cx: cx, cy: cy, rx: rx, ry: ry }, fill, width, part, stroke]; }
  function L(d, width, color) { return ["path", { d: d }, "none", width, null, color]; } // 线稿（只描边不填充）
  function S(d) { return ["path", { d: d, opacity: 0.25 }, ICON_INK, null, "shade"]; }   // 右下暗部
  function H(d) { return ["path", { d: d, opacity: 0.45 }, WHITE, null, "highlight"]; } // 左上高光面
  function HL(d) { return ["path", { d: d, opacity: 0.55 }, "none", 1, "highlight", WHITE]; } // 左上内浮雕亮线

  // 圆盘边带：沿半径 r 的圆弧 a0→a1（度；0 = 右，90 = 下）向内宽 t——圆盘的暗部 / 高光
  function arcBand(cx, cy, r, a0, a1, t) {
    function pt(rad, deg) { var a = deg * Math.PI / 180; return (cx + rad * Math.cos(a)).toFixed(2) + " " + (cy + rad * Math.sin(a)).toFixed(2); }
    var large = a1 - a0 > 180 ? 1 : 0;
    return "M" + pt(r, a0) + " A" + r + " " + r + " 0 " + large + " 1 " + pt(r, a1) + " L" + pt(r - t, a1) + " A" + (r - t) + " " + (r - t) + " 0 " + large + " 0 " + pt(r - t, a0) + " Z";
  }
  function discShade(cx, cy, r) { return S(arcBand(cx, cy, r - 0.8, -15, 105, 2.4)); }
  function discGloss(cx, cy, r) { return H(arcBand(cx, cy, r - 0.8, 165, 285, 2.4)); }
  // 矩形边带（内缩 0.8，墨线盖住外缘）：side = "shade"（下 + 右）| "highlight"（上 + 左）
  function edgeBand(x, y, w, h, t, side) {
    return side === "highlight"
      ? "M" + x + " " + y + " H" + (x + w) + " V" + (y + t) + " H" + (x + t) + " V" + (y + h) + " H" + x + " Z"
      : "M" + (x + w - t) + " " + y + " V" + (y + h - t) + " H" + x + " V" + (y + h) + " H" + (x + w) + " V" + y + " Z";
  }
  function plateShade(x, y, w, h, t) { return S(edgeBand(x + 0.8, y + 0.8, w - 1.6, h - 1.6, t || 2.4, "shade")); }
  function plateGloss(x, y, w, h, t) { return H(edgeBand(x + 0.8, y + 0.8, w - 1.6, h - 1.6, t || 2.4, "highlight")); }

  var STAR = "M12 2.5 L14.9 8.6 L21.5 9.5 L16.7 14.1 L17.9 20.7 L12 17.5 L6.1 20.7 L7.3 14.1 L2.5 9.5 L9.1 8.6 Z";
  var STAR_SHADE = "M12 4.4 L14.3 9.3 L19.6 10 L15.8 13.7 L16.7 19 L12 16.4 Z"; // 右半面向内收 0.8：不压住身体自带的墨线
  var BOLT = "M13 2 L8 10 L12 11 L7 22 L17 9 L12.5 9.5 L16 2 Z";
  var SHIELD = "M12 2.5 L20 5.5 V12 C20 16.8 16.3 19.9 12 21.5 C7.7 19.9 4 16.8 4 12 V5.5 Z";
  var SHIELD_IN = "M12 5 L18 7.2 V12 C18 15.4 15.2 17.9 12 19.2 C8.8 17.9 6 15.4 6 12 V7.2 Z";

  function cardLayers() { return [R(5, 3, 14, 18, 2, CREAM), plateShade(5, 3, 14, 18), R(5, 3, 14, 18, 2, "none", 2), plateGloss(5, 3, 14, 18)]; }
  // 成就等级：双色圆盘 + 浮雕（纹样由各等级追加）
  function badge(fill, inner) { return [C(12, 12, 9.5, fill), discShade(12, 12, 9.5), C(12, 12, 9.5, "none", 2), C(12, 12, 6.8, inner, 1.5), discGloss(12, 12, 9.5)]; }
  // 地区徽章：地区色盾（右半暗部）+ 羊皮纸内盾 + 据点纹样——关卡奖章的脸
  function regionBadge(color, motif) {
    return [P(SHIELD, color), S("M12 2.5 L20 5.5 V12 C20 16.8 16.3 19.9 12 21.5 Z"), P(SHIELD, "none", 2),
            P(SHIELD_IN, PARCHMENT), S("M12 5 L18 7.2 V12 C18 15.4 15.2 17.9 12 19.2 Z"), P(SHIELD_IN, "none", 1.5),
            H("M6.3 7.4 L11.5 5.1 L11.5 6.6 L7.2 8.6 Z")].concat(motif);
  }

  var ICONS = {
    /* ---------- HUD ---------- */
    "coin": function () { return [C(12, 12, 9, GOLD), discShade(12, 12, 9), C(12, 12, 9, "none", 2), C(12, 12, 5.8, "none", 1.5, null, GOLD_DEEP), C(12, 12, 1.6, GOLD_DEEP, null), discGloss(12, 12, 9)]; },
    // 星：身体填 currentColor（关卡卡片上由 CSS 驱动亮 / 灭），墨线是身体自带的——「灭」时 art.css 把它改成 currentColor 线稿
    "star": function () { return [P(STAR, "currentColor", 2, "body"), S(STAR_SHADE), HL("M12 4.8 L10.4 9 L7.2 9.9")]; },
    "star-empty": function () { return [P(STAR, ROCK), S(STAR_SHADE), P(STAR, "none", 2), HL("M12 4.8 L10.4 9 L7.2 9.9")]; },
    "lock": function () {
      var shackle = "M7 11.5 V8 A5 5 0 0 1 17 8 V11.5 H15 V8 A3 3 0 0 0 9 8 V11.5 Z";
      return [P(shackle, STEEL), S("M15 11.5 V8 A3 3 0 0 0 12 5 L12 3 A5 5 0 0 1 17 8 V11.5 Z"), P(shackle, "none", 2), HL("M8 11 V8 A4 4 0 0 1 11 4.3"),
              R(5, 11, 14, 9, 2, ROCK), plateShade(5, 11, 14, 9), plateGloss(5, 11, 14, 9), R(5, 11, 14, 9, 2, "none", 2), C(12, 15, 1.5, ICON_INK, null), R(11.3, 15.5, 1.4, 2.5, 0.6, ICON_INK, null)];
    },
    "check": function () { return [C(12, 12, 9.5, FOREST), discShade(12, 12, 9.5), C(12, 12, 9.5, "none", 2), P("M7 12.5 L10.3 15.6 L17 8.6", "none", 2.5, null, CREAM), discGloss(12, 12, 9.5)]; },
    "close": function () { return [C(12, 12, 9.5, RED), discShade(12, 12, 9.5), C(12, 12, 9.5, "none", 2), P("M8.5 8.5 L15.5 15.5 M15.5 8.5 L8.5 15.5", "none", 2.5, null, CREAM), discGloss(12, 12, 9.5)]; },
    "back": function () {
      var arrow = "M4 12 L11 5 L11 9 L20 9 L20 15 L11 15 L11 19 Z";
      return [P(arrow, PARCHMENT), S("M11 13 L20 13 L20 15 L11 15 L11 19 L4 12 Z"), P(arrow, "none", 2), HL("M5.2 11.4 L10.3 6.3 L10.3 8.3"), HL("M12.5 10.3 H18.5")];
    },
    "settings": function () {
      var shapes = [];
      for (var i = 0; i < 6; i++) shapes.push(["rect", { x: 10.25, y: 2.5, width: 3.5, height: 5, rx: 1, transform: "rotate(" + (i * 60) + " 12 12)" }, STEEL_DARK, 2]);
      shapes.push(C(12, 12, 6.5, STEEL), discShade(12, 12, 6.5), C(12, 12, 6.5, "none", 2), C(12, 12, 2.5, PARCHMENT, 2), discGloss(12, 12, 6.5));
      return shapes;
    },
    "fullscreen": function () {
      return [R(9, 9, 6, 6, 1, STEEL), plateShade(9, 9, 6, 6, 1.4), plateGloss(9, 9, 6, 6, 1.4), R(9, 9, 6, 6, 1, "none", 1.5),
              P("M4 9 V5.5 A1.5 1.5 0 0 1 5.5 4 H9 M15 4 H18.5 A1.5 1.5 0 0 1 20 5.5 V9 M20 15 V18.5 A1.5 1.5 0 0 1 18.5 20 H15 M9 20 H5.5 A1.5 1.5 0 0 1 4 18.5 V15", "none", 2)];
    },
    "sound": function () {
      var speaker = "M4 9 H7.5 L13 4.5 V19.5 L7.5 15 H4 Z";
      return [P(speaker, PARCHMENT), S("M4 12.5 H7.5 L13 10.5 V19.5 L7.5 15 H4 Z"), P(speaker, "none", 2), HL("M5.2 10.3 H7.7 L11.8 6.4"),
              L("M16 9 A4.5 4.5 0 0 1 0 6", 2, RIVER), L("M18.5 6.5 A8 8 0 0 1 0 11", 2, RIVER)];
    },
    "music": function () {
      return [P("M9 17.5 V6 L19 4 V15.5", "none", 2.2),
              E(7, 18, 3, 2.3, FOREST), ["ellipse", { cx: 7.6, cy: 18.5, rx: 1.9, ry: 1.3, opacity: 0.25 }, ICON_INK, null, "shade"],
              E(7, 18, 3, 2.3, "none", 2), E(17, 16, 3, 2.3, FOREST), ["ellipse", { cx: 17.6, cy: 16.5, rx: 1.9, ry: 1.3, opacity: 0.25 }, ICON_INK, null, "shade"],
              E(17, 16, 3, 2.3, "none", 2), ["ellipse", { cx: 6.3, cy: 17.3, rx: 1.1, ry: 0.6, opacity: 0.55 }, WHITE, null, "highlight"]];
    },
    "map": function () {
      var sheet = "M3 6.5 L9 4.5 L15 6.5 L21 4.5 V17.5 L15 19.5 L9 17.5 L3 19.5 Z";
      return [P(sheet, PARCHMENT), S("M15 6.5 L21 4.5 V17.5 L15 19.5 Z"), P(sheet, "none", 2), H("M4 8.2 L8.5 6.7 L8.5 8 L4 9.4 Z"), L("M9 4.5 V17.5 M15 6.5 V19.5", 1.5, ROCK),
              L("M6 15.5 C9 12.5 12 14.5 14.5 10.5", 2, RED), C(16, 9, 2, RED, 1.5)];
    },

    /* ---------- 道具 ---------- */
    "solve-card": function () { return cardLayers().concat([C(12, 10, 3.4, GOLD), S(arcBand(12, 10, 2.8, -15, 105, 1.6)), C(12, 10, 3.4, "none", 2), R(10.6, 13.3, 2.8, 2.2, 0.8, ROCK, 1.5), L("M12 3.5 V5 M6.5 6 L7.5 7 M17.5 6 L16.5 7", 1.5, GOLD), L("M9 18 H15", 1.5, ROCK)]); },
    "star-boost": function () {
      var star = "M12 5.5 L13.7 9 L17.5 9.6 L14.7 12.3 L15.4 16 L12 14.2 L8.6 16 L9.3 12.3 L6.5 9.6 L10.3 9 Z";
      return cardLayers().concat([P(star, GOLD), S("M12 5.5 L13.7 9 L17.5 9.6 L14.7 12.3 L15.4 16 L12 14.2 Z"), P(star, "none", 1.8), HL("M11 6.6 L9.8 9.2 L7.4 9.5"), L("M8.5 19.5 L12 17 L15.5 19.5", 2, FOREST)]);
    },
    "double-coin": function () {
      return [C(9, 13.5, 6, GOLD), discShade(9, 13.5, 6), C(9, 13.5, 6, "none", 2), C(9, 13.5, 3.2, "none", 1.5, null, GOLD_DEEP),
              C(15, 10.5, 6, GOLD_BRIGHT), discShade(15, 10.5, 6), C(15, 10.5, 6, "none", 2), C(15, 10.5, 3.2, "none", 1.5, null, GOLD_DEEP), discGloss(15, 10.5, 6)];
    },
    "hourglass": function () {
      var glass = "M8 5 H16 V7 L13.2 12 L16 17 V19 H8 V17 L10.8 12 L8 7 Z";
      return [R(6, 2.5, 12, 2.5, 1, ROCK), plateShade(6, 2.5, 12, 2.5, 0.9), plateGloss(6, 2.5, 12, 2.5, 0.9), R(6, 2.5, 12, 2.5, 1, "none", 2),
              R(6, 19, 12, 2.5, 1, ROCK), plateShade(6, 19, 12, 2.5, 0.9), R(6, 19, 12, 2.5, 1, "none", 2),
              P(glass, PARCHMENT), S("M16 7 V17 L13.2 12 Z"), P(glass, "none", 2), P("M9.6 18.2 C11 16 13 16 14.4 18.2 Z", GOLD, 1.2), P("M9.8 7 C11 8.6 13 8.6 14.2 7 Z", GOLD, 1.2), HL("M9.3 6.2 H11.5")];
    },
    "scroll": function () {
      return [P("M6 5 C3.5 5 3.5 19 6 19", PARCHMENT_DEEP), P("M18 5 C20.5 5 20.5 19 18 19", PARCHMENT_DEEP),
              R(6, 5, 12, 14, 1, PARCHMENT), plateShade(6, 5, 12, 14), plateGloss(6, 5, 12, 14), R(6, 5, 12, 14, 1, "none", 2),
              P("M6 5 C3.5 5 3.5 19 6 19", "none", 2), P("M18 5 C20.5 5 20.5 19 18 19", "none", 2), L("M9.5 9 H14.5 M9.5 12 H14.5 M9.5 15 H12.5", 1.5)];
    },
    "shield": function () {
      return [P(SHIELD, FOREST), S("M12 2.5 L20 5.5 V12 C20 16.8 16.3 19.9 12 21.5 Z"), P(SHIELD, "none", 2), H("M5.8 7.2 L11 5 L11 6.8 L6.5 8.6 Z"),
              C(12, 11, 2.3, GOLD), S(arcBand(12, 11, 1.7, -15, 105, 1)), C(12, 11, 2.3, "none", 1.5), C(11.5, 10.5, 0.7, WHITE, null, "highlight")];
    },
    "compass": function () {
      return [C(12, 12, 9.5, PARCHMENT), discShade(12, 12, 9.5), C(12, 12, 9.5, "none", 2), C(12, 12, 7, "none", 1.2),
              P("M12 5.5 L14.3 12 H9.7 Z", RED), S("M12 5.5 L14.3 12 H12 Z"), P("M12 5.5 L14.3 12 H9.7 Z", "none", 1.5),
              P("M9.7 12 H14.3 L12 18.5 Z", IRON, 1.5), C(12, 12, 1.3, ICON_INK, null), L("M12 3.5 V4.8 M12 19.2 V20.5 M3.5 12 H4.8 M19.2 12 H20.5", 1.5), discGloss(12, 12, 9.5)];
    },
    "skin": function () {
      var mask = "M3 10 C7 6.5 17 6.5 21 10 C21 13.8 18.2 15.2 15.3 14.2 L12 12.3 L8.7 14.2 C5.8 15.2 3 13.8 3 10 Z";
      return [P(mask, PURPLE), S("M3 10 C7 11.8 17 11.8 21 10 C21 13.8 18.2 15.2 15.3 14.2 L12 12.3 L8.7 14.2 C5.8 15.2 3 13.8 3 10 Z"), P(mask, "none", 2),
              E(8, 10.6, 2, 1.3, CREAM, 1.2), E(16, 10.6, 2, 1.3, CREAM, 1.2), HL("M5.5 9.2 C7 8 9 7.4 11 7.4")];
    },

    /* ---------- 成就（入门 / 阶段 / 实验 / 精通 / 隐藏） ---------- */
    "tier-intro": function () { return badge("#cfe3b5", "#e4f1d6").concat([L("M12 17 V11", 2, FOREST), P("M12 12 C9.5 12 8 9.8 8 9.8 C10.5 9.8 12 10.8 12 12 Z", FOREST, 1.5), P("M12 13.5 C14.5 13.5 16 11.3 16 11.3 C13.5 11.3 12 12.3 12 13.5 Z", FOREST_LIGHT, 1.5)]); },
    "tier-stage": function () {
      var flag = "M8 6 H17 L14.5 9 L17 12 H8 Z";
      return badge(PARCHMENT, CREAM).concat([L("M8 18 V6", 2, FOREST), P(flag, ORANGE), S("M12 6 H17 L14.5 9 L17 12 H12 Z"), P(flag, "none", 1.8)]);
    },
    "tier-lab": function () {
      var flask = "M10.3 5.5 H13.7 V10 L16.8 15.8 A1.5 1.5 0 0 1 15.5 18 H8.5 A1.5 1.5 0 0 1 7.2 15.8 L10.3 10 Z";
      return badge("#d7eef0", "#eaf7f8").concat([P(flask, CREAM), S("M13.7 5.5 V10 L16.8 15.8 A1.5 1.5 0 0 1 15.5 18 H12 Z"), P(flask, "none", 1.8),
              P("M9.2 12.5 H14.8 L16.4 15.6 A1 1 0 0 1 15.5 17 H8.5 A1 1 0 0 1 7.6 15.6 Z", RIVER, 1.2), C(11, 14.8, 0.8, WHITE, null), C(13.2, 16, 0.6, WHITE, null)]);
    },
    "tier-master": function () {
      var crown = "M6 15 L5.5 8.5 L9 11.2 L12 6.8 L15 11.2 L18.5 8.5 L18 15 Z";
      return badge("#f6dfae", "#fbecc9").concat([P(crown, GOLD), S("M12 6.8 L15 11.2 L18.5 8.5 L18 15 H12 Z"), P(crown, "none", 1.8),
              R(6, 15, 12, 2.6, 0.8, GOLD_DEEP, 1.5), C(5.5, 8, 0.9, RED, null), C(12, 6.3, 0.9, RED, null), C(18.5, 8, 0.9, RED, null)]);
    },
    "tier-hidden": function () {
      var eye = "M3 12 C6 7 18 7 21 12 C18 17 6 17 3 12 Z";
      return [P(eye, PARCHMENT), S("M3 12 C6 17 18 17 21 12 Z"), P(eye, "none", 2), C(12, 12, 3, ICON_INK, 1.5), C(11.3, 11.3, 0.8, WHITE, null, "highlight"), L("M4 20 L20 4", 2.5, RED)];
    },

    /* ---------- 其它 ---------- */
    "phantom": function () {
      var ghost = "M6 20 V12 A6 6 0 0 1 18 12 V20 L15.5 18 L13 20 L10.5 18 L8 20 Z";
      return [P(ghost, LILAC), S("M12 6 A6 6 0 0 1 18 12 V20 L15.5 18 L13 20 L12 19.3 Z"), P(ghost, "none", 2), C(9.5, 11, 1.3, ICON_INK, null), C(14.5, 11, 1.3, ICON_INK, null),
              L("M10 14.3 Q12 15.8 14 14.3", 1.5), L("M10 6.5 L9 4.5 M14 6.5 L15 4.5", 1.5), HL("M8.5 10.2 C8.9 8.8 10 7.8 11.4 7.3")];
    },
    "rift": function () { return [P(BOLT, PURPLE), S("M13 2 L16 2 L12.5 9.5 L17 9 L7 22 Z"), P(BOLT, "none", 2), L("M12.5 6 L10 10.5 L13.5 11.5 L11 17", 1.5, PURPLE_LIGHT), HL("M13.6 4 L10.8 9.3")]; },
    // 裂隙两态（关卡角标）：可挑战 = 羊皮纸闪电 + 紫线；徽记 = 紫圆盘 + 浅色闪电
    "rift-available": function () { return [P(BOLT, PARCHMENT), S("M13 2 L16 2 L12.5 9.5 L17 9 L7 22 Z"), P(BOLT, "none", 2), L("M12.5 6 L10 10.5 L13.5 11.5 L11 17", 1.5, PURPLE), HL("M13.6 4 L10.8 9.3")]; },
    "rift-done": function () {
      return [C(12, 12, 9.5, PURPLE), discShade(12, 12, 9.5), C(12, 12, 9.5, "none", 2), P("M13 4.5 L9 11 L12 11.8 L8.5 19.5 L16 10 L12.6 10.6 L15.3 4.5 Z", PARCHMENT, 1.5), HL("M7 8.5 C7.6 7 9 5.9 10.5 5.5")];
    },
    "lab": function () {
      var flask = "M9 3 V10 L5.3 18 A1.5 1.5 0 0 0 6.7 20 H17.3 A1.5 1.5 0 0 0 18.7 18 L15 10 V3";
      return [P(flask, CREAM), S("M15 3 V10 L18.7 18 A1.5 1.5 0 0 1 17.3 20 H15 Z"), P(flask, "none", 2), L("M7.5 3 H16.5", 2),
              P("M7.8 14 H16.2 L18.3 18 A1 1 0 0 1 17.3 19 H6.7 A1 1 0 0 1 5.7 18 Z", RIVER, 1.2), C(10.5, 16.5, 0.8, WHITE, null), C(13.5, 17.3, 0.6, WHITE, null), HL("M10.2 4.5 V9.6")];
    },
    "journey": function () {
      var path = "M5 19 C5 13 12 15 12 10 C12 6 18 7 19 5";
      return [["path", { d: path, transform: "translate(1.7 1.7)", opacity: 0.25 }, "none", 1.2, "shade", ICON_INK], L(path, 4.5, PARCHMENT), L(path, 1.5, ROCK),
              ["path", { d: path, transform: "translate(-1.7 -1.7)", opacity: 0.5 }, "none", 1, "highlight", WHITE],
              L("M5 19 V14", 2), P("M5 14 L9 15.5 L5 17 Z", FOREST, 1.5), C(19, 5, 2.6, RED, 1.8), C(18.4, 4.4, 0.8, WHITE, null, "highlight")];
    },
    "trial": function () { return [C(12, 12, 9.5, CREAM), discShade(12, 12, 9.5), C(12, 12, 9.5, "none", 2), C(12, 12, 5.8, RED), S(arcBand(12, 12, 5, -15, 105, 1.6)), C(12, 12, 5.8, "none", 2), C(12, 12, 2.2, CREAM, 1.5), discGloss(12, 12, 9.5)]; },

    /* ---------- 地区据点（GDD §2 意象：空态插画 / 实验室标题用；关卡奖章的脸用下面的地区徽章） ---------- */
    "camp": function () {
      var tent = "M3 20 L12 5.5 L21 20 Z", flap = "M12 20 L12 11 L16.5 20 Z";
      return [P(tent, PARCHMENT), S("M12 5.5 L21 20 L12 20 Z"), P(tent, "none", 2), P(flap, ORANGE), S("M14.2 16 L16.5 20 L14 20 Z"), P(flap, "none", 1.5), HL("M6.5 17 L10.5 10.5")];
    },
    "forge": function () {
      var anvil = "M3 9.5 H21 L18 13.5 H15 V17.5 H9 V13.5 H6 Z";
      return [P(anvil, IRON), S("M12 9.5 H21 L18 13.5 H15 V17.5 H12 Z"), P(anvil, "none", 2), R(7, 17.5, 10, 2.8, 0.8, ROCK), plateShade(7, 17.5, 10, 2.8, 1.2), plateGloss(7, 17.5, 10, 2.8, 1.2), R(7, 17.5, 10, 2.8, 0.8, "none", 2),
              P("M18 3 L18.8 5.2 L21 6 L18.8 6.8 L18 9 L17.2 6.8 L15 6 L17.2 5.2 Z", GOLD, 1.2), HL("M5.5 11 H9")];
    },
    "crown": function () {
      return [R(4, 13, 16, 7, 0, "#e6def0"), plateShade(4, 13, 16, 7), plateGloss(4, 13, 16, 7), R(4, 13, 16, 7, 0, "none", 2),
              R(4, 7, 4, 6, 0, LILAC), plateShade(4, 7, 4, 6, 1.2), R(4, 7, 4, 6, 0, "none", 2), R(16, 7, 4, 6, 0, LILAC), plateShade(16, 7, 4, 6, 1.2), R(16, 7, 4, 6, 0, "none", 2),
              R(10, 5, 4, 8, 0, LILAC), plateShade(10, 5, 4, 8, 1.2), R(10, 5, 4, 8, 0, "none", 2),
              P("M3 7 L6 3.5 L9 7 Z", PURPLE, 1.8), P("M15 7 L18 3.5 L21 7 Z", PURPLE, 1.8), P("M9 5 L12 1.5 L15 5 Z", PURPLE), S("M12 1.5 L15 5 L12 5 Z"), P("M9 5 L12 1.5 L15 5 Z", "none", 1.8),
              P("M10 20 V16.5 A2 2 0 0 1 14 16.5 V20 Z", ICON_INK, 1.5)];
    },
    "harbor": function () {
      var tower = "M9 21 L10 7 H14 L15 21 Z";
      return [P(tower, CREAM), S("M12 7 H14 L15 21 H12 Z"), P(tower, "none", 2), P("M9.7 11 H14.3 L14.6 13.5 H9.4 Z", RED, 1.5), P("M9.2 16 H14.8 L15.1 18.5 H8.9 Z", RED, 1.5),
              R(9, 4, 6, 3, 0.5, GOLD), plateShade(9, 4, 6, 3, 1), R(9, 4, 6, 3, 0.5, "none", 2), P("M8 4 L12 1.5 L16 4 Z", RED), S("M12 1.5 L16 4 L12 4 Z"), P("M8 4 L12 1.5 L16 4 Z", "none", 1.8), HL("M10.2 8.5 V10")];
    },
    "fort": function () {
      var wall = "M3 21 V8 H7 V11 H10 V8 H14 V11 H17 V8 H21 V21 Z";
      return [P(wall, IRON), S("M12 11 H17 V8 H21 V21 H12 Z"), P(wall, "none", 2), P("M9 21 V16 A3 3 0 0 1 15 16 V21 Z", ICON_INK, 1.5), HL("M4.5 10 V19")];
    },
    "spire": function () {
      var tower = "M8 21 L10 7 H14 L16 21 Z";
      return [P(tower, TEAL), S("M12 7 H14 L16 21 H12 Z"), P(tower, "none", 2), P("M7 7 L12 2 L17 7 Z", TEAL_DEEP), S("M12 2 L17 7 L12 7 Z"), P("M7 7 L12 2 L17 7 Z", "none", 2),
              C(12, 13.5, 1.9, GOLD, 1.2), C(11.6, 13.1, 0.6, WHITE, null, "highlight"), HL("M10.2 10 L11 18")];
    },
    "lair": function () {
      var hill = "M3 21 L5 12 L10 7 L17 8 L21 14 V21 Z";
      return [P(hill, ROCK), S("M10 7 L17 8 L21 14 V21 H16 V16 A4 4 0 0 0 12 12 Z"), P(hill, "none", 2), P("M8 21 V16 A4 4 0 0 1 16 16 V21 Z", ICON_INK, 1.5), HL("M6.5 13 L9.5 9.5")];
    },
    "triumph": function () {
      var arch = "M5 21 V6 H19 V21 H15 V13 A3 3 0 0 0 9 13 V21 Z";
      return [P(arch, SAND), S("M15 6 H19 V21 H15 Z"), P(arch, "none", 2), R(4, 4, 16, 2.5, 0.5, GOLD), plateShade(4, 4, 16, 2.5, 0.9), plateGloss(4, 4, 16, 2.5, 0.9), R(4, 4, 16, 2.5, 0.5, "none", 1.8),
              P("M5 4 V1 H8 L6.5 2.5 L8 4 Z", RED, 1.2), P("M19 4 V1 H16 L17.5 2.5 L16 4 Z", FOREST, 1.2), HL("M7 8 V11")];
    },

    /* ---------- 地区徽章 ×8（#77：关卡奖章的脸 = 地区色盾 + 羊皮纸内盾 + 据点纹样） ---------- */
    "region-camp": function () { return regionBadge(ORANGE, [P("M8.5 17 L12 10.5 L15.5 17 Z", ORANGE, 1.5), P("M12 17 V14 L13.6 17 Z", ICON_INK, null)]); },
    "region-forge": function () { return regionBadge("#b5651d", [P("M7.5 11 H16.5 L15 13.5 H13.5 V15.5 H10.5 V13.5 H9 Z", IRON, 1.5), R(9.5, 15.5, 5, 1.5, 0.3, ROCK, 1.2), C(15.8, 9, 0.9, GOLD, 1)]); },
    "region-crown": function () { return regionBadge(PURPLE, [P("M7.5 16.5 V11.5 L9.8 13.5 L12 10 L14.2 13.5 L16.5 11.5 V16.5 Z", PURPLE, 1.5), R(7.5, 16.5, 9, 1.5, 0.3, PURPLE_LIGHT, 1.2)]); },
    "region-harbor": function () { return regionBadge(HARBOR_BLUE, [P("M10.5 17.5 L11.3 10.5 H12.7 L13.5 17.5 Z", CREAM, 1.5), P("M10.5 10.5 L12 8.5 L13.5 10.5 Z", RED, 1.2), L("M7.5 18.6 Q9 17.6 10.5 18.6 T13.5 18.6 T16.5 18.6", 1.5, HARBOR_BLUE)]); },
    "region-fort": function () { return regionBadge(IRON, [P("M7.5 17.5 V10.5 H9.5 V12 H11 V10.5 H13 V12 H14.5 V10.5 H16.5 V17.5 Z", IRON, 1.5), P("M11 17.5 V15 A1 1 0 0 1 13 15 V17.5 Z", ICON_INK, null)]); },
    "region-spire": function () { return regionBadge(TEAL, [P("M10 17.5 L10.8 11 H13.2 L14 17.5 Z", TEAL, 1.5), P("M9.3 11 L12 8 L14.7 11 Z", TEAL_DEEP, 1.5), C(12, 14, 1, GOLD, 1)]); },
    "region-lair": function () { return regionBadge(RED, [P("M7.5 17.5 C7.5 12.5 9.5 10 12 10 C14.5 10 16.5 12.5 16.5 17.5 Z", RED, 1.5), P("M10 17.5 C10 14.5 10.8 13.5 12 13.5 C13.2 13.5 14 14.5 14 17.5 Z", ICON_INK, null)]); },
    "region-triumph": function () { return regionBadge("#d4a017", [P("M8 17.5 V11.5 H16 V17.5 H14 V13.5 A2 2 0 0 0 10 13.5 V17.5 Z", GOLD, 1.5), R(7.5, 10, 9, 1.5, 0.3, GOLD_DEEP, 1.2)]); },

    /* ---------- 外壳按钮（#77：钢板图标按钮 / 导航，Kingdom Rush 式大插画） ---------- */
    "shop": function () {
      var awning = "M3 10 L5.5 4 H18.5 L21 10 Z";
      return [R(5, 13, 2.2, 7.5, 0.5, WOOD), R(16.8, 13, 2.2, 7.5, 0.5, WOOD), R(5, 13, 2.2, 7.5, 0.5, "none", 1.5), R(16.8, 13, 2.2, 7.5, 0.5, "none", 1.5),
              R(7.2, 15.5, 9.6, 2.2, 0.5, WOOD), plateShade(7.2, 15.5, 9.6, 2.2, 0.6), R(7.2, 15.5, 9.6, 2.2, 0.5, "none", 1.5),
              P(awning, RED), S("M12 10 L12 4 H18.5 L21 10 Z"), P(awning, "none", 2), H("M5.8 5.6 L11 4.3 L11 5.6 L6.4 6.7 Z"), L("M8.6 5.2 L7.4 9.4 M15.4 5.2 L16.6 9.4", 1.5, CREAM)];
    },
    "hall": function () {
      var cup = "M7 4 H17 V10 A5 5 0 0 1 7 10 Z", handles = "M7 6 H4.5 A2.5 2.5 0 0 0 7 10.5 M17 6 H19.5 A2.5 2.5 0 0 1 17 10.5";
      return [L(handles, 3.6), L(handles, 1.8, GOLD), P(cup, GOLD), S("M12 4 H17 V10 A5 5 0 0 1 12 15 Z"), P(cup, "none", 2),
              R(10.8, 14, 2.4, 4.5, 0.4, GOLD), plateShade(10.8, 14, 2.4, 4.5, 1), R(10.8, 14, 2.4, 4.5, 0.4, "none", 1.5),
              R(6.5, 18, 11, 2.5, 0.6, GOLD_DEEP), plateShade(6.5, 18, 11, 2.5, 0.8), R(6.5, 18, 11, 2.5, 0.6, "none", 2), HL("M8.3 5.6 V9.4")];
    },
    "labs": function () {
      return [R(4, 3, 16, 18, 2, WOOD), plateShade(4, 3, 16, 18), R(4, 3, 16, 18, 2, "none", 2), plateGloss(4, 3, 16, 18),
              R(7, 5.5, 10, 15, 1.5, CREAM), plateShade(7, 5.5, 10, 15), R(7, 5.5, 10, 15, 1.5, "none", 2),
              P("M10.3 7.5 H13.7 V11 L16.4 16 A1.2 1.2 0 0 1 15.3 18 H8.7 A1.2 1.2 0 0 1 7.6 16 L10.3 11 Z", RIVER, 1.5), C(16.6, 13.5, 0.8, GOLD, 1)];
    },
    "archive": function () {
      var left = "M12 5.2 C9.5 3.8 6.5 3.8 3.5 5 V19 C6.5 17.8 9.5 17.8 12 19.2 Z", right = "M12 5.2 C14.5 3.8 17.5 3.8 20.5 5 V19 C17.5 17.8 14.5 17.8 12 19.2 Z";
      return [P(left, CREAM), S("M3.5 13 C6.5 11.8 9.5 11.8 12 13.2 V19.2 C9.5 17.8 6.5 17.8 3.5 19 Z"), P(left, "none", 2), H("M4.8 6.2 C6.2 5.6 7.8 5.6 9.2 6.2 L9.2 7.3 C7.8 6.7 6.2 6.7 4.8 7.3 Z"),
              P(right, PARCHMENT), S("M12 13.2 C14.5 11.8 17.5 11.8 20.5 13 V19 C17.5 17.8 14.5 17.8 12 19.2 Z"), P(right, "none", 2),
              L("M6 8 C7.5 7.4 9 7.4 10.5 8 M6 11 C7.5 10.4 9 10.4 10.5 11 M13.5 8 C15 7.4 16.5 7.4 18 8 M13.5 11 C15 10.4 16.5 10.4 18 11", 1.2, ROCK)];
    },
    "expand": function () {
      var chevron = "M4 15 L12 7 L20 15 L17.6 17.4 L12 11.8 L6.4 17.4 Z";
      return [P(chevron, PARCHMENT), S("M12 7 L20 15 L17.6 17.4 L12 11.8 Z"), P(chevron, "none", 2), HL("M6.2 14.6 L12 8.8 L13.5 10.3")];
    },
    "reset": function () {
      var arc = "M3.5 12 A8.5 8.5 0 1 1 12 3.5", head = "M11 0.5 L18 3.5 L11 6.5 Z";
      return [["path", { d: arc, transform: "translate(1.6 1.6)", opacity: 0.25 }, "none", 1.4, "shade", ICON_INK], L(arc, 4.5, PARCHMENT), L(arc, 1.5, ROCK),
              ["path", { d: arc, transform: "translate(-1.4 -1.4)", opacity: 0.5 }, "none", 1, "highlight", WHITE],
              P(head, PARCHMENT), S("M11 6.5 L18 3.5 L11 3.5 Z"), P(head, "none", 2)];
    },
  };

  var ICON_NAMES = Object.keys(ICONS);

  function buildSticker(name, shapes, extraClass) {
    var svg = svgEl("svg", { "class": extraClass ? "pq-icon " + extraClass : "pq-icon", viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false", "data-pq-icon": name });
    shapes.forEach(function (s) {
      var el = svgEl(s[0], s[1], svg);
      el.setAttribute("fill", s[2]);
      var noStroke = s[3] === null || s[3] === undefined;
      el.setAttribute("stroke", noStroke ? "none" : (s[5] || ICON_INK));
      el.setAttribute("stroke-width", noStroke ? 0 : s[3]);
      el.setAttribute("stroke-linejoin", "round");
      el.setAttribute("stroke-linecap", "round");
      if (s[4]) el.setAttribute("data-pq-part", s[4]);
    });
    return svg;
  }

  function icon(name, extraClass) {
    var make = Object.prototype.hasOwnProperty.call(ICONS, name) && ICONS[name];
    return make ? buildSticker(name, make(), extraClass) : null;
  }

  function iconUrl(name) {
    var el = icon(name);
    return el ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(el.outerHTML) : null;
  }

  /* ============================================================
   * 化身皮肤（小蟒）
   * ============================================================ */

  // 身体几何：盘起的身圈 + S 形脖颈 + 圆头；皮肤只改颜色、斑纹与头饰
  var NECK = "M31 48 C37 41 32 31 26 27 C20 23 20 16 24 12";

  var SKINS = {
    default:  { key: "default",  name: "小蟒",     body: "#3b8a4a", belly: "#2f6b3a", band: GOLD,       spot: null,      accessory: "bandana" },
    jade:     { key: "jade",     name: "青玉蟒",   body: "#3aa79a", belly: "#19b3b3", band: PARCHMENT,  spot: "#bfe8e2", accessory: "blossom" },
    ember:    { key: "ember",    name: "炭火蟒",   body: "#c9552f", belly: "#b23a3a", band: INK,        spot: "#e3a33b", accessory: "flame" },
    glacier:  { key: "glacier",  name: "冰川蟒",   body: "#6fb3d9", belly: "#2b7bbf", band: CREAM,      spot: "#ffffff", accessory: "beanie" },
    ink:      { key: "ink",      name: "墨蟒",     body: "#3d3a5c", belly: "#2b1d0e", band: "#e3a33b",  spot: "#f0d78c", accessory: "glasses" },
    sunburst: { key: "sunburst", name: "金乌蟒",   body: "#e3a33b", belly: "#d4a017", band: "#b23a3a",  spot: "#fff1c9", accessory: "crown" },
    peach:    { key: "peach",    name: "桃夭蟒",   body: "#e89aa8", belly: "#d9738a", band: PARCHMENT,  spot: "#ffffff", accessory: "bow" },
    void:     { key: "void",     name: "星界蟒",   body: "#6b3fa0", belly: "#4a2a78", band: TEAL,       spot: "#cfe3ff", accessory: "star" },
  };
  var SKIN_KEYS = Object.keys(SKINS);

  // 头饰：都画在头（圆心 24,13 半径 9.5）上方
  var ACCESSORIES = {
    bandana: function (svg, s) { // 金色头巾：额前一条带 + 脑后结
      shape(svg, "path", { d: "M14.5 7.5 L33.5 7.5 L29.5 1.5 L18.5 1.5 Z" }, s.band, 2);
      flat(svg, "path", { d: "M33 8 L41 10 L36 13 Z" }, s.band, 1);
      flat(svg, "path", { d: "M17 4.5 H30", fill: "none", stroke: WHITE, "stroke-width": 1.5, opacity: 0.45, "stroke-linecap": "round" });
    },
    blossom: function (svg) { // 侧边小花
      [[15, 4], [19, 2.5], [22, 5.5], [17, 8]].forEach(function (p) { shape(svg, "circle", { cx: p[0], cy: p[1], r: 2.6 }, "#f3b7c9", 1.5); });
      flat(svg, "circle", { cx: 18.2, cy: 5, r: 1.6, stroke: INK, "stroke-width": 1.2 }, GOLD);
    },
    flame: function (svg) { // 脑后小火苗
      shape(svg, "path", { d: "M14.5 7.5 L33.5 7.5 L29.5 1.5 L18.5 1.5 Z" }, "#443a33", 2);
      shape(svg, "path", { d: "M22 2 C21.5 -2 25 -3 24.5 -6 C28 -4 27.5 0 25 2 Z" }, "#e07a2f", 1.5);
      flat(svg, "path", { d: "M23.5 1 C23.5 -1 25 -1.5 24.8 -3 C26 -2 25.8 0 24.6 1 Z" }, GOLD);
    },
    beanie: function (svg, s) { // 毛线帽 + 绒球
      shape(svg, "path", { d: "M13.5 8 C13.5 -1 34.5 -1 34.5 8 Z" }, s.band, 2);
      shape(svg, "rect", { x: 13, y: 6.5, width: 22, height: 4, rx: 2 }, "#9fd3ea", 2);
      shape(svg, "circle", { cx: 24, cy: -2, r: 3 }, "#9fd3ea", 2);
    },
    glasses: function (svg, s) { // 圆框眼镜
      shape(svg, "path", { d: "M14.5 7.5 L33.5 7.5 L29.5 1.5 L18.5 1.5 Z" }, s.band, 2);
      flat(svg, "circle", { cx: 27.5, cy: 12, r: 4.2, fill: "#ffffff", "fill-opacity": 0.35 });
      flat(svg, "circle", { cx: 18, cy: 12, r: 3.6, fill: "#ffffff", "fill-opacity": 0.35 });
      shape(svg, "circle", { cx: 27.5, cy: 12, r: 4.2 }, "none", 2);
      shape(svg, "circle", { cx: 18, cy: 12, r: 3.6 }, "none", 2);
      flat(svg, "path", { d: "M21.5 12 H24.2", fill: "none", stroke: INK, "stroke-width": 2, "stroke-linecap": "round" });
      flat(svg, "circle", { cx: 27.5, cy: 12, r: 2.2 }, INK);
    },
    crown: function (svg) { // 小金冠
      shape(svg, "path", { d: "M16 4 L15 -3 L20 0 L24 -5 L28 0 L33 -3 L32 4 Z" }, GOLD, 2);
      flat(svg, "circle", { cx: 24, cy: 0.5, r: 1.5, stroke: INK, "stroke-width": 1 }, RED);
      flat(svg, "circle", { cx: 19.5, cy: 1.5, r: 1, stroke: INK, "stroke-width": 1 }, TEAL);
      flat(svg, "circle", { cx: 28.5, cy: 1.5, r: 1, stroke: INK, "stroke-width": 1 }, PURPLE);
    },
    bow: function (svg, s) { // 蝴蝶结
      shape(svg, "path", { d: "M15 4 C9 -1 8 6 14.5 6.5 Z" }, s.band, 2);
      shape(svg, "path", { d: "M15 4 C17 -2 23 1 18.5 6 Z" }, s.band, 2);
      shape(svg, "circle", { cx: 15, cy: 4.5, r: 2 }, "#d9738a", 2);
    },
    star: function (svg) { // 星星天线
      flat(svg, "path", { d: "M24 3.5 V-2", fill: "none", stroke: INK, "stroke-width": 2, "stroke-linecap": "round" });
      shape(svg, "path", { d: "M24 -8 L25.5 -4.8 L29 -4.3 L26.5 -1.9 L27.1 1.5 L24 0 L20.9 1.5 L21.5 -1.9 L19 -4.3 L22.5 -4.8 Z" }, "#ffe08a", 1.5);
    },
  };

  function shape(parent, tag, attrs, fill, width) {
    var el = svgEl(tag, attrs, parent);
    el.setAttribute("fill", fill || "none");
    el.setAttribute("stroke", INK);
    el.setAttribute("stroke-width", width || 2);
    el.setAttribute("stroke-linejoin", "round");
    el.setAttribute("stroke-linecap", "round");
    return el;
  }
  function flat(parent, tag, attrs, fill, opacity) {
    var el = svgEl(tag, attrs, parent);
    if (fill !== undefined) el.setAttribute("fill", fill); // attrs 自带 fill 时不要用 undefined 覆盖
    if (opacity !== undefined) el.setAttribute("opacity", opacity);
    return el;
  }

  function skinMeta(key) {
    return Object.prototype.hasOwnProperty.call(SKINS, key) ? SKINS[key] : SKINS.default;
  }

  function skinSvg(key, extraClass) {
    var skin = skinMeta(key);
    var svg = svgEl("svg", { "class": "pq-skin" + (extraClass ? " " + extraClass : ""), viewBox: "0 0 48 64", "aria-hidden": "true", focusable: "false", "data-pq-skin": skin.key });
    flat(svg, "ellipse", { cx: 24, cy: 58, rx: 18, ry: 5 }, INK, 0.22);
    // 脖颈：先墨线粗管，再身体色细管——干净的描边管
    flat(svg, "path", { d: NECK, fill: "none", stroke: INK, "stroke-width": 10.5, "stroke-linecap": "round" });
    flat(svg, "path", { d: NECK, fill: "none", stroke: skin.body, "stroke-width": 7, "stroke-linecap": "round" });
    // 身圈
    shape(svg, "path", { d: "M8 52 C8 40 40 40 40 52 C40 60 8 60 8 52 Z", "data-pq-skin-part": "body" }, skin.body, 2);
    flat(svg, "path", { d: "M14 50 C18 52 22 52 26 50 M22 56 C26 58 30 57 33 55", fill: "none", stroke: skin.belly, "stroke-width": 2, "stroke-linecap": "round" });
    if (skin.spot) [[14, 49], [19, 55], [28, 53], [34, 55], [23, 46.5]].forEach(function (p) { flat(svg, "circle", { cx: p[0], cy: p[1], r: 1.5 }, skin.spot); });
    flat(svg, "path", { d: "M12 46 C16 43.5 22 43 27 44.5", fill: "none", stroke: WHITE, "stroke-width": 1.8, opacity: 0.35, "stroke-linecap": "round" });
    // 头
    flat(svg, "circle", { cx: 24, cy: 13, r: 9.5, stroke: INK, "stroke-width": 2 }, skin.body);
    flat(svg, "path", { d: "M17 10 C18 6.5 21 5 24 5", fill: "none", stroke: WHITE, "stroke-width": 2, opacity: 0.45, "stroke-linecap": "round" });
    flat(svg, "circle", { cx: 27.5, cy: 12.5, r: 2.3 }, INK);
    flat(svg, "circle", { cx: 28.3, cy: 11.8, r: 0.7 }, WHITE);
    flat(svg, "path", { d: "M33 14.5 L43 15.5 L38 18.5 Z" }, "#b23a3a");
    ACCESSORIES[skin.accessory](svg, skin);
    return svg;
  }

  function skinUrl(key) {
    return assetUrl("skins/" + skinMeta(key).key + ".svg");
  }

  /* ============================================================
   * 大陆底图：懒探测（只在进入地图时），缺失即兜底
   * ============================================================ */

  var baseMap = { url: null, promise: null, listeners: [] };

  function loadBaseMap() {
    if (!baseMap.promise) {
      var url = assetUrl("map/continent.webp");
      baseMap.promise = new Promise(function (resolve) {
        var img = new Image();
        img.onload = function () {
          baseMap.url = url;
          baseMap.listeners.splice(0).forEach(function (fn) { safe(fn, url); });
          resolve(url);
        };
        img.onerror = function () { resolve(null); }; // 底图缺失：SVG 大陆照常渲染
        img.src = url;
      });
    }
    return baseMap.promise;
  }

  function onBaseMap(fn) {
    if (baseMap.url) { safe(fn, baseMap.url); return function () {}; }
    baseMap.listeners.push(fn);
    return function () {
      var i = baseMap.listeners.indexOf(fn);
      if (i >= 0) baseMap.listeners.splice(i, 1);
    };
  }

  function applyBaseTexture() {
    var renderer = window.PyQuestMap3D;
    if (baseMap.url && renderer && typeof renderer.setBaseTexture === "function") {
      try { renderer.setBaseTexture(baseMap.url); } catch (error) { console.error("[pyquest] setBaseTexture", error); }
    }
  }

  function safe(fn, arg) {
    try { fn(arg); } catch (error) { console.error("[pyquest] onBaseMap", error); }
  }

  // 进入地图才探测底图：首次解析后交给渲染器；之后每次进入地图再交一次（渲染器实例可能随屏幕重建）
  Core.hooks.after("showMap", function () {
    if (baseMap.url) { applyBaseTexture(); return; }
    loadBaseMap().then(applyBaseTexture);
  });

  /* ============================================================
   * 界面壳：标题栏线稿占位 → 贴纸图标（幂等）
   * ============================================================ */

  function replaceIcon(container, name) {
    if (!container) return;
    var old = container.querySelector("svg:not(.pq-icon)");
    if (!old) return;
    old.replaceWith(icon(name));
  }

  function decorateTitlebar(root) {
    if (!root) return;
    replaceIcon(root.querySelector(".pq-coins"), "coin");
    replaceIcon(root.querySelector("[data-pq-settings]"), "settings");
    replaceIcon(root.querySelector("[data-pq-fullscreen]"), "fullscreen");
    var logo = root.querySelector(".pq-logo");
    if (logo) logo.classList.add("pq-display");
  }

  window.PyQuestArt = {
    assetUrl: assetUrl,

    icon: icon,
    iconNames: ICON_NAMES.slice(),
    iconUrl: iconUrl,

    skinKeys: SKIN_KEYS.slice(),
    skinMeta: skinMeta,
    skinSvg: skinSvg,
    skinUrl: skinUrl,

    get baseMapUrl() { return baseMap.url; },
    loadBaseMap: loadBaseMap,
    onBaseMap: onBaseMap,
    applyBaseTexture: applyBaseTexture,

    decorateTitlebar: decorateTitlebar,
  };
})();
