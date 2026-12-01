/* ============================================================
 * achievements.js — PyQuestAchievements：荣耀殿堂（GDD §12）+ 成就推导 + 状态模块 'achievements'
 *
 * 解锁**由档案状态推导、不预存**：PyQuestAchievements.evaluate(state) 只读 levels / labs / skins /
 * achievements.stats，每次需要时重算；档案里只存「领取记录」与少量无法从现状反推的历史计数。
 * 金币只在荣耀殿堂领取一次，经 PyQuestCore.grantCoins 发放；随机（迷雾罗盘选线索）走 PyQuestCore.random。
 *
 * ------------------------------------------------------------
 * 公开接口（#59 收口 / 测试只依赖这些）
 * ------------------------------------------------------------
 * PyQuestAchievements.LIST      —— 28 条成就，顺序即 GDD §12 表：{ id, name, cond, tier, hidden, test(state), progress(state) }
 *   tier ∈ intro(入门 30) | stage(阶段 50) | lab(实验 50) | master(精通 80)；hidden 的 4 条 tier 仍为 stage，
 *   殿堂里单独成「隐藏」组。progress(state) → null（不显示进度）| { done, total, unit?: 'star'|'correct', pending?: true }
 * PyQuestAchievements.TIERS     —— { intro, stage, lab, master, hidden }：{ key, name, reward, icon }（icon 是 PyQuestArt 图标名）
 * PyQuestAchievements.GROUPS    —— 殿堂分组顺序 ["intro","stage","lab","master","hidden"]
 * PyQuestAchievements.byId(id)  —— 目录项或 null
 * PyQuestAchievements.evaluate(state) → { ids: string[]（已满足的 id，表序）, progress: { [id]: 进度 } }
 * PyQuestAchievements.unlocked(state) → string[]（= evaluate(state).ids）
 * PyQuestAchievements.title(state) → 称号：最近一次解锁的成就名称；没有则 ""
 * PyQuestAchievements.claim(state, id) → { ok, reason, message, coins }
 *   已解锁且未领取 → achievements.claimed.push(id) + PyQuestCore.grantCoins(档位金币)，只发一次；
 *   reason ∈ "" | "unknown" | "locked" | "claimed"，失败一律不改档
 * PyQuestAchievements.compassState(state) → { owned, candidates:string[] }（仍未解锁且未揭示的隐藏成就）
 * PyQuestAchievements.useCompass(game) → { ok, reason, message, id?, name?, hint? }
 *   消耗一张迷雾罗盘（PyQuestEconomy.consume），用 PyQuestCore.randInt 在候选里抽一条揭示线索（stats.hints[id]=true）；
 *   reason ∈ "" | "unknown" | "empty" | "none"，失败不消耗
 *
 * 状态模块 'achievements'（GDD §13 的 achievements.claimed + 本模块的 stats / queue）
 *   achievements.claimed  string[]   已领取的成就 id（导入时必须是当前已满足 id 的子集，否则拒绝）
 *   achievements.stats    { drops, comeback:{[wXX]:1|2}, speedRun:{[wXX]:true}, easterEgg, lastUnlock, hints:{[id]:true} }
 *     drops      实际掉落次数（档案不记历史掉落，这里累计）            comeback   1 = 该关有过 <2★ 的记录，2 = 之后拿到 3★
 *     speedRun   该关裂隙在剩余 ≥30 秒时完成                            easterEgg 点击过地图彩蛋
 *     lastUnlock 最近解锁的成就 id（称号来源）                            hints      迷雾罗盘已揭示的隐藏成就
 *   achievements.queue    string[]   尚未关闭的解锁通知（刷新不丢；关闭一条即出队并落盘）
 *
 * 屏幕 Game.prototype.showHall(returnTo)（returnTo ∈ 'menu' | 'map'，决定「返回」去哪）
 *   section.pq-screen.pq-hall[role=region][aria-label=荣耀殿堂][data-pq-hall]
 *     称号 p.pq-hall__title[data-pq-title]；汇总 [data-pq-hall-summary]
 *     分组 section.pq-hall__group[aria-labelledby] > h3 + ul[role=list] > li.pq-hall__item[data-pq-ach=<id>][data-pq-state=locked|unlocked|claimed]
 *       [data-pq-progress] 公开进度；隐藏未解锁只渲染「？？？ · 继续探索」（或罗盘揭示的线索）
 *       已解锁未领取：button[data-pq-claim-ach=<id>]「领取 <档位金币> 金币」
 *     [data-pq-status][role=status] / [data-pq-alert][role=alert]
 *   入口：主菜单「荣耀殿堂」（game.js）；hooks.after('showMap') 在 .pq-map__bar 追加「荣耀殿堂」
 *
 * 重新推导的时机：殿堂打开、hooks.after('renderHud')（金币变动 = 试炼结算 / 实验室完成 / 集市购买）、
 *   PyQuestTrial.onResult、PyQuestRift.onSettle、待领取道具领取后、点击地图彩蛋。
 * PyQuestAchievements.sync(game) → string[] 本次新解锁的 id（记 lastUnlock、入队、弹通知）
 * PyQuestAchievements.pending(state) → 队列副本 · pump(game) → 是否弹出了下一条 · dismiss(game) → 是否关闭了当前通知
 * 通知 DOM：[data-pq-notice-host][role=status] > .pq-notice[data-pq-notice=<id>] > 「知道啦」[data-pq-notice-close]；
 *   同一时刻只有一条，Esc 也可关闭（有弹窗时让给弹窗）。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Campaign = window.PyQuestCampaign;
  var Economy = window.PyQuestEconomy;
  if (!Core || !Campaign || !Economy) { console.error("[pyquest] core.js / campaign.js / economy.js 未加载"); return; }

  var WEEKS = Campaign.LEVELS.map(function (level) { return level.id; });

  var TIERS = {
    intro: { key: "intro", name: "入门", reward: 30, icon: "tier-intro" },
    stage: { key: "stage", name: "阶段", reward: 50, icon: "tier-stage" },
    lab: { key: "lab", name: "实验", reward: 50, icon: "tier-lab" },
    master: { key: "master", name: "精通", reward: 80, icon: "tier-master" },
    hidden: { key: "hidden", name: "隐藏", reward: 50, icon: "tier-hidden" },
  };
  var GROUPS = ["intro", "stage", "lab", "master", "hidden"];

  /* ---------- 只读档案的小工具（缺失字段按「未完成」处理，不补形） ---------- */

  function entryOf(state, id) {
    var levels = state && state.levels;
    return levels && levels[id] ? levels[id] : null;
  }
  function bestOf(state, id) {
    var entry = entryOf(state, id);
    var best = entry && entry.trial && entry.trial.best;
    return best && typeof best.attempts === "number" && best.attempts > 0 ? best : null;
  }
  function attempted(state, id) { return !!bestOf(state, id); }
  function displayStars(state, id) { var b = bestOf(state, id); return b ? Math.max(0, Math.min(3, Number(b.displayStars) || 0)) : 0; }
  function isPerfect(state, id) { var b = bestOf(state, id); return !!(b && b.perfect); }
  function riftDone(state, id) { var e = entryOf(state, id); return !!(e && e.rift && e.rift.completed === true); }
  function journeyDone(state, id) { var e = entryOf(state, id); return !!(e && e.journey && e.journey.completed === true); }
  function sceneDone(state, labId, sceneId) {
    var lab = state && state.labs && state.labs[labId];
    var record = lab && lab.scenes && lab.scenes[sceneId];
    return !!(record && record.done === true);
  }
  function countWeeks(pred) { return WEEKS.filter(function (id) { return pred(id); }).length; }
  function everyWeek(pred) { return WEEKS.every(function (id) { return pred(id); }); }
  function claimedOf(state) {
    var list = state && state.achievements && state.achievements.claimed;
    return Array.isArray(list) ? list : [];
  }
  function statsOf(state) {
    var stats = state && state.achievements && state.achievements.stats;
    return stats && typeof stats === "object" ? stats : {};
  }
  function shopSkins() {
    return Economy.CATALOG.filter(function (item) { return !!item.skin; }).map(function (item) { return item.skin; });
  }

  // RAG 检索台场景：lab-m5 里 id 以 m5-rag 开头或标题含 RAG 的场景（包装工单落地后自动纳入；现在还没有）
  function ragScenes() {
    var Labs = window.PyQuestLabs;
    var lab = Labs && Labs.byId ? Labs.byId("lab-m5") : null;
    return lab ? lab.scenes.filter(function (scene) { return /^m5-rag/.test(scene.id) || /RAG/.test(scene.title || ""); }) : [];
  }
  function allScenes() {
    var Labs = window.PyQuestLabs;
    if (!Labs || !Labs.all) return [];
    var out = [];
    Labs.all().forEach(function (lab) { lab.scenes.forEach(function (scene) { out.push({ lab: lab, scene: scene }); }); });
    return out;
  }

  /* ============================================================
   * 目录（GDD §12 表，BINDING）
   * ============================================================ */

  var LIST = [
    // ---- 入门 ----
    { id: "first-step", name: "启程", cond: "完成 W01 试炼", tier: "intro", hidden: false,
      test: function (s) { return attempted(s, "w01"); },
      progress: function (s) { return starProgress(s, "w01"); } },
    { id: "first-perfect", name: "完美首战", cond: "任一试炼完美通关", tier: "intro", hidden: false,
      test: function (s) { return WEEKS.some(function (id) { return isPerfect(s, id); }); }, progress: function () { return null; } },
    { id: "first-drop", name: "意外之喜", cond: "首次获得掉落道具", tier: "intro", hidden: false,
      test: function (s) { return (Number(statsOf(s).drops) || 0) >= 1; }, progress: function () { return null; } },
    { id: "first-lab", name: "动手派", cond: "完成首个实验室任务", tier: "intro", hidden: false,
      test: function (s) { return allScenes().some(function (x) { return sceneDone(s, x.lab.id, x.scene.id); }); },
      progress: function (s) {
        var total = allScenes().length;
        return total ? { done: allScenes().filter(function (x) { return sceneDone(s, x.lab.id, x.scene.id); }).length, total: total } : null;
      } },
    // ---- 阶段 ----
    { id: "toolchain", name: "工具齐全", cond: "W02 达到 3 星", tier: "stage", hidden: false,
      test: function (s) { return attempted(s, "w02") && displayStars(s, "w02") >= 3; }, progress: function (s) { return starProgress(s, "w02"); } },
    { id: "type-whisperer", name: "看数据先看类型", cond: "W03 达到 3 星", tier: "stage", hidden: false,
      test: function (s) { return attempted(s, "w03") && displayStars(s, "w03") >= 3; }, progress: function (s) { return starProgress(s, "w03"); } },
    { id: "loop-slayer", name: "循环杀手克星", cond: "W04 完美通关", tier: "stage", hidden: false,
      test: function (s) { return isPerfect(s, "w04"); }, progress: function (s) { return correctProgress(s, "w04"); } },
    { id: "exception-proof", name: "扛得住", cond: "W05 达到 3 星", tier: "stage", hidden: false,
      test: function (s) { return attempted(s, "w05") && displayStars(s, "w05") >= 3; }, progress: function (s) { return starProgress(s, "w05"); } },
    { id: "ethics-three", name: "伦理三问", cond: "W06 完美通关", tier: "stage", hidden: false,
      test: function (s) { return isPerfect(s, "w06"); }, progress: function (s) { return correctProgress(s, "w06"); } },
    { id: "honest-chart", name: "不说谎的图", cond: "W07 达到 3 星", tier: "stage", hidden: false,
      test: function (s) { return attempted(s, "w07") && displayStars(s, "w07") >= 3; }, progress: function (s) { return starProgress(s, "w07"); } },
    { id: "review-three-step", name: "审查三步法", cond: "W08 完美通关", tier: "stage", hidden: false,
      test: function (s) { return isPerfect(s, "w08"); }, progress: function (s) { return correctProgress(s, "w08"); } },
    { id: "engine-hood", name: "拧开引擎盖", cond: "W09 达到 3 星", tier: "stage", hidden: false,
      test: function (s) { return attempted(s, "w09") && displayStars(s, "w09") >= 3; }, progress: function (s) { return starProgress(s, "w09"); } },
    { id: "machine-talk", name: "机器话", cond: "W10 达到 3 星", tier: "stage", hidden: false,
      test: function (s) { return attempted(s, "w10") && displayStars(s, "w10") >= 3; }, progress: function (s) { return starProgress(s, "w10"); } },
    { id: "react-human", name: "人肉 ReAct", cond: "W12 达到 3 星", tier: "stage", hidden: false,
      test: function (s) { return attempted(s, "w12") && displayStars(s, "w12") >= 3; }, progress: function (s) { return starProgress(s, "w12"); } },
    { id: "three-pits", name: "联调三坑", cond: "W13 达到 3 星", tier: "stage", hidden: false,
      test: function (s) { return attempted(s, "w13") && displayStars(s, "w13") >= 3; }, progress: function (s) { return starProgress(s, "w13"); } },
    { id: "defense-three", name: "答辩三问", cond: "完成 W16 试炼", tier: "stage", hidden: false,
      test: function (s) { return attempted(s, "w16"); },
      progress: function (s) { return { done: attempted(s, "w16") ? 1 : 0, total: 1 }; } },
    { id: "rift-walker", name: "裂隙行者", cond: "完成 5 关裂隙", tier: "stage", hidden: false,
      test: function (s) { return countWeeks(function (id) { return riftDone(s, id); }) >= 5; },
      progress: function (s) { return { done: countWeeks(function (id) { return riftDone(s, id); }), total: 5 }; } },
    { id: "all-journeys", name: "课堂常客", cond: "完成全部 16 个课程旅程", tier: "stage", hidden: false,
      test: function (s) { return everyWeek(function (id) { return journeyDone(s, id); }); },
      progress: function (s) { return { done: countWeeks(function (id) { return journeyDone(s, id); }), total: WEEKS.length }; } },
    // ---- 实验 ----
    { id: "rag-handmade", name: "手搓 RAG", cond: "完成魔导工坊的全部 RAG 检索台任务", tier: "lab", hidden: false,
      test: function (s) { var sc = ragScenes(); return sc.length > 0 && sc.every(function (x) { return sceneDone(s, "lab-m5", x.id); }); },
      progress: function (s) {
        var sc = ragScenes();
        if (!sc.length) return { done: 0, total: 0, pending: true };
        return { done: sc.filter(function (x) { return sceneDone(s, "lab-m5", x.id); }).length, total: sc.length };
      } },
    { id: "venv-doctor", name: "环境医生", cond: "完成工匠诊所的虚拟环境诊所任务", tier: "lab", hidden: false,
      test: function (s) { return sceneDone(s, "lab-m4", "m4-venv-conflict"); },
      progress: function (s) { return { done: sceneDone(s, "lab-m4", "m4-venv-conflict") ? 1 : 0, total: 1 }; } },
    { id: "all-labs", name: "实验全能", cond: "完成全部实验室任务", tier: "lab", hidden: false,
      test: function (s) { var all = allScenes(); return all.length > 0 && all.every(function (x) { return sceneDone(s, x.lab.id, x.scene.id); }); },
      progress: function (s) {
        var all = allScenes();
        return all.length ? { done: all.filter(function (x) { return sceneDone(s, x.lab.id, x.scene.id); }).length, total: all.length } : null;
      } },
    // ---- 精通 ----
    { id: "full-clear", name: "全蟒通关", cond: "完成全部 16 关试炼", tier: "master", hidden: false,
      test: function (s) { return everyWeek(function (id) { return attempted(s, id); }); },
      progress: function (s) { return { done: countWeeks(function (id) { return attempted(s, id); }), total: WEEKS.length }; } },
    { id: "all-stars", name: "群星归位", cond: "16 关地图星级全部 3 星（含补星）", tier: "master", hidden: false,
      test: function (s) { return everyWeek(function (id) { return displayStars(s, id) >= 3; }); },
      progress: function (s) { return { done: countWeeks(function (id) { return displayStars(s, id) >= 3; }), total: WEEKS.length }; } },
    { id: "pure-three-star", name: "无道具三星", cond: "16 关原始无协助 3 星", tier: "master", hidden: false,
      test: function (s) { return everyWeek(function (id) { var b = bestOf(s, id); return !!b && b.unassistedStars === 3; }); },
      progress: function (s) { return { done: countWeeks(function (id) { var b = bestOf(s, id); return !!b && b.unassistedStars === 3; }), total: WEEKS.length }; } },
    // ---- 隐藏（GDD 档位「阶段」，殿堂单独成组）----
    { id: "comeback", name: "逆风翻盘", cond: "同一关先低于 2 星，再拿到 3 星", tier: "stage", hidden: true,
      test: function (s) { return weekFlag(statsOf(s).comeback, 2); }, progress: function () { return null; } },
    { id: "speed-runner", name: "速通者", cond: "裂隙剩余 30 秒以上完成", tier: "stage", hidden: true,
      test: function (s) { return weekFlag(statsOf(s).speedRun, true); }, progress: function () { return null; } },
    { id: "collector", name: "收藏家", cond: "集齐集市全部皮肤", tier: "stage", hidden: true,
      test: function (s) { var owned = (s && Array.isArray(s.skins)) ? s.skins : []; return shopSkins().every(function (k) { return owned.indexOf(k) >= 0; }); },
      progress: function (s) { var owned = (s && Array.isArray(s.skins)) ? s.skins : []; return { done: shopSkins().filter(function (k) { return owned.indexOf(k) >= 0; }).length, total: shopSkins().length }; } },
    { id: "easter-egg", name: "蟒蛇彩蛋", cond: "点击地图上的小蟒", tier: "stage", hidden: true,
      test: function (s) { return statsOf(s).easterEgg === true; }, progress: function () { return null; } },
  ];

  function starProgress(state, id) { return { done: displayStars(state, id), total: 3, unit: "star" }; }
  function correctProgress(state, id) {
    var b = bestOf(state, id);
    return b ? { done: Number(b.correct) || 0, total: Number(b.total) || 0, unit: "correct" } : { done: 0, total: 0, unit: "correct" };
  }
  function weekFlag(map, value) {
    if (!map || typeof map !== "object") return false;
    return WEEKS.some(function (id) { return map[id] === value; });
  }
  var byIdMap = {};
  LIST.forEach(function (a) { byIdMap[a.id] = a; });
  function byId(id) { return byIdMap[id] || null; }
  function groupOf(a) { return a.hidden ? "hidden" : a.tier; }

  /* ============================================================
   * 推导
   * ============================================================ */

  function evaluate(state) {
    var ids = [], progress = {};
    LIST.forEach(function (a) {
      var p = a.progress(state);
      if (p) progress[a.id] = p;
      if (a.test(state)) ids.push(a.id);
    });
    return { ids: ids, progress: progress };
  }
  function unlocked(state) { return evaluate(state).ids; }

  // 领取一次：只对「已解锁且未领取」发放档位金币；金币唯一出入口 grantCoins（内部落盘 + 刷新 HUD）
  function claim(state, id) {
    var a = byId(id);
    if (!state || typeof state !== "object") return { ok: false, reason: "unknown", message: "没有冒险档案", coins: 0 };
    if (!a) return { ok: false, reason: "unknown", message: "没有这项成就", coins: 0 };
    if (claimedOf(state).indexOf(id) >= 0) return { ok: false, reason: "claimed", message: "「" + a.name + "」的奖励已经领取过了", coins: 0 };
    if (!a.test(state)) return { ok: false, reason: "locked", message: "「" + a.name + "」尚未解锁", coins: 0 };
    Core.ensureArchiveShape(state);
    state.achievements.claimed.push(id);
    var coins = Core.grantCoins(state, TIERS[a.tier].reward);
    return { ok: true, reason: "", message: "已领取「" + a.name + "」· 金币 +" + coins, coins: coins };
  }

  function title(state) {
    var stats = statsOf(state);
    var last = typeof stats.lastUnlock === "string" ? byId(stats.lastUnlock) : null;
    if (last && last.test(state)) return last.name;
    var ids = unlocked(state); // 旧档案没有解锁顺序：退回表里最后一条已满足的
    return ids.length ? byId(ids[ids.length - 1]).name : "";
  }

  /* ============================================================
   * 状态模块 'achievements'
   * ============================================================ */

  function ensureState(state) {
    if (!state || typeof state !== "object" || !state.achievements) return;
    var stats = state.achievements.stats;
    if (!stats || typeof stats !== "object") stats = state.achievements.stats = {};
    if (!isUint(stats.drops)) stats.drops = 0;
    if (!stats.comeback || typeof stats.comeback !== "object") stats.comeback = {};
    if (!stats.speedRun || typeof stats.speedRun !== "object") stats.speedRun = {};
    if (typeof stats.easterEgg !== "boolean") stats.easterEgg = false;
    if (typeof stats.lastUnlock !== "string") stats.lastUnlock = "";
    if (!stats.hints || typeof stats.hints !== "object") stats.hints = {};
    if (!Array.isArray(state.achievements.queue)) state.achievements.queue = [];
  }

  function isUint(value) {
    return typeof value === "number" && isFinite(value) && value >= 0 && Math.floor(value) === value;
  }
  function isPlainObject(value) { return typeof value === "object" && value !== null && !Array.isArray(value); }
  function invalid(message) { return new Core.ValidationError("档案损坏：成就" + message); }

  function validateArchive(value) {
    var ids = evaluate(value).ids;
    var seen = {};
    value.achievements.claimed.forEach(function (id) {
      var a = byId(id);
      if (!a) throw invalid("「" + id + "」不是已定义的成就");
      if (seen[id]) throw invalid("「" + a.name + "」重复出现在领取记录中");
      seen[id] = true;
      if (ids.indexOf(id) < 0) throw invalid("「" + a.name + "」声称已领取，但当前进度尚未达成");
    });
    // 旧档案没有 stats / queue：ensureState 会补；只在「出现了」时要求形状合法
    if (value.achievements.stats !== undefined) validateStats(value.achievements.stats, value);
    if (value.achievements.queue !== undefined) {
      if (!Array.isArray(value.achievements.queue)) throw invalid("通知队列非法");
      value.achievements.queue.forEach(function (id) {
        if (!byId(id)) throw invalid("通知队列含未知成就：" + id);
        if (ids.indexOf(id) < 0) throw invalid("通知队列里的成就尚未达成：" + id);
      });
    }
  }

  function validateStats(stats, value) {
    if (!isPlainObject(stats)) throw invalid("统计记录非法");
    Object.keys(stats).forEach(function (key) {
      if (STAT_KEYS.indexOf(key) < 0) throw invalid("统计含未知字段：" + key);
    });
    if (!isUint(stats.drops)) throw invalid("掉落次数必须是非负整数");
    if (!isPlainObject(stats.comeback) || !isPlainObject(stats.speedRun) || !isPlainObject(stats.hints)) throw invalid("统计记录非法");
    Object.keys(stats.comeback).forEach(function (id) {
      if (WEEKS.indexOf(id) < 0) throw invalid("逆风翻盘记录含未知关卡：" + id);
      if (stats.comeback[id] !== 1 && stats.comeback[id] !== 2) throw invalid("逆风翻盘记录非法：" + id);
      if (stats.comeback[id] === 2 && !(bestOf(value, id) && bestOf(value, id).stars === 3)) throw invalid("「逆风翻盘」声称已达成，但 " + id + " 并非 3 星");
    });
    Object.keys(stats.speedRun).forEach(function (id) {
      if (WEEKS.indexOf(id) < 0) throw invalid("速通记录含未知关卡：" + id);
      if (stats.speedRun[id] !== true) throw invalid("速通记录非法：" + id);
      if (!riftDone(value, id)) throw invalid("「速通者」声称已达成，但 " + id + " 没有裂隙完成记录");
    });
    if (typeof stats.easterEgg !== "boolean") throw invalid("彩蛋标记非法");
    if (stats.lastUnlock !== "" && !byId(stats.lastUnlock)) throw invalid("最近解锁的成就未知：" + stats.lastUnlock);
    Object.keys(stats.hints).forEach(function (id) {
      var a = byId(id);
      if (!a || !a.hidden) throw invalid("线索指向的不是隐藏成就：" + id);
      if (stats.hints[id] !== true) throw invalid("线索记录非法：" + id);
    });
  }
  var STAT_KEYS = ["drops", "comeback", "speedRun", "easterEgg", "lastUnlock", "hints"];
  Core.registerStateModule({ name: "achievements", ensureState: ensureState, validateArchive: validateArchive });

  // 迷雾罗盘（GDD §10）：消耗一张，按档案种子在「仍未解锁且未揭示」的隐藏成就里抽一条揭示线索
  function compassState(state) {
    var hints = statsOf(state).hints || {};
    return {
      owned: Economy.countOf(state, "compass"),
      candidates: LIST.filter(function (a) { return a.hidden && !hints[a.id] && !a.test(state); }).map(function (a) { return a.id; }),
    };
  }
  function useCompass(game) {
    var state = game && game.state;
    if (!state || typeof state !== "object") return { ok: false, reason: "unknown", message: "没有冒险档案" };
    var cs = compassState(state);
    if (cs.owned <= 0) return { ok: false, reason: "empty", message: "没有迷雾罗盘（可在集市购买）" };
    if (!cs.candidates.length) return { ok: false, reason: "none", message: "没有可揭示的隐藏成就线索" };
    Core.ensureArchiveShape(state);
    var id = cs.candidates[Core.randInt(state, cs.candidates.length)];
    if (!Economy.consume(state, "compass", 1)) return { ok: false, reason: "empty", message: "没有迷雾罗盘（可在集市购买）" };
    state.achievements.stats.hints[id] = true;
    Core.saveArchive(state);
    var a = byId(id);
    return { ok: true, reason: "", id: id, name: a.name, hint: a.cond, message: "迷雾罗盘指向：「" + a.name + "」— " + a.cond };
  }

  /* ============================================================
   * 荣耀殿堂
   * ============================================================ */

  function icon(name, className) {
    var art = window.PyQuestArt;
    return art && art.icon ? art.icon(name, className) : null;
  }
  function play(name) {
    var audio = window.PyQuestAudio;
    if (audio && typeof audio.play === "function") audio.play(name);
  }
  function progressText(p) {
    if (p.pending) return "即将开放";
    if (p.unit === "star") return "★ " + p.done + " / " + p.total;
    if (p.unit === "correct") return p.total ? "答对 " + p.done + " / " + p.total + " 题" : "尚未挑战";
    return p.done + " / " + p.total;
  }

  function buildItem(state, a, result, claimed, onClaim) {
    var done = result.ids.indexOf(a.id) >= 0;
    var isClaimed = claimed.indexOf(a.id) >= 0;
    var li = Core.element("li", "pq-hall__item");
    li.setAttribute("role", "listitem");
    li.setAttribute("data-pq-ach", a.id);
    li.setAttribute("data-pq-state", isClaimed ? "claimed" : done ? "unlocked" : "locked");
    var tier = TIERS[groupOf(a)];
    var glyph = icon(tier.icon, "pq-hall__icon");
    if (glyph) li.appendChild(glyph);
    var body = Core.element("div", "pq-hall__text");
    var name = Core.element("h4", "pq-hall__name");
    var cond = Core.element("p", "pq-hall__cond");
    var line = Core.element("p", "pq-hall__line");
    var progress = result.progress[a.id];
    if (a.hidden && !done) {
      var hinted = !!(statsOf(state).hints || {})[a.id];
      name.textContent = hinted ? a.name : "？？？";
      cond.textContent = hinted ? a.cond : "继续探索";
      li.appendChild(body);
      body.appendChild(name);
      body.appendChild(cond);
      if (hinted) {
        line.appendChild(Core.element("span", "pq-hall__tag is-hint", "迷雾罗盘线索"));
        body.appendChild(line);
        li.classList.add("is-hinted");
      }
      return li;
    }
    name.textContent = a.name;
    cond.textContent = a.cond;
    if (progress) {
      var pg = Core.element("span", "pq-hall__progress", progressText(progress));
      pg.setAttribute("data-pq-progress", "");
      line.appendChild(pg);
    }
    if (isClaimed) line.appendChild(Core.element("span", "pq-hall__tag is-claimed", "已领取"));
    else if (done) line.appendChild(Core.element("span", "pq-hall__tag is-unlocked", "已解锁 · 待领取"));
    body.appendChild(name);
    body.appendChild(cond);
    if (line.childNodes.length) body.appendChild(line);
    li.appendChild(body);
    if (done && !isClaimed) {
      var reward = TIERS[a.tier].reward;
      var btn = Core.button("领取 " + reward + " 金币", "pq-btn pq-btn--sm pq-btn--primary pq-hall__claim");
      btn.setAttribute("data-pq-claim-ach", a.id);
      btn.addEventListener("click", function () { onClaim(a, li, btn); });
      li.appendChild(btn);
    }
    return li;
  }

  function summaryText(result, claimed) {
    var claimable = result.ids.filter(function (id) { return claimed.indexOf(id) < 0; }).length;
    return "已解锁 " + result.ids.length + " / " + LIST.length + " 项成就" + (claimable ? " · " + claimable + " 项可领取金币" : "");
  }

  function buildHall(game, returnTo) {
    var state = game.state;
    var section = game.show("showHall", "荣耀殿堂", "hall");
    section.setAttribute("data-pq-hall", "");
    section.appendChild(Core.element("h2", "pq-screen__title pq-display", "荣耀殿堂"));
    if (!state) {
      section.appendChild(Core.element("p", "pq-screen__lead", "尚无冒险档案。开始游戏后，成就会随闯关进度在这里逐一解锁。"));
      section.appendChild(Core.button("返回主菜单", "pq-btn pq-btn--ghost", function () { game.showMenu(); }));
      Core.hooks.runAfter("showHall", game);
      return section;
    }
    sync(game); // 打开殿堂也算一次：此刻的解锁集合决定「新」解锁的基线
    var result = evaluate(state);
    var claimed = claimedOf(state);

    var head = Core.element("div", "pq-hall__head");
    var titleLine = Core.element("p", "pq-hall__title");
    var name = title(state);
    titleLine.appendChild(Core.element("span", "pq-hall__title-label", "称号"));
    var titleValue = Core.element("span", "pq-hall__title-value", name || "尚无称号");
    titleValue.setAttribute("data-pq-title", "");
    titleLine.appendChild(titleValue);
    head.appendChild(titleLine);
    var summary = Core.element("p", "pq-hall__summary", summaryText(result, claimed));
    summary.setAttribute("data-pq-hall-summary", "");
    head.appendChild(summary);
    section.appendChild(head);

    // 迷雾罗盘：持有且还有未揭示的隐藏成就才可用；禁用时旁注说明原因（aria-describedby）
    var compassBar = Core.element("div", "pq-hall__bar");
    var useCompassBtn = Core.button("使用迷雾罗盘", "pq-btn pq-btn--sm pq-hall__compass");
    useCompassBtn.setAttribute("data-pq-compass", "");
    var compassIcon = icon("compass", "pq-hall__compass-icon");
    if (compassIcon) useCompassBtn.prepend(compassIcon);
    var compassNote = Core.element("span", "pq-hall__compass-note");
    compassNote.id = "pq-hall-compass-note";
    compassNote.setAttribute("data-pq-compass-count", "");
    useCompassBtn.setAttribute("aria-describedby", "pq-hall-compass-note");
    function describeCompass() {
      var c = compassState(game.state);
      compassNote.textContent = c.owned > 0
        ? "持有 " + c.owned + (c.candidates.length ? " · 随机揭示一条隐藏成就的线索" : " · 没有可揭示的隐藏成就线索")
        : "没有迷雾罗盘（可在集市购买）";
      useCompassBtn.disabled = c.owned <= 0 || !c.candidates.length;
    }
    describeCompass();
    useCompassBtn.addEventListener("click", function () {
      var verdict = useCompass(game);
      if (!verdict.ok) { alert.textContent = verdict.message; return; }
      game.showHall(returnTo); // 整屏重绘：线索出现在隐藏组里
      var screen = game.screen.querySelector("[data-pq-hall]");
      var revealed = screen && screen.querySelector("[data-pq-ach='" + verdict.id + "']");
      var statusNode = screen && screen.querySelector("[data-pq-status]");
      if (statusNode) statusNode.textContent = verdict.message;
      if (revealed) {
        revealed.setAttribute("tabindex", "-1");
        revealed.focus();
        revealed.scrollIntoView({ block: "nearest" });
      }
    });
    compassBar.appendChild(useCompassBtn);
    compassBar.appendChild(compassNote);
    section.appendChild(compassBar);

    var status = Core.element("div", "pq-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.setAttribute("data-pq-status", "");
    var alert = Core.element("div", "pq-alert");
    alert.setAttribute("role", "alert");
    alert.setAttribute("data-pq-alert", "");
    var actions = Core.element("div", "pq-actions");
    var backMenu = Core.button("返回主菜单", "pq-btn pq-btn--ghost", function () { game.showMenu(); });
    actions.appendChild(backMenu);
    if (returnTo === "map") {
      actions.insertBefore(Core.button("返回地图", "pq-btn pq-btn--primary", function () { game.showMap(); }), actions.firstChild);
    }

    // 领取：就地换掉这一条（不整屏重绘，保留滚动位置），焦点移到下一条可领取的按钮
    function onClaim(a, li, btn) {
      var verdict = claim(game.state, a.id);
      if (!verdict.ok) { alert.textContent = verdict.message; return; }
      var fresh = evaluate(game.state);
      var replacement = buildItem(game.state, a, fresh, claimedOf(game.state), onClaim);
      li.replaceWith(replacement);
      summary.textContent = summaryText(fresh, claimedOf(game.state));
      status.textContent = verdict.message;
      play("coin");
      var buttons = Array.prototype.slice.call(section.querySelectorAll("[data-pq-claim-ach]"));
      var next = buttons.filter(function (b) { return (b.compareDocumentPosition(replacement) & Node.DOCUMENT_POSITION_PRECEDING) !== 0; })[0] || buttons[0];
      (next || (returnTo === "map" ? actions.firstChild : backMenu)).focus();
    }

    var body = Core.element("div", "pq-hall__body");
    GROUPS.forEach(function (key) {
      var tier = TIERS[key];
      var items = LIST.filter(function (a) { return groupOf(a) === key; });
      var group = Core.element("section", "pq-hall__group");
      group.setAttribute("aria-labelledby", "pq-hall-group-" + key);
      var heading = Core.element("h3", "pq-hall__group-title");
      heading.id = "pq-hall-group-" + key;
      var groupIcon = key === "hidden" ? null : icon(tier.icon, "pq-hall__group-icon");
      if (groupIcon) heading.appendChild(groupIcon);
      heading.appendChild(Core.element("span", "", tier.name + "成就"));
      heading.appendChild(Core.element("span", "pq-hall__group-note",
        key === "hidden" ? "解锁前只留悬念" : "每项可领取 " + tier.reward + " 金币"));
      group.appendChild(heading);
      var list = Core.element("ul", "pq-hall__list");
      list.setAttribute("role", "list");
      items.forEach(function (a) { list.appendChild(buildItem(state, a, result, claimed, onClaim)); });
      group.appendChild(list);
      body.appendChild(group);
    });
    section.appendChild(body);
    section.appendChild(status);
    section.appendChild(alert);
    section.appendChild(actions);
    Core.hooks.runAfter("showHall", game);
    return section;
  }

  var Game = window.PyQuestGame && window.PyQuestGame.Game;
  if (Game) Game.prototype.showHall = function (returnTo) { return buildHall(this, returnTo); };

  /* ---------- 入口：地图工具条 + 角落的小蟒（彩蛋） ---------- */

  Core.hooks.after("showMap", function (game) {
    var bar = game.screen.querySelector(".pq-map__bar");
    if (bar) {
      var btn = Core.button("荣耀殿堂", "pq-btn pq-btn--ghost pq-btn--sm", function () { game.showHall("map"); });
      btn.setAttribute("data-pq-hall-entry", "");
      bar.appendChild(btn);
    }
    var section = game.screen.querySelector(".pq-map");
    if (!section) return;
    // 视觉上低调但可聚焦（aria-label「一只小蟒」）；点过之后 aria-pressed=true，留在原地
    var egg = Core.button("", "pq-snake-egg");
    egg.setAttribute("data-pq-easter-egg", "");
    egg.setAttribute("aria-label", "一只小蟒");
    egg.setAttribute("aria-pressed", "false");
    var art = window.PyQuestArt;
    if (art && art.skinSvg) egg.appendChild(art.skinSvg(game.state && game.state.activeSkin ? game.state.activeSkin : "default", "pq-snake-egg__svg"));
    egg.addEventListener("click", function () {
      var active = window.PyQuestGame && window.PyQuestGame.active;
      if (!active || !active.state || active.state !== game.state) return;
      var state = game.state;
      Core.ensureArchiveShape(state);
      var first = state.achievements.stats.easterEgg !== true;
      state.achievements.stats.easterEgg = true;
      Core.saveArchive(state);
      egg.setAttribute("aria-pressed", "true");
      var status = section.querySelector("[data-pq-map-status]");
      if (status) status.textContent = first ? "小蟒：嘶——被你找到了！成就「蟒蛇彩蛋」已解锁" : "小蟒：这里很舒服，谢谢你来看我。";
      sync(active);
    });
    section.appendChild(egg);
  });

  /* ---------- 冒险档案：称号一行 ---------- */

  Core.hooks.after("showArchive", function (game) {
    if (!game.state) return;
    var facts = game.screen.querySelector(".pq-archive__facts");
    if (!facts) return;
    var row = Core.element("div", "pq-archive__row");
    row.setAttribute("data-pq-archive-title", "");
    row.appendChild(Core.element("dt", "", "称号"));
    row.appendChild(Core.element("dd", "", title(game.state) || "尚无称号"));
    facts.appendChild(row);
  });

  /* ============================================================
   * 解锁通知：持久化队列 achievements.queue，一次只弹一条；关闭一条才出队
   * ============================================================ */

  var toast = null; // 当前显示中的通知 { game, id, el }
  function noticeHost(game) {
    var root = game.root;
    var host = root.querySelector("[data-pq-notice-host]");
    if (host && host.isConnected) return host;
    // 先建好空的 live region，再往里放内容，读屏才会播报；挂在弹窗宿主里，不随屏幕清空
    host = Core.element("div", "pq-notice-host");
    host.setAttribute("role", "status");
    host.setAttribute("aria-live", "polite");
    host.setAttribute("data-pq-notice-host", "");
    (game.modalHost || root).appendChild(host);
    toast = null;
    return host;
  }
  function pump(game) {
    if (!game || !game.state || !game.root) return false;
    var queue = game.state.achievements.queue;
    if (!Array.isArray(queue)) return false;
    if (toast && toast.game === game && toast.el.isConnected) return false;
    if (!queue.length) return false;
    var a = byId(queue[0]);
    if (!a) { queue.shift(); Core.saveArchive(game.state); return pump(game); }
    var host = noticeHost(game);
    Core.clear(host);
    var el = Core.element("div", "pq-notice");
    el.setAttribute("data-pq-notice", a.id);
    var glyph = icon(TIERS[groupOf(a)].icon, "pq-notice__icon");
    if (glyph) el.appendChild(glyph);
    var text = Core.element("div", "pq-notice__text");
    text.appendChild(Core.element("strong", "pq-notice__title", "成就解锁 · " + a.name));
    text.appendChild(Core.element("span", "pq-notice__hint", a.cond + " · 可在荣耀殿堂领取 " + TIERS[a.tier].reward + " 金币"));
    el.appendChild(text);
    var close = Core.button("知道啦", "pq-btn pq-btn--sm pq-notice__close", function () { dismiss(game); });
    close.setAttribute("data-pq-notice-close", "");
    el.appendChild(close);
    host.appendChild(el);
    toast = { game: game, id: a.id, el: el };
    play("achievement");
    return true;
  }
  function dismiss(game) {
    if (!toast || (game && toast.game !== game)) return false;
    var owner = toast.game;
    var state = owner.state;
    if (state) {
      var queue = Array.isArray(state.achievements.queue) ? state.achievements.queue : [];
      var i = queue.indexOf(toast.id);
      if (i >= 0) queue.splice(i, 1);
      Core.saveArchive(state);
    }
    toast.el.remove();
    toast = null;
    pump(owner);
    return true;
  }
  // Esc 关通知：弹窗与试炼 / 裂隙等屏幕自己消费 Esc（preventDefault），这里只接没人要的那一下
  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || !toast || event.defaultPrevented) return;
    if (document.querySelector(".pq-modal-backdrop")) return;
    if (dismiss(null)) event.preventDefault();
  });

  /* ============================================================
   * 重新推导：对比上次看到的解锁集合 → 记录最近解锁（称号）+ 排队通知
   * ============================================================ */

  var seenState = null; // 上次推导时的档案对象；导入 / 新游戏换了对象就重新基线，不把旧档案的解锁当「新」
  var seenIndex = null;

  function sync(game) {
    var state = game && game.state;
    if (!state || typeof state !== "object") return [];
    var ids = evaluate(state).ids;
    var index = {};
    ids.forEach(function (id) { index[id] = true; });
    var fresh = [];
    if (seenState === state) {
      fresh = ids.filter(function (id) { return !seenIndex[id]; });
      if (fresh.length) {
        Core.ensureArchiveShape(state);
        state.achievements.stats.lastUnlock = fresh[fresh.length - 1];
        state.achievements.queue.push.apply(state.achievements.queue, fresh);
        Core.saveArchive(state);
      }
    }
    seenState = state;
    seenIndex = index;
    pump(game);
    return fresh;
  }
  Core.hooks.after("renderHud", sync); // 金币变动（试炼结算 / 实验室完成 / 集市购买）后重新推导

  /* ============================================================
   * 历史计数：试炼结算（掉落 / 逆风翻盘）、裂隙结算（掉落 / 速通）、待领取道具
   * ============================================================ */

  function record(game, write) {
    var state = game && game.state;
    if (!state || typeof state !== "object") return false;
    var patch = write(statsOf(state)); // 先用现有形状判断是否需要写，避免无谓补形 + 落盘
    if (!patch) return false;
    Core.ensureArchiveShape(state);
    patch(state.achievements.stats);
    Core.saveArchive(state);
    sync(game);
    return true;
  }

  if (window.PyQuestTrial && typeof window.PyQuestTrial.onResult === "function") {
    window.PyQuestTrial.onResult(function (ctx) {
      var game = ctx && ctx.game;
      if (!game) return;
      var r = ctx.result || {};
      var id = ctx.id;
      // drop.js 的监听先于本模块注册：dropHost 已渲染，data-pq-drop-result=hit 即本次真的掉了
      var hit = !!(ctx.dropHost && ctx.dropHost.querySelector('[data-pq-drop-result="hit"]'));
      record(game, function (stats) {
        var comeback = stats.comeback || {};
        var low = r.stars < 2;
        // 之前的最佳 <2★（breakdown.twoStar 只在 best.stars<2 时发；首试没有「之前」）而本次 3★，或早已记过低星 → 逆风翻盘
        var turned = r.stars === 3 && !r.firstAttempt && (comeback[id] === 1 || !!(r.breakdown && r.breakdown.twoStar > 0));
        if (!hit && !low && !turned) return null;
        return function (s) {
          if (hit) s.drops = (Number(s.drops) || 0) + 1;
          if (turned) s.comeback[id] = 2;
          else if (low && !s.comeback[id]) s.comeback[id] = 1;
        };
      });
    });
  }

  if (window.PyQuestRift && typeof window.PyQuestRift.onSettle === "function") {
    window.PyQuestRift.onSettle(function (ctx) {
      var game = ctx && ctx.game;
      if (!game) return;
      var r = ctx.result || {};
      var id = ctx.id;
      var hit = !!(ctx.outcome && ctx.outcome.dropped);
      // 结算页建好时会话仍在：remainingMs 就是提交那一刻的剩余时间
      var live = window.PyQuestRift.current(game);
      var left = live && typeof live.remainingMs === "number" ? live.remainingMs / 1000 : 0;
      var speed = !!r.completed && left >= 30;
      record(game, function (stats) {
        if (!hit && !(speed && !stats.speedRun[id])) return null;
        return function (s) {
          if (hit) s.drops = (Number(s.drops) || 0) + 1;
          if (speed) s.speedRun[id] = true;
        };
      });
    });
  }

  // 待领取道具领取后（drop.js 的弹窗按钮）没有金币变动、不会触发 renderHud：委托监听补一次
  document.addEventListener("click", function (event) {
    var target = event.target;
    var btn = target && target.closest ? target.closest("[data-pq-claim]") : null;
    var game = window.PyQuestGame && window.PyQuestGame.active;
    if (!btn || !game) return;
    setTimeout(function () { sync(game); }, 0);
  });

  window.PyQuestAchievements = {
    LIST: LIST,
    TIERS: TIERS,
    GROUPS: GROUPS,
    byId: byId,
    evaluate: evaluate,
    unlocked: unlocked,
    title: title,
    claim: claim,
    compassState: compassState,
    useCompass: useCompass,
    sync: sync,
    pump: pump,
    dismiss: dismiss,
    pending: function (state) { var q = state && state.achievements && state.achievements.queue; return Array.isArray(q) ? q.slice() : []; },
    ensureState: ensureState,
    validateArchive: validateArchive,
  };
})();
