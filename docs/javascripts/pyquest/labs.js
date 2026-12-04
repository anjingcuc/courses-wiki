/* ============================================================
 * labs.js — PyQuestLabs：实验室注册契约 + 中心场景框架 + labs 状态模块
 *            + 实验室总览（showLabs）/ 实验室屏幕（showLab）
 *
 * GDD §11：包装演示的场景 = iframe 演示 + 1 道验证题（答对才算完成，杜绝「点开即得」）；
 * 奖励首做 +50、重复 0。本文件只做「中心」，六个包装场景在 lab-wrapped.js，
 * 新建场景（#56 / #57）各自在 lab-*.js 里用下面的契约挂进来。
 *
 * ------------------------------------------------------------
 * 接缝（后续工单只依赖这里公开的东西）
 * ------------------------------------------------------------
 * 注册表
 *   PyQuestLabs.register({
 *     id,                       实验室 id（本文件预置 lab-m0 … lab-m7，与 REGIONS[].labModule 对应）
 *     module: "M1", region: "forge", title, eyebrow?, summary?,
 *     scenes?: [{ id, title, brief, hint?, explanation?, kind?, validateDraft?(scene, draft), showScene(lab, scene, frame) }]
 *   })   —— scenes 可省略（只注册 / 更新元数据，本文件的预置外壳就是这样）
 *   - 同 id 再次 register = 给已有实验室追加 / 替换场景（按场景 id），元数据有则覆盖——
 *     #56 / #57 这样给预置实验室补新场景，不必也不会动本文件。
 *   - 场景对象的这些字段被拷贝进注册表：id / title / brief / hint / explanation / kind（默认 "custom"，
 *     包装演示为 "wrapped"）/ validateDraft / showScene。
 *
 * 查询
 *   PyQuestLabs.all()                       有序实验室数组（M0→M7）
 *   PyQuestLabs.byId(id) → 实验室或 null
 *   PyQuestLabs.labForLevel(levelId)        关卡所属地区的实验室（level panel 入口用）
 *   PyQuestLabs.labForRegion(regionKey)
 *   PyQuestLabs.isUnlocked(state, lab)      解锁规则：所属地区任一关卡已解锁（PyQuestMap.isUnlocked）
 *   PyQuestLabs.progress(state, lab) → { done, total }
 *   PyQuestLabs.isComplete(state, lab)     注册表里每个场景都完成（total > 0）；总览卡片 / 实验室屏幕头部据此亮「已全部完成」
 *                                         徽章（[data-pq-lab-complete="true"] + [data-pq-lab-complete-badge]），关卡面板提示改说「已完成」
 *   PyQuestLabs.lockedHint(lab)             锁定提示文案（「完成 W01 试炼后开放」）
 *   PyQuestLabs.REWARD_FIRST = 50
 *
 * 场景框架（中心）
 *   frame = PyQuestLabs.sceneFrame(game, lab, scene)   建屏幕骨架（简报 / 操作区 / 反馈 / 解析 / 知识卷轴）
 *     frame.screen      <section class="pq-screen pq-lab pq-lab--scene" role="region" aria-label=场景标题>
 *     frame.brief       <p class="pq-lab-scene__brief">（已填 scene.brief）
 *     frame.challenge   <div data-pq-challenge> 操作区：showScene 往里建 DOM / iframe / 题目
 *     frame.feedback    <p role=status aria-live=polite data-pq-feedback>（答错时切 role=alert）
 *     frame.explanation <div data-pq-explanation hidden>
 *     frame.hint        <button data-pq-item="scroll"> 知识卷轴：持有（PyQuestEconomy.countOf）且场景有 hint 时可用，
 *                         点击消耗一张并 frame.revealHint(scene.hint)；否则 disabled（#53）
 *     frame.pass(msg)      答对：反馈 + PyQuestAudio.play('correct') + completeScene（发奖时再 play('coin')）
 *                         + 显示解析 + 底部「返回实验室 / 下一场景」
 *     frame.fail(msg, hint) 答错：反馈（role=alert）+ play('wrong')，可重试
 *     frame.explain(text)   显示解析
 *     frame.revealHint(text) 显示一次提示（知识卷轴；fail 传入 hint 时也会调）
 *     frame.finish()        收尾（pass 已自动调用）：有下一场景则渲染「下一场景」入口并把焦点移过去，
 *                          否则把焦点交还「返回实验室」；自定义场景一般不必直接调
 *   PyQuestLabs.recordAttempt(game, lab, scene)   attempts +1 并落盘（每次提交都调，含答错）
 *   PyQuestLabs.completeScene(game, lab, scene) → { coins }
 *       done = true；首次完成 +50（PyQuestCore.grantCoins，sceneId 进 rewarded），重复 0
 *   PyQuestLabs.saveDraft(game, lab, scene, draft) 每场景草稿持久化（null 清除）
 *   PyQuestLabs.seededShuffle(game, array)         用档案种子洗牌（推进 rngState，可复现）
 *   写档案前一律先 PyQuestCore.ensureArchiveShape(state)。
 *
 * 状态模块 'labs'（GDD §13）
 *   labs[labId] = { scenes: { [sceneId]: { done: false, attempts: 0 } }, rewarded: [], drafts: {} }
 *   validateArchive 拒绝：未知实验室 / 场景、负数、没有尝试却完成、未完成却发奖、非法草稿
 *   （场景自带 validateDraft 时一并调用）。
 *
 * 入口（不编辑 map.js / game.js）
 *   - hooks.after('showMap')：在 .pq-map__bar 追加「实验室」→ PyQuestGame.active.showLabs()
 *   - hooks.after('showLevelPanel')：启用 button[data-pq-action="labs"]（#pq-action-hint-labs 改为进度说明），
 *     点击关闭面板并打开该关所属地区的实验室，同时 archive.levelId = 该关
 *   - 屏幕：Game.prototype.showLabs() / showLab(labId, sceneId?)（game.js 约定的「新屏幕」接缝，
 *     从这里装到原型上，不包裹任何已有方法）；屏幕名已登记在 SCREEN_NAMES。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Campaign = window.PyQuestCampaign;
  if (!Core || !Campaign) { console.error("[pyquest] core.js / campaign.js 未加载"); return; }

  var REWARD_FIRST = 50;

  var isPlainObject = Core.isPlainObject;
  var isUint = Core.isUint;
  function invalid(message) { return new Core.ValidationError("档案损坏：" + message); }

  /* ============================================================
   * 注册表
   * ============================================================ */

  var labs = [];        // 有序：首次 register 的顺序
  var byIdMap = {};

  function register(def) {
    if (!def || typeof def.id !== "string" || !def.id) throw new TypeError("实验室需要字符串 id");
    // scenes 可省略：只注册 / 更新元数据（本文件的预置外壳），有则必须是数组
    var scenes = def.scenes === undefined || def.scenes === null ? [] : def.scenes;
    if (!Array.isArray(scenes)) throw new TypeError("实验室 " + def.id + " 需要 scenes 数组");
    var lab = byIdMap[def.id];
    if (!lab) {
      lab = { id: def.id, module: "", region: "", title: def.id, eyebrow: "", summary: "", scenes: [] };
      byIdMap[def.id] = lab;
      labs.push(lab);
    }
    ["module", "region", "title", "eyebrow", "summary"].forEach(function (key) {
      if (def[key] !== undefined && def[key] !== null) lab[key] = String(def[key]);
    });
    if (!lab.eyebrow) lab.eyebrow = lab.module + " · " + regionName(lab.region);
    scenes.forEach(function (scene) {
      if (!scene || typeof scene.id !== "string" || !scene.id) throw new TypeError("实验室 " + def.id + " 的场景需要字符串 id");
      if (typeof scene.showScene !== "function") throw new TypeError("场景 " + scene.id + " 需要 showScene(lab, scene, frame)");
      var copy = {
        id: scene.id,
        title: scene.title || scene.id,
        brief: scene.brief || "",
        hint: scene.hint || "",
        explanation: scene.explanation || "",
        kind: scene.kind || "custom",
        validateDraft: typeof scene.validateDraft === "function" ? scene.validateDraft : null,
        showScene: scene.showScene,
      };
      var index = -1;
      lab.scenes.forEach(function (s, i) { if (s.id === scene.id) index = i; });
      if (index >= 0) lab.scenes[index] = copy; else lab.scenes.push(copy);
    });
    return lab;
  }

  function regionName(regionKey) {
    var region = regionKey && Campaign.REGIONS[regionKey];
    return region ? region.name : "";
  }
  function byId(id) { return byIdMap[id] || null; }
  function all() { return labs.slice(); }
  function labForRegion(regionKey) {
    var region = regionKey && Campaign.REGIONS[regionKey];
    return region ? byIdMap["lab-" + region.labModule] || null : null;
  }
  function labForLevel(levelId) {
    var level = Campaign.levelById(levelId);
    return level ? labForRegion(level.region) : null;
  }
  function levelsOfLab(lab) {
    var region = lab && lab.region && Campaign.REGIONS[lab.region];
    return region && Array.isArray(region.levels) ? region.levels : [];
  }
  // 解锁规则（GDD / 工单）：所属地区任一关卡已解锁即开放；M0 的 W01 恒开放
  function isUnlocked(state, lab) {
    var Map = window.PyQuestMap;
    if (!Map || typeof Map.isUnlocked !== "function" || !state) return false;
    return levelsOfLab(lab).some(function (id) { return Map.isUnlocked(state, id); });
  }
  function lockedHint(lab) {
    var ids = levelsOfLab(lab);
    var prev = ids.length ? Campaign.prevLevel(ids[0]) : null;
    return prev ? "完成 " + Campaign.weekLabel(prev) + " 试炼后开放" : "尚未开放";
  }
  function progress(state, lab) {
    var entry = state && state.labs && state.labs[lab.id];
    var scenes = entry && isPlainObject(entry.scenes) ? entry.scenes : {};
    var done = 0;
    lab.scenes.forEach(function (scene) {
      var record = scenes[scene.id];
      if (record && record.done === true) done++;
    });
    return { done: done, total: lab.scenes.length };
  }
  // 「已全部完成」= 注册表里的每个场景都完成；没有场景的实验室谈不上完成
  function isComplete(state, lab) {
    var prog = progress(state, lab);
    return prog.total > 0 && prog.done === prog.total;
  }
  function completeBadge() {
    var badge = Core.element("span", "pq-lab-complete", "已全部完成");
    badge.setAttribute("data-pq-lab-complete-badge", "");
    return badge;
  }

  /* ============================================================
   * 'labs' 状态模块（GDD §13）
   * ============================================================ */

  function ensureLabEntry(lab, entry) {
    if (!isPlainObject(entry)) entry = {};
    if (!isPlainObject(entry.scenes)) entry.scenes = {};
    lab.scenes.forEach(function (scene) {
      var record = entry.scenes[scene.id];
      if (!isPlainObject(record)) record = entry.scenes[scene.id] = {};
      if (typeof record.done !== "boolean") record.done = false;
      if (!isUint(record.attempts)) record.attempts = 0;
    });
    if (!Array.isArray(entry.rewarded)) entry.rewarded = [];
    if (!isPlainObject(entry.drafts)) entry.drafts = {};
    return entry;
  }

  function ensureState(state) {
    if (!isPlainObject(state) || !isPlainObject(state.labs)) return state; // 核心已保证 labs 是对象
    labs.forEach(function (lab) { state.labs[lab.id] = ensureLabEntry(lab, state.labs[lab.id]); });
    return state;
  }

  function validateArchive(value) {
    if (!isPlainObject(value.labs)) throw invalid("实验室记录非法");
    Object.keys(value.labs).forEach(function (labId) {
      var lab = byIdMap[labId];
      if (!lab) throw invalid("未知实验室 " + labId);
      var entry = value.labs[labId];
      if (!isPlainObject(entry)) throw invalid("实验室 " + labId + " 的记录必须是对象");
      if (!isPlainObject(entry.scenes)) throw invalid("实验室 " + labId + " 的场景记录非法");
      var known = {};
      lab.scenes.forEach(function (scene) { known[scene.id] = scene; });
      Object.keys(entry.scenes).forEach(function (sceneId) {
        if (!known[sceneId]) throw invalid("实验室 " + labId + " 含未知场景 " + sceneId);
        var record = entry.scenes[sceneId];
        if (!isPlainObject(record)) throw invalid("场景 " + sceneId + " 的记录必须是对象");
        if (typeof record.done !== "boolean") throw invalid("场景 " + sceneId + " 的完成标记非法");
        if (!isUint(record.attempts)) throw invalid("场景 " + sceneId + " 的尝试次数必须是非负整数");
        if (record.done && record.attempts === 0) throw invalid("场景 " + sceneId + "：没有尝试却声称完成");
      });
      if (!Array.isArray(entry.rewarded) || entry.rewarded.some(function (id) { return typeof id !== "string"; })) {
        throw invalid("实验室 " + labId + " 的发奖记录非法");
      }
      entry.rewarded.forEach(function (sceneId) {
        var record = entry.scenes[sceneId];
        if (!record) throw invalid("实验室 " + labId + " 的发奖记录含未知场景 " + sceneId);
        if (!record.done) throw invalid("实验室 " + labId + "：场景 " + sceneId + " 未完成却声称已发奖");
      });
      if (!isPlainObject(entry.drafts)) throw invalid("实验室 " + labId + " 的草稿记录非法");
      Object.keys(entry.drafts).forEach(function (sceneId) {
        var scene = known[sceneId];
        if (!scene) throw invalid("实验室 " + labId + " 的草稿含未知场景 " + sceneId);
        var draft = entry.drafts[sceneId];
        if (draft !== null && !isPlainObject(draft)) throw invalid("场景 " + sceneId + " 的草稿非法");
        if (draft !== null && scene.validateDraft) scene.validateDraft(scene, draft); // 非法即 throw
      });
    });
    return value;
  }

  /* ============================================================
   * 八个模块实验室（GDD §11 原名；场景由 lab-wrapped.js / #56 / #57 追加）
   * ============================================================ */

  [
    { id: "lab-m0", module: "M0", region: "camp",    title: "提问工坊",   summary: "把模糊的愿望打磨成 AI 能接住的好问题：好问题三要素拼装，再给坏问题做诊断。" },
    { id: "lab-m1", module: "M1", region: "forge",   title: "解释器之旅", summary: "跟着 hello.py 走一遍字节码流水线，看清编译与解释各自在哪一步。" },
    { id: "lab-m2", module: "M2", region: "crown",   title: "对象空间",   summary: "在内存空间里看名字如何绑定对象、== 与 is 差在哪里，再亲手重排 Base64。" },
    { id: "lab-m3", module: "M3", region: "harbor",  title: "爬虫靶场",   summary: "在同一棵 DOM 树上练 CSS / XPath 选择器，再把一份带缺失的数据变形到能画图。" },
    { id: "lab-m4", module: "M4", region: "fort",    title: "工匠诊所",   summary: "虚拟环境诊所：用版本冲突探针理解依赖隔离，再给 AI 写的代码挑毛病。" },
    { id: "lab-m5", module: "M5", region: "spire",   title: "魔导工坊",   summary: "RAG 检索台与人肉 ReAct：把检索与推理拆开来，一步一步走一遍。" },
    { id: "lab-m6", module: "M6", region: "lair",    title: "联调哨塔",   summary: "联调三坑排查：CORS、字段、类型，在哨塔上逐一排雷。" },
    { id: "lab-m7", module: "M7", region: "triumph", title: "星象台",     summary: "在星象台上给能力模型配点，看清自己的进阶路线。" },
  ].forEach(register);

  Core.registerStateModule({ name: "labs", ensureState: ensureState, validateArchive: validateArchive });

  /* ============================================================
   * 实验室总览 showLabs：8 个模块实验室卡片（解锁状态 / 进度 / 即将开放）
   * ============================================================ */

  function accentOf(lab) {
    var region = lab.region && Campaign.REGIONS[lab.region];
    return region ? region.accent : "";
  }

  function showHub(game) {
    var state = game.state;
    var section = game.show("showLabs", "实验室", "labs");
    var head = Core.element("header", "pq-labs__head");
    head.appendChild(Core.element("h2", "pq-screen__title pq-display", "实验室"));
    head.appendChild(Core.element("p", "pq-labs__lead",
      "按模块设立的交互实验：每个场景先动手，再答一道验证题——答对才算完成，首次完成 +50 金币，重复完成不再发放。"));
    var back = Core.button("返回地图", "pq-btn pq-btn--ghost pq-btn--sm", function () { game.showMap(); });
    head.appendChild(back);
    section.appendChild(head);

    var grid = Core.element("div", "pq-labs__grid");
    grid.setAttribute("role", "list");
    grid.setAttribute("aria-label", "模块实验室");
    labs.forEach(function (lab) {
      var unlocked = isUnlocked(state, lab);
      var prog = progress(state, lab);
      var hasScenes = lab.scenes.length > 0;
      var complete = isComplete(state, lab);
      var card = Core.element("article", "pq-lab-card" + (unlocked ? " is-open" : " is-locked") + (hasScenes ? "" : " is-coming") + (complete ? " is-complete" : ""));
      card.setAttribute("role", "listitem");
      card.setAttribute("data-pq-lab", lab.id);
      card.setAttribute("data-pq-lab-state", unlocked ? "open" : "locked");
      card.setAttribute("data-pq-lab-scenes", String(lab.scenes.length));
      // 全部场景完成 → 卡片与实验室屏幕头部都亮「已全部完成」徽章（GDD §11：实验室全完成点亮徽章）
      if (complete) card.setAttribute("data-pq-lab-complete", "true");
      card.style.setProperty("--pq-accent", accentOf(lab));
      card.appendChild(Core.element("p", "pq-lab-card__eyebrow", lab.eyebrow));
      card.appendChild(Core.element("h3", "pq-lab-card__title pq-display", lab.title));
      if (complete) card.appendChild(completeBadge());
      card.appendChild(Core.element("p", "pq-lab-card__summary", lab.summary));
      var meta = Core.element("p", "pq-lab-card__meta", hasScenes ? "已完成 " + prog.done + " / " + prog.total : "即将开放");
      var hint = Core.element("p", "pq-lab-card__hint");
      if (!unlocked) hint.textContent = lockedHint(lab);
      else if (!hasScenes) hint.textContent = "场景正在筹备中，敬请期待";
      var foot = Core.element("div", "pq-lab-card__foot");
      var texts = Core.element("div", "pq-lab-card__texts");
      texts.appendChild(meta);
      texts.appendChild(hint);
      foot.appendChild(texts);
      if (unlocked && hasScenes) {
        var enter = Core.button(prog.done === prog.total ? "再逛逛" : "进入", "pq-btn pq-btn--sm pq-btn--primary", function () { game.showLab(lab.id); });
        enter.setAttribute("aria-label", "进入" + lab.title);
        foot.appendChild(enter);
      }
      card.appendChild(foot);
      grid.appendChild(card);
    });
    section.appendChild(grid);
    Core.hooks.runAfter("showLabs", game);
    return section;
  }

  /* ============================================================
   * 实验室屏幕 showLab(labId, sceneId?)：场景列表；带 sceneId 时直接进场景（见场景框架）
   * ============================================================ */

  function showLabScreen(game, labId, sceneId) {
    var lab = byId(labId);
    if (!lab) return showHub(game);
    if (sceneId) {
      var target = null;
      lab.scenes.forEach(function (scene) { if (scene.id === sceneId) target = scene; });
      if (target) return showSceneScreen(game, lab, target);
    }
    var state = game.state;
    var section = game.show("showLab", lab.title, "lab");
    section.setAttribute("data-pq-lab-id", lab.id);
    var head = Core.element("header", "pq-lab__head");
    head.style.setProperty("--pq-accent", accentOf(lab));
    var nav = Core.element("div", "pq-lab__nav");
    nav.appendChild(Core.button("返回地图", "pq-btn pq-btn--ghost pq-btn--sm", function () { game.showMap(); }));
    nav.appendChild(Core.button("实验室总览", "pq-btn pq-btn--ghost pq-btn--sm", function () { game.showLabs(); }));
    head.appendChild(nav);
    head.appendChild(Core.element("p", "pq-lab__eyebrow", lab.eyebrow));
    head.appendChild(Core.element("h2", "pq-screen__title pq-display", lab.title));
    head.appendChild(Core.element("p", "pq-lab__summary", lab.summary));
    var prog = progress(state, lab);
    head.appendChild(Core.element("p", "pq-lab__progress", "已完成 " + prog.done + " / " + prog.total));
    if (isComplete(state, lab)) {
      head.setAttribute("data-pq-lab-complete", "true");
      head.appendChild(completeBadge());
    }
    section.appendChild(head);

    var unlocked = isUnlocked(state, lab);
    var list = Core.element("div", "pq-lab__scenes");
    list.setAttribute("role", "list");
    list.setAttribute("aria-label", "实验场景");
    var entry = state.labs[lab.id] || { scenes: {} };
    lab.scenes.forEach(function (scene) {
      var record = entry.scenes[scene.id] || { done: false, attempts: 0 };
      var card = Core.element("article", "pq-lab-scene" + (record.done ? " is-done" : ""));
      card.setAttribute("role", "listitem");
      card.setAttribute("data-pq-scene", scene.id);
      card.setAttribute("data-pq-scene-state", record.done ? "done" : record.attempts > 0 ? "retry" : "todo");
      var texts = Core.element("div", "pq-lab-scene__texts");
      texts.appendChild(Core.element("h3", "pq-lab-scene__title pq-display", scene.title));
      texts.appendChild(Core.element("p", "pq-lab-scene__brief", scene.brief));
      texts.appendChild(Core.element("p", "pq-lab-scene__meta",
        record.done ? "已完成 · 尝试 " + record.attempts + " 次"
          : record.attempts > 0 ? "已尝试 " + record.attempts + " 次，验证题还未答对" : "未完成"));
      card.appendChild(texts);
      if (unlocked) {
        var label = record.done ? "再做一次" : record.attempts > 0 ? "继续" : "开始";
        card.appendChild(Core.button(label, "pq-btn pq-btn--sm pq-btn--primary", function () { game.showLab(lab.id, scene.id); }));
      }
      list.appendChild(card);
    });
    section.appendChild(list);
    if (!unlocked) section.appendChild(Core.element("p", "pq-lab__locked", lockedHint(lab)));
    if (!lab.scenes.length) section.appendChild(Core.element("p", "pq-lab__locked", "场景正在筹备中，敬请期待。"));
    Core.hooks.runAfter("showLab", game);
    return section;
  }

  /* ============================================================
   * 场景框架（中心）：所有场景共用 简报 / 操作区 / 侧栏 / 反馈 / 解析 / 知识卷轴
   * ============================================================ */

  function play(name) {
    var Audio = window.PyQuestAudio;
    if (Audio && typeof Audio.play === "function") {
      try { Audio.play(name); } catch (error) { console.error("[pyquest] audio.play", error); }
    }
  }

  function setFeedback(node, kind, text) {
    node.className = "pq-lab-scene__feedback is-" + kind;
    node.setAttribute("role", kind === "fail" ? "alert" : "status");
    node.setAttribute("aria-live", kind === "fail" ? "assertive" : "polite");
    node.textContent = text;
  }

  function nextSceneOf(lab, scene) {
    for (var i = 0; i < lab.scenes.length; i++) {
      if (lab.scenes[i].id === scene.id) return i + 1 < lab.scenes.length ? lab.scenes[i + 1] : null;
    }
    return null;
  }

  function recordAttempt(game, lab, scene) {
    Core.ensureArchiveShape(game.state);
    var record = game.state.labs[lab.id].scenes[scene.id];
    record.attempts += 1;
    Core.saveArchive(game.state);
    return record.attempts;
  }

  function completeScene(game, lab, scene) {
    Core.ensureArchiveShape(game.state);
    var entry = game.state.labs[lab.id];
    var record = entry.scenes[scene.id];
    record.done = true;
    if (record.attempts === 0) record.attempts = 1; // 自定义场景没调 recordAttempt 也要保持「完成 ⇒ 有尝试」一致
    var coins = 0;
    if (entry.rewarded.indexOf(scene.id) < 0) {
      entry.rewarded.push(scene.id);
      coins = Core.grantCoins(game.state, REWARD_FIRST); // 金币唯一出入口；grantCoins 已落盘并刷新 HUD
    } else {
      Core.saveArchive(game.state);
    }
    return { coins: coins, attempts: record.attempts };
  }

  function saveDraft(game, lab, scene, draft) {
    Core.ensureArchiveShape(game.state);
    var drafts = game.state.labs[lab.id].drafts;
    if (draft === null || draft === undefined) delete drafts[scene.id]; else drafts[scene.id] = draft;
    Core.saveArchive(game.state);
  }

  function seededShuffle(game, array) {
    Core.ensureArchiveShape(game.state);
    var out = Core.shuffle(game.state, array); // 推进 rngState 并落盘：同一档案洗出的顺序可复现
    Core.saveArchive(game.state);
    return out;
  }

  function buildFrame(game, lab, scene, section) {
    Core.ensureArchiveShape(game.state); // 下面读 labs（草稿 / 尝试）前先补形
    var head = Core.element("header", "pq-lab-scene__head");
    var back = Core.button("返回实验室", "pq-btn pq-btn--ghost pq-btn--sm", function () { game.showLab(lab.id); });
    head.appendChild(back);
    head.appendChild(Core.element("p", "pq-lab__eyebrow", lab.eyebrow + " · " + lab.title));
    head.appendChild(Core.element("h2", "pq-screen__title pq-display", scene.title));
    section.appendChild(head);

    var brief = Core.element("p", "pq-lab-scene__brief", scene.brief);
    var scrollNote = Core.element("span", "pq-lab-scene__scrollnote", "知识卷轴可揭示一次提示（集市有售）");
    scrollNote.id = "pq-lab-scrollnote-" + scene.id;
    var scroll = Core.button("知识卷轴", "pq-btn pq-btn--sm pq-lab-scene__scroll");
    scroll.setAttribute("data-pq-item", "scroll");
    scroll.setAttribute("aria-describedby", scrollNote.id);
    // #53（集市 / 道具）：持有知识卷轴且本任务有提示时可点；点击消耗一张（PyQuestEconomy.consume）并揭示提示。
    // 没有卷轴时保持禁用，说明指向集市。
    var scrollCount = window.PyQuestEconomy && typeof window.PyQuestEconomy.countOf === "function" ? window.PyQuestEconomy.countOf(game.state, "scroll") : 0;
    var scrollUsable = scrollCount > 0 && !!scene.hint;
    if (!scene.hint) scrollNote.textContent = "本任务没有可揭示的提示";
    else if (scrollCount > 0) scrollNote.textContent = "知识卷轴 · 剩余 " + scrollCount + " 张，点击揭示一次提示";
    scroll.disabled = !scrollUsable;
    if (scrollUsable) {
      scroll.addEventListener("click", function () {
        if (!window.PyQuestEconomy.consume(game.state, "scroll")) return;
        frame.revealHint(scene.hint);
        scroll.disabled = true;
        scrollNote.textContent = "已揭示提示 · 剩余 " + window.PyQuestEconomy.countOf(game.state, "scroll") + " 张";
      });
    }
    var briefRow = Core.element("div", "pq-lab-scene__briefrow");
    var scrollGroup = Core.element("div", "pq-lab-scene__scrollgroup");
    scrollGroup.appendChild(scroll);
    scrollGroup.appendChild(scrollNote);
    briefRow.appendChild(brief);
    briefRow.appendChild(scrollGroup);
    section.appendChild(briefRow);

    var body = Core.element("div", "pq-lab-scene__body");
    var challenge = Core.element("div", "pq-lab-scene__challenge");
    challenge.setAttribute("data-pq-challenge", "");
    var panel = Core.element("aside", "pq-lab-scene__panel");
    panel.setAttribute("aria-label", "任务与反馈");
    var controls = Core.element("div", "pq-lab-scene__controls");
    var hint = Core.element("p", "pq-lab-scene__hint");
    hint.setAttribute("data-pq-hint", "");
    hint.hidden = true;
    var feedback = Core.element("p", "pq-lab-scene__feedback");
    feedback.setAttribute("role", "status");
    feedback.setAttribute("aria-live", "polite");
    feedback.setAttribute("data-pq-feedback", "");
    var explanation = Core.element("div", "pq-lab-scene__explanation");
    explanation.setAttribute("data-pq-explanation", "");
    explanation.hidden = true;
    var actions = Core.element("div", "pq-lab-scene__actions");
    panel.appendChild(controls);
    panel.appendChild(feedback);
    panel.appendChild(hint);
    panel.appendChild(explanation);
    panel.appendChild(actions);
    body.appendChild(challenge);
    body.appendChild(panel);
    section.appendChild(body);

    var frame = {
      game: game, lab: lab, scene: scene,
      screen: section, brief: brief, challenge: challenge, panel: panel, controls: controls,
      feedback: feedback, hint: hint, explanation: explanation, actions: actions, scroll: scroll,
      passed: false,

      // 答对：反馈 + correct（发奖时再 coin）+ 完成落盘 + 解析 + 收尾动作
      pass: function (msg) {
        if (frame.passed) return;
        frame.passed = true;
        var result = completeScene(game, lab, scene);
        play("correct");
        if (result.coins > 0) play("coin");
        setFeedback(feedback, "pass", (msg || "完成！") + (result.coins > 0 ? " 首次完成，+" + result.coins + " 金币。" : ""));
        hint.hidden = true; // 答错时的提示不再相关，解析取而代之
        frame.explain(scene.explanation);
        section.setAttribute("data-pq-scene-state", "passed");
        frame.finish();
      },
      // 答错：反馈（alert）+ wrong；可重试
      fail: function (msg, hintText) {
        if (frame.passed) return;
        play("wrong");
        setFeedback(feedback, "fail", msg || "还不对，再试试。");
        if (hintText) frame.revealHint(hintText);
      },
      explain: function (text) {
        if (!text) return;
        Core.clear(explanation);
        explanation.hidden = false;
        explanation.appendChild(Core.element("h3", "pq-lab-scene__explanation-title", "解析"));
        explanation.appendChild(Core.element("p", "pq-serif", text)); // 解析用衬线（#78）
      },
      revealHint: function (text) {
        if (!text) return;
        hint.hidden = false;
        hint.textContent = text;
      },
      // 收尾：下一场景入口（有则聚焦），否则把焦点交还「返回实验室」
      finish: function () {
        Core.clear(actions);
        var next = nextSceneOf(lab, scene);
        var target = back;
        if (next) {
          var btn = Core.button("下一场景", "pq-btn pq-btn--primary", function () { game.showLab(lab.id, next.id); });
          btn.title = next.title;
          actions.appendChild(btn);
          target = btn;
        }
        if (typeof target.focus === "function") target.focus();
      },
    };
    return frame;
  }

  // 场景框架入口：建屏幕与骨架。showScene(lab, scene, frame) 往 frame.challenge / frame.controls 里建内容
  function sceneFrame(game, lab, scene) {
    var section = game.show("showLab", scene.title, "lab pq-lab--scene");
    section.setAttribute("data-pq-lab-id", lab.id);
    section.setAttribute("data-pq-scene-id", scene.id);
    section.setAttribute("data-pq-scene-state", "open");
    section.style.setProperty("--pq-accent", accentOf(lab));
    return buildFrame(game, lab, scene, section);
  }

  function showSceneScreen(game, lab, scene) {
    var frame = sceneFrame(game, lab, scene);
    scene.showScene(lab, scene, frame);
    Core.hooks.runAfter("showLab", game);
    return frame.screen;
  }

  /* ============================================================
   * 屏幕方法与入口（不编辑 game.js / map.js）
   * ============================================================ */

  var Game = window.PyQuestGame && window.PyQuestGame.Game;
  // game.js 约定的「新屏幕」接缝：在 Game.prototype 上加 showXxx()。game.js 是共享文件，
  // 所以从这里装；只加新方法，不包裹任何已有方法（已有则不覆盖）。
  if (Game) {
    if (typeof Game.prototype.showLabs !== "function") {
      Game.prototype.showLabs = function () { return showHub(this); };
    }
    if (typeof Game.prototype.showLab !== "function") {
      Game.prototype.showLab = function (labId, sceneId) { return showLabScreen(this, labId, sceneId); };
    }
  }

  // 地图工具条：「实验室」→ 总览
  Core.hooks.after("showMap", function (game) {
    var bar = game.screen.querySelector(".pq-map__bar");
    if (!bar) return;
    var btn = Core.button("实验室", "pq-btn pq-btn--ghost pq-btn--sm", function () { game.showLabs(); });
    btn.setAttribute("data-pq-labs-entry", "");
    bar.appendChild(btn);
  });

  // 关卡面板：启用占位的 button[data-pq-action="labs"]（map.js 生成时 disabled）。ctx.state 是关卡状态
  // 字符串，冒险档案在 ctx.game.state。关卡能开面板 ⇒ 所属实验室已解锁；场景未建的保留「即将开放」。
  Core.hooks.after("showLevelPanel", function (ctx) {
    if (!ctx || !ctx.dialog || !ctx.game) return;
    var game = ctx.game;
    var lab = labForLevel(ctx.id);
    var btn = ctx.dialog.querySelector('button[data-pq-action="labs"]');
    var hint = ctx.dialog.querySelector("#pq-action-hint-labs");
    if (!lab || !btn || !hint) return;
    var unlocked = isUnlocked(game.state, lab);
    if (!unlocked || !lab.scenes.length) {
      btn.disabled = true;
      hint.textContent = lab.title + " · " + (unlocked ? "即将开放" : lockedHint(lab));
      return;
    }
    var prog = progress(game.state, lab);
    // 全部场景完成 → 提示只说「已完成」（不再报 n / n）；没完成时报进度
    hint.textContent = lab.title + " · " + (prog.done === prog.total ? "已完成" : "已完成 " + prog.done + " / " + prog.total);
    btn.disabled = false;
    btn.textContent = prog.done === prog.total ? "再逛逛" : "进入";
    btn.addEventListener("click", function () {
      Core.ensureArchiveShape(game.state);
      game.state.levelId = ctx.id; // 进入某关的所属实验室 = 记录当前关卡
      Core.saveArchive(game.state);
      if (typeof ctx.close === "function") ctx.close();
      game.showLab(lab.id);
    });
  });

  window.PyQuestLabs = {
    REWARD_FIRST: REWARD_FIRST,
    register: register,
    all: all,
    byId: byId,
    labForLevel: labForLevel,
    labForRegion: labForRegion,
    isUnlocked: isUnlocked,
    lockedHint: lockedHint,
    progress: progress,
    isComplete: isComplete,
    showHub: showHub,
    sceneFrame: sceneFrame,
    recordAttempt: recordAttempt,
    completeScene: completeScene,
    saveDraft: saveDraft,
    seededShuffle: seededShuffle,
    ensureState: ensureState,
    validateArchive: validateArchive,
  };
})();
