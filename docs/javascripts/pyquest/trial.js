/* ============================================================
 * trial.js — PyQuestTrial：试炼端到端（GDD §8）
 *
 * 入口：关卡面板（map.js）里 button[data-pq-action="trial"] 由本文件在
 *   PyQuestCore.hooks.after('showLevelPanel', fn) 里启用并接管；点击 = ctx.close() + PyQuestTrial.start(game, id)。
 *
 * 流程
 *   start(game, levelId)  建 section.pq-screen.pq-trial[role=region][aria-label=试炼][data-pq-trial=<id>]，
 *                         显示 pq-loading，PyQuestQuestions.loadPool(id) → 有合法草稿先弹「继续上次试炼？」
 *                         （继续前次 / 重新开始；Esc = 返回地图、草稿保留），否则按档案种子抽题开新局。
 *   一屏一题              h2.pq-trial__question[data-pq-question]（纯 textContent，行内 `code` → <code>）；
 *                         选项 button.pq-trial__option[data-pq-option=<显示位>][aria-pressed]（选项序由种子洗过）；
 *                         选择即锁定 → [data-pq-feedback][role=status] 给对错与解析 → [data-pq-action="next"]
 *                         （最后一题文案「查看结算」）；Esc 或 [data-pq-action="back"] 离开，草稿已落盘。
 *                         顶部 [data-pq-progress]「第 n / N 题」+ [data-pq-bugs=<剩余>] Bug 幻影：答对一只
 *                         .pq-bug 加 is-formatted（CSS 动画，动效减弱时只剩终态）。
 *   解题卡                button[data-pq-item="solve-card"]：只在 (inventory['solve-card'] || 0) > 0 且未作答时可用；
 *                         以种子洗掉两个错误项（hidden）、draft.assisted = true、库存 −1、落盘。
 *   草稿 TrialDraft（GDD §13）{ id, levelId, seed, questionOrder[], optionOrder{qid: 原下标序}, answers{qid: 原下标},
 *                         assisted, index } 每次作答 / 前进后 saveArchive；题池变了导致 id 对不上即视为过期。
 *   结算                  PyQuestEconomy.settleTrial(state, id, { correct, total, assisted }) → PyQuestMap.refresh(game)
 *                         → section.pq-screen.pq-result[aria-label=试炼结算][data-pq-result=<id>]：
 *                         幻影清场 → 星级逐颗 → 金币逐枚计数 → [data-pq-drop]（#55 填）→ 课堂小贴士 → 返回地图 / 再试一次。
 *
 * ------------------------------------------------------------
 * 公开接口（后续工单只依赖这些）
 * ------------------------------------------------------------
 * PyQuestTrial.DRAW                 每次抽题数（= PyQuestQuestions.DRAW）
 * PyQuestTrial.start(game, levelId) → Promise<Section|null>（过期 / 不可用时 null）
 * PyQuestTrial.result(game)         当前结算页对应的结算结果（PyQuestEconomy.settleTrial 的返回值），没有则 null
 * PyQuestTrial.onResult(fn) → 取消函数
 *                                   结算页 DOM 建好后调用 fn({ game, id, section, result, dropHost })；
 *                                   #55 掉落用 dropHost（= [data-pq-drop]）渲染。注意 Core.hooks.after('showResult')
 *                                   与 showMap 一样只拿到空壳（Game#show 在建壳时就跑了钩子），要拿内容请用 onResult。
 * 结算页标记（data-pq-*；#55 用 onResult 的 dropHost，#56 用 PyQuestTrial.result(game)）
 *   section[data-pq-result=<id>]，有 [data-pq-perfect] / [data-pq-assisted] / [data-pq-doubled] 即表示完美 / 协助 / 双倍
 *   [data-pq-beat=phantoms|stars|coins|drop|tip] 五个动画节拍，依次：
 *     stars  [data-pq-stars=<n>]（子项 .pq-result__star[data-pq-star=on|off]）
 *     coins  [data-pq-coins=<实发>] > [data-pq-coin-count]（逐枚计数中的数字）
 *     drop   [data-pq-drop] 空容器（#55 填充后才占位）
 *     tip    [data-pq-tip] 课堂小贴士（旅程 JSON 的 fieldnote，没有则静态贴士）
 * 音效：PyQuestAudio.play('correct' | 'wrong' | 'star' | 'coin')
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Campaign = window.PyQuestCampaign;
  var Questions = window.PyQuestQuestions;
  var Economy = window.PyQuestEconomy;
  if (!Core || !Campaign || !Questions || !Economy) { console.error("[pyquest] core.js / campaign.js / questions.js / economy.js 未加载"); return; }

  var SVG_NS = "http://www.w3.org/2000/svg";
  var DRAW = Questions.DRAW;
  var LETTERS = ["A", "B", "C", "D", "E", "F"];
  var INK = "#2b1d0e", MIST = "#6f63a8";
  // 与 map.js 同一枚星（#52 美术工单会集中图标）
  var STAR_PATH = "M12 2.5 L14.9 8.6 L21.5 9.5 L16.7 14.1 L17.9 20.7 L12 17.5 L6.1 20.7 L7.3 14.1 L2.5 9.5 L9.1 8.6 Z";
  var BUG_PATH = "M4 21 L4 11 A8 8 0 0 1 20 11 L20 21 L17 18.6 L14 21 L12 18.6 L10 21 L7 18.6 Z";
  var COIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#e3a33b" stroke="#2b1d0e" stroke-width="2"/><circle cx="12" cy="12" r="5.5" fill="none" stroke="#2b1d0e" stroke-width="2"/></svg>';

  // 没有课堂实录的周（如 W01）：教师口吻的静态小贴士
  var STATIC_TIPS = [
    "答错的题会溜走。回到课程旅程把对应要点再读一遍，下次把它们全部格式化。",
    "试炼可以重复挑战，但只有刷新最佳成绩才有金币——不必为了金币反复刷同一关。",
    "先自己判断，再看解析。这和 AI 结对编程一样：先判断，再对照。",
    "解题卡会排除两个错误选项，但那一次会记为协助通关；想要完美通关就别用它。",
  ];

  var current = null; // 当前试炼会话（试炼页或结算页）；离开后为 null
  var resultListeners = [];

  /* ---------- 小工具 ---------- */

  function play(name) {
    var audio = window.PyQuestAudio;
    if (audio && typeof audio.play === "function") audio.play(name);
  }
  function entryOf(state, id) {
    Core.ensureArchiveShape(state); // 写 levels 之前先补形（见 05-seams）
    return state.levels[id];
  }
  function indexBy(questions) {
    var map = {};
    questions.forEach(function (q) { map[q.id] = q; });
    return map;
  }
  function isAnswered(draft, qid) { return Object.prototype.hasOwnProperty.call(draft.answers, qid); }
  function isCorrect(session, qid) {
    return isAnswered(session.draft, qid) && !!session.index[qid] && session.draft.answers[qid] === session.index[qid].a;
  }
  function countCorrect(session) {
    return session.draft.questionOrder.filter(function (qid) { return isCorrect(session, qid); }).length;
  }
  // 每题对应一只 Bug 幻影（GDD §3）：答对格式化、答错溜走、未答仍在据点上
  function bugState(session, position) {
    var qid = session.draft.questionOrder[position];
    if (!isAnswered(session.draft, qid)) return "fresh";
    return isCorrect(session, qid) ? "formatted" : "escaped";
  }
  function bugLabel(total, remaining) { return "剩余 Bug 幻影 " + remaining + " 只，共 " + total + " 只"; }
  function iconSvg(path, className, fill) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", className);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var el = document.createElementNS(SVG_NS, "path");
    el.setAttribute("d", path);
    el.setAttribute("fill", fill || "none");
    el.setAttribute("stroke", fill ? INK : "currentColor");
    el.setAttribute("stroke-width", "2");
    el.setAttribute("stroke-linecap", "round");
    el.setAttribute("stroke-linejoin", "round");
    svg.appendChild(el);
    return svg;
  }
  function bugIcon() {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pq-bug");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var body = document.createElementNS(SVG_NS, "path");
    body.setAttribute("d", BUG_PATH);
    body.setAttribute("fill", MIST);
    body.setAttribute("stroke", INK);
    body.setAttribute("stroke-width", "2");
    body.setAttribute("stroke-linejoin", "round");
    svg.appendChild(body);
    [[9.5, 10.5], [14.5, 10.5]].forEach(function (c) {
      var eye = document.createElementNS(SVG_NS, "circle");
      eye.setAttribute("cx", c[0]);
      eye.setAttribute("cy", c[1]);
      eye.setAttribute("r", "1.6");
      eye.setAttribute("fill", "#f3e7c9");
      svg.appendChild(eye);
    });
    return svg;
  }
  function coinIcon(className) {
    var holder = document.createElement("div");
    holder.innerHTML = COIN_SVG; // 常量字符串（与 pyquest.md 标题栏同一枚金币），不是课程内容
    var svg = holder.firstChild;
    svg.setAttribute("class", className);
    return svg;
  }
  function clearTimers(session) {
    session.timers.forEach(clearTimeout);
    session.timers = [];
  }
  // 节拍调度：动效减弱（系统或用户开关）时立即执行，否则延时；过期（会话换 / 屏幕换）即丢弃
  function beat(session, delay, fn) {
    if (!(delay > 0) || Core.isReducedMotion(session.game.state)) { fn(); return; }
    session.timers.push(setTimeout(function () {
      if (current !== session) return;
      fn();
    }, delay));
  }

  /* ---------- 草稿 ---------- */

  function newDraft(state, id, questions) {
    var seed = state.rngState;
    var picked = Questions.draw(state, questions, DRAW);
    var order = {};
    picked.forEach(function (q) {
      order[q.id] = Core.shuffle(state, q.opts.map(function (_, i) { return i; }));
    });
    return { id: "draft-" + id + "-" + seed.toString(36), levelId: id, seed: seed, questionOrder: picked.map(function (q) { return q.id; }),
      optionOrder: order, answers: {}, assisted: false, index: 0 };
  }

  function validDraft(draft, id, pool) {
    if (!draft || typeof draft !== "object" || Array.isArray(draft) || draft.levelId !== id) return false;
    if (!Array.isArray(draft.questionOrder) || !draft.questionOrder.length) return false;
    if (!draft.optionOrder || typeof draft.optionOrder !== "object") return false;
    if (!draft.answers || typeof draft.answers !== "object") return false;
    if (!(typeof draft.index === "number" && draft.index >= 0 && draft.index < draft.questionOrder.length)) return false;
    return draft.questionOrder.every(function (qid) {
      return pool.some(function (q) { return q.id === qid; }) && Array.isArray(draft.optionOrder[qid]);
    });
  }

  function persist(session) {
    var entry = entryOf(session.game.state, session.id);
    entry.trial.draft = session.draft;
    if (session.draft) entry.trial.lastOrder = session.draft.questionOrder.slice();
    Core.saveArchive(session.game.state);
  }

  /* ---------- 开始 ---------- */

  function start(game, id) {
    var level = Campaign.levelById(id);
    if (!game || !game.state || !level) return Promise.resolve(null);
    var section = game.show("showTrial", "试炼", "trial");
    var token = game.token;
    section.setAttribute("data-pq-trial", id);
    if (current) clearTimers(current);
    var session = current = { game: game, id: id, level: level, section: section, draft: null, pool: [], index: {}, timers: [], tip: null, result: null, mapping: [] };
    entryOf(game.state, id); // 补形
    game.state.levelId = id;
    Core.saveArchive(game.state);
    section.appendChild(Core.element("div", "pq-loading", "正在整理题池…"));
    // 课堂小贴士提前取（旅程 JSON 的 fieldnote）；失败静默，结算页退回静态贴士
    session.tipPromise = Questions.fetchJson(Questions.journeyUrl(id)).then(function (data) {
      var notes = (data && Array.isArray(data.beats) ? data.beats : []).filter(function (b) {
        return b && b.kind === "fieldnote" && typeof b.text === "string" && b.text.trim();
      });
      session.tip = notes.length ? notes : null;
    }).catch(function () { session.tip = null; });
    section.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && current === session) { event.preventDefault(); leave(session); }
    });
    return Questions.loadPool(id).then(function (loaded) {
      if (current !== session || game.token !== token) return null;
      session.pool = loaded.questions;
      session.index = indexBy(loaded.questions);
      if (!loaded.questions.length) { renderEmpty(session); return section; }
      var draft = entryOf(game.state, id).trial.draft;
      if (validDraft(draft, id, loaded.questions)) { promptResume(session, draft); return section; }
      if (draft) console.warn("[pyquest] " + id + " 的试炼草稿已过期（题池变化），重新抽题");
      begin(session, newDraft(game.state, id, loaded.questions));
      return section;
    });
  }

  function renderEmpty(session) {
    var section = session.section;
    Core.clear(section);
    var box = Core.element("div", "pq-trial__empty");
    box.setAttribute("role", "alert");
    box.appendChild(Core.element("h2", "pq-screen__title pq-display", "题池暂时无法加载"));
    box.appendChild(Core.element("p", "pq-screen__lead", "本周的小测与补充题库都没能取到。请检查网络后再试。"));
    box.appendChild(Core.button("返回地图", "pq-btn pq-btn--primary", function () { leave(session); }));
    section.appendChild(box);
  }

  // 续答落点：第一道未作答的题（全部答完则停在最后一题，等用户点「查看结算」）
  function resumePosition(draft) {
    var i = 0;
    while (i < draft.questionOrder.length - 1 && isAnswered(draft, draft.questionOrder[i])) i += 1;
    return i;
  }

  function promptResume(session, draft) {
    var chosen = false;
    var answered = Object.keys(draft.answers).length;
    var content = Core.element("div");
    content.appendChild(Core.element("p", "", "上次在 " + Campaign.weekLabel(session.level) + " 已作答 " + answered + " 题，草稿已保存，将从第 " + (resumePosition(draft) + 1) + " 题继续。"));
    if (draft.assisted) content.appendChild(Core.element("p", "", "上次用过解题卡，继续将记为协助通关。"));
    Core.openModal({
      title: "继续上次试炼？",
      content: content,
      host: session.game.modalHost,
      actions: [
        { label: "重新开始", className: "pq-btn pq-btn--ghost", onClick: function (close) { chosen = true; close(); begin(session, newDraft(session.game.state, session.id, session.pool)); } },
        { label: "继续前次", className: "pq-btn pq-btn--primary", autofocus: true, onClick: function (close) { chosen = true; close(); begin(session, draft); } },
      ],
      onClose: function () { if (!chosen) leave(session); }, // Esc / 关闭 = 返回地图，草稿保留
    });
  }

  function begin(session, draft) {
    draft.index = resumePosition(draft); // 新局为 0；续答跳过已作答的题
    session.draft = draft;
    persist(session);
    renderQuestion(session);
  }

  /* ---------- 离开 ---------- */

  function leave(session) {
    if (current !== session) return;
    current = null;
    clearTimers(session);
    session.game.showMap();
  }

  /* ---------- 一屏一题 ---------- */

  function buildBugs(session) {
    var total = session.draft.questionOrder.length;
    var states = session.draft.questionOrder.map(function (_, position) { return bugState(session, position); });
    var remaining = states.filter(function (s) { return s === "fresh"; }).length;
    var box = Core.element("span", "pq-trial__bugs");
    box.setAttribute("data-pq-bugs", String(remaining));
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", bugLabel(total, remaining));
    states.forEach(function (state) {
      var bug = bugIcon();
      if (state !== "fresh") bug.classList.add("is-" + state);
      box.appendChild(bug);
    });
    box.appendChild(Core.element("span", "pq-trial__bugs-text", "剩余 " + remaining + " 只 Bug 幻影"));
    return box;
  }

  function fillFeedback(feedback, question, correct) {
    Core.clear(feedback);
    feedback.classList.toggle("is-wrong", !correct);
    feedback.classList.remove("is-notice");
    feedback.appendChild(Core.element("p", "pq-trial__feedback-title", correct ? "回答正确，格式化了一只 Bug 幻影。" : "回答错误，这只 Bug 幻影溜走了。正确答案：" + Questions.inlineText(question.opts[question.a])));
    if (question.explain) {
      var explain = Core.element("p", "pq-trial__feedback-explain pq-serif"); // 解析用衬线（#78）
      Questions.renderInline(explain, question.explain);
      feedback.appendChild(explain);
    }
    feedback.hidden = false;
  }

  function renderQuestion(session) {
    var game = session.game, draft = session.draft, section = session.section;
    var qid = draft.questionOrder[draft.index];
    var q = session.index[qid];
    var order = draft.optionOrder[qid] || q.opts.map(function (_, i) { return i; });
    var answered = isAnswered(draft, qid);
    var chosen = answered ? draft.answers[qid] : null;
    var correct = answered && chosen === q.a;
    var cards = (game.state.inventory && game.state.inventory["solve-card"]) || 0;

    Core.clear(section);
    var bar = Core.element("header", "pq-trial__bar");
    var back = Core.button("返回", "pq-btn pq-btn--ghost pq-btn--sm", function () { leave(session); });
    back.setAttribute("data-pq-action", "back");
    bar.appendChild(back);
    bar.appendChild(Core.element("span", "pq-trial__eyebrow", Campaign.weekLabel(session.level) + " · " + session.level.title));
    var progress = Core.element("span", "pq-trial__progress", "第 " + (draft.index + 1) + " / " + draft.questionOrder.length + " 题");
    progress.setAttribute("data-pq-progress", "");
    bar.appendChild(progress);
    bar.appendChild(buildBugs(session));
    section.appendChild(bar);

    var main = Core.element("div", "pq-trial__main");
    var card = Core.element("div", "pq-trial__card");
    var heading = Core.element("h2", "pq-trial__question");
    heading.tabIndex = -1;
    heading.setAttribute("data-pq-question", "");
    Questions.renderInline(heading, q.q);
    card.appendChild(heading);

    var options = Core.element("div", "pq-trial__options");
    options.setAttribute("role", "group");
    options.setAttribute("aria-label", "选项");
    var mapping = session.mapping = [];
    order.forEach(function (originalIndex, position) {
      var btn = Core.button("", "pq-trial__option");
      btn.setAttribute("data-pq-option", String(position));
      btn.setAttribute("aria-pressed", answered && chosen === originalIndex ? "true" : "false");
      btn.appendChild(Core.element("span", "pq-trial__key", LETTERS[position] || String(position + 1)));
      var text = Core.element("span", "pq-trial__option-text");
      Questions.renderInline(text, q.opts[originalIndex]);
      btn.appendChild(text);
      if (answered) {
        btn.disabled = true;
        if (originalIndex === q.a) btn.classList.add("is-answer");
        if (originalIndex === chosen && !correct) btn.classList.add("is-wrong");
      } else {
        btn.addEventListener("click", function () { choose(session, originalIndex); });
      }
      mapping.push({ el: btn, originalIndex: originalIndex });
      options.appendChild(btn);
    });
    card.appendChild(options);

    var tools = Core.element("div", "pq-trial__tools");
    var solve = Core.button("用解题卡", "pq-btn pq-btn--sm pq-btn--ghost");
    solve.setAttribute("data-pq-item", "solve-card");
    solve.setAttribute("aria-label", "用解题卡：排除两个错误选项，剩余 " + cards + " 张");
    solve.disabled = answered || cards <= 0;
    solve.addEventListener("click", function () { useSolveCard(session); });
    tools.appendChild(solve);
    var hint = Core.element("span", "pq-trial__tool-hint", answered ? "" : cards > 0 ? "剩余 " + cards + " 张 · 使用后本次记为协助通关" : "没有解题卡（可在集市补充）");
    hint.id = "pq-solve-card-hint";
    solve.setAttribute("aria-describedby", hint.id);
    tools.appendChild(hint);
    card.appendChild(tools);

    var feedback = Core.element("div", "pq-trial__feedback");
    feedback.setAttribute("role", "status");
    feedback.setAttribute("aria-live", "polite");
    feedback.setAttribute("data-pq-feedback", "");
    feedback.hidden = true;
    if (answered) fillFeedback(feedback, q, correct);
    card.appendChild(feedback);

    var nav = Core.element("div", "pq-trial__nav");
    var last = draft.index + 1 >= draft.questionOrder.length;
    var next = Core.button(last ? "查看结算" : "下一题", "pq-btn pq-btn--primary pq-trial__next");
    next.setAttribute("data-pq-action", "next");
    next.disabled = !answered;
    next.addEventListener("click", function () { advance(session); });
    nav.appendChild(next);
    card.appendChild(nav);

    main.appendChild(card);
    section.appendChild(main);
    session.nextButton = next;
    session.solveButton = solve;
    session.hint = hint;
    (answered ? next : heading).focus();
  }

  // 选择即锁定：选项全部 disabled、所选 aria-pressed，标出正确 / 错误，显示解析，解锁下一题
  function choose(session, originalIndex) {
    var draft = session.draft, q = session.index[draft.questionOrder[draft.index]];
    if (isAnswered(draft, draft.questionOrder[draft.index])) return;
    draft.answers[draft.questionOrder[draft.index]] = originalIndex;
    persist(session);
    var correct = originalIndex === q.a;
    play(correct ? "correct" : "wrong");
    session.mapping.forEach(function (item) {
      item.el.disabled = true;
      item.el.setAttribute("aria-pressed", item.originalIndex === originalIndex ? "true" : "false");
      if (item.originalIndex === q.a) item.el.classList.add("is-answer");
      if (item.originalIndex === originalIndex && !correct) item.el.classList.add("is-wrong");
    });
    fillFeedback(session.section.querySelector("[data-pq-feedback]"), q, correct);
    session.solveButton.disabled = true;
    session.hint.textContent = "";
    session.nextButton.disabled = false;
    session.nextButton.focus();
    // 本题那只 Bug 幻影：答对格式化 / 答错溜走——加类即触发 CSS 动画（动效减弱时只剩终态）
    var bugs = session.section.querySelector("[data-pq-bugs]");
    if (bugs) {
      var mine = bugs.querySelectorAll(".pq-bug")[draft.index];
      if (mine) mine.classList.add(correct ? "is-formatted" : "is-escaped");
      var remaining = draft.questionOrder.length - Object.keys(draft.answers).length;
      bugs.setAttribute("data-pq-bugs", String(remaining));
      bugs.setAttribute("aria-label", bugLabel(draft.questionOrder.length, remaining));
      bugs.querySelector(".pq-trial__bugs-text").textContent = "剩余 " + remaining + " 只 Bug 幻影";
    }
  }

  function advance(session) {
    var draft = session.draft;
    if (!isAnswered(draft, draft.questionOrder[draft.index])) return;
    if (draft.index + 1 >= draft.questionOrder.length) { settle(session); return; }
    draft.index += 1;
    persist(session);
    renderQuestion(session);
  }

  // 解题卡：以种子洗掉两个错误项；记协助通关；库存 −1
  function useSolveCard(session) {
    var game = session.game, state = game.state, draft = session.draft;
    var qid = draft.questionOrder[draft.index], q = session.index[qid];
    if (isAnswered(draft, qid) || !((state.inventory && state.inventory["solve-card"]) > 0)) return;
    var wrong = q.opts.map(function (_, i) { return i; }).filter(function (i) { return i !== q.a; });
    var eliminated = Core.shuffle(state, wrong).slice(0, 2);
    draft.optionOrder[qid] = draft.optionOrder[qid].filter(function (i) { return eliminated.indexOf(i) < 0; });
    draft.assisted = true;
    state.inventory["solve-card"] -= 1;
    persist(session);
    session.mapping.forEach(function (item) {
      if (eliminated.indexOf(item.originalIndex) >= 0) item.el.hidden = true;
    });
    session.solveButton.disabled = true;
    session.solveButton.setAttribute("aria-label", "用解题卡：排除两个错误选项，剩余 " + state.inventory["solve-card"] + " 张");
    session.hint.textContent = "解题卡排除了两个错误选项 · 本次记为协助通关";
    var feedback = session.section.querySelector("[data-pq-feedback]");
    Core.clear(feedback);
    feedback.classList.remove("is-wrong");
    feedback.classList.add("is-notice");
    feedback.appendChild(Core.element("p", "pq-trial__feedback-title", "解题卡排除了两个错误选项。本次试炼将记为协助通关。"));
    feedback.hidden = false;
  }

  /* ---------- 结算 ---------- */

  function settle(session) {
    var game = session.game;
    var draft = session.draft;
    var correct = countCorrect(session);
    var entry = entryOf(game.state, session.id);
    entry.trial.draft = null;
    entry.trial.lastOrder = draft.questionOrder.slice();
    session.draft = null;
    var result = Economy.settleTrial(game.state, session.id, { correct: correct, total: draft.questionOrder.length, assisted: draft.assisted });
    if (window.PyQuestMap && typeof window.PyQuestMap.refresh === "function") window.PyQuestMap.refresh(game);
    session.result = result;
    showResult(session, result);
  }

  function breakdownLines(result) {
    var b = result.breakdown, lines = [];
    if (b.firstAttempt) lines.push("首次试炼 " + b.firstAttempt);
    if (b.improvement) lines.push("刷新最佳 +" + b.improvement);
    if (b.twoStar) lines.push("首达 2 星 +" + b.twoStar);
    if (b.threeStar) lines.push("首达 3 星 +" + b.threeStar);
    if (b.perfect) lines.push("首次完美通关 +" + b.perfect);
    if (result.doubled) lines.push("双倍金币卡 ×2");
    if (!lines.length) lines.push(result.firstAttempt ? "" : "没有刷新最佳成绩，本次不发金币");
    return lines.filter(Boolean);
  }

  function showResult(session, result) {
    var game = session.game;
    var section = game.show("showResult", "试炼结算", "result");
    var token = game.token;
    section.setAttribute("data-pq-result", session.id);
    if (result.perfect) section.setAttribute("data-pq-perfect", "");
    if (result.assisted) section.setAttribute("data-pq-assisted", "");
    if (result.doubled) section.setAttribute("data-pq-doubled", "");
    session.resultSection = section;
    session.section = section; // Esc 仍作用于会话（下面重新挂监听）
    section.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && current === session) { event.preventDefault(); leave(session); }
    });

    var bar = Core.element("header", "pq-result__bar");
    bar.appendChild(Core.element("span", "pq-trial__eyebrow", Campaign.weekLabel(session.level) + " · " + session.level.title));
    section.appendChild(bar);
    section.appendChild(Core.element("h2", "pq-screen__title pq-display", "试炼结算"));
    var lead = Core.element("p", "pq-result__lead");
    lead.appendChild(Core.element("span", "pq-result__score", "答对 " + result.correct + " / " + result.total + " 题"));
    if (result.perfect) lead.appendChild(Core.element("span", "pq-result__badge is-perfect", "完美通关"));
    if (result.assisted) lead.appendChild(Core.element("span", "pq-result__badge is-assisted", "协助通关"));
    if (result.firstAttempt) lead.appendChild(Core.element("span", "pq-result__badge", "首次试炼"));
    section.appendChild(lead);

    var beats = Core.element("div", "pq-result__beats");

    // ① 幻影清场
    var beatBugs = Core.element("div", "pq-result__beat");
    beatBugs.setAttribute("data-pq-beat", "phantoms");
    var bugs = Core.element("span", "pq-result__bugs");
    bugs.setAttribute("role", "img");
    bugs.setAttribute("aria-label", "格式化了 " + result.correct + " 只 Bug 幻影" + (result.correct < result.total ? "，" + (result.total - result.correct) + " 只溜走了" : ""));
    var bugEls = [];
    for (var i = 0; i < result.total; i++) { var bug = bugIcon(); bugEls.push(bug); bugs.appendChild(bug); }
    beatBugs.appendChild(bugs);
    beatBugs.appendChild(Core.element("span", "pq-result__beat-text", result.correct < result.total
      ? "格式化了 " + result.correct + " 只 Bug 幻影，" + (result.total - result.correct) + " 只溜走了"
      : "格式化了 " + result.total + " 只 Bug 幻影，据点清场！"));
    beats.appendChild(beatBugs);

    // ② 星级逐颗
    var beatStars = Core.element("div", "pq-result__beat");
    beatStars.setAttribute("data-pq-beat", "stars");
    beatStars.setAttribute("data-pq-stars", String(result.stars));
    var starRow = Core.element("span", "pq-result__stars");
    starRow.setAttribute("role", "img");
    starRow.setAttribute("aria-label", result.stars + " 星");
    var starEls = [];
    for (var s = 0; s < 3; s++) {
      var star = iconSvg(STAR_PATH, "pq-result__star");
      star.setAttribute("data-pq-star", "off");
      starEls.push(star);
      starRow.appendChild(star);
    }
    beatStars.appendChild(starRow);
    var starHint = result.stars >= 3 ? "" : result.stars >= 2 ? "（答对 " + Math.ceil((result.total * 9) / 10) + " 题可得 3 星）" : "（答对 " + Math.ceil((result.total * 7) / 10) + " 题可得 2 星）";
    var starText = Core.element("span", "pq-result__beat-text", result.stars + " 星" + starHint);
    beatStars.appendChild(starText);
    beats.appendChild(beatStars);

    // ③ 金币逐枚
    var beatCoins = Core.element("div", "pq-result__beat");
    beatCoins.setAttribute("data-pq-beat", "coins");
    beatCoins.setAttribute("data-pq-coins", String(result.coins));
    beatCoins.appendChild(coinIcon("pq-result__coin"));
    var coinCount = Core.element("span", "pq-result__coin-count", "0");
    coinCount.setAttribute("data-pq-coin-count", "");
    beatCoins.appendChild(coinCount);
    beatCoins.appendChild(Core.element("span", "pq-result__breakdown", breakdownLines(result).join(" · ")));
    beats.appendChild(beatCoins);

    // ④ 掉落（#55 填充；空容器不占位）
    var beatDrop = Core.element("div", "pq-result__beat pq-result__drop");
    beatDrop.setAttribute("data-pq-beat", "drop");
    beatDrop.setAttribute("data-pq-drop", "");
    beats.appendChild(beatDrop);

    // ⑤ 课堂小贴士
    var beatTip = Core.element("div", "pq-result__beat pq-result__tip");
    beatTip.setAttribute("data-pq-beat", "tip");
    beatTip.setAttribute("data-pq-tip", "");
    beatTip.appendChild(Core.element("span", "pq-result__tip-title", "课堂小贴士"));
    var tipText = Core.element("span", "pq-result__tip-text pq-serif"); // 小贴士（课堂实录）用衬线（#78）
    beatTip.appendChild(tipText);
    beats.appendChild(beatTip);
    section.appendChild(beats);

    var actions = Core.element("div", "pq-result__actions");
    actions.appendChild(Core.button("返回地图", "pq-btn pq-btn--primary", function () { leave(session); }));
    actions.appendChild(Core.button("再试一次", "pq-btn", function () { start(game, session.id); }));
    section.appendChild(actions);

    /* 动画顺序：幻影清场 → 星级逐颗 → 金币逐枚 → 掉落 → 小贴士（动效减弱时全部立即到位） */
    var delay = 0;
    beat(session, delay, function () {
      bugEls.forEach(function (el, i) { el.classList.add(i < result.correct ? "is-formatted" : "is-escaped"); });
    });
    delay += 600;
    starEls.forEach(function (el, i) {
      if (i >= result.stars) return;
      beat(session, delay, function () { el.setAttribute("data-pq-star", "on"); play("star"); });
      delay += 420;
    });
    beat(session, delay, function () {
      if (result.coins > 0) play("coin"); // 动效减弱时也有一声金币叮；逐枚计数的结尾再响一声
      countCoins(session, result, coinCount);
    });
    delay += result.coins > 0 ? Math.min(1400, 200 + result.coins * 18) : 0;
    beat(session, delay, function () { beatTip.classList.add("is-in"); });
    // 小贴士：旅程 JSON 的课堂实录（种子随机取一条），没有则静态贴士
    session.tipPromise.then(function () {
      if (current !== session || game.token !== token) return;
      var tip = pickTip(session);
      if (tip.context) tipText.appendChild(Core.element("span", "pq-result__tip-context", tip.context + " · "));
      Questions.renderInline(tipText, tip.text);
      beatTip.classList.toggle("is-fieldnote", !!tip.fieldnote);
    });

    resultListeners.slice().forEach(function (fn) {
      try { fn({ game: game, id: session.id, section: section, result: result, dropHost: beatDrop }); }
      catch (error) { console.error("[pyquest] onResult", error); }
    });
    actions.firstChild.focus(); // 结算页：焦点落在「返回地图」
  }

  function pickTip(session) {
    var notes = session.tip;
    if (notes && notes.length) {
      var note = notes[Core.randInt(session.game.state, notes.length)];
      var context = [note.date, note.context].filter(Boolean).join(" · ");
      return { text: note.text, context: context, fieldnote: true };
    }
    var text = STATIC_TIPS[Core.randInt(session.game.state, STATIC_TIPS.length)];
    return { text: text, context: "", fieldnote: false };
  }

  function countCoins(session, result, node) {
    if (!(result.coins > 0) || Core.isReducedMotion(session.game.state)) {
      node.textContent = result.coins > 0 ? "+" + result.coins : "0";
      return;
    }
    play("coin");
    // 0.8 s 计数到终值（GDD §14）：时长取动效 token --pq-dur-coin（motion.js 读 base.css），样式表未就绪时用同名兜底值。
    // 显示值按实际流逝时间算（而不是每拍固定加一截）：setTimeout 有漂移，按拍累加会拖到 1 s 以上
    var total = window.PyQuestMotion && typeof window.PyQuestMotion.duration === "function" ? window.PyQuestMotion.duration("coin") : 800;
    var stepMs = total / Math.min(result.coins, 36), start = performance.now();
    var tick = function () {
      var shown = Math.min(result.coins, Math.ceil((result.coins * (performance.now() - start)) / total));
      node.textContent = "+" + shown;
      if (shown < result.coins) session.timers.push(setTimeout(tick, stepMs));
      else play("coin");
    };
    session.timers.push(setTimeout(tick, stepMs));
  }

  /* ---------- 关卡面板：启用「试炼」 ---------- */

  function describeThresholds() {
    var n = DRAW;
    return n + " 题 · 答对 " + Math.ceil((n * 7) / 10) + " 题得 2 星，" + Math.ceil((n * 9) / 10) + " 题得 3 星";
  }

  Core.hooks.after("showLevelPanel", function (ctx) {
    var dialog = ctx && ctx.dialog;
    if (!dialog) return;
    var btn = dialog.querySelector('[data-pq-action="trial"]');
    if (!btn) return;
    var hint = dialog.querySelector("#pq-action-hint-trial");
    var archive = ctx.game && ctx.game.state; // ctx.state 是节点四态字符串，不是冒险档案
    var entry = archive && archive.levels && archive.levels[ctx.id];
    var draft = entry && entry.trial && entry.trial.draft;
    if (hint) hint.textContent = draft ? "有未完成的试炼，可从第 " + (resumePosition(draft) + 1) + " 题继续" : describeThresholds();
    btn.disabled = false;
    btn.textContent = draft ? "继续试炼" : "开始试炼";
    btn.addEventListener("click", function () {
      if (typeof ctx.close === "function") ctx.close();
      start(ctx.game, ctx.id);
    });
  });

  window.PyQuestTrial = {
    DRAW: DRAW,
    start: start,
    result: function (game) {
      if (!current || !current.result || (game && current.game !== game)) return null;
      return current.result;
    },
    onResult: function (fn) {
      if (typeof fn !== "function") throw new TypeError("onResult 需要函数");
      resultListeners.push(fn);
      return function off() {
        var i = resultListeners.indexOf(fn);
        if (i >= 0) resultListeners.splice(i, 1);
      };
    },
  };
})();
