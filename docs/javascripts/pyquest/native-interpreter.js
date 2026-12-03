/* ============================================================
 * native-interpreter.js — 原生演示：解释器之旅（#81，GDD §7「原生演示」）
 *
 * 按 docs/python/demos/interpreter.html（只读原件）的全部教学交互在游戏内重制，不含 iframe、不改原件：
 *   - 同一段「向世界问好」走 8 步（STEP 0 → 7）：两条路线各 6 个阶段——
 *       C：源代码 → 预处理器 → 编译器 → 汇编器 → 链接器 → CPU
 *       Python：源代码 → 编译为字节码 → PVM → 解释执行 → 运行时 → 输出
 *   - 粒子令牌沿每条路线流动：hello.c → .i → .s → .o → .exe / hello.py → .pyc → 字节码（原件 TOK_C / TOK_P），
 *     走过的阶段亮起、走过的轨道染色，每步一句说明（原件 8 段文案照搬，重点加粗），两块控制台逐行追加
 *     （原件每步的 c / p 输出照搬）；
 *   - 控件：▶ 播放 / ⏸ 暂停 / ▶ 重播、← 上一步、下一步 →、↺ 重置、进度条、步数（原件同款）；
 *     节奏照搬原件：每步 = 令牌移动 0.7 s + 停顿 0.9 s；
 *   - 三张要点卡（速度 / 跨平台 / 灵活性）照搬原件。
 *
 * 与原件的有意差异
 *   - 新增「对比」开关（工单要求）：逐步并排给出「编译提前（C）vs 运行时解释（Python）」的关键差异，
 *     默认关闭、不占篇幅；文案由原件各步说明引申，不另造知识。
 *   - 上一步回到某一步时，画面重建为那一步的状态（原件回退不撤回控制台行）；
 *   - 第 0 步 / 第 7 步时「上一步」/「下一步」禁用（原件点了无反应）；
 *   - 动效减弱（系统偏好或游戏设置）：令牌不再滑动 / 弹出，直接落到当前步的终态；节奏与亮起不变。
 *
 * 宿主
 *   PyQuestNative.register({ id: "interpreter-pipeline", title: "解释器之旅", mount(container, ctx) → cleanup })
 *   cleanup 在卸载（换拍 / 切屏 / 重置 / 容器脱离文档）时取消全部计时器、动画帧与监听；
 *   容器工具条的「重置」= 卸载后重新 mount，回到初始态；演示自己的「↺ 重置」原地回到初始态。
 *   版式随容器逻辑宽度切换：旅程演示列（≈554px）两条路线上下排、只留阶段名，实验室操作区 / 展开弹层
 *   两条路线左右排（原件同款），窄屏单列。
 *   课程旅程 W02 的 demo 节拍（w02.journey.json 的 "native": "interpreter-pipeline"）与实验室 lab-m1 的
 *   m1-interpreter 场景（lab-wrapped.js 的 wrapped({ native })）挂的都是这一份。
 *   ctx：{ game, … }（宿主传入；动效减弱读游戏档案），host = container。
 *
 * DOM 契约（测试与后续工单只依赖这些；全部 data-pq-*，内容只走 textContent）
 *   div.pq-ip[data-pq-ip][data-pq-ip-state=idle|playing|paused|done][data-pq-ip-step=0..7]
 *        [data-pq-ip-compare=off|on][data-pq-ip-layout=stack|mid|wide]（<520 单列 / <820 路线上下排 / ≥820 左右排）
 *     p.pq-serif.pq-ip__caption[data-pq-ip-caption][role=status] > span.pq-ip__idx「STEP n / 7」+ 说明（重点为 b）
 *     div.pq-ip__lanes > section.pq-ip__lane[data-pq-ip-lane=c|py]
 *        h3.pq-ip__lane-title + p.pq-ip__lane-sub + div.pq-ip__track
 *          > i.pq-ip__rail + i.pq-ip__trail + ol.pq-ip__stages > li.pq-ip__stage[data-pq-ip-stage=c1..c6|py1..py6][data-pq-on=true|false]
 *              （aria-current=step 为最新亮起的）> svg.pq-ip__pic + span.pq-ip__lb > b.pq-ip__stage-name + span.pq-ip__stage-sub
 *          + span.pq-ip__token[data-pq-ip-token=c|py]（is-shown 时可见；文字 = 当前文件形态）
 *        pre.pq-ip__console[data-pq-ip-console=c|py] > span.pq-ip__line（首行 .is-d 命令，其后每步追加一行）
 *     div.pq-ip__ctrl > button[data-pq-ip-play]「▶ 播放」/「⏸ 暂停」/「▶ 重播」、button[data-pq-ip-prev]「← 上一步」、
 *        button[data-pq-ip-next]「下一步 →」、button[data-pq-ip-reset]「↺ 重置」、
 *        div.pq-ip__prog[role=progressbar][aria-valuenow=n][data-pq-ip-prog] > i、span.pq-ip__stepno[data-pq-ip-stepno]「n / 7」
 *     div.pq-ip__compare > button[role=switch][aria-checked][data-pq-ip-compare-switch]
 *        + div.pq-ip__diff[data-pq-ip-diff][data-pq-ip-diff-step=n]（开关关时 hidden）
 *     section.pq-ip__takeaways > div.pq-ip__tk × 3（b 标题 + 正文）
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Native = window.PyQuestNative;
  if (!Core || !Native) { console.error("[pyquest] core.js / native.js 未加载"); return; }

  var ID = "interpreter-pipeline";
  var TITLE = "解释器之旅";
  var MOVE_MS = 700;      // 令牌移动时长（原件 0.7 s）
  var HOLD_MS = 900;      // 每步停顿（原件 0.9 s）
  var STACK_WIDTH = 520;  // 容器逻辑宽度低于此值：窄屏档
  var WIDE_WIDTH = 820;   // 达到此值：两条路线左右排（原件同款）

  /* ---- 原件的两条路线与 8 步（阶段名 / 副标题 / 文案 / 控制台输出 / 令牌文字照搬） ---- */
  var LANES = [
    { key: "c", out: "c", title: "C · 编译型语言", sub: "hello.c → 一次编译成机器码 → CPU 直接执行",
      stages: [["源代码", "hello.c"], ["预处理器", "#include 展开"], ["编译器", "→ 汇编代码"],
               ["汇编器", "→ 目标文件 .o"], ["链接器", "→ hello.exe"], ["CPU", "机器码全速执行"]],
      command: "$ gcc hello.c -o hello",
      tokens: ["hello.c", "hello.c", "hello.i", "hello.s", "hello.o", "hello.exe", "hello.exe", "hello.exe"] },
    { key: "py", out: "p", title: "Python · 解释型语言", sub: "hello.py → 字节码 → PVM 逐条解释执行",
      stages: [["源代码", "hello.py"], ["编译为字节码", ".pyc 缓存"], ["PVM", "虚拟机逐条取指"],
               ["解释执行", "字节码 → 系统调用"], ["运行时", "动态类型检查"], ["输出", "跨平台同样结果"]],
      command: "$ python hello.py",
      tokens: ["hello.py", "hello.py", "hello.pyc", "字节码", "字节码", "字节码", "字节码", "字节码"] },
  ];
  // 每步：说明（<b> 为重点）、C / Python 控制台追加的一行（空串 = 不追加）
  var STEPS = [
    { t: "两条路线的起点都是<b>人能读懂的源代码</b>。左侧 hello.c 与右侧 hello.py 都只有一行：向世界问好。差别从「谁来翻译」开始。", c: "", p: "" },
    { t: "C 语言先过<b>预处理器</b>：#include 的头文件被原样展开成上千行声明；Python 则把源码一次性<b>编译成字节码</b>（.pyc 只是缓存，下次可跳过这步）。", c: "展开 stdio.h → 1200+ 行", p: "生成字节码 6 条指令" },
    { t: "C 编译器把预处理结果翻译成<b>汇编</b>，再由汇编器压成二进制目标文件；Python 的字节码此刻已生成，等待 <b>PVM（Python 虚拟机）</b>执行。", c: "hello.s → hello.o", p: "LOAD_NAME  print\nLOAD_CONST  'world'\nCALL_FUNCTION 1" },
    { t: "C 的链接器把目标文件与标准库链接为<b>完整的 hello.exe——翻译到此结束</b>；Python 的 PVM 才刚开始<b>逐条取指令</b>。", c: "ld → hello.exe ✓", p: "PVM: 取指 → 译码 → 执行" },
    { t: "执行阶段差距显现：CPU 全速吞吐机器码；PVM 每条字节码都要<b>经过一层软件翻译</b>再落到系统调用。", c: "CPU: call printf", p: "PVM → C API → printf" },
    { t: "运行中 Python 还要做<b>动态类型检查</b>（对象的类型存在对象头上，而不是指令里），这是灵活性的代价。", c: "", p: "type(str) ✓  refcount++" },
    { t: "两边都输出结果。注意：改一行 C 代码要<b>重新编译链接</b>；改一行 Python <b>保存即生效</b>——这正是交互模式能够即时反馈的根本原因。", c: "Hello, world!\n[耗时 0.4ms]", p: "Hello, world!\n[耗时 3.1ms]" },
    { t: "<b>总结</b>：编译型 = 先整体翻译再执行（快、平台绑定）；解释型 = 边翻译边执行（慢一点、处处能跑、改起来快）。AI 时代「迭代速度 > 极致性能」，Python 成了首选。", c: "", p: "" },
  ];
  var LAST = STEPS.length - 1; // 7
  // 对比开关：每步并排的「编译提前 vs 运行时解释」（原件没有；由各步说明引申）
  var DIFF = [
    { c: "hello.c 还一个字都没翻译——它的翻译全部发生在运行之前（编译提前）。", p: "hello.py 也还没翻译——它的翻译发生在点下运行的那一刻（运行时解释）。" },
    { c: "预处理器在运行之前就把 #include 全部展开：翻译从第一步起就在「运行之前」。", p: "hello.py 也在运行之前编译成字节码——但字节码是给虚拟机读的，不是给 CPU 读的。" },
    { c: "编译器、汇编器继续把代码压成机器码：全部翻译都在运行之前完成。", p: "翻译到此为止。剩下的「把字节码变成动作」留给运行时的 PVM。" },
    { c: "链接之后翻译彻底结束：hello.exe 里只有机器码，运行时 CPU 不再需要任何翻译。", p: "PVM 此刻才开始逐条取指令：每一条都在运行时被译码、解释。" },
    { c: "运行时零翻译：CPU 全速吞吐机器码。", p: "运行时每条字节码都要经过 PVM 这层软件翻译，再落到系统调用。" },
    { c: "类型在编译期就已确定并写进机器码，运行时不必再查。", p: "类型存在对象头上，运行时逐条做动态类型检查——灵活的代价。" },
    { c: "改一行 C 要重新走一遍预处理 → 编译 → 汇编 → 链接。", p: "改一行 Python 保存即生效：下次运行时重新编译成字节码（.pyc 只是缓存）。" },
    { c: "编译型 = 先整体翻译再执行：快、平台绑定。", p: "解释型 = 边翻译边执行：慢一点、处处能跑、改起来快。" },
  ];
  var TAKEAWAYS = [
    ["速度", "编译型一次翻译、反复执行，同等计算通常快 1–2 个数量级；解释型每次运行都要 PVM 现场翻译字节码。"],
    ["跨平台", "C 的产物绑定操作系统与指令集（.exe 换台机器未必能跑）；Python 只要有对应虚拟机，字节码处处一致。"],
    ["灵活性", "解释执行带来动态类型、REPL 即时反馈、运行时修改的能力，适合快速迭代的开发方式。"],
  ];
  // 阶段图标（墨线小图，24×24；原件用 emoji，这里换成设计系统里的 2px 墨线描边）
  var PICS = {
    doc: [["r", 5, 3, 14, 18, 2], ["l", 9, 8, 15, 8], ["l", 9, 12, 15, 12], ["l", 9, 16, 13, 16]],
    hash: [["l", 9, 4, 7, 20], ["l", 17, 4, 15, 20], ["l", 4, 9, 20, 9], ["l", 4, 15, 20, 15]],
    bricks: [["r", 3, 6, 8, 5, 1], ["r", 13, 6, 8, 5, 1], ["r", 8, 13, 8, 5, 1], ["l", 3, 18, 8, 18], ["l", 16, 18, 21, 18]],
    gear: [["c", 12, 12, 4.5], ["l", 19, 12, 22, 12], ["l", 16.9, 16.9, 19.1, 19.1], ["l", 12, 19, 12, 22], ["l", 7.1, 16.9, 4.9, 19.1],
           ["l", 5, 12, 2, 12], ["l", 7.1, 7.1, 4.9, 4.9], ["l", 12, 5, 12, 2], ["l", 16.9, 7.1, 19.1, 4.9]],
    link: [["r", 3, 9, 10, 6, 3], ["r", 11, 9, 10, 6, 3], ["l", 10, 12, 14, 12]],
    bolt: [["p", "M13 2 L5 14 H11 L10 22 L19 9 H12.5 Z"]],
    bytes: [["r", 4, 4, 16, 16, 2], ["f", 7, 7, 4, 4], ["f", 13, 7, 4, 4], ["f", 7, 13, 4, 4], ["f", 13, 13, 4, 4]],
    loop: [["p", "M19 12 A7 7 0 1 1 12 5"], ["p", "M9 2 L12 5 L9 8"]],
    swap: [["p", "M4 8 H18 M15 5 L18 8 L15 11"], ["p", "M20 16 H6 M9 13 L6 16 L9 19"]],
    clock: [["c", 12, 12, 9], ["p", "M12 7 V12 L15.5 14"]],
    check: [["p", "M5 12.5 L10 17.5 L19 7"]],
  };
  var LANE_PICS = [["doc", "hash", "bricks", "gear", "link", "bolt"], ["doc", "bytes", "loop", "swap", "clock", "check"]];

  var SVG_NS = "http://www.w3.org/2000/svg";

  /* ------------------------------------------------------------
   * 小工具
   * ------------------------------------------------------------ */

  function pic(name) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pq-ip__pic");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    PICS[name].forEach(function (s) {
      var el;
      if (s[0] === "p") { el = document.createElementNS(SVG_NS, "path"); el.setAttribute("d", s[1]); }
      else if (s[0] === "c") { el = document.createElementNS(SVG_NS, "circle"); el.setAttribute("cx", s[1]); el.setAttribute("cy", s[2]); el.setAttribute("r", s[3]); }
      else if (s[0] === "l") { el = document.createElementNS(SVG_NS, "line"); el.setAttribute("x1", s[1]); el.setAttribute("y1", s[2]); el.setAttribute("x2", s[3]); el.setAttribute("y2", s[4]); }
      else { el = document.createElementNS(SVG_NS, "rect"); el.setAttribute("x", s[1]); el.setAttribute("y", s[2]); el.setAttribute("width", s[3]); el.setAttribute("height", s[4]); if (s[0] === "r") el.setAttribute("rx", s[5]); }
      if (s[0] === "f") el.setAttribute("class", "is-fill");
      svg.appendChild(el);
    });
    return svg;
  }

  // 「…<b>重点</b>…」→ 文本节点与 b 元素（只拆 <b></b>，内容不经 innerHTML）
  function rich(node, markup) {
    var target = node;
    markup.split(/(<\/?b>)/).forEach(function (part) {
      if (part === "<b>") { target = document.createElement("b"); node.appendChild(target); }
      else if (part === "</b>") { target = node; }
      else if (part) target.appendChild(document.createTextNode(part));
    });
  }

  /* ------------------------------------------------------------
   * 挂载
   * ------------------------------------------------------------ */

  function mount(container, ctx) {
    ctx = ctx || {};
    var live = { ro: null, timers: [], raf: 0, step: 0, started: false, playing: false, compare: false };

    /* ---------- 骨架 ---------- */

    var root = Core.element("div", "pq-ip");
    root.setAttribute("data-pq-ip", "");
    root.setAttribute("data-pq-ip-state", "idle");
    root.setAttribute("data-pq-ip-step", "0");
    root.setAttribute("data-pq-ip-compare", "off");

    // 说明行（衬线阅读面）：STEP n / 7 + 原件文案
    var caption = Core.element("p", "pq-serif pq-ip__caption");
    caption.setAttribute("data-pq-ip-caption", "");
    caption.setAttribute("role", "status");
    caption.setAttribute("aria-live", "polite");
    var captionIdx = Core.element("span", "pq-ip__idx", "STEP 0 / " + LAST);
    caption.appendChild(captionIdx);
    var captionBody = Core.element("span", "pq-ip__caption-body");
    rich(captionBody, STEPS[0].t);
    caption.appendChild(captionBody);
    root.appendChild(caption);

    // 两条路线
    var lanes = Core.element("div", "pq-ip__lanes");
    var laneEls = LANES.map(function (lane, li) {
      var sec = Core.element("section", "pq-ip__lane");
      sec.setAttribute("data-pq-ip-lane", lane.key);
      sec.setAttribute("aria-label", lane.title);
      sec.appendChild(Core.element("h3", "pq-ip__lane-title", lane.title));
      sec.appendChild(Core.element("p", "pq-ip__lane-sub", lane.sub));
      var track = Core.element("div", "pq-ip__track");
      var rail = Core.element("i", "pq-ip__rail");
      rail.setAttribute("aria-hidden", "true");
      var trail = Core.element("i", "pq-ip__trail");
      trail.setAttribute("aria-hidden", "true");
      var list = Core.element("ol", "pq-ip__stages");
      list.setAttribute("aria-label", lane.title + "：六个阶段");
      var stageEls = lane.stages.map(function (stage, si) {
        var item = Core.element("li", "pq-ip__stage");
        item.setAttribute("data-pq-ip-stage", lane.key + (si + 1));
        item.setAttribute("data-pq-on", "false");
        var box = Core.element("div", "pq-ip__box");
        box.appendChild(pic(LANE_PICS[li][si]));
        item.appendChild(box);
        var lb = Core.element("span", "pq-ip__lb");
        lb.appendChild(Core.element("b", "pq-ip__stage-name", stage[0]));
        lb.appendChild(Core.element("span", "pq-ip__stage-sub", stage[1]));
        item.appendChild(lb);
        list.appendChild(item);
        return item;
      });
      var token = Core.element("span", "pq-ip__token", lane.tokens[0]);
      token.setAttribute("data-pq-ip-token", lane.key);
      track.appendChild(rail);
      track.appendChild(trail);
      track.appendChild(list);
      track.appendChild(token);
      sec.appendChild(track);
      var console_ = Core.element("pre", "pq-ip__console");
      console_.setAttribute("data-pq-ip-console", lane.key);
      var cmd = Core.element("span", "pq-ip__line is-d", lane.command);
      cmd.setAttribute("data-pq-ip-line", "");
      console_.appendChild(cmd);
      sec.appendChild(console_);
      lanes.appendChild(sec);
      return { lane: lane, el: sec, track: track, trail: trail, stages: stageEls, token: token, console: console_ };
    });
    root.appendChild(lanes);

    // 控件：播放 / 上一步 / 下一步 / 重置 / 进度条 / 步数
    var ctrl = Core.element("div", "pq-ip__ctrl");
    var play = Core.button("▶ 播放", "pq-btn pq-btn--primary pq-btn--sm pq-ip__play");
    play.setAttribute("data-pq-ip-play", "");
    var prev = Core.button("← 上一步", "pq-btn pq-btn--sm pq-ip__prev");
    prev.setAttribute("data-pq-ip-prev", "");
    var next = Core.button("下一步 →", "pq-btn pq-btn--sm pq-ip__next");
    next.setAttribute("data-pq-ip-next", "");
    var resetBtn = Core.button("↺ 重置", "pq-btn pq-btn--sm pq-ip__reset");
    resetBtn.setAttribute("data-pq-ip-reset", "");
    var prog = Core.element("div", "pq-ip__prog");
    prog.setAttribute("data-pq-ip-prog", "");
    prog.setAttribute("role", "progressbar");
    prog.setAttribute("aria-label", "演示进度");
    prog.setAttribute("aria-valuemin", "0");
    prog.setAttribute("aria-valuemax", String(LAST));
    prog.setAttribute("aria-valuenow", "0");
    var progFill = Core.element("i");
    progFill.setAttribute("aria-hidden", "true");
    prog.appendChild(progFill);
    var stepno = Core.element("span", "pq-ip__stepno", "0 / " + LAST);
    stepno.setAttribute("data-pq-ip-stepno", "");
    [play, prev, next, resetBtn, prog, stepno].forEach(function (el) { ctrl.appendChild(el); });
    root.appendChild(ctrl);

    // 对比开关 + 并排说明
    var compare = Core.element("div", "pq-ip__compare");
    var toggle = Core.button("", "pq-ip__toggle");
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("data-pq-ip-compare-switch", "");
    toggle.setAttribute("aria-checked", "false");
    toggle.appendChild(Core.element("span", "pq-ip__toggle-track"));
    toggle.appendChild(Core.element("span", "pq-ip__toggle-text", "对比关键差异：编译提前 vs 运行时解释"));
    compare.appendChild(toggle);
    var diff = Core.element("div", "pq-ip__diff");
    diff.setAttribute("data-pq-ip-diff", "");
    diff.setAttribute("data-pq-ip-diff-step", "0");
    diff.hidden = true;
    var diffC = Core.element("p", "pq-serif pq-ip__diff-part");
    var diffP = Core.element("p", "pq-serif pq-ip__diff-part");
    diff.appendChild(diffC);
    diff.appendChild(diffP);
    compare.appendChild(diff);
    root.appendChild(compare);

    // 要点卡（原件三张）
    var takeaways = Core.element("section", "pq-ip__takeaways");
    takeaways.setAttribute("aria-label", "要点");
    TAKEAWAYS.forEach(function (tk) {
      var card = Core.element("div", "pq-ip__tk");
      card.appendChild(Core.element("b", "", tk[0]));
      card.appendChild(document.createTextNode(tk[1]));
      takeaways.appendChild(card);
    });
    root.appendChild(takeaways);

    container.appendChild(root);

    /* ---------- 状态机：第 n 步的画面是 n 的纯函数（阶段 / 令牌 / 控制台 / 说明 / 对比） ---------- */

    // 动效减弱统一问 PyQuestMotion.reduced()（与 Game#applyMotion 同一口径：系统偏好或用户开关，无档案时看开局前的
    // 临时设置 guestSettings——原先各演示私有的副本漏了这一半）；motion.js 缺席时退回系统偏好
    function reduced() {
      var motion = window.PyQuestMotion;
      try { return motion && typeof motion.reduced === 'function' ? motion.reduced() : Core.prefersReducedMotion(); }
      catch (error) { return false; }
    }
    function later(fn, ms) { live.timers.push(setTimeout(fn, ms)); }
    function clearTimers() { live.timers.forEach(clearTimeout); live.timers = []; }

    function setState(state) { root.setAttribute("data-pq-ip-state", state); }
    function syncControls() {
      prev.disabled = live.step === 0;           // 两端禁用（原件点了无反应）
      next.disabled = live.step === LAST;
      prog.setAttribute("aria-valuenow", String(live.step));
      prog.setAttribute("aria-valuetext", "第 " + live.step + " 步，共 " + (LAST + 1) + " 步");
      progFill.style.width = (live.step / LAST * 100) + "%";
      stepno.textContent = live.step + " / " + LAST;
      play.textContent = live.playing ? "⏸ 暂停" : live.step >= LAST ? "▶ 重播" : "▶ 播放";
      setState(live.playing ? "playing" : !live.started ? "idle" : live.step >= LAST ? "done" : "paused");
    }

    // 令牌停在第 min(step, 6) 个阶段的中心（第 0 步停在起点），轨道染到令牌处；末段的令牌不出轨道
    // （窄屏下轨道比令牌宽不了多少）；instant（版式变化 / 初次布局）时关掉过渡直接落位，下一帧恢复
    function placeTokens(instant) {
      if (instant) root.classList.add("is-static");
      laneEls.forEach(function (L) {
        var idx = Math.min(live.step, L.stages.length);
        var trackW = L.track.clientWidth;
        var x = trackW * 0.02, w = 0;
        if (idx > 0) {
          var center = L.stages[idx - 1].offsetLeft + L.stages[idx - 1].offsetWidth / 2;
          x = center - L.token.offsetWidth / 2;
          w = Math.max(0, center - trackW * 0.04);
        }
        x = Math.max(0, Math.min(x, trackW - L.token.offsetWidth));
        L.token.style.left = Math.round(x) + "px";
        L.trail.style.width = Math.round(w) + "px";
      });
      if (instant && !live.raf) {
        live.raf = requestAnimationFrame(function () { live.raf = 0; root.classList.remove("is-static"); });
      }
    }

    function renderDiff() {
      diff.setAttribute("data-pq-ip-diff-step", String(live.step));
      [[diffC, "is-c", "C · 编译提前", DIFF[live.step].c], [diffP, "is-py", "Python · 运行时解释", DIFF[live.step].p]].forEach(function (row) {
        Core.clear(row[0]);
        row[0].className = "pq-serif pq-ip__diff-part " + row[1];
        row[0].appendChild(Core.element("b", "", row[2]));
        row[0].appendChild(document.createTextNode(row[3]));
      });
    }

    function renderStep(n) {
      live.step = n;
      root.setAttribute("data-pq-ip-step", String(n));
      laneEls.forEach(function (L) {
        var litCount = Math.min(n, L.stages.length);
        L.stages.forEach(function (item, si) {
          var on = n > 0 && si < litCount;
          item.setAttribute("data-pq-on", on ? "true" : "false");
          if (on && si === litCount - 1) item.setAttribute("aria-current", "step");
          else item.removeAttribute("aria-current");
        });
        // 令牌：文字换成这一步的文件形态（变了弹一下），起步后可见
        var text = L.lane.tokens[n];
        if (L.token.textContent !== text) {
          L.token.textContent = text;
          if (n > 0 && !reduced()) { L.token.classList.remove("is-pop"); void L.token.offsetWidth; L.token.classList.add("is-pop"); }
        }
        L.token.classList.toggle("is-shown", live.started);
        // 控制台：命令 + 第 1..n 步的输出（回退即撤回后面的行），滚到最新一行
        Core.clear(L.console);
        appendLine(L.console, "is-d", L.lane.command);
        for (var i = 1; i <= n; i++) if (STEPS[i][L.lane.out]) appendLine(L.console, "is-out", STEPS[i][L.lane.out]);
        L.console.scrollTop = L.console.scrollHeight;
      });
      captionIdx.textContent = "STEP " + n + " / " + LAST;
      Core.clear(captionBody);
      rich(captionBody, STEPS[n].t);
      renderDiff();
      placeTokens(false);
      syncControls();
    }
    function appendLine(pre, cls, text) {
      var line = Core.element("span", "pq-ip__line " + cls, text);
      line.setAttribute("data-pq-ip-line", "");
      pre.appendChild(line);
    }

    function setCompare(on) {
      live.compare = on;
      toggle.setAttribute("aria-checked", on ? "true" : "false");
      root.setAttribute("data-pq-ip-compare", on ? "on" : "off");
      diff.hidden = !on;
    }

    /* ---------- 播放：节奏照搬原件（第 0 步先停 0.9 s，之后每步 = 令牌移动 0.7 s + 停顿 0.9 s） ---------- */

    function stopPlayback() { live.playing = false; clearTimers(); }
    function scheduleNext(delay) {
      later(function () {
        if (!live.playing) return; // 已暂停 / 重置 / 卸载
        if (live.step >= LAST) { live.playing = false; syncControls(); return; }
        renderStep(live.step + 1);
        scheduleNext(MOVE_MS + HOLD_MS);
      }, delay);
    }
    function togglePlay() {
      if (live.playing) { stopPlayback(); syncControls(); return; } // ⏸ 暂停
      if (live.step >= LAST) { live.started = true; renderStep(0); } // ▶ 重播：从第 0 步重来
      else if (!live.started) { live.started = true; renderStep(live.step); } // ▶ 播放：令牌淡出
      live.playing = true;
      syncControls();
      scheduleNext(HOLD_MS);
    }
    function stepTo(n) {
      stopPlayback();
      live.started = true;
      renderStep(Math.max(0, Math.min(LAST, n)));
    }
    function resetAll() {
      stopPlayback();
      live.started = false;
      setCompare(false);
      renderStep(0);
    }

    play.addEventListener("click", togglePlay);
    prev.addEventListener("click", function () { stepTo(live.step - 1); });
    next.addEventListener("click", function () { stepTo(live.step + 1); });
    resetBtn.addEventListener("click", resetAll);
    toggle.addEventListener("click", function () { setCompare(!live.compare); });

    renderStep(0);

    /* ---------- 版式三档：按容器逻辑宽度（ResizeObserver，缺失时退回 window resize） ---------- */

    function layout() {
      var w = root.clientWidth;
      root.setAttribute("data-pq-ip-layout", !w || w < STACK_WIDTH ? "stack" : w < WIDE_WIDTH ? "mid" : "wide");
      placeTokens(true);
    }
    if (window.ResizeObserver) {
      live.ro = new ResizeObserver(function () { layout(); });
      live.ro.observe(root);
    } else {
      window.addEventListener("resize", layout);
    }
    layout();
    // 容器在 mount 期间仍是 loading（舞台 display:none）：就绪后再量一次
    later(layout, 0);

    /* ---------- 卸载：取消计时器 / RAF / 监听 ---------- */

    function teardown() {
      clearTimers();
      if (live.raf) { cancelAnimationFrame(live.raf); live.raf = 0; }
      if (live.ro) { live.ro.disconnect(); live.ro = null; }
      else window.removeEventListener("resize", layout);
    }
    return teardown;
  }

  Native.register({ id: ID, title: TITLE, mount: mount });
})();
