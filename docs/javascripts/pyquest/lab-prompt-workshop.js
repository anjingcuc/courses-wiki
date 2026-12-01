/* ============================================================
 * lab-prompt-workshop.js — 提问工坊（lab-m0）的两个新建场景（#56）
 *   ① m0-prompt-build    好问题三要素拼装：从零件库挑卡片装进 上下文 / 具体目标 / 约束条件 三个槽位
 *   ② m0-prompt-diagnose 坏问题诊断：三道坏问题，判断缺了哪一项要素、哪种修法对症
 *
 * 内容依据：W01 课件「怎么向 AI 提问」与「好问题的三要素」两页——
 *   坏问题「帮我写个学生成绩统计脚本」：没说语言、没说数据格式、没说输出长什么样；
 *   好问题「我用 Python，有一份 JSON 格式的学生成绩数据，想按班级分组计算平均分并排序输出，用注释说明每一步」；
 *   三要素 = 上下文（我在用什么、数据长什么样）＋ 具体目标（要它产出什么）＋ 约束条件（语言 / 格式 / 范围）。
 *
 * 通过 PyQuestLabs.register({ id, scenes }) 追加到 labs.js 预置的 lab-m0，不动中心文件。
 * 题目、零件与解析只在本文件（闭包），注册表只拷贝契约字段。
 *
 * 草稿（archive.labs['lab-m0'].drafts[sceneId]，形状由各场景的 validateDraft 校验）
 *   拼装  { order: number[7], slots: { context, goal, constraint: 卡片 id | null } }
 *         order = 展示位 → 零件下标 的排列（档案种子洗出，刷新不变）
 *   诊断  { round: 0–2, answers: [{ elem: 0–2|null, fix: 0–2|null, fixOrder: number[3]|null } × 3] }
 *         elem = 所缺要素下标（按三要素固定顺序）；fix = 修法下标（0 为对症修法，展示位由 fixOrder 决定）
 *
 * 交互与无障碍：拼装的槽位是拖放目标，但每张卡片都是按钮（Enter 拿起 / 再按放下），
 * 每个槽位有「放入」按钮——纯键盘可完成；诊断用原生 radio 组（方向键组内移动）。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Labs = window.PyQuestLabs;
  if (!Core || !Labs) { console.error("[pyquest] core.js / labs.js 未加载"); return; }

  function isUint(value) { return typeof value === "number" && isFinite(value) && value >= 0 && Math.floor(value) === value; }
  function isPlainObject(value) { return typeof value === "object" && value !== null && !Array.isArray(value); }
  function bad(message) { return new Error("草稿" + message); }
  function play(name) {
    var Audio = window.PyQuestAudio;
    if (Audio && typeof Audio.play === "function") {
      try { Audio.play(name); } catch (error) { console.error("[pyquest] audio.play", error); }
    }
  }
  // 中途答对（场景未完成）时清掉上一轮答错的 alert，避免过期的红色反馈一直挂着
  function clearFeedback(frame) {
    frame.feedback.className = "pq-lab-scene__feedback";
    frame.feedback.setAttribute("role", "status");
    frame.feedback.setAttribute("aria-live", "polite");
    frame.feedback.textContent = "";
    frame.hint.hidden = true;
  }
  function byId(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  /* ============================================================
   * ① 好问题三要素拼装
   * ============================================================ */

  var SLOTS = [
    { key: "context", name: "上下文", ask: "我在用什么、数据长什么样" },
    { key: "goal", name: "具体目标", ask: "要它产出什么" },
    { key: "constraint", name: "约束条件", ask: "语言 / 格式 / 范围" },
  ];
  // good = 够具体（说清了、可验证）；!good = 同一类要素但模糊（或根本不是要素的客套话）
  var CARDS = [
    { id: "c1", slot: "context", good: true, text: "我用 Python，手上有一份 JSON 格式的学生成绩数据，字段有班级、姓名、分数" },
    { id: "c2", slot: "context", good: false, text: "我有一些成绩数据", why: "没说语言、没说数据格式、字段叫什么" },
    { id: "g1", slot: "goal", good: true, text: "想按班级分组算出平均分，再按平均分从高到低排序输出" },
    { id: "g2", slot: "goal", good: false, text: "帮我写个成绩统计脚本", why: "没说要产出什么、输出长什么样，做没做到没法验证" },
    { id: "k1", slot: "constraint", good: true, text: "用注释说明每一步，只依赖 pandas 和标准库" },
    { id: "k2", slot: "constraint", good: false, text: "写得好看一点", why: "「好看」无法验证，AI 不知道怎么算达标" },
    { id: "x1", slot: null, good: false, text: "拜托了，尽量认真一点", why: "客套话不是要素：没有告诉 AI 任何关于上下文、目标或约束的信息" },
  ];
  var BUILD_HINT = "三要素：上下文（我在用什么、数据长什么样）＋ 具体目标（要它产出什么）＋ 约束条件（语言 / 格式 / 范围）。" +
    "逐张读零件：先问它属于哪一项，再问它够不够具体——说不清产出什么、无法验证的，就是模糊的。";

  function validateBuildDraft(scene, draft) {
    if (!Array.isArray(draft.order) || draft.order.length !== CARDS.length) throw bad("的零件顺序必须是 " + CARDS.length + " 项");
    var seen = {};
    draft.order.forEach(function (n) {
      if (!isUint(n) || n >= CARDS.length || seen[n]) throw bad("的零件顺序不是 0–" + (CARDS.length - 1) + " 的排列");
      seen[n] = true;
    });
    if (!isPlainObject(draft.slots)) throw bad("的槽位必须是对象");
    SLOTS.forEach(function (slot) {
      var value = draft.slots[slot.key];
      if (value === null || value === undefined) return;
      if (typeof value !== "string" || !byId(CARDS, value)) throw bad("的【" + slot.key + "】槽位引用了未知零件");
    });
  }

  function buildShowScene(lab, scene, frame) {
    var game = frame.game;
    Core.ensureArchiveShape(game.state);
    var draft = game.state.labs[lab.id].drafts[scene.id];
    if (!draft) {
      // 零件乱序展示：顺序由档案种子洗出并立刻记入草稿，刷新后不变
      draft = { order: Labs.seededShuffle(game, CARDS.map(function (_, i) { return i; })), slots: { context: null, goal: null, constraint: null } };
      Labs.saveDraft(game, lab, scene, draft);
    }
    var picked = null;       // 已「拿起」的卡片 id（拖拽开始或 Enter 切换）
    var cardNodes = {};      // 卡片 id → 零件库里的按钮
    var slotBodies = {};     // 槽位 key → 槽位正文（芯片 + 放入按钮）
    var placeButtons = {};

    var root = Core.element("div", "pq-pw");
    var preview = Core.element("p", "pq-pw__preview");
    preview.setAttribute("data-pq-preview", "");
    var slotsBox = Core.element("div", "pq-pw__slots");
    slotsBox.setAttribute("role", "group");
    slotsBox.setAttribute("aria-label", "问题框架：三个要素槽位");
    SLOTS.forEach(function (slot) {
      var box = Core.element("div", "pq-pw__slot");
      box.setAttribute("data-pq-slot", slot.key);
      box.setAttribute("data-pq-filled", "false");
      box.appendChild(Core.element("span", "pq-pw__slot-name", slot.name));
      box.appendChild(Core.element("span", "pq-pw__slot-ask", slot.ask));
      var body = Core.element("div", "pq-pw__slot-body");
      slotBodies[slot.key] = body;
      box.appendChild(body);
      // 拖放目标：卡片拖到槽位上放下
      box.addEventListener("dragover", function (event) {
        if (!carriesCard(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        box.classList.add("is-drop");
      });
      box.addEventListener("dragleave", function () { box.classList.remove("is-drop"); });
      box.addEventListener("drop", function (event) {
        event.preventDefault();
        box.classList.remove("is-drop");
        var id = droppedCard(event);
        if (id) place(id, slot.key, false);
      });
      slotsBox.appendChild(box);
    });
    var bin = Core.element("div", "pq-pw__bin");
    bin.setAttribute("role", "group");
    bin.setAttribute("aria-label", "零件库");
    draft.order.forEach(function (index) {
      var card = CARDS[index];
      var btn = Core.button("", "pq-pw__card");
      btn.setAttribute("data-pq-card", card.id);
      btn.setAttribute("draggable", "true");
      btn.setAttribute("aria-pressed", "false");
      btn.appendChild(Core.element("span", "pq-pw__card-text", card.text));
      btn.addEventListener("click", function () {
        if (frame.passed) return;
        picked = picked === card.id ? null : card.id; // Enter / 点击：拿起，再按一次放下
        sync();
      });
      btn.addEventListener("keydown", function (event) {
        // 零件库内方向键移动焦点（roving），与拖拽等价的键盘路径
        var delta = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
        if (!delta) return;
        var visible = draft.order.map(function (i) { return cardNodes[CARDS[i].id]; }).filter(function (node) { return !node.hidden; });
        var at = visible.indexOf(btn);
        if (at < 0) return;
        event.preventDefault();
        var next = visible[(at + delta + visible.length) % visible.length];
        if (next) next.focus();
      });
      btn.addEventListener("dragstart", function (event) {
        picked = card.id;
        event.dataTransfer.setData("text/plain", card.id);
        event.dataTransfer.effectAllowed = "move";
        sync();
      });
      btn.addEventListener("dragend", function () { picked = null; sync(); });
      cardNodes[card.id] = btn;
      bin.appendChild(btn);
    });
    // 拖回零件库 = 从槽位取回
    bin.addEventListener("dragover", function (event) { if (carriesCard(event)) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } });
    bin.addEventListener("drop", function (event) {
      event.preventDefault();
      var id = droppedCard(event);
      if (id) removeFromSlot(id, false);
    });
    root.appendChild(preview);
    root.appendChild(slotsBox);
    root.appendChild(Core.element("p", "pq-pw__bin-title", "零件库：拿起一张卡片，放进上面的槽位（可拖拽；也可按 Enter 拿起，再按槽位上的「放入」）"));
    root.appendChild(bin);
    frame.challenge.appendChild(root);

    // 透明规则：三条判定在提交后逐条显示，答对答错都看得到依据
    var rules = Core.element("ul", "pq-pw__rules");
    rules.setAttribute("data-pq-rules", "");
    rules.hidden = true;
    [["elements", "三要素齐全：说清了用什么、数据长什么样 / 要产出什么 / 语言·格式·范围"],
     ["task", "具体目标可验证：说清了要产出什么、长什么样"],
     ["constraints", "约束明确：语言 / 格式 / 范围"]].forEach(function (pair) {
      var li = Core.element("li", "pq-pw__rule");
      li.setAttribute("data-pq-rule", pair[0]);
      li.setAttribute("data-pq-ok", "false");
      li.appendChild(Core.element("span", "pq-pw__rule-mark", "✗"));
      li.appendChild(Core.element("span", "pq-pw__rule-text", pair[1]));
      rules.appendChild(li);
    });
    var submit = Core.button("交给小蟒", "pq-btn pq-btn--primary pq-pw__submit");
    submit.addEventListener("click", function () {
      if (frame.passed) return;
      Labs.recordAttempt(game, lab, scene);
      var verdict = judge(draft.slots);
      renderRules(rules, verdict);
      if (verdict.ok) {
        frame.pass("拼好了！三要素齐全，AI 一次就能接住这个问题。");
        lockBuild();
      } else {
        frame.fail(verdict.message, BUILD_HINT);
      }
    });
    frame.controls.appendChild(rules);
    frame.controls.appendChild(submit);

    function carriesCard(event) { return !!event.dataTransfer; }
    function droppedCard(event) {
      try { return event.dataTransfer ? event.dataTransfer.getData("text/plain") : ""; } catch (error) { return ""; }
    }
    function slotOf(id) {
      for (var i = 0; i < SLOTS.length; i++) if (draft.slots[SLOTS[i].key] === id) return SLOTS[i].key;
      return null;
    }
    function place(id, key, moveFocus) {
      if (frame.passed || !byId(CARDS, id)) return;
      var from = slotOf(id);
      if (from) draft.slots[from] = null;
      draft.slots[key] = id;
      picked = null;
      Labs.saveDraft(game, lab, scene, draft);
      sync();
      if (moveFocus) focusBin();
    }
    function removeFromSlot(id, moveFocus) {
      var from = slotOf(id);
      if (!from) return;
      draft.slots[from] = null;
      picked = null;
      Labs.saveDraft(game, lab, scene, draft);
      sync();
      if (moveFocus && cardNodes[id]) cardNodes[id].focus();
    }
    function focusBin() {
      var next = draft.order.map(function (i) { return cardNodes[CARDS[i].id]; }).filter(function (node) { return !node.hidden; })[0];
      if (next) next.focus(); else submit.focus();
    }
    function makeChip(card) {
      var chip = Core.element("div", "pq-pw__chip");
      chip.setAttribute("data-pq-card", card.id);
      chip.setAttribute("draggable", "true");
      chip.appendChild(Core.element("span", "pq-pw__chip-text", card.text));
      var back = Core.button("取回", "pq-btn pq-btn--sm pq-btn--ghost pq-pw__return");
      back.setAttribute("data-pq-return", "");
      back.setAttribute("aria-label", "取回「" + card.text + "」");
      back.disabled = frame.passed;
      back.addEventListener("click", function () { if (!frame.passed) removeFromSlot(card.id, true); });
      chip.appendChild(back);
      chip.addEventListener("dragstart", function (event) {
        event.dataTransfer.setData("text/plain", card.id);
        event.dataTransfer.effectAllowed = "move";
      });
      return chip;
    }
    function sync() {
      var parts = [];
      SLOTS.forEach(function (slot) {
        var id = draft.slots[slot.key];
        var card = id ? byId(CARDS, id) : null;
        var box = slotBodies[slot.key].parentNode;
        box.setAttribute("data-pq-filled", card ? "true" : "false");
        Core.clear(slotBodies[slot.key]);
        if (card) {
          slotBodies[slot.key].appendChild(makeChip(card));
          parts.push(card.text);
        } else {
          parts.push("【" + slot.name + "？】");
        }
        var placeBtn = Core.button("放入" + slot.name, "pq-btn pq-btn--sm pq-pw__place");
        placeBtn.setAttribute("data-pq-place", slot.key);
        placeBtn.setAttribute("aria-label", "把拿起的卡片放入【" + slot.name + "】" + (card ? "（替换「" + card.text + "」）" : ""));
        placeBtn.disabled = !picked || frame.passed;
        placeBtn.addEventListener("click", function () { if (picked) place(picked, slot.key, true); });
        slotBodies[slot.key].appendChild(placeBtn);
        placeButtons[slot.key] = placeBtn;
      });
      preview.textContent = "你的问题：" + parts.join("，") + "。";
      CARDS.forEach(function (card) {
        var node = cardNodes[card.id];
        node.hidden = !!slotOf(card.id);
        node.setAttribute("aria-pressed", picked === card.id ? "true" : "false");
        node.classList.toggle("is-picked", picked === card.id);
        node.setAttribute("aria-label", (picked === card.id ? "放下「" : "拿起「") + card.text + "」");
        node.disabled = frame.passed;
      });
      rules.hidden = true;
      if (frame.passed) submit.disabled = true;
    }
    function lockBuild() { submit.disabled = true; sync(); }
    sync();
  }

  // 判定（透明规则）：每条规则在 rules 里逐条给结论；message 指向第一个问题
  function judge(slots) {
    var problems = [];
    var rules = { elements: true, task: true, constraints: true };
    SLOTS.forEach(function (slot) {
      var id = slots[slot.key];
      var card = id ? byId(CARDS, id) : null;
      // 槽位自己的规则：目标 → task，约束 → constraints；上下文的具体性并入 elements（它的规则文本就是「说清了用什么、数据长什么样」）
      var failSlotRule = function () { if (slot.key === "goal") rules.task = false; else if (slot.key === "constraint") rules.constraints = false; };
      if (!card) {
        rules.elements = false;
        failSlotRule();
        problems.push("【" + slot.name + "】还空着。");
        return;
      }
      if (card.slot === null) {
        rules.elements = false;
        failSlotRule();
        problems.push("「" + card.text + "」" + card.why + "。");
        return;
      }
      if (card.slot !== slot.key) {
        rules.elements = false;
        failSlotRule();
        var owner = byId(SLOTS.map(function (s) { return { id: s.key, name: s.name }; }), card.slot);
        problems.push("「" + card.text + "」是【" + (owner ? owner.name : card.slot) + "】，不是【" + slot.name + "】——放错了槽位。");
        return;
      }
      if (!card.good) {
        failSlotRule();
        if (slot.key === "context") rules.elements = false;
        problems.push("【" + slot.name + "】还太模糊——「" + card.text + "」" + card.why + "。");
      }
    });
    return {
      ok: rules.elements && rules.task && rules.constraints,
      rules: rules,
      message: problems.length ? "还差一点：" + problems.join(" ") : "",
    };
  }
  function renderRules(rulesNode, verdict) {
    var list = rulesNode.querySelectorAll("[data-pq-rule]"); // 只看本场景的规则清单
    Array.prototype.forEach.call(list, function (li) {
      var ok = !!verdict.rules[li.getAttribute("data-pq-rule")];
      li.setAttribute("data-pq-ok", ok ? "true" : "false");
      li.firstChild.textContent = ok ? "✓" : "✗";
      rulesNode.hidden = false;
    });
  }

  /* ============================================================
   * ② 坏问题诊断
   * ============================================================ */

  var ELEMENTS = ["上下文", "具体目标", "约束条件"];
  // missing = 所缺要素下标（按 ELEMENTS 顺序）；fix = 对症修法（补的恰好是缺的那一项）；
  // decoys = 两条看似在补、其实补的是问题里已有信息的修法
  var CASES = [
    {
      bad: "帮我把这份数据用 pandas 按班级算平均分，结果按平均分从高到低排好，每一步加注释。",
      missing: 0,
      why: "有目标（按班级算平均分并排序）也有约束（加注释），但 AI 不知道「这份数据」是什么：什么格式？字段叫什么？",
      fix: "补上数据说明：这是一份 CSV，列名是 class、name、score，编码 UTF-8",
      decoys: ["补上：请用 Python 写", "补上：结果要按平均分排序"],
    },
    {
      bad: "我用 Python，有一份 JSON 格式的学生成绩数据，字段有班级、姓名、分数。只依赖 pandas 和标准库，每一步加中文注释，代码不超过 30 行。",
      missing: 1,
      why: "上下文很清楚（Python、JSON、三个字段），约束也明确（pandas、注释、30 行），但通篇没说「要它产出什么」——AI 只能猜你要统计、画图还是导出。",
      fix: "补上目标：按班级分组算出平均分，再按平均分从高到低排序输出",
      decoys: ["补上：数据是 JSON 格式", "补上：每一步加注释"],
    },
    {
      bad: "我用 Python，有一份 JSON 格式的学生成绩数据，想按班级分组算出平均分并排序输出。",
      missing: 2,
      why: "上下文和目标都有，但没有边界：用哪些库？要不要注释？输出到屏幕还是文件？约束越具体，AI 越少跑偏。",
      fix: "补上约束：只依赖 pandas 和标准库，每一步加中文注释，结果打印到屏幕",
      decoys: ["补上：我用的是 Python", "补上：按班级分组算平均分"],
    },
  ];
  var DIAGNOSE_HINT = "三问对照法：AI 读完后，知道你在用什么、数据长什么样吗？知道要它产出什么吗？知道语言 / 格式 / 范围的边界吗？" +
    "哪一问答不上来，就是缺的那一项；对症的修法只补这一项，不重复问题里已有的信息。";

  function validateDiagnoseDraft(scene, draft) {
    if (!isUint(draft.round) || draft.round >= CASES.length) throw bad("的轮次越界");
    if (!Array.isArray(draft.answers) || draft.answers.length !== CASES.length) throw bad("的作答必须是 " + CASES.length + " 项");
    draft.answers.forEach(function (answer) {
      if (!isPlainObject(answer)) throw bad("的作答项必须是对象");
      if (answer.elem !== null && !(isUint(answer.elem) && answer.elem < ELEMENTS.length)) throw bad("的要素选择越界");
      if (answer.fix !== null && !(isUint(answer.fix) && answer.fix < 3)) throw bad("的修法选择越界");
      if (answer.fixOrder !== null) {
        if (!Array.isArray(answer.fixOrder) || answer.fixOrder.length !== 3) throw bad("的修法顺序必须是 3 项");
        var seen = {};
        answer.fixOrder.forEach(function (n) { if (!isUint(n) || n > 2 || seen[n]) throw bad("的修法顺序不是 0–2 的排列"); seen[n] = true; });
      }
    });
  }

  function diagnoseShowScene(lab, scene, frame) {
    var game = frame.game;
    Core.ensureArchiveShape(game.state);
    var draft = game.state.labs[lab.id].drafts[scene.id];
    if (!draft) {
      draft = { round: 0, answers: CASES.map(function () { return { elem: null, fix: null, fixOrder: null }; }) };
      Labs.saveDraft(game, lab, scene, draft);
    }

    var root = Core.element("div", "pq-pd");
    var progress = Core.element("p", "pq-pd__progress");
    progress.setAttribute("data-pq-round-status", "");
    progress.setAttribute("role", "status");
    progress.setAttribute("aria-live", "polite");
    var doneList = Core.element("ul", "pq-pd__done");
    doneList.setAttribute("aria-label", "已诊断的问题");
    var quote = Core.element("blockquote", "pq-pd__quote");
    root.appendChild(progress);
    root.appendChild(doneList);
    root.appendChild(quote);
    frame.challenge.appendChild(root);

    var form = Core.element("form", "pq-lab-question");
    form.setAttribute("novalidate", "");
    frame.controls.appendChild(form);
    var submit = Core.button("提交诊断", "pq-btn pq-btn--primary pq-lab-question__submit");
    submit.type = "submit";

    function radioGroup(name, legend, options, checkedIndex) {
      var set = Core.element("fieldset", "pq-lab-question__set");
      set.appendChild(Core.element("legend", "pq-lab-question__legend", legend));
      var inputs = [];
      options.forEach(function (text, displayIndex) {
        var label = Core.element("label", "pq-lab-opt");
        var input = document.createElement("input");
        input.type = "radio";
        input.name = name;
        input.value = String(displayIndex);
        input.checked = checkedIndex === displayIndex;
        label.appendChild(input);
        label.appendChild(Core.element("span", "pq-lab-opt__text", text));
        set.appendChild(label);
        inputs.push(input);
      });
      return { set: set, inputs: inputs };
    }

    function render() {
      var r = draft.round;
      var item = CASES[r];
      var answer = draft.answers[r];
      // 修法乱序：首次进入该轮时洗一次并记入草稿，刷新后顺序不变
      if (!answer.fixOrder) {
        answer.fixOrder = Labs.seededShuffle(game, [0, 1, 2]);
        Labs.saveDraft(game, lab, scene, draft);
      }
      progress.textContent = "第 " + (r + 1) + " / " + CASES.length + " 题";
      Core.clear(doneList);
      for (var i = 0; i < r; i++) {
        doneList.appendChild(Core.element("li", "pq-pd__done-item is-ok", "第 " + (i + 1) + " 题 ✓ 缺【" + ELEMENTS[CASES[i].missing] + "】"));
      }
      doneList.hidden = r === 0;
      Core.clear(quote);
      quote.appendChild(Core.element("p", "pq-pd__quote-text", "「" + item.bad + "」"));
      quote.appendChild(Core.element("p", "pq-pd__quote-note", "—— 小蟒：「AI 对这个问题的回答总是跑偏。」"));

      Core.clear(form);
      var elemGroup = radioGroup("pq-pd-elem-" + r, "① 这个问题最缺哪一项要素？", ELEMENTS, answer.elem);
      var fixOptions = answer.fixOrder.map(function (n) { return n === 0 ? item.fix : item.decoys[n - 1]; });
      var fixGroup = radioGroup("pq-pd-fix-" + r, "② 哪种修法最对症？", fixOptions, answer.fix === null ? null : answer.fixOrder.indexOf(answer.fix));
      elemGroup.inputs.forEach(function (input, displayIndex) {
        input.addEventListener("change", function () {
          if (!input.checked || frame.passed) return;
          answer.elem = displayIndex;
          Labs.saveDraft(game, lab, scene, draft);
          syncSubmit();
        });
      });
      fixGroup.inputs.forEach(function (input, displayIndex) {
        input.addEventListener("change", function () {
          if (!input.checked || frame.passed) return;
          answer.fix = answer.fixOrder[displayIndex]; // 记规范下标，不记展示位
          Labs.saveDraft(game, lab, scene, draft);
          syncSubmit();
        });
      });
      form.appendChild(elemGroup.set);
      form.appendChild(fixGroup.set);
      form.appendChild(submit);
      form.appendChild(Core.element("p", "pq-pd__footnote", "每提交一次记一次尝试；答错不扣金币，可以反复诊断。"));
      syncSubmit();
    }
    function syncSubmit() {
      var answer = draft.answers[draft.round];
      submit.disabled = frame.passed || answer.elem === null || answer.fix === null;
    }
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (frame.passed) return;
      var r = draft.round;
      var item = CASES[r];
      var answer = draft.answers[r];
      if (answer.elem === null || answer.fix === null) return;
      Labs.recordAttempt(game, lab, scene);
      var elemRight = answer.elem === item.missing;
      var fixRight = answer.fix === 0;
      if (elemRight && fixRight) {
        if (r + 1 < CASES.length) {
          play("correct");
          clearFeedback(frame);
          draft.round = r + 1;
          Labs.saveDraft(game, lab, scene, draft);
          render();
          focusFirstRadio(); // 题目重建后把焦点交给新一轮的第一个选项，键盘流不断
        } else {
          form.removeChild(submit);
          elemGroupDisable();
          Labs.saveDraft(game, lab, scene, null); // 完成后清草稿：再做一次从头开始
          frame.pass("三道坏问题都诊断对了：缺哪项、补哪项。");
        }
        return;
      }
      var message = !elemRight
        ? "缺的不是【" + ELEMENTS[answer.elem] + "】——这一项问题里已经说清了。逐项对照：AI 读完后知道要产出什么吗？知道数据长什么样吗？"
        : "要素找对了，但这条修法补的是问题里已有的信息，没有补上缺的那一项。";
      frame.fail(message, DIAGNOSE_HINT);
    });
    function elemGroupDisable() {
      Array.prototype.forEach.call(form.querySelectorAll("input[type='radio']"), function (input) { input.disabled = true; });
    }
    function focusFirstRadio() {
      var first = form.querySelector("input[type='radio']");
      if (first) first.focus();
    }
    render();
  }

  /* ============================================================
   * 注册：追加到 labs.js 预置的 lab-m0（按场景 id 合并）
   * ============================================================ */

  Labs.register({
    id: "lab-m0",
    scenes: [
      {
        id: "m0-prompt-build",
        title: "好问题三要素拼装",
        brief: "小蟒收到的愿望是「帮我写个学生成绩统计脚本」——AI 只能猜。请你当提问工程师：从零件库挑出卡片，装进「上下文 / 具体目标 / 约束条件」三个槽位，拼成一个 AI 一次就能接住的好问题。" +
          "卡片可以拖进槽位，也可以按 Enter 拿起、再按槽位上的「放入」。判定看三条：三要素齐全、具体目标可验证、约束明确。",
        hint: BUILD_HINT,
        explanation: "有上下文、有具体目标、有约束条件——AI 一次就能给到可用的答案。「帮我写个学生成绩统计脚本」没说语言、没说数据格式、没说输出长什么样，所以 AI 只能猜；" +
          "而「我用 Python，有一份 JSON 格式的学生成绩数据，想按班级分组计算平均分并排序输出，用注释说明每一步」每一项都说清了。约束越具体，AI 越少跑偏。这三要素不只适用于问 AI——也适用于你向任何人提需求。",
        kind: "custom",
        validateDraft: validateBuildDraft,
        showScene: buildShowScene,
      },
      {
        id: "m0-prompt-diagnose",
        title: "坏问题诊断",
        brief: "三个坏问题送进了提问工坊，AI 的回答总是跑偏。请你当提问医生：逐个读问题，先判断它缺了三要素中的哪一项（上下文 / 具体目标 / 约束条件），再从三条修法里挑出最对症的一条——好的修法只补缺的那一项，不重复问题里已有的信息。",
        hint: DIAGNOSE_HINT,
        explanation: "诊断坏问题的方法是逐项对照三要素：AI 读完后，知道你在用什么、数据长什么样吗（上下文）？知道要它产出什么吗（具体目标）？知道语言 / 格式 / 范围的边界吗（约束条件）？" +
          "哪一问答不上来，就是缺的那一项；补的时候只补这一项，别把已有的信息再说一遍。",
        kind: "custom",
        validateDraft: validateDiagnoseDraft,
        showScene: diagnoseShowScene,
      },
    ],
  });
})();
