/* ============================================================
 * rift.js — PyQuestRift：裂隙模式（GDD §9 裂隙与掉落 / §6 裂隙角标 / §13 levels[id].rift）
 *
 * 入口：关卡面板（map.js）里 button[data-pq-action="rift"] 由本文件在
 *   PyQuestCore.hooks.after('showLevelPanel', fn) 里启用并接管：该关有试炼记录
 *   （levels[id].trial.best.attempts > 0）才开放；点击 = ctx.close() + PyQuestRift.start(game, id)。
 *   面板里的徽记 span.pq-rift-badge[data-pq-rift="done"]；地图节点 button.pq-node 的裂隙角标由 map.js 的 refresh 维护：
 *   data-pq-rift="available"（试炼有记录、裂隙未完成：线稿「裂隙可挑战」）| "done"（实心「裂隙徽记」），locked 无属性
 *   （PyQuestMap.riftStateOf；样式在本工单的 rift.css）。
 *
 * 流程
 *   start(game, id)   section.pq-screen.pq-rift[role=region][aria-label=裂隙][data-pq-rift=<id>][data-pq-rift-stage=prep]
 *                     开始前准备页：规则、徽记状态、可选 时间沙漏（点击即消耗 +30 秒，放弃不退）、
 *                     可选 启用护盾（aria-pressed 开关；只在抵挡时消耗）；题池就绪后「开始挑战」可用。
 *   begin()           data-pq-rift-stage=play：与上次试炼同一组 10 题（trial.lastOrder；与题池对不上则重抽），
 *                     题序与选项序按档案种子重洗；一屏一题、选择即锁定；顶部 span[role=timer][data-pq-rift-timer]
 *                     绝对 deadline 倒计时（250 ms 一跳，最后 10 秒每秒 tick 音效，动效减弱时只是文字变色）；
 *                     「提交」[data-pq-action=submit] 答完全部题才可用，超时自动结算已作答部分；
 *                     护盾抵消第一次答错（「护盾抵挡」，记为答对，消耗一张）。
 *   settle()          data-pq-rift-stage=result（aria-label=裂隙结算）：完成 = 全部作答（不论对错）→
 *                     rift.completed = true / completions +1 / bestCorrect = max。不发金币、不改星级、不吃双倍
 *                     （这里根本不碰 trial.best / coins / doubleArmed）；掉落交给 PyQuestDrop.roll({ source:'rift', rift: completed })
 *                     并渲染进 [data-pq-drop]。
 *   离开              play 阶段（或准备页已用沙漏）返回 / Esc → 二次确认 → 放弃：不保存任何进度，rift.draft 恒为 null。
 *
 * ------------------------------------------------------------
 * 公开接口（#56 成就 / #58 / 测试只依赖这些）
 * ------------------------------------------------------------
 * PyQuestRift.LIMIT_SECONDS = 120 · PyQuestRift.HOURGLASS_SECONDS = 30
 * PyQuestRift.isUnlocked(state, id) → boolean
 * PyQuestRift.start(game, id) → Promise<Section|null>（未开放 / 关卡未知时 null 且不开屏）
 * PyQuestRift.result(game) → 当前结算结果或 null：
 *   { levelId, completed, correct, total, answered, shieldUsed, reason: 'manual'|'timeout', completions, bestCorrect, coins: 0 }
 * PyQuestRift.current(game) → 进行中的会话摘要或 null：{ id, stage, answered, total, remainingMs, shield, limitSeconds }
 * PyQuestRift.onSettle(fn) → 取消函数；结算页 DOM 建好后 fn({ game, id, section, result, dropHost, outcome })
 *   （outcome 是 PyQuestDrop.roll 的返回值，见 drop.js）
 * 结算页标记：[data-pq-rift-completed=true|false] [data-pq-rift-correct=<n>] [data-pq-rift-timedout]（超时自动结算）
 * 音效：PyQuestAudio.play('correct' | 'wrong' | 'unlock' | 'tick' | 'error')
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
  var LIMIT_SECONDS = 120;
  var HOURGLASS_SECONDS = 30;
  var TICK_MS = 250;
  var URGENT_SECONDS = 10;
  var LETTERS = ["A", "B", "C", "D", "E", "F"];
  var INK = "#2b1d0e", PURPLE = "#6b3fa0";
  var RIFT_PATH = "M13 2 L8 10 L12 11 L7 22 L17 9 L12.5 9.5 L16 2 Z"; // PyQuestArt 缺席时的裂隙线稿

  var current = null; // 当前裂隙会话（准备 / 进行 / 结算页）；离开后为 null
  var settleListeners = [];

  /* ---------- 小工具 ---------- */

  function play(name) {
    var audio = window.PyQuestAudio;
    if (audio && typeof audio.play === "function") audio.play(name);
  }
  function entryOf(state, id) {
    Core.ensureArchiveShape(state); // 写 rift 之前先补形（见 05-seams）
    return state.levels[id];
  }
  function recordOf(state, id) {
    var levels = state && state.levels;
    var record = levels && levels[id];
    return record && record.rift ? record.rift : null;
  }
  function isUnlocked(state, id) {
    var levels = state && state.levels;
    var record = levels && levels[id];
    return !!(record && record.trial && record.trial.best && record.trial.best.attempts > 0);
  }
  function badgeText(rift) {
    return rift && rift.completed ? "已完成 ×" + rift.completions : "未完成";
  }
  function indexBy(questions) {
    var map = {};
    questions.forEach(function (q) { map[q.id] = q; });
    return map;
  }
  function icon(name, className) {
    var art = window.PyQuestArt;
    return art && art.iconNames.indexOf(name) >= 0 ? art.icon(name, className) : null;
  }
  function riftIcon(className) {
    var svg = icon("rift", className);
    if (svg) return svg;
    svg = document.createElementNS(SVG_NS, "svg"); // 门面缺席时的线稿（path 是本文件常量，不是用户输入）
    svg.setAttribute("class", className);
    svg.setAttribute("viewBox", "0 0 24 24");
    var path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", RIFT_PATH);
    path.setAttribute("fill", PURPLE);
    path.setAttribute("stroke", INK);
    path.setAttribute("stroke-width", "2");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    return svg;
  }
  function isAnswered(session, qid) { return Object.prototype.hasOwnProperty.call(session.answers, qid); }
  // 护盾抵挡过的题记为答对（GDD §9：护盾抵消一次答错）
  function isCorrectAnswer(session, qid) {
    var q = session.index[qid];
    return !!q && (session.answers[qid] === q.a || !!session.absorbed[qid]);
  }
  function answeredCount(session) { return Object.keys(session.answers).length; }
  function allAnswered(session) { return answeredCount(session) >= session.order.length; }
  function remainingSeconds(session) { return Math.max(0, Math.ceil((session.deadline - Date.now()) / 1000)); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function timerText(remaining) { return "剩余 " + Math.floor(remaining / 60) + ":" + pad(remaining % 60); }
  function timerLabel(remaining) { return "剩余 " + Math.floor(remaining / 60) + " 分 " + (remaining % 60) + " 秒"; }

  function markStage(section, session, stage) {
    section.setAttribute("data-pq-rift", session.id);
    section.setAttribute("data-pq-rift-stage", stage);
  }

  function teardown(session) {
    if (session.timerId) { clearInterval(session.timerId); session.timerId = 0; }
    if (session.confirmApi) { var api = session.confirmApi; session.confirmApi = null; api.close(); }
    if (current === session) current = null;
  }

  /* ---------- 抽题：与上次试炼同一组 10 题，按种子重洗 ---------- */

  function drawQuestions(state, id, pool) {
    var index = indexBy(pool);
    var last = entryOf(state, id).trial.lastOrder || [];
    var ids = last.filter(function (qid) { return !!index[qid]; });
    if (!last.length || ids.length !== last.length) ids = Questions.draw(state, pool, DRAW).map(function (q) { return q.id; });
    var order = Core.shuffle(state, ids);
    var optionOrder = {};
    order.forEach(function (qid) {
      optionOrder[qid] = Core.shuffle(state, index[qid].opts.map(function (_, i) { return i; }));
    });
    return { order: order, optionOrder: optionOrder };
  }

  /* ---------- 开始：准备页 ---------- */

  function start(game, id) {
    var level = Campaign.levelById(id);
    if (!game || !game.state || !level || !isUnlocked(game.state, id)) return Promise.resolve(null);
    var section = game.show("showRift", "裂隙", "rift");
    var token = game.token;
    if (current) teardown(current);
    var session = current = {
      game: game, id: id, level: level, section: section, stage: "prep",
      pool: [], index: {}, order: [], optionOrder: {}, answers: {}, absorbed: {}, pos: 0,
      shieldArmed: false, shield: false, shieldUsed: false,
      extraSeconds: 0, limitSeconds: LIMIT_SECONDS, deadline: 0, timerId: 0, shown: null,
      result: null, outcome: null, refs: null, confirmApi: null,
    };
    entryOf(game.state, id);
    game.state.levelId = id;
    Core.saveArchive(game.state);
    markStage(section, session, "prep");
    section.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && current === session) { event.preventDefault(); leave(session); }
    });
    renderPrep(session);
    return Questions.loadPool(id).then(function (loaded) {
      if (current !== session || game.token !== token) return null;
      session.pool = loaded.questions;
      session.index = indexBy(loaded.questions);
      session.poolFailed = !loaded.questions.length; // 三个题源都没取到：只能返回
      renderPrep(session);
      return section;
    });
  }

  function backButton(session) {
    var back = Core.button("返回", "pq-btn pq-btn--ghost pq-btn--sm", function () { leave(session); });
    back.setAttribute("data-pq-action", "back");
    return back;
  }

  function itemButton(session, itemId, label, hintId) {
    var btn = Core.button("", "pq-btn pq-btn--sm pq-rift__item");
    btn.setAttribute("data-pq-item", itemId);
    btn.setAttribute("aria-describedby", hintId);
    var glyph = icon(itemId, "pq-rift__item-icon");
    if (glyph) btn.appendChild(glyph);
    btn.appendChild(Core.element("span", "pq-rift__item-text", label));
    return btn;
  }

  function renderPrep(session) {
    var game = session.game, state = game.state, section = session.section;
    var ready = session.pool.length > 0;
    var rift = recordOf(state, session.id);
    // 重绘前记住焦点落在哪个控件上，重绘后归还（题池到达会重绘一次）
    var active = document.activeElement;
    var focusKey = active && section.contains(active) ? active.getAttribute("data-pq-item") || active.getAttribute("data-pq-action") : null;
    Core.clear(section);

    var bar = Core.element("header", "pq-rift__bar");
    bar.appendChild(backButton(session));
    bar.appendChild(Core.element("span", "pq-trial__eyebrow", Campaign.weekLabel(session.level) + " · " + session.level.title + " · 裂隙"));
    section.appendChild(bar);

    var main = Core.element("div", "pq-trial__main pq-rift__main");
    var card = Core.element("div", "pq-trial__card pq-rift__card pq-rift__prep");
    var title = Core.element("h2", "pq-screen__title pq-rift__title pq-display");
    title.tabIndex = -1;
    var glyph = riftIcon("pq-rift__glyph");
    glyph.setAttribute("aria-hidden", "true");
    title.appendChild(glyph);
    title.appendChild(document.createTextNode("裂隙"));
    card.appendChild(title);
    card.appendChild(Core.element("p", "pq-rift__lead", "限时 " + session.limitSeconds + " 秒，与上次试炼同一组 " + DRAW + " 题（顺序重洗），答完后手动提交；超时自动结算已作答的部分。"));
    card.appendChild(Core.element("p", "pq-rift__rules", "「完成」= 答完全部题目（不论对错）。裂隙只记徽记与完成次数：不发金币、不改星级、不吃双倍金币卡；中途放弃不保存。"));

    var record = Core.element("p", "pq-rift__record");
    record.setAttribute("data-pq-rift-record", badgeText(rift));
    if (rift && rift.completed) {
      record.classList.add("is-done");
      var badgeGlyph = riftIcon("pq-rift__badge-icon");
      badgeGlyph.setAttribute("aria-hidden", "true");
      record.appendChild(badgeGlyph);
      record.appendChild(document.createTextNode("裂隙徽记 · 已完成 ×" + rift.completions + " · 最佳答对 " + rift.bestCorrect + " 题"));
    } else {
      record.appendChild(document.createTextNode("裂隙徽记 · 未完成"));
    }
    card.appendChild(record);

    var tools = Core.element("div", "pq-rift__tools");
    tools.setAttribute("role", "group");
    tools.setAttribute("aria-label", "道具（可选）");
    var hourglassBtn = itemButton(session, "hourglass", "", "pq-rift-hourglass-hint");
    hourglassBtn.addEventListener("click", function () { useHourglass(session); });
    var hourglassHint = Core.element("span", "pq-rift__tool-hint");
    hourglassHint.id = "pq-rift-hourglass-hint";
    var shieldBtn = itemButton(session, "shield", "", "pq-rift-shield-hint");
    shieldBtn.addEventListener("click", function () { session.shieldArmed = !session.shieldArmed; updatePrep(session); });
    var shieldHint = Core.element("span", "pq-rift__tool-hint");
    shieldHint.id = "pq-rift-shield-hint";
    tools.appendChild(hourglassBtn);
    tools.appendChild(hourglassHint);
    tools.appendChild(shieldBtn);
    tools.appendChild(shieldHint);
    card.appendChild(tools);

    var nav = Core.element("div", "pq-rift__nav");
    var startBtn = Core.button("开始挑战", "pq-btn pq-btn--primary pq-rift__start");
    startBtn.setAttribute("data-pq-action", "start");
    startBtn.setAttribute("aria-describedby", "pq-rift-start-hint");
    startBtn.disabled = !ready;
    startBtn.addEventListener("click", function () { begin(session); });
    var startHint = Core.element("span", "pq-rift__tool-hint");
    startHint.id = "pq-rift-start-hint";
    nav.appendChild(startBtn);
    nav.appendChild(startHint);
    card.appendChild(nav);
    main.appendChild(card);
    section.appendChild(main);
    session.refs = { hourglassBtn: hourglassBtn, hourglassHint: hourglassHint, shieldBtn: shieldBtn, shieldHint: shieldHint, startBtn: startBtn, startHint: startHint, title: title };
    updatePrep(session);
    var target = focusKey ? section.querySelector("[data-pq-item='" + focusKey + "'], [data-pq-action='" + focusKey + "']") : null;
    (target && !target.disabled ? target : ready ? startBtn : title).focus();
  }

  // 准备页上随档案 / 选择变化的文字与可用态（重绘后也走这里）
  function updatePrep(session) {
    var refs = session.refs;
    if (!refs) return;
    var state = session.game.state;
    var hourglasses = Economy.countOf(state, "hourglass"), shields = Economy.countOf(state, "shield");
    var used = session.extraSeconds > 0;
    refs.hourglassBtn.querySelector(".pq-rift__item-text").textContent = used
      ? "已用时间沙漏 · 限时 " + session.limitSeconds + " 秒"
      : "使用时间沙漏 · +" + HOURGLASS_SECONDS + " 秒（剩余 " + hourglasses + "）";
    refs.hourglassBtn.disabled = used || hourglasses <= 0;
    refs.hourglassHint.textContent = used
      ? "已消耗 1 个时间沙漏；开始后放弃不退还"
      : hourglasses > 0 ? "点击立即消耗 1 个，限时 +" + HOURGLASS_SECONDS + " 秒；放弃不退还" : "没有时间沙漏（可在集市购买）";
    refs.shieldBtn.setAttribute("aria-pressed", session.shieldArmed ? "true" : "false");
    refs.shieldBtn.querySelector(".pq-rift__item-text").textContent = session.shieldArmed ? "已启用护盾" : "启用护盾（剩余 " + shields + "）";
    refs.shieldBtn.disabled = shields <= 0;
    refs.shieldHint.textContent = shields > 0
      ? (session.shieldArmed ? "已启用：裂隙内抵消一次答错，只在抵挡时消耗" : "裂隙内抵消一次答错，只在抵挡时消耗；不启用不消耗")
      : "没有护盾（可在集市购买）";
    var ready = session.pool.length > 0;
    refs.startBtn.disabled = !ready;
    refs.startHint.textContent = ready
      ? "限时 " + session.limitSeconds + " 秒" + (used ? "（含时间沙漏 +" + HOURGLASS_SECONDS + " 秒）" : "") + " · 答完后手动提交"
      : session.poolFailed ? "题池暂时无法加载，请检查网络后再试" : "正在整理题池…";
  }

  // 时间沙漏：点击即消耗（PyQuestEconomy.consume），限时 +30 秒；之后放弃不退还
  function useHourglass(session) {
    if (session.extraSeconds > 0 || !Economy.consume(session.game.state, "hourglass")) return;
    var hadFocus = document.activeElement === session.refs.hourglassBtn;
    session.extraSeconds = HOURGLASS_SECONDS;
    session.limitSeconds = LIMIT_SECONDS + HOURGLASS_SECONDS;
    play("unlock");
    updatePrep(session);
    if (hadFocus) { // 按钮随即禁用：焦点移到说明上，键盘位置不丢
      session.refs.hourglassHint.tabIndex = -1;
      session.refs.hourglassHint.focus();
    }
  }

  /* ---------- 进行：一屏一题 + 倒计时 ---------- */

  function begin(session) {
    var game = session.game, state = game.state;
    if (!session.pool.length || current !== session) return;
    var drawn = drawQuestions(state, session.id, session.pool);
    session.order = drawn.order;
    session.optionOrder = drawn.optionOrder;
    session.answers = {};
    session.absorbed = {};
    session.pos = 0;
    session.shown = null;
    session.refs = null;
    session.shield = session.shieldArmed && Economy.countOf(state, "shield") > 0;
    Core.saveArchive(state); // 重洗推进了档案种子：先落盘，导出即可复现
    session.stage = "play";
    var section = game.show("showRift", "裂隙", "rift");
    markStage(section, session, "play");
    section.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && current === session) { event.preventDefault(); leave(session); }
    });
    session.section = section;
    session.deadline = Date.now() + session.limitSeconds * 1000;
    renderQuestion(session);
    tick(session);
    session.timerId = setInterval(function () { tick(session); }, TICK_MS);
  }

  function updateTimer(session, remaining) {
    var el = session.timerEl;
    if (!el) return;
    el.textContent = timerText(remaining);
    el.setAttribute("aria-label", timerLabel(remaining));
    el.classList.toggle("is-urgent", remaining <= URGENT_SECONDS);
  }

  function updateShield(session) {
    var el = session.section.querySelector("[data-pq-rift-shield]");
    if (!el) return;
    el.setAttribute("data-pq-rift-shield", session.shieldUsed ? "used" : session.shield ? "armed" : "none");
    Core.clear(el);
    var glyph = icon("shield", "pq-rift__shield-icon");
    if (glyph) { glyph.setAttribute("aria-hidden", "true"); el.appendChild(glyph); }
    el.appendChild(document.createTextNode(session.shieldUsed ? "护盾已抵挡一次" : session.shield ? "护盾已启用 · 可抵挡 1 次答错" : "没有护盾"));
  }

  function updateProgress(session) {
    var answered = session.section.querySelector("[data-pq-rift-answered]");
    if (answered) {
      answered.setAttribute("data-pq-rift-answered", String(answeredCount(session)));
      answered.textContent = "已答 " + answeredCount(session) + " / " + session.order.length;
    }
    if (session.submitButton) {
      session.submitButton.disabled = !allAnswered(session);
      var hint = session.section.querySelector("#pq-rift-submit-hint");
      if (hint) hint.textContent = allAnswered(session) ? "已答完全部题目，可以提交" : "答完全部 " + session.order.length + " 题后可提交";
    }
  }

  function renderQuestion(session) {
    var section = session.section;
    var qid = session.order[session.pos];
    var q = session.index[qid];
    var order = session.optionOrder[qid];
    var total = session.order.length;

    Core.clear(section);
    var bar = Core.element("header", "pq-rift__bar");
    bar.appendChild(backButton(session));
    bar.appendChild(Core.element("span", "pq-trial__eyebrow", Campaign.weekLabel(session.level) + " · 裂隙"));
    var progress = Core.element("span", "pq-trial__progress", "第 " + (session.pos + 1) + " / " + total + " 题");
    progress.setAttribute("data-pq-progress", "");
    bar.appendChild(progress);
    var answered = Core.element("span", "pq-rift__answered", "已答 " + answeredCount(session) + " / " + total);
    answered.setAttribute("data-pq-rift-answered", String(answeredCount(session)));
    bar.appendChild(answered);
    var timer = Core.element("span", "pq-rift__timer");
    timer.setAttribute("role", "timer");
    timer.setAttribute("data-pq-rift-timer", "");
    bar.appendChild(timer);
    section.appendChild(bar);
    session.timerEl = timer;
    updateTimer(session, remainingSeconds(session));

    var main = Core.element("div", "pq-trial__main pq-rift__main");
    var card = Core.element("div", "pq-trial__card pq-rift__card");
    var heading = Core.element("h2", "pq-trial__question");
    heading.tabIndex = -1;
    heading.setAttribute("data-pq-question", "");
    Questions.renderInline(heading, q.q);
    card.appendChild(heading);

    var options = Core.element("div", "pq-trial__options");
    options.setAttribute("role", "group");
    options.setAttribute("aria-label", "选项");
    session.mapping = [];
    order.forEach(function (originalIndex, position) {
      var btn = Core.button("", "pq-trial__option pq-rift__option");
      btn.setAttribute("data-pq-option", String(position));
      btn.setAttribute("aria-pressed", "false");
      btn.appendChild(Core.element("span", "pq-trial__key", LETTERS[position] || String(position + 1)));
      var text = Core.element("span", "pq-trial__option-text");
      Questions.renderInline(text, q.opts[originalIndex]);
      btn.appendChild(text);
      btn.addEventListener("click", function () { choose(session, originalIndex); });
      session.mapping.push({ el: btn, originalIndex: originalIndex });
      options.appendChild(btn);
    });
    card.appendChild(options);

    var shield = Core.element("span", "pq-rift__shield");
    shield.setAttribute("data-pq-rift-shield", "none"); // 具体状态由 updateShield 决定
    card.appendChild(shield);

    var feedback = Core.element("div", "pq-trial__feedback");
    feedback.setAttribute("role", "status");
    feedback.setAttribute("aria-live", "polite");
    feedback.setAttribute("data-pq-feedback", "");
    feedback.hidden = true;
    card.appendChild(feedback);

    var nav = Core.element("div", "pq-rift__nav");
    var last = session.pos + 1 >= total;
    var next = Core.button("下一题", "pq-btn pq-btn--primary");
    next.setAttribute("data-pq-action", "next");
    next.disabled = true;
    next.hidden = last;
    next.addEventListener("click", function () { advance(session); });
    var submit = Core.button("提交", "pq-btn" + (last ? " pq-btn--primary" : ""));
    submit.setAttribute("data-pq-action", "submit");
    submit.setAttribute("aria-describedby", "pq-rift-submit-hint");
    submit.disabled = true;
    submit.addEventListener("click", function () { settle(session, "manual"); });
    var submitHint = Core.element("span", "pq-rift__tool-hint");
    submitHint.id = "pq-rift-submit-hint";
    submitHint.textContent = "答完全部 " + total + " 题后可提交";
    nav.appendChild(next);
    nav.appendChild(submit);
    nav.appendChild(submitHint);
    card.appendChild(nav);
    main.appendChild(card);
    section.appendChild(main);
    session.nextButton = next;
    session.submitButton = submit;
    updateShield(session); // 卡片已挂到 section 上后再同步状态文字
    updateProgress(session);
    heading.focus();
  }

  function fillFeedback(feedback, question, correct, absorbed) {
    Core.clear(feedback);
    feedback.classList.toggle("is-wrong", !correct && !absorbed);
    feedback.classList.toggle("is-notice", absorbed);
    var title = absorbed
      ? "护盾抵挡：这次答错被护盾抵消，记为答对。正确答案：" + Questions.inlineText(question.opts[question.a])
      : correct ? "回答正确。" : "回答错误。正确答案：" + Questions.inlineText(question.opts[question.a]);
    feedback.appendChild(Core.element("p", "pq-trial__feedback-title", title));
    if (question.explain && !correct) {
      var explain = Core.element("p", "pq-trial__feedback-explain pq-serif"); // 解析用衬线（#78）
      Questions.renderInline(explain, question.explain);
      feedback.appendChild(explain);
    }
    feedback.hidden = false;
  }

  // 选择即锁定：第一次答错若有护盾则消耗一张并记为答对；答完最后一题焦点落到「提交」
  function choose(session, originalIndex) {
    var qid = session.order[session.pos];
    var q = session.index[qid];
    if (isAnswered(session, qid)) return;
    session.answers[qid] = originalIndex;
    var correct = originalIndex === q.a;
    var absorbed = false;
    if (!correct && session.shield) {
      absorbed = Economy.consume(session.game.state, "shield");
      session.shield = false;
      if (absorbed) { session.shieldUsed = true; session.absorbed[qid] = true; }
    }
    play(correct ? "correct" : absorbed ? "unlock" : "wrong");
    session.mapping.forEach(function (item) {
      item.el.disabled = true;
      item.el.setAttribute("aria-pressed", item.originalIndex === originalIndex ? "true" : "false");
      if (item.originalIndex === q.a) item.el.classList.add("is-answer");
      if (item.originalIndex === originalIndex && !correct) item.el.classList.add(absorbed ? "is-shielded" : "is-wrong");
    });
    fillFeedback(session.section.querySelector("[data-pq-feedback]"), q, correct, absorbed);
    session.nextButton.disabled = false;
    updateShield(session);
    updateProgress(session);
    (session.nextButton.hidden ? session.submitButton : session.nextButton).focus();
  }

  function advance(session) {
    var qid = session.order[session.pos];
    if (!isAnswered(session, qid) || session.pos + 1 >= session.order.length) return;
    session.pos += 1;
    renderQuestion(session);
  }

  function tick(session) {
    if (current !== session || session.stage !== "play") return;
    var remaining = remainingSeconds(session);
    if (remaining !== session.shown) {
      session.shown = remaining;
      updateTimer(session, remaining);
      if (remaining > 0 && remaining <= URGENT_SECONDS) play("tick");
    }
    if (remaining <= 0) { play("error"); settle(session, "timeout"); }
  }

  /* ---------- 结算 ---------- */

  function settle(session, reason) {
    if (current !== session || session.stage !== "play") return;
    if (session.timerId) { clearInterval(session.timerId); session.timerId = 0; }
    if (session.confirmApi) { var api = session.confirmApi; session.confirmApi = null; api.close(); }
    session.stage = "result";
    var game = session.game, state = game.state, id = session.id;
    var total = session.order.length;
    var answered = answeredCount(session);
    var correct = session.order.filter(function (qid) { return isCorrectAnswer(session, qid); }).length;
    var completed = answered === total;
    // 完成只看是否全部作答（不论对错）；不碰 trial.best / coins / doubleArmed
    var entry = entryOf(state, id);
    if (completed) {
      entry.rift.completed = true;
      entry.rift.completions = (Number(entry.rift.completions) || 0) + 1;
      entry.rift.bestCorrect = Math.max(Number(entry.rift.bestCorrect) || 0, correct);
    }
    entry.rift.draft = null;
    Core.saveArchive(state);
    var outcome = null;
    if (window.PyQuestDrop && typeof window.PyQuestDrop.roll === "function") {
      outcome = window.PyQuestDrop.roll(state, { source: "rift", rift: completed });
    }
    session.result = {
      levelId: id, completed: completed, correct: correct, total: total, answered: answered,
      shieldUsed: session.shieldUsed, reason: reason, completions: entry.rift.completions, bestCorrect: entry.rift.bestCorrect, coins: 0,
    };
    session.outcome = outcome;
    if (window.PyQuestMap && typeof window.PyQuestMap.refresh === "function") window.PyQuestMap.refresh(game);
    showResult(session);
  }

  function showResult(session) {
    var game = session.game, result = session.result;
    var section = game.show("showRiftResult", "裂隙结算", "rift");
    markStage(section, session, "result");
    section.setAttribute("data-pq-rift-completed", result.completed ? "true" : "false");
    section.setAttribute("data-pq-rift-correct", String(result.correct));
    if (result.reason === "timeout") section.setAttribute("data-pq-rift-timedout", "");
    session.section = section; // Esc 仍作用于会话
    section.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && current === session) { event.preventDefault(); leave(session); }
    });

    var bar = Core.element("header", "pq-rift__bar");
    bar.appendChild(Core.element("span", "pq-trial__eyebrow", Campaign.weekLabel(session.level) + " · " + session.level.title + " · 裂隙结算"));
    section.appendChild(bar);
    section.appendChild(Core.element("h2", "pq-screen__title pq-rift__title pq-display", result.completed ? "裂隙完成" : "时间到"));

    var lead = Core.element("p", "pq-result__lead");
    lead.appendChild(Core.element("span", "pq-result__score", "答对 " + result.correct + " / " + result.total + " 题"));
    if (result.completed) {
      lead.appendChild(Core.element("span", "pq-result__badge is-perfect", result.correct === result.total ? "全部答对" : "全部作答"));
    } else {
      lead.appendChild(Core.element("span", "pq-result__badge", "未答完 · 还差 " + (result.total - result.answered) + " 题"));
    }
    if (result.shieldUsed) lead.appendChild(Core.element("span", "pq-result__badge is-shield", "护盾抵挡 1 次"));
    if (result.reason === "timeout") lead.appendChild(Core.element("span", "pq-result__badge is-assisted", "超时自动结算"));
    section.appendChild(lead);

    var beats = Core.element("div", "pq-result__beats");
    var beatBadge = Core.element("div", "pq-result__beat pq-rift__badge-beat");
    beatBadge.setAttribute("data-pq-rift-badge", result.completed ? "earned" : "kept");
    if (result.completed) beatBadge.classList.add("is-earned");
    var glyph = riftIcon("pq-rift__badge-icon");
    glyph.setAttribute("aria-hidden", "true");
    beatBadge.appendChild(glyph);
    beatBadge.appendChild(Core.element("span", "pq-result__beat-text", result.completed
      ? "裂隙徽记 +1 · 累计完成 " + result.completions + " 次 · 最佳答对 " + result.bestCorrect + " 题"
      : "本次不计完成 · 裂隙徽记 " + (result.completions > 0 ? "已完成 ×" + result.completions : "未完成")));
    beats.appendChild(beatBadge);

    var beatDrop = Core.element("div", "pq-result__beat pq-result__drop");
    beatDrop.setAttribute("data-pq-beat", "drop");
    beatDrop.setAttribute("data-pq-drop", "");
    if (session.outcome && window.PyQuestDrop && typeof window.PyQuestDrop.render === "function") window.PyQuestDrop.render(beatDrop, session.outcome);
    beats.appendChild(beatDrop);

    var beatTip = Core.element("div", "pq-result__beat pq-result__tip is-in");
    beatTip.setAttribute("data-pq-beat", "tip");
    beatTip.setAttribute("data-pq-tip", "");
    beatTip.appendChild(Core.element("span", "pq-result__tip-title", "裂隙小贴士"));
    beatTip.appendChild(Core.element("span", "pq-result__tip-text pq-serif", result.reason === "timeout" // 小贴士用衬线（#78）
      ? "裂隙只看是否答完：先保证每题都作答，再回头追求对错。裂隙不发金币、不改星级。"
      : "裂隙不发金币、不改星级；关卡星级只在试炼中产生。"));
    beats.appendChild(beatTip);
    section.appendChild(beats);

    var actions = Core.element("div", "pq-result__actions");
    actions.appendChild(Core.button("返回地图", "pq-btn pq-btn--primary", function () { leave(session); }));
    actions.appendChild(Core.button("再挑战一次", "pq-btn", function () { start(game, session.id); }));
    section.appendChild(actions);

    settleListeners.slice().forEach(function (fn) {
      try { fn({ game: game, id: session.id, section: section, result: result, dropHost: beatDrop, outcome: session.outcome }); }
      catch (error) { console.error("[pyquest] onSettle", error); }
    });
    actions.firstChild.focus(); // 结算页：焦点落在「返回地图」
  }

  /* ---------- 离开 / 放弃 ---------- */

  function leave(session) {
    if (current !== session) return;
    if (session.stage === "play" || (session.stage === "prep" && session.extraSeconds > 0)) { confirmAbandon(session); return; }
    teardown(session);
    session.game.showMap();
  }

  // 放弃不保存：进行中（或准备页已用沙漏）先二次确认；倒计时不停，超时则照常结算并关掉确认框
  function confirmAbandon(session) {
    if (session.confirmApi) return;
    var inPlay = session.stage === "play";
    var content = Core.element("p", "", inPlay
      ? "放弃本次裂隙？已作答的题目不会保存，倒计时与已用的时间沙漏都不会退还。"
      : "离开裂隙？已使用的时间沙漏不会退还。");
    session.confirmApi = Core.openModal({
      title: "放弃裂隙？",
      content: content,
      host: session.game.modalHost,
      actions: [
        {
          label: "放弃", className: "pq-btn pq-btn--danger",
          onClick: function (close) {
            close();
            session.confirmApi = null;
            teardown(session);
            session.game.showMap();
          },
        },
        { label: "继续挑战", className: "pq-btn pq-btn--primary", autofocus: true },
      ],
      onClose: function () { session.confirmApi = null; },
    });
  }

  /* ---------- 关卡面板：启用「裂隙」+ 徽记 ---------- */

  Core.hooks.after("showLevelPanel", function (ctx) {
    var dialog = ctx && ctx.dialog;
    if (!dialog) return;
    var btn = dialog.querySelector('[data-pq-action="rift"]');
    if (!btn) return;
    var hint = dialog.querySelector("#pq-action-hint-rift");
    var archive = ctx.game && ctx.game.state; // ctx.state 是节点四态字符串，不是冒险档案
    if (!isUnlocked(archive, ctx.id)) { btn.disabled = true; return; } // 保持面板生成的「完成试炼后开放」
    var rift = recordOf(archive, ctx.id);
    btn.disabled = false;
    btn.textContent = rift && rift.completed ? "再挑战" : "进入裂隙";
    if (hint) {
      hint.textContent = badgeText(rift) + " · 120 秒限时，同 " + DRAW + " 题重洗，答完手动提交"
        + (rift && rift.completed ? " · 最佳答对 " + rift.bestCorrect + " 题" : "");
    }
    if (rift && rift.completed) {
      var badge = Core.element("span", "pq-rift-badge");
      badge.setAttribute("data-pq-rift", "done");
      var glyph = riftIcon("pq-rift__badge-icon");
      glyph.setAttribute("aria-hidden", "true");
      badge.appendChild(glyph);
      badge.appendChild(Core.element("span", "", "裂隙徽记"));
      var text = btn.parentNode && btn.parentNode.querySelector(".pq-level__action-text");
      if (text) text.insertBefore(badge, text.firstChild);
    }
    btn.addEventListener("click", function () {
      if (typeof ctx.close === "function") ctx.close();
      start(ctx.game, ctx.id);
    });
  });

  window.PyQuestRift = {
    LIMIT_SECONDS: LIMIT_SECONDS,
    HOURGLASS_SECONDS: HOURGLASS_SECONDS,
    isUnlocked: isUnlocked,
    start: start,
    result: function (game) {
      if (!current || !current.result || (game && current.game !== game)) return null;
      return current.result;
    },
    current: function (game) {
      if (!current || (game && current.game !== game)) return null;
      return {
        id: current.id, stage: current.stage, answered: answeredCount(current), total: current.order.length,
        remainingMs: current.deadline ? Math.max(0, current.deadline - Date.now()) : null,
        shield: current.shield, limitSeconds: current.limitSeconds,
      };
    },
    onSettle: function (fn) {
      if (typeof fn !== "function") throw new TypeError("onSettle 需要函数");
      settleListeners.push(fn);
      return function off() {
        var i = settleListeners.indexOf(fn);
        if (i >= 0) settleListeners.splice(i, 1);
      };
    },
  };
})();
