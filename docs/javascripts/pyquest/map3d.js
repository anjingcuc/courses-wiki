/* ============================================================
 * map3d.js — PyQuestMap3D：Three.js 真实 3D 大陆（高度图地形 + 卡通光照 + 阴影 + 雾；SVG 大陆为回退）
 *
 * ------------------------------------------------------------
 * 接缝（#66 道具 / #68 后续工单只依赖这里公开的东西）
 * ------------------------------------------------------------
 * 挂载
 *   hooks.after('showMap')：在 map.js 建好 .pq-map 之后运行。WebGL 可用且未开启动效减弱时，
 *   把 <canvas class="pq-map__canvas"> 插到 .pq-map__viewport 的第一个子元素——绘制在
 *   SVG 大陆（.pq-map__world）与节点叠层（.pq-map__nodes）之下；section 加 is-webgl 类
 *   （map3d.css 让 SVG 大陆 visibility:hidden，节点照旧由 map.js 定位）。
 *   任何原因不可用（WebGL 缺失 / 动效减弱 / three 加载失败 / 上下文丢失）→ 什么都不做或
 *   干净地拆掉画布，SVG 大陆留在原地。
 *
 * 坐标契约（与 map.js / campaign.js 共用，不另立一套）
 *   大陆坐标 (wx, wy)：2560×4320，原点左上、y 向下（南）。舞台像素 = ((wx − x)·scale, (wy − y)·scale)。
 *   场景坐标（Three.js，y 向上）：x = wx，y = 高度（0–400，海面 0 以下），z = wy / sin(俯角)。
 *   节点永远由 map.js 定位，本模块绝不改节点；它要保证的是：**地形上「出现在大陆坐标 (wx, wy)
 *   处」的那个表面点，正好投影到 map.js 放节点的舞台像素上**（见下「投影」）。
 *
 * 投影：为什么是「地面锁定」而不是纯透视
 *   map.js 用一张平面仿射公式摆节点；任何真正的透视相机都会把地面投成单应（non-affine）映射：
 *   以 FOV 35° 估算，舞台边缘的地形会比仿射位置偏 70–300 px，节点就踩不到脚下的据点。
 *   所以相机是一个 PerspectiveCamera(35°) 的机架——沿视轴的推拉距离由 FOV 反推（dolly）、俯角随缩放
 *   在 38°（细节）/ 55°（总览）间插值、指针绕焦点 ±3° 偏航 / 俯仰——但投影矩阵取「焦点平面上的
 *   正交截面」：沿倾斜视轴的平行投影。再配合场景 z 方向按 1/sin(俯角) 拉伸，地面任意点
 *   (wx, 0, wy·k) 的舞台位置恰好等于 ((wx − x)·s, (wy − y)·s)；高度为 h 的表面点则出现在
 *   (wx, wy − h·cos 俯角)——向北抬高，正是斜俯视的体积感来源。state().camera.projection = 'ground-locked'。
 *
 * 公开接口 window.PyQuestMap3D
 *   active                       是否有场景挂在当前地图上
 *   state()                      诊断快照 { active, view, camera: { x, y, scale, tilt, fov, dolly, projection,
 *                                flying, zScale, parallax: { yaw, pitch } }, canvas: { width, height, cssWidth,
 *                                cssHeight, pixelRatio }, paused, frames, fps, drawCalls, textures: { count, bytes },
 *                                shadowMap, tier: { name, source, pixelRatio, shadowMap }, layers, baseTexture }；
 *                                未挂载时 { active: false }
 *   heightAt(wx, wy)             高度图采样（大陆坐标 → 高度，单位 0–400，海上为负）。纯数据，无 WebGL 也可用
 *   anchorAt(wx, wy)             「出现在大陆坐标 (wx, wy) 处」的地形表面点的场景坐标 { x, y, z }（按当前俯角；
 *                                未挂载时按细节俯角）。道具要踩在某个 DOM 节点脚下就用它
 *   project({ x, y, z })         场景坐标 → 舞台像素 { x, y }（当前相机的真实投影矩阵）
 *   pin(object, wx, wy) / unpin(object)   把一个 Object3D 钉在大陆坐标上：每帧按当前俯角重算位置
 *   setBaseTexture(url) → Promise<false>   兼容垫片：真实 3D 大陆没有「底图」可换，什么都不做、resolve false
 *   resetBaseTexture() → true   同上，兼容垫片
 *   setLayer(name, on) → bool    开关动态层：'water' | 'clouds' | 'particles' | 'flags' | 'parallax'；
 *                                设置跨进图记忆；未知名字返回 false
 *   setFlags([{ x, y, color? }]) 自定义旗帜锚点（世界坐标 = 旗杆脚）；null 回到缺省的 8 面地区旗
 *   setSmokePoints([[x, y], …])  自定义炊烟源；null 回到缺省的 3 处
 *   destroy()                    立即拆掉场景并落回 SVG
 *
 * 高度图（手工 authored 的地区高度规格 + 固定种子噪声，运行时派生，无资产）
 *   257×433 网格（10 单位一格）：岛形复用 map.js SVG 大陆的轮廓点，北 / 东侧山脊、凯旋门崖顶台地、
 *   港口在海平面、要塞踞山脊、魔导塔孤峰（400）、龙巢两道山脊夹峡谷、一条河从东北山中流经港口入海、
 *   16 个节点脚下各有一块台地、节点之间的道路被局部整平。AO / 法线 / 河道 / 海岸距离一并烘焙进两张
 *   RGBA8 DataTexture（≈0.9 MB）。规格以「显示位置」书写：高 h 的地形要显示在 (x, y)，实际放在
 *   (x, y + h·cos 38°)——斜俯视下表面点出现在其大陆坐标以北 h·cos 俯角 处，这样 DOM 节点的视线落点
 *   正好踩在据点的台地上。
 *   #66 放道具：heightAt 取地表高度（大陆坐标），anchorAt 取「投影对齐 DOM」的落点（显示位置 → 场景坐标）。
 *
 * 资源纪律
 *   只懒加载站点唯一的一份 javascripts/vendor/three.min.js（r149，全局 THREE），
 *   Promise 缓存在模块级：同页反复进地图只请求一次；Three 模块脚本本身只执行一次。
 *   销毁：取消动画帧、断开全部 observer、移除监听、dispose 几何体 / 材质 / 贴图 / 渲染目标、
 *   renderer.dispose()、renderer.forceContextLoss()、移除画布。
 *   document.hidden 或舞台离屏（IntersectionObserver）时暂停渲染，回来再继续。
 *   降配：?pq-tier=low|high 查询串，否则 ≤700px 或低 GPU 档（WEBGL_debug_renderer_info / 核数 / 内存）
 *   → pixelRatio 1、阴影贴图 1024、粒子减半、云层 1 层。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Campaign = window.PyQuestCampaign;
  var Map = window.PyQuestMap;
  if (!Core || !Campaign || !Map) { console.error("[pyquest] core.js / campaign.js / map.js 未加载"); return; }

  var WORLD = Campaign.WORLD;
  var THREE_URL = "javascripts/vendor/three.min.js";
  var STAGE = { width: 1600, height: 900 };   // GDD §4：舞台逻辑坐标
  var FOV = 35;                                // GDD §6：透视 FOV 35°（决定推拉距离）
  var TILT_DETAIL = 38, TILT_OVERVIEW = 55;    // 俯角：细节 38°、总览 55°
  var PARALLAX_DEG = 3;                        // 指针视差：±3° 偏航 / 俯仰
  var FLY_SECONDS = 1.2;                       // 进图相机飞行时长
  var MAX_PIXEL_RATIO = 1.5;
  var HEIGHT_MIN = -32, HEIGHT_SPAN = 448;     // 高度图 8 位编码：h = r·448 − 32（覆盖海 −24 … 峰 400）
  var SEA_DEPTH = -24;
  var LIGHT_COLOR = [1.0, 0.94, 0.84], HORIZON = 0xbfe0ea, INK = 0x1f1a17;
  var LAYER_NAMES = ["water", "clouds", "particles", "flags", "parallax"];

  // 岛形：与 map.js SVG 大陆同一组轮廓点（两半边海岸线一致；map.js 改轮廓时同步这里）
  var ISLAND = [
    [1280, 150], [1900, 220], [2300, 600], [2380, 1100], [2250, 1600], [2400, 2100], [2300, 2600], [2380, 3100],
    [2150, 3500], [2200, 3900], [1700, 4180], [1100, 4100], [600, 4200], [200, 3800], [150, 3200], [300, 2700],
    [120, 2200], [250, 1700], [100, 1200], [300, 700], [700, 250],
  ];
  // 地区色带（与 map.js 的 REGION_BAND_TOPS 相同）：y 大于上缘属于该地区
  var REGION_BANDS = [["triumph", 140], ["lair", 370], ["spire", 810], ["fort", 1880], ["harbor", 2140], ["crown", 2730], ["forge", 3520], ["camp", 3800]];
  // 地区光色微调（GDD §6：魔导塔偏冷、龙巢偏红、凯旋门金色）：乘在地形基色上
  var REGION_TINTS = {
    camp: [1.08, 0.98, 0.84], forge: [1.06, 0.95, 0.86], crown: [0.97, 0.93, 1.05], harbor: [0.92, 1.0, 1.06],
    fort: [0.9, 0.94, 0.98], spire: [0.86, 1.0, 1.0], lair: [0.78, 0.66, 0.68], triumph: [1.1, 1.04, 0.84],
  };

  // 高度规格以「显示位置」给出（斜俯视下高 h 的表面点出现在其大陆坐标以北 h·cos 俯角 处）：
  // 要显示在 (x, y)、高 h 的地形，实际放在 (x, y + h·C0)，C0 = cos 38°（细节俯角为参考）。
  // 「目标高度」是绝对高度，按轮廓权重与基底混合。
  var C0 = Math.cos(deg(TILT_DETAIL));
  var RIDGES = [ // 线段 (x1,y1)-(x2,y2)（显示位置），半径 r，目标高度 h：脊顶 0.35r 内平，向外降到基底
    { x1: 600, y1: 330, x2: 950, y2: 330, r: 110, h: 300 },     // 北侧山脊西段
    { x1: 1450, y1: 330, x2: 1900, y2: 330, r: 110, h: 300 },   // 北侧山脊东段 = 龙巢北脊（刀脊），东端接凯旋门台地
    { x1: 700, y1: 800, x2: 2000, y2: 800, r: 120, h: 330 },    // 龙巢南脊
    { x1: 2150, y1: 600, x2: 2200, y2: 1900, r: 230, h: 340 },  // 东侧山脊（岛东缘之内）
    { x1: 380, y1: 1920, x2: 1300, y2: 2040, r: 200, h: 260 },  // 要塞山脊
  ];
  var CANYON = { x1: 700, y1: 600, x2: 2000, y2: 600, r: 110, h: 60 };  // 龙巢峡谷底部（两脊之间）
  var TERRACES = [{ x: 1980, y: 260, flat: 110, r: 170, h: 320 }];     // 凯旋门崖顶台地（W16 脚下；显示位置在东北海岸，身后是远景海）
  var BUMPS = [
    { x: 1420, y: 1420, r: 520, h: 400, power: 1.3 },  // 魔导塔孤峰
    { x: 1760, y: 3120, r: 320, h: 150, power: 1 },    // 王城山丘
    { x: 760, y: 2450, r: 420, h: 3, inner: 220 },     // 港口低地（海平面）
  ];
  // 16 个节点脚下的台地高度（GDD §2 地貌：营地 / 工匠镇低地、王城山丘、港口海平面、要塞山脊、
  // 魔导塔山坡、龙巢谷底与北脊南坡、凯旋门台地）：取视线在该显示位置的自然落点高度并整平，
  // 徽章不会悬在崖壁上，台地也不与周围地形打架
  var NODE_HEIGHTS = { w01: 30, w02: 40, w03: 90, w04: 70, w05: 70, w06: 3, w07: 8, w08: 260, w09: 150, w10: 240, w11: 200, w12: 130, w13: 120, w14: 80, w15: 190, w16: 320 };
  var ANCHOR_TOP = 412; // 视线扫描起点（高于最高峰）
  // 河：从东北山中流经港口入海；河床沿弧长从 90 降到 0
  var RIVER_PATH = [[2150, 1150], [1950, 1500], [1600, 1800], [1380, 2050], [1300, 2350], [1100, 2500], [900, 2570], [650, 2620], [400, 2650], [200, 2680]];
  var ROAD_SUBDIV = 4; // 道路：相邻节点间 Catmull-Rom 再细分 4 段

  var threePromise = null;   // 模块级：同一页面只请求一次 three.min.js
  var webglProbe = null;     // null = 未探测；{ ok, isWebGL2, maxTextureSize, vertexUnits, gpu }
  var fieldCache = null;     // 高度图数据（纯数据，跨进图复用）
  var current = null;        // 当前挂载的场景
  var mountToken = 0;        // 异步挂载的过期令牌
  var customFlags = null;    // setFlags 显式指定的旗帜
  var customSmoke = null;    // setSmokePoints 显式指定的炊烟源
  var layerToggles = {};     // setLayer 的跨进图记忆（缺省全开）
  var pinned = [];           // pin() 钉住的 Object3D

  function layerOn(name) { return layerToggles[name] !== false; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function deg(d) { return d * Math.PI / 180; }

  // 固定种子的装饰随机：外观可复现，不消耗玩家档案的 rngState（同 map.js）
  function mulberry32(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) >>> 0;
      var t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var hashSeed = (function () { var r = mulberry32(20261202), i, table = new Float32Array(512); for (i = 0; i < 512; i++) table[i] = r(); return table; })();
  function hash2(ix, iy) { return hashSeed[((ix * 73856093) ^ (iy * 19349663)) & 511]; }
  function noise2(x, y) { // 值噪声（双线性 + smoothstep）
    var ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    return lerp(lerp(hash2(ix, iy), hash2(ix + 1, iy), fx), lerp(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), fx), fy);
  }
  function fbm(x, y) { return noise2(x, y) * 0.65 + noise2(x * 2.1 + 17, y * 2.1 + 9) * 0.35; }

  /* ============================================================
   * 高度图（纯数据）
   * ============================================================ */

  var GRID = { nx: 257, ny: 433, cell: 10 };
  var FIELD_W = GRID.nx * GRID.cell + GRID.cell, FIELD_H = GRID.ny * GRID.cell + GRID.cell; // 纹理 uv 换算：(p + cell/2) / FIELD

  function segmentDistance(px, py, x1, y1, x2, y2) { // 点到线段距离 + 弧长参数 t
    var dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
    var t = len2 ? clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1) : 0;
    var qx = x1 + dx * t - px, qy = y1 + dy * t - py;
    return { d: Math.sqrt(qx * qx + qy * qy), t: t, len: Math.sqrt(len2) };
  }

  function islandDistance(x, y) { // 正 = 岛内（到轮廓的近似距离）
    var inside = false, best = Infinity, i, j;
    for (i = 0, j = ISLAND.length - 1; i < ISLAND.length; j = i++) {
      var a = ISLAND[i], b = ISLAND[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
      best = Math.min(best, segmentDistance(x, y, a[0], a[1], b[0], b[1]).d);
    }
    return inside ? best : -best;
  }

  function baseHeight(x, y) {
    var land = smoothstep(-30, 45, islandDistance(x, y));
    var base = 30 + 80 * smoothstep(0, 1, (4000 - y) / 3700); // 由南向北缓升 30 → 110
    var h = base + (fbm(x * 0.004, y * 0.004) - 0.5) * 2 * 11 + (fbm(x * 0.021 + 3, y * 0.021 + 5) - 0.5) * 2 * 3;
    var i, f, d, w;
    for (i = 0; i < RIDGES.length; i++) { // 显示位置的线段按其高度南移 h·C0
      f = RIDGES[i]; d = segmentDistance(x, y, f.x1, f.y1 + f.h * C0, f.x2, f.y2 + f.h * C0).d;
      w = 1 - smoothstep(f.r * 0.35, f.r, d); h = lerp(h, f.h, w);
    }
    for (i = 0; i < BUMPS.length; i++) {
      f = BUMPS[i]; d = Math.sqrt((x - f.x) * (x - f.x) + (y - f.y - f.h * C0) * (y - f.y - f.h * C0));
      w = 1 - smoothstep(f.inner || 0, f.r, d); if (f.power) w = Math.pow(w, f.power);
      h = lerp(h, f.h, w);
    }
    // 峡谷先于台地：凯旋门台地南侧的陡崖直接落到谷底，台地顶不被峡谷削掉
    f = CANYON; w = 1 - smoothstep(f.r * 0.5, f.r, segmentDistance(x, y, f.x1, f.y1 + f.h * C0, f.x2, f.y2 + f.h * C0).d); h = lerp(h, f.h, w);
    for (i = 0; i < TERRACES.length; i++) {
      f = TERRACES[i]; d = Math.sqrt((x - f.x) * (x - f.x) + (y - f.y - f.h * C0) * (y - f.y - f.h * C0));
      w = 1 - smoothstep(f.flat, f.r, d); h = lerp(h, f.h, w);
    }
    // 节点台地：显示位置的视线落点是一块平地（50 单位内平，110 单位外归基底）
    for (i = 0; i < PADS.length; i++) {
      f = PADS[i]; d = Math.sqrt((x - f.x) * (x - f.x) + (y - f.y) * (y - f.y));
      w = 1 - smoothstep(50, 110, d); h = lerp(h, f.h, w);
    }
    return lerp(SEA_DEPTH, h, land);
  }
  // 节点台地（大陆坐标 = 节点显示位置南移 h·C0）
  var PADS = Campaign.LEVELS.map(function (level) { var h = NODE_HEIGHTS[level.id]; return { id: level.id, x: level.coordinate[0], y: level.coordinate[1] + h * C0, h: h }; });

  // Catmull-Rom 过 16 个节点：相邻节点间细分 ROAD_SUBDIV 段（道路整平与着色共用同一组点）
  function roadPoints() {
    var pts = [], levels = Campaign.LEVELS, i, k;
    for (i = 0; i < levels.length - 1; i++) {
      var p0 = levels[Math.max(0, i - 1)].coordinate, p1 = levels[i].coordinate, p2 = levels[i + 1].coordinate, p3 = levels[Math.min(levels.length - 1, i + 2)].coordinate;
      for (k = 0; k < ROAD_SUBDIV; k++) {
        var t = k / ROAD_SUBDIV, t2 = t * t, t3 = t2 * t;
        pts.push([
          0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
          0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
        ]);
      }
    }
    pts.push(levels[levels.length - 1].coordinate.slice());
    return pts;
  }

  function polylineQuery(pts, x, y) { // 最近距离 + 弧长参数（0..1）
    var best = Infinity, bestLen = 0, acc = 0, i, q;
    for (i = 0; i < pts.length - 1; i++) {
      q = segmentDistance(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
      if (q.d < best) { best = q.d; bestLen = acc + q.t * q.len; }
      acc += q.len;
    }
    return { d: best, t: acc ? bestLen / acc : 0 };
  }

  function buildField() {
    var nx = GRID.nx, ny = GRID.ny, cell = GRID.cell, n = nx * ny;
    var height = new Float32Array(n), ao = new Float32Array(n), river = new Float32Array(n), coast = new Float32Array(n), normal = new Float32Array(n * 3), region = new Uint8Array(n);
    var i, j, k, x, y;
    // 先登记带高度数组的半成品：下面的视线锚点求解要通过 heightAt 读到正在构建的高度
    fieldCache = { nx: nx, ny: ny, cell: cell, height: height, ao: ao, river: river, coast: coast, normal: normal, region: region };
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) height[j * nx + i] = baseHeight(i * cell, j * cell);

    // 河：显示位置的折线按河床高度南移；河床沿弧长下降，26 单位内为河、70 单位外为岸
    var riverSurface = RIVER_PATH.map(function (p, idx) { var bed = 90 * (1 - Math.pow(idx / (RIVER_PATH.length - 1), 0.8)); return [p[0], p[1] + bed * C0]; });
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      k = j * nx + i; x = i * cell; y = j * cell;
      var q = polylineQuery(riverSurface, x, y);
      if (q.d < 70) {
        var bed = 90 * (1 - Math.pow(q.t, 0.8));
        var w = 1 - smoothstep(26, 70, q.d);
        height[k] = lerp(height[k], Math.min(height[k], bed), w);
        river[k] = 1 - smoothstep(18, 30, q.d);
      }
    }
    // 道路：沿显示位置的折线取视线锚点（地表上的真实落点），沿线高度做宽窗平滑后在落点附近整平；
    // 节点 70 单位内不整平（台地保持原高）
    var road = roadPoints(), roadH = road.map(function (p) { return anchorHeightAt(p[0], p[1], C0); });
    var roadSurface = road.map(function (p, idx) { return [p[0], p[1] + roadH[idx] * C0]; });
    for (var pass = 0; pass < 3; pass++) roadH = roadH.map(function (_, idx) { var s = 0, c = 0; for (var m = -3; m <= 3; m++) { var q2 = idx + m; if (roadH[q2] !== undefined) { s += roadH[q2]; c++; } } return s / c; });
    for (k = 0; k < n; k++) {
      x = (k % nx) * cell; y = Math.floor(k / nx) * cell;
      var rq = polylineQuery(roadSurface, x, y);
      if (rq.d < 45 && !nearNode(x, y, 70)) {
        var fidx = rq.t * (road.length - 1), i0 = Math.floor(fidx), i1 = Math.min(road.length - 1, i0 + 1);
        var target = lerp(roadH[i0], roadH[i1], fidx - i0);
        height[k] = lerp(height[k], target, (1 - smoothstep(14, 45, rq.d)) * 0.5);
      }
    }
    // 法线（中央差分，未拉伸的大陆坐标空间）
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      k = j * nx + i;
      var hx = (height[j * nx + Math.min(nx - 1, i + 1)] - height[j * nx + Math.max(0, i - 1)]) / (2 * cell);
      var hy = (height[Math.min(ny - 1, j + 1) * nx + i] - height[Math.max(0, j - 1) * nx + i]) / (2 * cell);
      var inv = 1 / Math.sqrt(hx * hx + hy * hy + 1);
      normal[k * 3] = -hx * inv; normal[k * 3 + 1] = inv; normal[k * 3 + 2] = -hy * inv;
    }
    // 烘焙 AO：8 个方向各 8 步（180 单位）的地平线角 + 曲率（凹处更暗）
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      k = j * nx + i; var h0 = height[k], sum = 0;
      for (var d = 0; d < 8; d++) {
        var horizon = 0;
        for (var s = 1; s <= 8; s++) {
          var sx = i + dirs[d][0] * s * 2.25, sy = j + dirs[d][1] * s * 2.25;
          var ii = clamp(Math.round(sx), 0, nx - 1), jj = clamp(Math.round(sy), 0, ny - 1);
          horizon = Math.max(horizon, (height[jj * nx + ii] - h0) / (s * 22.5));
        }
        sum += 1 - clamp(horizon * 1.2, 0, 1);
      }
      var aoV = sum / 8;
      var lap = (height[j * nx + Math.min(nx - 1, i + 1)] + height[j * nx + Math.max(0, i - 1)] + height[Math.min(ny - 1, j + 1) * nx + i] + height[Math.max(0, j - 1) * nx + i] - 4 * h0) / cell;
      aoV = clamp(0.4 + 0.6 * aoV - 0.08 * clamp(lap, 0, 3), 0.35, 1);
      ao[k] = h0 < SEA_DEPTH + 2 ? 1 : aoV;
    }
    // 海岸有符号距离（陆地正、海负，单位；3-4 chamfer 两遍）
    var dist = new Float32Array(n);
    for (k = 0; k < n; k++) dist[k] = height[k] > 0 ? 1e9 : 0;
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      k = j * nx + i; if (dist[k] === 0) continue;
      var m = dist[k];
      if (i > 0) m = Math.min(m, dist[k - 1] + 3); if (j > 0) m = Math.min(m, dist[k - nx] + 3);
      if (i > 0 && j > 0) m = Math.min(m, dist[k - nx - 1] + 4); if (i < nx - 1 && j > 0) m = Math.min(m, dist[k - nx + 1] + 4);
      dist[k] = m;
    }
    for (j = ny - 1; j >= 0; j--) for (i = nx - 1; i >= 0; i--) {
      k = j * nx + i; if (dist[k] === 0) continue;
      var m2 = dist[k];
      if (i < nx - 1) m2 = Math.min(m2, dist[k + 1] + 3); if (j < ny - 1) m2 = Math.min(m2, dist[k + nx] + 3);
      if (i < nx - 1 && j < ny - 1) m2 = Math.min(m2, dist[k + nx + 1] + 4); if (i > 0 && j < ny - 1) m2 = Math.min(m2, dist[k + nx - 1] + 4);
      dist[k] = m2;
    }
    // 海一侧：从海岸线向外数（对海格做同样的距离变换）
    var sea = new Float32Array(n);
    for (k = 0; k < n; k++) sea[k] = height[k] > 0 ? 0 : 1e9;
    for (j = 1; j < ny; j++) for (i = 1; i < nx; i++) { k = j * nx + i; if (sea[k] === 0) continue; var m3 = sea[k]; m3 = Math.min(m3, sea[k - 1] + 3, sea[k - nx] + 3, sea[k - nx - 1] + 4); if (i < nx - 1) m3 = Math.min(m3, sea[k - nx + 1] + 4); sea[k] = m3; }
    for (j = ny - 2; j >= 0; j--) for (i = nx - 2; i >= 0; i--) { k = j * nx + i; if (sea[k] === 0) continue; var m4 = sea[k]; m4 = Math.min(m4, sea[k + 1] + 3, sea[k + nx] + 3, sea[k + nx + 1] + 4); if (i > 0) m4 = Math.min(m4, sea[k + nx - 1] + 4); sea[k] = m4; }
    for (k = 0; k < n; k++) coast[k] = clamp((height[k] > 0 ? dist[k] : -sea[k]) / 3 * cell, -120, 120);
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      y = j * cell; var id = 0;
      for (var b = REGION_BANDS.length - 1; b >= 0; b--) if (y >= REGION_BANDS[b][1]) { id = b; break; }
      region[j * nx + i] = id;
    }
    // 两张 RGBA8 DataTexture 的字节：R 高度 / G AO / B 河 / A 海岸距离；RGB 法线 / A 地区
    var fieldBytes = new Uint8Array(n * 4), normalBytes = new Uint8Array(n * 4), total = 0;
    for (k = 0; k < n; k++) {
      fieldBytes[k * 4] = Math.round(clamp((height[k] - HEIGHT_MIN) / HEIGHT_SPAN, 0, 1) * 255);
      fieldBytes[k * 4 + 1] = Math.round(ao[k] * 255);
      fieldBytes[k * 4 + 2] = Math.round(river[k] * 255);
      fieldBytes[k * 4 + 3] = Math.round((coast[k] / 120 + 1) / 2 * 255);
      normalBytes[k * 4] = Math.round((normal[k * 3] * 0.5 + 0.5) * 255);
      normalBytes[k * 4 + 1] = Math.round((normal[k * 3 + 1] * 0.5 + 0.5) * 255);
      normalBytes[k * 4 + 2] = Math.round((normal[k * 3 + 2] * 0.5 + 0.5) * 255);
      normalBytes[k * 4 + 3] = region[k];
      total += height[k];
    }
    fieldCache.fieldBytes = fieldBytes; fieldCache.normalBytes = normalBytes; fieldCache.road = road; fieldCache.meanHeight = total / n;
    return fieldCache;
  }

  function field() { if (!fieldCache) fieldCache = buildField(); return fieldCache; } // 构建中途登记的半成品也可读（heightAt 供锚点求解用）

  // 离任一节点台地（大陆坐标）是否近于 r
  function nearNode(x, y, r) {
    for (var i = 0; i < PADS.length; i++) { var p = PADS[i]; if (Math.abs(p.x - x) < r && Math.abs(p.y - y) < r && Math.sqrt((p.x - x) * (p.x - x) + (p.y - y) * (p.y - y)) < r) return true; }
    return false;
  }

  // 高度图双线性采样（大陆坐标）；画布之外一律是海
  function heightAt(wx, wy) {
    var f = field(), gx = wx / f.cell, gy = wy / f.cell;
    if (gx < 0 || gy < 0 || gx > f.nx - 1 || gy > f.ny - 1) return SEA_DEPTH;
    var i = Math.min(f.nx - 2, Math.floor(gx)), j = Math.min(f.ny - 2, Math.floor(gy)), fx = gx - i, fy = gy - j, h = f.height, k = j * f.nx + i;
    return lerp(lerp(h[k], h[k + 1], fx), lerp(h[k + f.nx], h[k + f.nx + 1], fx), fy);
  }

  // 「出现在大陆坐标 (wx, wy) 处」的地表点高度：沿视线从最高处向下扫描，射线第一次钻进地表的高度
  // 即相机面向的地表点（崖壁前缘也稳，不会像定点迭代那样在陡坡上来回跳）；两段间二分求精
  function anchorHeightAt(wx, wy, cosTilt) {
    var step = 4, prev = ANCHOR_TOP, h;
    for (var i = 1; i * step <= ANCHOR_TOP; i++) {
      h = ANCHOR_TOP - i * step;
      if (heightAt(wx, wy + h * cosTilt) >= h) {
        var lo = h, hi = prev;
        for (var b = 0; b < 7; b++) { var mid = (lo + hi) / 2; if (heightAt(wx, wy + mid * cosTilt) >= mid) lo = mid; else hi = mid; }
        return (lo + hi) / 2;
      }
      prev = h;
    }
    return 0; // 视线落在海面
  }
  function anchorAtTilt(wx, wy, tiltDeg) {
    var cos = Math.cos(deg(tiltDeg)), h = anchorHeightAt(wx, wy, cos);
    return { x: wx, y: h, z: (wy + h * cos) / Math.sin(deg(tiltDeg)) };
  }
  function currentTilt() { return current ? current.tilt : TILT_DETAIL; }

  function tiltForScale(scale, overviewScale) {
    var t = clamp((1 - scale) / Math.max(1e-6, 1 - overviewScale), 0, 1);
    return TILT_DETAIL + (TILT_OVERVIEW - TILT_DETAIL) * t;
  }

  /* ---------- WebGL 探测：先于下载 three，省掉无 WebGL 用户的 600 KB ---------- */

  function probeWebGL() {
    if (webglProbe) return webglProbe.ok;
    var probe = { ok: false, isWebGL2: false, maxTextureSize: 0, vertexUnits: 0, gpu: "unknown" };
    try {
      var canvas = document.createElement("canvas");
      var gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
      if (gl) {
        probe.ok = true;
        probe.isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
        probe.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
        probe.vertexUnits = gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) || 0;
        try {
          var ext = gl.getExtension("WEBGL_debug_renderer_info");
          var name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "") : "";
          if (/swiftshader|software|llvmpipe|softpipe|basic render/i.test(name)) probe.gpu = "low";
          else if (/^intel/i.test(name) && !/arc|iris xe/i.test(name)) probe.gpu = "low"; // 集成 HD/UHD 核显
          else if (/nvidia|geforce|rtx|radeon|apple m|adreno|mali|powervr/i.test(name)) probe.gpu = "high";
        } catch (error) { /* 拿不到显卡名就走核数 / 内存的启发式 */ }
        var lose = gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext(); // 探测用的上下文立刻归还，不占浏览器的上下文配额
      }
    } catch (error) { /* getContext 抛错等价于不可用 */ }
    if (probe.ok && probe.vertexUnits < 2) probe.ok = false; // 顶点着色器不能采样高度图就无法位移地形
    webglProbe = probe;
    return probe.ok;
  }

  // 降配档：查询串 > 窄窗（≤700px）> GPU / 核数 / 内存启发式
  function detectTier() {
    var q = /[?&]pq-tier=(low|high)\b/.exec(window.location.search || "");
    if (q) return { name: q[1], source: "query" };
    var narrow = window.innerWidth <= (Core.NARROW_MAX || 700);
    var cores = navigator.hardwareConcurrency || 8, memory = navigator.deviceMemory || 8;
    if (narrow || webglProbe.gpu === "low" || cores <= 4 || memory <= 4) return { name: "low", source: "heuristic" };
    return { name: "high", source: "heuristic" };
  }

  /* ---------- 懒加载唯一的 three.min.js ---------- */

  function loadThree() {
    if (threePromise) return threePromise;
    threePromise = new Promise(function (resolve, reject) {
      if (window.THREE && window.THREE.WebGLRenderer) { resolve(window.THREE); return; }
      var root = Core.siteRoot || "";
      if (!root) { reject(new Error("PyQuestCore.siteRoot 为空")); return; }
      var script = document.createElement("script");
      script.src = root + THREE_URL;
      script.onload = function () {
        script.remove();
        if (window.THREE && window.THREE.WebGLRenderer) resolve(window.THREE);
        else { threePromise = null; reject(new Error("three.min.js 没有暴露 THREE.WebGLRenderer")); }
      };
      script.onerror = function () { script.remove(); threePromise = null; reject(new Error("three.min.js 加载失败")); };
      document.head.appendChild(script);
    });
    return threePromise;
  }

  /* ---------- 释放 ---------- */

  function disposeTexture(texture) { if (texture) texture.dispose(); }

  // 递归释放：几何体 / 材质 / 贴图各 dispose 一次（共享对象用 Set 去重）；keep 里的贴图仍被树外对象共用，跳过
  function disposeTree(root, keep) {
    var geometries = new Set(), materials = new Set(), textures = new Set();
    function textureOf(material) {
      if (material.map) textures.add(material.map);
      if (material.uniforms) Object.keys(material.uniforms).forEach(function (key) { var v = material.uniforms[key].value; if (v && v.isTexture) textures.add(v); });
    }
    root.traverse(function (node) {
      if (node.geometry && !node.isSprite) geometries.add(node.geometry);
      var mat = node.material;
      if (node.customDepthMaterial) { materials.add(node.customDepthMaterial); textureOf(node.customDepthMaterial); }
      if (!mat) return;
      (Array.isArray(mat) ? mat : [mat]).forEach(function (m) { materials.add(m); textureOf(m); });
    });
    geometries.forEach(function (g) { g.dispose(); });
    materials.forEach(function (m) { m.dispose(); });
    textures.forEach(function (t) { if (!keep || !keep.has(t)) t.dispose(); });
  }

  /* ---------- GLSL 公共片段 ---------- */

  var GLSL_NOISE = [
    "float pqHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
    "float pqNoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);",
    "  return mix(mix(pqHash(i), pqHash(i + vec2(1.0, 0.0)), f.x), mix(pqHash(i + vec2(0.0, 1.0)), pqHash(i + vec2(1.0, 1.0)), f.x), f.y); }",
  ].join("\n");
  var FIELD_UV = "(pqMap + " + (GRID.cell / 2).toFixed(1) + ") / vec2(" + FIELD_W.toFixed(1) + ", " + FIELD_H.toFixed(1) + ")";
  var DECODE_HEIGHT = ".r * " + HEIGHT_SPAN.toFixed(1) + " - " + (-HEIGHT_MIN).toFixed(1);
  // project_vertex 替换（实例化道具）：实例平移的 z 按 1/sinθ 拉伸，实例自身形状不变
  var GLSL_INSTANCED_PROJECT = [
    "vec4 mvPosition = vec4( transformed, 1.0 );",
    "#ifdef USE_INSTANCING",
    "  mat4 pqIm = instanceMatrix; pqIm[3].z *= uKz; mvPosition = pqIm * mvPosition;",
    "#endif",
    "mvPosition = modelViewMatrix * mvPosition;",
    "gl_Position = projectionMatrix * mvPosition;",
  ].join("\n");
  // 地形位移（顶点着色器）：position.xy 是网格参数 -1..1；高度 / 法线 / AO 采样自高度图纹理
  var GLSL_DISPLACE = [
    "vec2 pqMap = uRect.xy + (position.xy + 1.0) * 0.5 * uRect.zw;",
    "vec4 pqField = texture2D(uField, " + FIELD_UV + ");",
    "float pqH = pqField" + DECODE_HEIGHT + ";",
    "vec3 transformed = vec3(pqMap.x, pqH, pqMap.y * uKz);",
  ].join("\n");

  var TERRAIN_VERT = [
    "#include <common>",
    "#include <fog_pars_vertex>",
    "#include <shadowmap_pars_vertex>",
    "uniform sampler2D uField; uniform sampler2D uNormalTex;",
    "uniform vec4 uRect; uniform float uKz;",
    "uniform vec2 uRoad[" + (16 * ROAD_SUBDIV - ROAD_SUBDIV + 1) + "];",
    "uniform vec3 uTints[8];",
    "varying vec3 vWorld; varying vec3 vNormal; varying vec4 vField; varying vec3 vTint; varying vec2 vRoad;",
    "void main() {",
    GLSL_DISPLACE,
    "  vec3 pqN = texture2D(uNormalTex, " + FIELD_UV + ").xyz * 2.0 - 1.0;",
    "  vNormal = normalize(vec3(pqN.x, pqN.y, pqN.z / uKz));",
    "  vWorld = transformed; vField = pqField;",
    "  float region = floor(texture2D(uNormalTex, " + FIELD_UV + ").a * 255.0 + 0.5);",
    "  int ri = int(clamp(region, 0.0, 7.0) + 0.5); vTint = uTints[ri];",
    "  float best = 1e9; float bestLen = 0.0; float acc = 0.0;",
    "  for (int i = 0; i < " + (16 * ROAD_SUBDIV - ROAD_SUBDIV) + "; i++) {",
    "    vec2 a = uRoad[i]; vec2 ab = uRoad[i + 1] - a; float len = length(ab);",
    "    float tt = clamp(dot(pqMap - a, ab) / max(len * len, 1e-6), 0.0, 1.0);",
    "    float d = length(pqMap - (a + ab * tt));",
    "    if (d < best) { best = d; bestLen = acc + tt * len; } acc += len;",
    "  }",
    "  vRoad = vec2(best, acc > 0.0 ? bestLen / acc : 0.0);",
    "  vec4 worldPosition = vec4(transformed, 1.0);",
    "  vec3 transformedNormal = (viewMatrix * vec4(vNormal, 0.0)).xyz;",
    "  vec4 mvPosition = viewMatrix * worldPosition;",
    "  gl_Position = projectionMatrix * mvPosition;",
    "  #include <shadowmap_vertex>",
    "  #include <fog_vertex>",
    "}",
  ].join("\n");

  var TERRAIN_FRAG = [
    "uniform bool receiveShadow;",
    "#include <common>",
    "#include <packing>",
    "#include <fog_pars_fragment>",
    "#include <shadowmap_pars_fragment>",
    "#include <shadowmask_pars_fragment>",
    GLSL_NOISE,
    "uniform vec3 uLightDir; uniform vec3 uLightColor; uniform float uTime; uniform float uKz;",
    "varying vec3 vWorld; varying vec3 vNormal; varying vec4 vField; varying vec3 vTint; varying vec2 vRoad;",
    "void main() {",
    "  vec3 N = normalize(vNormal);",
    "  vec2 pqMap = vec2(vWorld.x, vWorld.z / uKz);",
    "  float h = vWorld.y; float slope = 1.0 - N.y;",
    "  float n1 = pqNoise(pqMap * 0.012); float n2 = pqNoise(pqMap * 0.0035 + 7.0); float clump = pqNoise(pqMap * 0.045 + 3.0);",
    "  vec3 color = mix(vec3(0.37, 0.64, 0.20), vec3(0.62, 0.84, 0.35), smoothstep(0.35, 0.65, n1));",   // 草地亮 / 中
    "  color = mix(color, vec3(0.72, 0.88, 0.42), step(0.64, clump) * 0.55);",                         // 硬边浅色草丛
    "  color = mix(color, vec3(0.25, 0.49, 0.15), smoothstep(0.55, 0.75, n2) * 0.7);",                 // 深林斑块
    "  color = mix(color, vec3(0.90, 0.81, 0.56), 1.0 - smoothstep(3.0, 9.0, h));",       // 沙滩
    "  color = mix(color, vec3(0.54, 0.56, 0.60), smoothstep(0.30, 0.46, slope));",       // 岩
    "  color = mix(color, vec3(0.63, 0.41, 0.24), smoothstep(0.42, 0.6, slope) * (1.0 - smoothstep(270.0, 320.0, h)));", // 悬崖立面
    "  color = mix(color, vec3(0.96, 0.97, 0.98), smoothstep(335.0, 355.0, h) * (1.0 - smoothstep(0.35, 0.5, slope)));", // 雪
    "  color *= vTint;",                                                                     // 地区光色微调
    // 道路：土黄路面 + 深色路缘 + 橙色脚印点串
    "  float road = 1.0 - smoothstep(15.0, 26.0, vRoad.x);",
    "  color = mix(color, vec3(0.85, 0.70, 0.42), road);",
    "  color *= 1.0 - 0.28 * smoothstep(24.0, 28.0, vRoad.x) * (1.0 - smoothstep(30.0, 36.0, vRoad.x));",
    "  float dots = step(0.62, fract(vRoad.y * 110.0)) * (1.0 - smoothstep(0.0, 9.0, vRoad.x));",
    "  color = mix(color, vec3(0.88, 0.48, 0.18), dots * 0.85 * road);",
    // 河：青蓝 + 流动高光 + 深色河岸
    "  float riverMask = vField.b;",
    "  float flow = sin(pqMap.y * 0.05 + pqMap.x * 0.02 - uTime * 1.6) * sin(pqMap.x * 0.03 - pqMap.y * 0.02 + uTime * 1.1);",
    "  vec3 riverColor = vec3(0.23, 0.65, 0.72) + smoothstep(0.3, 1.0, flow) * 0.10;",
    "  color = mix(color, riverColor, riverMask);",
    "  color *= 1.0 - 0.35 * smoothstep(0.05, 0.3, riverMask) * (1.0 - smoothstep(0.3, 0.6, riverMask));",
    // 海岸墨线（陆地一侧 0–3.5 单位）
    "  color *= 1.0 - 0.55 * (1.0 - smoothstep(0.6, 3.5, h));",
    // 3 段卡通光照：暖色平行光；阴影面偏冷
    "  float ndl = dot(N, uLightDir);",
    "  vec3 lit = color * uLightColor;",
    "  vec3 mid = color * mix(uLightColor, vec3(0.80, 0.87, 0.98), 0.35) * 0.84;",
    "  vec3 dark = color * vec3(0.78, 0.85, 0.97) * 0.66;",
    "  vec3 shade = mix(dark, mid, smoothstep(0.10, 0.16, ndl));",
    "  shade = mix(shade, lit, smoothstep(0.58, 0.64, ndl));",
    "  float shadowMask = getShadowMask();",
    "  shade = mix(shade * vec3(0.84, 0.87, 0.94), shade, shadowMask);",
    "  shade *= mix(0.64, 1.0, vField.g);",                                                  // 烘焙 AO
    "  float cloud = pqNoise(pqMap * 0.0016 + vec2(uTime * 0.012, uTime * 0.004));",         // 云影
    "  shade *= 1.0 - 0.14 * smoothstep(0.55, 0.78, cloud);",
    "  vec3 viewDir = normalize(cameraPosition - vWorld);",
    "  shade *= 1.0 - 0.22 * (1.0 - smoothstep(0.05, 0.35, dot(N, viewDir)));",              // 掠射角压暗（描边感）
    "  gl_FragColor = vec4(shade, 1.0);",
    "  #include <fog_fragment>",
    "}",
  ].join("\n");

  var SEA_VERT = [
    "#include <common>",
    "#include <fog_pars_vertex>",
    "uniform vec4 uRect; uniform float uKz;",
    "varying vec2 vMap;",
    "void main() {",
    "  vec2 pqMap = uRect.xy + (position.xy + 1.0) * 0.5 * uRect.zw;",
    "  vMap = pqMap;",
    "  vec4 mvPosition = viewMatrix * vec4(pqMap.x, -0.3, pqMap.y * uKz, 1.0);",
    "  gl_Position = projectionMatrix * mvPosition;",
    "  #include <fog_vertex>",
    "}",
  ].join("\n");
  var SEA_FRAG = [
    "#include <common>",
    "#include <fog_pars_fragment>",
    "uniform sampler2D uField; uniform float uTime;",
    "varying vec2 vMap;",
    GLSL_NOISE,
    "void main() {",
    "  vec4 f = texture2D(uField, (vMap + " + (GRID.cell / 2).toFixed(1) + ") / vec2(" + FIELD_W.toFixed(1) + ", " + FIELD_H.toFixed(1) + "));",
    "  float terrainH = f" + DECODE_HEIGHT + ";",
    "  float coastDist = (f.a * 2.0 - 1.0) * 120.0;",
    "  float depth = max(0.0, -terrainH);",
    "  vec3 color = mix(vec3(0.49, 0.78, 0.89), vec3(0.25, 0.56, 0.72), smoothstep(2.0, 22.0, depth));", // 浅滩 → 深海
    "  float w = sin(vMap.x * 0.045 + uTime * 0.8) * sin(vMap.y * 0.035 - uTime * 0.6) * 0.5 + sin((vMap.x * 0.6 - vMap.y) * 0.02 + uTime * 1.1) * 0.5;",
    "  color += w * 0.03;",
    "  float sparkle = smoothstep(0.80, 0.95, sin(vMap.x * 0.09 + uTime * 1.6) * sin(vMap.y * 0.08 - uTime * 1.3) * 0.5 + 0.5) * smoothstep(0.35, 0.75, pqNoise(vMap * 0.02 + uTime * 0.05));",
    "  color += sparkle * 0.07;",
    // 岸边泡沫：海一侧 0 … edge 的白带（随时间呼吸）+ 更外侧一道细线
    "  float seaDist = -coastDist;",
    "  float edge = 16.0 + 6.0 * sin(uTime * 1.3 + vMap.x * 0.01 + vMap.y * 0.013);",
    "  float foam = (1.0 - smoothstep(edge - 9.0, edge, seaDist)) * step(0.0, seaDist);",
    "  float line2 = 1.0 - smoothstep(1.5, 3.5, abs(seaDist - (edge + 20.0 + 5.0 * sin(uTime * 0.9 + vMap.x * 0.007))));",
    "  color = mix(color, vec3(0.92, 0.97, 0.98), max(foam, line2 * 0.7) * 0.85);",
    "  color *= 1.0 - 0.25 * (1.0 - smoothstep(0.0, 3.0, depth));",  // 岸线暗边
    "  gl_FragColor = vec4(color, 1.0);",
    "  #include <fog_fragment>",
    "}",
  ].join("\n");

  // 接触阴影 / 旗帜：按节点大陆坐标在顶点着色器里解出「投影对齐」的地表锚点
  // （与 anchorHeightAt 同一算法：沿视线自高向低扫描，首次钻进地表处为相机面向的落点，再二分求精）
  var GLSL_ANCHOR = [
    "attribute vec2 aNode;",
    "uniform sampler2D uField; uniform float uKz; uniform float uCosTilt;",
    "float pqTerrainH(vec2 m) { return texture2D(uField, (m + " + (GRID.cell / 2).toFixed(1) + ") / vec2(" + FIELD_W.toFixed(1) + ", " + FIELD_H.toFixed(1) + "))" + DECODE_HEIGHT + "; }",
    "vec3 pqAnchor(vec2 node) {",
    "  float prev = 416.0; float h = 0.0;",
    "  for (int i = 1; i <= 52; i++) {",
    "    float hh = 416.0 - float(i) * 8.0;",
    "    if (pqTerrainH(node + vec2(0.0, hh * uCosTilt)) >= hh) {",
    "      float lo = hh; float hi = prev;",
    "      for (int b = 0; b < 5; b++) { float mid = (lo + hi) * 0.5; if (pqTerrainH(node + vec2(0.0, mid * uCosTilt)) >= mid) lo = mid; else hi = mid; }",
    "      h = (lo + hi) * 0.5; break;",
    "    }",
    "    prev = hh;",
    "  }",
    "  vec2 m = node + vec2(0.0, h * uCosTilt);",
    "  return vec3(m.x, h, m.y * uKz);",
    "}",
  ].join("\n");
  var CONTACT_VERT = [
    GLSL_ANCHOR,
    "varying vec2 vUv;",
    "void main() { vUv = uv; vec3 c = pqAnchor(aNode) + vec3(0.0, 0.8, 0.0);",
    "  gl_Position = projectionMatrix * viewMatrix * vec4(c + vec3(position.x * 36.0, 0.0, position.y * 27.0 * uKz), 1.0); }",
  ].join("\n");
  var CONTACT_FRAG = "varying vec2 vUv; void main() { float d = length(vUv * 2.0 - 1.0); gl_FragColor = vec4(0.12, 0.10, 0.09, (1.0 - smoothstep(0.3, 1.0, d)) * 0.42); }";

  var FLAG_VERT = [
    GLSL_ANCHOR,
    "attribute vec3 aColor; attribute float aPhase;",
    "uniform float uTime;",
    "varying vec3 vColor; varying float vShade;",
    "void main() {",
    "  vec3 c = pqAnchor(aNode);",
    "  vec3 p = position;",
    "  float u = clamp(p.x / 44.0, 0.0, 1.0);",
    "  p.y += sin(u * 6.0 - uTime * 5.0 + aPhase) * 3.0 * u;",
    "  p.x -= (1.0 - cos(u * 6.0 - uTime * 5.0 + aPhase)) * 1.5 * u;",
    "  vColor = aColor; vShade = 0.86 + 0.14 * cos(u * 6.0 - uTime * 5.0 + aPhase);",
    "  gl_Position = projectionMatrix * viewMatrix * vec4(c + vec3(p.x, p.y, p.z * uKz), 1.0);",
    "}",
  ].join("\n");
  var FLAG_FRAG = "varying vec3 vColor; varying float vShade; void main() { gl_FragColor = vec4(vColor * vShade, 1.0); }";

  var CLOUD_VERT = [
    "attribute vec2 aCenter; attribute vec2 aSize; attribute vec2 aDrift;",
    "uniform float uTime; uniform float uKz; uniform vec4 uRect;",
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = uv;",
    "  float span = uRect.z + 600.0;",
    "  float x = uRect.x - 300.0 + mod(aCenter.x + aDrift.x * uTime - uRect.x + 300.0 + span, span);",
    "  vec3 c = vec3(x, 330.0 + aCenter.y * 0.15, aCenter.y * uKz);",
    "  gl_Position = projectionMatrix * viewMatrix * vec4(c + vec3(position.x * aSize.x, 0.0, position.y * aSize.y * uKz), 1.0);",
    "}",
  ].join("\n");
  var CLOUD_FRAG = [
    "varying vec2 vUv; uniform float uAlpha;",
    "void main() { vec2 p = vUv * 2.0 - 1.0;",
    "  float a = 0.0;",
    "  a = max(a, 1.0 - smoothstep(0.35, 1.0, length((p - vec2(0.0, 0.1)) / vec2(0.62, 0.5))));",
    "  a = max(a, 1.0 - smoothstep(0.35, 1.0, length((p - vec2(-0.45, 0.15)) / vec2(0.35, 0.36))));",
    "  a = max(a, 1.0 - smoothstep(0.35, 1.0, length((p - vec2(0.45, 0.12)) / vec2(0.35, 0.34))));",
    "  a = max(a, 1.0 - smoothstep(0.35, 1.0, length((p - vec2(-0.1, -0.25)) / vec2(0.4, 0.32))));",
    "  gl_FragColor = vec4(1.0, 1.0, 1.0, a * uAlpha);",
    "}",
  ].join("\n");

  // 描边后处理：法线缓冲 Sobel → 墨线；同一通道顺带画暗角
  var INK_VERT = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
  var INK_FRAG = [
    "uniform sampler2D tInk; uniform vec2 uTexel; uniform float uInkOn;",
    "varying vec2 vUv;",
    "vec3 n(vec2 o) { return texture2D(tInk, vUv + o * uTexel).rgb * 2.0 - 1.0; }",
    "void main() {",
    "  vec3 l = n(vec2(-1.0, 0.0)), r = n(vec2(1.0, 0.0)), u = n(vec2(0.0, -1.0)), d = n(vec2(0.0, 1.0));",
    "  float edge = max(length(r - l), length(d - u));",
    "  float ink = smoothstep(0.28, 0.65, edge) * uInkOn * 0.85;",
    "  vec2 q = vUv * 2.0 - 1.0;",
    "  float vignette = smoothstep(0.75, 1.9, length(q * vec2(0.85, 1.0))) * 0.26;",
    "  gl_FragColor = vec4(0.12, 0.10, 0.09, max(ink, vignette));",
    "}",
  ].join("\n");

  /* ============================================================
   * 场景
   * ============================================================ */

  function Scene(game, section, THREE, probe, tier) {
    this.game = game;
    this.section = section;
    this.THREE = THREE;
    this.probe = probe;
    this.tier = tier;
    this.destroyed = false;
    this.paused = false;
    this.inView = true;
    this.raf = 0;
    this.frames = 0;
    this.time = 0;
    this.lastTime = 0;
    this.fps = 0;
    this.fpsTime = 0;
    this.fpsFrames = 0;
    this.view = null;
    this.width = 0;
    this.height = 0;
    this.tilt = TILT_OVERVIEW;      // 进图先从总览俯角开始，再飞到细节俯角
    this.flyTime = 0;               // 进图飞行计时（< FLY_SECONDS 为飞行中）
    this.flying = true;
    this.parallax = { yaw: 0, pitch: 0, tYaw: 0, tPitch: 0 };
    this.layers = {};
    this.drawCalls = 0;
    this.textureBytes = 0;
    this.onLoop = this.loop.bind(this);
    this.onVisibility = this.updateRunning.bind(this);
    this.onPointerMove = this.pointerMove.bind(this);
    this.onPointerLeave = this.pointerLeave.bind(this);
    this.onContextLost = this.contextLost.bind(this);
    // 多个材质共享的每帧 uniform
    this.shared = { uKz: { value: 1 }, uCosTilt: { value: Math.cos(deg(TILT_OVERVIEW)) }, uTime: { value: 0 }, uRect: { value: new THREE.Vector4(0, 0, 1, 1) } };
  }

  Scene.prototype.mount = function () {
    var self = this, THREE = this.THREE, section = this.section, low = this.tier.name === "low";
    var viewport = section.querySelector(".pq-map__viewport");
    var data = field();

    var canvas = document.createElement("canvas");
    canvas.className = "pq-map__canvas";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "奇幻大陆三维渲染：起伏的地形、卡通光影、云影与水面");
    viewport.insertBefore(canvas, viewport.firstChild);
    this.canvas = canvas;

    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: !low, alpha: false, powerPreference: "low-power" });
    } catch (error) {
      canvas.remove(); // 探测通过但真正建上下文仍可能失败（配额耗尽等）：不留孤儿画布
      throw error;
    }
    this.pixelRatio = low ? 1 : Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    renderer.setPixelRatio(this.pixelRatio);
    renderer.setClearColor(HORIZON, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false; // 只在视图 / 俯角变化时重绘阴影贴图
    renderer.shadowMap.needsUpdate = true;
    renderer.info.autoReset = false;       // 一帧含多个 pass：手动清零，state() 读到的是整帧总数
    this.renderer = renderer;
    this.shadowSize = low ? 1024 : 2048;

    var scene = new THREE.Scene();
    scene.fog = new THREE.Fog(HORIZON, 1, 2);
    this.scene = scene;
    this.camera = new THREE.PerspectiveCamera(FOV, STAGE.width / STAGE.height, 1, 10000);

    // 高度图纹理（两张 RGBA8 DataTexture）
    var fieldTex = new THREE.DataTexture(data.fieldBytes, GRID.nx, GRID.ny, THREE.RGBAFormat, THREE.UnsignedByteType);
    var normalTex = new THREE.DataTexture(data.normalBytes, GRID.nx, GRID.ny, THREE.RGBAFormat, THREE.UnsignedByteType);
    [fieldTex, normalTex].forEach(function (t) { t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.flipY = false; t.needsUpdate = true; });
    this.textures = [fieldTex, normalTex];
    this.fieldTex = fieldTex;

    this.buildTerrain(fieldTex, normalTex, low);
    this.buildSea(low);
    this.buildLight();
    this.buildContactShadows();
    this.buildFlags();
    this.buildClouds(low);
    this.buildParticles(low);
    this.buildProps(low);
    this.buildInk();
    this.textureBytes = this.textures.reduce(function (sum, t) { return sum + t.image.width * t.image.height * 4; }, 0);

    canvas.addEventListener("webglcontextlost", this.onContextLost);
    document.addEventListener("visibilitychange", this.onVisibility);
    viewport.addEventListener("pointermove", this.onPointerMove);
    viewport.addEventListener("pointerleave", this.onPointerLeave);
    this.viewport = viewport;

    this.intersection = new IntersectionObserver(function (entries) {
      self.inView = entries[entries.length - 1].isIntersecting;
      self.updateRunning();
    });
    this.intersection.observe(section);
    this.resize = new ResizeObserver(function () { if (!self.destroyed) self.layout(); });
    this.resize.observe(section);
    // 任何换屏 / 即时导航都会清空屏幕宿主：地图区域脱离文档即拆场景
    this.detach = new MutationObserver(function () { if (self.section.isConnected === false) self.destroy(); });
    this.detach.observe(this.game.screen, { childList: true });

    this.layout();
    this.renderer.render(scene, this.camera);
    section.classList.add("is-webgl");
    current = this;
    this.updateRunning();
    return this;
  };

  Scene.prototype.layout = function () {
    if (this.destroyed) return;
    var width = this.section.clientWidth, height = this.section.clientHeight;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false); // 画布由 CSS 铺满视口，不写内联宽高
    if (this.inkTarget) this.inkTarget.setSize(Math.max(1, Math.round(width * this.pixelRatio / 2)), Math.max(1, Math.round(height * this.pixelRatio / 2)));
    this.overviewScale = Math.min(width / WORLD.width, height / WORLD.height);
    this.syncView(true);
  };

  /* ---------- 相机机架：view → 焦点 / 推拉 / 俯角 / 投影 ---------- */

  Scene.prototype.syncView = function (force, dt) {
    var v = Map.view(this.game);
    if (!v) { this.destroy(); return; }
    var last = this.view, THREE = this.THREE, self = this;
    var animating = this.section.hasAttribute("data-pq-anim");
    var changed = !last || last.x !== v.x || last.y !== v.y || last.scale !== v.scale;
    this.view = { x: v.x, y: v.y, scale: v.scale };

    // 俯角：进图 1.2 s 飞行（缓入缓出），之后随缩放目标做指数平滑
    var target = tiltForScale(v.scale, this.overviewScale || 900 / WORLD.height);
    if (dt !== undefined) {
      if (this.flyTime < FLY_SECONDS) {
        this.flyTime += dt;
        var t = clamp(this.flyTime / FLY_SECONDS, 0, 1);
        var from = this.flyFrom === undefined ? (this.flyFrom = TILT_OVERVIEW) : this.flyFrom;
        var e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        this.tilt = lerp(from, target, e);
      } else {
        var k = 1 - Math.exp(-dt / 0.3);
        this.tilt += (target - this.tilt) * k;
        if (Math.abs(target - this.tilt) < 0.02) this.tilt = target;
      }
    }
    this.flying = animating || this.flyTime < FLY_SECONDS || Math.abs(target - this.tilt) > 0.05;

    // 指针视差：平滑趋近目标
    var p = this.parallax, kp = dt ? Math.min(1, dt * 6) : 1;
    p.yaw += (p.tYaw - p.yaw) * kp; p.pitch += (p.tPitch - p.pitch) * kp;
    if (!layerOn("parallax")) { p.tYaw = 0; p.tPitch = 0; }

    var s = v.scale, tiltRad = deg(this.tilt), sinT = Math.sin(tiltRad), cosT = Math.cos(tiltRad), kz = 1 / sinT;
    var cx = v.x + this.width / (2 * s), cy = v.y + this.height / (2 * s);
    var dolly = (this.height / 2) / (s * Math.tan(deg(FOV) / 2)); // FOV 35° 在焦点平面铺满舞台的推拉距离
    var anchor = anchorAtTilt(cx, cy, this.tilt);
    var T = new THREE.Vector3(anchor.x, anchor.y, anchor.z);
    // 视轴：南向上方（0, sin, cos）绕焦点偏航 ±3°、俯仰 ±3°
    var axis = new THREE.Vector3(0, sinT, cosT);
    axis.applyAxisAngle(new THREE.Vector3(0, 1, 0), deg(p.yaw));
    axis.applyAxisAngle(new THREE.Vector3(1, 0, 0), deg(p.pitch));
    this.camera.position.copy(T).addScaledVector(axis, dolly);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(T);
    this.camera.updateMatrixWorld(true);
    this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
    // 地面锁定投影：沿视轴的正交截面，宽度 = 舞台 / scale
    var hw = this.width / (2 * s), hh = this.height / (2 * s);
    var depthExtent = (this.height / s) * (cosT / sinT);
    this.camera.projectionMatrix.makeOrthographic(-hw, hw, hh, -hh, dolly * 0.25, dolly + depthExtent * 1.6 + 1200);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.dolly = dolly;

    // 共享 uniform：地形 / 海面 / 云 / 接触阴影 / 旗帜 / 道具
    this.shared.uKz.value = kz;
    this.shared.uCosTilt.value = cosT;
    this.rect = this.viewRect(v);
    this.shared.uRect.value.set(this.rect.x, this.rect.y, this.rect.w, this.rect.h);
    this.scene.fog.near = dolly + depthExtent * 0.1;
    this.scene.fog.far = dolly + depthExtent * 1.2;
    if (this.cloudAlpha) this.cloudAlpha.value = lerp(0.12, 0.42, clamp((1 - s) / Math.max(1e-6, 1 - (this.overviewScale || 0.2)), 0, 1));

    // 平行光阴影相机跟着视图走（阴影分辨率不随缩放变）
    var ext = Math.sqrt(this.rect.w * this.rect.w + (this.rect.h * kz) * (this.rect.h * kz)) / 2;
    var light = this.light, sc = light.shadow.camera;
    light.position.set(cx + this.LIGHT_DIR[0] * (ext + 600), (ext + 600) * this.LIGHT_DIR[1], cy * kz + this.LIGHT_DIR[2] * (ext + 600));
    light.target.position.set(cx, 0, cy * kz);
    light.target.updateMatrixWorld();
    sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 10; sc.far = (ext + 600) * 2 + 600; sc.updateProjectionMatrix();
    if (changed || this.parallaxMoving() || this.flying) this.renderer.shadowMap.needsUpdate = true;
  };

  Scene.prototype.parallaxMoving = function () { var p = this.parallax; return Math.abs(p.tYaw - p.yaw) > 0.01 || Math.abs(p.tPitch - p.pitch) > 0.01; };

  // 网格覆盖的大陆矩形：视图 + 视差余量 + 北侧高山余量（高峰会从视图上缘探进来）
  Scene.prototype.viewRect = function (v) {
    var s = v.scale, w = this.width / s, h = this.height / s;
    var mx = 160 + w * 0.08, mn = 360 + h * 0.08, ms = 120 + h * 0.08;
    return { x: v.x - mx, y: v.y - mn, w: w + 2 * mx, h: h + mn + ms };
  };

  /* ---------- 地形 ---------- */

  Scene.prototype.buildTerrain = function (fieldTex, normalTex, low) {
    var THREE = this.THREE, sx = low ? 120 : 180, sy = low ? 68 : 100;
    // 网格参数 -1..1，中心密、边缘疏（三次混合：中心格 0.42×，边缘 2.16×）
    var positions = new Float32Array((sx + 1) * (sy + 1) * 3), uvs = new Float32Array((sx + 1) * (sy + 1) * 2), idx = [];
    function warp(t) { return 0.42 * t + 0.58 * t * t * t; }
    for (var j = 0; j <= sy; j++) for (var i = 0; i <= sx; i++) {
      var k = j * (sx + 1) + i;
      positions[k * 3] = warp(i / sx * 2 - 1); positions[k * 3 + 1] = warp(j / sy * 2 - 1); positions[k * 3 + 2] = 0;
      uvs[k * 2] = i / sx; uvs[k * 2 + 1] = j / sy;
    }
    for (var y = 0; y < sy; y++) for (var x = 0; x < sx; x++) {
      var a = y * (sx + 1) + x, b = a + 1, c = a + sx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(idx);
    this.gridGeometry = geometry;

    var road = field().road, roadVec = road.map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    var tints = REGION_BANDS.map(function (b) { var t = REGION_TINTS[b[0]]; return new THREE.Vector3(t[0], t[1], t[2]); });
    var uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog, {
      uField: { value: null }, uNormalTex: { value: null }, uRect: { value: new THREE.Vector4() }, uKz: { value: 1 },
      uRoad: { value: roadVec }, uTints: { value: tints }, uLightDir: { value: new THREE.Vector3() }, uLightColor: { value: new THREE.Vector3() }, uTime: { value: 0 },
      receiveShadow: { value: true },
    }]);
    uniforms.uField.value = fieldTex; uniforms.uNormalTex.value = normalTex; uniforms.uRect = this.shared.uRect; uniforms.uKz = this.shared.uKz; uniforms.uTime = this.shared.uTime;
    // 平行光：西偏南、仰角 ≈ 38°——影子朝东北（画面右侧）拉开，树影不被树冠自身遮住；西南向的崖面仍受光
    this.LIGHT_DIR = [-0.7, 0.62, 0.35]; var L = this.LIGHT_DIR, inv = 1 / Math.sqrt(L[0] * L[0] + L[1] * L[1] + L[2] * L[2]);
    uniforms.uLightDir.value.set(L[0] * inv, L[1] * inv, L[2] * inv);
    uniforms.uLightColor.value.set(LIGHT_COLOR[0], LIGHT_COLOR[1], LIGHT_COLOR[2]);
    this.terrainMaterial = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG, lights: true, fog: true });
    // three 的阴影 pass 默认用「背面」画深度贴图（shadowSide 映射，防闭合网格自阴影痤疮）；高度图是单面开口曲面，
    // 背面朝光照时整片地形都会被剔除、阴影贴图里空无一物——所以地形按正面进阴影贴图
    this.terrainMaterial.shadowSide = THREE.FrontSide;
    var mesh = new THREE.Mesh(geometry, this.terrainMaterial);
    mesh.frustumCulled = false; // 顶点位置在着色器里才算出来
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    // 阴影深度 pass 用同一套位移：地形在阴影贴图里才是真实形状
    var depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = function (shader) {
      shader.uniforms.uField = uniforms.uField; shader.uniforms.uRect = uniforms.uRect; shader.uniforms.uKz = uniforms.uKz;
      shader.vertexShader = "uniform sampler2D uField; uniform vec4 uRect; uniform float uKz;\n" + shader.vertexShader.replace("#include <begin_vertex>", GLSL_DISPLACE);
    };
    mesh.customDepthMaterial = depth;
    this.customDepth = depth;
    this.terrain = mesh;
    this.scene.add(mesh);
  };

  /* ---------- 海面 ---------- */

  Scene.prototype.buildSea = function (low) {
    var THREE = this.THREE;
    var uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uField: { value: null }, uRect: { value: new THREE.Vector4() }, uKz: { value: 1 }, uTime: { value: 0 } }]);
    uniforms.uField.value = this.fieldTex; uniforms.uRect = this.shared.uRect; uniforms.uKz = this.shared.uKz; uniforms.uTime = this.shared.uTime;
    this.seaMaterial = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, fog: true });
    this.sea = new THREE.Mesh(this.gridGeometry, this.seaMaterial);
    this.sea.frustumCulled = false;
    this.sea.renderOrder = -1;
    this.scene.add(this.sea);
  };

  /* ---------- 平行光（暖色 + 软阴影） ---------- */

  Scene.prototype.buildLight = function () {
    var THREE = this.THREE;
    var light = new THREE.DirectionalLight(0xfff0d8, 1.0);
    light.castShadow = true;
    light.shadow.mapSize.set(this.shadowSize, this.shadowSize);
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 1.5;
    light.shadow.radius = 2;
    this.light = light;
    this.scene.add(light);
    this.scene.add(light.target);
  };

  /* ---------- 接触阴影（节点脚下） / 旗帜 ---------- */

  Scene.prototype.buildContactShadows = function () {
    var THREE = this.THREE, levels = Campaign.LEVELS;
    var positions = new Float32Array(levels.length * 4 * 3), uvs = new Float32Array(levels.length * 4 * 2), nodes = new Float32Array(levels.length * 4 * 2), idx = [];
    levels.forEach(function (level, n) {
      var c = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
      c.forEach(function (corner, k) {
        var v = n * 4 + k;
        positions[v * 3] = corner[0]; positions[v * 3 + 1] = corner[1]; positions[v * 3 + 2] = 0;
        uvs[v * 2] = (corner[0] + 1) / 2; uvs[v * 2 + 1] = (corner[1] + 1) / 2;
        nodes[v * 2] = level.coordinate[0]; nodes[v * 2 + 1] = level.coordinate[1];
      });
      idx.push(n * 4, n * 4 + 1, n * 4 + 2, n * 4 + 2, n * 4 + 1, n * 4 + 3);
    });
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute("aNode", new THREE.BufferAttribute(nodes, 2));
    geometry.setIndex(idx);
    var uniforms = THREE.UniformsUtils.merge([{ uField: { value: null }, uKz: { value: 1 }, uCosTilt: { value: 1 } }]);
    uniforms.uField.value = this.fieldTex; uniforms.uKz = this.shared.uKz; uniforms.uCosTilt = this.shared.uCosTilt;
    var material = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: CONTACT_VERT, fragmentShader: CONTACT_FRAG, transparent: true, depthWrite: false });
    this.contactMesh = new THREE.Mesh(geometry, material);
    this.contactMesh.frustumCulled = false;
    this.contactMesh.renderOrder = 10;
    this.scene.add(this.contactMesh);
  };

  Scene.prototype.buildFlags = function () {
    var THREE = this.THREE, self = this;
    if (this.flagMesh) { this.scene.remove(this.flagMesh); disposeTree(this.flagMesh); this.flagMesh = null; }
    var specs = customFlags || Campaign.REGION_ORDER.map(function (key) { var r = Campaign.REGIONS[key]; return { x: r.center[0], y: r.center[1], color: r.accent }; });
    var pos = [], col = [], phase = [], node = [], uv = [];
    function push(x, y, z, c, ph, n, u) { pos.push(x, y, z); col.push(c[0], c[1], c[2]); phase.push(ph); node.push(n[0], n[1]); uv.push(u, 0.5); }
    function quad(a, b, c, d, color, ph, n) { // 两个三角形
      [a, b, c, a, c, d].forEach(function (p) { push(p[0], p[1], p[2], color, ph, n, 0); });
    }
    specs.forEach(function (spec, index) {
      var n = [spec.x, spec.y], color = new THREE.Color(spec.color || "#e3a33b");
      var rgb = [color.r, color.g, color.b], dark = [0.14, 0.11, 0.09], ph = index * 1.3;
      // 旗杆（两片交叉的细长方片，正面永远可见）
      quad([-1.5, 0, 0], [1.5, 0, 0], [1.5, 64, 0], [-1.5, 64, 0], dark, 0, n);
      quad([0, 0, -1.5], [0, 0, 1.5], [0, 64, 1.5], [0, 64, -1.5], dark, 0, n);
      // 三角旗（细分 12×4 以便摆动），旗杆侧在 x=0，尖端在 x=44
      var W = 44, H = 30, NX = 12, NY = 4, grid = [];
      for (var j = 0; j <= NY; j++) { grid[j] = []; for (var i = 0; i <= NX; i++) { var u = i / NX; grid[j][i] = [u * W, 64 - H / 2 + (j / NY - 0.5) * H * (1 - u), 0]; } }
      for (var y = 0; y < NY; y++) for (var x = 0; x < NX; x++) quad(grid[y][x], grid[y][x + 1], grid[y + 1][x + 1], grid[y + 1][x], rgb, ph, n);
    });
    if (!pos.length) return;
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute("aColor", new THREE.Float32BufferAttribute(col, 3));
    geometry.setAttribute("aPhase", new THREE.Float32BufferAttribute(phase, 1));
    geometry.setAttribute("aNode", new THREE.Float32BufferAttribute(node, 2));
    var uniforms = THREE.UniformsUtils.merge([{ uField: { value: null }, uKz: { value: 1 }, uCosTilt: { value: 1 }, uTime: { value: 0 } }]);
    uniforms.uField.value = this.fieldTex; uniforms.uKz = this.shared.uKz; uniforms.uCosTilt = this.shared.uCosTilt; uniforms.uTime = this.shared.uTime;
    this.flagMaterial = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: FLAG_VERT, fragmentShader: FLAG_FRAG, side: THREE.DoubleSide });
    this.flagMesh = new THREE.Mesh(geometry, this.flagMaterial);
    this.flagMesh.frustumCulled = false;
    this.flagMesh.renderOrder = 5;
    this.scene.add(this.flagMesh);
  };

  /* ---------- 云（合批的软云团四边形，自西向东漂） ---------- */

  Scene.prototype.buildClouds = function (low) {
    var THREE = this.THREE, count = low ? 5 : 10, rnd = mulberry32(20261202);
    var positions = new Float32Array(count * 4 * 3), uvs = new Float32Array(count * 4 * 2), center = new Float32Array(count * 4 * 2), size = new Float32Array(count * 4 * 2), drift = new Float32Array(count * 4 * 2), idx = [];
    for (var n = 0; n < count; n++) {
      var cx = rnd() * (WORLD.width + 600) - 300, cy = 200 + rnd() * 3800, w = 520 + rnd() * 420, h = w * 0.5, speed = 10 + rnd() * 14, phase = rnd() * 3000;
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (corner, k) {
        var v = n * 4 + k;
        positions[v * 3] = corner[0]; positions[v * 3 + 1] = corner[1]; positions[v * 3 + 2] = 0;
        uvs[v * 2] = (corner[0] + 1) / 2; uvs[v * 2 + 1] = (corner[1] + 1) / 2;
        center[v * 2] = cx + phase; center[v * 2 + 1] = cy;
        size[v * 2] = w / 2; size[v * 2 + 1] = h / 2;
        drift[v * 2] = speed; drift[v * 2 + 1] = 0;
      });
      idx.push(n * 4, n * 4 + 1, n * 4 + 2, n * 4 + 2, n * 4 + 1, n * 4 + 3);
    }
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute("aCenter", new THREE.BufferAttribute(center, 2));
    geometry.setAttribute("aSize", new THREE.BufferAttribute(size, 2));
    geometry.setAttribute("aDrift", new THREE.BufferAttribute(drift, 2));
    geometry.setIndex(idx);
    var uniforms = THREE.UniformsUtils.merge([{ uTime: { value: 0 }, uKz: { value: 1 }, uRect: { value: new THREE.Vector4() }, uAlpha: { value: 0.42 } }]);
    uniforms.uTime = this.shared.uTime; uniforms.uKz = this.shared.uKz; uniforms.uRect = this.shared.uRect;
    this.cloudAlpha = uniforms.uAlpha; // 细节视图里世界尺寸的云团会盖住地形：随缩放淡出（syncView 每帧写）
    this.cloudMaterial = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG, transparent: true, depthWrite: false });
    this.cloudMesh = new THREE.Mesh(geometry, this.cloudMaterial);
    this.cloudMesh.frustumCulled = false;
    this.cloudMesh.renderOrder = 13;
    this.scene.add(this.cloudMesh);
  };

  /* ---------- 萤火（点精灵）/ 炊烟（软点精灵） ---------- */

  Scene.prototype.softTexture = function (draw, size) {
    var THREE = this.THREE, canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    draw(canvas.getContext("2d"), size);
    var texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    this.textures.push(texture);
    return texture;
  };

  function drawDot(ctx, size) {
    var g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.35, "rgba(255,255,255,0.85)"); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  }

  Scene.prototype.buildParticles = function (low) {
    var THREE = this.THREE, rnd = mulberry32(7), i, x, y;
    var count = low ? 36 : 70;
    var positions = new Float32Array(count * 3), colors = new Float32Array(count * 3);
    this.fireflies = [];
    for (i = 0; i < count; i++) {
      do { x = 200 + rnd() * 2160; y = 300 + rnd() * 3800; } while (heightAt(x, y) < 6);
      this.fireflies.push({ x: x, y: y, h: heightAt(x, y) + 28, phase: rnd() * Math.PI * 2, speed: 0.8 + rnd() * 1.2 });
    }
    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    this.dotTexture = this.softTexture(drawDot, 64);
    this.fireflyMaterial = new THREE.PointsMaterial({ map: this.dotTexture, size: 16, sizeAttenuation: false, transparent: true, depthWrite: false, depthTest: true, vertexColors: true, blending: THREE.AdditiveBlending });
    this.firefliesMesh = new THREE.Points(geometry, this.fireflyMaterial);
    this.firefliesMesh.frustumCulled = false;
    this.firefliesMesh.renderOrder = 12;
    this.particleGroup = new THREE.Group();
    this.particleGroup.add(this.firefliesMesh);
    this.scene.add(this.particleGroup);
    this.buildSmoke();
  };

  Scene.prototype.buildSmoke = function () {
    var THREE = this.THREE;
    var points = customSmoke || [[880, 3972], [1350, 3416], [1487, 3666]];
    if (this.smokeGroup) { this.scene.remove(this.smokeGroup); disposeTree(this.smokeGroup, new Set([this.dotTexture])); this.smokeGroup = null; this.smoke = []; }
    this.smokeGroup = new THREE.Group();
    this.smoke = [];
    var self = this;
    points.forEach(function (at) {
      for (var k = 0; k < 3; k++) {
        var puff = new THREE.Sprite(new THREE.SpriteMaterial({ map: self.dotTexture, color: 0xe6e0d4, transparent: true, opacity: 0, depthWrite: false, depthTest: true }));
        puff.userData = { x: at[0], y: at[1], h: heightAt(at[0], at[1]) + 50, phase: k / 3 };
        puff.renderOrder = 12;
        self.smoke.push(puff);
        self.smokeGroup.add(puff);
      }
    });
    this.smokeGroup.renderOrder = 12;
    this.scene.add(this.smokeGroup);
  };

  /* ---------- 共享树石（占位道具：验证光照 / 描边 / anchorAt，#66 会加密并加入地标） ---------- */

  Scene.prototype.buildProps = function (low) {
    var THREE = this.THREE, rnd = mulberry32(99), self = this;
    var gradient = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 170, 170, 170, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat);
    gradient.minFilter = gradient.magFilter = THREE.NearestFilter; gradient.needsUpdate = true;
    this.textures.push(gradient);
    var materials = {
      canopy: new THREE.MeshToonMaterial({ color: 0x4f9a34, gradientMap: gradient }),
      trunk: new THREE.MeshToonMaterial({ color: 0x6b4a2c, gradientMap: gradient }),
      rock: new THREE.MeshToonMaterial({ color: 0x7a7f88, gradientMap: gradient }),
    };
    // 实例位置在大陆坐标里：z 按 1/sinθ 拉伸，但实例自身形状不拉伸（阴影深度 pass 与描边 pass 同样处理）
    Object.keys(materials).forEach(function (key) { materials[key].shadowSide = THREE.DoubleSide; materials[key].onBeforeCompile = function (shader) { shader.uniforms.uKz = self.shared.uKz; shader.vertexShader = "uniform float uKz;\n" + shader.vertexShader.replace("#include <project_vertex>", GLSL_INSTANCED_PROJECT); }; }); // 阴影按正面进贴图：背面只剩树冠底盖，几乎投影
    var trees = [], rocks = [], attempts = 0;
    while (trees.length + rocks.length < (low ? 160 : 260) && attempts++ < 6000) {
      var x = 150 + rnd() * 2260, y = 150 + rnd() * 4020, h = heightAt(x, y);
      var k = Math.round(y / GRID.cell) * GRID.nx + Math.round(x / GRID.cell), n = field().normal, slope = 1 - n[k * 3 + 1];
      var nearNode = Campaign.LEVELS.some(function (l) { return Math.abs(l.coordinate[0] - x) < 95 && Math.abs(l.coordinate[1] - y) < 95; });
      var nearCenter = Campaign.REGION_ORDER.some(function (key) { var c = Campaign.REGIONS[key].center; return Math.abs(c[0] - x) < 130 && Math.abs(c[1] - y) < 130; });
      if (nearNode || nearCenter || field().river[k] > 0.05 || polylineQuery(field().road, x, y).d < 42) continue;
      var region = REGION_BANDS[field().region[k]][0], density = { lair: 0.22, triumph: 0.35, camp: 0.7, forge: 0.8, harbor: 0.7 }[region] || 1;
      if (h > 8 && h < 300 && slope < 0.3 && rnd() < density) trees.push([x, y, h, 0.8 + rnd() * 0.6, rnd() * 6.28]);
      else if ((slope > 0.18 && slope < 0.6 && h > 5) || h > 300) rocks.push([x, y, h, 0.6 + rnd() * 0.9, rnd() * 6.28]);
    }
    var matrix = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    this.propMeshes = [];
    if (trees.length) {
      var canopy = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(20, 0), materials.canopy, trees.length);
      var trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(3, 4.5, 1, 5), materials.trunk, trees.length);
      trees.forEach(function (t, i) { e.set(0, t[4], 0); q.setFromEuler(e); pos.set(t[0], t[2] + 24 * t[3], t[1]); scl.set(t[3], t[3], t[3]); matrix.compose(pos, q, scl); canopy.setMatrixAt(i, matrix); });
      trees.forEach(function (t, i) { pos.set(t[0], t[2] + 8 * t[3], t[1]); scl.set(t[3], 16 * t[3], t[3]); matrix.compose(pos, new THREE.Quaternion(), scl); trunk.setMatrixAt(i, matrix); });
      canopy.instanceMatrix.needsUpdate = true; trunk.instanceMatrix.needsUpdate = true;
      this.finishProps(canopy); this.finishProps(trunk);
    }
    if (rocks.length) {
      var rock = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(14, 0), materials.rock, rocks.length);
      rocks.forEach(function (t, i) { e.set(0, t[4], 0); q.setFromEuler(e); pos.set(t[0], t[2] + 4 * t[3], t[1]); scl.set(t[3] * (0.9 + ((i * 37) % 10) / 25), t[3] * 0.6, t[3]); matrix.compose(pos, q, scl); rock.setMatrixAt(i, matrix); });
      rock.instanceMatrix.needsUpdate = true;
      this.finishProps(rock);
    }
  };

  Scene.prototype.finishProps = function (mesh) {
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
    if (!this.propDepth) { // 阴影深度 pass 也要按 1/sinθ 拉伸实例位置，否则影子落错地方
      var self = this;
      this.propDepth = new this.THREE.MeshDepthMaterial({ depthPacking: this.THREE.RGBADepthPacking });
      this.propDepth.onBeforeCompile = function (shader) { shader.uniforms.uKz = self.shared.uKz; shader.vertexShader = "uniform float uKz;\n" + shader.vertexShader.replace("#include <project_vertex>", GLSL_INSTANCED_PROJECT); };
    }
    mesh.customDepthMaterial = this.propDepth;
    this.scene.add(mesh);
    this.propMeshes.push(mesh);
  };

  /* ---------- 描边后处理 ---------- */

  Scene.prototype.buildInk = function () {
    var THREE = this.THREE;
    this.inkTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.inkMaterial = new THREE.MeshNormalMaterial();
    var self = this;
    this.inkMaterial.onBeforeCompile = function (shader) { shader.uniforms.uKz = self.shared.uKz; shader.vertexShader = "uniform float uKz;\n" + shader.vertexShader.replace("#include <project_vertex>", GLSL_INSTANCED_PROJECT); };
    this.inkScene = new THREE.Scene();
    this.inkQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { tInk: { value: this.inkTarget.texture }, uTexel: { value: new THREE.Vector2(1 / 800, 1 / 450) }, uInkOn: { value: 1 } },
      vertexShader: INK_VERT, fragmentShader: INK_FRAG, transparent: true, depthTest: false, depthWrite: false,
    }));
    this.inkQuad.frustumCulled = false;
    this.inkScene.add(this.inkQuad);
  };

  Scene.prototype.renderFrame = function () {
    var renderer = this.renderer, scene = this.scene;
    renderer.info.reset();
    renderer.render(scene, this.camera);
    // 描边：道具与旗帜画进半分辨率法线缓冲（其余隐藏），再用全屏四边形叠墨线 + 暗角
    if (this.inkTarget) {
      var others = [this.terrain, this.sea, this.contactMesh, this.cloudMesh, this.particleGroup, this.smokeGroup].filter(Boolean);
      var visibility = others.map(function (o) { return o.visible; });
      others.forEach(function (o) { o.visible = false; });
      scene.overrideMaterial = this.inkMaterial;
      renderer.setRenderTarget(this.inkTarget);
      var clear = renderer.getClearColor(new this.THREE.Color()), alpha = renderer.getClearAlpha();
      renderer.setClearColor(0x8080ff, 1); // 背景 = 朝向相机的法线：道具轮廓处处都有梯度
      renderer.clear();
      renderer.render(scene, this.camera);
      scene.overrideMaterial = null;
      renderer.setClearColor(clear, alpha);
      renderer.setRenderTarget(null);
      others.forEach(function (o, i) { o.visible = visibility[i]; });
      this.inkQuad.material.uniforms.uTexel.value.set(1 / this.inkTarget.width, 1 / this.inkTarget.height);
      var autoClear = renderer.autoClear; renderer.autoClear = false;
      renderer.render(this.inkScene, this.camera);
      renderer.autoClear = autoClear;
    }
    this.drawCalls = renderer.info.render.calls;
  };

  /* ---------- 每帧 ---------- */

  Scene.prototype.animate = function (dt) {
    var time = this.time, i, kz = this.shared.uKz.value;
    this.shared.uTime.value = time;
    for (i = 0; i < this.smoke.length; i++) {
      var puff = this.smoke[i], u = puff.userData, p = (time * 0.22 + u.phase) % 1;
      puff.position.set(u.x + p * 26, u.h + p * 110, u.y * kz);
      puff.scale.set(40 + p * 90, 40 + p * 90, 1);
      puff.material.opacity = p < 0.1 ? p * 5 * 0.45 : (1 - p) / 0.9 * 0.45;
    }
    var attr = this.firefliesMesh.geometry.attributes.position, col = this.firefliesMesh.geometry.attributes.color;
    for (i = 0; i < this.fireflies.length; i++) {
      var fly = this.fireflies[i], t = time * fly.speed + fly.phase;
      attr.array[i * 3] = fly.x + Math.sin(t * 0.31) * 24;
      attr.array[i * 3 + 1] = fly.h + Math.cos(t * 0.23) * 10;
      attr.array[i * 3 + 2] = fly.y * kz + Math.cos(t * 0.23) * 18;
      var glow = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2.1));
      col.array[i * 3] = 0.85 * glow; col.array[i * 3 + 1] = 1.0 * glow; col.array[i * 3 + 2] = 0.35 * glow;
    }
    attr.needsUpdate = true; col.needsUpdate = true;
    for (i = 0; i < pinned.length; i++) {
      var pin = pinned[i], a = anchorAtTilt(pin.wx, pin.wy, this.tilt);
      pin.object.position.set(a.x, a.y, a.z);
    }
  };

  Scene.prototype.loop = function (now) {
    if (this.destroyed) return;
    if (!this.section.isConnected) { this.destroy(); return; }
    if (Core.isReducedMotion(this.game.state)) { this.destroy(); return; } // 中途开启动效减弱：落回 SVG
    this.raf = requestAnimationFrame(this.onLoop);
    var dt = this.lastTime ? Math.min(0.1, (now - this.lastTime) / 1000) : 0;
    this.lastTime = now;
    this.time += dt;
    this.fpsTime += dt; this.fpsFrames++;
    if (this.fpsTime >= 0.5) { this.fps = this.fpsFrames / this.fpsTime; this.fpsTime = 0; this.fpsFrames = 0; }
    this.syncView(false, dt);
    this.animate(dt);
    this.renderFrame();
    this.frames++;
  };

  Scene.prototype.pause = function () {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.paused = true;
  };

  Scene.prototype.resume = function () {
    if (this.destroyed || this.raf) return;
    this.paused = false;
    this.lastTime = 0;
    this.raf = requestAnimationFrame(this.onLoop);
  };

  Scene.prototype.updateRunning = function () {
    if (this.destroyed) return;
    if (document.hidden || !this.inView) this.pause(); else this.resume();
  };

  Scene.prototype.contextLost = function (event) {
    event.preventDefault();
    this.destroy(); // 上下文丢了不硬撑：拆画布落回 SVG，主线流程不受影响
  };

  /* ---------- 指针视差（相机绕焦点 ±3°，节点不动） ---------- */

  Scene.prototype.pointerMove = function (event) {
    if (!layerOn("parallax")) return;
    var rect = this.section.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.parallax.tYaw = (((event.clientX - rect.left) / rect.width) * 2 - 1) * PARALLAX_DEG;
    this.parallax.tPitch = (((event.clientY - rect.top) / rect.height) * 2 - 1) * PARALLAX_DEG;
  };
  Scene.prototype.pointerLeave = function () { this.parallax.tYaw = 0; this.parallax.tPitch = 0; };

  /* ---------- 图层 ---------- */

  Scene.prototype.applyLayers = function () {
    var self = this;
    LAYER_NAMES.forEach(function (name) { self.layers[name] = layerOn(name); });
    if (this.sea) this.sea.visible = this.layers.water;
    if (this.cloudMesh) this.cloudMesh.visible = this.layers.clouds;
    if (this.particleGroup) this.particleGroup.visible = this.layers.particles;
    if (this.smokeGroup) this.smokeGroup.visible = this.layers.particles;
    if (this.flagMesh) this.flagMesh.visible = this.layers.flags;
    if (!this.layers.parallax) { this.parallax.tYaw = 0; this.parallax.tPitch = 0; this.parallax.yaw = 0; this.parallax.pitch = 0; }
    if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
  };

  Scene.prototype.rebuildAnchors = function () {
    this.buildFlags();
    this.buildSmoke();
    this.applyLayers();
  };

  /* ---------- 销毁 ---------- */

  Scene.prototype.destroy = function () {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.resize) this.resize.disconnect();
    if (this.intersection) this.intersection.disconnect();
    if (this.detach) this.detach.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.viewport) {
      this.viewport.removeEventListener("pointermove", this.onPointerMove);
      this.viewport.removeEventListener("pointerleave", this.onPointerLeave);
    }
    if (this.canvas) this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    if (this.scene) disposeTree(this.scene);
    if (this.inkScene) disposeTree(this.inkScene);
    if (this.inkTarget) this.inkTarget.dispose();
    if (this.light && this.light.shadow && this.light.shadow.map) this.light.shadow.map.dispose();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.forceContextLoss(); // 释放 WebGL 上下文本身：反复进图不占上下文配额
    }
    if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    this.section.classList.remove("is-webgl");
    if (current === this) current = null;
  };

  /* ============================================================
   * 挂载入口
   * ============================================================ */

  var motionObserver = null; // 盯挂载根的 pq-reduced-motion 类：设置里开关动效减弱时原地换渲染方式
  var motionRoot = null;     // 即时导航回来后挂载根是新元素，观察者要跟着换

  function tryMount(game) {
    if (current) {
      if (current.game === game && current.section.isConnected) return;
      current.destroy();
    }
    var section = game.screen.querySelector(".pq-map");
    var viewport = section && section.querySelector(".pq-map__viewport");
    if (!viewport || !section.isConnected) return;
    if (Core.isReducedMotion(game.state)) return; // 系统偏好或用户开关：SVG 版
    if (!probeWebGL()) return;
    watchMotion(game);

    var token = ++mountToken;
    Promise.all([loadThree(), Promise.resolve().then(function () { return field(); })]).then(function (results) {
      if (token !== mountToken || !section.isConnected || !Map.view(game)) return null;
      var scene = new Scene(game, section, results[0], webglProbe, detectTier());
      scene.mount();
      scene.applyLayers();
      return scene;
    }).catch(function (error) {
      console.warn("[pyquest] 3D 地图不可用，已落回 SVG 大陆：", error.message);
    });
  }

  function watchMotion(game) {
    var root = game.root;
    if (motionObserver && motionRoot === root) return;
    if (motionObserver) motionObserver.disconnect();
    motionRoot = root;
    motionObserver = new MutationObserver(function () {
      if (root.classList.contains("pq-reduced-motion")) {
        mountToken++; // 作废还在路上的异步挂载
        if (current) current.destroy();
        return;
      }
      var active = window.PyQuestGame && window.PyQuestGame.active;
      if (active && active.current === "showMap") tryMount(active);
    });
    motionObserver.observe(root, { attributes: true, attributeFilter: ["class"] });
  }

  Core.hooks.after("showMap", function (game) { tryMount(game); });

  function snapshot() {
    var s = current, dpr = s.pixelRatio;
    return {
      active: true,
      view: s.view ? { x: s.view.x, y: s.view.y, scale: s.view.scale } : null,
      camera: {
        x: s.view ? s.view.x + s.width / (2 * s.view.scale) : 0, y: s.view ? s.view.y + s.height / (2 * s.view.scale) : 0,
        scale: s.view ? s.view.scale : 1, tilt: s.tilt, fov: FOV, dolly: s.dolly || 0, projection: "ground-locked",
        flying: s.flying, zScale: s.shared.uKz.value, parallax: { yaw: s.parallax.yaw, pitch: s.parallax.pitch },
      },
      canvas: { width: s.canvas.width, height: s.canvas.height, cssWidth: s.width, cssHeight: s.height, pixelRatio: dpr },
      paused: s.paused,
      frames: s.frames,
      fps: s.fps,
      drawCalls: s.drawCalls,
      textures: { count: s.textures.length, bytes: s.textureBytes },
      shadowMap: s.shadowSize,
      tier: { name: s.tier.name, source: s.tier.source, pixelRatio: dpr, shadowMap: s.shadowSize },
      layers: Object.assign({}, s.layers),
      baseTexture: "terrain",
    };
  }

  var api = {
    state: function () { return current ? snapshot() : { active: false }; },
    heightAt: heightAt,
    anchorAt: function (wx, wy) { return anchorAtTilt(wx, wy, currentTilt()); },
    project: function (v) {
      if (!current) return null;
      var s = current, p = new s.THREE.Vector3(v.x, v.y, v.z).project(s.camera);
      return { x: (p.x + 1) * s.width / 2, y: (1 - p.y) * s.height / 2 };
    },
    // 把 Object3D 钉在大陆坐标上：每帧按当前俯角重算位置（道具要「出现在」某个大陆坐标处时用）
    pin: function (object, wx, wy) {
      if (!object || !isFinite(wx) || !isFinite(wy)) return false;
      api.unpin(object);
      pinned.push({ object: object, wx: wx, wy: wy });
      return true;
    },
    unpin: function (object) { var n = pinned.length; pinned = pinned.filter(function (p) { return p.object !== object; }); return pinned.length !== n; },
    // 兼容垫片：真实 3D 大陆没有底图可换（#52 的 setBaseTexture 调用方不受影响）
    setBaseTexture: function () { return Promise.resolve(false); },
    resetBaseTexture: function () { return Promise.resolve(true); },
    setLayer: function (name, on) {
      if (LAYER_NAMES.indexOf(name) < 0) return false;
      layerToggles[name] = !!on;
      if (current) current.applyLayers();
      return true;
    },
    // 显式旗帜锚点（旗杆脚的大陆坐标）；传非法值回到缺省的 8 面地区旗
    setFlags: function (list) {
      customFlags = Array.isArray(list) ? list.filter(function (f) { return f && isFinite(f.x) && isFinite(f.y); }) : null;
      if (current) current.rebuildAnchors();
      var fallback = Campaign.REGION_ORDER.length;
      return customFlags ? customFlags.length : fallback;
    },
    // 显式炊烟源 [x, y]；传非法值回到缺省的 3 处
    setSmokePoints: function (points) {
      customSmoke = Array.isArray(points) ? points.filter(function (p) { return p && isFinite(p[0]) && isFinite(p[1]); }) : null;
      if (current) current.rebuildAnchors();
      var fallback = 3;
      return customSmoke ? customSmoke.length : fallback;
    },
    destroy: function () { if (current) current.destroy(); },
  };
  // active 是只读快照：用 getter 保持「离开地图即 false」的即时性
  Object.defineProperty(api, "active", { get: function () { return current !== null; }, enumerable: true });
  window.PyQuestMap3D = api;
})();
