/* ============================================================
 * drop.js — PyQuestDrop：掉落（GDD §9）+ 状态模块 'drops' + 地图「待领取」
 *
 * 触发规则（每次结算至多 1 次；全部随机数来自 PyQuestCore.random，从导出档案可逐位复现）
 *   roll(state, flags)   flags = { source: 'trial' | 'rift', firstAttempt, improved, perfect, rift }
 *     完美通关 / 首通 → 必掉；裂隙完成 → 60%；刷新最佳 → 60%；重打（无进步）→ 20%；裂隙未完成 → 不判定
 *   保底  drops.misses 在「可判定却没掉」的结算 +1，连续 3 次未掉后下一次必掉（不再消耗概率随机数）；掉落即清零
 *   池    WEIGHTS 里 available:true 的道具（加星卡与皮肤不进掉落；#58 翻开 compass 后自动加入）
 *   抽法  概率随机数 → 按权重累加抽 1 件 → 该类已满（持有上限 9）则在未满的类里重抽 1 次 → 全满进 drops.pending
 *         （永不折算金币）。消耗随机数的顺序固定：概率 → 抽取 →（重抽）
 *
 * ------------------------------------------------------------
 * 公开接口（#55 rift.js / #56 成就 / #58 / 测试只依赖这些）
 * ------------------------------------------------------------
 * PyQuestDrop.WEIGHTS / CHANCE / PITY —— 常量
 * PyQuestDrop.pool() → 当前可掉的目录项数组（PyQuestEconomy.CATALOG 的子集）
 * PyQuestDrop.roll(state, flags) → 结果对象；没有档案返回 null
 *   { source, rule, chance, eligible, guaranteed, forced, dropped, item, added, owned, pending, rerolled, first, misses }
 *   rule ∈ perfect | firstAttempt | rift | improved | replay；forced = 保底触发；item = 最终道具 id；
 *   rerolled / first = 重抽得到 / 原本抽到的已满道具；pending = 进了待领取
 * PyQuestDrop.grantItem(state, id, { reroll }) → 同上的入库部分 { item, added, owned, pending, rerolled, first }
 * PyQuestDrop.pending(state) → 待领取副本 [{ id, at }]
 * PyQuestDrop.claim(state, id) → { ok, reason, message, owned?, left? }：有空间才领取（addItem），已满则留在列表
 * PyQuestDrop.render(host, outcome) → div.pq-drop[data-pq-drop-result=hit|miss][data-pq-drop-item=<id>]
 *   掉落：图标 + 「掉落 · 名称 ×1」+ 来源（首通必掉 / 完美通关 · 必掉 / 刷新最佳 · 概率 60% / 重打 · 概率 20% /
 *   裂隙完成 · 概率 60% / 保底）+ 去向（道具栏 · 持有 n / 上限 | 已放入「待领取」）
 *   未掉落：「本次无掉落」+ 公开概率 + 「连续未掉 n 次，再 k 次必掉」
 * PyQuestDrop.syncEntry(game) → 刷新地图工具条「待领取」计数
 * 状态模块 'drops'：ensureState 把字符串条目规范成 { id, at }、丢弃未知条目；validateArchive 要求 misses 非负整数、
 *   pending 的每个 id 都是目录里可掉落的道具（加星卡 / 皮肤 / 未知 id 一律拒绝）
 *
 * 挂载
 *   PyQuestTrial.onResult(fn)：试炼结算页建好后 roll({ source:'trial', firstAttempt, improved, perfect }) 并渲染进
 *     ctx.dropHost（[data-pq-drop]）—— 试炼页的掉落挂载点由 trial.js 留好，这里只填
 *   hooks.after('showMap')：.pq-map__bar 追加 button[data-pq-drops-entry]「待领取」+ span[data-pq-pending-count]
 *     （有待领取才显示）→ 弹窗 ul[data-pq-pending-list] > li.pq-drops__item[data-pq-pending=<id>]，每件一个
 *     button[data-pq-claim=<id>]「领取」（aria-label「领取 <名称>」、aria-describedby 持有说明；已满时 aria-disabled + 说明）
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Economy = window.PyQuestEconomy;
  if (!Core || !Economy) { console.error("[pyquest] core.js / economy.js 未加载"); return; }

  // GDD §9 权重：解题卡 30 / 时间沙漏 25 / 双倍 15 / 知识卷轴 15 / 护盾 10 / 迷雾罗盘 5（键序即累加顺序）
  var WEIGHTS = { "solve-card": 30, "hourglass": 25, "double-coin": 15, "scroll": 15, "shield": 10, "compass": 5 };
  var CHANCE = { firstAttempt: 1, perfect: 1, improved: 0.6, rift: 0.6, replay: 0.2 };
  var PITY = 3;
  var LABEL = {
    perfect: "完美通关 · 必掉",
    firstAttempt: "首通必掉",
    rift: "裂隙完成 · 概率 60%",
    improved: "刷新最佳 · 概率 60%",
    replay: "重打 · 概率 20%",
    pity: "保底 · 连续 3 次未掉后必掉",
    ineligible: "完成裂隙后掉落概率 60%",
  };

  function isUint(value) {
    return typeof value === "number" && isFinite(value) && value >= 0 && Math.floor(value) === value;
  }
  function invalid(message) { return new Core.ValidationError("档案损坏：" + message); }
  function merge(target, extra) {
    Object.keys(extra).forEach(function (key) { target[key] = extra[key]; });
    return target;
  }
  function play(name) {
    var audio = window.PyQuestAudio;
    if (audio && typeof audio.play === "function") audio.play(name);
  }
  function icon(name, className) {
    var art = window.PyQuestArt;
    return art && art.iconNames.indexOf(name) >= 0 ? art.icon(name, className) : null;
  }
  function entryId(entry) {
    return typeof entry === "string" ? entry : entry && typeof entry === "object" && !Array.isArray(entry) ? entry.id : null;
  }
  function droppable(id) { return typeof id === "string" && Object.prototype.hasOwnProperty.call(WEIGHTS, id); }
  function percent(chance) { return Math.round(chance * 100); }
  var pendingSeq = 0; // 待领取弹窗里每件道具的说明 id（同一道具可能待领多件）

  /* ============================================================
   * 判定与抽取
   * ============================================================ */

  // 可掉落的类：WEIGHTS 里已在集市开卖的道具（available:true）
  function pool() {
    return Object.keys(WEIGHTS).map(function (id) { return Economy.itemById(id); })
      .filter(function (item) { return !!item && !!item.available; });
  }

  // 按权重累加抽 1 件（消耗 1 个随机数）；items 非空
  function weightedPick(state, items) {
    var total = 0;
    items.forEach(function (item) { total += WEIGHTS[item.id]; });
    var r = Core.random(state) * total;
    for (var i = 0; i < items.length; i++) {
      r -= WEIGHTS[items[i].id];
      if (r < 0) return items[i];
    }
    return items[items.length - 1];
  }

  function chanceFor(flags) {
    var f = flags || {};
    if (f.source === "rift") return { kind: "rift", chance: CHANCE.rift, eligible: !!f.rift };
    if (f.perfect) return { kind: "perfect", chance: CHANCE.perfect, eligible: true };
    if (f.firstAttempt) return { kind: "firstAttempt", chance: CHANCE.firstAttempt, eligible: true };
    if (f.improved) return { kind: "improved", chance: CHANCE.improved, eligible: true };
    return { kind: "replay", chance: CHANCE.replay, eligible: true };
  }

  function pushPending(state, id) {
    state.drops.pending.push({ id: id, at: new Date().toISOString() });
  }

  // 入库：上限 9 → 重抽未满的类 → 全满进待领取（永不折算金币）。reroll:false 时满则直接待领取
  function grantItem(state, id, options) {
    var item = Economy.itemById(id);
    var out = { item: id || null, added: 0, owned: 0, pending: false, rerolled: false, first: null };
    if (!state || !item || item.skin || !droppable(id)) return out;
    Core.ensureArchiveShape(state);
    out.added = Economy.addItem(state, id, 1);
    if (out.added > 0) { out.owned = Economy.countOf(state, id); return out; }
    var open = pool().filter(function (it) { return Economy.countOf(state, it.id) < it.cap; });
    if (!open.length || !options || options.reroll === false) {
      pushPending(state, id);
      Core.saveArchive(state);
      return merge(out, { pending: true });
    }
    var again = weightedPick(state, open);
    Economy.addItem(state, again.id, 1);
    return { item: again.id, added: 1, owned: Economy.countOf(state, again.id), pending: false, rerolled: true, first: id };
  }

  // 一次结算至多调用一次：判定 → 抽取 → 入库；结果对象见头注释
  function roll(state, flags) {
    if (!state || typeof state !== "object") return null;
    Core.ensureArchiveShape(state);
    var rule = chanceFor(flags);
    var out = {
      source: (flags && flags.source) || "trial", rule: rule.kind, chance: rule.chance, eligible: rule.eligible,
      guaranteed: rule.eligible && rule.chance >= 1, forced: false, dropped: false,
      item: null, added: 0, owned: 0, pending: false, rerolled: false, first: null, misses: state.drops.misses,
    };
    if (!rule.eligible) return out; // 不判定：不动随机数，也不动保底计数
    var items = pool();
    if (!items.length) return out; // 没有可掉的道具（所有类都未开卖）
    var forced = state.drops.misses >= PITY; // 连续 3 次未掉：必掉，不再掷概率
    var hit = out.guaranteed || forced || Core.random(state) < rule.chance;
    if (!hit) {
      state.drops.misses += 1;
      Core.saveArchive(state);
      out.misses = state.drops.misses;
      return out;
    }
    var pick = weightedPick(state, items);
    var grant = grantItem(state, pick.id, { reroll: true });
    state.drops.misses = 0;
    Core.saveArchive(state);
    return merge(out, {
      dropped: true, forced: forced && !out.guaranteed, misses: 0,
      item: grant.item, added: grant.added, owned: grant.owned, pending: grant.pending, rerolled: grant.rerolled, first: grant.first,
    });
  }

  function pending(state) {
    var list = state && state.drops && Array.isArray(state.drops.pending) ? state.drops.pending : [];
    return list.map(function (entry) {
      var id = entryId(entry);
      return { id: id, at: typeof entry === "object" && entry && typeof entry.at === "string" ? entry.at : "" };
    });
  }

  // 领取：有空间才入道具栏（addItem），否则留在列表并说明原因
  function claim(state, id) {
    if (!state || typeof state !== "object") return { ok: false, reason: "unknown", message: "没有冒险档案" };
    Core.ensureArchiveShape(state);
    var list = state.drops.pending;
    var index = -1;
    for (var i = 0; i < list.length; i++) { if (entryId(list[i]) === id) { index = i; break; } }
    var item = Economy.itemById(id);
    if (index < 0 || !item) return { ok: false, reason: "missing", message: "待领取列表里没有这件道具" };
    if (Economy.countOf(state, id) >= item.cap) {
      return { ok: false, reason: "full", message: item.name + "已满（持有上限 " + item.cap + "）：先用掉一些再来领取" };
    }
    if (!Economy.addItem(state, id, 1)) {
      return { ok: false, reason: "full", message: item.name + "已满（持有上限 " + item.cap + "）：先用掉一些再来领取" };
    }
    list = state.drops.pending; // addItem 内部的补形可能换过数组：以当前列表为准
    index = -1;
    for (var j = 0; j < list.length; j++) { if (entryId(list[j]) === id) { index = j; break; } }
    if (index >= 0) list.splice(index, 1);
    Core.saveArchive(state);
    return { ok: true, reason: "", message: "已领取 " + item.name + "，放入道具栏", owned: Economy.countOf(state, id), left: list.length };
  }

  /* ============================================================
   * 渲染
   * ============================================================ */

  function pityNote(misses) {
    if (misses >= PITY) return "已连续 " + misses + " 次未掉，下次结算必掉";
    return "连续未掉 " + misses + " 次，再 " + (PITY - misses) + " 次必掉";
  }

  function render(host, outcome) {
    if (!host || !outcome) return null;
    Core.clear(host);
    var dropped = !!outcome.dropped;
    var item = dropped ? Economy.itemById(outcome.item) : null;
    var card = Core.element("div", "pq-drop " + (dropped ? "is-hit" : "is-miss"));
    card.setAttribute("data-pq-drop-result", dropped ? "hit" : "miss");
    if (item) card.setAttribute("data-pq-drop-item", item.id);
    var glyph = icon(dropped && item ? item.id : "phantom", "pq-drop__icon");
    if (glyph) card.appendChild(glyph);
    var text = Core.element("span", "pq-drop__text");
    var source = !dropped && outcome.eligible === false ? LABEL.ineligible
      : dropped && outcome.forced ? LABEL.pity : LABEL[outcome.rule] || "";
    text.appendChild(Core.element("span", "pq-drop__title", dropped ? "掉落 · " + (item ? item.name : outcome.item) + " ×1" : "本次无掉落"));
    text.appendChild(Core.element("span", "pq-drop__source", source));
    card.appendChild(text);
    var note;
    if (dropped) {
      var first = outcome.rerolled && outcome.first ? Economy.itemById(outcome.first) : null;
      note = outcome.pending ? "道具栏已满，已放入「待领取」（地图工具条可领取）"
        : "已放入道具栏 · 持有 " + outcome.owned + " / " + (item ? item.cap : 9)
          + (first ? "（" + first.name + " 已满，重抽得到）" : "");
    } else if (outcome.eligible === false) {
      note = "答完全部题目才算完成裂隙";
    } else {
      note = "掉落概率 " + percent(outcome.chance) + "% · " + pityNote(outcome.misses);
    }
    card.appendChild(Core.element("span", "pq-drop__note", note));
    host.appendChild(card);
    return card;
  }

  /* ============================================================
   * 地图工具条「待领取」与弹窗
   * ============================================================ */

  function entryButton(game) {
    return game && game.screen ? game.screen.querySelector("[data-pq-drops-entry]") : null;
  }

  function syncEntry(game) {
    var btn = entryButton(game);
    if (!btn) return false;
    var n = pending(game.state).length;
    btn.hidden = n === 0;
    btn.querySelector("[data-pq-pending-count]").textContent = String(n);
    btn.setAttribute("aria-label", "待领取的掉落 " + n + " 件");
    return true;
  }

  function openPending(game) {
    var list = Core.element("ul", "pq-drops__list");
    list.setAttribute("data-pq-pending-list", "");
    var status = Core.element("p", "pq-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.setAttribute("data-pq-status", "");
    var alertBox = Core.element("p", "pq-alert");
    alertBox.setAttribute("role", "alert");
    alertBox.setAttribute("data-pq-alert", "");
    var content = Core.element("div");
    content.appendChild(Core.element("p", "pq-drops__lead", "道具栏满时掉落的道具暂存在这里：腾出空间后即可领取。待领取不会过期，也不会折算金币。"));
    content.appendChild(list);
    content.appendChild(status);
    content.appendChild(alertBox);
    var api = Core.openModal({
      title: "待领取的掉落",
      content: content,
      host: game.modalHost,
      actions: [{ label: "关闭", className: "pq-btn pq-btn--ghost" }],
    });
    api.dialog.classList.add("pq-modal--drops");

    function renderList() {
      Core.clear(list);
      var items = pending(game.state);
      if (!items.length) { list.appendChild(Core.element("li", "pq-drops__empty", "没有待领取的道具。")); return; }
      items.forEach(function (entry) {
        var item = Economy.itemById(entry.id);
        if (!item) return;
        var owned = Economy.countOf(game.state, item.id);
        var full = owned >= item.cap;
        var li = Core.element("li", "pq-drops__item");
        li.setAttribute("data-pq-pending", item.id);
        var glyph = icon(item.id, "pq-drops__item-icon");
        if (glyph) li.appendChild(glyph);
        var body = Core.element("span", "pq-drops__item-body");
        body.appendChild(Core.element("span", "pq-drops__item-name", item.name));
        var ownedId = "pq-drops-owned-" + (++pendingSeq);
        var ownedText = Core.element("span", "pq-drops__item-owned", "持有 " + owned + " / " + item.cap + (full ? " · 已满，先腾出空间" : ""));
        ownedText.id = ownedId;
        body.appendChild(ownedText);
        li.appendChild(body);
        var btn = Core.button("领取", "pq-btn pq-btn--sm pq-btn--primary");
        btn.setAttribute("data-pq-claim", item.id);
        btn.setAttribute("aria-describedby", ownedId);
        btn.setAttribute("aria-label", "领取 " + item.name);
        btn.setAttribute("aria-disabled", full ? "true" : "false"); // 不设 disabled：键盘仍能聚焦读到原因
        btn.addEventListener("click", function () {
          var result = claim(game.state, item.id);
          if (result.ok) {
            play("coin");
            status.textContent = result.message;
            alertBox.textContent = "";
            syncEntry(game);
            renderList();
            var next = list.querySelector("[data-pq-claim]") || api.dialog.querySelector(".pq-modal__actions button");
            if (next) next.focus(); // 领走一行后焦点落到下一件（或「关闭」）
          } else {
            play("error");
            alertBox.textContent = result.message;
          }
        });
        li.appendChild(btn);
        list.appendChild(li);
      });
    }
    renderList();
    return api;
  }

  /* ============================================================
   * 挂载：试炼结算钩子 + 地图工具条
   * ============================================================ */

  if (window.PyQuestTrial && typeof window.PyQuestTrial.onResult === "function") {
    window.PyQuestTrial.onResult(function (ctx) {
      if (!ctx || !ctx.game || !ctx.game.state) return;
      var r = ctx.result || {};
      var outcome = roll(ctx.game.state, { source: "trial", firstAttempt: !!r.firstAttempt, improved: !!r.improved, perfect: !!r.perfect });
      if (ctx.dropHost) render(ctx.dropHost, outcome);
      syncEntry(ctx.game);
    });
  }

  Core.hooks.after("showMap", function (game) {
    var bar = game.screen.querySelector(".pq-map__bar");
    if (!bar) return;
    var btn = Core.button("待领取", "pq-btn pq-btn--ghost pq-btn--sm pq-drops__entry", function () { openPending(game); });
    btn.setAttribute("data-pq-drops-entry", "");
    btn.hidden = true; // 有待领取才显示（ rift.css：.pq-drops__entry[hidden]{display:none}）
    var count = Core.element("span", "pq-drops__count", "0");
    count.setAttribute("data-pq-pending-count", "");
    count.setAttribute("aria-hidden", "true");
    btn.appendChild(count);
    bar.appendChild(btn);
    syncEntry(game);
  });

  /* ============================================================
   * 状态模块 'drops'
   * ============================================================ */

  function ensureState(state) {
    if (!state || !state.drops || !Array.isArray(state.drops.pending)) return;
    var out = [];
    state.drops.pending.forEach(function (entry) {
      var id = entryId(entry);
      if (!droppable(id) || !Economy.itemById(id)) return; // 未知条目丢弃（导入时 validate 已拒绝）
      out.push(typeof entry === "string" ? { id: id, at: "" } : { id: id, at: typeof entry.at === "string" ? entry.at : "" });
    });
    // 只在形状真的变化时才换数组：别让正在持有旧列表引用的调用方（claim）失联
    if (JSON.stringify(out) !== JSON.stringify(state.drops.pending)) state.drops.pending = out;
  }

  function validateArchive(value) {
    if (!isUint(value.drops.misses)) throw invalid("掉落保底计数必须是非负整数");
    if (!Array.isArray(value.drops.pending)) throw invalid("待领取列表非法");
    value.drops.pending.forEach(function (entry) {
      var id = entryId(entry);
      if (!droppable(id) || !Economy.itemById(id)) throw invalid("待领取的道具不是可掉落的道具：" + id);
      if (typeof entry === "object" && entry.at !== undefined && typeof entry.at !== "string") throw invalid("待领取记录的时间非法");
    });
  }
  Core.registerStateModule({ name: "drops", ensureState: ensureState, validateArchive: validateArchive });

  window.PyQuestDrop = {
    WEIGHTS: WEIGHTS,
    CHANCE: CHANCE,
    PITY: PITY,
    LABEL: LABEL,
    pool: pool,
    roll: roll,
    grantItem: grantItem,
    pending: pending,
    claim: claim,
    render: render,
    syncEntry: syncEntry,
    openPending: openPending,
    ensureState: ensureState,
    validateArchive: validateArchive,
  };
})();
