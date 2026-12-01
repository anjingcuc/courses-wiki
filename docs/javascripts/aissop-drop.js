/* 《智域守望》随机掉落：公开概率、品质权重、完美覆盖、保底与待领取列表；随机状态随冒险档案持久化。 */
(function () {
  "use strict";

  var ITEM_LIMIT = 9;
  var PITY_THRESHOLD = 3;
  var GRADES = ["I", "II", "III"];
  var FAMILIES = {
    clue: { name: "线索卡", graded: false, weight: 30 },
    timeChip: { name: "延时芯片", graded: true, weight: 25 },
    solution: { name: "解题卡", graded: true, weight: 25 },
    doubleCore: { name: "双倍核心", graded: false, weight: 15 },
    starboost: { name: "加星卡", graded: false, weight: 5 }
  };
  var FAMILY_ORDER = Object.keys(FAMILIES);
  var GRADE_WEIGHTS = { I: 65, II: 27, III: 8 };
  var CHANCE = { progress: 0.6, replay: 0.2, rift: 0.6 };
  var RULE_LABELS = {
    "first-clear": "首次完成主线试炼 · 必掉一件",
    progress: "刷新历史最高原始正确率 · 60%",
    replay: "无进步重玩 · 20%",
    rift: "完成裂隙模式 · 60%",
    perfect: "完美通关 · 必掉至少 II 级分级道具",
    "not-eligible": "本次不满足掉落条件"
  };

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

  /* 与主入口和裂隙共用的可保存伪随机状态（xorshift32）；随机状态本身随冒险档案迁移。 */
  function nextRandom(state) {
    var value = (state.rngState >>> 0) || 1831565813;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    state.rngState = value >>> 0;
    return state.rngState / 4294967296;
  }

  function validFamily(family) {
    return typeof family === "string" && Object.prototype.hasOwnProperty.call(FAMILIES, family);
  }

  function validGrade(family, grade) {
    if (!FAMILIES[family].graded) return grade === null || grade === undefined;
    return GRADES.indexOf(grade) >= 0;
  }

  function validPending(entry) {
    return !!entry && typeof entry === "object" && !Array.isArray(entry) &&
      typeof entry.id === "string" && !!entry.id &&
      validFamily(entry.family) && validGrade(entry.family, entry.grade === undefined ? null : entry.grade) &&
      typeof entry.attemptId === "string" && !!entry.attemptId &&
      typeof entry.source === "string" && !!entry.source;
  }

  function ensureState(state) {
    if (!state) return state;
    if (!Number.isInteger(state.dropMisses) || state.dropMisses < 0) state.dropMisses = 0;
    if (!Array.isArray(state.pendingDrops)) state.pendingDrops = [];
    state.pendingDrops = state.pendingDrops.filter(validPending);
    return state;
  }

  function familyCount(state, family) {
    var inventory = state.inventory || {};
    if (FAMILIES[family].graded) {
      var grades = inventory[family] || {};
      return GRADES.reduce(function (total, grade) { return total + (grades[grade] || 0); }, 0);
    }
    return inventory[family] || 0;
  }

  function addToInventory(state, family, grade) {
    if (FAMILIES[family].graded) {
      if (!state.inventory[family] || typeof state.inventory[family] !== "object") state.inventory[family] = {};
      state.inventory[family][grade] = (state.inventory[family][grade] || 0) + 1;
    } else {
      state.inventory[family] = (state.inventory[family] || 0) + 1;
    }
  }

  function itemName(family, grade) {
    return FAMILIES[family].graded ? grade + " 级" + FAMILIES[family].name : FAMILIES[family].name;
  }

  function rollFamily(state, candidates) {
    var list = candidates || FAMILY_ORDER;
    var total = list.reduce(function (sum, family) { return sum + FAMILIES[family].weight; }, 0);
    var roll = nextRandom(state) * total;
    var cumulative = 0;
    var chosen = list[list.length - 1];
    list.some(function (family) {
      cumulative += FAMILIES[family].weight;
      if (roll < cumulative) {
        chosen = family;
        return true;
      }
      return false;
    });
    return chosen;
  }

  function rollGrade(state, weights) {
    var table = weights || GRADE_WEIGHTS;
    var total = GRADES.reduce(function (sum, grade) { return sum + (table[grade] || 0); }, 0);
    var roll = nextRandom(state) * total;
    var cumulative = 0;
    var chosen = GRADES[GRADES.length - 1];
    GRADES.some(function (grade) {
      cumulative += table[grade] || 0;
      if (roll < cumulative) {
        chosen = grade;
        return true;
      }
      return false;
    });
    return chosen;
  }

  function pushPending(state, item, context, source) {
    var entry = {
      id: "pending-" + context.attemptId,
      family: item.family,
      grade: item.grade,
      name: itemName(item.family, item.grade),
      source: source,
      attemptId: context.attemptId,
      at: Date.now()
    };
    state.pendingDrops.push(entry);
    return entry;
  }

  /* 把已选定的道具放进库存；品类已满时返回 false，由调用方决定重抽或待领取。 */
  function place(state, family, grade) {
    if (familyCount(state, family) >= ITEM_LIMIT) return false;
    addToInventory(state, family, grade);
    return true;
  }

  function settlement(dropEligible, rule, drop, status) {
    return { dropEligible: dropEligible, dropRule: rule, drop: drop, dropStatus: status };
  }

  /* 把抽定的道具落位：有空间入库存；品类已满先按规则重抽，无法重抽时原结果进入持久待领取列表。
     pity=false 用于异常信号等独立奖励：它们不走试炼保底，也不重置计数。 */
  function finish(state, context, rule, family, grade, pity) {
    var drop = { family: family, grade: FAMILIES[family].graded ? grade : null, name: itemName(family, grade) };
    if (place(state, family, grade)) {
      if (pity !== false) state.dropMisses = 0;
      return settlement(true, rule, drop, "inventory");
    }
    var outcome = reroll(state, rule, family, pity);
    if (outcome) return outcome;
    /* 绝不转换金币，也不丢弃首通或完美必掉：待领取实物同样重置保底计数。 */
    pushPending(state, drop, context, rule);
    if (pity !== false) state.dropMisses = 0;
    return settlement(true, rule, drop, "pending");
  }

  function reroll(state, rule, family, pity) {
    var candidates = FAMILY_ORDER.filter(function (candidate) {
      return candidate !== family && familyCount(state, candidate) < ITEM_LIMIT;
    });
    if (!candidates.length) return null;
    var next = rollFamily(state, candidates);
    var nextGrade = FAMILIES[next].graded ? rollGrade(state) : null;
    if (!place(state, next, nextGrade)) return null;
    if (pity !== false) state.dropMisses = 0;
    return settlement(true, rule, { family: next, grade: nextGrade, name: itemName(next, nextGrade), redrawn: true }, "inventory");
  }

  /* 统一掉落入口：普通试炼经经济结算接缝调用，裂隙经 T04 预留的 resolveDrop 接缝调用。 */
  function resolveDrop(context) {
    var state = context.state;
    ensureState(state);
    var attemptId = context.attemptId || (context.draft && context.draft.id);
    var scoped = Object.assign({}, context, { attemptId: attemptId });
    if (context.mode === "rift") {
      if (!context.completed) return settlement(false, "not-eligible", null, "not-eligible");
      return resolveChance(scoped, "rift", CHANCE.rift);
    }
    var level = window.ZhiyuCampaign.get(context.levelId);
    var mainline = level.kind !== "side";
    if (context.perfect) return resolvePerfect(scoped);
    if (mainline && context.firstClear) {
      return grantRandom(scoped, "first-clear");
    }
    if (context.improved) return resolveChance(scoped, "progress", CHANCE.progress);
    return resolveChance(scoped, "replay", CHANCE.replay);
  }

  function grantRandom(context, rule) {
    var state = context.state;
    var family = rollFamily(state);
    var grade = FAMILIES[family].graded ? rollGrade(state) : null;
    return finish(state, context, rule, family, grade);
  }

  function resolveChance(context, rule, chance) {
    var state = context.state;
    var mustDrop = state.dropMisses >= PITY_THRESHOLD;
    if (!mustDrop && !(nextRandom(state) < chance)) {
      state.dropMisses += 1;
      return settlement(true, rule, null, "none");
    }
    var outcome = grantRandom(context, rule);
    outcome.pityTriggered = mustDrop;
    return outcome;
  }

  function resolvePerfect(context) {
    var state = context.state;
    var family = nextRandom(state) < 0.5 ? "solution" : "timeChip";
    var grade = rollGrade(state, { II: GRADE_WEIGHTS.II, III: GRADE_WEIGHTS.III });
    var drop = { family: family, grade: grade, name: itemName(family, grade) };
    if (place(state, family, grade)) {
      state.dropMisses = 0;
      return settlement(true, "perfect", drop, "inventory");
    }
    /* 完美只在两种分级道具之间重抽，绝不降级为固定效果道具。 */
    var other = family === "solution" ? "timeChip" : "solution";
    if (familyCount(state, other) < ITEM_LIMIT) {
      addToInventory(state, other, grade);
      state.dropMisses = 0;
      return settlement(true, "perfect", { family: other, grade: grade, name: itemName(other, grade), redrawn: true }, "inventory");
    }
    pushPending(state, drop, context, "perfect");
    state.dropMisses = 0;
    return settlement(true, "perfect", drop, "pending");
  }

  function claimPending(state, id) {
    ensureState(state);
    var index = state.pendingDrops.findIndex(function (entry) { return entry.id === id; });
    if (index < 0) return { ok: false, reason: "not-found" };
    var entry = state.pendingDrops[index];
    if (familyCount(state, entry.family) >= ITEM_LIMIT) return { ok: false, reason: "inventory-full", entry: entry };
    state.pendingDrops.splice(index, 1);
    addToInventory(state, entry.family, entry.grade);
    return { ok: true, entry: entry, count: familyCount(state, entry.family) };
  }

  function validateArchive(value) {
    function require(condition, message) {
      if (!condition) throw new Error(message || "掉落档案无效，未修改当前进度。");
    }
    if (!value || typeof value !== "object") return value;
    if (value.dropMisses !== undefined) {
      require(Number.isInteger(value.dropMisses) && value.dropMisses >= 0, "掉落保底计数无效，未修改当前进度。");
    }
    if (value.pendingDrops !== undefined) {
      require(Array.isArray(value.pendingDrops), "待领取列表无效，未修改当前进度。");
      require(value.pendingDrops.every(validPending), "待领取道具无效，未修改当前进度。");
      require(new Set(value.pendingDrops.map(function (entry) { return entry.id; })).size === value.pendingDrops.length, "待领取道具重复，未修改当前进度。");
    }
    return value;
  }

  function outcomeText(result) {
    if (result.dropStatus === "inventory") return "掉落：" + result.drop.name + " · 已入库存" + (result.drop.redrawn ? "（原品类已满，已重抽）" : "");
    if (result.dropStatus === "pending") return "掉落：" + result.drop.name + " · 对应品类已满，进入待领取列表";
    if (result.dropStatus === "none") return "本次未掉落道具";
    return "本次不生成道具";
  }

  function buildResultPanel(result, state) {
    var panel = element("div", "zg-drop-result");
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", "道具掉落");
    panel.appendChild(element("span", "zg-drop-rule", "掉落判定：" + (RULE_LABELS[result.dropRule] || RULE_LABELS["not-eligible"])));
    panel.appendChild(element("span", "zg-drop-outcome is-" + (result.dropStatus || "not-eligible"), outcomeText(result)));
    if (result.pityTriggered) panel.appendChild(element("span", "zg-drop-pity-badge", "保底必掉已触发"));
    if (result.dropStatus !== "not-eligible") {
      panel.appendChild(element("span", "zg-drop-pity", "保底进度：连续 " + (state ? state.dropMisses : 0) + " / " + PITY_THRESHOLD + " 次未掉落"));
    }
    return panel;
  }

  function appendResult(container, result, state) {
    var panel = buildResultPanel(result, state);
    container.appendChild(panel);
    return panel;
  }

  function rulesList() {
    var details = document.createElement("details");
    details.className = "zg-drop-rules";
    var summary = document.createElement("summary");
    summary.textContent = "掉落规则与公开概率";
    details.appendChild(summary);
    var list = element("ul");
    [
      "首次完成主线试炼必掉一件；支线首通按「刷新最高原始正确率」判定。",
      "刷新历史最高原始正确率 60%；无进步重玩 20%；完成裂隙模式 60%。",
      "完美通关覆盖普通判定：必掉至少 II 级的解题卡或延时芯片，两者等概率，II／III 按 27:8。",
      "普通类型权重：线索卡 30%、延时芯片 25%、解题卡 25%、双倍核心 15%、加星卡 5%。",
      "分级道具品质：I 级 65%、II 级 27%、III 级 8%。",
      "连续 3 次符合掉落条件却未掉落后，下一次必掉；每次试炼最多掉落一件。",
      "品类库存已满时按剩余权重重抽其他未满品类；全满时进入待领取列表，不转换金币。"
    ].forEach(function (line) { list.appendChild(element("li", "", line)); });
    details.appendChild(list);
    return details;
  }

  function appendShop(screen, game) {
    ensureState(game.state);
    var panel = element("section", "zg-drop-pending");
    panel.setAttribute("aria-label", "待领取列表");
    panel.appendChild(element("h3", "", "待领取列表"));
    panel.appendChild(element("p", "zg-drop-pity-status", "掉落保底：连续 " + game.state.dropMisses + " / " + PITY_THRESHOLD + " 次未掉落"));
    if (!game.state.pendingDrops.length) {
      panel.appendChild(element("p", "zg-drop-pending-empty", "暂无待领取道具。"));
    }
    game.state.pendingDrops.forEach(function (entry) {
      var row = element("div", "zg-drop-pending-row");
      row.setAttribute("data-pending-id", entry.id);
      row.appendChild(element("span", "zg-drop-pending-name", entry.name || itemName(entry.family, entry.grade)));
      var space = ITEM_LIMIT - familyCount(game.state, entry.family);
      var claim = button(space > 0 ? "领取 " + (entry.name || itemName(entry.family, entry.grade)) : "库存已满，需先腾出空间", "zg-primary", function () {
        var outcome = claimPending(game.state, entry.id);
        if (!outcome.ok) return;
        game.save();
        game.showShop();
      });
      claim.disabled = space <= 0;
      if (space <= 0) claim.title = FAMILIES[entry.family].name + "已持有 " + ITEM_LIMIT + " 件，使用一件后才能领取。";
      row.appendChild(claim);
      panel.appendChild(row);
    });
    panel.appendChild(rulesList());
    screen.appendChild(panel);
  }

  function appendArchive(panel, state) {
    if (!state) return;
    ensureState(state);
    panel.appendChild(element("p", "zg-drop-archive", "掉落保底：连续 " + state.dropMisses + " / " + PITY_THRESHOLD + " 次未掉落 · 待领取 " + state.pendingDrops.length + " 件"));
  }

  /* 供异常信号等奖励来源复用：按普通类型与等级表抽定一件并经同一库存/重抽/待领取规则落位。 */
  function grantItem(state, item, context) {
    ensureState(state);
    var chosen = item || {};
    if (!validFamily(chosen.family)) {
      var rolled = rollFamily(state);
      chosen = { family: rolled, grade: FAMILIES[rolled].graded ? rollGrade(state) : null };
    }
    var scoped = { attemptId: chosen.attemptId || (context && context.attemptId) || "grant-" + Date.now().toString(36) };
    return finish(state, scoped, chosen.source || "grant", chosen.family, chosen.grade === undefined ? null : chosen.grade, false);
  }

  function install(Game) {
    var settleTrial = window.ZhiyuEconomy.settleTrial;
    window.ZhiyuEconomy.settleTrial = function (state, levelId, draft, questions) {
      var previous = { correct: 0, attempts: 0 };
      if (state && draft) {
        var best = window.ZhiyuEconomy.getLevel(state, levelId).best;
        previous = { correct: best.correct || 0, attempts: best.attempts || 0 };
      }
      var result = settleTrial.apply(this, arguments);
      if (result && !result.duplicate && result.dropStatus === undefined) {
        var settlement = resolveDrop({
          state: state,
          levelId: levelId,
          attemptId: draft.id,
          mode: "trial",
          completed: true,
          perfect: result.perfect,
          firstClear: previous.attempts === 0,
          improved: result.correct > previous.correct
        });
        Object.keys(settlement).forEach(function (key) { result[key] = settlement[key]; });
      }
      return result;
    };

    if (window.ZhiyuRift) {
      window.ZhiyuRift.resolveDrop = function (context) {
        return resolveDrop({
          state: context.state,
          levelId: context.levelId,
          attemptId: context.draft && context.draft.id,
          mode: "rift",
          completed: !!context.completed,
          reason: context.reason
        });
      };
    }

    var renderResult = Game.prototype.renderResult;
    Game.prototype.renderResult = function () {
      var result = renderResult.apply(this, arguments);
      var screen = this.screen.querySelector(".zg-result");
      var summary = screen && screen.querySelector(".zg-result-summary");
      if (summary && this.lastResult) {
        summary.parentNode.insertBefore(buildResultPanel(this.lastResult, this.state), summary.nextSibling);
      }
      return result;
    };
    var showShop = Game.prototype.showShop;
    Game.prototype.showShop = function () {
      var result = showShop.apply(this, arguments);
      appendShop(this.screen.querySelector(".zg-shop"), this);
      return result;
    };
    var showArchive = Game.prototype.showArchive;
    Game.prototype.showArchive = function () {
      var result = showArchive.apply(this, arguments);
      appendArchive(this.screen.querySelector(".zg-archive-panel"), this.state);
      return result;
    };
  }

  window.ZhiyuDrop = {
    install: install,
    ensureState: ensureState,
    validateArchive: validateArchive,
    resolveDrop: resolveDrop,
    grantItem: grantItem,
    claimPending: claimPending,
    familyCount: familyCount,
    appendResult: appendResult,
    families: FAMILIES,
    gradeWeights: GRADE_WEIGHTS,
    chance: CHANCE,
    itemLimit: ITEM_LIMIT,
    pityThreshold: PITY_THRESHOLD
  };
}());
