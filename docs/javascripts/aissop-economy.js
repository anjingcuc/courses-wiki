/* 《智域守望》经济与关卡存档适配；界面只通过稳定 levelId 调用。 */
(function () {
  "use strict";

  var LEGACY_LEVEL_ID = "terminal-rift";
  var ITEM_LIMIT = 9;
  var CATALOG = {
    clue: { name: "线索卡", price: 40, family: "clue", description: "为当前题提供一条不揭示答案的原理提示。" },
    "solution-1": { name: "I 级解题卡", price: 90, family: "solution", grade: "I", description: "隐藏当前题的一个错误选项。" },
    "double-core": { name: "双倍核心", price: 120, family: "doubleCore", description: "下一次实际产生普通试炼金币时，将合并奖励翻倍一次。" }
  };

  function freshBest() {
    return {
      correct: 0,
      stars: 0,
      perfect: false,
      attempts: 0,
      unassistedCorrect: 0,
      unassistedStars: 0,
      displayStars: 0,
      starBoosted: false,
      assisted: false
    };
  }

  function freshLevel() {
    return {
      best: freshBest(),
      draft: null,
      lastQuestionOrder: [],
      settledAttempts: [],
      intel: { completed: false, rewardClaimed: false, visited: [] }
    };
  }

  function validLevelId(levelId) {
    return typeof levelId === "string" && /^[a-z0-9-]+$/.test(levelId);
  }

  function getLevel(state, levelId) {
    if (!state || !validLevelId(levelId)) throw new Error("关卡标识无效");
    if (!state.levels || typeof state.levels !== "object" || Array.isArray(state.levels)) state.levels = {};
    if (!state.levels[levelId]) state.levels[levelId] = freshLevel();
    var level = state.levels[levelId];
    var defaults = freshLevel();
    if (!level.best || typeof level.best !== "object") level.best = defaults.best;
    var legacyUnassistedCorrect = level.best.unassistedCorrect === undefined;
    var legacyUnassistedStars = level.best.unassistedStars === undefined;
    var legacyAssisted = level.best.assisted === undefined;
    Object.keys(defaults.best).forEach(function (key) {
      if (level.best[key] === undefined) level.best[key] = defaults.best[key];
    });
    /* T07 及更早档案没有协助道具，既有最佳成绩属于无协助记录。 */
    if (legacyUnassistedCorrect) level.best.unassistedCorrect = level.best.correct || 0;
    if (legacyUnassistedStars) level.best.unassistedStars = level.best.stars || 0;
    if (legacyAssisted) level.best.assisted = level.best.correct > level.best.unassistedCorrect;
    if (level.draft === undefined) level.draft = null;
    if (!Array.isArray(level.lastQuestionOrder)) level.lastQuestionOrder = [];
    if (!Array.isArray(level.settledAttempts)) level.settledAttempts = [];
    if (!level.intel || typeof level.intel !== "object") level.intel = defaults.intel;
    if (typeof level.intel.completed !== "boolean") level.intel.completed = false;
    if (typeof level.intel.rewardClaimed !== "boolean") level.intel.rewardClaimed = !!level.intel.completed;
    if (!Array.isArray(level.intel.visited)) {
      level.intel.visited = Array.isArray(level.intel.visitedPages) ? level.intel.visitedPages : [];
    }
    /* 读取 T02 早期分支档案时保留字段别名，写入时统一为同一数组。 */
    level.intel.visitedPages = level.intel.visited;
    return level;
  }

  function syncLegacy(state) {
    if (!state) return state;
    var terminal = getLevel(state, LEGACY_LEVEL_ID);
    state.best = terminal.best;
    state.draft = terminal.draft;
    state.lastQuestionOrder = terminal.lastQuestionOrder;
    state.settledAttempts = terminal.settledAttempts;
    return state;
  }

  function ensureState(state) {
    if (!state) return null;
    if (!state.levels || typeof state.levels !== "object" || Array.isArray(state.levels)) state.levels = {};
    if (!state.levels[LEGACY_LEVEL_ID]) {
      var legacy = freshLevel();
      if (state.best && typeof state.best === "object") {
        legacy.best = Object.assign(freshBest(), state.best);
        if (state.best.unassistedCorrect === undefined) legacy.best.unassistedCorrect = state.best.correct || 0;
        if (state.best.unassistedStars === undefined) legacy.best.unassistedStars = state.best.stars || 0;
        if (state.best.assisted === undefined) legacy.best.assisted = legacy.best.correct > legacy.best.unassistedCorrect;
      }
      if (state.draft !== undefined) legacy.draft = state.draft;
      if (Array.isArray(state.lastQuestionOrder)) legacy.lastQuestionOrder = state.lastQuestionOrder;
      if (Array.isArray(state.settledAttempts)) legacy.settledAttempts = state.settledAttempts;
      state.levels[LEGACY_LEVEL_ID] = legacy;
    }
    if (!validLevelId(state.levelId)) state.levelId = LEGACY_LEVEL_ID;
    if (typeof state.doubleCorePending !== "boolean") state.doubleCorePending = false;
    if (!state.inventory || typeof state.inventory !== "object" || Array.isArray(state.inventory)) state.inventory = {};
    if (!Number.isInteger(state.inventory.clue) || state.inventory.clue < 0) state.inventory.clue = 0;
    if (!state.inventory.solution || typeof state.inventory.solution !== "object" || Array.isArray(state.inventory.solution)) state.inventory.solution = {};
    ["I", "II", "III"].forEach(function (grade) {
      if (!Number.isInteger(state.inventory.solution[grade]) || state.inventory.solution[grade] < 0) state.inventory.solution[grade] = 0;
    });
    if (!Number.isInteger(state.inventory.doubleCore) || state.inventory.doubleCore < 0) state.inventory.doubleCore = 0;
    Object.keys(state.levels).forEach(function (levelId) {
      if (validLevelId(levelId)) getLevel(state, levelId);
    });
    getLevel(state, state.levelId);
    return syncLegacy(state);
  }

  function visitIntel(state, levelId, pageId) {
    var intel = getLevel(state, levelId).intel;
    if (typeof pageId === "string" && pageId && intel.visited.indexOf(pageId) < 0) {
      intel.visited.push(pageId);
    }
    syncLegacy(state);
    return intel;
  }

  function completeIntel(state, levelId) {
    var intel = getLevel(state, levelId).intel;
    if (intel.rewardClaimed) {
      intel.completed = true;
      return { earned: 0, alreadyCompleted: true };
    }
    intel.completed = true;
    intel.rewardClaimed = true;
    state.coins = (state.coins || 0) + 20;
    syncLegacy(state);
    return { earned: 20, alreadyCompleted: false };
  }

  function inventoryCount(state, family) {
    ensureState(state);
    if (family === "solution") {
      return ["I", "II", "III"].reduce(function (total, grade) {
        return total + state.inventory.solution[grade];
      }, 0);
    }
    return state.inventory[family] || 0;
  }

  function purchase(state, itemId) {
    ensureState(state);
    var item = CATALOG[itemId];
    if (!item) return { ok: false, reason: "unknown-item" };
    if (inventoryCount(state, item.family) >= ITEM_LIMIT) return { ok: false, reason: "inventory-full" };
    if ((state.coins || 0) < item.price) return { ok: false, reason: "insufficient-coins" };
    state.coins -= item.price;
    if (item.family === "solution") state.inventory.solution[item.grade] += 1;
    else state.inventory[item.family] += 1;
    syncLegacy(state);
    return { ok: true, itemId: itemId, spent: item.price, coins: state.coins, count: inventoryCount(state, item.family) };
  }

  function armDoubleCore(state) {
    ensureState(state);
    if (state.doubleCorePending) return { ok: false, reason: "already-pending" };
    if (state.inventory.doubleCore <= 0) return { ok: false, reason: "no-item" };
    state.inventory.doubleCore -= 1;
    state.doubleCorePending = true;
    syncLegacy(state);
    return { ok: true, pending: true, count: state.inventory.doubleCore };
  }

  function clueText(question) {
    var hints = {
      "gui-cli": "比较操作能否被精确记录、组合并重复执行，而不是只比较界面外观。",
      "terminal-shell": "先区分负责窗口与输入输出的组件，以及负责解释命令的组件。",
      "environment-path": "核对配置的用户或系统作用范围，以及当前进程如何读取这些配置。",
      "powershell-shortcuts": "把目标操作拆成补全、翻阅历史或中断执行，再对应各自的键盘用途。",
      "agent": "关注指令、工具与上下文如何协作，而不是把不同角色混为一谈。"
    };
    return question.hint || hints[question.intelRef] || "分析题干涉及的概念、作用范围与操作顺序，再逐项核对定义。";
  }

  /* 道具效果与库存扣减只有这一份实现；draft 缺省取普通试炼草稿，裂隙传入自己的草稿复用同一逻辑（规格 §9）。 */
  function targetDraft(state, levelId, draft) {
    return draft || getLevel(state, levelId).draft;
  }

  function useClue(state, levelId, question, draft) {
    ensureState(state);
    draft = targetDraft(state, levelId, draft);
    if (!draft || !question) return { ok: false, reason: "no-draft" };
    if (!draft.clues || typeof draft.clues !== "object") draft.clues = {};
    if (draft.clues[question.id]) {
      return { ok: true, alreadyUsed: true, hint: draft.clues[question.id], count: state.inventory.clue };
    }
    if (state.inventory.clue <= 0) return { ok: false, reason: "no-item" };
    var hint = clueText(question);
    state.inventory.clue -= 1;
    draft.assisted = true;
    draft.clues[question.id] = hint;
    syncLegacy(state);
    return { ok: true, alreadyUsed: false, hint: hint, count: state.inventory.clue };
  }

  /* 规格 §8：解题卡 I 隐藏 1 个错误选项；II 隐藏 2 个；III 隐藏 2 个并定位相关情报。
     选项不足时只能隐藏实际存在且仍能保证作答的错误项——至少保留正确项与一个干扰项。
     每题最多一张解题卡（任意等级）；库存按所用等级扣减。 */
  var SOLUTION_HIDE = { I: 1, II: 2, III: 2 };

  function useSolution(state, levelId, question, draft, grade) {
    ensureState(state);
    draft = targetDraft(state, levelId, draft);
    if (!draft || !question) return { ok: false, reason: "no-draft" };
    grade = SOLUTION_HIDE[grade] ? grade : "I";
    if (!draft.hiddenOptions || typeof draft.hiddenOptions !== "object") draft.hiddenOptions = {};
    if (!draft.solutionGrade || typeof draft.solutionGrade !== "object") draft.solutionGrade = {};
    if (draft.hiddenOptions[question.id]) {
      /* FIX-8 之前的草稿只用过 I 级：补记等级，界面据此折叠状态而不让玩家再扣一张卡。 */
      if (!draft.solutionGrade[question.id]) draft.solutionGrade[question.id] = "I";
      var usedGrade = draft.solutionGrade[question.id];
      return { ok: true, alreadyUsed: true, hidden: draft.hiddenOptions[question.id], grade: usedGrade, count: state.inventory.solution[usedGrade] };
    }
    if (state.inventory.solution[grade] <= 0) return { ok: false, reason: "no-item", grade: grade };
    var order = draft.optionOrder[question.id] || question.opts.map(function (_, index) { return index; });
    var wrong = order.filter(function (index) { return index !== question.a; });
    var hideCount = Math.min(SOLUTION_HIDE[grade], Math.max(0, wrong.length - 1));
    if (!hideCount) return { ok: false, reason: "no-wrong-option", grade: grade };
    var hidden = wrong.slice(0, hideCount);
    state.inventory.solution[grade] -= 1;
    draft.assisted = true;
    draft.hiddenOptions[question.id] = hidden;
    draft.solutionGrade[question.id] = grade;
    if (hidden.indexOf(draft.answers[question.id]) >= 0) delete draft.answers[question.id];
    syncLegacy(state);
    return { ok: true, alreadyUsed: false, hidden: hidden, grade: grade, count: state.inventory.solution[grade], intelRef: grade === "III" ? question.intelRef : undefined };
  }

  /* 兼容旧调用：I 级解题卡即 useSolution 的 I 级分支。 */
  function useSolutionOne(state, levelId, question, draft) {
    return useSolution(state, levelId, question, draft, "I");
  }

  function settleTrial(state, levelId, draft, questions) {
    ensureState(state);
    var level = getLevel(state, levelId);
    if (!draft) return null;
    if (level.settledAttempts.indexOf(draft.id) >= 0) {
      return { duplicate: true, earned: 0, best: level.best, details: [] };
    }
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
    var stars = correct >= 9 ? 3 : (correct >= 7 ? 2 : 1);
    var assisted = !!draft.assisted;
    var perfect = correct === 10 && !assisted;
    var previous = level.best;
    var baseEarned = previous.attempts === 0 ? 20 + correct * 5 : Math.max(0, correct - previous.correct) * 5;
    if (previous.stars < 2 && stars >= 2) baseEarned += 30;
    if (previous.stars < 3 && stars >= 3) baseEarned += 60;
    if (perfect && !previous.perfect) baseEarned += 40;

    level.best = {
      correct: Math.max(previous.correct, correct),
      stars: Math.max(previous.stars, stars),
      perfect: previous.perfect || perfect,
      attempts: previous.attempts + 1,
      unassistedCorrect: Math.max(previous.unassistedCorrect || 0, assisted ? 0 : correct),
      unassistedStars: Math.max(previous.unassistedStars || 0, assisted ? 0 : stars),
      displayStars: Math.max(previous.displayStars || 0, previous.stars, stars, previous.starBoosted ? 3 : 0),
      starBoosted: !!previous.starBoosted,
      assisted: !!previous.assisted || assisted
    };
    var doubleApplied = !!state.doubleCorePending && baseEarned > 0;
    var earned = doubleApplied ? baseEarned * 2 : baseEarned;
    if (doubleApplied) state.doubleCorePending = false;
    state.coins = (state.coins || 0) + earned;
    level.settledAttempts.push(draft.id);
    level.draft = null;
    syncLegacy(state);
    return {
      duplicate: false,
      levelId: levelId,
      correct: correct,
      stars: stars,
      perfect: perfect,
      assisted: assisted,
      baseEarned: baseEarned,
      earned: earned,
      doubleApplied: doubleApplied,
      best: level.best,
      details: details
    };
  }

  window.ZhiyuEconomy = {
    ensureState: ensureState,
    getLevel: getLevel,
    syncLegacy: syncLegacy,
    visitIntel: visitIntel,
    completeIntel: completeIntel,
    inventoryCount: inventoryCount,
    purchase: purchase,
    armDoubleCore: armDoubleCore,
    useClue: useClue,
    useSolution: useSolution,
    useSolutionOne: useSolutionOne,
    settleTrial: settleTrial,
    catalog: CATALOG,
    itemLimit: ITEM_LIMIT,
    solutionHide: SOLUTION_HIDE
  };
}());
