/* 《智域守望》道具补星：展示星级、原始成绩、无协助记录与徽记分轴保存。 */
(function () {
  "use strict";

  var WARNING = "消耗 1 张加星卡，仅把本关地图展示补为 3 星；原始成绩与无协助记录不变，不触发完美通关或纯净协议。以后取得真实原始 3 星仍正常记录进步与金币，已消耗的加星卡不返还。";

  /* 补给站仍由既有经济模块结算；本模块只登记自己的固定价格商品。 */
  window.ZhiyuEconomy.catalog.starboost = {
    name: "加星卡",
    price: 200,
    family: "starboost",
    description: "仅将最高原始 2 星关卡的地图展示补为 3 星；每关限一次，不改写原始成绩。"
  };

  function normalizeBest(best) {
    if (!best) return best;
    if (typeof best.starBoosted !== "boolean") best.starBoosted = false;
    if (typeof best.assisted !== "boolean") {
      best.assisted = (best.correct || 0) > (best.unassistedCorrect || 0);
    }
    best.displayStars = Math.max(best.stars || 0, best.starBoosted ? 3 : 0);
    return best;
  }

  function ensureState(state) {
    if (!state) return state;
    if (!state.inventory || typeof state.inventory !== "object" || Array.isArray(state.inventory)) {
      state.inventory = {};
    }
    if (!Number.isInteger(state.inventory.starboost) || state.inventory.starboost < 0) {
      state.inventory.starboost = 0;
    }
    if (state.levels && typeof state.levels === "object" && !Array.isArray(state.levels)) {
      Object.keys(state.levels).forEach(function (levelId) {
        if (state.levels[levelId] && state.levels[levelId].best) {
          normalizeBest(state.levels[levelId].best);
        }
      });
    }
    normalizeBest(state.best);
    return state;
  }

  function displayStars(best) {
    if (!best) return 0;
    return Math.max(best.stars || 0, best.starBoosted ? 3 : 0);
  }

  function eligibility(state, levelId) {
    ensureState(state);
    var best = window.ZhiyuEconomy.getLevel(state, levelId).best;
    normalizeBest(best);
    if (best.starBoosted) return { ok: false, reason: "already-boosted", message: "本关已完成道具补星，每关最多一次。" };
    if (best.stars === 3) return { ok: false, reason: "already-original-three", message: "本关已取得原始 3 星，无需使用加星卡。" };
    if (best.stars !== 2) return { ok: false, reason: "requires-original-two", message: "只有最高原始成绩为 2 星的关卡才能补星。" };
    if (state.inventory.starboost <= 0) return { ok: false, reason: "no-item", message: "没有可用的加星卡，可在补给站以 200 金币购买。" };
    return { ok: true, reason: "eligible", message: WARNING };
  }

  function useCard(state, levelId) {
    var allowed = eligibility(state, levelId);
    if (!allowed.ok) return allowed;
    var best = window.ZhiyuEconomy.getLevel(state, levelId).best;
    state.inventory.starboost -= 1;
    best.starBoosted = true;
    best.displayStars = 3;
    window.ZhiyuEconomy.syncLegacy(state);
    return {
      ok: true,
      levelId: levelId,
      originalStars: best.stars,
      displayStars: best.displayStars,
      starBoosted: best.starBoosted,
      count: state.inventory.starboost
    };
  }

  function validateBest(best) {
    function require(condition) {
      if (!condition) throw new Error("档案的原始、展示或补星状态不一致，未修改当前进度。");
    }
    if (best.unassistedCorrect !== undefined) {
      require(Number.isInteger(best.unassistedCorrect) && best.unassistedCorrect >= 0 && best.unassistedCorrect <= 10);
    }
    if (best.unassistedStars !== undefined) {
      require(Number.isInteger(best.unassistedStars) && best.unassistedStars >= 0 && best.unassistedStars <= 3);
    }
    if (best.assisted !== undefined) require(typeof best.assisted === "boolean");
    if (best.starBoosted !== undefined) require(typeof best.starBoosted === "boolean");
    if (best.displayStars !== undefined) {
      require(Number.isInteger(best.displayStars) && best.displayStars >= 0 && best.displayStars <= 3);
    }
    if (best.starBoosted) require(best.stars === 2 || best.stars === 3);
    if (best.displayStars !== undefined) {
      require(best.displayStars === Math.max(best.stars, best.starBoosted ? 3 : 0));
    }
  }

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function starText(count) {
    return "★".repeat(count) + "☆".repeat(3 - count);
  }

  function statusPanel(best) {
    normalizeBest(best);
    var panel = element("div", "zg-starboost-status");
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", "双重星级记录");
    panel.appendChild(element("p", "zg-starboost-display", "地图展示：" + best.displayStars + " 星"));
    panel.appendChild(element("p", "zg-starboost-unassisted", "最高无协助：" + best.unassistedCorrect + " / 10 · 无协助 " + best.unassistedStars + " 星"));
    panel.appendChild(element("p", "zg-starboost-boost-state", "道具补星：" + (best.starBoosted ? "已使用" : "未使用")));
    panel.appendChild(element("p", "zg-starboost-perfect-state", "完美通关：" + (best.perfect ? "已获得" : "未获得")));
    panel.appendChild(element("p", "zg-starboost-assisted-state", "协助通关记录：" + (best.assisted ? "有" : "无")));
    return panel;
  }

  function appendDetails(container, best) {
    if (!best || !best.attempts) return;
    container.appendChild(statusPanel(best));
    container.appendChild(element("p", "zg-starboost-rule", "加星卡仅限最高原始 2 星且尚未补星的关卡；每关一次，使用前会再次说明且不返还。"));
  }

  function appendArchive(container, best) {
    if (!best || !best.attempts) return;
    container.appendChild(statusPanel(best));
  }

  function appendNode(container, best) {
    if (!best || !best.attempts) return;
    normalizeBest(best);
    var record = element("span", "zg-starboost-node-record");
    record.appendChild(element("span", "zg-starboost-node-stars", "展示 " + starText(best.displayStars) + " · 原始 " + starText(best.stars)));
    if (best.starBoosted || best.perfect || best.assisted) {
      var badges = element("span", "zg-starboost-node-badges");
      if (best.starBoosted) badges.appendChild(element("span", "zg-starboost-badge", "道具补星"));
      if (best.perfect) badges.appendChild(element("span", "zg-starboost-perfect", "完美通关"));
      if (best.assisted) badges.appendChild(element("span", "zg-starboost-assisted", "协助记录"));
      record.appendChild(badges);
    }
    container.appendChild(record);
  }

  function appendResult(container, result) {
    var best = normalizeBest(result.best);
    container.appendChild(element("span", "zg-starboost-result-display", "地图展示星级：" + best.displayStars + " 星"));
    container.appendChild(element("span", "zg-starboost-result-unassisted", "最高无协助：" + best.unassistedCorrect + " / 10 · 无协助 " + best.unassistedStars + " 星"));
    container.appendChild(element("span", "zg-starboost-result-perfect", "完美徽记：" + (best.perfect ? "已获得" : "未获得")));
    if (best.starBoosted) container.appendChild(element("span", "zg-starboost-badge", "道具补星"));
    if (best.assisted) container.appendChild(element("span", "zg-starboost-result-assisted", "历史含协助通关"));
  }

  window.ZhiyuStarboost = {
    warning: WARNING,
    ensureState: ensureState,
    normalizeBest: normalizeBest,
    displayStars: displayStars,
    eligibility: eligibility,
    useCard: useCard,
    validateBest: validateBest,
    appendDetails: appendDetails,
    appendArchive: appendArchive,
    appendNode: appendNode,
    appendResult: appendResult
  };
}());
