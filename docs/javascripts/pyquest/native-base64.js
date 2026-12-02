/* ============================================================
 * native-base64.js — 原生演示：Base64 重排台（#82，GDD §7「原生演示」）
 *
 * 按 docs/python/demos/base64.html（只读原件）的全部教学交互在游戏内重制，不含 iframe、不改原件：
 *   - 七行步骤图（沿用原件的小节名与顺序）：① 字符 → ② 字节值（十进制 + 十六进制）→ ③ 二进制位流（8 bit 一组，
 *     ASCII 字节首两位灰色）→ ④ 重新分组（6 bit 一组：比特飞进新格子、不足补零、= 占位）→ ⑤ 组值（十进制）
 *     → ⑥ 查表（RFC 4648 码表，本次用到的格子高亮）→ ⑦ Base64 输出；
 *   - 七句分步说明（STEP 0–6）照搬原件文案；「下一步 / 上一步 / 自动播放 / 重置」驱动，自动播放按原件各段的
 *     时长停留（STEP_MS）；进度条「n / 7」；
 *   - 输入框（1–3 个字符，默认 Man）实时重算：非 ASCII 按 UTF-8 拆字节（与 Python 的 text.encode() 一致），
 *     多字节时字符行上方注记「UTF-8 占 n 字节」；预设 Man / Py / A / 荷→? 点击即填入并自动播放（原件行为）；
 *   - 「作业②对应」参考代码逐行照搬原件。
 *
 * 与原件的有意差异
 *   - 原件「下一步」的时间线落点在下一阶段的起点（说明行比画面快一步、结果行只靠播放才出现）；这里改为
 *     「第 k 步 = 0..k 行全部亮起 + 第 k 句说明」，说明与画面同步，六次「下一步」即到结果。
 *   - 原件用 1200×700 的 SVG 定位，在旅程演示列里会缩到字迹难辨；这里改用 CSS 网格重排同一张图
 *     （位流行 / 重排行 / 组值行 / 输出行共用同一组列：组数 × 6 + = 占位列，比特只需竖直平移一格距离就落进 6 位格），
 *     版式按容器逻辑宽度分三档（见 native-base64.css）。
 *   - 输入框下方带上课件对经典作业的口径（「手搓 Base64」的算法本质，先混个眼熟）；补位（=）在重排行下多一句
 *     针对当前输入的具体说明（原件只在说明里泛讲）。
 *   - 动效减弱（系统偏好或游戏设置）：全局 CSS 关掉过渡，每一步直接落到结束态；自动播放的节奏不变。
 *   - 「重置」不另行注册：容器的「重置」= 卸载后重新 mount（回到 idle）；演示内的「↺ 重置」保留当前输入、回到第 0 步。
 *
 * 宿主
 *   PyQuestNative.register({ id: "base64-encoder", title: "Base64 重排台", mount(container, ctx) → cleanup })
 *   cleanup 在卸载（换拍 / 切屏 / 重置 / 容器脱离文档）时取消全部计时器、观察器与监听。
 *   课程旅程 W03 的 demo 节拍（w03.journey.json 的 "native": "base64-encoder"）与实验室 lab-m2 的
 *   m2-base64 场景（lab-wrapped.js 的 wrapped({ native })）挂的都是这一份。
 *   ctx：{ game, … }（宿主传入），host = container。
 *
 * DOM 契约（测试与后续工单只依赖这些；全部 data-pq-*，内容只走 textContent）
 *   div.pq-b64[data-pq-b64][data-pq-b64-state=idle|playing|paused|done][data-pq-b64-step=0..6]
 *        [data-pq-b64-eq=<n>][data-pq-b64-pad=<n>][data-pq-b64-layout=stack|mid|wide]
 *     form.pq-b64__input
 *       label + input[type=text][maxlength=3][data-pq-b64-input]            输入（Enter = 自动播放）
 *       div[role=group][aria-label=预设] > button[data-pq-b64-preset=<Man|Py|A|荷>]   预设（文本 = 输入；荷 的按钮文案「荷→?」）
 *     p.pq-serif.pq-b64__caveat                                            课件对经典作业的口径
 *     div.pq-b64__stage[data-pq-b64-diagram][aria-label]
 *       section[data-pq-b64-row=0..6][data-pq-on=true|false] > p.pq-b64__rowtitle + div.pq-b64__body
 *         row 0: span[data-pq-b64-char]（字符；多字节时为「·」）+ p[data-pq-b64-utf8]（多字节注记）
 *         row 1: span[data-pq-b64-byte=<十进制>]（文本 = 十进制 + 0x 十六进制）
 *         row 2: span[data-pq-b64-bit=<i>][data-pq-b64-fly=true|false]（文本 0/1）+ span[data-pq-b64-bytebracket=<b>]
 *         row 3: span[data-pq-b64-group=<g>]（6 个格位）> span[data-pq-b64-padzero]（补零位）+ span[data-pq-b64-eqbox]
 *         row 4: span[data-pq-b64-val=<组值>]
 *         row 5: div[data-pq-b64-table] > span[data-pq-b64-idx=<0..63>][data-pq-b64-use=true|false][data-pq-hit=true|false]
 *                （文本 = 字符 + 下标；use = 本次输入用到的格子，hit = 走到查表步后高亮）
 *         row 6: [data-pq-b64-output=<TWFu>] > span[data-pq-b64-out=<i>][data-pq-b64-letter=<T>]（含 =；文本 = 序号 + 字符）
 *     p[data-pq-b64-padnote]                                              补位说明（输入不足 3 字节且走到重排步）
 *     p.pq-serif.pq-b64__caption[data-pq-b64-caption][role=status][aria-live=polite] > span[data-pq-b64-stepidx]「STEP k / 6」
 *     div.pq-b64__controls
 *       button[data-pq-b64-play]「▶ 自动播放」/「⏸ 暂停」/「▶ 重播」   button[data-pq-b64-prev]「← 上一步」
 *       button[data-pq-b64-next]「下一步 →」   button[data-pq-b64-restart]「↺ 重置」
 *       div[role=progressbar][data-pq-b64-progress][aria-valuenow=k+1][aria-valuemin=1][aria-valuemax=7]   span[data-pq-b64-stepno]「k+1 / 7」
 *     section.pq-b64__code（作业②对应的参考代码）
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Native = window.PyQuestNative;
  if (!Core || !Native) { console.error("[pyquest] core.js / native.js 未加载"); return; }

  var ID = "base64-encoder";
  var TITLE = "Base64 重排台";
  var DEFAULT_TEXT = "Man";
  var ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var STACK_WIDTH = 520;   // 容器逻辑宽度低于此值：stack（窄屏纵向列）
  var WIDE_WIDTH = 820;    // 达到此值：wide（实验室操作区 / 展开弹层）；两者之间（旅程演示列 ≈ 554px）为 mid
  // 四条网格共用的列宽（像素；与 native-base64.css 各档的字载一致）：比特格 / = 占位格
  var CELL = { stack: 12.5, mid: 21, wide: 28 };
  var EQW = { stack: 15, mid: 24, wide: 34 };
  var STAGGER_BIT = 20;    // 比特淡入 / 飞行的错峰：i × 20 ms（原件 i × 0.03 s / 0.012 s）
  var STAGGER_BOX = 60;    // 格子描边错峰：150 ms 后 g × 60 ms
  var STAGGER_VAL = 180;   // 组值错峰：g × 180 ms（原件同值）
  var STAGGER_OUT = 200;   // 输出字符错峰：150 ms 后 i × 200 ms（原件同值）
  var LAST = 6;            // 最后一步的序号（0..6）
  var PRESETS = ["Man", "Py", "A", "荷"];
  var PRESET_LABELS = { "荷": "荷→?" }; // 原件的写法：中文会变成什么？
  var ROWS = ["字符", "字节值", "二进制位流 · 8 bit 一组", "重新分组 · 6 bit 一组", "组值（十进制）", "查表（RFC 4648 码表）", "Base64 输出"];
  var MARKS = ["①", "②", "③", "④", "⑤", "⑥", "⑦"];
  // 自动播放：第 k 步亮起后停留多久再走下一步（毫秒；≈ 原件时间线各段的时长，最后一步由 done 收尾）
  var STEP_MS = [700, 1000, 1200, 1800, 1200, 1600];
  var INPUT_LABEL = "输入 1–3 个 ASCII 字符，动画实时重算：";
  var CAVEAT = "字节 → 比特流 → 6 位重排 → 查表的每一步动画，支持自定义输入实时重算——经典作业「手搓 Base64」的算法本质，先混个眼熟。";
  var CODE_BAR = "作业②对应 · 手写 base64_encode() 的核心逻辑";
  // 参考代码（原件逐行照搬）：k 关键字 · s 字符串 · f 名字 · c 注释
  var CODE = [
    [["k", "def"], " ", ["f", "base64_encode"], "(text: ", ["f", "str"], ") -> ", ["f", "str"], ":"],
    ["    ", ["c", "# 1. 字符串 → 字节 → 24 比特位流"]],
    ["    bits = ", ["s", '""'], ".", ["f", "join"], "(", ["f", "format"], "(b, ", ["s", '"08b"'], ") ", ["k", "for"], " b ", ["k", "in"], " text.", ["f", "encode"], "())"],
    ["    ", ["c", "# 2. 不足 6 的倍数就补零"]],
    ["    bits += ", ["s", '"0"'], " * (-", ["f", "len"], "(bits) % ", ["f", "6"], ")"],
    ["    ", ["c", "# 3. 每 6 位一组 → 查表"]],
    ["    idx = [", ["f", "int"], "(bits[i:i+", ["f", "6"], "], ", ["f", "2"], ") ", ["k", "for"], " i ", ["k", "in"], " ", ["f", "range"], "(", ["f", "0"], ", ", ["f", "len"], "(bits), ", ["f", "6"], ")]"],
    ["    out = ", ["s", '""'], ".", ["f", "join"], "(ALPHABET[i] ", ["k", "for"], " i ", ["k", "in"], " idx)"],
    ["    ", ["c", "# 4. 每 3 字节产出 4 字符，缺位补 '='"]],
    ["    ", ["k", "return"], " out + ", ["s", '"="'], " * ((", ["f", "3"], " - ", ["f", "len"], "(text) % ", ["f", "3"], ") % ", ["f", "3"], ")"],
  ];

  /* ------------------------------------------------------------
   * 编码（与原件 compute() 同一套规则；字节用 UTF-8，与 Python 的 text.encode() 一致）
   * ------------------------------------------------------------ */

  function zeros(n) { return new Array(n + 1).join("0"); }
  function isAscii(text) {
    for (var i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) return false;
    return true;
  }
  function utf8Bytes(text) {
    return Array.prototype.slice.call(new TextEncoder().encode(text));
  }
  function compute(text) {
    var bytes = utf8Bytes(text);
    var bits = bytes.map(function (b) { var s = b.toString(2); return zeros(8 - s.length) + s; }).join("");
    var pad = (6 - bits.length % 6) % 6;        // 不足 6 的倍数就补零
    var padded = bits + zeros(pad);
    var groups = [];
    for (var j = 0; j < padded.length; j += 6) groups.push(parseInt(padded.slice(j, j + 6), 2));
    var out = groups.map(function (v) { return ALPHABET[v]; }).join("");
    var eq = (4 - groups.length % 4) % 4;        // 组数不够 4 的倍数用 = 占位
    return { text: text, ascii: isAscii(text), bytes: bytes, bits: bits, pad: pad, groups: groups, out: out, eq: eq };
  }

  // 七句说明（原件文案照搬；<b> 由 rich() 转成元素，不走 innerHTML）
  function captions(d) {
    var outStr = d.out + "=".repeat(d.eq);
    var list = [
      "起点：把要编码的字符排成一排。Base64 的使命是用<b>纯可打印字符</b>安全地搬运任意二进制数据（历史上为了邮件附件）。",
      "每个字符对应一个字节值（ASCII 直接映射；非 ASCII 按 UTF-8 拆成多个字节）。<b>" + d.text + " → " + d.bytes.join(", ") + "</b>。",
      "把每个字节写成 <b>8 位二进制</b>，首两位灰色提醒你：ASCII 字节都以 0 开头——这就是后面「浪费」的来源。",
      "关键一步：比特流<b>重新按 6 位切</b>。3 字节 = 24 bit = 4 组，整除；不足补零（灰色 0），组数不够 4 的倍数用 <b class='pq-b64__eq'>=</b> 占位。",
      "每组 6 位换算成十进制，范围恰好是 <b>0–63</b>，正好够用 64 个字符表达。",
      "拿着组值去查 RFC 4648 码表：大写 26 + 小写 26 + 数字 10 + <b>+ /</b>。高亮的格子就是本次用到的行。",
      "得到 <b>" + outStr + "</b>。规律：每 3 字节输入 → 4 字符输出（体积 +33%），这就是邮件附件比原文件大的原因。",
    ];
    if (!d.ascii) {
      list[1] += " 你输入的「" + d.text + "」不是 ASCII，按 UTF-8 展开成了 " + d.bytes.length + " 个字节——中文在 Base64 里通常会变得更长。";
    }
    return list;
  }

  // 只认自己文案里的 <b> / <b class='…'>：其余一律当纯文本
  var B_RE = /<b(?: class='([^']*)')?>([\s\S]*?)<\/b>|([^<]+)|(<)/g;
  function rich(parent, markup) {
    var m;
    B_RE.lastIndex = 0;
    while ((m = B_RE.exec(markup))) {
      if (m[3] !== undefined) parent.appendChild(document.createTextNode(m[3]));
      else if (m[4] !== undefined) parent.appendChild(document.createTextNode("<")); // 文案里不该出现：按字面量兜底
      else parent.appendChild(Core.element("b", m[1] || "", m[2]));
    }
  }

  /* ------------------------------------------------------------
   * 挂载
   * ------------------------------------------------------------ */

  function mount(container, ctx) {
    ctx = ctx || {};
    var live = { data: compute(DEFAULT_TEXT), caps: [], step: 0, state: "idle", timers: [], ro: null, tier: "mid", cols: 0, hop: 0, bits: [], slots: [], cells: [], grids: [], rows: [] };

    function later(fn, ms) { live.timers.push(setTimeout(fn, ms)); }
    function clearTimers() { live.timers.forEach(clearTimeout); live.timers = []; }

    /* ---------- 骨架 ---------- */

    var root = Core.element("div", "pq-b64");
    root.setAttribute("data-pq-b64", "");
    root.setAttribute("data-pq-b64-state", "idle");
    root.setAttribute("data-pq-b64-step", "0");

    // 输入行：输入框（Enter = 自动播放）+ 预设
    var form = Core.element("form", "pq-b64__input");
    form.addEventListener("submit", function (event) { event.preventDefault(); play(); });
    var label = Core.element("label", "pq-b64__label");
    label.appendChild(document.createTextNode(INPUT_LABEL));
    var input = document.createElement("input");
    input.type = "text";
    input.className = "pq-b64__text";
    input.setAttribute("data-pq-b64-input", "");
    input.setAttribute("maxlength", "3");
    input.setAttribute("spellcheck", "false");
    input.setAttribute("autocomplete", "off");
    input.value = DEFAULT_TEXT;
    input.addEventListener("input", function () {
      var v = input.value.trim();
      if (!v) return; // 清空不算：沿用原件（上一份图保留）
      input.value = v;
      rebuild(v);
    });
    label.appendChild(input);
    form.appendChild(label);
    var presets = Core.element("div", "pq-b64__presets");
    presets.setAttribute("role", "group");
    presets.setAttribute("aria-label", "预设");
    PRESETS.forEach(function (text) {
      var chip = Core.button(PRESET_LABELS[text] || text, "pq-b64__chip", function () {
        input.value = text;
        rebuild(text);
        play();
      });
      chip.setAttribute("data-pq-b64-preset", text);
      chip.title = "填入「" + text + "」并自动播放";
      presets.appendChild(chip);
    });
    form.appendChild(presets);
    root.appendChild(form);

    root.appendChild(Core.element("p", "pq-b64__caveat pq-serif", CAVEAT));

    // 七行步骤图
    var stage = Core.element("div", "pq-b64__stage");
    stage.setAttribute("data-pq-b64-diagram", "");
    root.appendChild(stage);
    live.rows = ROWS.map(function (name, i) {
      var row = Core.element("section", "pq-b64__row");
      row.setAttribute("data-pq-b64-row", String(i));
      row.setAttribute("data-pq-on", i === 0 ? "true" : "false");
      row.appendChild(Core.element("p", "pq-b64__rowtitle", MARKS[i] + " " + name));
      var body = Core.element("div", "pq-b64__body");
      row.appendChild(body);
      stage.appendChild(row);
      return row;
    });
    var padnote = Core.element("p", "pq-b64__padnote");
    padnote.setAttribute("data-pq-b64-padnote", "");
    padnote.hidden = true;
    stage.appendChild(padnote);

    // 说明行（衬线体：原件的 .caption）
    var caption = Core.element("p", "pq-b64__caption pq-serif");
    caption.setAttribute("data-pq-b64-caption", "");
    caption.setAttribute("role", "status");
    caption.setAttribute("aria-live", "polite");
    var stepIdx = Core.element("span", "pq-b64__stepidx");
    stepIdx.setAttribute("data-pq-b64-stepidx", "");
    caption.appendChild(stepIdx);
    root.appendChild(caption);

    // 控件：自动播放 / 上一步 / 下一步 / 重置 / 进度
    var controls = Core.element("div", "pq-b64__controls");
    var playBtn = Core.button("", "pq-btn pq-btn--primary pq-b64__play", function () { playing() ? stop() : play(); });
    playBtn.setAttribute("data-pq-b64-play", "");
    var prevBtn = Core.button("← 上一步", "pq-btn pq-b64__prev", function () { step(live.step - 1); });
    prevBtn.setAttribute("data-pq-b64-prev", "");
    var nextBtn = Core.button("下一步 →", "pq-btn pq-b64__next", function () { step(live.step + 1); });
    nextBtn.setAttribute("data-pq-b64-next", "");
    var restartBtn = Core.button("↺ 重置", "pq-btn pq-b64__restart", restart);
    restartBtn.setAttribute("data-pq-b64-restart", "");
    var progress = Core.element("div", "pq-b64__progress");
    progress.setAttribute("data-pq-b64-progress", "");
    progress.setAttribute("role", "progressbar");
    progress.setAttribute("aria-label", "动画进度");
    progress.setAttribute("aria-valuemin", "1");
    progress.setAttribute("aria-valuemax", String(LAST + 1));
    progress.appendChild(Core.element("i", "pq-b64__bar"));
    var stepNo = Core.element("span", "pq-b64__stepno", "1 / 7");
    stepNo.setAttribute("data-pq-b64-stepno", "");
    controls.appendChild(playBtn);
    controls.appendChild(prevBtn);
    controls.appendChild(nextBtn);
    controls.appendChild(restartBtn);
    controls.appendChild(progress);
    controls.appendChild(stepNo);
    root.appendChild(controls);

    // 参考代码
    var code = Core.element("section", "pq-b64__code");
    code.appendChild(Core.element("div", "pq-b64__codebar", CODE_BAR));
    var pre = Core.element("pre", "pq-b64__pre");
    CODE.forEach(function (line, i) {
      var ln = Core.element("span", "pq-b64__line");
      line.forEach(function (tok) {
        if (typeof tok === "string") ln.appendChild(document.createTextNode(tok));
        else ln.appendChild(Core.element("span", "is-" + tok[0], tok[1]));
      });
      pre.appendChild(ln);
      if (i < CODE.length - 1) pre.appendChild(document.createTextNode("\n"));
    });
    code.appendChild(pre);
    root.appendChild(code);

    container.appendChild(root);

    /* ---------- 按输入重画七行 ---------- */

    function grid(tag, className) {
      var g = Core.element(tag, "pq-b64__grid" + (className ? " " + className : ""));
      live.grids.push(g);
      return g;
    }
    // 四条网格（位流 / 重排 / 组值 / 输出）共用同一组列：组数 × 6 列（含补零位）+ = 占位列；列宽随版式档（layout 里重写）
    function columns(n, eq) {
      var tpl = "repeat(" + n + ", minmax(0, " + CELL[live.tier] + "px))" +
        (eq ? " repeat(" + eq + ", minmax(0, " + EQW[live.tier] + "px))" : "");
      live.grids.forEach(function (g) { g.style.gridTemplateColumns = tpl; });
    }

    function rebuild(text) {
      clearTimers(); // 改输入即停掉正在跑的自动播放（原件重建时间线同理）
      live.data = compute(text);
      live.caps = captions(live.data);
      var d = live.data;
      root.setAttribute("data-pq-b64-eq", String(d.eq));
      root.setAttribute("data-pq-b64-pad", String(d.pad));
      live.bits = [];
      live.slots = [];
      live.grids = [];
      live.rows.forEach(function (row) { Core.clear(row.lastChild); });

      // ① 字符（多字节：每字节一格「·」，上方注记）
      var r0 = live.rows[0].lastChild;
      if (!d.ascii) {
        var note = Core.element("p", "pq-b64__utf8", "'" + d.text + "'（UTF-8 占 " + d.bytes.length + " 字节）");
        note.setAttribute("data-pq-b64-utf8", "");
        r0.appendChild(note);
      }
      var cells0 = Core.element("div", "pq-b64__cells");
      d.bytes.forEach(function (_, i) {
        var ch = d.bytes.length === d.text.length ? d.text.charAt(i) : "·";
        var cell = Core.element("span", "pq-b64__char pq-b64__reveal", ch);
        cell.setAttribute("data-pq-b64-char", ch);
        cells0.appendChild(cell);
      });
      r0.appendChild(cells0);

      // ② 字节值
      var cells1 = Core.element("div", "pq-b64__cells");
      d.bytes.forEach(function (b) {
        var cell = Core.element("span", "pq-b64__byte pq-b64__reveal");
        cell.setAttribute("data-pq-b64-byte", String(b));
        cell.appendChild(Core.element("b", "", String(b)));
        cell.appendChild(Core.element("small", "", "0x" + b.toString(16).toUpperCase().padStart(2, "0")));
        cells1.appendChild(cell);
      });
      live.rows[1].lastChild.appendChild(cells1);

      // ③ 位流：与重排行同一组列，比特各占一列；8 位一组在下一行画底线
      var cols = d.groups.length * 6; // = 比特位数 + 补零位数
      var g2 = grid("div");
      d.bits.split("").forEach(function (bit, i) {
        var cell = Core.element("span", "pq-b64__bit", bit);
        cell.setAttribute("data-pq-b64-bit", String(i));
        cell.setAttribute("data-pq-b64-fly", "false");
        if (i % 8 < 2) cell.classList.add("is-lead"); // ASCII 字节以 0 开头：首两位灰色
        cell.style.transitionDelay = (i * STAGGER_BIT) + "ms";
        cell.style.gridColumn = String(i + 1);
        g2.appendChild(cell);
        live.bits.push(cell);
      });
      d.bytes.forEach(function (_, b) {
        var br = Core.element("span", "pq-b64__bracket pq-b64__reveal");
        br.setAttribute("data-pq-b64-bytebracket", String(b));
        br.style.gridColumn = String(b * 8 + 1) + " / span 8";
        g2.appendChild(br);
      });
      live.rows[2].lastChild.appendChild(g2);

      // ④ 重排：每个 6 位组 = 一只描边格（装饰，略窄于 6 列）+ 一个恰好跨 6 列的格位容器（6 个格位与位流列一一对齐，
      //      比特只需竖直平移就落进来）；补零位落在尾组空位；= 占位格
      var g3 = grid("div");
      d.groups.forEach(function (val, g) {
        var span = String(g * 6 + 1) + " / span 6";
        var box = Core.element("span", "pq-b64__groupbox pq-b64__reveal");
        box.style.gridColumn = span;
        box.style.gridRow = "1";
        box.style.transitionDelay = (150 + g * STAGGER_BOX) + "ms";
        g3.appendChild(box);
        var grp = Core.element("span", "pq-b64__group");
        grp.setAttribute("data-pq-b64-group", String(g));
        grp.style.gridColumn = span;
        grp.style.gridRow = "1";
        for (var k = 0; k < 6; k++) {
          var i = g * 6 + k;
          var slot = Core.element("span", "pq-b64__slot");
          if (i >= d.bits.length) { // 补零位：灰色 0
            slot.classList.add("pq-b64__padzero");
            slot.setAttribute("data-pq-b64-padzero", "");
            slot.textContent = "0";
          }
          grp.appendChild(slot);
          live.slots.push(slot);
        }
        g3.appendChild(grp);
      });
      for (var e = 0; e < d.eq; e++) {
        var eb = Core.element("span", "pq-b64__eqbox pq-b64__reveal", "=");
        eb.setAttribute("data-pq-b64-eqbox", "");
        eb.style.gridColumn = String(cols + e + 1);
        eb.style.gridRow = "1";
        eb.style.transitionDelay = (150 + (d.groups.length + e) * STAGGER_BOX) + "ms";
        g3.appendChild(eb);
      }
      live.rows[3].lastChild.appendChild(g3);

      // ⑤ 组值
      var g4 = grid("div");
      d.groups.forEach(function (val, g) {
        var v = Core.element("span", "pq-b64__val pq-b64__reveal", String(val));
        v.setAttribute("data-pq-b64-val", String(val));
        v.style.gridColumn = String(g * 6 + 1) + " / span 6";
        v.style.transitionDelay = (g * STAGGER_VAL) + "ms";
        g4.appendChild(v);
      });
      live.rows[4].lastChild.appendChild(g4);

      // ⑥ 码表：64 格，字符 + 下标；本次用到的格子标 data-pq-b64-use（走到查表步才高亮 data-pq-hit）
      var table = Core.element("div", "pq-b64__table");
      table.setAttribute("data-pq-b64-table", "");
      live.cells = [];
      for (var t = 0; t < 64; t++) {
        var cell = Core.element("span", "pq-b64__cell");
        cell.setAttribute("data-pq-b64-idx", String(t));
        cell.setAttribute("data-pq-b64-use", d.groups.indexOf(t) >= 0 ? "true" : "false");
        cell.setAttribute("data-pq-hit", "false");
        cell.appendChild(Core.element("b", "", ALPHABET.charAt(t)));
        cell.appendChild(Core.element("small", "", String(t)));
        table.appendChild(cell);
        live.cells.push(cell);
      }
      live.rows[5].lastChild.appendChild(table);

      // ⑦ 输出：与组值同列，一个组一个字符；= 落在占位列
      var outStr = d.out + "=".repeat(d.eq);
      var g6 = live.rows[6].lastChild;
      g6.setAttribute("data-pq-b64-output", outStr);
      var outInner = grid("div", "pq-b64__outgrid");
      outStr.split("").forEach(function (ch, i) {
        var isEq = ch === "=";
        var oc = Core.element("span", "pq-b64__out pq-b64__reveal" + (isEq ? " is-eq" : ""));
        oc.setAttribute("data-pq-b64-out", String(i));
        oc.setAttribute("data-pq-b64-letter", ch);
        oc.style.gridColumn = isEq ? String(cols + (i - d.groups.length) + 1) : String(i * 6 + 1) + " / span 6";
        oc.style.transitionDelay = (150 + i * STAGGER_OUT) + "ms";
        oc.appendChild(Core.element("small", "", String(i + 1)));
        oc.appendChild(document.createTextNode(ch));
        outInner.appendChild(oc);
      });
      g6.appendChild(outInner);
      live.cols = cols;
      columns(cols, d.eq); // 四条网格（位流 / 重排 / 组值 / 输出）同一组列

      // 补位说明（只在走到重排步时显示）
      if (d.eq > 0) {
        Core.clear(padnote);
        padnote.hidden = false;
        padnote.appendChild(document.createTextNode(
          "补位：「" + d.text + "」只有 " + d.bytes.length + " 个字节 = " + d.bits.length + " 位，末尾补 " + d.pad +
          " 个 0 凑成 " + (d.bits.length + d.pad) + " 位（" + d.groups.length + " 组）；还差 " + d.eq + " 个才够 4 的倍数，用 " + d.eq + " 个 = 占位。"));
      } else {
        Core.clear(padnote);
        padnote.hidden = true;
      }

      describe();
      setStep(0);
      setState("idle");
    }

    function describe() {
      var d = live.data;
      stage.setAttribute("aria-label", "Base64 编码步骤图：" + d.text + " → " + (d.out + "=".repeat(d.eq)));
    }

    /* ---------- 步进 ---------- */

    function playing() { return live.state === "playing"; }

    function setStep(k) {
      k = Math.max(0, Math.min(LAST, k));
      live.step = k;
      root.setAttribute("data-pq-b64-step", String(k));
      live.rows.forEach(function (row, i) { row.setAttribute("data-pq-on", i <= k ? "true" : "false"); });
      var fly = k >= 3;
      live.bits.forEach(function (bit) {
        bit.setAttribute("data-pq-b64-fly", fly ? "true" : "false");
        // 位流行未亮：交回 CSS 的 scale(0.3)；亮起：原位；重排：竖直平移一格距离（原件的「比特飞行重组」）
        bit.style.transform = k < 2 ? "" : fly ? "translateY(" + live.hop + "px)" : "none";
      });
      live.cells.forEach(function (cell) { // 查表步：本次用到的格子才高亮
        cell.setAttribute("data-pq-hit", k >= 5 && cell.getAttribute("data-pq-b64-use") === "true" ? "true" : "false");
      });
      padnote.hidden = !(k >= 3 && live.data.eq > 0);
      stepIdx.textContent = "STEP " + k + " / " + LAST;
      Core.clear(caption);
      caption.appendChild(stepIdx);
      rich(caption, live.caps[k] || "");
      progress.setAttribute("aria-valuenow", String(k + 1));
      progress.firstElementChild.style.width = ((k + 1) / (LAST + 1) * 100) + "%";
      stepNo.textContent = (k + 1) + " / " + (LAST + 1);
      prevBtn.disabled = k === 0;
      nextBtn.disabled = k === LAST;
    }

    function setState(state) {
      live.state = state;
      root.setAttribute("data-pq-b64-state", state);
      playBtn.textContent = state === "playing" ? "⏸ 暂停" : state === "done" ? "▶ 重播" : "▶ 自动播放";
    }

    function play() {
      clearTimers();
      if (live.state === "done") setStep(0); // 重播：从头
      setState("playing");
      later(advance, STEP_MS[live.step]);     // 先在当前步停留（≈ 原件这一段的时长），再走下一步
    }
    function advance() {
      if (!playing()) return;
      setStep(live.step + 1);
      if (live.step >= LAST) { setState("done"); return; }
      later(advance, STEP_MS[live.step]);
    }

    // 手动步进（上一步 / 下一步）：停掉自动播放，走一步后按所到步定状态（0 → idle，1–5 → paused，6 → done）
    function step(k) {
      clearTimers();
      setStep(k);
      settle();
    }
    function settle() {
      setState(live.step >= LAST ? "done" : live.step > 0 ? "paused" : "idle");
    }
    function stop() {
      clearTimers();
      settle();
    }
    function restart() {
      clearTimers();
      setStep(0);
      setState("idle");
    }

    /* ---------- 比特飞行距离：位流行 → 重排行的竖直距离（布局相关，按容器重测） ---------- */

    function measureHop() {
      var bit = live.bits[0], slot = live.slots[0];
      if (!bit || !slot) return;
      // is-measuring：关掉过渡，重测不触发一次飞行；量的是中心（比特未亮时是 scale(0.3)，中心不变）
      root.classList.add("is-measuring");
      void root.offsetWidth;
      live.bits.forEach(function (b) { b.style.transform = ""; }); // 先回到原位再量
      void root.offsetWidth;
      var scale = root.clientWidth ? root.getBoundingClientRect().width / root.clientWidth : 1; // 舞台缩放
      var b = bit.getBoundingClientRect(), s = slot.getBoundingClientRect();
      live.hop = Math.round(((s.top + s.height / 2) - (b.top + b.height / 2)) / (scale || 1));
      if (live.step >= 3) live.bits.forEach(function (x) { x.style.transform = "translateY(" + live.hop + "px)"; });
      void root.offsetWidth;
      root.classList.remove("is-measuring");
    }

    function layout() {
      var w = root.clientWidth;
      live.tier = !w || w < STACK_WIDTH ? "stack" : w < WIDE_WIDTH ? "mid" : "wide";
      root.setAttribute("data-pq-b64-layout", live.tier);
      columns(live.cols, live.data.eq); // 列宽随档位变
      measureHop();
    }
    if (window.ResizeObserver) {
      live.ro = new ResizeObserver(function () { layout(); });
      live.ro.observe(root);
    } else {
      window.addEventListener("resize", layout);
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (root.isConnected) measureHop(); });

    rebuild(DEFAULT_TEXT);
    layout();

    /* ---------- 卸载：取消计时器 / 观察器 / 监听 ---------- */

    function teardown() {
      clearTimers();
      if (live.ro) { live.ro.disconnect(); live.ro = null; }
      else window.removeEventListener("resize", layout);
    }
    return teardown;
  }

  Native.register({ id: ID, title: TITLE, mount: mount });
})();
