/* 《智域守望》裂隙模式：独立计时、存档与结算；普通试炼状态只读。 */
(function () {
  "use strict";

  var BASE_SECONDS = 120;
  var CHIP_SECONDS = { I: 15, II: 30, III: 45 };
  var GRADES = ["I", "II", "III"];

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(label, className, handler) {
    var node = element("button", className || "", label);
    node.type = "button";
    if (handler) node.addEventListener("click", handler);
    return node;
  }

  function freshRift() {
    return {
      draft: null,
      completed: false,
      completions: 0,
      attempts: 0,
      bestCorrect: 0,
      lastQuestionOrder: [],
      settledAttempts: [],
      lastResult: null
    };
  }

  function normalizeRift(level) {
    if (!level.rift || typeof level.rift !== "object" || Array.isArray(level.rift)) {
      level.rift = freshRift();
    }
    var defaults = freshRift();
    Object.keys(defaults).forEach(function (key) {
      if (level.rift[key] === undefined) level.rift[key] = defaults[key];
    });
    if (!Array.isArray(level.rift.lastQuestionOrder)) level.rift.lastQuestionOrder = [];
    if (!Array.isArray(level.rift.settledAttempts)) level.rift.settledAttempts = [];
    return level.rift;
  }

  function ensureState(state) {
    if (!state) return state;
    if (state.inventory && typeof state.inventory === "object" && !Array.isArray(state.inventory)) {
      if (!state.inventory.timeChip || typeof state.inventory.timeChip !== "object" || Array.isArray(state.inventory.timeChip)) {
        state.inventory.timeChip = {};
      }
      GRADES.forEach(function (grade) {
        if (!Number.isInteger(state.inventory.timeChip[grade]) || state.inventory.timeChip[grade] < 0) {
          state.inventory.timeChip[grade] = 0;
        }
      });
    }
    if (state.levels && typeof state.levels === "object" && !Array.isArray(state.levels)) {
      Object.keys(state.levels).forEach(function (levelId) {
        var level = state.levels[levelId];
        if (level && typeof level === "object" && !Array.isArray(level)) normalizeRift(level);
      });
    }
    return state;
  }

  function chipCount(state, grade) {
    ensureState(state);
    return state.inventory && state.inventory.timeChip ? state.inventory.timeChip[grade] || 0 : 0;
  }

  function chipFamilyCount(state) {
    return GRADES.reduce(function (total, grade) { return total + chipCount(state, grade); }, 0);
  }

  function nextRandom(state) {
    var value = (state.rngState >>> 0) || 1831565813;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    state.rngState = value >>> 0;
    return state.rngState / 4294967296;
  }

  function shuffled(items, state) {
    var result = items.slice();
    for (var index = result.length - 1; index > 0; index -= 1) {
      var target = Math.floor(nextRandom(state) * (index + 1));
      var temporary = result[index];
      result[index] = result[target];
      result[target] = temporary;
    }
    return result;
  }

  function sameOrder(left, right) {
    return Array.isArray(left) && left.length === right.length && left.every(function (value, index) {
      return value === right[index];
    });
  }

  function formatRemaining(milliseconds) {
    var seconds = Math.max(0, Math.ceil(milliseconds / 1000));
    var minutes = Math.floor(seconds / 60);
    return String(minutes).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
  }

  function createDraft(game, questions, levelId, chip) {
    var progress = game.getProgress(levelId);
    var rift = normalizeRift(progress);
    if (rift.draft) return rift.draft;
    var order = shuffled(questions.map(function (question) { return question.id; }), game.state);
    if (sameOrder(progress.lastQuestionOrder, order) || sameOrder(rift.lastQuestionOrder, order)) {
      order.push(order.shift());
    }
    var optionOrder = {};
    questions.forEach(function (question) {
      optionOrder[question.id] = shuffled(question.opts.map(function (_, index) { return index; }), game.state);
    });
    var optionOrders = Object.keys(optionOrder).map(function (id) { return optionOrder[id]; });
    if (optionOrders.every(function (options) {
      return options.every(function (value, index) { return value === index; });
    })) {
      optionOrder[order[0]].push(optionOrder[order[0]].shift());
    }
    var startedAt = Date.now();
    var bonusSeconds = chip ? CHIP_SECONDS[chip] : 0;
    var draft = {
      id: "rift-" + levelId + "-" + startedAt.toString(36) + "-" + game.state.rngState.toString(36),
      mode: "rift",
      levelId: levelId,
      seed: game.state.rngState,
      questionOrder: order,
      optionOrder: optionOrder,
      answers: {},
      assisted: false,
      clues: {},
      hiddenOptions: {},
      currentIndex: 0,
      startedAt: startedAt,
      deadline: startedAt + (BASE_SECONDS + bonusSeconds) * 1000,
      chip: chip || null,
      bonusSeconds: bonusSeconds
    };
    if (chip && chipCount(game.state, chip) <= 0) return null;
    if (chip) game.state.inventory.timeChip[chip] -= 1;
    rift.lastQuestionOrder = order.slice();
    rift.draft = draft;
    game.save();
    return draft;
  }

  function questionDetails(draft, questions) {
    var byId = {};
    questions.forEach(function (question) { byId[question.id] = question; });
    var correct = 0;
    var details = draft.questionOrder.map(function (id, index) {
      var question = byId[id];
      var selected = draft.answers[id];
      var passed = selected === question.a;
      if (passed) correct += 1;
      return { number: index + 1, question: question, selected: selected, passed: passed };
    });
    return { correct: correct, details: details };
  }

  function stopClock(game) {
    if (game.riftClock) {
      window.clearInterval(game.riftClock);
      game.riftClock = null;
    }
    if (game.riftDeadlineTimer) {
      window.clearTimeout(game.riftDeadlineTimer);
      game.riftDeadlineTimer = null;
    }
  }

  function settle(game, reason) {
    stopClock(game);
    var levelId = game.levelId;
    var progress = game.getProgress(levelId);
    var rift = normalizeRift(progress);
    var draft = rift.draft;
    if (!draft) return game.lastRiftResult || rift.lastResult;
    if (rift.settledAttempts.indexOf(draft.id) >= 0) {
      rift.draft = null;
      game.save();
      return rift.lastResult;
    }
    if (reason !== "abandoned" && Date.now() >= draft.deadline) reason = "timeout";
    var answered = Object.keys(draft.answers).length;
    var completed = reason !== "abandoned" && answered === 10;
    var scored = questionDetails(draft, game.riftQuestions || []);
    /* 统一掉落入口总是返回结算形状（掉落模块缺席时为“不生成道具”），无需再兜底。 */
    var dropSettlement = api.resolveDrop({
      state: game.state,
      levelId: levelId,
      draft: draft,
      completed: completed,
      reason: reason
    });
    var result = {
      mode: "rift",
      levelId: levelId,
      attemptId: draft.id,
      correct: scored.correct,
      answered: answered,
      completed: completed,
      reason: reason,
      assisted: !!draft.assisted,
      chip: draft.chip,
      bonusSeconds: draft.bonusSeconds,
      earned: 0,
      doubleApplied: false,
      dropEligible: dropSettlement.dropEligible,
      dropRule: dropSettlement.dropRule,
      drop: dropSettlement.drop,
      dropStatus: dropSettlement.dropStatus,
      settledAt: Date.now(),
      details: scored.details
    };
    rift.settledAttempts.push(draft.id);
    rift.attempts += 1;
    if (completed) {
      rift.completed = true;
      rift.completions += 1;
      rift.bestCorrect = Math.max(rift.bestCorrect, scored.correct);
    }
    rift.draft = null;
    rift.lastResult = {};
    Object.keys(result).forEach(function (key) {
      if (key !== "details") rift.lastResult[key] = result[key];
    });
    game.lastRiftResult = result;
    /* 裂隙结算是明确的状态变更点（裂隙行者成就）：在落盘前派生，结算界面承接解锁提示。 */
    if (window.ZhiyuAchievements) window.ZhiyuAchievements.evaluate(game.state);
    game.save();
    return result;
  }

  function topbar(game, level, label) {
    var bar = element("header", "zg-topbar");
    bar.appendChild(element("div", "zg-brand-small", level.name + " // " + label));
    bar.appendChild(button("返回地图", "", function () { game.showMap(); }));
    return bar;
  }

  function renderSetup(game) {
    stopClock(game);
    game.screen.textContent = "";
    var level = game.getLevel(game.levelId);
    var screen = element("section", "zg-screen zg-rift zg-rift-setup");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", level.name + "裂隙模式");
    screen.appendChild(topbar(game, level, "裂隙模式"));
    screen.appendChild(element("div", "zg-eyebrow", "可选限时挑战 // 独立记录"));
    screen.appendChild(element("h2", "", "裂隙模式"));
    screen.appendChild(element("p", "zg-rift-intro", "默认 120 秒 · 同一 10 题重新排序 · 全答后手动或超时交卷即完成，不要求最低正确数。"));
    var chipBox = element("fieldset", "zg-rift-chip-box");
    chipBox.setAttribute("aria-label", "开局前延时芯片");
    chipBox.appendChild(element("legend", "", "开局前最多选择一枚延时芯片"));
    var noChip = element("label", "zg-rift-chip");
    var none = document.createElement("input");
    none.type = "radio";
    none.name = "rift-chip";
    none.value = "";
    none.checked = true;
    noChip.appendChild(none);
    noChip.appendChild(element("span", "", "不使用延时芯片 · 120 秒"));
    chipBox.appendChild(noChip);
    GRADES.forEach(function (grade) {
      var chipLabel = element("label", "zg-rift-chip");
      var input = document.createElement("input");
      input.type = "radio";
      input.name = "rift-chip";
      input.value = grade;
      input.disabled = chipCount(game.state, grade) <= 0;
      chipLabel.appendChild(input);
      chipLabel.appendChild(element("span", "", grade + " 级延时芯片 · +" + CHIP_SECONDS[grade] + " 秒 · 持有 " + chipCount(game.state, grade)));
      chipBox.appendChild(chipLabel);
    });
    screen.appendChild(chipBox);
    screen.appendChild(element("p", "zg-rift-rule", "倒计时采用绝对截止时间；刷新、关闭面板或切换场景不会暂停。答题中仍可使用线索卡与解题卡，本次裂隙会记录协助标记，但不影响主线成绩。主动放弃不返还已使用道具。"));
    var actions = element("div", "zg-rift-actions");
    actions.appendChild(button("启动裂隙", "zg-primary", function () {
      var selected = screen.querySelector("input[name='rift-chip']:checked");
      createDraft(game, game.riftQuestions, level.id, selected && selected.value ? selected.value : null);
      renderActive(game);
    }));
    screen.appendChild(actions);
    game.screen.appendChild(screen);
  }

  function renderResult(game) {
    stopClock(game);
    game.clearScreen();
    var result = game.lastRiftResult || game.getProgress(game.levelId).rift.lastResult;
    if (!result) {
      game.showMap();
      return;
    }
    var level = game.getLevel(result.levelId);
    var screen = element("section", "zg-screen zg-rift-result");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", "裂隙结算");
    screen.setAttribute("aria-live", "polite");
    screen.appendChild(element("div", "zg-eyebrow", level.name + " // 独立裂隙记录"));
    screen.appendChild(element("h2", "", result.completed ? "裂隙完成" : (result.reason === "abandoned" ? "已放弃 · 裂隙未完成" : "信号中断 · 裂隙未完成")));
    var summary = element("div", "zg-rift-result-summary");
    summary.appendChild(element("strong", "zg-rift-result-score", "正确 " + result.correct + " / 10"));
    summary.appendChild(element("span", "", "已作答 " + result.answered + " / 10"));
    if (result.completed) summary.appendChild(element("span", "zg-rift-completion-badge", "裂隙徽记已获得"));
    if (result.assisted) summary.appendChild(element("span", "zg-assisted-badge", "协助记录"));
    if (result.chip) summary.appendChild(element("span", "zg-rift-chip-badge", result.chip + " 级延时芯片 +" + result.bonusSeconds + " 秒"));
    summary.appendChild(element("span", "zg-reward", "本次金币 +0"));
    summary.appendChild(element("span", "", "双倍核心不消耗"));
    screen.appendChild(summary);
    if (window.ZhiyuDrop) {
      window.ZhiyuDrop.appendResult(screen, result, game.state);
    } else {
      screen.appendChild(element("p", "zg-rift-drop-seam", result.dropEligible ? "道具掉落由统一结算协议处理。" : "本次不满足裂隙掉落条件。"));
    }
    screen.appendChild(element("h3", "zg-review-title", "卷后解析"));
    var review = element("div", "zg-review-list");
    (result.details || []).forEach(function (detail, index) {
      var item = document.createElement("details");
      item.className = detail.passed ? "zg-review-item is-correct" : "zg-review-item is-wrong";
      if (index === 0 || !detail.passed) item.open = true;
      var summaryNode = document.createElement("summary");
      summaryNode.textContent = "第 " + detail.number + " 题 · " + (detail.passed ? "回答正确" : "回答错误") + " · " + detail.question.q;
      item.appendChild(summaryNode);
      item.appendChild(element("p", "", "你的选择：" + (detail.selected === undefined ? "未作答" : detail.question.opts[detail.selected])));
      item.appendChild(element("p", "", "正确答案：" + detail.question.opts[detail.question.a]));
      item.appendChild(element("p", "zg-explanation", "解析：" + detail.question.explain));
      review.appendChild(item);
    });
    screen.appendChild(review);
    var actions = element("div", "zg-result-actions");
    actions.appendChild(button("再次挑战裂隙", "zg-primary", function () { showRift(game, level.id); }));
    actions.appendChild(button("返回地图", "", function () { game.showMap(); }));
    screen.appendChild(actions);
    game.screen.appendChild(screen);
    /* Esc 等同于「返回地图」，焦点回到节点详情里的裂隙入口。 */
    if (typeof game.setEscape === "function") {
      game.setEscape(function () { game.returnToNode(level.id, "进入裂隙模式"); });
    }
  }

  function submit(game) {
    var draft = game.getProgress(game.levelId).rift.draft;
    if (!draft) return;
    if (Date.now() >= draft.deadline) {
      settle(game, "timeout");
      renderResult(game);
      return;
    }
    var unanswered = 10 - Object.keys(draft.answers).length;
    if (unanswered > 0) {
      var status = game.root.querySelector("[aria-label='裂隙进度']");
      if (status) status.textContent = "还有 " + unanswered + " 题未作答；全部作答后才能手动交卷。";
      return;
    }
    settle(game, "manual");
    renderResult(game);
  }

  function renderActive(game) {
    stopClock(game);
    game.screen.textContent = "";
    var level = game.getLevel(game.levelId);
    var rift = normalizeRift(game.getProgress(level.id));
    var draft = rift.draft;
    if (!draft) {
      renderSetup(game);
      return;
    }
    if (Date.now() >= draft.deadline) {
      settle(game, "timeout");
      renderResult(game);
      return;
    }
    game.riftIndex = Math.min(Math.max(draft.currentIndex || 0, 0), 9);
    var questionId = draft.questionOrder[game.riftIndex];
    var question = (game.riftQuestions || []).filter(function (item) { return item.id === questionId; })[0];
    if (!question) {
      game.showMap("裂隙题库信号异常，计时记录仍保留。");
      return;
    }
    var screen = element("section", "zg-screen zg-rift zg-rift-active");
    screen.setAttribute("role", "region");
    screen.setAttribute("aria-label", level.name + "裂隙模式");
    screen.appendChild(topbar(game, level, "裂隙模式"));
    var heading = element("div", "zg-rift-heading");
    heading.appendChild(element("h2", "", "裂隙模式 · " + level.trialTitle));
    var timer = element("p", "zg-rift-timer", "剩余 " + formatRemaining(draft.deadline - Date.now()));
    timer.setAttribute("role", "status");
    timer.setAttribute("aria-label", "裂隙倒计时");
    heading.appendChild(timer);
    screen.appendChild(heading);
    var status = element("p", "zg-rift-progress", "第 " + (game.riftIndex + 1) + " / 10 题 · 已作答 " + Object.keys(draft.answers).length + " / 10");
    status.setAttribute("role", "status");
    status.setAttribute("aria-label", "裂隙进度");
    screen.appendChild(status);
    if (draft.chip) screen.appendChild(element("p", "zg-rift-used-chip", "开局已使用 " + draft.chip + " 级延时芯片 · 加时 " + draft.bonusSeconds + " 秒 · 本次仅一枚"));

    /* 规格 §9：裂隙中仍可使用线索卡与解题卡，走与普通试炼同一份道具效果与库存扣减，并把本次草稿标为协助；
       倒计时是绝对截止时间，重绘本界面不会暂停它。 */
    var tools = element("div", "zg-trial-tools zg-rift-tools");
    var clueUsed = draft.clues && draft.clues[question.id];
    var clueButton = button(clueUsed ? "本题线索已显示" : "使用线索卡（剩余 " + game.state.inventory.clue + "）", "", function () {
      window.ZhiyuEconomy.useClue(game.state, level.id, question, draft);
      game.save();
      renderActive(game);
    });
    clueButton.disabled = !!clueUsed || game.state.inventory.clue <= 0;
    tools.appendChild(clueButton);
    var solutionUsed = draft.hiddenOptions && draft.hiddenOptions[question.id];
    var solutionButton = button(solutionUsed ? "本题已隐藏 1 个错误项" : "使用 I 级解题卡（剩余 " + game.state.inventory.solution.I + "）", "", function () {
      window.ZhiyuEconomy.useSolutionOne(game.state, level.id, question, draft);
      game.save();
      renderActive(game);
    });
    solutionButton.disabled = !!solutionUsed || game.state.inventory.solution.I <= 0;
    tools.appendChild(solutionButton);
    if (draft.assisted) tools.appendChild(element("span", "zg-assisted", "本次将记录协助通关"));
    screen.appendChild(tools);
    if (clueUsed) {
      var hint = element("p", "zg-clue-hint", "原理提示：" + clueUsed);
      hint.setAttribute("role", "note");
      hint.setAttribute("aria-label", "原理提示");
      screen.appendChild(hint);
    }

    var fieldset = element("fieldset", "zg-question zg-rift-question");
    fieldset.setAttribute("aria-label", "当前题目");
    fieldset.appendChild(element("legend", "", "裂隙信号 " + (game.riftIndex + 1)));
    fieldset.appendChild(element("h3", "zg-question-title", question.q));
    var options = element("div", "zg-options");
    var hiddenOptions = (draft.hiddenOptions && draft.hiddenOptions[question.id]) || [];
    draft.optionOrder[question.id].forEach(function (originalIndex, displayIndex) {
      if (hiddenOptions.indexOf(originalIndex) >= 0) return;
      var label = element("label", "zg-option");
      var input = document.createElement("input");
      input.type = "radio";
      input.name = "rift-answer";
      input.value = String(originalIndex);
      input.setAttribute("aria-label", question.opts[originalIndex]);
      input.checked = draft.answers[question.id] === originalIndex;
      input.addEventListener("change", function () {
        draft.answers[question.id] = originalIndex;
        game.save();
        status.textContent = "第 " + (game.riftIndex + 1) + " / 10 题 · 已作答 " + Object.keys(draft.answers).length + " / 10";
      });
      label.appendChild(input);
      var marker = element("span", "zg-option-marker", String.fromCharCode(65 + displayIndex));
      marker.setAttribute("aria-hidden", "true");
      label.appendChild(marker);
      label.appendChild(element("span", "zg-option-text", question.opts[originalIndex]));
      options.appendChild(label);
    });
    fieldset.appendChild(options);
    screen.appendChild(fieldset);
    var navigation = element("nav", "zg-trial-nav zg-rift-nav");
    navigation.setAttribute("aria-label", "裂隙翻页");
    var previous = button("上一题", "", function () {
      if (game.riftIndex > 0) {
        game.riftIndex -= 1;
        draft.currentIndex = game.riftIndex;
        game.save();
        renderActive(game);
      }
    });
    previous.disabled = game.riftIndex === 0;
    navigation.appendChild(previous);
    navigation.appendChild(element("span", "", "全部作答后手动交卷，或等待截止时间自动交卷。"));
    navigation.appendChild(button("放弃裂隙", "zg-rift-abandon", function () {
      var confirmAbandon = button("确认放弃裂隙", "zg-primary", function () {
        game.closeModal(false);
        settle(game, "abandoned");
        renderResult(game);
      });
      var keepGoing = button("继续作答", "", function () { game.closeModal(); });
      game.openModal(
        "放弃裂隙",
        "放弃后本次裂隙不计完成、不获得徽记；已使用道具不返还，延时芯片不会退回。",
        [confirmAbandon, keepGoing],
        "放弃裂隙"
      );
    }));
    if (game.riftIndex < 9) {
      navigation.appendChild(button("下一题", "zg-primary", function () {
        game.riftIndex += 1;
        draft.currentIndex = game.riftIndex;
        game.save();
        renderActive(game);
      }));
    } else {
      navigation.appendChild(button("提交裂隙", "zg-primary", function () { submit(game); }));
    }
    screen.appendChild(navigation);
    game.screen.appendChild(screen);
    game.riftDeadlineTimer = window.setTimeout(function () {
      var current = game.getProgress(level.id).rift.draft;
      if (!screen.isConnected || !current || current.id !== draft.id) return;
      settle(game, "timeout");
      renderResult(game);
    }, Math.max(0, draft.deadline - Date.now()));
    game.riftClock = window.setInterval(function () {
      if (!screen.isConnected || !game.root.isConnected) {
        stopClock(game);
        return;
      }
      var current = game.getProgress(level.id).rift.draft;
      if (!current || current.id !== draft.id) {
        stopClock(game);
        return;
      }
      var remaining = current.deadline - Date.now();
      timer.textContent = "剩余 " + formatRemaining(remaining);
      timer.classList.toggle("is-critical", remaining <= 10000);
      if (remaining <= 0) {
        settle(game, "timeout");
        renderResult(game);
      }
    }, 250);
  }

  function showRift(game, levelId) {
    game.closeModal(false);
    game.clearScreen();
    var level = game.getLevel(levelId);
    var progress = game.getProgress(level.id);
    if (!progress.best || progress.best.attempts <= 0) {
      game.showMap();
      return;
    }
    game.levelId = level.id;
    game.state.levelId = level.id;
    game.save();
    /* Esc 等同于「返回地图」：裂隙按绝对截止时间继续计时，焦点回到节点详情里的裂隙入口。 */
    if (typeof game.setEscape === "function") {
      game.setEscape(function () {
        var hasDraft = !!normalizeRift(game.getProgress(level.id)).draft;
        game.returnToNode(level.id, hasDraft ? "继续裂隙模式" : "进入裂隙模式");
      });
    }
    var token = (game.riftLoadToken || 0) + 1;
    game.riftLoadToken = token;
    var loading = element("section", "zg-screen zg-rift");
    loading.setAttribute("role", "region");
    loading.setAttribute("aria-label", level.name + "裂隙模式");
    loading.appendChild(element("p", "zg-loading", "正在重组裂隙信号…"));
    game.screen.appendChild(loading);
    window.ZhiyuIntel.loadQuestions(level.id).then(function (questions) {
      if (token !== game.riftLoadToken || !game.root.isConnected) return;
      game.riftQuestions = questions;
      if (normalizeRift(game.getProgress(level.id)).draft) renderActive(game);
      else renderSetup(game);
    }).catch(function () {
      if (token !== game.riftLoadToken || !game.root.isConnected) return;
      game.screen.textContent = "";
      var errorScreen = element("section", "zg-screen zg-rift");
      errorScreen.setAttribute("role", "region");
      errorScreen.setAttribute("aria-label", level.name + "裂隙模式");
      errorScreen.appendChild(element("h2", "", "裂隙信号异常"));
      errorScreen.appendChild(element("p", "", "题库未能完整校验，当前计时与主线档案保持不变。"));
      errorScreen.appendChild(button("重新连接", "zg-primary", function () { showRift(game, level.id); }));
      errorScreen.appendChild(button("返回地图", "", function () { game.showMap(); }));
      game.screen.appendChild(errorScreen);
    });
  }

  function resume(game) {
    if (!game.state) return false;
    ensureState(game.state);
    var candidates = [game.state.levelId].concat(window.ZhiyuCampaign.order);
    var found = null;
    candidates.some(function (levelId) {
      if (!levelId || !window.ZhiyuCampaign.has(levelId)) return false;
      var rift = normalizeRift(game.getProgress(levelId));
      if (rift.draft) {
        found = levelId;
        return true;
      }
      return false;
    });
    if (!found) return false;
    showRift(game, found);
    return true;
  }

  function appendNodeActions(game, levelId) {
    var details = game.stage.querySelector(".zg-node-detail");
    if (!details) return;
    var progress = game.getProgress(levelId);
    var rift = normalizeRift(progress);
    var unlocked = !!(progress.best && progress.best.attempts > 0);
    details.appendChild(element("p", "zg-rift-status", unlocked ? (rift.completed ? "裂隙徽记：已获得 · 完成 " + rift.completions + " 次" : "裂隙已开放 · 徽记尚未获得") : "裂隙模式随普通试炼完成开放。"));
    var entry = button(unlocked ? (rift.draft ? "继续裂隙模式" : "进入裂隙模式") : "裂隙模式（完成普通试炼后开放）", "zg-rift-entry", function () {
      showRift(game, levelId);
    });
    entry.disabled = !unlocked;
    details.appendChild(entry);
  }

  function appendMapBadges(game) {
    window.ZhiyuCampaign.order.forEach(function (levelId) {
      var rift = normalizeRift(game.getProgress(levelId));
      if (!rift.completed) return;
      var node = game.stage.querySelector("[data-level-id='" + levelId + "']");
      if (!node || node.querySelector(".zg-rift-node-badge")) return;
      var badge = element("span", "zg-rift-node-badge", "裂隙徽记");
      badge.setAttribute("title", "独立裂隙完成徽记");
      node.appendChild(badge);
    });
  }

  function appendShopItem(game) {
    var grid = game.stage.querySelector(".zg-shop-grid");
    if (!grid) return;
    var card = element("article", "zg-shop-item zg-rift-shop-item");
    card.appendChild(element("h3", "", "I 级延时芯片"));
    card.appendChild(element("p", "", "裂隙开局前使用一枚，绝对截止时间增加 15 秒。高等级芯片仅由游戏奖励获得。"));
    card.appendChild(element("strong", "zg-shop-price", "60 金币"));
    card.appendChild(element("p", "zg-shop-stock", "持有 " + chipFamilyCount(game.state) + " / 9"));
    var buy = button("购买 I 级延时芯片 · 60 金币", "zg-primary", function () {
      if (game.state.coins < 60 || chipFamilyCount(game.state) >= 9) return;
      game.state.coins -= 60;
      game.state.inventory.timeChip.I += 1;
      game.save();
      game.showShop();
    });
    buy.disabled = game.state.coins < 60 || chipFamilyCount(game.state) >= 9;
    card.appendChild(buy);
    grid.appendChild(card);
  }

  function validOrder(order) {
    return Array.isArray(order) && order.length === 10 && new Set(order).size === 10 && order.every(function (id) {
      return typeof id === "string" && /^[a-z0-9-]+$/.test(id);
    });
  }

  function validateArchive(value) {
    if (value && value.inventory && value.inventory.timeChip !== undefined) {
      var chips = value.inventory.timeChip;
      if (!chips || typeof chips !== "object" || Array.isArray(chips)) throw new Error("延时芯片库存无效，未修改当前进度。");
      var total = 0;
      GRADES.forEach(function (grade) {
        var count = chips[grade] === undefined ? 0 : chips[grade];
        if (!Number.isInteger(count) || count < 0 || count > 9) throw new Error("延时芯片库存无效，未修改当前进度。");
        total += count;
      });
      if (total > 9) throw new Error("延时芯片总库存超过上限，未修改当前进度。");
    }
    if (!value || !value.levels || typeof value.levels !== "object") return value;
    Object.keys(value.levels).forEach(function (levelId) {
      var rift = value.levels[levelId] && value.levels[levelId].rift;
      if (rift === undefined) return;
      if (!rift || typeof rift !== "object" || Array.isArray(rift)) throw new Error("裂隙档案结构无效，未修改当前进度。");
      if (typeof rift.completed !== "boolean" || !Number.isInteger(rift.completions) || rift.completions < 0 || !Number.isInteger(rift.attempts) || rift.attempts < 0 || !Number.isInteger(rift.bestCorrect) || rift.bestCorrect < 0 || rift.bestCorrect > 10) {
        throw new Error("裂隙档案记录无效，未修改当前进度。");
      }
      if (!Array.isArray(rift.settledAttempts) || new Set(rift.settledAttempts).size !== rift.settledAttempts.length) throw new Error("裂隙结算记录无效，未修改当前进度。");
      if (!Array.isArray(rift.lastQuestionOrder) || (rift.lastQuestionOrder.length !== 0 && !validOrder(rift.lastQuestionOrder))) throw new Error("裂隙题序记录无效，未修改当前进度。");
    });
    return value;
  }

  function install(Game) {
    Game.before("clearScreen", function () {
      stopClock(this);
      this.riftLoadToken = (this.riftLoadToken || 0) + 1;
    });
    Game.after("showNodeDetails", function (levelId) {
      /* 旧世界档案没有试炼也没有裂隙：不为它生成关卡记录或裂隙入口。 */
      if (window.ZhiyuCampaign.get(levelId).kind === "archive") return;
      appendNodeActions(this, levelId);
    });
    Game.after("showMap", function () { appendMapBadges(this); });
    Game.after("showShop", function () { appendShopItem(this); });
  }

  var api = {
    install: install,
    ensureState: ensureState,
    validateArchive: validateArchive,
    resume: resume,
    baseSeconds: BASE_SECONDS,
    chipSeconds: CHIP_SECONDS,
    /* 裂隙掉落接缝：这里只负责把裂隙上下文整理成统一掉落入口的形状，判定全部由掉落模块完成；
       掉落模块缺席时退回“不生成道具”。异常信号模块在接缝注册表里挂在这一步之后。 */
    resolveDrop: function (context) {
      if (window.ZhiyuDrop) {
        return window.ZhiyuDrop.resolveDrop({
          state: context.state,
          levelId: context.levelId,
          attemptId: context.draft && context.draft.id,
          mode: "rift",
          completed: !!context.completed,
          reason: context.reason
        });
      }
      return { dropEligible: !!context.completed, drop: null, dropStatus: context.completed ? "not-available" : "not-eligible" };
    }
  };

  window.ZhiyuRift = api;
}());
