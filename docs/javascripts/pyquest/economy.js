/* ============================================================
 * economy.js — PyQuestEconomy：结算规则（GDD §8）+ 道具目录与买卖（GDD §10 / §13）
 *
 * 金币只经 PyQuestCore.grantCoins / spendCoins 出入；本模块只负责规则与道具目录，
 * 集市界面在 shop.js（只消费这里公开的东西）。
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
 *     state.doubleArmed 为真：整次所得 ×2，随后清掉标记（卡在「装备」时已消耗，这里只清标记）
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
 *   两个 grant* 都先 ensureArchiveShape 再写字段；没有档案对象时返回 0。
 *
 * ------------------------------------------------------------
 * 道具目录（GDD §10，#53）—— CATALOG 是全部八类道具的唯一来源
 * ------------------------------------------------------------
 * PyQuestEconomy.CATALOG —— 数组，每项 { id, name, price, cap, summary, effectNote, assisted?, available, skin? }
 *   solve-card 解题卡 90/9（assisted:true，使用即记协助通关）· star-boost 加星卡 200/9 ·
 *   double-coin 双倍金币卡 120/9 · hourglass 时间沙漏 60/9 · shield 护盾 70/9 ·
 *   scroll 知识卷轴 40/9 · compass 迷雾罗盘 80/9 · skin-<key> 皮肤（PyQuestArt.skinKeys 去掉 default，
 *   价格见 SKIN_PRICES，各 1）。available:false 的留在货架「即将开放」：#55 已把 hourglass / shield 翻开
 *   （效果在 rift.js），#58 把 compass 翻成 available:true 即可开卖（效果在荣耀殿堂实现）。
 *   皮肤条目在首次读取时才组装：art.js 排在本文件之后加载，模块执行时 PyQuestArt 还不存在。
 * PyQuestEconomy.itemById(id) → 目录项或 null      PyQuestEconomy.skinKeyOf(itemOrId) → 皮肤键或 ""
 * PyQuestEconomy.countOf(state, id) → 持有数（皮肤按 skins 数组计 0/1）
 * PyQuestEconomy.canBuy(state, id) → { ok, reason, message }
 *   reason ∈ "" | "unknown" | "unavailable" | "full" | "coins"；message 是给玩家看的中文说明
 * PyQuestEconomy.buy(state, id) → { ok, reason, message, coins?, owned? }
 *   金币经 PyQuestCore.spendCoins 扣除 → inventory[id]++（皮肤：skins.push(key)）→ saveArchive；
 *   余额不足 / 已满 / 未开卖 一律不改档。任何失败都不回滚金币以外的东西（扣款成功后不会再失败）。
 * PyQuestEconomy.addItem(state, id, n) → 实际加入数（#55 掉落用：受上限约束、不折算、落盘）
 * PyQuestEconomy.consume(state, id, n=1) → boolean（库存不足不改档返回 false；不产生负数；落盘）
 * PyQuestEconomy.armDouble(state) → { ok, reason, message } 双倍金币卡「装备」：
 *   消耗一张 double-coin 并置 state.doubleArmed = true（下次试炼结算 ×2；已装备时拒绝）
 * PyQuestEconomy.wearSkin(state, key) → boolean（key ∈ skins 才生效；写 activeSkin 并落盘）
 * PyQuestEconomy.applyStarBoost(state, levelId) → { ok, reason, message } 道具补星（GDD §9）：
 *   只对原始成绩恰好 2 星且未补过的关卡生效，消耗一张 star-boost，
 *   best.starBoosted = true; best.displayStars = 3；stars / perfect / unassistedStars 一律不动；每关一次
 *
 * 状态模块 'economy'：validateArchive 拒绝 未知道具 id / 负数或非整数数量 / 超过上限 /
 *   皮肤 id 出现在 inventory（皮肤只记在 skins）/ 皮肤列表重复或含未知键。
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
  function isUint(value) {
    return typeof value === "number" && isFinite(value) && value >= 0 && Math.floor(value) === value;
  }
  function invalid(message) { return new Core.ValidationError("档案损坏：" + message); }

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

  /* ============================================================
   * 道具目录（GDD §10）
   * ============================================================ */

  // 七种消耗品；available:false 的留在货架，由 #58 翻开（compass）
  var ITEM_DEFS = [
    { id: "solve-card", name: "解题卡", price: 90, cap: 9, assisted: true, available: true,
      summary: "试炼中排除当前题的两个错误选项",
      effectNote: "在试炼题旁点「用解题卡」，每题限一次；使用后本次试炼记为协助通关，不计完美通关。" },
    { id: "star-boost", name: "加星卡", price: 200, cap: 9, available: true,
      summary: "把原始 2 星关卡的地图星级补到 3 星",
      effectNote: "在原始成绩恰好 2 星的关卡面板里使用，每关限一次；只改地图显示，原始成绩与完美记录不变。" },
    { id: "double-coin", name: "双倍金币卡", price: 120, cap: 9, available: true,
      summary: "下一次试炼结算的金币 ×2",
      effectNote: "在集市「装备」后消耗一张，下一次试炼结算整次 ×2（标题栏显示 ×2 标记）。" },
    { id: "hourglass", name: "时间沙漏", price: 60, cap: 9, available: true,
      summary: "裂隙加时 30 秒",
      effectNote: "裂隙开始前使用，限时 +30 秒；开始后放弃不退。" },
    { id: "shield", name: "护盾", price: 70, cap: 9, available: true,
      summary: "裂隙中抵消一次答错",
      effectNote: "裂隙内一次性抵消一次答错。" },
    { id: "scroll", name: "知识卷轴", price: 40, cap: 9, available: true,
      summary: "实验室当前任务提示一次",
      effectNote: "在实验室任务页点「知识卷轴」揭示一次提示，随后消耗。" },
    { id: "compass", name: "迷雾罗盘", price: 80, cap: 9, available: false,
      summary: "揭示一条隐藏成就线索",
      effectNote: "在荣耀殿堂使用，揭示一条隐藏成就的线索。" },
  ];
  // 皮肤价格（GDD §10：150–300）；键与 PyQuestArt.skinKeys 一致，default 是初始皮肤不卖
  var SKIN_PRICES = { peach: 150, jade: 160, ember: 180, glacier: 200, ink: 220, void: 260, sunburst: 300 };
  var cachedCatalog = null;

  function knownSkinKeys() {
    var art = window.PyQuestArt;
    return art && art.skinKeys && art.skinKeys.length ? art.skinKeys : ["default"];
  }
  function isKnownSkin(key) { return knownSkinKeys().indexOf(key) >= 0; }

  function buildCatalog() {
    var list = ITEM_DEFS.slice();
    var art = window.PyQuestArt;
    knownSkinKeys().forEach(function (key) {
      if (key === "default" || !Object.prototype.hasOwnProperty.call(SKIN_PRICES, key)) return;
      var meta = art && art.skinMeta ? art.skinMeta(key) : { name: key };
      list.push({
        id: "skin-" + key, name: meta.name || key, price: SKIN_PRICES[key], cap: 1, available: true, skin: key,
        summary: "化身皮肤 · 纯装饰",
        effectNote: "购买后在集市「穿戴」，地图上的化身随之换装；不影响任何数值。",
      });
    });
    return list;
  }

  function catalog() {
    // 惰性组装并缓存：首次读取时 art.js 已加载（模块执行顺序 economy.js → … → art.js）
    if (!cachedCatalog) cachedCatalog = buildCatalog();
    return cachedCatalog;
  }
  function itemById(id) {
    var list = catalog();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function skinKeyOf(itemOrId) {
    var item = typeof itemOrId === "string" ? itemById(itemOrId) : itemOrId;
    return item && item.skin ? item.skin : "";
  }

  function countOf(state, id) {
    if (!state) return 0;
    var item = itemById(id);
    if (!item) return 0;
    if (item.skin) return Array.isArray(state.skins) && state.skins.indexOf(item.skin) >= 0 ? 1 : 0;
    return (state.inventory && isUint(state.inventory[id])) ? state.inventory[id] : 0;
  }

  function canBuy(state, id) {
    var item = itemById(id);
    if (!item) return { ok: false, reason: "unknown", message: "没有这种道具" };
    if (!item.available) return { ok: false, reason: "unavailable", message: item.name + "即将开放，敬请期待" };
    var owned = countOf(state, id);
    if (owned >= item.cap) return { ok: false, reason: "full", message: item.name + "已满（持有上限 " + item.cap + "）" };
    if (!state || (Number(state.coins) || 0) < item.price) return { ok: false, reason: "coins", message: "金币不足：需要 " + item.price + " 金币" };
    return { ok: true, reason: "", message: "" };
  }

  // 购买：扣款（唯一金币出口 spendCoins）→ 入库 → 落盘。扣款成功后不会再失败，所以不需要回滚
  function buy(state, id) {
    if (!state || typeof state !== "object") return { ok: false, reason: "unknown", message: "没有冒险档案" };
    var verdict = canBuy(state, id);
    if (!verdict.ok) return verdict;
    var item = itemById(id);
    Core.ensureArchiveShape(state);
    if (!Core.spendCoins(state, item.price)) {
      return { ok: false, reason: "coins", message: "金币不足：需要 " + item.price + " 金币" };
    }
    if (item.skin) {
      if (state.skins.indexOf(item.skin) < 0) state.skins.push(item.skin);
    } else {
      state.inventory[id] = countOf(state, id) + 1;
    }
    Core.saveArchive(state);
    return { ok: true, reason: "", message: "已购买 " + item.name, coins: item.price, owned: countOf(state, id) };
  }

  // 掉落 / 奖励入库（#55）：受上限约束，装不下的部分不加入（永不折算金币），返回实际加入数
  function addItem(state, id, n) {
    var item = itemById(id);
    var want = clampCount(n, 1e9);
    if (!state || !item || item.skin || want <= 0) return 0;
    Core.ensureArchiveShape(state);
    var owned = countOf(state, id);
    var added = Math.min(want, Math.max(0, item.cap - owned));
    if (added <= 0) return 0;
    state.inventory[id] = owned + added;
    Core.saveArchive(state);
    return added;
  }

  // 消耗一件：库存不足不改档返回 false；只经这里和 trial.js 的解题卡减库存，永不产生负数
  function consume(state, id, n) {
    var item = itemById(id);
    var need = clampCount(n === undefined ? 1 : n, 1e9);
    if (!state || !item || item.skin || need <= 0) return false;
    var owned = countOf(state, id);
    if (owned < need) return false;
    state.inventory[id] = owned - need;
    Core.saveArchive(state);
    return true;
  }

  // 双倍金币卡「装备」：卡在这里消耗，settleTrial 只认标记
  function armDouble(state) {
    if (!state || typeof state !== "object") return { ok: false, reason: "unknown", message: "没有冒险档案" };
    Core.ensureArchiveShape(state);
    if (state.doubleArmed) return { ok: false, reason: "armed", message: "双倍金币卡已装备，下一次试炼结算就会生效" };
    if (countOf(state, "double-coin") <= 0) return { ok: false, reason: "empty", message: "没有双倍金币卡（可在集市购买）" };
    state.inventory["double-coin"] -= 1;
    state.doubleArmed = true;
    Core.saveArchive(state);
    return { ok: true, reason: "", message: "已装备双倍金币卡：下一次试炼结算 ×2" };
  }

  function wearSkin(state, key) {
    if (!state || typeof key !== "string" || !key) return false;
    Core.ensureArchiveShape(state);
    if (state.skins.indexOf(key) < 0) return false;
    state.activeSkin = key;
    Core.saveArchive(state);
    return true;
  }

  // 道具补星（GDD §9）：原始成绩恰好 2 星、未补过、持有加星卡；只写 starBoosted / displayStars
  function applyStarBoost(state, levelId) {
    if (!state || typeof state !== "object") return { ok: false, reason: "unknown", message: "没有冒险档案" };
    if (typeof levelId !== "string" || !levelId) return { ok: false, reason: "unknown", message: "未知关卡" };
    Core.ensureArchiveShape(state);
    var entry = state.levels[levelId];
    var best = entry && entry.trial && entry.trial.best;
    if (!best) return { ok: false, reason: "unknown", message: "未知关卡 " + levelId };
    if (!(best.attempts > 0)) return { ok: false, reason: "stars", message: "尚未完成试炼：加星卡只对原始 2 星的关卡生效" };
    if (best.starBoosted) return { ok: false, reason: "already", message: "本关已用加星卡补过星（每关限一次）" };
    if (best.stars !== 2) {
      return { ok: false, reason: "stars", message: best.stars >= 3
        ? "本关已是 3 星，无需加星卡"
        : "加星卡只对原始 2 星的关卡生效（本关原始 " + best.stars + " 星，先去刷新成绩吧）" };
    }
    if (countOf(state, "star-boost") <= 0) return { ok: false, reason: "empty", message: "没有加星卡（可在集市购买）" };
    state.inventory["star-boost"] -= 1;
    best.starBoosted = true;
    best.displayStars = 3; // stars / perfect / unassistedStars 不动：原始成绩不变
    Core.saveArchive(state);
    return { ok: true, reason: "", message: "已补到 3 星（原始成绩仍为 2 星）" };
  }

  /* ============================================================
   * 状态模块 'economy'：inventory / skins 的导入校验
   * ============================================================ */

  function ensureState(state) {
    if (!state || typeof state !== "object") return state;
    // 核心已补 inventory / skins / activeSkin / doubleArmed 的形状；这里只把非法数量归零（幂等、不抛）
    if (state.inventory && typeof state.inventory === "object") {
      Object.keys(state.inventory).forEach(function (id) {
        if (!isUint(state.inventory[id])) state.inventory[id] = 0;
      });
    }
  }

  function validateArchive(value) {
    Object.keys(value.inventory).forEach(function (id) {
      var item = itemById(id);
      if (!item) throw invalid("未知道具：" + id);
      if (item.skin) throw invalid("皮肤 " + item.name + " 应记录在皮肤列表中，而不是道具栏");
      var n = value.inventory[id];
      if (!isUint(n)) throw invalid("道具 " + item.name + " 的数量非法");
      if (n > item.cap) throw invalid("道具 " + item.name + " 超过持有上限 " + item.cap);
    });
    var seen = {};
    value.skins.forEach(function (key) {
      if (seen[key]) throw invalid("皮肤列表重复：" + key);
      seen[key] = true;
      if (!isKnownSkin(key)) throw invalid("未知皮肤：" + key);
    });
  }
  Core.registerStateModule({ name: "economy", ensureState: ensureState, validateArchive: validateArchive });

  var exports = {
    RULES: RULES,
    starsFor: starsFor,
    settleTrial: settleTrial,
    grantJourney: grantJourney,
    grantLabScene: grantLabScene,

    itemById: itemById,
    skinKeyOf: skinKeyOf,
    countOf: countOf,
    canBuy: canBuy,
    buy: buy,
    addItem: addItem,
    consume: consume,
    armDouble: armDouble,
    wearSkin: wearSkin,
    applyStarBoost: applyStarBoost,
    ensureState: ensureState,
    validateArchive: validateArchive,
  };
  // CATALOG 用 getter 惰性组装（见上），对外仍是普通数组
  Object.defineProperty(exports, "CATALOG", { get: catalog, enumerable: true });
  window.PyQuestEconomy = exports;
})();
