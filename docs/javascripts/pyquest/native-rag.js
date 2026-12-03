/* ============================================================
 * native-rag.js — 原生演示：RAG 检索台（#74，GDD §7「原生演示」）
 *
 * 按 docs/python/demos/rag.html（只读原件）的全部教学交互在游戏内重制，不含 iframe、不改原件：
 *   - 七段流水线 知识库 → 切分 → 向量化 → 提问 → 检索 → 组装 → 生成：「提问」后按原件的节奏
 *     （0 / 0.9 / 1.6 / 2.5 / 3.5 / 4.6 / 5.7 s）逐段亮起，每段配一句说明；
 *   - top-k 滑块（1–4，默认 3）决定取回几块；RAG 开关关掉后跳过「检索」「组装」直接「生成」——
 *     没有资料可依据，模型给出幻觉回答（原件的幻觉模式：具体的错误细节 + 警示脚注）；
 *   - 语义向量空间 canvas：文档块向量（墨色点）、问题向量（河海青）、命中的 top-k（金色 + 虚线连线）、图例；
 *   - 「组装出的 Prompt」面板逐块列出取回的资料；回答带引用芯片与来源脚注；预设问题芯片。
 *
 * 与原件的有意差异
 *   - 语料里「考核细则」那一块与成绩类预设问题换成中性的 FAQ（AGENTS.md「内容原则」：课程安排由教师线下口述，
 *     游戏页面不写成绩与考核类政策——原块里的课堂检测 / 抽问方式一律不出现）；
 *     其余 7 块、2D 坐标、关键词打分（matchScore：命中关键词按长度计 1 / 2 分）、
 *     top-k 排序（空间距离 − 得分 × 0.06）与各阶段说明照搬原件。
 *   - 挂载时不自动提问（原件一打开就跑一遍）：学生点「提问 →」才开始；「重置」由容器卸载后重新 mount，
 *     回到这个初始态。
 *   - 问题点的落点抖动用问题文本的哈希代替 Math.random：同一问题同一张图。
 *   - 动效减弱（系统偏好或游戏设置）：不逐字打字、问题点不脉动不缓动；阶段节奏不变。
 *
 * 宿主
 *   PyQuestNative.register({ id: "rag-retrieval", title: "RAG 检索台", mount(container, ctx) → cleanup })
 *   cleanup 在卸载（换拍 / 切屏 / 重置 / 容器脱离文档）时取消全部计时器、动画帧与监听。
 *   版式随容器逻辑宽度切换：旅程演示列（≈554px）用 mid 两窄栏，实验室操作区 / 展开弹层用 wide 两栏，窄屏单列。
 *   课程旅程 W10 的 demo 节拍（w10.journey.json 的 "native": "rag-retrieval"）与实验室 lab-m5 的
 *   m5-rag-retrieval 场景（lab-wrapped.js 的 wrapped({ native })）挂的都是这一份。
 *   ctx：{ game, … }（宿主传入；动效减弱读游戏档案），host = container。
 *
 * DOM 契约（测试与后续工单只依赖这些；全部 data-pq-*，内容只走 textContent）
 *   div.pq-rag[data-pq-rag][data-pq-rag-state=idle|running|done][data-pq-rag-mode=rag|hallu][data-pq-rag-topk=n]
 *        [data-pq-rag-layout=stack|mid|wide]（按容器逻辑宽度：<520 单列 / <820 两窄栏 / ≥820 两栏，见 native-rag.css）
 *     form.pq-rag__ask
 *       input[type=text][data-pq-rag-question]                      问题
 *       div[role=group][aria-label=预设问题] > button[data-pq-rag-chip]   预设问题（文本 = 问题；点击 = 填入并提问）
 *       button[role=switch][aria-checked][data-pq-rag-switch]         RAG 开关；文案「RAG 开启」/「RAG 关闭（纯大模型）」
 *       button[type=submit][data-pq-rag-ask]                          「提问 →」
 *     ol[data-pq-rag-pipe] > li[data-pq-rag-stage=0..6][data-pq-on=true|false]   流水线阶段（aria-current=step 为最新亮起的）
 *     div.pq-rag__main
 *       section  语义向量空间：canvas[role=img][data-pq-rag-canvas][data-pq-rag-hits="<id> <id>…"]（按相近程度排序）
 *                + 图例 + label「top-k（检索条数）：」input[type=range][data-pq-rag-topk] + em[data-pq-rag-topk-label]
 *       section  组装出的 Prompt：div[data-pq-rag-docs]（文档芯片，切分后隔三项虚线）
 *                pre[data-pq-rag-prompt] > [data-pq-rag-chunk=<id>]
 *                div[data-pq-rag-answer][data-pq-rag-answer-mode=none|rag|hallu] > span[data-pq-rag-cite=<id>]
 *     p[data-pq-rag-caption][role=status][aria-live=polite]           每个阶段一句说明
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Native = window.PyQuestNative;
  if (!Core || !Native) { console.error("[pyquest] core.js / native.js 未加载"); return; }

  var ID = "rag-retrieval";
  var TITLE = "RAG 检索台";
  var DEFAULT_QUESTION = "RAG 是什么原理？";
  var TOPK_DEFAULT = 3, TOPK_MIN = 1, TOPK_MAX = 4;
  var CANVAS_H = 330;      // 语义空间画布的逻辑高度（原件同值）
  var TYPE_MS = 16;        // 打字机：每字毫秒数（原件同值）
  var EASE = 0.07;         // 问题点缓动系数（原件同值）
  var STACK_WIDTH = 520;   // 容器逻辑宽度低于此值：主区单列（窄屏纵向列）
  var WIDE_WIDTH = 820;    // 达到此值：主区两栏 + 画布 330；两者之间（旅程演示列 ≈ 554px）为 mid：两窄栏 + 画布压低

  var STAGES = [
    { name: "知识库", sub: "课程文档" },
    { name: "切分", sub: "chunking" },
    { name: "向量化", sub: "embedding" },
    { name: "提问", sub: "query 向量" },
    { name: "检索", sub: "top-k 近邻" },
    { name: "组装", sub: "prompt" },
    { name: "生成", sub: "有据回答" },
  ];
  var STAGE_AT = [0, 900, 1600, 2500, 3500, 4600, 5700];

  /* ---- 课程知识库（演示用迷你语料）：坐标 / 关键词 / 打分照搬原件，第 1 块换成中性 FAQ ---- */
  var CHUNKS = [
    { id: 1, doc: "学习指南.md", x: 0.18, y: 0.30, kw: ["提问", "卡住", "报错", "求助", "答疑", "不会", "怎么办", "帮助", "怎么问"],
      text: "提问三要素：说清目标、给出背景与约束、说明期望的输出形式；卡住时先贴报错原文与已尝试的做法再求助。",
      ans: "提一个好问题要说清三件事：目标是什么、背景与约束有哪些、期望什么样的输出形式；卡住时先贴出报错原文和已经尝试过的做法再去求助，别人才帮得上忙" },
    { id: 2, doc: "学习指南.md", x: 0.24, y: 0.52, kw: ["ai", "人工智能", "大模型", "协作", "结对", "允许", "政策", "作业", "写作业", "能用", "课堂", "练习"],
      text: "AI 政策：全课程鼓励 AI 结对开发，课堂练习与课程安排以课堂说明为准。",
      ans: "可以用 AI 结对编程完成作业，这是课程鼓励的方式；课堂练习与课程安排以课堂说明为准，遇到问题先自己读报错、再求助" },
    { id: 3, doc: "项目池.md", x: 0.55, y: 0.22, kw: ["项目", "期末", "做什么", "选题", "题目", "答辩", "大项目", "能做"],
      text: "期末项目池五选一：AI 知识库助手、智能学伴、AI 创意工坊、智能数据分析师、AI 客服机器人。",
      ans: "期末大项目从五个项目池中任选其一：AI 知识库助手（RAG）、智能学伴（多轮对话 + Function Calling）、AI 创意工坊（多模态）、智能数据分析师（自然语言查数据）、AI 客服机器人（RAG + 工具调用），需在答辩中说清每一行代码" },
    { id: 4, doc: "项目池.md", x: 0.68, y: 0.44, kw: ["组队", "几个人", "分工", "小组", "个人"],
      text: "项目可 2–3 人分组或个人完成，需提交 AI 协作日志。",
      ans: "项目可以 2–3 人一组，也可以个人完成；无论哪种形式都需要提交 AI 协作日志，记录 prompt 与人工修改" },
    { id: 5, doc: "M5讲义/RAG.md", x: 0.42, y: 0.74, kw: ["rag", "检索", "增强", "原理", "向量", "embedding", "是什么", "语义"],
      text: "RAG = Retrieval-Augmented Generation：先检索知识库中最相关的块，拼进 prompt，再让 LLM 基于这些材料回答，缓解幻觉与知识过时。",
      ans: "RAG（检索增强生成）的原理是：把文档切分并向量化存入知识库；用户提问时同样向量化，检索最相近的 top-k 块，拼接进 prompt 交给大模型，让回答「有据可依」，从而缓解幻觉和知识截止问题" },
    { id: 6, doc: "M5讲义/RAG.md", x: 0.58, y: 0.86, kw: ["切分", "chunk", "分块", "大小", "策略"],
      text: "切分（chunking）策略：按段落/固定 token 数切，块太小丢上下文、太大检索不精准，需实验调优。",
      ans: "切分策略通常按段落或固定 token 数进行；块太小会丢失上下文语义，太大则检索不精准且浪费 token，需要通过实验调优（这也是课程作业⑤的一部分）" },
    { id: 7, doc: "课程大纲.xlsx", x: 0.12, y: 0.76, kw: ["课时", "模块", "大纲", "几节", "课程", "内容", "学什么"],
      text: "48 课时 8 模块：导论、环境工具、语言核心、数据获取、工程化、AI 应用开发（12 课时）、综合项目（14 课时）、展望。",
      ans: "课程共 48 课时、8 个模块：M0 导论、M1 环境与工具链、M2 语言核心、M3 数据获取与处理、M4 工程化、M5 AI 应用开发（12 课时核心模块）、M6 综合项目实战（14 课时）、M7 总结展望" },
    { id: 8, doc: "课程大纲.xlsx", x: 0.86, y: 0.70, kw: ["工具", "用什么", "软件", "编辑器", "kimi", "trae", "环境"],
      text: "工具链：VSCode + Trae + Kimi Code CLI + DeepSeek API，版本控制用 Git。",
      ans: "课程工具链以国产 AI 工具为主：VSCode + Trae（IDE 内 AI）、Kimi Code（CLI 编程 Agent）、DeepSeek API（大模型接口），配合 Git 做版本控制" },
  ];
  var PRESETS = ["遇到问题怎么求助？", "能用 AI 写作业吗？", "期末项目能做什么？", "RAG 是什么原理？"];
  var HALLU = {
    ans: "据我所知这门课上机用 Jupyter Notebook，装好 Anaconda 就够了；后半学期讲 Django 建站和 Scrapy 爬虫框架，最后交一个网站大作业。建议先把列表的 17 个方法背熟，比如 append、extend、sort……",
    warn: "⚠ 以上为纯大模型幻觉示例——模型并不知道这门课的真实安排，RAG 关闭时它只能靠「常见课程」的先验瞎猜",
  };

  // 游戏调色板（GDD §14；canvas 不能用 CSS 变量，这里写字面值）
  var INK = "#2b1d0e", GOLD = "#e3a33b", RIVER = "#3aa7b8";
  var MONO = "'JetBrains Mono', 'Fira Mono', ui-monospace, Consolas, monospace";

  /* ------------------------------------------------------------
   * 打分与检索（照搬原件）
   * ------------------------------------------------------------ */

  // 关键词命中：长度 > 2 计 2 分，否则 1 分
  function matchScore(q, chunk) {
    var score = 0;
    var ql = q.toLowerCase();
    chunk.kw.forEach(function (k) { if (ql.indexOf(k) >= 0) score += k.length > 2 ? 2 : 1; });
    return score;
  }

  function hash01(text) {
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) / 4294967296;
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  // 问题点落点：有关键词命中的块 → 最佳命中块的右下 (x+0.06, y+0.07)；否则落在中心附近
  function questionTarget(q) {
    var best = null, bestScore = -1;
    CHUNKS.forEach(function (c) { var s = matchScore(q, c); if (s > bestScore) { best = c; bestScore = s; } });
    var ox = 0.5 + (hash01(q) - 0.5) * 0.08, oy = 0.5 + (hash01(q + "#y") - 0.5) * 0.08;
    if (bestScore > 0) { ox = best.x + 0.06; oy = best.y + 0.07; }
    return { x: 0.5, y: 0.5, tx: clamp(ox, 0.04, 0.96), ty: clamp(oy, 0.06, 0.94) };
  }

  // top-k：空间距离 − 关键词得分 × 0.06，越近越靠前
  function rank(q, target) {
    return CHUNKS.slice().sort(function (a, b) {
      return (Math.hypot(a.x - target.tx, a.y - target.ty) - matchScore(q, a) * 0.06)
        - (Math.hypot(b.x - target.tx, b.y - target.ty) - matchScore(q, b) * 0.06);
    });
  }

  /* ------------------------------------------------------------
   * 挂载
   * ------------------------------------------------------------ */

  function mount(container, ctx) {
    ctx = ctx || {};
    var live = { timers: [], raf: 0, ro: null, qPt: null, hits: [], topk: TOPK_DEFAULT, ragOn: true };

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

    var root = Core.element("div", "pq-rag");
    root.setAttribute("data-pq-rag", "");
    root.setAttribute("data-pq-rag-state", "idle");
    root.setAttribute("data-pq-rag-mode", "rag");
    root.setAttribute("data-pq-rag-topk", String(TOPK_DEFAULT));

    // 提问行：输入 + 预设 + RAG 开关 + 提问
    var form = Core.element("form", "pq-rag__ask");
    form.addEventListener("submit", function (event) { event.preventDefault(); run(); });
    var input = document.createElement("input");
    input.type = "text";
    input.className = "pq-rag__input";
    input.setAttribute("data-pq-rag-question", "");
    input.setAttribute("aria-label", "问题");
    input.placeholder = "问一个关于本课程的问题";
    input.value = DEFAULT_QUESTION;
    input.autocomplete = "off";
    form.appendChild(input);

    var chips = Core.element("div", "pq-rag__chips");
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", "预设问题");
    PRESETS.forEach(function (q) {
      var chip = Core.button(q, "pq-rag__chip", function () { input.value = q; run(); });
      chip.setAttribute("data-pq-rag-chip", "");
      chips.appendChild(chip);
    });
    form.appendChild(chips);

    var toggle = Core.button("", "pq-rag__toggle", function () { setRag(!live.ragOn); });
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("data-pq-rag-switch", "");
    toggle.setAttribute("aria-checked", "true");
    toggle.title = "切换后对比：纯大模型 vs RAG";
    toggle.appendChild(Core.element("span", "pq-rag__toggle-track"));
    var toggleText = Core.element("span", "pq-rag__toggle-text", "RAG 开启");
    toggle.appendChild(toggleText);
    form.appendChild(toggle);

    var go = Core.button("提问 →", "pq-btn pq-btn--primary pq-rag__go");
    go.type = "submit";
    go.setAttribute("data-pq-rag-ask", "");
    form.appendChild(go);
    root.appendChild(form);

    // 流水线
    var pipe = Core.element("ol", "pq-rag__pipe");
    pipe.setAttribute("data-pq-rag-pipe", "");
    pipe.setAttribute("aria-label", "RAG 流水线阶段");
    var stageEls = STAGES.map(function (stage, i) {
      var li = Core.element("li", "pq-rag__stage");
      li.setAttribute("data-pq-rag-stage", String(i));
      li.setAttribute("data-pq-on", "false");
      var name = Core.element("b", "pq-rag__stage-name");
      name.appendChild(Core.element("span", "pq-rag__stage-num", String(i)));
      name.appendChild(document.createTextNode(stage.name));
      li.appendChild(name);
      li.appendChild(Core.element("span", "pq-rag__stage-sub", stage.sub));
      pipe.appendChild(li);
      return li;
    });
    function light(i) {
      stageEls.forEach(function (li, k) {
        if (k === i) { li.setAttribute("data-pq-on", "true"); li.setAttribute("aria-current", "step"); }
        else li.removeAttribute("aria-current");
      });
    }
    function resetStages() {
      stageEls.forEach(function (li) { li.setAttribute("data-pq-on", "false"); li.removeAttribute("aria-current"); });
    }
    root.appendChild(pipe);

    // 主区：左 语义向量空间 / 右 组装出的 Prompt → 生成
    var main = Core.element("div", "pq-rag__main");
    var space = Core.element("section", "pq-rag__panel pq-rag__panel--space");
    space.setAttribute("aria-label", "语义向量空间");
    var spaceTitle = Core.element("h3", "pq-rag__panel-title");
    spaceTitle.appendChild(document.createTextNode("语义向量空间 "));
    var topkLabel = Core.element("em", "pq-rag__topk-label", "top-k = " + TOPK_DEFAULT);
    topkLabel.setAttribute("data-pq-rag-topk-label", "");
    spaceTitle.appendChild(topkLabel);
    space.appendChild(spaceTitle);

    var canvas = document.createElement("canvas");
    canvas.className = "pq-rag__canvas";
    canvas.setAttribute("data-pq-rag-canvas", "");
    canvas.setAttribute("data-pq-rag-hits", "");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "语义向量空间：8 个文档块向量（墨色点），尚未提问");
    canvas.height = CANVAS_H;
    space.appendChild(canvas);
    var c2d = canvas.getContext("2d");

    var legend = Core.element("div", "pq-rag__legend");
    [["文档块向量", "is-doc"], ["问题向量", "is-query"], ["命中的 top-k", "is-hit"]].forEach(function (item) {
      var row = Core.element("span", "pq-rag__legend-item");
      var dot = Core.element("i", "pq-rag__legend-dot " + item[1]);
      dot.setAttribute("aria-hidden", "true");
      row.appendChild(dot);
      row.appendChild(document.createTextNode(item[0]));
      legend.appendChild(row);
    });
    space.appendChild(legend);

    var sliderLabel = Core.element("label", "pq-rag__topk");
    sliderLabel.appendChild(document.createTextNode("top-k（检索条数）："));
    var slider = document.createElement("input");
    slider.type = "range";
    slider.min = String(TOPK_MIN);
    slider.max = String(TOPK_MAX);
    slider.step = "1";
    slider.value = String(TOPK_DEFAULT);
    slider.setAttribute("data-pq-rag-topk", "");
    slider.addEventListener("input", function () { setTopk(parseInt(slider.value, 10)); });
    sliderLabel.appendChild(slider);
    var sliderText = Core.element("span", "pq-rag__topk-text", "top-k = " + TOPK_DEFAULT); // 标题旁那份的回声，让滑块自己也能读出当前值
    sliderLabel.appendChild(sliderText);
    space.appendChild(sliderLabel);
    main.appendChild(space);

    var promptPanel = Core.element("section", "pq-rag__panel pq-rag__panel--prompt");
    promptPanel.setAttribute("aria-label", "组装出的 Prompt 与生成");
    promptPanel.appendChild(Core.element("h3", "pq-rag__panel-title", "组装出的 Prompt → 生成"));
    var docs = Core.element("div", "pq-rag__docs");
    docs.setAttribute("data-pq-rag-docs", "");
    promptPanel.appendChild(docs);
    var promptBox = Core.element("pre", "pq-rag__prompt", "点击「提问」开始，观察每个阶段。");
    promptBox.setAttribute("data-pq-rag-prompt", "");
    promptPanel.appendChild(promptBox);
    var answer = Core.element("div", "pq-rag__answer");
    answer.setAttribute("data-pq-rag-answer", "");
    answer.setAttribute("data-pq-rag-answer-mode", "none");
    answer.setAttribute("aria-label", "回答");
    answer.appendChild(Core.element("span", "pq-rag__placeholder", "回答将出现在这里（带引用标注）"));
    promptPanel.appendChild(answer);
    main.appendChild(promptPanel);
    root.appendChild(main);

    var caption = Core.element("p", "pq-rag__caption");
    caption.setAttribute("data-pq-rag-caption", "");
    caption.setAttribute("role", "status");
    caption.setAttribute("aria-live", "polite");
    root.appendChild(caption);
    function cap(lead, text) {
      Core.clear(caption);
      caption.appendChild(Core.element("b", "", lead));
      caption.appendChild(document.createTextNode(text));
    }
    cap("操作说明：", "输入问题（或点预设）→ 提问；拖动 top-k 看检索变化；关闭 RAG 开关，对比无检索时的回答。");

    container.appendChild(root);

    /* ---------- 状态 ---------- */

    function setRag(on) {
      live.ragOn = on;
      toggle.setAttribute("aria-checked", on ? "true" : "false");
      toggleText.textContent = on ? "RAG 开启" : "RAG 关闭（纯大模型）";
      root.setAttribute("data-pq-rag-mode", on ? "rag" : "hallu");
    }
    function setTopk(value) {
      live.topk = clamp(value || TOPK_DEFAULT, TOPK_MIN, TOPK_MAX);
      slider.value = String(live.topk);
      topkLabel.textContent = "top-k = " + live.topk;
      sliderText.textContent = topkLabel.textContent;
      root.setAttribute("data-pq-rag-topk", String(live.topk));
    }

    /* ---------- 画布：语义向量空间 ---------- */

    function stageScale() {
      var game = ctx.game;
      return game && game.scale > 0 ? Math.min(game.scale, 2) : 1; // 舞台被放大时画布也提分辨率，缩小则不降
    }
    function sizeCanvas() {
      var w = canvas.clientWidth;
      if (!w) return;
      var ratio = Math.min(window.devicePixelRatio || 1, 2) * Math.max(1, stageScale());
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(canvasH() * ratio);
      if (c2d) c2d.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    function canvasH() { return canvas.clientHeight || CANVAS_H; } // CSS 在窄屏下压低画布，绘制按实际高度缩放
    function describeCanvas() {
      var ids = live.hits.map(function (h) { return String(h.id); }).join(" ");
      canvas.setAttribute("data-pq-rag-hits", ids);
      var spoken = live.hits.map(function (h) { return "#" + h.id; }).join(" ");
      canvas.setAttribute("aria-label", live.qPt
        ? "语义向量空间：8 个文档块向量（墨色点）、问题向量（青色）" + (spoken ? "，命中的 top-" + live.topk + "：" + spoken : "，RAG 已关闭，没有检索")
        : "语义向量空间：8 个文档块向量（墨色点），尚未提问");
    }
    function draw() {
      if (!c2d) return;
      var w = canvas.clientWidth, h = canvasH();
      if (!w) return;
      c2d.clearRect(0, 0, w, h);
      // 网格
      c2d.strokeStyle = "rgba(43, 29, 14, 0.14)";
      c2d.lineWidth = 1;
      for (var gx = 0; gx <= w; gx += 36) { c2d.beginPath(); c2d.moveTo(gx + 0.5, 0); c2d.lineTo(gx + 0.5, h); c2d.stroke(); }
      for (var gy = 0; gy <= h; gy += 36) { c2d.beginPath(); c2d.moveTo(0, gy + 0.5); c2d.lineTo(w, gy + 0.5); c2d.stroke(); }

      // 命中连线：问题向量 → 命中块
      if (live.qPt) {
        live.hits.forEach(function (hit) {
          c2d.beginPath();
          c2d.moveTo(live.qPt.x * w, live.qPt.y * h);
          c2d.lineTo(hit.x * w, hit.y * h);
          c2d.strokeStyle = "rgba(227, 163, 59, 0.8)";
          c2d.setLineDash([5, 4]);
          c2d.lineWidth = 1.6;
          c2d.stroke();
          c2d.setLineDash([]);
        });
      }

      // 文档块向量
      CHUNKS.forEach(function (c) {
        var px = c.x * w, py = c.y * h;
        var isHit = live.hits.indexOf(c) >= 0;
        var r = isHit ? 10 : 6;
        if (isHit) {
          var g = c2d.createRadialGradient(px, py, 1, px, py, 26);
          g.addColorStop(0, "rgba(227, 163, 59, 0.38)");
          g.addColorStop(1, "rgba(227, 163, 59, 0)");
          c2d.fillStyle = g;
          c2d.beginPath(); c2d.arc(px, py, 26, 0, 7); c2d.fill();
        }
        c2d.beginPath(); c2d.arc(px, py, r, 0, 7);
        c2d.fillStyle = isHit ? GOLD : INK;
        c2d.fill();
        if (isHit) { c2d.lineWidth = 2; c2d.strokeStyle = INK; c2d.stroke(); } // 2px 墨线（图标规范）
        c2d.font = "13px " + MONO;
        c2d.fillStyle = isHit ? "#7a4a10" : "rgba(43, 29, 14, 0.85)";
        c2d.textAlign = "center";
        c2d.fillText("#" + c.id, px, py - r - 7);
      });

      // 问题向量
      if (live.qPt) {
        var qx = live.qPt.x * w, qy = live.qPt.y * h;
        var pulse = reduced() ? 0 : 3 + Math.sin(Date.now() / 300) * 2;
        c2d.beginPath(); c2d.arc(qx, qy, 14 + pulse, 0, 7);
        c2d.strokeStyle = "rgba(58, 167, 184, 0.7)"; c2d.lineWidth = 1.5; c2d.stroke();
        c2d.beginPath(); c2d.arc(qx, qy, 7, 0, 7);
        c2d.fillStyle = RIVER; c2d.fill();
        c2d.lineWidth = 2; c2d.strokeStyle = INK; c2d.stroke();
        c2d.font = "600 13px 'Noto Sans SC', 'PingFang SC', sans-serif";
        c2d.fillStyle = "#1f6f7c";
        // 宽画布：标签在点上方（原件）；窄画布：放右侧，免得压住命中的块号
        if (w >= 400) { c2d.textAlign = "center"; c2d.fillText("问题", qx, qy - 22); }
        else { c2d.textAlign = "left"; c2d.fillText("问题", qx + 13, qy + 4); }
      }
    }
    function frame() {
      live.raf = 0;
      if (!live.qPt) return;
      if (reduced()) { live.qPt.x = live.qPt.tx; live.qPt.y = live.qPt.ty; draw(); return; } // 不脉动：落定即停，不再占动画帧
      live.qPt.x += (live.qPt.tx - live.qPt.x) * EASE;
      live.qPt.y += (live.qPt.ty - live.qPt.y) * EASE;
      draw();
      live.raf = requestAnimationFrame(frame);
    }
    function startRaf() { stopRaf(); live.raf = requestAnimationFrame(frame); }
    function stopRaf() { if (live.raf) { cancelAnimationFrame(live.raf); live.raf = 0; } }
    function onVisibility() { if (document.hidden) stopRaf(); else if (live.qPt) startRaf(); }
    document.addEventListener("visibilitychange", onVisibility);

    // 画布尺寸与主区单双列随容器宽度：ResizeObserver（缺失时退回 window resize）
    function layout() {
      sizeCanvas();
      var w = root.clientWidth;
      root.setAttribute("data-pq-rag-layout", !w || w < STACK_WIDTH ? "stack" : w < WIDE_WIDTH ? "mid" : "wide");
      if (!live.raf) draw();
    }
    if (window.ResizeObserver) {
      live.ro = new ResizeObserver(function () { layout(); });
      live.ro.observe(root);
    } else {
      window.addEventListener("resize", layout);
    }
    layout();

    /* ---------- 提问：逐阶段 ---------- */

    function addDoc(name) {
      var d = Core.element("span", "pq-rag__doc", name);
      docs.appendChild(d);
    }
    function resetAnswer() {
      Core.clear(answer);
      answer.classList.remove("is-hallu");
      answer.setAttribute("data-pq-rag-answer-mode", "none");
      answer.appendChild(Core.element("span", "pq-rag__placeholder", "…"));
    }
    function done() {
      root.setAttribute("data-pq-rag-state", "done");
    }
    function typeAnswer(text, hallu, citations) {
      Core.clear(answer);
      answer.classList.toggle("is-hallu", !!hallu);
      answer.setAttribute("data-pq-rag-answer-mode", hallu ? "hallu" : "rag");
      var body = Core.element("span", "pq-rag__answer-text");
      answer.appendChild(body);
      var i = 0;
      var instant = reduced();
      (function tw() {
        if (i < text.length && !instant) { body.textContent += text[i++]; later(tw, TYPE_MS); return; }
        body.textContent = text;
        finishAnswer(hallu, citations || []);
      })();
    }
    function finishAnswer(hallu, citations) {
      answer.appendChild(document.createElement("br"));
      if (hallu) {
        answer.appendChild(Core.element("span", "pq-rag__warn", HALLU.warn));
        done();
        return;
      }
      var source = Core.element("span", "pq-rag__source", "来源：" + uniqueDocs(citations).join(" · ") + "（块 ");
      citations.forEach(function (c) {
        var chip = Core.element("span", "pq-rag__cite", "#" + c.id);
        chip.setAttribute("data-pq-rag-cite", String(c.id));
        chip.title = "块 #" + c.id + "：" + c.text;
        source.appendChild(chip);
        source.appendChild(document.createTextNode(" "));
      });
      source.appendChild(document.createTextNode("）"));
      answer.appendChild(source);
      done();
    }
    function uniqueDocs(list) {
      var out = [];
      list.forEach(function (c) { if (out.indexOf(c.doc) < 0) out.push(c.doc); });
      return out;
    }

    function run() {
      clearTimers();
      stopRaf();
      var q = input.value.trim() || DEFAULT_QUESTION;
      live.hits = [];
      live.qPt = null;
      live.topk = clamp(parseInt(slider.value, 10) || TOPK_DEFAULT, TOPK_MIN, TOPK_MAX);
      root.setAttribute("data-pq-rag-state", "running");
      resetStages();
      Core.clear(docs);
      promptBox.textContent = "";
      resetAnswer();
      describeCanvas();
      sizeCanvas();
      draw();

      var steps = [
        function () { // 0 知识库
          light(0);
          cap("阶段 0 · 知识库：", "这里有 8 个来自课程文档的切块（墨色点）。真实项目中可以是 PDF、Markdown、网页的几千个块。");
          CHUNKS.slice(0, 4).forEach(function (c) { addDoc(c.doc); });
          later(function () { CHUNKS.slice(4).forEach(function (c) { addDoc(c.doc); }); }, 220);
        },
        function () { // 1 切分
          light(1);
          cap("阶段 1 · 切分：", "长文档被切成合适大小的块——太小丢上下文，太大检索不准。虚线框表示切分边界。");
          Array.prototype.forEach.call(docs.children, function (d, i) { if (i % 3 === 2) d.classList.add("is-cut"); });
        },
        function () { // 2 向量化
          light(2);
          cap("阶段 2 · 向量化：", "每个块经过 embedding 模型变成向量。演示里映射成 2D 点——语义相近的块在空间中相邻（同文档的块自然聚在一起）。");
        },
        function () { // 3 提问
          light(3);
          cap("阶段 3 · 提问：", "「" + q + "」同样被向量化，落进这片语义空间。");
          live.qPt = questionTarget(q);
          describeCanvas();
          startRaf();
        },
        function () { // 4 检索（RAG 关闭：直接生成）
          if (!live.ragOn) {
            light(6);
            cap("RAG 已关闭：", "问题直接发给大模型，没有任何资料佐证——看看它编得有多认真。");
            describeCanvas();
            typeAnswer(HALLU.ans, true); // 警示脚注在打完字后由 finishAnswer 追加
            return;
          }
          light(4);
          live.hits = rank(q, live.qPt).slice(0, live.topk);
          describeCanvas();
          if (!live.raf) draw(); // 动效减弱时没有动画帧在跑：命中高亮要自己画一次
          cap("阶段 4 · 检索 top-" + live.topk + "：", "离问题向量最近的 " + live.topk + " 个块被选中（金色）：" +
            live.hits.map(function (h) { return "#" + h.id; }).join(" ") + "。语义检索找到的不只是字面匹配——问法不同，也能命中同一块资料。");
        },
        function () { // 5 组装
          if (!live.ragOn) return;
          light(5);
          promptBox.textContent = "";
          appendLine(promptBox, "hl", "system:", " 你是课程助教，仅依据以下资料回答，标注引用编号。");
          appendLine(promptBox, "hl", "资料：", "");
          live.hits.forEach(function (h) { appendChunk(promptBox, h); });
          var user = Core.element("span");
          user.appendChild(Core.element("span", "is-hl", "user: "));
          user.appendChild(Core.element("span", "is-q", q));
          promptBox.appendChild(user);
          cap("阶段 5 · 组装 Prompt：", "检索到的块 + 指令 + 问题拼成最终 prompt。「仅依据资料回答」这条指令是防幻觉的关键一环。");
        },
        function () { // 6 生成
          if (!live.ragOn) return;
          light(6);
          var citations = live.hits;
          var body = citations.length ? citations[0].ans : "";
          if (citations[1]) body += "；此外" + citations[1].ans;
          typeAnswer(body + "。", false, citations);
          cap("阶段 6 · 生成：", "大模型基于资料作答并标注引用。试着换问题、调 top-k，或关掉 RAG 对比幻觉。");
        },
      ];
      steps.forEach(function (step, i) { later(step, STAGE_AT[i]); });
    }
    function appendLine(pre, cls, lead, rest) {
      var line = Core.element("span");
      line.appendChild(Core.element("span", "is-" + cls, lead));
      if (rest) line.appendChild(document.createTextNode(rest));
      pre.appendChild(line);
      pre.appendChild(document.createTextNode("\n"));
    }
    function appendChunk(pre, hit) {
      var chunk = Core.element("span", "is-chunk", "[" + hit.id + "] " + hit.text);
      chunk.setAttribute("data-pq-rag-chunk", String(hit.id));
      pre.appendChild(chunk);
      pre.appendChild(document.createTextNode("\n"));
    }

    /* ---------- 卸载：取消计时器 / RAF / 监听 ---------- */

    function teardown() {
      clearTimers();
      stopRaf();
      if (live.ro) { live.ro.disconnect(); live.ro = null; }
      else window.removeEventListener("resize", layout);
      document.removeEventListener("visibilitychange", onVisibility);
    }
    return teardown;
  }

  Native.register({ id: ID, title: TITLE, mount: mount });
})();
