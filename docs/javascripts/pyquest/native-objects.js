/* ============================================================
 * native-objects.js — 原生演示：对象空间（#83，GDD §7「原生演示」）
 *
 * 按 docs/python/demos/objects.html（只读原件）的全部教学交互在游戏内重制，不含 iframe、不改原件：
 *   - three.js 的三维「内存空间」（羊皮纸网格地面 + 墨线描边的发光对象球 + 浮空名字标签），
 *     复用站点唯一的一份 THREE（r185 ES Modules，地图 map3d.js 的加载器；见下「THREE 的加载」）；
 *   - 代码行输入 / 预设语句（原件 objects_demo.py 的 8 行 + 换绑 / is、== 4 行）逐条执行：
 *     `a = "hello"` 对象诞生 + 名字连线；`b = a` 别名（两个名字、一个对象）；`a = "world"` 换绑
 *     （a 的线换到新对象，b 仍连着老对象）；`c = "hello"` 值相等、身份不同的第二个对象；
 *     `x is y` / `x == y`（可逗号分隔多组）→ 判定芯片 + 原件的说明；`c = [1, 2]` 列表持有 int 的引用、
 *     `c.append(a)` 再引用一个对象、`d = 3.14` 浮点数；
 *   - 拖拽旋转 / 滚轮缩放 / 点击对象看信息卡，且有完整替代控件：视角按钮、画布聚焦后的方向键与 + −、
 *     堆列表按钮（键盘也能选对象看信息卡）、命名空间面板；
 *   - 动效减弱（系统偏好或游戏设置）：对象不自转、光晕不脉动、相机与动画落定即停。
 *
 * 与原件的有意差异
 *   - 原件是「下一步 →」按固定 8 行顺序播放；这里改成逐条执行任意语句（预设 + 自由输入），
 *     原件 8 行全部在预设里、说明文案照搬原件 NOTES（原件第 4 条「append append」的笔误与第 5 条
 *     「6 个名字」的计数按实际状态修正）。
 *   - 对象位置：前 6 个对象沿用原件的坐标（按创建顺序），之后的落进扩展槽位；名字标签仍在左侧一列。
 *   - 失去全部名字的对象在画布里变虚影（原件没有，用来讲「垃圾」）；id() 沿用原件的计数方式。
 *   - 原件的 GSAP 动画换成自写的缓动（出生回弹、连线生长、换绑时线从老对象滑到新对象）。
 *
 * THREE 的加载（一个页面只有一份 three：r185 ES Modules，不挂全局）
 *   走 PyQuestMap3D.loadThree（map3d.js 导出的模块级缓存 Promise：map3d.js 里对裸模块名 "three" 的动态 import，
 *   由 import map 解析到站点本地的 vendor/three/；已加载直接复用、与地图共用同一次请求）；
 *   map3d.js 缺席时 reject → 容器显示错误态。加载前先探测 WebGL（探测用的上下文立刻归还）：没有 WebGL
 *   就不下载 three，容器显示错误。
 *
 * 宿主
 *   PyQuestNative.register({ id: "object-space", title: "对象空间", mount(container, ctx) → Promise<cleanup> })
 *   cleanup 在卸载（换拍 / 切屏 / 重置 / 容器脱离文档）时取消动画帧、断开 observer、移除监听、
 *   dispose 几何体 / 材质 / 贴图、renderer.dispose() + forceContextLoss()、移除画布。
 *   加载期间实例被卸载 / 重置：迟到的结果按 container 上的令牌丢弃，不再建场景（否则上下文会漏）。
 *   课程旅程 W03 的 demo 节拍（w03.journey.json 的 "native": "object-space"）与实验室 lab-m2 的
 *   m2-objects 场景（lab-wrapped.js 的 wrapped({ native })）挂的都是这一份。
 *   ctx：{ game, … }（宿主传入；动效减弱读游戏档案，画布分辨率读舞台缩放），host = container。
 *
 * 版式随容器逻辑宽度切换（native-objects.css）：旅程演示列（≈554px）为 mid（画布满宽、侧栏两栏），
 * 实验室操作区 / 展开弹层为 wide（画布 + 侧栏两栏），窄屏 stack 单列。
 *
 * DOM 契约（测试与后续工单只依赖这些；全部 data-pq-*，内容只走 textContent）
 *   div.pq-obj[data-pq-obj][data-pq-obj-layout=stack|mid|wide][data-pq-obj-motion=full|reduced]
 *        [data-pq-obj-objects=<n>][data-pq-obj-names=<n>][data-pq-obj-orbit="theta phi r"]
 *     form.pq-obj__run
 *       input[type=text][data-pq-obj-line]                              代码行（Enter 执行）
 *       div[role=group][aria-label=预设语句] > button[data-pq-obj-preset]  预设（文本 = 语句；点击 = 填入并执行）
 *       button[type=submit][data-pq-obj-run]                             「执行 →」
 *     div.pq-obj__main
 *       section  三维内存空间：div[data-pq-obj-viewport][tabindex=0] > canvas[data-pq-obj-canvas][role=img]
 *                + div[role=group][aria-label=视角控制] > button[data-pq-obj-rot=left|right|up|down]
 *                  button[data-pq-obj-zoom=in|out] button[data-pq-obj-cam]
 *                + dl[data-pq-obj-namespace] > div[data-pq-obj-name=<name>][data-pq-obj-target=<id>]   名字 → 对象
 *       aside    信息卡：div[data-pq-obj-inspect][data-pq-obj-inspect-state=none|open]
 *                  > [data-pq-obj-inspect-type|id|value|mutable|names] + button[data-pq-obj-inspect-close]
 *                堆里的对象：ol[data-pq-obj-heap] > li > button[data-pq-obj-orb=<id>][data-pq-obj-type][data-pq-obj-value]
 *     ol[data-pq-obj-log] > li[data-pq-obj-entry][data-pq-obj-kind=assign|alias|list|append|compare|error]
 *        > code[data-pq-obj-code] + span.pq-obj__summary + span[data-pq-obj-verdict][data-pq-expr][data-pq-value=true|false]
 *     p[data-pq-obj-caption][role=status][aria-live=polite]           每条语句一句说明（原件的 NOTES）
 *   WebGL 事实只在画布里：根节点上另有三个只读钩子给测试用 __pqStats() / __pqProject(id)（画布包围盒坐标）/ __pqYaw(id)。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Native = window.PyQuestNative;
  if (!Core || !Native) { console.error("[pyquest] core.js / native.js 未加载"); return; }

  var ID = "object-space";
  var TITLE = "对象空间";
  var STACK_WIDTH = 520;   // 容器逻辑宽度低于此值：单列（窄屏纵向列）
  var WIDE_WIDTH = 820;    // 达到此值：画布 + 侧栏两栏；两者之间（旅程演示列 ≈ 554px）为 mid：画布满宽、侧栏两栏
  var MAX_PIXEL_RATIO = 1.5; // 画布像素比上限（与地图渲染器同一口径，GDD §6）
  // 灯强按 r185 物理光照重标定：r149 的「传统光照」在着色器里给灯色乘 π，r155 起默认物理单位，同一数值会暗 π 倍。
  // 场景全是 MeshToonMaterial（对象 / 名牌 / 连线），线性空间里做光照再 sRGB 输出：以迁移前的 r149 截图为基线
  // （执行原件 8 行语句后的静态画面，逐像素比对）扫描灯强，MSE 最优的一族是平行光 ≈ 1.6π、半球光 ≈ 0.6π
  // （整幅 MSE 1.5；只把原值乘 π 而不重调时 20 以上）。紫色 rim 在 r149 走线性截断衰减（距离 14 处 ≈ 0.4 × (1 − 14/60)²），
  // r185 改为平方反比，换成同一距离上等效的坎德拉值（0.225 × π × 14²）；它对画面影响很小（20–100 之间 MSE 不变）
  var LIGHT_FILL = Math.PI * 0.6, LIGHT_KEY = Math.PI * 1.6, LIGHT_RIM = Math.PI * 0.4 * 14 * 14 * Math.pow(1 - 14 / 60, 2);
  var HOME = { theta: 0.55, phi: 1.12, r: 15.5 };   // 原件的初始机位方向（球坐标：方位角 / 极角 / 距离），距离拉近一档让小画布里也看得清
  var LOOK_AT = { x: 0.8, y: 0.3, z: 0 };        // 名字列（x −7.5）与堆（x 至 +9）的视觉中心
  var PHI_MIN = 0.25, PHI_MAX = 2.6, R_MIN = 9, R_MAX = 46;
  var ROT_STEP = 0.35, ZOOM_IN = 0.8, ZOOM_OUT = 1.25;
  var NAME_X = -7.5, NAME_Z = 1.5, NAME_TOP = 3.4, NAME_SPAN = 7.6, NAME_GAP = 1.55;   // 名字标签列（原件同起点）
  var GRID_Y = -4.2;
  var BIRTH_MS = 700, DRAW_MS = 700, REBIND_MS = 600;

  // 游戏调色板（GDD §14；three 不能读 CSS 变量，这里写字面值，与 base.css 的 token 对齐）
  var INK = 0x2b1d0e, PARCHMENT = 0xf3e7c9, PARCHMENT_DEEP = 0xe8d5a8, PARCHMENT_LIGHT = 0xf8f0de;
  var BRASS = 0xb8831f, GRID_MINOR = 0xcfb98a, FOG = PARCHMENT;
  var INK_CSS = "#2b1d0e", SOFT_CSS = "rgba(43, 29, 14, 0.72)", GOLD_CSS = "#b8831f";
  var MONO = "'JetBrains Mono', 'Fira Mono', ui-monospace, Consolas, monospace";
  var BODY = "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif";

  /* ---------- 对象类型（原件 TYPE_META：几何体 / 颜色 / 可变性 / 常用方法） ---------- */
  var TYPES = {
    str:   { label: "str",   color: 0x9ed65a, css: "#9ed65a", zh: "绿色多面体",   mutable: false, methods: "upper · split · replace · join", size: 1.05 },
    int:   { label: "int",   color: 0x3aa7b8, css: "#3aa7b8", zh: "蓝色八面体",   mutable: false, methods: "bit_length · to_bytes",          size: 0.7 },
    float: { label: "float", color: 0xf2c33d, css: "#f2c33d", zh: "金色十二面体", mutable: false, methods: "is_integer · hex",              size: 0.78 },
    list:  { label: "list",  color: 0x6b3fa0, css: "#6b3fa0", zh: "紫色立方体",   mutable: true,  methods: "append · pop · sort · extend", size: 2.1 },
  };
  function geometryOf(THREE, type, size) {
    if (type === "str") return new THREE.IcosahedronGeometry(size, 0);
    if (type === "int") return new THREE.OctahedronGeometry(size, 0);
    if (type === "float") return new THREE.DodecahedronGeometry(size, 0);
    return new THREE.BoxGeometry(size, size, size);
  }
  // 堆里的对象位置：前 6 个沿用原件的坐标（按创建顺序），之后落进扩展槽位，再往后按槽位外扩一圈
  var HEAP_SLOTS = [
    [3.2, 1.8, 0.5], [2.6, -1.6, -2.6], [6.0, -0.4, -4.6], [6.6, -2.4, -1.8], [4.8, 2.6, -4.2], [0.4, 3.6, -4.6],
    [-2.2, -0.6, 3.2], [-1.2, -3.0, 0.4], [8.6, 2.0, 1.6], [9.2, -1.0, -0.8], [-3.4, 2.4, -3.2], [1.4, -3.4, -5.2],
  ];
  function slot(index) {
    var base = HEAP_SLOTS[index % HEAP_SLOTS.length];
    var ring = Math.floor(index / HEAP_SLOTS.length);
    return ring ? [base[0] + (ring % 2 ? 1.3 : -1.3), base[1] + 0.4 * ring, base[2] + (ring % 2 ? -1.1 : 1.1)] : base;
  }

  // 预设语句：原件 objects_demo.py 的 8 行（顺序不变）+ 换绑与 is / == 的 4 行
  var PRESETS = [
    'a = "hello"', "b = a", "c = [1, 2]", "c.append(a)", "d = 3.14", "a == b, a is b", 'e = "hello"', "a == e, a is e",
    'a = "world"', 'c = "hello"', "a is c", "a == c",
  ];

  /* ============================================================
   * 唯一的一份 three（r185 ES Modules）：复用地图渲染器的模块级加载 Promise
   * ============================================================ */
  function loadThree() {
    var map3d = window.PyQuestMap3D;
    if (map3d && typeof map3d.loadThree === "function") return map3d.loadThree();
    return Promise.reject(new Error("三维渲染器不可用：map3d.js 未加载。"));
  }

  // WebGL 探测：没有 WebGL 就不下载 three（探测用的上下文立刻归还，不占浏览器的上下文配额）
  var webglOk = null;
  function hasWebGL() {
    if (webglOk) return true;
    try {
      var canvas = document.createElement("canvas");
      var gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
      if (!gl) return false;
      var lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      webglOk = true;
      return true;
    } catch (error) { return false; }
  }

  /* ============================================================
   * 迷你解释器（只认原件用到的语句形态）
   *   名字 = "字符串" | 整数 | 3.14 | [整数, …]   名字 = 名字        名字.append(名字)
   *   名字 is 名字 | 名字 == 名字（| != | is not），逗号分隔可写多组
   * ============================================================ */
  var NAME_RE = /^[A-Za-z_]\w*$/;

  function splitTop(text) {   // 顶层逗号切分（忽略引号 / 括号内的逗号）
    var parts = [], depth = 0, quote = null, cur = "";
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (quote) { cur += ch; if (ch === quote && text[i - 1] !== "\\") quote = null; continue; }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === "[" || ch === "(") depth++;
      if (ch === "]" || ch === ")") depth--;
      if (ch === "," && depth === 0) { parts.push(cur.trim()); cur = ""; continue; }
      cur += ch;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  }
  function parseValue(text) {
    if (/^"[^"]*"$/.test(text) || /^'[^']*'$/.test(text)) return { kind: "literal", type: "str", value: text };
    if (/^-?\d+$/.test(text)) return { kind: "literal", type: "int", value: text };
    if (/^-?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?$/.test(text) && /[.eE]/.test(text)) return { kind: "literal", type: "float", value: text };
    var list = /^\[\s*(.*?)\s*\]$/.exec(text);
    if (list) {
      var items = list[1] ? splitTop(list[1]) : [];
      if (items.every(function (it) { return /^-?\d+$/.test(it); })) {
        return { kind: "list", type: "list", value: "[" + items.join(", ") + "]", items: items.map(function (it) { return { type: "int", value: it }; }) };
      }
      return null;
    }
    if (NAME_RE.test(text)) return { kind: "alias", type: null, value: text };
    return null;
  }
  function parseCompare(text) {
    var m = /^([A-Za-z_]\w*)\s+(is\s+not|is)\s+([A-Za-z_]\w*)$/.exec(text) || /^([A-Za-z_]\w*)\s*(==|!=)\s*([A-Za-z_]\w*)$/.exec(text);
    return m ? { left: m[1], op: m[2].replace(/\s+/g, " "), right: m[3] } : null;
  }
  function parseStatement(raw) {
    var s = String(raw || "").trim().replace(/;+\s*$/, "");
    if (!s) return { kind: "empty" };
    var m = /^([A-Za-z_]\w*)\s*\.\s*append\s*\(\s*([A-Za-z_]\w*)\s*\)$/.exec(s);
    if (m) return { kind: "append", target: m[1], arg: m[2] };
    m = /^([A-Za-z_]\w*)\s*=(?!=)\s*(.+)$/.exec(s);
    if (m) {
      var value = parseValue(m[2].trim());
      if (value) return Object.assign({ name: m[1] }, value, { kind: value.kind === "literal" ? "assign" : value.kind });   // 字面量赋值 = 创建对象 + 绑定
      return { kind: "error", message: "右边的值看不懂" };
    }
    var parts = splitTop(s), exprs = parts.map(parseCompare);
    if (parts.length && exprs.every(Boolean)) return { kind: "compare", exprs: exprs };
    return { kind: "error", message: "" };
  }
  // 值相等：类型相同且值相同（列表按元素值）；身份：同一个对象
  function valuesEqual(a, b) {
    if (a.type !== b.type) return false;
    if (a.type === "list") {
      if (a.elements.length !== b.elements.length) return false;
      return a.elements.every(function (el, i) { return valuesEqual(el, b.elements[i]); });
    }
    if (a.type === "str") return a.value === b.value;
    return parseFloat(a.value) === parseFloat(b.value);
  }
  var SUPPORTED = '名字 = "字符串" / 整数 / 3.14 / [1, 2]、名字 = 名字、列表.append(名字)、名字 is 名字、名字 == 名字（逗号分隔可写多组）';

  /* ============================================================
   * 挂载
   * ============================================================ */
  function mount(container, ctx) {
    ctx = ctx || {};
    // 令牌：加载期间被卸载 / 重置（容器被清空）后迟到的结果不再建场景
    var token = (container.__pqObjToken = (container.__pqObjToken || 0) + 1);
    var live = { raf: 0, ro: null, io: null, paused: false, destroyed: false, frames: 0, timers: [] };
    var THREE = null, renderer = null, scene = null, camera = null, raycaster = null, pointer = null;
    var gradientMap = null, glowTex = null, grid = null, floor = null, motes = null;
    var state = { objects: [], names: {}, nameOrder: [], nextId: 1 };
    var orbit = { theta: HOME.theta, phi: HOME.phi, r: HOME.r, tTheta: HOME.theta, tPhi: HOME.phi, tR: HOME.r };
    var anims = [];          // 进行中的动画：{ start, dur, tick(k), done }
    var inspected = null, drag = null;
    var nameGroups = {};     // name → { group, plate, sprite, line, from }
    var elementLines = [];   // 列表 → 元素的引用线

    // 动效减弱统一问 PyQuestMotion.reduced()（与 Game#applyMotion 同一口径：系统偏好或用户开关，无档案时看开局前的
    // 临时设置 guestSettings——原先各演示私有的副本漏了这一半）；motion.js 缺席时退回系统偏好
    function reduced() {
      var motion = window.PyQuestMotion;
      try { return motion && typeof motion.reduced === 'function' ? motion.reduced() : Core.prefersReducedMotion(); }
      catch (error) { return false; }
    }
    function later(fn, ms) { live.timers.push(setTimeout(fn, ms)); }
    function clearTimers() { live.timers.forEach(clearTimeout); live.timers = []; }

    /* ---------- 骨架 ---------- */

    var root = Core.element("div", "pq-obj");
    root.setAttribute("data-pq-obj", "");
    root.setAttribute("data-pq-obj-motion", reduced() ? "reduced" : "full");
    root.setAttribute("data-pq-obj-objects", "0");
    root.setAttribute("data-pq-obj-names", "0");
    container.appendChild(root);

    // 代码行：输入 + 预设 + 执行
    var form = Core.element("form", "pq-obj__run");
    form.addEventListener("submit", function (event) { event.preventDefault(); execute(line.value); });
    var lineLabel = Core.element("label", "pq-obj__line-label");
    lineLabel.appendChild(Core.element("span", "pq-obj__line-text", "代码行："));
    var line = document.createElement("input");
    line.type = "text";
    line.className = "pq-obj__line";
    line.setAttribute("data-pq-obj-line", "");
    line.setAttribute("aria-label", "代码行");
    line.placeholder = 'a = "hello"';
    line.value = PRESETS[0];
    line.autocomplete = "off";
    line.spellcheck = false;
    lineLabel.appendChild(line);
    form.appendChild(lineLabel);
    var go = Core.button("执行 →", "pq-btn pq-btn--primary pq-obj__go");
    go.type = "submit";
    go.setAttribute("data-pq-obj-run", "");
    form.appendChild(go);
    var presets = Core.element("div", "pq-obj__presets");
    presets.setAttribute("role", "group");
    presets.setAttribute("aria-label", "预设语句");
    PRESETS.forEach(function (statement) {
      var chip = Core.button(statement, "pq-obj__preset", function () { line.value = statement; execute(statement); });
      chip.setAttribute("data-pq-obj-preset", "");
      chip.setAttribute("aria-label", "执行：" + statement);
      presets.appendChild(chip);
    });
    form.appendChild(presets);
    root.appendChild(form);

    // 主区：三维内存空间 | 信息卡 + 堆
    var main = Core.element("div", "pq-obj__main");
    var space = Core.element("section", "pq-obj__space");
    space.setAttribute("aria-label", "三维内存空间");
    var viewport = Core.element("div", "pq-obj__viewport");
    viewport.setAttribute("data-pq-obj-viewport", "");
    viewport.setAttribute("tabindex", "0");
    viewport.setAttribute("role", "group");
    viewport.setAttribute("aria-label", "三维内存空间：方向键旋转视角，+ 放大，- 缩小，0 复位；也可以拖拽旋转、滚轮缩放、点击对象查看信息卡");
    var canvas = document.createElement("canvas");
    canvas.className = "pq-obj__canvas";
    canvas.setAttribute("data-pq-obj-canvas", "");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "三维内存空间：还没有对象");
    viewport.appendChild(canvas);
    var cam = Core.element("div", "pq-obj__cam");
    cam.setAttribute("role", "group");
    cam.setAttribute("aria-label", "视角控制");
    [["left", "⟲ 左转", "向左旋转视角"], ["right", "右转 ⟳", "向右旋转视角"], ["up", "↥ 俯视", "抬高视角俯视"], ["down", "↧ 仰视", "压低视角仰视"]].forEach(function (spec) {
      var b = Core.button(spec[1], "pq-obj__btn", function () { rotate(spec[0]); });
      b.setAttribute("data-pq-obj-rot", spec[0]);
      b.setAttribute("aria-label", spec[2]);
      b.title = spec[2];
      cam.appendChild(b);
    });
    [["in", "＋ 放大", ZOOM_IN], ["out", "－ 缩小", ZOOM_OUT]].forEach(function (spec) {
      var b = Core.button(spec[1], "pq-obj__btn", function () { orbit.tR = clamp(orbit.tR * spec[2], R_MIN, R_MAX); syncOrbit(); kick(); });
      b.setAttribute("data-pq-obj-zoom", spec[0]);
      cam.appendChild(b);
    });
    var camReset = Core.button("复位视角", "pq-obj__btn", function () { orbit.tTheta = HOME.theta; orbit.tPhi = HOME.phi; orbit.tR = HOME.r; syncOrbit(); kick(); });
    camReset.setAttribute("data-pq-obj-cam", "");
    cam.appendChild(camReset);
    viewport.appendChild(cam);
    space.appendChild(viewport);
    var hint = Core.element("p", "pq-obj__hint", "🖱 拖拽旋转 · 滚轮缩放 · 点击对象查看信息卡 · 画布聚焦后方向键旋转、+ − 缩放");
    space.appendChild(hint);
    var ns = Core.element("dl", "pq-obj__ns");
    ns.setAttribute("data-pq-obj-namespace", "");
    ns.setAttribute("aria-label", "命名空间");
    space.appendChild(ns);
    main.appendChild(space);

    var side = Core.element("aside", "pq-obj__side");
    var inspectBox = Core.element("div", "pq-obj__inspect");
    inspectBox.setAttribute("data-pq-obj-inspect", "");
    inspectBox.setAttribute("data-pq-obj-inspect-state", "none");
    var inspectTitle = Core.element("div", "pq-obj__inspect-head");
    inspectTitle.appendChild(Core.element("h3", "pq-obj__h3", "🔍 对象信息卡"));
    var inspectClose = Core.button("✕", "pq-obj__inspect-close", function () { inspect(null); });
    inspectClose.setAttribute("data-pq-obj-inspect-close", "");
    inspectClose.setAttribute("aria-label", "关闭信息卡");
    inspectTitle.appendChild(inspectClose);
    inspectBox.appendChild(inspectTitle);
    var inspectBody = Core.element("dl", "pq-obj__inspect-rows");
    inspectBox.appendChild(inspectBody);
    side.appendChild(inspectBox);
    var heapPanel = Core.element("div", "pq-obj__heap");
    heapPanel.appendChild(Core.element("h3", "pq-obj__h3", "堆里的对象"));
    var heap = Core.element("ol", "pq-obj__heap-list");
    heap.setAttribute("data-pq-obj-heap", "");
    heapPanel.appendChild(heap);
    heapPanel.appendChild(Core.element("p", "pq-obj__heap-note", "点一个对象看信息卡；失去全部名字的对象会变虚影。"));
    side.appendChild(heapPanel);
    main.appendChild(side);
    root.appendChild(main);

    var log = Core.element("ol", "pq-obj__log");
    log.setAttribute("data-pq-obj-log", "");
    log.setAttribute("aria-label", "执行记录");
    root.appendChild(log);
    var caption = Core.element("p", "pq-obj__caption");
    caption.setAttribute("data-pq-obj-caption", "");
    caption.setAttribute("role", "status");
    caption.setAttribute("aria-live", "polite");
    root.appendChild(caption);
    function cap(lead, text) {
      Core.clear(caption);
      caption.appendChild(Core.element("b", "", lead));
      caption.appendChild(document.createTextNode(text));
    }
    cap("操作说明：", "逐条执行语句，看对象在内存空间里诞生、名字连过去。先点「a = \"hello\"」，再点「b = a」数一数有几个对象；然后试试「a = \"world\"」与「a is c」「a == c」。");
    syncDom();   // 初始态：信息卡 / 堆 / 命名空间的占位说明

    /* ---------- 相机 / 交互 ---------- */
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function syncOrbit() {
      root.setAttribute("data-pq-obj-orbit", orbit.tTheta.toFixed(3) + " " + orbit.tPhi.toFixed(3) + " " + orbit.tR.toFixed(3));
    }
    function rotate(key) {
      if (key === "left") orbit.tTheta += ROT_STEP;
      else if (key === "right") orbit.tTheta -= ROT_STEP;
      else if (key === "up") orbit.tPhi = clamp(orbit.tPhi - ROT_STEP * 0.6, PHI_MIN, PHI_MAX);
      else orbit.tPhi = clamp(orbit.tPhi + ROT_STEP * 0.6, PHI_MIN, PHI_MAX);
      syncOrbit();
      kick();
    }
    syncOrbit();
    viewport.addEventListener("keydown", function (event) {
      var k = event.key;
      if (k === "ArrowLeft" || k === "ArrowRight" || k === "ArrowUp" || k === "ArrowDown") { event.preventDefault(); rotate(k === "ArrowLeft" ? "left" : k === "ArrowRight" ? "right" : k === "ArrowUp" ? "up" : "down"); }
      else if (k === "+" || k === "=") { event.preventDefault(); orbit.tR = clamp(orbit.tR * ZOOM_IN, R_MIN, R_MAX); syncOrbit(); kick(); }
      else if (k === "-" || k === "_") { event.preventDefault(); orbit.tR = clamp(orbit.tR * ZOOM_OUT, R_MIN, R_MAX); syncOrbit(); kick(); }
      else if (k === "0" || k === "Home") { event.preventDefault(); orbit.tTheta = HOME.theta; orbit.tPhi = HOME.phi; orbit.tR = HOME.r; syncOrbit(); kick(); }
    });
    function onPointerDown(event) {
      drag = { x: event.clientX, y: event.clientY, moved: 0, id: event.pointerId };
      try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* 不支持捕获时照常拖 */ }
    }
    function onPointerMove(event) {
      if (!drag) return;
      var dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      drag.x = event.clientX; drag.y = event.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
      orbit.tTheta -= dx * 0.006;
      orbit.tPhi = clamp(orbit.tPhi - dy * 0.005, PHI_MIN, PHI_MAX);
      syncOrbit();
      kick();
    }
    function onPointerUp(event) {
      if (!drag) return;
      var wasTap = drag.moved < 6;
      drag = null;
      if (wasTap) pick(event);
    }
    function onWheel(event) { event.preventDefault(); orbit.tR = clamp(orbit.tR + event.deltaY * 0.02, R_MIN, R_MAX); syncOrbit(); kick(); }
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", function () { drag = null; });
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", function (event) { event.preventDefault(); });

    function pick(event) {
      if (!raycaster) return;
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      var meshes = state.objects.map(function (o) { return o.mesh; });
      var hits = raycaster.intersectObjects(meshes);
      if (hits.length) inspect(hits[0].object.userData.obj, true);
    }
    function project(id) {
      var obj = byId(id);
      if (!obj || !camera) return null;
      var p = obj.mesh.position.clone().project(camera);
      var rect = canvas.getBoundingClientRect();   // 舞台被 CSS transform 缩放：返回包围盒坐标，而不是布局像素
      return { x: (p.x + 1) / 2 * rect.width, y: (1 - p.y) / 2 * rect.height, z: p.z };
    }

    /* ---------- 版式 / 可见性 ---------- */
    function layout() {
      var w = root.clientWidth;
      root.setAttribute("data-pq-obj-layout", !w || w < STACK_WIDTH ? "stack" : w < WIDE_WIDTH ? "mid" : "wide");
      sizeCanvas();
    }
    function sizeCanvas() {
      if (!renderer) return;
      var w = viewport.clientWidth, h = viewport.clientHeight;
      if (!w || !h) return;
      var scale = ctx.game && ctx.game.scale > 0 ? ctx.game.scale : 1;  // 舞台缩放：画布按真实设备像素渲染
      renderer.setPixelRatio(clamp((window.devicePixelRatio || 1) * scale, 1, MAX_PIXEL_RATIO));
      renderer.setSize(w, h, false);
      // r185 起 setSize 把画布像素向下取整、把 GL 视口四舍五入：CSS 尺寸 × 像素比带小数时（舞台缩放 × 设备像素比常如此），
      // 视口比绘图缓冲宽 / 高出 1px，画面被拉伸约 0.1%、边缘错开半个像素。把视口钉回画布的像素尺寸
      var pr = renderer.getPixelRatio(), cv = renderer.domElement;
      renderer.setViewport(0, 0, cv.width / pr, cv.height / pr);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      kick();
    }
    if (window.ResizeObserver) { live.ro = new ResizeObserver(function () { layout(); }); live.ro.observe(root); }
    else window.addEventListener("resize", layout);
    document.addEventListener("visibilitychange", onVisibility);
    function onVisibility() { if (document.hidden) pause(); else resume(); }
    if (window.IntersectionObserver) {
      live.io = new IntersectionObserver(function (entries) { entries.forEach(function (e) { if (e.isIntersecting) resume(); else pause(); }); });
      live.io.observe(viewport);
    }
    function pause() { live.paused = true; if (live.raf) { cancelAnimationFrame(live.raf); live.raf = 0; } }
    function resume() { live.paused = false; kick(); }
    function kick() { if (!live.raf && !live.paused && !live.destroyed && renderer) live.raf = requestAnimationFrame(frame); }
    layout();

    /* ---------- 信息卡 / 面板同步 ---------- */
    function byId(id) { for (var i = 0; i < state.objects.length; i++) if (state.objects[i].id === id) return state.objects[i]; return null; }
    function namesOf(obj) { return state.nameOrder.filter(function (n) { return state.names[n] === obj; }); }
    function idHex(obj) { return "0x" + (0x3f2a10 + 137 * obj.id).toString(16); }   // 原件：idCounter += 137
    function row(dl, term, value, attr) {
      var wrap = Core.element("div", "pq-obj__row");
      wrap.appendChild(Core.element("dt", "", term));
      var dd = Core.element("dd", "", value);
      if (attr) dd.setAttribute(attr, "");
      wrap.appendChild(dd);
      dl.appendChild(wrap);
      return dd;
    }
    function inspect(obj, bounce) {
      inspected = obj;
      inspectBox.setAttribute("data-pq-obj-inspect-state", obj ? "open" : "none");
      Core.clear(inspectBody);
      Array.prototype.forEach.call(heap.querySelectorAll("[data-pq-obj-orb]"), function (b) {
        b.setAttribute("aria-pressed", obj && Number(b.getAttribute("data-pq-obj-orb")) === obj.id ? "true" : "false");
      });
      if (!obj) {
        inspectBody.appendChild(Core.element("div", "pq-obj__placeholder", "点击画布里的对象，或在「堆里的对象」里选一个，查看它的类型、身份与值。"));
        return;
      }
      row(inspectBody, "type()", TYPES[obj.type].label, "data-pq-obj-inspect-type");
      row(inspectBody, "id()", idHex(obj), "data-pq-obj-inspect-id");
      row(inspectBody, "value", obj.value, "data-pq-obj-inspect-value");
      row(inspectBody, "可变?", TYPES[obj.type].mutable ? "可变 mutable" : "不可变 immutable", "data-pq-obj-inspect-mutable");
      row(inspectBody, "常用方法", TYPES[obj.type].methods);
      var names = namesOf(obj);
      row(inspectBody, "绑定的名字", names.length ? names.join(" ") : (obj.reachable ? "（被列表持有引用）" : "（无——等待回收）"), "data-pq-obj-inspect-names");
      if (obj.type === "list") row(inspectBody, "持有的引用", obj.elements.map(function (el) { return "#" + el.id + " " + el.value; }).join(" · ") || "（空）");
      if (bounce) pulse(obj);
    }
    function pulse(obj) {   // 信息卡打开时对象弹一下（原件 elastic 缩放）
      if (reduced() || !obj.mesh) return;
      animate(500, function (k) { var s = 1 + 0.25 * (1 - k) * Math.cos(k * 6 * Math.PI) * (1 - k); obj.mesh.scale.setScalar(obj.baseScale * s); }, function () { obj.mesh.scale.setScalar(obj.baseScale); });
    }
    function syncDom() {
      root.setAttribute("data-pq-obj-objects", String(state.objects.length));
      root.setAttribute("data-pq-obj-names", String(state.nameOrder.length));
      canvas.setAttribute("aria-label", "三维内存空间：" + state.objects.length + " 个对象、" + state.nameOrder.length + " 个名字");
      Core.clear(ns);
      state.nameOrder.forEach(function (n) {
        var obj = state.names[n];
        var wrap = Core.element("div", "pq-obj__ns-row is-" + obj.type);
        wrap.setAttribute("data-pq-obj-name", n);
        wrap.setAttribute("data-pq-obj-target", String(obj.id));
        wrap.appendChild(Core.element("dt", "", n));
        wrap.appendChild(Core.element("dd", "", "→ #" + obj.id + " " + TYPES[obj.type].label + " " + obj.value));
        ns.appendChild(wrap);
      });
      if (!state.nameOrder.length) ns.appendChild(Core.element("div", "pq-obj__placeholder", "命名空间还是空的：执行一条赋值语句，名字会出现在这里并连向对象。"));
      Core.clear(heap);
      state.objects.forEach(function (obj) {
        var li = Core.element("li", "pq-obj__heap-item" + (obj.reachable ? "" : " is-ghost"));
        var names = namesOf(obj);
        var b = Core.button("#" + obj.id + " " + TYPES[obj.type].label + " " + obj.value + (names.length ? " · " + names.join(" ") : ""), "pq-obj__orb is-" + obj.type, function () { inspect(obj, true); });
        b.setAttribute("data-pq-obj-orb", String(obj.id));
        b.setAttribute("data-pq-obj-type", obj.type);
        b.setAttribute("data-pq-obj-value", obj.value);
        b.setAttribute("aria-pressed", inspected === obj ? "true" : "false");
        b.title = (obj.reachable ? "" : "没有名字指向它了（等待回收）；") + "type " + obj.type + "，id " + idHex(obj);
        li.appendChild(b);
        heap.appendChild(li);
      });
      if (!state.objects.length) heap.appendChild(Core.element("li", "pq-obj__placeholder", "堆里还没有对象。"));
      inspect(inspected, false);   // 名字 / 可达性变了：信息卡跟着重算（没有选中对象时显示占位说明）
    }
    function addLog(kind, statement, summary, verdicts) {
      var li = Core.element("li", "pq-obj__entry");
      li.setAttribute("data-pq-obj-entry", "");
      li.setAttribute("data-pq-obj-kind", kind);
      Array.prototype.forEach.call(log.children, function (el) { el.removeAttribute("aria-current"); });
      li.setAttribute("aria-current", "true");
      var code = Core.element("code", "pq-obj__code", statement);
      code.setAttribute("data-pq-obj-code", "");
      li.appendChild(code);
      if (summary) li.appendChild(Core.element("span", "pq-obj__summary", summary));
      (verdicts || []).forEach(function (v) {
        var chip = Core.element("span", "pq-obj__verdict " + (v.value ? "is-true" : "is-false"), v.expr + " → " + (v.value ? "True" : "False"));
        chip.setAttribute("data-pq-obj-verdict", "");
        chip.setAttribute("data-pq-expr", v.expr);
        chip.setAttribute("data-pq-value", v.value ? "true" : "false");
        li.appendChild(chip);
      });
      log.appendChild(li);
      while (log.children.length > 40) log.removeChild(log.firstChild);
      log.scrollTop = log.scrollHeight;   // 记录只占几行高：最新的那条始终看得见
    }

    /* ---------- 语句执行（纯逻辑；场景部分在 scene 里接管） ---------- */
    function execute(raw) {
      var statement = String(raw || "").trim();
      var stmt = parseStatement(statement);
      if (stmt.kind === "empty") { cap("提示：", "先在代码行里写一条语句，或点一个预设。"); return; }
      if (stmt.kind === "error") { failStatement(statement, stmt.message); return; }

      var summary = "", notes = "", verdicts = [];
      if (stmt.kind === "assign" || stmt.kind === "alias" || stmt.kind === "list") {
        var obj;
        if (stmt.kind === "alias") {
          var src = state.names[stmt.value];
          if (!src) { failStatement(statement, "", "NameError: name '" + stmt.value + "' is not defined —— 内存空间里还没有叫 " + stmt.value + " 的名字，先执行 " + stmt.value + " = … 再赋给别的名字。"); return; }
          obj = src;
        } else if (stmt.kind === "list") {
          obj = createObject("list", stmt.value);
          stmt.items.forEach(function (item) { var el = createObject(item.type, item.value); obj.elements.push(el); addElementLine(obj, el); });
        } else {
          obj = createObject(stmt.type, stmt.value);
        }
        var prev = state.names[stmt.name], isNew = !prev;
        bind(stmt.name, obj);
        var meta = TYPES[obj.type];
        if (stmt.kind === "list") {
          summary = "创建 list 对象 #" + obj.id + "（元素 " + obj.elements.length + " 个 int 对象由它持有引用），绑定 " + stmt.name;
          notes = "列表也是对象（紫色立方体），它的元素是引用：" + obj.elements.length + " 个小蓝球是 int 对象 " + stmt.items.map(function (it) { return it.value; }).join(" 和 ") + "，被列表持有引用。";
          if (!isNew) notes += " " + stmt.name + " 原来连着的 #" + prev.id + " 现在换成了 #" + obj.id + "。";
        } else if (stmt.kind === "alias") {
          summary = "不新建对象：" + stmt.name + " 连向 #" + obj.id + "（和 " + stmt.value + " 同一个）";
          notes = stmt.name + " = " + stmt.value + " 不创建新对象——只是在命名空间里多了一个名字，指向同一个" + meta.zh + "对象。两个名字、一个对象。";
          if (!isNew) notes += "（" + stmt.name + " 原来连着的 #" + prev.id + " 没有动。）";
        } else {
          summary = "创建 " + meta.label + " 对象 #" + obj.id + "，绑定 " + stmt.name;
          if (isNew) {
            notes = "赋值语句永远做两件事：创建对象（右侧）→ 绑定名字（左侧）。" + (obj.type === "float" ? "浮点数对象（" + meta.zh + "）同样位于堆中。" : meta.zh + "就是那个 " + meta.label + " 对象，漂浮在堆内存里。");
          } else {
            var still = namesOf(prev).length > 0;
            notes = stmt.name + " 原来连着的对象 #" + prev.id + (still ? "还在（" + namesOf(prev).join("、") + " 仍绑着它）——赋值只是让名字换一根线，指向新建的 #" + obj.id + "。" : "再没有任何名字指向它——变成垃圾，等待回收（画布里成了虚影）；" + stmt.name + " 现在连向新建的 #" + obj.id + "。");
          }
          var twin = state.objects.some(function (o) { return o !== obj && o.type === obj.type && valuesEqual(o, obj); });
          if (twin && obj.type === "str") notes += " 字符串驻留（intern）小知识：相同字面量可能复用同一个对象——看动画里 " + stmt.name + " 连到的是老对象还是新对象（这个演示里每个字面量都新建对象）。";
        }
      } else if (stmt.kind === "append") {
        var list = state.names[stmt.target], arg = state.names[stmt.arg];
        if (!list) { failStatement(statement, "", "NameError: name '" + stmt.target + "' is not defined —— 先执行 " + stmt.target + " = [1, 2] 建一个列表。"); return; }
        if (list.type !== "list") { failStatement(statement, "", "AttributeError: '" + list.type + "' object has no attribute 'append' —— 只有列表（紫色立方体）才有 append。"); return; }
        if (!arg) { failStatement(statement, "", "NameError: name '" + stmt.arg + "' is not defined —— 内存空间里还没有叫 " + stmt.arg + " 的名字。"); return; }
        list.elements.push(arg);
        addElementLine(list, arg);
        refreshReachability();
        summary = "列表 #" + list.id + " 多了一个元素 → #" + arg.id + "（不新建对象）";
        notes = "append 为列表 " + stmt.target + " 新增一个元素，引用的正是 " + stmt.arg + " 指向的" + TYPES[arg.type].zh + "对象——对象被共享了；改列表影响不到它（" + (TYPES[arg.type].mutable ? "但两个名字连着的同一个可变对象改谁都看得见" : TYPES[arg.type].label + " 不可变") + "）。";
      } else if (stmt.kind === "compare") {
        var missing = null;
        stmt.exprs.forEach(function (ex) {
          var operand = !state.names[ex.left] ? ex.left : !state.names[ex.right] ? ex.right : null;
          if (operand && !missing) missing = operand;
        });
        if (missing) { failStatement(statement, "", "NameError: name '" + missing + "' is not defined —— 内存空间里还没有叫 " + missing + " 的名字。"); return; }
        stmt.exprs.forEach(function (ex) {
          var l = state.names[ex.left], r = state.names[ex.right];
          var same = l === r, eq = valuesEqual(l, r), value, text;
          if (ex.op === "is" || ex.op === "is not") { value = ex.op === "is" ? same : !same; text = "is 比较身份（是不是同一个对象）"; }
          else { value = ex.op === "==" ? eq : !eq; text = "== 比较对象的值"; }
          var detail = ex.op === "is" || ex.op === "is not"
            ? (same ? "两个名字连向同一个对象 #" + l.id : "它们是两个不同的对象（#" + l.id + " 与 #" + r.id + "）" + (eq ? "，虽然值相等、身份不同" : ""))
            : (same ? ex.left + "、" + ex.right + " 本来就指向同一个对象 #" + l.id : (eq ? "两个对象的值相等，但身份不同（" + ex.left + " is " + ex.right + " 为 False）" : l.value + " 与 " + r.value + " 不相等"));
          verdicts.push({ expr: ex.left + " " + ex.op + " " + ex.right, value: value });
          notes += (notes ? " " : "") + ex.left + " " + ex.op + " " + ex.right + " → " + (value ? "True" : "False") + "：" + text + "——" + detail + "。";
        });
        if (!verdicts.length) return;
        var hasEqTrueIsFalse = stmt.exprs.some(function (ex, i) { return ex.op === "==" && verdicts[i].value; }) && stmt.exprs.some(function (ex, i) { return ex.op === "is" && !verdicts[i].value; });
        if (hasEqTrueIsFalse) notes += " 值相等但身份不同时 == True、is False。结论：判断 None 用 is，比较内容用 ==。";
        summary = verdicts.map(function (v) { return v.expr + " → " + (v.value ? "True" : "False"); }).join("；");
      }
      notes += " 到现在为止：" + state.objects.length + " 个对象、" + state.nameOrder.length + " 个名字。";
      highlight(stmt);
      addLog(stmt.kind, statement, summary, verdicts);
      cap(statement + " — ", notes);
      line.value = statement;
      syncDom();
      kick();
    }
    function failStatement(statement, message, nameError) {
      var text = nameError || "看不懂这条语句。演示只支持 " + SUPPORTED + "。" + (message ? "（" + message + "）" : "");
      addLog("error", statement, text, []);
      cap(statement + " — ", text);
      syncDom();
    }

    /* ---------- 场景：three ---------- */
    // 浮空文字：对象标签用墨字 + 羊皮纸光晕（原件的发光字），名字标签加羊皮纸名牌
    function textSprite(text, colorCss, height, fontPx, plate) {
      var c = document.createElement("canvas");
      var pad = 12, measure = c.getContext("2d");
      measure.font = "700 " + fontPx + "px " + MONO;
      c.width = Math.ceil(measure.measureText(text).width) + pad * 2;
      c.height = fontPx * 1.6;
      var g = c.getContext("2d");
      g.font = "700 " + fontPx + "px " + MONO;
      g.textAlign = "center";
      g.textBaseline = "middle";
      if (plate) {
        g.fillStyle = "rgba(248, 240, 222, 0.96)";
        roundRect(g, 2, 2, c.width - 4, c.height - 4, 10);
        g.fill();
        g.lineWidth = 3;
        g.strokeStyle = "rgba(43, 29, 14, 0.85)";
        roundRect(g, 2, 2, c.width - 4, c.height - 4, 10);
        g.stroke();
      } else {
        g.shadowColor = "rgba(243, 231, 201, 0.95)";
        g.shadowBlur = 10;
      }
      g.fillStyle = colorCss;
      g.fillText(text, c.width / 2, c.height / 2 + 1);
      var tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace; // 文字 / 名牌是颜色贴图，走内置 SpriteMaterial 的色彩管线：按 sRGB 解码后墨色才是墨色（不标会被当线性值再编码、发灰）
      tex.minFilter = THREE.LinearFilter;
      var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      sp.scale.set(height * c.width / c.height, height, 1);
      return sp;
    }
    function roundRect(g, x, y, w, h, r) {
      g.beginPath();
      g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
      g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
      g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
      g.closePath();
    }
    function makeGlowTexture() {
      var c = document.createElement("canvas");
      c.width = c.height = 128;
      var g = c.getContext("2d");
      var grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
      grad.addColorStop(0, "rgba(255,255,255,0.95)");
      grad.addColorStop(0.35, "rgba(255,255,255,0.35)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      var tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace; // 光晕是颜色贴图（白色径向渐变，标记与否像素相同；与文字贴图同一口径）
      tex.minFilter = THREE.LinearFilter;
      return tex;
    }
    function toon(color) {
      var m = new THREE.MeshToonMaterial({ color: color, gradientMap: gradientMap, transparent: true });
      m.flatShading = true;
      return m;
    }
    function inkHull(geometry, scale) {   // 反壳描边：背面放大的墨色壳 = 2px 墨线
      var m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, transparent: true });
      var mesh = new THREE.Mesh(geometry, m);
      mesh.scale.setScalar(scale);
      return mesh;
    }
    function buildScene(T) {
      THREE = T;
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: "low-power" });
      renderer.setClearColor(PARCHMENT, 1);
      scene = new THREE.Scene();
      scene.fog = new THREE.Fog(FOG, 40, 110);
      camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
      raycaster = new THREE.Raycaster();
      pointer = new THREE.Vector2();
      scene.add(new THREE.HemisphereLight(0xfff6e0, PARCHMENT_DEEP, LIGHT_FILL));
      var key = new THREE.DirectionalLight(0xfff0d0, LIGHT_KEY);
      key.position.set(6, 10, 8);
      scene.add(key);
      var rim = new THREE.PointLight(0x6b3fa0, LIGHT_RIM, 60);   // 王城紫的轮廓光（原件的紫色 rim）
      rim.position.set(-8, -4, -10);
      scene.add(rim);
      // 三阶卡通色阶（与地图道具同一 gradientMap 形状）；色阶是数据（亮度档位），不做 sRGB 解码
      gradientMap = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 170, 170, 170, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat);
      gradientMap.colorSpace = THREE.NoColorSpace;
      gradientMap.minFilter = gradientMap.magFilter = THREE.NearestFilter;
      gradientMap.needsUpdate = true;
      // 羊皮纸地面 + 网格
      floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.MeshBasicMaterial({ color: PARCHMENT_DEEP }));
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = GRID_Y - 0.02;
      scene.add(floor);
      grid = new THREE.GridHelper(60, 40, BRASS, GRID_MINOR);
      grid.position.y = GRID_Y;
      grid.material.transparent = true;
      grid.material.opacity = 0.75;
      scene.add(grid);
      // 星尘：固定种子的金色微点
      var pos = [], rnd = 20261202;
      function next() { rnd = (rnd * 1664525 + 1013904223) >>> 0; return rnd / 4294967296; }
      for (var i = 0; i < 180; i++) pos.push((next() - 0.5) * 90, (next() - 0.5) * 40 + 4, (next() - 0.5) * 90);
      var dust = new THREE.BufferGeometry();
      dust.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      motes = new THREE.Points(dust, new THREE.PointsMaterial({ color: BRASS, size: 0.14, transparent: true, opacity: 0.45, depthWrite: false }));
      scene.add(motes);
      glowTex = makeGlowTexture();
      updateCamera(1);
      sizeCanvas();
      kick();
    }

    /* ---------- 对象 / 名字 / 引用线 ---------- */
    function createObject(type, value) {
      var id = state.nextId++;
      var meta = TYPES[type];
      var obj = { id: id, type: type, value: value, elements: [], reachable: true, baseScale: 1, mesh: null };
      state.objects.push(obj);
      if (!renderer) return obj;
      var p = slot(id - 1);
      var geo = geometryOf(THREE, type, meta.size);
      obj.mesh = new THREE.Mesh(geo, toon(meta.color));
      obj.mesh.position.set(p[0], p[1], p[2]);
      obj.mesh.rotation.set(0.2, (id * 0.7) % (Math.PI * 2), 0);   // 每个对象起始朝向不同，自转时错落
      obj.mesh.userData.obj = obj;
      var hull = inkHull(geo, type === "list" ? 1.04 : 1.08);
      obj.mesh.add(hull);
      obj.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: meta.color, transparent: true, opacity: 0.3, depthWrite: false }));
      obj.glow.scale.setScalar(type === "list" ? 7 : 5);
      scene.add(obj.glow);
      obj.glow.position.copy(obj.mesh.position);
      obj.label = textSprite(meta.label + "·" + value, INK_CSS, 0.95, 34, false);
      obj.label.position.set(p[0], p[1] + 2.0, p[2]);
      scene.add(obj.label);
      scene.add(obj.mesh);
      // 出生：原件的 back.out 回弹（动效减弱：落定即停）
      obj.mesh.scale.setScalar(reduced() ? 1 : 0.01);
      obj.glow.material.opacity = reduced() ? 0.3 : 0;
      obj.label.material.opacity = reduced() ? 1 : 0;
      if (!reduced()) {
        animate(BIRTH_MS, function (k) {
          obj.mesh.scale.setScalar(backOut(k));
          obj.glow.material.opacity = 0.3 * Math.min(1, k * 1.4);
          obj.label.material.opacity = Math.max(0, Math.min(1, (k - 0.3) / 0.5));
          obj.label.position.y = p[1] + 2.0 + 1.3 * (1 - k);
        }, function () { obj.mesh.scale.setScalar(1); obj.glow.material.opacity = 0.3; obj.label.material.opacity = 1; obj.label.position.y = p[1] + 2.0; });
      }
      refreshReachability();
      return obj;
    }
    function nameY(order) {
      var n = state.nameOrder.length;
      var gap = n > 1 ? Math.min(NAME_GAP, NAME_SPAN / (n - 1)) : NAME_GAP;
      return NAME_TOP - order * gap;
    }
    function bind(name, obj) {
      var prev = state.names[name];
      state.names[name] = obj;
      if (!prev) state.nameOrder.push(name);
      if (!renderer) return;
      var entry = nameGroups[name];
      if (!entry) {
        entry = nameGroups[name] = { line: null, anim: null };
        var plateGeo = new THREE.BoxGeometry(2.3, 1.25, 0.3);
        entry.group = new THREE.Group();
        var plate = new THREE.Mesh(plateGeo, toon(PARCHMENT_LIGHT));
        entry.group.add(plate);
        entry.group.add(inkHull(plateGeo, 1.06));
        entry.sprite = textSprite(name, INK_CSS, 1.15, 40, true);
        entry.sprite.position.set(0, 0, 0.2);
        entry.group.add(entry.sprite);
        entry.group.position.set(NAME_X, nameY(state.nameOrder.indexOf(name)), NAME_Z);
        scene.add(entry.group);
        entry.group.scale.setScalar(reduced() ? 1 : 0.01);
        if (!reduced()) animate(500, function (k) { entry.group.scale.setScalar(backOut(k)); }, function () { entry.group.scale.setScalar(1); });
      }
      layoutNames();
      // 连线：新建 → 从名字生长；换绑 → 线从老对象滑到新对象
      if (prev && prev !== obj) {
        if (entry.line) { disposeLine(entry.line); entry.line = null; }
        entry.line = buildLine(entry.group.position, obj.mesh.position, TYPES[obj.type].css, reduced() ? null : { from: prev.mesh.position, dur: REBIND_MS });
      } else if (!entry.line) {
        entry.line = buildLine(entry.group.position, obj.mesh.position, TYPES[obj.type].css, reduced() ? null : { grow: true, dur: DRAW_MS });
      } else {
        recolorLine(entry.line, TYPES[obj.type].css);
      }
      refreshReachability();
    }
    function layoutNames() {   // 名字多了就压紧间距；所有连线跟着重算
      state.nameOrder.forEach(function (n, i) {
        var g = nameGroups[n];
        if (g) g.group.position.y = nameY(i);
      });
      rebuildLines();
    }
    function addElementLine(list, el) {
      if (!renderer) return;
      var line = buildLine(list.mesh.position, el.mesh.position, TYPES[el.type].css, reduced() ? null : { grow: true, dur: DRAW_MS, delay: 250 });
      line.offset = { x: 1.1, y: list.elements.length === 1 ? -0.4 : 0.5, z: 1.1 };   // 原件：从立方体的角上引出
      line.list = list; line.el = el;
      elementLines.push(line);
      rebuildLine(line);
    }
    function curveBetween(a, b, offset) {
      var from = offset ? a.clone().add(new THREE.Vector3(offset.x, offset.y, offset.z)) : a.clone();
      var mid = from.clone().lerp(b, 0.5);
      mid.y += 0.6; mid.z -= 1.4;
      return new THREE.QuadraticBezierCurve3(from, mid, b);
    }
    function buildLine(from, to, colorCss, anim) {
      var group = new THREE.Group();
      var curve = anim && anim.from ? curveBetween(from, anim.from) : curveBetween(from, to);
      var geo = new THREE.TubeGeometry(curve, 40, 0.07, 6, false);
      var tube = new THREE.Mesh(geo, new THREE.MeshToonMaterial({ color: new THREE.Color(colorCss), gradientMap: gradientMap }));
      var hullGeo = new THREE.TubeGeometry(curve, 40, 0.11, 6, false);
      var hull = new THREE.Mesh(hullGeo, new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide }));
      group.add(hull); group.add(tube);
      scene.add(group);
      var line = { group: group, tube: tube, hull: hull, color: colorCss, progress: 1 };
      if (anim && anim.grow) {
        var delay = anim.delay || 0;
        line.progress = 0;
        setProgress(line, 0);
        later(function () { animate(anim.dur, function (k) { line.progress = easeInOut(k); setProgress(line, line.progress); }, function () { line.progress = 1; setProgress(line, 1); }); }, delay);
      }
      if (anim && anim.from) {
        animate(anim.dur, function (k) {
          var end = anim.from.clone().lerp(to, easeInOut(k));
          rebuildCurve(line, from, end);
        }, function () { rebuildCurve(line, from, to); });
      }
      return line;
    }
    function setProgress(line, p) {
      var count = line.tube.geometry.index.count;
      line.tube.geometry.setDrawRange(0, Math.floor(count * p));
      line.hull.geometry.setDrawRange(0, Math.floor(line.hull.geometry.index.count * p));
    }
    function rebuildCurve(line, from, to) {
      var curve = curveBetween(from, to, line.offset);
      line.tube.geometry.dispose();
      line.hull.geometry.dispose();
      line.tube.geometry = new THREE.TubeGeometry(curve, 40, 0.07, 6, false);
      line.hull.geometry = new THREE.TubeGeometry(curve, 40, 0.11, 6, false);
      setProgress(line, line.progress);
    }
    function rebuildLine(line) {
      var from = line.list ? line.list.mesh.position : null, to = line.el ? line.el.mesh.position : null;
      if (from && to) rebuildCurve(line, from, to);
    }
    function rebuildLines() {
      state.nameOrder.forEach(function (n) {
        var g = nameGroups[n], obj = state.names[n];
        if (g && g.line && obj && !g.anim) rebuildCurve(g.line, g.group.position, obj.mesh.position);
      });
    }
    function recolorLine(line, colorCss) { line.tube.material.color.set(colorCss); }
    function disposeLine(line) {
      scene.remove(line.group);
      line.tube.geometry.dispose(); line.hull.geometry.dispose();
      line.tube.material.dispose(); line.hull.material.dispose();
      if (line.list) elementLines = elementLines.filter(function (l) { return l !== line; });
    }
    function refreshReachability() {
      if (!renderer) return;
      var seen = {}, queue = state.nameOrder.map(function (n) { return state.names[n]; });
      while (queue.length) {
        var o = queue.shift();
        if (!o || seen[o.id]) continue;
        seen[o.id] = true;
        o.elements.forEach(function (el) { queue.push(el); });
      }
      state.objects.forEach(function (o) {
        var reach = !!seen[o.id];
        if (o.reachable === reach) return;
        o.reachable = reach;
        setGhost(o, !reach);
      });
    }
    function setGhost(obj, ghost) {
      obj.mesh.material.opacity = ghost ? 0.3 : 1;
      obj.mesh.children[0].material.opacity = ghost ? 0.3 : 1;   // 墨线壳与本体一起变虚
      obj.mesh.children[0].material.transparent = true;
      obj.glow.visible = !ghost;
      obj.label.material.opacity = ghost ? 0.35 : 1;
    }
    function highlight(stmt) {   // 刚执行到的对象 / 名字闪一下
      if (reduced() || !renderer) return;
      var targets = [];
      if (stmt.kind === "compare") stmt.exprs.forEach(function (ex) { targets.push(state.names[ex.left], state.names[ex.right]); });
      else if (stmt.kind === "append") targets.push(state.names[stmt.target], state.names[stmt.arg]);
      else if (state.names[stmt.name]) targets.push(state.names[stmt.name]);
      targets.forEach(function (obj, i) {
        if (!obj || !obj.glow) return;
        var base = obj.glow.scale.x;
        later(function () { animate(700, function (k) { obj.glow.scale.setScalar(base * (1 + 0.45 * Math.sin(k * Math.PI * 3) * (1 - k))); }, function () { obj.glow.scale.setScalar(base); }); }, i * 180);
      });
    }

    /* ---------- 动画 / 渲染循环 ---------- */
    function animate(dur, tick, done) { anims.push({ start: performance.now(), dur: dur, tick: tick, done: done }); }
    function easeInOut(k) { return k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; }
    function backOut(k) { var c = 1.70158; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); }
    function updateCamera(k) {
      orbit.theta += (orbit.tTheta - orbit.theta) * k;
      orbit.phi += (orbit.tPhi - orbit.phi) * k;
      orbit.r += (orbit.tR - orbit.r) * Math.min(1, k * 1.25);
      camera.position.set(
        orbit.r * Math.sin(orbit.phi) * Math.sin(orbit.theta) + LOOK_AT.x,
        orbit.r * Math.cos(orbit.phi) + LOOK_AT.y + 0.9,
        orbit.r * Math.sin(orbit.phi) * Math.cos(orbit.theta) + LOOK_AT.z
      );
      camera.lookAt(LOOK_AT.x, LOOK_AT.y, LOOK_AT.z);
    }
    var clock = 0, isReduced = reduced();
    function frame(now) {
      live.raf = 0;
      if (live.destroyed || live.paused) return;
      var dt = Math.min(64, now - (clock || now));
      clock = now;
      // 动画队列
      anims = anims.filter(function (a) {
        var k = Math.min(1, (now - a.start) / a.dur);
        a.tick(k);
        if (k >= 1) { if (a.done) a.done(); return false; }
        return true;
      });
      if (!reduced()) {
        var step = dt / 16.67;
        state.objects.forEach(function (o, i) {
          if (!o.mesh) return;
          o.mesh.rotation.y += 0.006 * step;
          o.mesh.rotation.x += 0.002 * step;
          if (o.glow) o.glow.material.opacity = (o.reachable ? 0.3 : 0) + 0.05 * Math.sin(now / 520 + i * 1.7);
        });
      }
      if (isReduced !== (isReduced = reduced())) root.setAttribute("data-pq-obj-motion", isReduced ? "reduced" : "full");   // 设置里切了动效减弱：标记跟着走
      updateCamera(reduced() ? 1 : 0.08 * Math.min(1, dt / 16.67) + 0.02);
      renderer.render(scene, camera);
      live.frames++;
      live.raf = requestAnimationFrame(frame);
    }

    /* ---------- 卸载：取消帧 / 监听 / observer，dispose 全部 GPU 资源，释放上下文 ---------- */
    function teardown() {
      live.destroyed = true;
      clearTimers();
      anims = [];
      if (live.raf) cancelAnimationFrame(live.raf);
      live.raf = 0;
      if (live.ro) live.ro.disconnect(); else window.removeEventListener("resize", layout);
      if (live.io) live.io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      if (renderer) {
        var textures = [];
        scene.traverse(function (o) {
          if (o.geometry) o.geometry.dispose();
          if (o.material) {
            var mats = Array.isArray(o.material) ? o.material : [o.material];
            mats.forEach(function (m) { if (m.map) textures.push(m.map); m.dispose(); });
          }
        });
        textures.forEach(function (t) { t.dispose(); });
        if (glowTex) glowTex.dispose();
        if (gradientMap) gradientMap.dispose();
        renderer.dispose();
        renderer.forceContextLoss();   // 释放 WebGL 上下文本身：反复进出不占上下文配额
      }
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      state.objects.length = 0;
      state.names = {};
      state.nameOrder = [];
      nameGroups = {};
      elementLines = [];
      renderer = scene = camera = raycaster = THREE = null;
    }

    /* ---------- 就绪钩子（测试只读） ---------- */
    root.__pqStats = function () {
      var info = renderer ? renderer.info.render : { calls: 0, triangles: 0 };
      return { frames: live.frames, calls: info.calls, triangles: info.triangles, objects: state.objects.length };
    };
    root.__pqProject = function (id) { return project(Number(id)); };
    root.__pqYaw = function (id) { var o = byId(Number(id)); return o && o.mesh ? o.mesh.rotation.y : null; };

    /* ---------- 启动：探测 WebGL → 取 THREE → 建场景 ---------- */
    var result;
    if (!hasWebGL()) {
      result = Promise.reject(new Error("当前浏览器不支持 WebGL，画不出三维内存空间。"));
    } else {
      result = loadThree().then(function (T) {
        if (live.destroyed || container.__pqObjToken !== token || !container.isConnected) return function () {};   // 迟到：不建场景
        buildScene(T);
        return teardown;
      });
    }
    // 同步卸载发生在加载期间时（容器清空 / 切屏）：native.js 拿不到还没 resolve 的 cleanup——
    // 上面的 then 守卫按令牌与容器连通性丢弃迟到的结果，不建场景也就没有上下文可漏
    return result;
  }

  Native.register({ id: ID, title: TITLE, mount: mount });
})();
