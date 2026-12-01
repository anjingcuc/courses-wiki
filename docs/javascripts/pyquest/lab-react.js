/* ============================================================
 * lab-react.js — 魔导工坊（lab-m5）的新建场景（#56）：人肉走一遍 ReAct
 *
 * 内容依据：W12 课件「ReAct：思考 → 行动 → 观察」「手写 Agent 核心循环」「动手：人肉走一遍 ReAct」
 * 与「Agent 的三种典型故障与防护」——
 *   任务「中国国土面积 ≈ 960 万 km²，能装下多少个 100 公顷的足球场？」；1 公顷 = 0.01 km²；
 *   tools = { calculator, search, now }；for step in range(max_steps)；不再调工具 = 任务完成（break）；
 *   故障：无限循环（max_steps + 重复调用检测）/ 错误传播 / 工具选择不当（description 分明）。
 *
 * 玩家当 Agent 的「大脑」：每一轮根据 messages 里最新的 Observation，从四个候选里选出模型此刻
 * 该产生的下一步（Thought → Action，或不再调工具的 Final Answer）。选对：代码执行工具，
 * Observation 喂回 messages，step 前进；选错：循环状态不变，反馈指出错在哪一种故障、防护是什么。
 *
 * 通过 PyQuestLabs.register({ id: 'lab-m5', scenes }) 追加到 labs.js 预置的实验室，不动中心文件。
 *
 * 草稿 { turn: 0–3, orders: number[4][]（每轮展示位 → 规范下标）, selected: 规范下标 | null }
 *   规范下标 0 = 正确下一步，1–3 = 三种错法；orders 按档案种子洗出，刷新不变。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Labs = window.PyQuestLabs;
  if (!Core || !Labs) { console.error("[pyquest] core.js / labs.js 未加载"); return; }

  function isUint(value) { return typeof value === "number" && isFinite(value) && value >= 0 && Math.floor(value) === value; }
  function bad(message) { return new Error("草稿" + message); }
  function play(name) {
    var Audio = window.PyQuestAudio;
    if (Audio && typeof Audio.play === "function") {
      try { Audio.play(name); } catch (error) { console.error("[pyquest] audio.play", error); }
    }
  }
  function clearFeedback(frame) {
    frame.feedback.className = "pq-lab-scene__feedback";
    frame.feedback.setAttribute("role", "status");
    frame.feedback.setAttribute("aria-live", "polite");
    frame.feedback.textContent = "";
    frame.hint.hidden = true;
  }

  var MAX_STEPS = 5;
  var TASK = "中国国土面积 ≈ 960 万 km²，能装下多少个 100 公顷的足球场？";
  var TOOLS = [
    { name: "calculator", desc: "四则运算，返回精确数值" },
    { name: "search", desc: "联网查询事实，返回结果文本" },
    { name: "now", desc: "当前日期时间" },
  ];
  // 每轮：correct = 该产生的 Thought → Action；observation = 代码执行后的结果；code = 执行那一行
  // wrong = 三种错法，why 进反馈、hint 进卷轴提示（都落在课件的故障与防护上）
  var TURNS = [
    {
      correct: { thought: "需要先知道中国国土面积", action: 'search("中国国土面积")' },
      code: 'result = tools["search"](**{"query": "中国国土面积"})',
      observation: "9600000 km²",
      wrong: [
        { kind: "early", text: "Final Answer：大约 96000 个",
          why: "现在 messages 里只有一句任务，模型只能「心算」——这正是开场演示里 123 × 456 可能算错的原因。信息不够，先调工具。" },
        { kind: "unit", text: "Thought：直接用国土面积除以球场数 → Action: calculator(\"9600000 / 100\")",
          why: "公顷和 km² 不是同一个单位：1 公顷 = 0.01 km²。单位换算本身就是一次 calculator 调用，不能在 Thought 里偷偷算掉。" },
        { kind: "irrelevant", text: "Thought：先看看今天几号 → Action: now()",
          why: "工具选择不当：now() 对这个问题没有帮助。工具 description 越分明，选择越果断。" },
      ],
    },
    {
      correct: { thought: "面积是 km²，球场是公顷，单位不同，先换算：1 公顷 = 0.01 km²", action: 'calculator("100 * 0.01")' },
      code: 'result = tools["calculator"](**{"expr": "100 * 0.01"})',
      observation: "1 km²",
      wrong: [
        { kind: "repeat", tool: 'search("中国国土面积")', text: "Thought：再确认一次面积 → Action: search(\"中国国土面积\")",
          why: "重复调用检测：上一轮刚调用过 search(\"中国国土面积\")，参数相同——停不下来的循环会被 max_steps 强制收尾。" },
        { kind: "early", text: "Final Answer：96000 个",
          why: "messages 里还没有球场面积，模型只能「心算」——而且把公顷当成了 km²。信息不够，先调工具。" },
        { kind: "unit", text: "Thought：公顷和 km² 差 100 倍 → Action: calculator(\"100 * 100\")",
          why: "换算方向反了：1 km² = 100 公顷，所以 1 公顷 = 0.01 km²；100 公顷恰好是 1 km²，不是 10000。" },
      ],
    },
    {
      correct: { thought: "两个数相除就是答案：9600000 km² 里有几个 1 km²", action: 'calculator("9600000 / 1")' },
      code: 'result = tools["calculator"](**{"expr": "9600000 / 1"})',
      observation: "9600000",
      wrong: [
        { kind: "early", text: "Final Answer：大约 960 个",
          why: "messages 里还没有相除的结果，这个数是模型编的。除法也要交给 calculator。" },
        { kind: "repeat", tool: 'calculator("100 * 0.01")', text: "Thought：再换算一次以防万一 → Action: calculator(\"100 * 0.01\")",
          why: "重复调用检测：calculator(\"100 * 0.01\") 上一轮刚调用过，参数相同——同一结果已经作为 Observation 在 messages 里了。" },
        { kind: "inverted", text: "Thought：用球场面积除以国土面积 → Action: calculator(\"1 / 9600000\")",
          why: "方向反了：求 9600000 km² 里有几个 1 km²，是大数除以小数。" },
      ],
    },
    {
      correct: { final: "约 960 万个（9600000 km² ÷ 1 km² = 9600000）" },
      code: "print(\"✓ 完成：\", resp.text)   # resp.tool_calls 为空 → break",
      observation: null,
      wrong: [
        { kind: "repeat", tool: 'search("中国国土面积")', text: "Thought：再搜一次确认 → Action: search(\"中国国土面积\")",
          why: "重复调用检测：同一个 search 已经调用过两次了。这是第 4 步，再转下去 max_steps 用尽就会被强制收尾。" },
        { kind: "repeat", tool: 'calculator("9600000 / 1")', text: "Thought：再除一次 → Action: calculator(\"9600000 / 1\")",
          why: "重复调用检测：calculator(\"9600000 / 1\") 上一轮刚调用过，结果已经在 messages 里。" },
        { kind: "unnecessary", text: "Thought：换算回公顷 → Action: calculator(\"9600000 * 100\")",
          why: "这一步多余：答案已经在 Observation 里了。不再调用工具 = 任务完成（break）。" },
      ],
    },
  ];
  var REACT_HINT = "每一步先看最新的 Observation，再想还缺什么；缺什么就调什么工具。同一个工具、同样的参数不要连调两次——" +
    "重复调用检测和 max_steps 就是防这个的。信息不够时不要急着 Final Answer：除法、换算都交给 calculator。";

  function validateReactDraft(scene, draft) {
    if (!isUint(draft.turn) || draft.turn >= TURNS.length) throw bad("的轮次越界");
    if (!Array.isArray(draft.orders) || draft.orders.length > TURNS.length) throw bad("的题序列表非法");
    draft.orders.forEach(function (order) {
      if (!Array.isArray(order) || order.length !== 4) throw bad("的题序必须是 4 项");
      var seen = {};
      order.forEach(function (n) { if (!isUint(n) || n > 3 || seen[n]) throw bad("的题序不是 0–3 的排列"); seen[n] = true; });
    });
    if (draft.selected !== null && !(isUint(draft.selected) && draft.selected <= 3)) throw bad("的已选项越界");
  }

  function optionsOf(turn) {
    var t = TURNS[turn];
    return [{ correct: true, text: t.correct.final ? "不再调用工具 → Final Answer：" + t.correct.final
      : "Thought：" + t.correct.thought + " → Action: " + t.correct.action }].concat(t.wrong);
  }

  function reactShowScene(lab, scene, frame) {
    var game = frame.game;
    Core.ensureArchiveShape(game.state);
    var draft = game.state.labs[lab.id].drafts[scene.id];
    if (!draft) {
      draft = { turn: 0, orders: [], selected: null };
      Labs.saveDraft(game, lab, scene, draft);
    }

    var root = Core.element("div", "pq-rx");
    var state = Core.element("p", "pq-rx__state");
    state.appendChild(Core.element("span", "pq-rx__step")).setAttribute("data-pq-step", "");
    state.appendChild(Core.element("span", "pq-rx__count", ""));
    var tools = Core.element("ul", "pq-rx__tools");
    tools.setAttribute("aria-label", "工具字典");
    TOOLS.forEach(function (tool) {
      var li = Core.element("li", "pq-rx__tool");
      li.appendChild(Core.element("code", "pq-rx__tool-name", tool.name));
      li.appendChild(Core.element("span", "pq-rx__tool-desc", tool.desc));
      tools.appendChild(li);
    });
    var log = Core.element("ol", "pq-rx__log");
    log.setAttribute("data-pq-messages", "");
    log.setAttribute("aria-label", "messages");
    var status = Core.element("p", "pq-rx__status");
    status.setAttribute("data-pq-rx-status", "");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    root.appendChild(state);
    root.appendChild(tools);
    root.appendChild(log);
    root.appendChild(status);
    frame.challenge.appendChild(root);

    var form = Core.element("form", "pq-lab-question");
    form.setAttribute("novalidate", "");
    frame.controls.appendChild(form);
    var submit = Core.button("执行这一步", "pq-btn pq-btn--primary pq-lab-question__submit");
    submit.type = "submit";

    function addMessage(role, text) {
      var li = Core.element("li", "pq-rx__msg pq-rx__msg--" + role);
      li.setAttribute("data-pq-msg", "");
      li.setAttribute("data-pq-role", role);
      li.appendChild(Core.element("span", "pq-rx__role", role === "user" ? "user" : role === "assistant" ? "assistant" : "tool"));
      li.appendChild(Core.element("span", "pq-rx__text", text));
      log.appendChild(li);
    }
    function messageCount(turn) { return 1 + turn * 2; } // user + 每轮一对 assistant(tool_call) / tool

    function render() {
      var turn = draft.turn;
      var step = root.querySelector("[data-pq-step]");
      step.textContent = "step " + (turn + 1) + " / " + MAX_STEPS;
      root.querySelector(".pq-rx__count").textContent = "tool_calls: " + turn + " · messages: " + messageCount(turn) + " · max_steps: " + MAX_STEPS + "（防无限循环）";
      Core.clear(log);
      addMessage("user", TASK);
      for (var i = 0; i < turn; i++) {
        var t = TURNS[i];
        addMessage("assistant", "Thought " + (i + 1) + ": " + t.correct.thought + "  →  Action: " + t.correct.action);
        addMessage("tool", "Observation: " + t.observation);
      }
      status.textContent = turn === 0
        ? "该模型思考了：messages 里只有任务，下一步该产生什么？"
        : "Observation 已作为 tool 消息喂回 messages，进入第 " + (turn + 1) + " 轮循环。";
      // 本轮题序：首次进入时用档案种子洗出并记入草稿
      if (!draft.orders[turn]) {
        draft.orders[turn] = Labs.seededShuffle(game, [0, 1, 2, 3]);
        draft.selected = null;
        Labs.saveDraft(game, lab, scene, draft);
      }
      Core.clear(form);
      var options = optionsOf(turn);
      var set = Core.element("fieldset", "pq-lab-question__set");
      set.appendChild(Core.element("legend", "pq-lab-question__legend", "第 " + (turn + 1) + " 步（step " + (turn + 1) + " / " + MAX_STEPS + "）：模型该产生什么？"));
      var inputs = [];
      draft.orders[turn].forEach(function (canonical, displayIndex) {
        var label = Core.element("label", "pq-lab-opt pq-rx__opt");
        var input = document.createElement("input");
        input.type = "radio";
        input.name = "pq-rx-choice";
        input.value = String(canonical);
        input.checked = draft.selected === canonical;
        input.setAttribute("data-pq-opt", String(canonical));
        input.addEventListener("change", function () {
          if (!input.checked || frame.passed) return;
          draft.selected = canonical;
          Labs.saveDraft(game, lab, scene, draft);
          submit.disabled = false;
        });
        label.appendChild(input);
        label.appendChild(Core.element("span", "pq-lab-opt__text", options[canonical].text));
        set.appendChild(label);
        inputs.push(input);
      });
      form.appendChild(set);
      form.appendChild(submit);
      submit.disabled = draft.selected === null || frame.passed;
      form.appendChild(Core.element("p", "pq-rx__footnote", "选对：代码执行 Action（result = tools[name](**args)），结果作为 Observation 喂回；选错：循环停在原地，不前进。"));
    }

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (frame.passed || draft.selected === null) return;
      Labs.recordAttempt(game, lab, scene);
      var turn = draft.turn;
      var choice = optionsOf(turn)[draft.selected];
      if (choice.correct) {
        if (turn + 1 < TURNS.length) {
          play("correct");
          clearFeedback(frame);
          draft.turn = turn + 1;
          draft.selected = null;
          Labs.saveDraft(game, lab, scene, draft);
          render();
          var firstRadio = form.querySelector("input[type='radio']"); // 题目重建后把焦点交给下一轮第一个选项
          if (firstRadio) firstRadio.focus();
        } else {
          addMessage("assistant", "Final Answer: " + TURNS[turn].correct.final);
          root.querySelector("[data-pq-step]").textContent = "step " + (turn + 1) + " / " + MAX_STEPS + " · 完成（break）";
          Array.prototype.forEach.call(form.querySelectorAll("input[type='radio']"), function (input) { input.disabled = true; });
          form.removeChild(submit);
          Labs.saveDraft(game, lab, scene, null); // 完成后清草稿：再做一次从头走
          frame.pass("走完了！四轮循环：两次 calculator、一次 search，最后一次不再调工具——任务完成。");
        }
        return;
      }
      frame.fail("这一步不对：" + choice.why, REACT_HINT);
    });
    render();
  }

  Labs.register({
    id: "lab-m5",
    scenes: [{
      id: "m5-react-walkthrough",
      title: "人肉走一遍 ReAct",
      brief: "你来当 Agent 的「大脑」，人肉走一遍 ReAct 循环：Thought → Action → Observation。任务：中国国土面积 ≈ 960 万 km²，能装下多少个 100 公顷的足球场？工具字典里有 calculator / search / now，max_steps = 5。" +
        "每一轮根据 messages 里最新的 Observation，选出模型此刻该产生的下一步（Thought → Action）；执行由代码完成，结果作为 Observation 喂回。" +
        "选对循环前进，选错停在原地并告诉你踩了哪一种故障——走完到 Final Answer。",
      hint: REACT_HINT,
      explanation: "整个 Agent = 一个循环 + 工具字典 + Function Calling。模型只负责两件事：产生 Thought、选择 Action；执行 Action（result = tools[call.name](**call.args)）、产生 Observation 的都是你的代码。" +
        "不再调用工具 = 任务完成（break）；max_steps 兜底防无限循环，重复调用检测防原地打转。先让它停得下来，再让它做得对。",
      kind: "custom",
      validateDraft: validateReactDraft,
      showScene: reactShowScene,
    }],
  });
})();
