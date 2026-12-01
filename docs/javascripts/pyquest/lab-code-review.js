/* ============================================================
 * lab-code-review.js — 新建场景「代码审查找茬」（#57 · lab-m4 工匠诊所 · W08）
 *
 * 内容来源：周课件 docs/python/v2/slides/w08.html
 *   「AI 生成代码的五类常见问题」—— ① 命名不一致 ② 超纲语法 ③ 边界缺失 ④ 异常处理粗暴 ⑤ 过度工程化；
 *   「现场案例：审查一段能跑但糟糕的代码」（代码按课件改编）；
 *   「审查三步法」—— ① 密钥与敏感信息 → ② 名字与职责 → ③ 边界。
 *
 * 玩法：操作区是一段埋了 5 处问题的 AI 初稿。先点一行代码（键盘：Tab 到该行 + Enter），
 *   再点侧栏里的类别给它贴标签；每行只能贴一个类别，再点同一类别即取消。
 *   侧栏有透明的计数「已标记 k 处（共 5 处）」。
 * 判定（全部提交时才判）：
 *   通过 ⇔ 5 处问题每一处都有一行被贴上正确类别，且没有任何一行被贴错类别、
 *          没有任何「没问题的行」被贴标签。
 *   答错反馈给出三类计数（找对几处 / 几处分类不对 / 几行其实没问题），提示是审查三步法。
 * 草稿：{ tags: { "<行号>": "<类别 key>" } }（行号从 1 起）；刷新后原样恢复。
 * 通过后除场景解析外，再按行逐条列出每处问题的类别、所属三步法步骤、为什么、怎么改。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Labs = window.PyQuestLabs;
  if (!Core || !Labs) { console.error("[pyquest] core.js / labs.js 未加载"); return; }

  /* ---------- 五类（课件原文顺序与描述） ---------- */

  var CATEGORIES = [
    { key: "naming",  no: "①", name: "命名不一致",   cue: "同一个变量一会儿叫 data、一会儿叫 result" },
    { key: "syntax",  no: "②", name: "超纲语法",     cue: "用了没学过的装饰器 / 元类 / 上下文管理器" },
    { key: "edge",    no: "③", name: "边界缺失",     cue: "没处理空列表、None、空字符串" },
    { key: "except",  no: "④", name: "异常处理粗暴", cue: "一个 except Exception 吞掉所有错误" },
    { key: "overeng", no: "⑤", name: "过度工程化",   cue: "简单需求上了三层抽象工厂" },
  ];
  var CATEGORY_KEYS = {};
  CATEGORIES.forEach(function (c) { CATEGORY_KEYS[c.key] = c; });

  /* ---------- 现场案例（按课件改编；行号从 1 起） ---------- */

  var LINES = [
    "# AI 初稿：统计词频 —— 功能是对的，问题你来找",
    "import functools",
    "",
    "text = \"the quick brown fox jumps over the lazy dog the fox\"",
    "",
    "@functools.cache",
    "def process(d):",
    "    try:",
    "        data = d.split()",
    "    except Exception:",
    "        pass",
    "    result = {}",
    "    for word in data:",
    "        result[word] = result.get(word, 0) + 1",
    "    return result",
    "",
    "class WordFrequencyFactory:",
    "    def build(self):",
    "        return process",
    "",
    "print(WordFrequencyFactory().build()(text))",
  ];

  // lines：贴上任一行且类别正确即算找出这一处；step：审查三步法里会在第几步被看到
  var FINDINGS = [
    { lines: [6],            cat: "syntax",  step: 2,
      why: "装饰器不在课程范围内；看不懂的语法不要放进项目——cache 对不可哈希的参数还会直接报错。",
      fix: "删掉；确实需要缓存时再系统学 functools。" },
    { lines: [7],            cat: "naming",  step: 2,
      why: "process 是什么？d 是什么？同一份数据后面又叫 data、result——名字没有自解释。",
      fix: "改成 count_words(text: str) -> dict。" },
    { lines: [9],            cat: "edge",    step: 3,
      why: "d 为 None 时 d.split() 直接抛 AttributeError：边界没有守住。",
      fix: "先判空：if not text: return {}。" },
    { lines: [10, 11],       cat: "except",  step: 3,
      why: "一个 except Exception 把所有错误吞掉：真出错时既没报错也没日志，data 还可能没定义就往下走。",
      fix: "只捕获具体的异常类型，记日志或给用户提示。" },
    { lines: [17, 18, 19, 21], cat: "overeng", step: 2,
      why: "为了调用一个函数先写一个 Factory 类：简单需求不要上抽象工厂，课程范围内坚持轻量方案。",
      fix: "直接调用 count_words(text)。" },
  ];
  var LINE_COUNT = LINES.length;

  function isLineNo(value) { return typeof value === "string" && /^[1-9]\d*$/.test(value) && Number(value) <= LINE_COUNT; }
  function isPlainObject(value) { return typeof value === "object" && value !== null && !Array.isArray(value); }

  // 草稿形状由场景自己校验：导入非法草稿即抛（labs 状态模块会调用）
  function validateDraft(scene, draft) {
    if (!isPlainObject(draft.tags)) throw new Error("找茬草稿的 tags 必须是对象");
    Object.keys(draft.tags).forEach(function (line) {
      if (!isLineNo(line)) throw new Error("找茬草稿含未知行号 " + line);
      if (!CATEGORY_KEYS[draft.tags[line]]) throw new Error("找茬草稿含未知类别 " + draft.tags[line]);
    });
  }

  /* ---------- 渲染与交互 ---------- */

  function renderReview(lab, scene, frame) {
    var game = frame.game;
    Core.ensureArchiveShape(game.state);
    var draft = game.state.labs[lab.id].drafts[scene.id];
    var tags = {};   // 行号 → 类别 key（内存中的工作副本）
    if (isPlainObject(draft) && isPlainObject(draft.tags)) {
      Object.keys(draft.tags).forEach(function (line) { if (isLineNo(line) && CATEGORY_KEYS[draft.tags[line]]) tags[line] = draft.tags[line]; });
    }
    var selected = null;
    var passed = false;

    frame.challenge.classList.add("pq-lab-new", "pq-lab-review");

    // 操作区：提示行 + 透明计数 + 代码
    var bar = Core.element("div", "pq-lab-new__bar");
    bar.appendChild(Core.element("span", "pq-lab-new__lead", "点一行代码，再点右侧的类别贴标签"));
    var count = Core.element("span", "pq-lab-new__count");
    count.setAttribute("role", "status");
    count.setAttribute("aria-live", "polite");
    bar.appendChild(count);
    frame.challenge.appendChild(bar);

    var list = Core.element("ol", "pq-lab-code");
    list.setAttribute("aria-label", "AI 初稿代码");
    var lineButtons = {};
    var badges = {};
    LINES.forEach(function (text, index) {
      var no = String(index + 1);
      var item = Core.element("li", "pq-lab-code__row");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pq-lab-code__line";
      btn.setAttribute("data-pq-line", no);
      btn.setAttribute("aria-pressed", "false");
      btn.appendChild(Core.element("span", "pq-lab-code__no", no));
      btn.appendChild(Core.element("span", "pq-lab-code__text", text.length ? text : " "));
      var badge = Core.element("span", "pq-lab-code__tag");
      badge.hidden = true;
      btn.appendChild(badge);
      btn.addEventListener("click", function () {
        if (passed) return;
        select(no === selected ? null : no);
      });
      lineButtons[no] = btn;
      badges[no] = badge;
      item.appendChild(btn);
      list.appendChild(item);
    });
    frame.challenge.appendChild(list);

    // 侧栏：五个类别按钮 + 清除本行 + 提交
    var cats = Core.element("div", "pq-lab-cats");
    cats.setAttribute("role", "group");
    cats.setAttribute("aria-label", "问题类别");
    CATEGORIES.forEach(function (cat) {
      var btn = Core.button("", "pq-lab-cat");
      btn.setAttribute("data-pq-cat", cat.key);
      btn.appendChild(Core.element("span", "pq-lab-cat__no", cat.no + " " + cat.name));
      btn.appendChild(Core.element("span", "pq-lab-cat__cue", cat.cue));
      btn.addEventListener("click", function () {
        if (passed) return;
        if (!selected) { setCount("先点一行代码，再选类别。", true); return; }
        if (tags[selected] === cat.key) delete tags[selected]; else tags[selected] = cat.key; // 同一类别再点一次 = 取消
        Labs.saveDraft(game, lab, scene, { tags: tags });
        select(null);   // 贴完取消选中；select 内部会刷新计数与按钮状态
      });
      cats.appendChild(btn);
    });
    var tools = Core.element("div", "pq-lab-review__tools");
    var clearBtn = Core.button("清除本行标签", "pq-btn pq-btn--sm");
    clearBtn.setAttribute("data-pq-clear", "");
    clearBtn.addEventListener("click", function () {
      if (passed || !selected) return;
      delete tags[selected];
      Labs.saveDraft(game, lab, scene, { tags: tags });
      select(null);
    });
    tools.appendChild(clearBtn);
    var submitBtn = Core.button("提交", "pq-btn pq-btn--primary pq-lab-review__submit");
    submitBtn.type = "submit";
    submitBtn.setAttribute("data-pq-submit", "");
    submitBtn.addEventListener("click", submit);
    tools.appendChild(submitBtn);
    frame.controls.appendChild(cats);
    frame.controls.appendChild(tools);

    function setCount(text, warn) {
      count.textContent = text;
      count.classList.toggle("is-warn", !!warn);
    }
    // 选中一行（null = 取消选中）；侧栏的「清除本行」随之可用 / 禁用，计数回到默认
    function select(no) {
      selected = no;
      Object.keys(lineButtons).forEach(function (key) { lineButtons[key].setAttribute("aria-pressed", key === selected ? "true" : "false"); });
      refresh();
    }
    function refresh() {
      Object.keys(lineButtons).forEach(function (no) {
        var key = tags[no];
        badges[no].hidden = !key;
        badges[no].textContent = key ? CATEGORY_KEYS[key].no + " " + CATEGORY_KEYS[key].name : "";
        lineButtons[no].setAttribute("data-pq-tag", key || "");
      });
      var n = Object.keys(tags).length;
      setCount("已标记 " + n + " 处（共 " + FINDINGS.length + " 处问题）", false);
      submitBtn.disabled = n === 0;
      clearBtn.disabled = !selected;
    }

    function judge() {
      var found = {}, mis = 0, falsePos = 0;
      Object.keys(tags).forEach(function (no) {
        var hit = null;
        FINDINGS.forEach(function (f) { if (f.lines.indexOf(Number(no)) >= 0) hit = f; });
        if (!hit) falsePos++;
        else if (hit.cat === tags[no]) found[FINDINGS.indexOf(hit)] = true;
        else mis++;
      });
      return { correct: Object.keys(found).length, mis: mis, falsePos: falsePos };
    }

    function submit() {
      if (passed || Object.keys(tags).length === 0) return;
      Labs.recordAttempt(game, lab, scene);
      var result = judge();
      if (result.correct === FINDINGS.length && result.mis === 0 && result.falsePos === 0) {
        passed = true;
        select(null);
        Object.keys(lineButtons).forEach(function (no) { lineButtons[no].disabled = true; });
        Array.prototype.forEach.call(cats.children, function (b) { b.disabled = true; });
        clearBtn.disabled = true;
        submitBtn.disabled = true;
        Labs.saveDraft(game, lab, scene, null); // 完成：清掉草稿
        frame.pass(FINDINGS.length + " 处全部找对！");
        appendFindings(frame);
        return;
      }
      var msg = "找对了 " + result.correct + " / " + FINDINGS.length + " 处";
      if (result.mis) msg += "，有 " + result.mis + " 处类别贴错";
      if (result.falsePos) msg += "，有 " + result.falsePos + " 行其实没问题";
      msg += "。";
      frame.fail(msg, scene.hint);
    }

    select(null);
    refresh();
  }

  // 解析：场景解析（三步法总览）之后逐条列出
  function appendFindings(frame) {
    var list = Core.element("ul", "pq-lab-review__findings");
    FINDINGS.forEach(function (f, index) {
      var cat = CATEGORY_KEYS[f.cat];
      var li = Core.element("li", "pq-lab-review__finding");
      li.appendChild(Core.element("b", "pq-lab-review__finding-head",
        "第 " + f.lines.join(" / ") + " 行 · " + cat.no + " " + cat.name + "（三步法第" + ["", "一", "二", "三"][f.step] + "步）"));
      li.appendChild(Core.element("span", "", "为什么：" + f.why + " 怎么改：" + f.fix));
      list.appendChild(li);
    });
    frame.explanation.appendChild(list);
  }

  Labs.register({
    id: "lab-m4",
    scenes: [{
      id: "m4-review-spot",
      title: "代码审查找茬",
      kind: "custom",
      brief: "左边这段 AI 初稿能跑，但埋了 5 处 W08 讲过的常见问题。先点一行代码，再点右侧的类别给它贴标签——每行只贴一个最贴切的类别，没问题的行不要贴。侧栏会显示已标记几处；全部找对才算完成，贴错类别或贴到没问题的行都会被判错。",
      hint: "按审查三步法走一遍：① 密钥与敏感信息 → ② 名字与职责（能自解释吗？只做一件事吗？）→ ③ 边界（空输入会怎样？）。同一行只贴一个最贴切的类别。",
      explanation: "审查三步法过一遍：第①步看密钥——这段没有密钥，秒过；第②步看名字与职责——process(d) 说不清自己做什么（命名不一致），@functools.cache 看不懂就先别用（超纲语法），为了调用一个函数先造一个 Factory（过度工程化）；第③步看边界——d 为 None 时 d.split() 直接崩（边界缺失），except Exception: pass 把错误吞掉，崩了也查不到（异常处理粗暴）。重构方向：改成 count_words(text: str) -> dict，空输入返回 {}，去掉装饰器与工厂，异常只捕获具体类型并给出提示，再补一条 assert。",
      validateDraft: validateDraft,
      showScene: renderReview,
    }],
  });
})();
