/* ============================================================
 * lab-integration-pits.js — 新建场景「联调三坑排查」（#57 · lab-m6 联调哨塔 · W15）
 *
 * 内容来源：周课件 docs/python/v2/slides/w15.html
 *   「前端联调：三大坑速查」—— ① CORS（后端加 CORSMiddleware(allow_origins=[前端地址])，是配置机制不是绕开）
 *   ② 字段名不匹配（后端返 reply 前端读 answer → undefined；口诀：对着接口文档逐字核对）
 *   ③ 流式渲染（后端 StreamingResponse + 前端 fetch + getReader() 逐块读）；
 *   「形成判断的四件武器」—— 读报错 / print 二分 / 断点调试 / 最小复现（进解析）。
 *
 * 玩法：操作区三张病征卡（控制台报错 / 页面出现 undefined / 流式回复不出字），每张卡两个原生 radio 组：
 *   诊断（三坑 + 一个干扰项）与 修法（三种修法 + 一个常见错误修法），选项由档案种子洗序。
 * 判定：三张卡的诊断与修法共 6 项全部选对才通过；答错只告诉几张卡不对，提示是三坑口诀。
 * 草稿：{ order: { <病征>: { diag: id[4], fix: id[4] } }, picks: { <病征>: { diag: id|null, fix: id|null } } }
 *   —— 选项按 id 记，洗序只影响展示；刷新后顺序与已选项都原样恢复。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Labs = window.PyQuestLabs;
  if (!Core || !Labs) { console.error("[pyquest] core.js / labs.js 未加载"); return; }

  function isPlainObject(value) { return typeof value === "object" && value !== null && !Array.isArray(value); }

  /* ---------- 选项（id 稳定，洗的是展示顺序） ---------- */

  var DIAGNOSES = [
    { id: "cors",   text: "跨域请求被浏览器的同源策略拦下（CORS）" },
    { id: "field",  text: "后端返回的字段名与前端读取的不一致" },
    { id: "stream", text: "流式响应没有逐块读取、按块切分" },
    { id: "down",   text: "后端进程没有启动，连接被拒绝" },
  ];
  var FIXES = [
    { id: "cors",   text: "后端加 CORSMiddleware(allow_origins=[前端地址])——是配置机制，不是绕开" },
    { id: "field",  text: "对着接口文档逐字核对，统一字段名（改前端读 reply 或后端返 answer）" },
    { id: "stream", text: "前端用 fetch + getReader() 逐块读，按 SSE 的 data: 行切分后再渲染" },
    { id: "nocors", text: "前端 fetch 加 mode: \"no-cors\"，让请求先通过再说" },
  ];

  // 病征卡：症状 + 正确诊断 / 修法 + 这一坑的解析
  var PITS = [
    { key: "console",  title: "病征一 · 控制台报错",
      symptom: "Access to fetch at 'http://localhost:8000/chat' from origin 'http://localhost:5173' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.",
      note: "用 curl 或 Postman 直接请求后端却一切正常。",
      diag: "cors", fix: "cors",
      why: "curl 没有「源」的概念，浏览器有。后端没有给前端这个源放行，请求在预检就被拦下——加 CORSMiddleware 是正确的配置；no-cors 只会换来一个读不到内容的 opaque 响应，坑没填，只是看不见了。" },
    { key: "undefined", title: "病征二 · 页面冒出 undefined",
      symptom: "对话框里显示 undefined。后端日志里明明有回复，接口返回 {\"reply\": \"你好，我是助手\"}，前端却写着 data.answer。",
      note: "网络面板里 200 OK，响应体也有内容。",
      diag: "field", fix: "field",
      why: "后端返 reply、前端读 answer，读到的自然是 undefined。口诀是对着接口文档逐字核对；改哪一头都行，关键是两端统一。" },
    { key: "nostream", title: "病征三 · 流式回复不出字",
      symptom: "后端用 StreamingResponse 一块块地吐字，前端却等到全部生成完才一次性显示——打字机效果没了。",
      note: "响应头是 text/event-stream，浏览器里能看到 data: 一段一段地到。",
      diag: "stream", fix: "stream",
      why: "流式的技术内核是后端 StreamingResponse + 前端 fetch + getReader() 逐块读；await res.json() 只适合一次性 JSON，读 SSE 要按 data: 行切分再追加渲染。" },
  ];

  function knownId(list, id) { return list.some(function (o) { return o.id === id; }); }
  function validOrder(list, order) {
    return Array.isArray(order) && order.length === list.length
      && order.every(function (id, i) { return order.indexOf(id) === i && knownId(list, id); });
  }

  // 草稿形状由场景自己校验：导入非法草稿即抛（labs 状态模块会调用）
  // draft = { order: { <病征>: { diag: id[4], fix: id[4] } }, picks: { <病征>: { diag: id|null, fix: id|null } } }
  function validateDraft(scene, draft) {
    if (draft.order !== undefined && draft.order !== null) {
      if (!isPlainObject(draft.order)) throw new Error("三坑草稿的选项顺序必须是对象");
      Object.keys(draft.order).forEach(function (key) {
        if (!PITS.some(function (p) { return p.key === key; })) throw new Error("三坑草稿的选项顺序含未知病征 " + key);
        var order = draft.order[key];
        if (!isPlainObject(order)) throw new Error("病征 " + key + " 的选项顺序必须是对象");
        if (order.diag !== undefined && order.diag !== null && !validOrder(DIAGNOSES, order.diag)) throw new Error("病征 " + key + " 的诊断顺序非法");
        if (order.fix !== undefined && order.fix !== null && !validOrder(FIXES, order.fix)) throw new Error("病征 " + key + " 的修法顺序非法");
      });
    }
    if (!isPlainObject(draft.picks)) throw new Error("三坑草稿的 picks 必须是对象");
    Object.keys(draft.picks).forEach(function (key) {
      if (!PITS.some(function (p) { return p.key === key; })) throw new Error("三坑草稿含未知病征 " + key);
      var pick = draft.picks[key];
      if (!isPlainObject(pick)) throw new Error("病征 " + key + " 的选择必须是对象");
      if (pick.diag !== null && pick.diag !== undefined && !knownId(DIAGNOSES, pick.diag)) throw new Error("病征 " + key + " 的诊断选项非法");
      if (pick.fix !== null && pick.fix !== undefined && !knownId(FIXES, pick.fix)) throw new Error("病征 " + key + " 的修法选项非法");
    });
  }

  /* ---------- 渲染：三张病征卡 × （诊断 radio 组 + 修法 radio 组）；提交在侧栏 ---------- */

  var LABEL = { console: "病征一", undefined: "病征二", nostream: "病征三" };

  // 选项展示顺序：草稿里有就沿用，否则用档案种子洗一次并记入草稿（刷新后不变）
  function orderFor(game, lab, scene, state, key, kind, list) {
    var order = state.order[key][kind];
    if (validOrder(list, order)) return order;
    order = Labs.seededShuffle(game, list.map(function (o) { return o.id; }));
    state.order[key][kind] = order;
    Labs.saveDraft(game, lab, scene, { order: state.order, picks: state.picks });
    return order;
  }

  function optionSet(pitKey, kind, legendText, list, order, current, onChange) {
    var set = Core.element("fieldset", "pq-lab-optset");
    set.appendChild(Core.element("legend", "pq-lab-optset__legend", legendText));
    order.forEach(function (id) {
      var option = null;
      list.forEach(function (o) { if (o.id === id) option = o; });
      var label = Core.element("label", "pq-lab-opt");
      var input = document.createElement("input");
      input.type = "radio";
      input.name = "pq-lab-pit-" + kind + "-" + pitKey;
      input.value = id;
      input.checked = current === id;
      input.addEventListener("change", function () {
        if (!input.checked) return;
        onChange(id);
      });
      label.appendChild(input);
      label.appendChild(Core.element("span", "pq-lab-opt__text", option.text));
      set.appendChild(label);
    });
    return set;
  }

  function renderPits(lab, scene, frame) {
    var game = frame.game;
    Core.ensureArchiveShape(game.state);
    var draft = game.state.labs[lab.id].drafts[scene.id];
    var state = { order: {}, picks: {} };
    PITS.forEach(function (p) {
      state.order[p.key] = { diag: null, fix: null };
      state.picks[p.key] = { diag: null, fix: null };
    });
    if (isPlainObject(draft)) {
      if (isPlainObject(draft.order)) {
        PITS.forEach(function (p) {
          var o = draft.order[p.key];
          if (!isPlainObject(o)) return;
          if (validOrder(DIAGNOSES, o.diag)) state.order[p.key].diag = o.diag.slice();
          if (validOrder(FIXES, o.fix)) state.order[p.key].fix = o.fix.slice();
        });
      }
      if (isPlainObject(draft.picks)) {
        PITS.forEach(function (p) {
          var pick = draft.picks[p.key];
          if (!isPlainObject(pick)) return;
          if (knownId(DIAGNOSES, pick.diag)) state.picks[p.key].diag = pick.diag;
          if (knownId(FIXES, pick.fix)) state.picks[p.key].fix = pick.fix;
        });
      }
    }
    var passed = false;
    var inputs = [];

    function persist() { Labs.saveDraft(game, lab, scene, { order: state.order, picks: state.picks }); }
    function chosen() {
      var n = 0;
      PITS.forEach(function (p) { if (state.picks[p.key].diag) n++; if (state.picks[p.key].fix) n++; });
      return n;
    }

    frame.challenge.classList.add("pq-lab-new", "pq-lab-pits");
    var bar = Core.element("div", "pq-lab-new__bar");
    bar.appendChild(Core.element("span", "pq-lab-new__lead", "每张病征卡：先选诊断（是哪一坑），再选修法"));
    var count = Core.element("span", "pq-lab-new__count");
    count.setAttribute("role", "status");
    count.setAttribute("aria-live", "polite");
    bar.appendChild(count);
    frame.challenge.appendChild(bar);

    var grid = Core.element("div", "pq-lab-pits__grid");
    PITS.forEach(function (pit) {
      var card = Core.element("article", "pq-lab-pit");
      card.setAttribute("data-pq-pit", pit.key);
      card.appendChild(Core.element("h3", "pq-lab-pit__title", pit.title));
      card.appendChild(Core.element("p", "pq-lab-pit__symptom", pit.symptom));
      card.appendChild(Core.element("p", "pq-lab-pit__note", pit.note));
      var onChange = function (kind) {
        return function (id) {
          if (passed) return;
          state.picks[pit.key][kind] = id;
          persist();
          refresh();
        };
      };
      card.appendChild(optionSet(pit.key, "diag", LABEL[pit.key] + "的诊断", DIAGNOSES,
        orderFor(game, lab, scene, state, pit.key, "diag", DIAGNOSES), state.picks[pit.key].diag, onChange("diag")));
      card.appendChild(optionSet(pit.key, "fix", LABEL[pit.key] + "的修法", FIXES,
        orderFor(game, lab, scene, state, pit.key, "fix", FIXES), state.picks[pit.key].fix, onChange("fix")));
      grid.appendChild(card);
    });
    frame.challenge.appendChild(grid);
    Array.prototype.forEach.call(grid.querySelectorAll("input[type='radio']"), function (input) { inputs.push(input); });

    var submitBtn = Core.button("提交", "pq-btn pq-btn--primary");
    submitBtn.type = "submit";
    submitBtn.setAttribute("data-pq-submit", "");
    submitBtn.addEventListener("click", submit);
    frame.controls.appendChild(submitBtn);

    var total = PITS.length * 2;
    function refresh() {
      var n = chosen();
      count.textContent = "已选 " + n + " / " + total + " 项";
      submitBtn.disabled = n < total;
    }

    function submit() {
      if (passed || chosen() < total) return;
      Labs.recordAttempt(game, lab, scene);
      var ok = 0;
      PITS.forEach(function (pit) {
        if (state.picks[pit.key].diag === pit.diag && state.picks[pit.key].fix === pit.fix) ok++;
      });
      if (ok === PITS.length) {
        passed = true;
        inputs.forEach(function (input) { input.disabled = true; });
        submitBtn.disabled = true;
        Labs.saveDraft(game, lab, scene, null); // 完成：清掉草稿
        frame.pass("三坑全部排掉！");
        appendPitNotes(frame);
        return;
      }
      frame.fail(ok + " / " + PITS.length + " 张病征卡选对。", scene.hint);
    }

    refresh();
  }

  // 解析：场景解析（三坑总览 + 四件武器）之后，逐张病征卡讲为什么
  function appendPitNotes(frame) {
    var list = Core.element("ul", "pq-lab-pits__notes");
    PITS.forEach(function (pit) {
      var li = Core.element("li", "pq-lab-pits__note");
      li.appendChild(Core.element("b", "pq-lab-pits__note-head", pit.title));
      li.appendChild(Core.element("span", "", pit.why));
      list.appendChild(li);
    });
    frame.explanation.appendChild(list);
  }

  Labs.register({
    id: "lab-m6",
    scenes: [{
      id: "m6-integration-pits",
      title: "联调三坑排查",
      kind: "custom",
      brief: "哨塔上三盏警报灯同时亮了：左边三张病征卡——浏览器控制台的报错、页面上冒出的 undefined、流式回复迟迟不出字。每张卡要做两件事：先选诊断（这是三坑里的哪一坑），再选修法。三张卡的诊断与修法共 6 项全部选对才算完成；答错不扣金币，可以反复尝试。",
      hint: "三坑各有排查口诀：CORS 看控制台的「blocked by CORS policy」——在后端配置放行，不是绕开；字段名对着接口文档逐字核对；流式要后端 StreamingResponse 配上前端 getReader() 逐块读。",
      explanation: "联调三坑的排雷顺序：① CORS——控制台直接写出 blocked by CORS policy，后端加 CORSMiddleware(allow_origins=[前端地址]) 即可，这是配置机制而不是绕开；② 字段名——后端返 reply、前端读 answer，页面上就是 undefined，口诀是对着接口文档逐字核对，改任一头都行但要统一；③ 流式——后端 StreamingResponse 一块块吐，前端要 fetch + getReader() 逐块读、按 data: 行切分再渲染，await 一次读完打字机效果就没了。排查时先形成判断再与 AI 对照，四件武器：读报错（Traceback 从最后一行往前读）、print 二分、断点调试、最小复现。",
      validateDraft: validateDraft,
      showScene: renderPits,
    }],
  });
})();
