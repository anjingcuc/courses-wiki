/* ============================================================
 * lab-ability-model.js — 新建场景「能力模型配点」（#57 · lab-m7 星象台 · W16）
 *
 * 内容来源：周课件 docs/python/v2/slides/w16.html
 *   「AI 时代的程序员能力模型」—— 基础 / AI 协作 / 工程化 / 领域知识，四维相乘而非相加（任何一项为零，整体趋近于零）；
 *   「结课后的四条路线」—— Web / 后端 · 数据方向 · AI 工程 / 研究 · 产品方向。
 *
 * 玩法：先选一条路线（原生 radio 组），再把 20 个点分到四个维度（每维 −/+ 按钮与滑杆，键盘方向键可用；
 *   每维上限 12）。20 点恰好分完才能提交。
 * 判定（规则可解释，无唯一答案）：
 *   R1 每个维度 ≥ 2 点 —— 乘法模型下不能有一项接近零；
 *   R2 所选路线的主维度高于其他任何维度 —— 路线要有重点；
 *   R3 所选路线的支撑维度 ≥ 5 点（四分之一）—— 主维度离不开它的支撑。
 *   三条全过才通过；答错逐条说明违反了哪条规则及道理，提示是「先问这条路线每天在做什么」。
 * 草稿：{ route: "<路线 key>"|null, points: { basic, ai, eng, domain } }（各 0–12 的整数）。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Labs = window.PyQuestLabs;
  if (!Core || !Labs) { console.error("[pyquest] core.js / labs.js 未加载"); return; }

  function isPlainObject(value) { return typeof value === "object" && value !== null && !Array.isArray(value); }
  function isUint(value) { return typeof value === "number" && isFinite(value) && value >= 0 && Math.floor(value) === value; }

  var BUDGET = 20;
  var MAX_PER_DIM = 12;
  var FLOOR = 2;        // R1
  var SUPPORT_MIN = 5;  // R3

  var DIMENSIONS = [
    { key: "basic",  name: "基础",    desc: "编程与计算机基本功：数据结构直觉、网络与系统概念、发现问题——AI 越强，判断它对不对的能力越重要。" },
    { key: "ai",     name: "AI 协作", desc: "驾驭模型的工程能力：Prompt 设计、RAG / Agent 选型、输出验证、成本评估——本课程 M5 的全部。" },
    { key: "eng",    name: "工程化",  desc: "把原型变产品的能力：测试、版本控制、模块化、部署——M4 与 M6 反复打磨的部分。" },
    { key: "domain", name: "领域知识", desc: "懂业务才能定义问题：AI 是通用工具，价值落在具体领域，也是提出需求与设计品味的支撑。" },
  ];
  var DIM_KEYS = {};
  DIMENSIONS.forEach(function (d) { DIM_KEYS[d.key] = d; });

  // 四条路线：主维度 / 支撑维度（课件原文 → 规则）
  var ROUTES = [
    { key: "web",    name: "Web / 后端",  lead: "eng",    support: "basic",
      blurb: "FastAPI → 数据库 → Docker → 云：把期末项目升级成真正的多用户服务。",
      why: "后端路线的核心是把原型做成可靠服务——测试、版本控制、模块化、部署都是工程化；读懂数据库与云要靠网络与系统概念（基础）。" },
    { key: "data",   name: "数据方向",    lead: "basic",  support: "eng",
      blurb: "SQL → Pandas 进阶 → 数仓 / BI：M3 数据链路的专业化。",
      why: "数据路线吃的是数据结构直觉与对数据的手感（基础）；数仓 / BI 流水线要把原型做成可复用的流程，离不开工程化。" },
    { key: "airesearch", name: "AI 工程 / 研究", lead: "ai", support: "basic",
      blurb: "RAG / Agent 深入 → 微调 → 模型原理：读 transformer 论文、玩 Ollama 本地模型。",
      why: "AI 工程路线以驾驭模型的能力为主（Prompt、RAG / Agent 选型、输出验证、成本评估）；而模型原理与判断模型输出对不对，都建立在基础之上。" },
    { key: "product", name: "产品方向",   lead: "domain", support: "basic",
      blurb: "场景洞察 → 原型 → 迭代：技术是手段，解决问题才是目的。",
      why: "产品路线靠领域知识定义问题（场景洞察、懂业务）；把洞察变成能验证的原型，要靠发现问题与亲手实现的基本功（基础）。" },
  ];

  // 草稿形状由场景自己校验：导入非法草稿即抛（labs 状态模块会调用）
  function validateDraft(scene, draft) {
    if (draft.route !== null && draft.route !== undefined && !ROUTES.some(function (r) { return r.key === draft.route; })) {
      throw new Error("配点草稿的路线非法");
    }
    if (!isPlainObject(draft.points)) throw new Error("配点草稿的 points 必须是对象");
    DIMENSIONS.forEach(function (d) {
      var n = draft.points[d.key];
      if (!isUint(n) || n > MAX_PER_DIM) throw new Error("维度 " + d.key + " 的点数必须是 0–" + MAX_PER_DIM + " 的整数");
    });
  }

  /* ---------- 渲染：路线 radio 组 + 四个维度（− / 滑杆 / +）；提交在侧栏 ---------- */

  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function sumOf(points) { return DIMENSIONS.reduce(function (s, d) { return s + points[d.key]; }, 0); }
  function dimName(key) { return DIM_KEYS[key].name; }

  function renderModel(lab, scene, frame) {
    var game = frame.game;
    Core.ensureArchiveShape(game.state);
    var draft = game.state.labs[lab.id].drafts[scene.id];
    var route = null;
    var points = {};
    DIMENSIONS.forEach(function (d) { points[d.key] = Math.floor(BUDGET / DIMENSIONS.length); }); // 从 5/5/5/5 起步
    if (isPlainObject(draft)) {
      if (ROUTES.some(function (r) { return r.key === draft.route; })) route = draft.route;
      if (isPlainObject(draft.points)) {
        DIMENSIONS.forEach(function (d) { if (isUint(draft.points[d.key]) && draft.points[d.key] <= MAX_PER_DIM) points[d.key] = draft.points[d.key]; });
      }
    }
    var passed = false;
    var routeInputs = [], sliders = [], minusBtns = [], plusBtns = [], valueLabels = {};

    function persist() { Labs.saveDraft(game, lab, scene, { route: route, points: points }); }

    frame.challenge.classList.add("pq-lab-new", "pq-lab-model");
    var bar = Core.element("div", "pq-lab-new__bar");
    bar.appendChild(Core.element("span", "pq-lab-new__lead", "先选一条路线，再把 " + BUDGET + " 点分给四个维度"));
    var count = Core.element("span", "pq-lab-new__count");
    count.setAttribute("role", "status");
    count.setAttribute("aria-live", "polite");
    bar.appendChild(count);
    frame.challenge.appendChild(bar);

    var body = Core.element("div", "pq-lab-model__body");
    // 路线：原生 radio 组（方向键在组内移动）
    var routes = Core.element("fieldset", "pq-lab-optset pq-lab-routes");
    routes.appendChild(Core.element("legend", "pq-lab-optset__legend", "结课后的路线"));
    ROUTES.forEach(function (r) {
      var label = Core.element("label", "pq-lab-opt");
      var input = document.createElement("input");
      input.type = "radio";
      input.name = "pq-lab-route";
      input.value = r.key;
      input.checked = route === r.key;
      input.setAttribute("aria-label", r.name + "：" + r.blurb);
      input.addEventListener("change", function () {
        if (!input.checked || passed) return;
        route = r.key;
        persist();
        refresh();
      });
      label.appendChild(input);
      var texts = Core.element("span", "pq-lab-opt__texts");
      texts.appendChild(Core.element("b", "pq-lab-opt__title", r.name));
      texts.appendChild(Core.element("span", "pq-lab-opt__blurb", r.blurb));
      label.appendChild(texts);
      routes.appendChild(label);
      routeInputs.push(input);
    });
    body.appendChild(routes);

    // 维度：每行 − / 滑杆 / + + 当前点数
    var dims = Core.element("div", "pq-lab-dims");
    dims.setAttribute("role", "group");
    dims.setAttribute("aria-label", "能力维度配点");
    DIMENSIONS.forEach(function (d) {
      var row = Core.element("div", "pq-lab-dim");
      row.setAttribute("data-pq-dim", d.key);
      var head = Core.element("div", "pq-lab-dim__head");
      head.appendChild(Core.element("b", "pq-lab-dim__name", d.name));
      head.appendChild(Core.element("span", "pq-lab-dim__desc", d.desc));
      var ctl = Core.element("div", "pq-lab-dim__ctl");
      var minus = Core.button("−", "pq-lab-dim__btn");
      minus.setAttribute("aria-label", d.name + "：减 1 点");
      minus.setAttribute("data-pq-step", "-1");
      minus.addEventListener("click", function () { setDim(d.key, points[d.key] - 1); });
      var slider = document.createElement("input");
      slider.type = "range";
      slider.className = "pq-lab-dim__range";
      slider.min = "0";
      slider.max = String(MAX_PER_DIM);
      slider.step = "1";
      slider.setAttribute("aria-label", d.name + "的点数");
      slider.addEventListener("input", function () { setDim(d.key, Number(slider.value)); });
      var plus = Core.button("＋", "pq-lab-dim__btn");
      plus.setAttribute("aria-label", d.name + "：加 1 点");
      plus.setAttribute("data-pq-step", "1");
      plus.addEventListener("click", function () { setDim(d.key, points[d.key] + 1); });
      var value = Core.element("span", "pq-lab-dim__value");
      ctl.appendChild(minus);
      ctl.appendChild(slider);
      ctl.appendChild(plus);
      ctl.appendChild(value);
      row.appendChild(head);
      row.appendChild(ctl);
      dims.appendChild(row);
      sliders.push(slider);
      minusBtns.push(minus);
      plusBtns.push(plus);
      valueLabels[d.key] = value;
    });
    body.appendChild(dims);
    frame.challenge.appendChild(body);

    var submitBtn = Core.button("提交", "pq-btn pq-btn--primary");
    submitBtn.type = "submit";
    submitBtn.setAttribute("data-pq-submit", "");
    submitBtn.addEventListener("click", submit);
    frame.controls.appendChild(submitBtn);

    function setDim(key, value) {
      if (passed) return;
      var others = sumOf(points) - points[key];
      points[key] = clamp(value, 0, Math.min(MAX_PER_DIM, BUDGET - others)); // 不许超预算
      persist();
      refresh();
    }
    function refresh() {
      DIMENSIONS.forEach(function (d, i) {
        sliders[i].value = String(points[d.key]);
        sliders[i].setAttribute("aria-valuetext", points[d.key] + " 点");
        valueLabels[d.key].textContent = String(points[d.key]);
        minusBtns[i].disabled = points[d.key] === 0;
        plusBtns[i].disabled = points[d.key] >= MAX_PER_DIM || BUDGET - sumOf(points) === 0;
      });
      count.textContent = "已分配 " + sumOf(points) + " / " + BUDGET + " · 剩余 " + (BUDGET - sumOf(points)) + " 点";
      submitBtn.disabled = !route || sumOf(points) !== BUDGET;
    }

    function routeByKey(key) { var found = null; ROUTES.forEach(function (r) { if (r.key === key) found = r; }); return found; }

    // 三条规则（都可解释）：逐条检查，答错时把违反的条目列出来
    function judge() {
      var r = routeByKey(route);
      var problems = [];
      DIMENSIONS.forEach(function (d) {
        if (points[d.key] < FLOOR) problems.push("R1:" + d.key);
      });
      var leadValue = points[r.lead];
      var rival = null;
      DIMENSIONS.forEach(function (d) { if (d.key !== r.lead && points[d.key] >= leadValue) rival = d; });
      if (rival) problems.push("R2:" + rival.key);
      if (points[r.support] < SUPPORT_MIN) problems.push("R3");
      return { route: r, problems: problems, rival: rival };
    }

    function submit() {
      if (passed || !route || sumOf(points) !== BUDGET) return;
      Labs.recordAttempt(game, lab, scene);
      var verdict = judge();
      if (!verdict.problems.length) {
        passed = true;
        routeInputs.concat(sliders, minusBtns, plusBtns).forEach(function (el) { el.disabled = true; });
        submitBtn.disabled = true;
        Labs.saveDraft(game, lab, scene, null); // 完成：清掉草稿
        frame.pass("配点贴合 " + verdict.route.name + " 路线！");
        appendRouteNote(frame, verdict.route);
        return;
      }
      var lines = [];
      verdict.problems.forEach(function (code) {
        if (code.indexOf("R1:") === 0) { var k = code.slice(3); lines.push(dimName(k) + "只有 " + points[k] + " 点（乘法模型下每个维度至少 " + FLOOR + " 点）"); }
        else if (code.indexOf("R2:") === 0) { lines.push("主维度" + dimName(verdict.route.lead) + "应高于其他任何维度（现在" + dimName(code.slice(3)) + "不低于它）"); }
        else { lines.push("支撑维度" + dimName(verdict.route.support) + "至少 " + SUPPORT_MIN + " 点（现在 " + points[verdict.route.support] + " 点）"); }
      });
      frame.fail(verdict.problems.length + " 条规则没有满足：" + lines.join("；") + "。", scene.hint);
    }

    refresh();
  }

  // 解析：场景解析（模型与三条规则）之后，讲所选路线为什么主次如此
  function appendRouteNote(frame, route) {
    var box = Core.element("p", "pq-lab-model__route-note");
    box.appendChild(Core.element("b", "", route.name + "："));
    box.appendChild(document.createTextNode(route.why + " 满足规则的配点不止一种——关键是每一笔都说得出理由。"));
    frame.explanation.appendChild(box);
  }

  Labs.register({
    id: "lab-m7",
    scenes: [{
      id: "m7-ability-model",
      title: "能力模型配点",
      kind: "custom",
      brief: "星象台上有一张四维能力模型：基础、AI 协作、工程化、领域知识——四项相乘而非相加，任何一项为零整体趋近于零。先选一条结课后的深入路线，再把 20 个点分配到四个维度（每维最多 12 点）；20 点恰好分完才能提交。星象台按三条规则判断这份配点是否贴合所选路线：没有唯一答案，但每条规则都讲得出道理。",
      hint: "先问自己：这条路线每天在做什么？主维度应当领先，支撑维度不要低于 5 点（四分之一），每个维度至少 2 点——乘法模型下不能有一项接近零。",
      explanation: "四维能力模型的四个维度相乘而非相加：只会调 AI 不懂基础会被幻觉误导，只懂基础不会协作效率落后，能写代码但不懂业务就定义不出好问题。所以配点的三条规则是——每个维度至少 2 点（不能有一项接近零）、所选路线的主维度高于其他任何维度（路线要有重点）、支撑维度至少 5 点（主维度离不开它的支撑）。四条路线各有主次：Web / 后端以工程化为主、基础（网络与系统概念）为支撑；数据方向以基础（数据结构直觉）为主、工程化为支撑；AI 工程 / 研究以 AI 协作为主、基础（判断模型对不对）为支撑；产品方向以领域知识（懂业务、发现问题）为主、基础为支撑。满足规则的配点不止一种——关键是每一笔都说得出理由。",
      validateDraft: validateDraft,
      showScene: renderModel,
    }],
  });
})();
