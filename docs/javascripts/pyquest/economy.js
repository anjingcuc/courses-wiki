/* ============================================================
 * economy.js — PyQuestEconomy：结算规则（GDD §8 / §10 的「何时发、发多少」）
 *
 * 金币只经 PyQuestCore.grantCoins / spendCoins 出入；本模块只负责规则，
 * 不含集市（#53 在 economy.js 之上另建 shop.js / economy.css）。
 *
 * ------------------------------------------------------------
 * 公开接口（#49 旅程 / #51 实验室 / #53 集市 / #55 掉落 / #56 成就 都只依赖这些）
 * ------------------------------------------------------------
 * PyQuestEconomy.RULES —— 数值常量：{ firstAttempt: 20, perCorrect: 5,
 *   twoStar: 30, threeStar: 60, perfect: 40, journey: 20, labScene: 50 }
 *
 * PyQuestEconomy.starsFor(correct, total) → 0|1|2|3
 *   没有题（total ≤ 0）0 星；完成即 1 星；答对 ≥ ceil(0.7·n) 2 星；≥ ceil(0.9·n) 3 星。
 *   阈值用整数分子 / 10 取整，避免 0.7×10 = 7.000…001 被 ceil 成 8。
 *
 * PyQuestEconomy.settleTrial(state, levelId, { correct, total, assisted }) → 结果对象
 *   写 levels[levelId].trial.best（GDD §13）并**只调用一次** grantCoins：
 *     基础：首次试炼（之前 attempts === 0）20 + 5×答对；重打只发进步 —— (答对 − 之前最佳答对)×5 的正差
 *     里程碑（首通与重打都发，与「更新前的最佳」比较，首次达成即发）：
 *       首达 ≥2★ +30；首达 ≥3★ +60（1★ 直跳 3★ 两档都发）；首次完美通关 +40
 *       星级奖金按 stars 算，协助通关照发；完美奖金只给无协助满分
 *     state.doubleArmed 为真：整次所得 ×2，随后清掉标记（卡在结算时消耗）
 *   best 的语义是「最佳一次」：按 (星级, 答对, 无协助) 字典序比较，更好的那次替换
 *   correct/total/stars/perfect/assisted；unassistedStars 单调取最大；displayStars 重算。
 *   attempts 总是 +1；state.levelId = levelId。返回：
 *     { levelId, correct, total, stars, perfect, assisted, displayStars, unassistedStars,
 *       attempts, firstAttempt, improved(本次替换了最佳), coins(实发), doubled,
 *       breakdown: { firstAttempt, improvement, twoStar, threeStar, perfect }（未发生的项为 0） }
 *
 * PyQuestEconomy.grantJourney(state, levelId) → 实发金币
 *   课程旅程首次完成 +20，由 levels[levelId].journey.rewarded 守门（只发一次）。
 * PyQuestEconomy.grantLabScene(state, labId, sceneId) → 实发金币
 *   实验室任务首次完成 +50，由 labs[labId].rewarded 列表守门（每场景一次）。
 *   只对 labs 状态模块（#51）已注册、且 scenes[sceneId].done === true 的场景发放，否则返回 0 不改档
 *   （模块的 validateArchive 会拒绝「未知实验室 / 未知场景 / 未完成却发奖」）。#51 自己的
 *   PyQuestLabs.completeScene 已内置同样的 +50；这个助手留给其他调用方复用同一规则。
 *
 * 两个 grant* 都先 ensureArchiveShape 再写字段；没有档案对象时返回 0。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  if (!Core) { console.error("[pyquest] core.js 未加载"); return; }

  var RULES = { firstAttempt: 20, perCorrect: 5, twoStar: 30, threeStar: 60, perfect: 40, journey: 20, labScene: 50 };

  function clampCount(value, max) {
    var n = Math.floor(Number(value));
    if (!(n >= 0)) return 0;
    return Math.min(n, max);
  }

  function starsFor(correct, total) {
    var n = clampCount(total, 1e9);
    if (n === 0) return 0;
    var c = clampCount(correct, n);
    if (c >= Math.ceil((n * 9) / 10)) return 3;
    if (c >= Math.ceil((n * 7) / 10)) return 2;
    return 1;
  }

  function isPerfect(correct, total, assisted) {
    return total > 0 && correct === total && !assisted;
  }

  // 字典序比较一次成绩的「好」：星级 > 答对 > 未使用协助
  function rankOf(stars, correct, assisted) {
    return stars * 1e6 + correct * 1e3 + (assisted ? 0 : 1);
  }

  function settleTrial(state, levelId, attempt) {
    if (!state || typeof state !== "object") throw new TypeError("settleTrial 需要冒险档案");
    if (typeof levelId !== "string" || !levelId) throw new TypeError("settleTrial 需要关卡 id");
    Core.ensureArchiveShape(state);
    var entry = state.levels[levelId];
    if (!entry || !entry.trial) throw new RangeError("settleTrial：未知关卡 " + levelId);
    var best = entry.trial.best;
    var opts = attempt || {};
    var total = clampCount(opts.total, 1e9);
    var correct = clampCount(opts.correct, total);
    var assisted = !!opts.assisted;
    var stars = starsFor(correct, total);
    var perfect = isPerfect(correct, total, assisted);

    var firstAttempt = !(best.attempts > 0);
    var breakdown = { firstAttempt: 0, improvement: 0, twoStar: 0, threeStar: 0, perfect: 0 };
    // 基础：首通 20 + 5×答对；重打只发进步差
    if (firstAttempt) breakdown.firstAttempt = RULES.firstAttempt + RULES.perCorrect * correct;
    else breakdown.improvement = Math.max(0, correct - (Number(best.correct) || 0)) * RULES.perCorrect;
    // 里程碑奖金：每次结算都与「更新前的最佳」比较，首次达成就发——首通与重打一视同仁，
    // 否则首战就拿 3★ 完美的学生永远拿不到 +60/+40，反而比先考差再进步的学生挣得少。
    // 2★ / 3★ 按星级算（协助通关照发）；完美奖金只给无协助的满分（perfect 本身已排除 assisted）。
    if (stars >= 2 && best.stars < 2) breakdown.twoStar = RULES.twoStar;
    if (stars >= 3 && best.stars < 3) breakdown.threeStar = RULES.threeStar;
    if (perfect && !best.perfect) breakdown.perfect = RULES.perfect;
    var earn = breakdown.firstAttempt + breakdown.improvement + breakdown.twoStar + breakdown.threeStar + breakdown.perfect;

    var improved = rankOf(stars, correct, assisted) > rankOf(best.stars, best.correct, best.assisted);
    best.attempts = (Number(best.attempts) || 0) + 1;
    if (improved) {
      // 本次成为新的最佳：成绩字段整体换成这一次的（assisted 跟着 perfect 一起走，校验才一致）
      best.correct = correct;
      best.total = total;
      best.stars = stars;
      best.perfect = perfect;
      best.assisted = assisted;
    }
    best.unassistedStars = Math.max(Number(best.unassistedStars) || 0, assisted ? 0 : stars);
    best.displayStars = best.starBoosted ? 3 : best.stars;
    state.levelId = levelId;

    var doubled = false;
    if (state.doubleArmed) {
      doubled = true;
      earn *= 2;
      state.doubleArmed = false;
    }
    var coins = 0;
    if (earn > 0) coins = Core.grantCoins(state, earn);
    else Core.saveArchive(state); // 金币没变，但 attempts / best 变了：仍要落盘

    return {
      levelId: levelId,
      correct: correct,
      total: total,
      stars: stars,
      perfect: perfect,
      assisted: assisted,
      displayStars: best.displayStars,
      unassistedStars: best.unassistedStars,
      attempts: best.attempts,
      firstAttempt: firstAttempt,
      improved: improved,
      coins: coins,
      doubled: doubled,
      breakdown: breakdown,
    };
  }

  function grantJourney(state, levelId) {
    if (!state || typeof state !== "object") return 0;
    Core.ensureArchiveShape(state);
    var entry = state.levels[levelId];
    if (!entry || !entry.journey || entry.journey.rewarded) return 0;
    entry.journey.rewarded = true;
    return Core.grantCoins(state, RULES.journey);
  }

  function grantLabScene(state, labId, sceneId) {
    if (!state || typeof state !== "object") return 0;
    if (typeof labId !== "string" || !labId || typeof sceneId !== "string" || !sceneId) return 0;
    Core.ensureArchiveShape(state); // labs 状态模块（#51）在这里把已注册实验室 / 场景补齐
    var lab = state.labs[labId];
    if (!lab || typeof lab !== "object") return 0; // 未注册的实验室：不发（否则档案校验会判「未知实验室」）
    var record = lab.scenes && lab.scenes[sceneId];
    if (!record || record.done !== true) return 0; // 模块校验要求场景已完成才允许记入 rewarded
    if (!Array.isArray(lab.rewarded)) lab.rewarded = [];
    if (lab.rewarded.indexOf(sceneId) >= 0) return 0;
    lab.rewarded.push(sceneId);
    return Core.grantCoins(state, RULES.labScene);
  }

  window.PyQuestEconomy = {
    RULES: RULES,
    starsFor: starsFor,
    settleTrial: settleTrial,
    grantJourney: grantJourney,
    grantLabScene: grantLabScene,
  };
})();
