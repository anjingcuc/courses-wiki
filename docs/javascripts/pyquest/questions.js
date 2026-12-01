/* ============================================================
 * questions.js — PyQuestQuestions：题源适配器（GDD §8 题池）
 *
 * 题池 = 三类来源，任一失败只 console.warn，池子照常：
 *   1. 周课件小测   /python/v2/slides/<deck>       周课件原件里的 script.quiz-data JSON
 *                   （level.decks，W07 两份；id = <周>-deck-<n>，多份课件连续编号）
 *   2. 模块页小测   /python/v2/<mX>/               按模块共享，不按周 —— 归属见 WEEK_ASSIGNMENT；
 *                   id = <周>-module-<k>（该周归属列表里的序号）
 *   3. 补充题库     /pyquest/game/<周>.supplement.json   id 沿用文件里的 wXX-sNN
 *
 * ------------------------------------------------------------
 * 公开接口（#49 旅程也可复用 fetchJson / renderInline / journeyUrl）
 * ------------------------------------------------------------
 * PyQuestQuestions.DRAW            每次抽题数（10；池子不足则全抽）
 * PyQuestQuestions.WEEK_ASSIGNMENT 每周归属的模块页题：{ wXX: [{ module: "m2", indexes: [0, 1] }, …] }
 *                                  下标是该模块页小测 questions[] 的 0 基下标；见下方注释里的分配依据
 * PyQuestQuestions.parseQuizData(htmlText, idPrefix, kind?, fileLabel?) → Question[]
 *                                  从任意 HTML 文本（课件 / 模块页）抓所有 script.quiz-data，
 *                                  只收合法题（q 非空、opts ≥2 个非空字符串、a 为合法下标）；id = 前缀 + 序号（1 基）；
 *                                  fileLabel 用于 source 出处（课件页号 "w01.html#9" / 模块页题号 "m0#2"）
 * PyQuestQuestions.renderInline(parent, text) → parent
 *                                  纯 textContent 渲染；行内 `code` 变 <code>，其余不当标签
 * PyQuestQuestions.inlineText(text) → 去掉反引号的纯文本
 * PyQuestQuestions.loadPool(levelId) → Promise<{ questions: Question[], warnings: string[], duplicates: number }>
 *                                  按周组装题池（同一页面会话内缓存；失败的来源记入 warnings；
 *                                  课件与模块页重复的同一道题按「题干 + 正确答案」去重，duplicates 计被去掉的条数）
 * PyQuestQuestions.draw(state, questions, n) → Question[]
 *                                  用 PyQuestCore.shuffle(state, …) 洗牌取前 n 题（推进档案种子）
 * PyQuestQuestions.fetchText(url) / fetchJson(url)   非 2xx 即 reject
 * PyQuestQuestions.deckUrl(deck) / moduleUrl(m) / supplementUrl(levelId) / journeyUrl(levelId)
 *
 * Question = { id, q, opts[], a, explain, kind: "deck"|"module"|"supplement", source }
 *   kind 标明来源；source 是可读出处（如 "w01.html#9" 课件页、"m0#2" 模块页、补充题库自带的 source）
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  if (!Core) { console.error("[pyquest] core.js 未加载"); return; }

  var DRAW = 10;

  /* ---------- 模块页小测 → 周的归属表 ----------
   * 模块页小测按模块共享（m0 3 题 · m1 4 · m2 5 · m3 4 · m4 3 · m5 5 · m6 3 · m7 3），不是按周出的。
   * 下表把每道题按主题分到该模块的周（下标 = 模块页 questions[] 的 0 基下标），每题只归一周：
   *   m0 → w01 全部（M0 只有 W01）
   *   m1 → w02 全部（M1 只有 W02）
   *   m2 → w03 [0 set 去重, 1 list.sort, 2 == 与 is]（类型与数据结构）
   *        w04 [3 def f(*args, **kwargs)]（控制流与函数）
   *        w05 [4 with open(...)]（IO、异常与类）
   *   m3 → w06 [0 HTTP 429, 1 乱码, 3 数据接口 vs Selenium]（HTTP 与数据获取）
   *        w07 [2 Pandas 分组统计]（数据可视化）
   *   m4 → w07 [0 uv.lock]（虚拟环境）  w08 [1 api_key 入源码, 2 写测试的起点]（代码质量与模块化）
   *   m5 → w09 [0 temperature, 2 流式输出]（API 深入）  w10 [1 RAG 解决什么]（RAG 基础）
   *        w12 [3 Agent 的本质]  w13 [4 async def]；w11 不分（其题由 W09/W10 覆盖，题池 = 课件 + 补充题库）
   *   m6 → w14 [0 MVP]  w15 [1 CORS]  w16 [2 AI 协作日志]
   *   m7 → w16 全部（M7 只有 W16）
   */
  var WEEK_ASSIGNMENT = {
    w01: [{ module: "m0", indexes: [0, 1, 2] }],
    w02: [{ module: "m1", indexes: [0, 1, 2, 3] }],
    w03: [{ module: "m2", indexes: [0, 1, 2] }],
    w04: [{ module: "m2", indexes: [3] }],
    w05: [{ module: "m2", indexes: [4] }],
    w06: [{ module: "m3", indexes: [0, 1, 3] }],
    w07: [{ module: "m3", indexes: [2] }, { module: "m4", indexes: [0] }],
    w08: [{ module: "m4", indexes: [1, 2] }],
    w09: [{ module: "m5", indexes: [0, 2] }],
    w10: [{ module: "m5", indexes: [1] }],
    w11: [],
    w12: [{ module: "m5", indexes: [3] }],
    w13: [{ module: "m5", indexes: [4] }],
    w14: [{ module: "m6", indexes: [0] }],
    w15: [{ module: "m6", indexes: [1] }],
    w16: [{ module: "m6", indexes: [2] }, { module: "m7", indexes: [0, 1, 2] }],
  };

  /* ---------- URL（站点根在加载器注入后才正确，所以调用时再拼） ---------- */

  function deckUrl(deck) { return Core.siteRoot + "python/v2/slides/" + deck; }
  function moduleUrl(module) { return Core.siteRoot + "python/v2/" + module + "/"; }
  function supplementUrl(levelId) { return Core.siteRoot + "pyquest/game/" + levelId + ".supplement.json"; }
  function journeyUrl(levelId) { return Core.siteRoot + "pyquest/game/" + levelId + ".journey.json"; }

  function fetchText(url) {
    return fetch(url, { credentials: "same-origin" }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.text();
    });
  }
  function fetchJson(url) {
    return fetchText(url).then(function (text) { return JSON.parse(text); });
  }

  /* ---------- 行内文本：只用 textContent；`code` → <code> ---------- */

  // className 可选：旅程节拍给行内代码挂 pq-inline-code（journey.css），试炼 / 裂隙用裸 <code>（trial.css 按容器选）
  function renderInline(parent, text, className) {
    var parts = String(text === undefined || text === null ? "" : text).split("`");
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      parent.appendChild(i % 2 ? Core.element("code", className || "", parts[i]) : document.createTextNode(parts[i]));
    }
    return parent;
  }
  function inlineText(text) { return String(text === undefined || text === null ? "" : text).replace(/`/g, ""); }

  /* ---------- 题目规范化 ---------- */

  function normalize(raw, id, kind, source) {
    if (!raw || typeof raw !== "object") return null;
    if (typeof raw.q !== "string" || !raw.q.trim()) return null;
    if (!Array.isArray(raw.opts) || raw.opts.length < 2) return null;
    var opts = raw.opts.map(function (opt) { return typeof opt === "string" ? opt.trim() : ""; });
    if (opts.some(function (opt) { return !opt; })) return null;
    var a = raw.a;
    if (typeof a !== "number" || !isFinite(a) || Math.floor(a) !== a || a < 0 || a >= opts.length) return null;
    return {
      id: id,
      q: raw.q.trim(),
      opts: opts,
      a: a,
      explain: typeof raw.explain === "string" ? raw.explain.trim() : "",
      kind: kind,
      source: source || "",
    };
  }

  // 从 HTML 文本（课件 / 模块页）里抓所有 script.quiz-data；同页多个区块连续编号
  function parseQuizData(htmlText, idPrefix, kind, fileLabel) {
    var doc = new DOMParser().parseFromString(String(htmlText || ""), "text/html");
    var out = [], seq = 0;
    var blocks = doc.querySelectorAll("script.quiz-data");
    Array.prototype.forEach.call(blocks, function (block) {
      var data;
      try { data = JSON.parse(block.textContent); }
      catch (error) { console.warn("[pyquest] quiz-data 不是合法 JSON：" + (fileLabel || "")); return; }
      var questions = data && Array.isArray(data.questions) ? data.questions : [];
      var slide = block.closest ? block.closest("section.slide") : null;
      var pageNo = slide && slide.parentNode ? Array.prototype.indexOf.call(slide.parentNode.children, slide) + 1 : 0;
      questions.forEach(function (raw, index) {
        seq += 1;
        var question = normalize(raw, idPrefix + seq, kind || "deck", fileLabel ? fileLabel + (pageNo ? "#" + pageNo : "#" + (index + 1)) : "");
        if (question) out.push(question);
        else console.warn("[pyquest] 跳过非法题目 " + idPrefix + seq + (fileLabel ? " (" + fileLabel + ")" : ""));
      });
    });
    return out;
  }

  /* ---------- 题池组装（按周，带缓存） ---------- */

  var poolCache = {};

  function loadDecks(level) {
    var decks = level.decks || [];
    return Promise.all(decks.map(function (deck) {
      return fetchText(deckUrl(deck)).then(function (html) { return parseQuizData(html, level.id + "-deck-", "deck", deck); });
    })).then(function (lists) {
      // 多份课件的题要连续编号：第二份从第一份的题数接着数（W07：deck-1…3 + deck-4…7）
      var out = [];
      lists.forEach(function (list) {
        list.forEach(function (question) { question.id = level.id + "-deck-" + (out.length + 1); out.push(question); });
      });
      return out;
    });
  }

  function loadModuleQuestions(level) {
    var sources = WEEK_ASSIGNMENT[level.id] || [];
    // 每个模块页只取一次，再按下标挑选；下标越界的题只警告
    var byModule = {};
    sources.forEach(function (src) { byModule[src.module] = null; });
    var modules = Object.keys(byModule);
    return Promise.all(modules.map(function (module) {
      return fetchText(moduleUrl(module)).then(function (html) { return parseQuizData(html, module + "-", "module", module); });
    })).then(function (lists) {
      modules.forEach(function (module, i) { byModule[module] = lists[i]; });
      var out = [], seq = 0;
      sources.forEach(function (src) {
        src.indexes.forEach(function (index) {
          var question = byModule[src.module][index];
          seq += 1;
          if (!question) { console.warn("[pyquest] " + level.id + "：模块页 " + src.module + " 没有第 " + (index + 1) + " 题"); return; }
          question.id = level.id + "-module-" + seq;
          out.push(question);
        });
      });
      return out;
    });
  }

  function loadSupplement(levelId) {
    return fetchJson(supplementUrl(levelId)).then(function (data) {
      var out = [];
      (data && Array.isArray(data.questions) ? data.questions : []).forEach(function (raw) {
        var question = normalize(raw, typeof raw.id === "string" && raw.id ? raw.id : levelId + "-s?" + (out.length + 1), "supplement", raw.source || "");
        if (question) out.push(question);
        else console.warn("[pyquest] 补充题库 " + levelId + " 跳过非法题目");
      });
      return out;
    });
  }

  function loadPool(levelId) {
    if (poolCache[levelId]) return poolCache[levelId];
    var level = window.PyQuestCampaign && window.PyQuestCampaign.levelById ? window.PyQuestCampaign.levelById(levelId) : null;
    var decks = level && level.decks ? level.decks : [];
    var warnings = [];
    function attempt(label, loader) {
      return loader().catch(function (error) {
        var message = label + " 加载失败：" + (error && error.message ? error.message : error);
        warnings.push(message);
        console.warn("[pyquest] " + message);
        return [];
      });
    }
    var promise = Promise.all([
      attempt("周课件小测", function () { return loadDecks({ id: levelId, decks: decks }); }),
      attempt("模块页小测", function () { return loadModuleQuestions({ id: levelId }); }),
      attempt("补充题库", function () { return loadSupplement(levelId); }),
    ]).then(function (lists) {
      // 同一道题可能同时出现在周课件与模块页（W01 的课件直接复用了 m0 小测）：按「题干 + 正确答案」去重，
      // 先出现的保留（课件 > 模块页 > 补充题库），否则一次抽题会遇到两道一样的题
      var seen = {}, seenText = {}, questions = [], duplicates = 0;
      lists.forEach(function (list) {
        list.forEach(function (question) {
          var textKey = question.q.replace(/\s+/g, " ") + "\u0000" + question.opts[question.a].replace(/\s+/g, " ");
          if (seen[question.id]) { console.warn("[pyquest] " + levelId + " 题池出现重复 id " + question.id + "，只保留第一道"); return; }
          if (seenText[textKey]) { duplicates += 1; return; }
          seen[question.id] = true;
          seenText[textKey] = true;
          questions.push(question);
        });
      });
      return { questions: questions, warnings: warnings, duplicates: duplicates };
    });
    poolCache[levelId] = promise;
    return promise;
  }

  function draw(state, questions, n) {
    var shuffled = Core.shuffle(state, questions);
    return shuffled.slice(0, Math.max(0, n === undefined ? DRAW : n));
  }

  window.PyQuestQuestions = {
    DRAW: DRAW,
    WEEK_ASSIGNMENT: WEEK_ASSIGNMENT,
    deckUrl: deckUrl,
    moduleUrl: moduleUrl,
    supplementUrl: supplementUrl,
    journeyUrl: journeyUrl,
    fetchText: fetchText,
    fetchJson: fetchJson,
    renderInline: renderInline,
    inlineText: inlineText,
    parseQuizData: parseQuizData,
    normalize: normalize,
    loadPool: loadPool,
    draw: draw,
  };
})();
