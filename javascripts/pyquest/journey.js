/* ============================================================
 * journey.js — PyQuestJourney：课程旅程（情报站）渲染器（GDD §7）
 *
 * 关卡面板「课程旅程」→ 按序呈现 wXX.journey.json 的节拍；进度 n/N；
 * 「返回地图」保存已看节拍；看过 ≥80% 且答完全部理解检查 → 完成，首次 +20 金币。
 *
 * ------------------------------------------------------------
 * 接缝（后续工单只依赖这里公开的东西）
 * ------------------------------------------------------------
 * 入口
 *   PyQuestJourney.open(game, id, options?) → 视图对象或 null（关卡不存在 / 无档案）
 *                                   options.startIndex：从指定节拍开始（#72 完整课件模式「返回旅程回到原节拍」；
 *                                   缺省 = 续看位置 = visited 中序号最大的节拍）
 *   PyQuestJourney.load(id)       → Promise<journey JSON>（按关卡缓存；关卡面板提示与
 *                                   #54 完整课件复用，不重复请求）
 *   PyQuestJourney.RATIO / REWARD —— 完成阈值 0.8、首次奖励 20
 *   PyQuestJourney.current(game)  → { id, index, beat, journey } 或 null
 *
 * 屏幕
 *   game.show("showJourney", "课程旅程 W01 · 标题", "journey")：
 *   section.pq-screen.pq-journey[role=region][data-pq-journey=w01]
 *     [data-pq-journey-state=loading|ready|error][data-pq-progress="n,N"][data-pq-beat-index]
 *   钩子：hooks.before("showJourney", game) 由 Game#show 统一跑；
 *         hooks.after("showJourney", view) 在首拍渲染后跑；
 *         hooks.after("showJourneyBeat", { game, id, journey, index, beat, article })
 *         每次换拍后跑（#54 运行场占位替换用）。
 *
 * #54 的落点（选择器 / 数据属性）
 *   完整课件：button.pq-journey__deck[data-pq-journey-deck="w01.html"][disabled]
 *             aria-describedby="pq-journey-deck-hint"（span，文案「即将开放」）
 *   课件切换：decks.length > 1 时 div.pq-journey__decktabs[role=tablist] 内
 *             button[role=tab][data-pq-journey-tab="0.."][aria-selected=false][disabled]
 *   运行场：  article.pq-beat--playground[data-pq-beat-kind=playground] 内
 *             div.pq-beat__placeholder[data-pq-playground-placeholder]（「运行场 · 即将开放」）
 *             + pre.pq-beat__code（只读代码）
 *
 * #71 的落点（换肤 / 原生演示）
 *   嵌入演示：article.pq-beat--demo 内 div.pq-skin[data-pq-skin-host=demo][data-pq-skin-page=文件名]
 *             > div.pq-skin__bar（标题 + 地区色 + 「展开」）+ div.pq-skin__frame > iframe.pq-beat__frame；
 *             iframe 同源加载后由 PyQuestSkin 注入 style[data-pq-skin]
 *   原生演示：demo 节拍带 "native": "<id>"（不含 iframe）时交给 PyQuestNative.mount：
 *             div.pq-native[data-pq-native=<id>]，换拍 / 切屏时卸载
 *
 * 档案语义（GDD §13 形状不变）
 *   levels[wXX].journey.visited —— 看过的节拍 id（首次访问时追加）；
 *     「理解检查」在作答后才计入 visited（看 ≥80% 与「全部 check 已答」都从它推导，
 *     不另加字段）；续看位置 = visited 中序号最大的节拍。
 *   completed / rewarded —— 完成标记与「+20 已发」（只发一次）。
 *   金币只走 Core.grantCoins；写 levels 前先 Core.ensureArchiveShape(state)。
 *   进入手动设置 archive.levelId = id。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Campaign = window.PyQuestCampaign;
  var Questions = window.PyQuestQuestions; // 行内 `code` 渲染与题池 URL 都复用 questions.js（它在加载顺序上先于本文件）
  if (!Core || !Campaign) { console.error("[pyquest] core.js / campaign.js 未加载"); return; }
  if (!Questions) { console.error("[pyquest] questions.js 未加载"); return; }

  var RATIO = 0.8;       // 看过 ≥80% 节拍
  var REWARD = 20;       // 首次完成课程旅程的进步奖励
  var SAVE_DELAY = 300;  // 节拍访问的合并落盘（毫秒）
  var DEFAULT_SPEAKER = "小蟒";
  var KIND_LABEL = {
    narration: "旁白", point: "要点", code: "代码", demo: "演示",
    playground: "运行场", check: "理解检查", fieldnote: "课堂实录", scene: "过场",
  };

  var cache = {};     // id → journey JSON
  var current = null; // 当前旅程视图（同一时刻只有一个）

  /* ---------- 内容加载（缓存 + 形状校验） ---------- */

  function isSafeSrc(src) {
    // 站点根相对路径：以 / 开头、不以 // 开头、无 scheme（GDD §15：拒绝 javascript:/data:/外链）
    return typeof src === "string" && /^\/(?!\/)/.test(src) && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(src);
  }
  // 原生演示 id（#71）：与 PyQuestNative.register 的 id 规则一致
  function isNativeId(value) { return typeof value === "string" && /^[a-z0-9][a-z0-9-]*$/.test(value); }

  function assertJourney(data) {
    if (!data || typeof data !== "object" || !Array.isArray(data.beats) || !data.beats.length) {
      throw new Error("课程旅程内容损坏：缺少节拍");
    }
    data.beats.forEach(function (beat) {
      if (!beat || typeof beat.id !== "string" || typeof beat.kind !== "string" || !KIND_LABEL[beat.kind]) {
        throw new Error("课程旅程内容损坏：节拍 id / kind 非法");
      }
      if (beat.kind === "demo" && !isSafeSrc(beat.src) && !isNativeId(beat.native)) {
        throw new Error("课程旅程内容损坏：演示地址必须是站点根相对路径，或原生演示 id");
      }
    });
    return data;
  }

  function load(id) {
    if (cache[id]) return Promise.resolve(cache[id]);
    if (!Core.siteRoot) return Promise.reject(new Error("站点根未知：加载器尚未注入 PyQuestCore.siteRoot"));
    return fetch(Core.siteRoot + "pyquest/game/" + id + ".journey.json", { credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error("课程旅程加载失败：" + response.status);
        return response.json();
      })
      .then(function (data) { return assertJourney(data); })
      .then(function (data) { cache[id] = data; return data; });
  }

  /* ---------- 档案读写 ---------- */

  function recordOf(view) { return view.game.state.levels[view.id].journey; }

  function beatIds(view, kind) {
    return view.journey.beats.filter(function (b) { return !kind || b.kind === kind; }).map(function (b) { return b.id; });
  }

  function isComplete(view) {
    var rec = recordOf(view);
    var known = beatIds(view);
    var seen = rec.visited.filter(function (id) { return known.indexOf(id) >= 0; }).length;
    if (seen < Math.ceil(known.length * RATIO)) return false;
    return beatIds(view, "check").every(function (id) { return rec.visited.indexOf(id) >= 0; });
  }

  function resumeIndex(view) {
    var rec = recordOf(view);
    var best = -1;
    rec.visited.forEach(function (id) {
      var i = view.journey.beats.findIndex(function (b) { return b.id === id; });
      if (i > best) best = i;
    });
    return best < 0 ? 0 : best;
  }

  function markVisited(view, beat, answered) {
    var rec = recordOf(view);
    // 理解检查只在作答后才计入 visited（完成判定「全部 check 已答」由此推导，不另加字段）
    if ((beat.kind !== "check" || answered) && rec.visited.indexOf(beat.id) < 0) {
      rec.visited.push(beat.id);
      scheduleSave(view);
    }
    evaluate(view);
  }

  function scheduleSave(view) {
    view.dirty = true;
    window.clearTimeout(view.timer);
    view.timer = window.setTimeout(function () { flush(view); }, SAVE_DELAY);
  }

  function flush(view) {
    view = view || current;
    if (!view || !view.dirty) return;
    window.clearTimeout(view.timer);
    view.dirty = false;
    // 新游戏 / 导入会换掉 game.state：过期的去抖保存不能把旧档案写回去
    var active = window.PyQuestGame && window.PyQuestGame.active;
    if (active && active.state !== view.game.state) return;
    Core.saveArchive(view.game.state);
  }

  function evaluate(view) {
    var rec = recordOf(view);
    if (rec.completed || !isComplete(view)) return;
    rec.completed = true;
    var granted = false;
    if (!rec.rewarded) {
      rec.rewarded = true;      // 先置标记再发放：grantCoins 内部的落盘要带上这两个标记
      granted = Core.grantCoins(view.game.state, REWARD) > 0;
      window.clearTimeout(view.timer); // grantCoins 已把含 visited / completed / rewarded 的档案落盘
      view.dirty = false;
      if (granted) play("coin");
    } else {
      scheduleSave(view);
    }
    renderDoneBadge(view);
    renderCompletion(view, granted);
  }

  function play(name) {
    var audio = window.PyQuestAudio;
    if (audio && typeof audio.play === "function") audio.play(name);
  }

  /* ---------- 文本：textContent 为主，行内反引号 → <code>（复用 questions.js 的 renderInline） ---------- */

  // 行内代码只认反引号对；样式类 pq-inline-code 由 journey.css 承担（试炼 / 裂隙的裸 <code> 走 trial.css）
  var INLINE_CODE = "pq-inline-code";
  function appendInline(parent, text) { return Questions.renderInline(parent, text, INLINE_CODE); }

  function paragraphs(container, text, className) {
    String(text == null ? "" : text).split("\n").forEach(function (line) {
      if (!line.trim()) return;
      container.appendChild(appendInline(Core.element("p", className), line));
    });
    return container;
  }

  function svg(markup, className) {
    var wrap = document.createElement("div");
    wrap.innerHTML = markup; // 仅本文件内的静态 SVG 字符串（无内容字段），取回后清空容器
    var node = wrap.firstChild;
    while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
    if (className) node.setAttribute("class", className);
    return node;
  }

  // 小蟒：AI 学伴化的小蛇（GDD §3）。自绘贴纸风：2px 墨线 + 平涂
  var SNAKE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 64" aria-hidden="true" focusable="false">' +
    '<path d="M8 54c0-10 10-14 22-14s16-6 20-14" fill="none" stroke="#2f6b3a" stroke-width="9" stroke-linecap="round"/>' +
    '<path d="M8 54c0-10 10-14 22-14s16-6 20-14" fill="none" stroke="#3f8a4c" stroke-width="4" stroke-linecap="round"/>' +
    '<circle cx="52" cy="20" r="11" fill="#3f8a4c" stroke="#2b1d0e" stroke-width="2"/>' +
    '<circle cx="56" cy="16" r="3" fill="#fff" stroke="#2b1d0e" stroke-width="1.5"/>' +
    '<circle cx="56.8" cy="16.6" r="1.4" fill="#2b1d0e"/>' +
    '<path d="M62 24l8 2-8 3" fill="none" stroke="#b23a3a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  // 地区过场插画：远山近丘 + 帐篷 + 地区色三角旗 + 篝火（营地口吻；地区色由 --pq-accent 注入）
  var SCENE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 440" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">' +
    '<circle cx="980" cy="110" r="56" fill="#e3a33b" opacity="0.85"/>' +
    '<path d="M0 300Q200 180 420 290T820 280T1200 300V440H0Z" fill="#8a7a66" opacity="0.5"/>' +
    '<path d="M0 360Q260 240 520 350T1200 340V440H0Z" fill="#2f6b3a" opacity="0.85"/>' +
    '<path d="M560 440l70-130 70 130z" fill="#f3e7c9" stroke="#2b1d0e" stroke-width="4" stroke-linejoin="round"/>' +
    '<path d="M630 312V236" stroke="#2b1d0e" stroke-width="5" stroke-linecap="round"/>' +
    '<path d="M630 236l74 17-74 17z" fill="var(--pq-accent)" stroke="#2b1d0e" stroke-width="3" stroke-linejoin="round"/>' +
    '<path d="M440 424c-16-28 10-44 6-76 24 20 34 44 20 76z" fill="#e07a2f" stroke="#2b1d0e" stroke-width="3" stroke-linejoin="round"/>' +
    '<path d="M406 430h68" stroke="#2b1d0e" stroke-width="7" stroke-linecap="round"/>' +
    '</svg>';

  var OPT_KEYS = ["A", "B", "C", "D"];

  function appendTitle(article, beat) {
    if (beat.title) article.appendChild(Core.element("h3", "pq-beat__title", beat.title));
  }

  function appendCode(article, code) {
    var pre = Core.element("pre", "pq-beat__code");
    pre.appendChild(Core.element("code", "", code));
    article.appendChild(pre);
  }

  /* ---------- 节拍渲染器（每种 kind 一个函数：article → 内容） ---------- */

  var RENDERERS = {
    narration: function (view, beat, article) {
      article.classList.add("pq-beat--narration");
      var speaker = beat.speaker || DEFAULT_SPEAKER;
      var avatar = Core.element("div", "pq-beat__avatar");
      avatar.setAttribute("aria-hidden", "true");
      avatar.appendChild(svg(SNAKE_SVG, "pq-beat__avatar-svg"));
      var bubble = Core.element("div", "pq-beat__bubble");
      bubble.appendChild(Core.element("p", "pq-beat__speaker", speaker));
      bubble.appendChild(appendInline(Core.element("p", "pq-beat__text pq-serif"), beat.text)); // 小蟒旁白用衬线（#78）
      article.appendChild(avatar);
      article.appendChild(bubble);
    },

    point: function (view, beat, article) {
      appendTitle(article, beat);
      article.appendChild(paragraphs(Core.element("div", "pq-beat__body"), beat.body));
      if (beat.code) appendCode(article, beat.code);
    },

    code: function (view, beat, article) {
      appendTitle(article, beat);
      appendCode(article, beat.code);
      article.appendChild(paragraphs(Core.element("div", "pq-beat__notes"), beat.note, "pq-beat__note"));
    },

    demo: function (view, beat, article) {
      appendTitle(article, beat);
      var box = Core.element("div", "pq-beat__demo");
      var Native = window.PyQuestNative;
      if (beat.native && Native && typeof Native.mount === "function") {
        // 原生演示（#71）：不含 iframe，容器由 native.js 提供（标题条 / 重置 / 展开 / 状态机）；
        // 实例记在 view 上，换拍时在 showBeat 里 destroy()
        view.native = Native.mount(box, {
          id: beat.native, title: beat.title || "原生演示",
          ctx: { game: view.game, id: view.id, journey: view.journey, beat: beat, level: view.level, region: view.region },
        });
      } else if (beat.native) {
        box.appendChild(Core.element("p", "pq-alert", "原生演示容器未加载"));
      } else {
        var frame = document.createElement("iframe");
        frame.className = "pq-beat__frame";
        frame.title = beat.title || "嵌入演示";
        frame.src = Core.siteRoot + beat.src.replace(/^\//, ""); // 站点根相对 → 绝对（子路径由加载器推导）
        frame.setAttribute("allowfullscreen", "");
        frame.setAttribute("allow", "fullscreen");
        frame.setAttribute("loading", "lazy");
        frame.setAttribute("data-pq-demo-src", beat.src);
        // 换肤（#71）：同源加载后注入游戏皮肤，外面套去边框的游戏容器（工具条 + 展开）；
        // 地区色由皮肤模块从 section 的 --pq-accent 读取。皮肤模块缺失时退回裸 iframe。
        var skin = window.PyQuestSkin && typeof PyQuestSkin.apply === "function"
          ? PyQuestSkin.apply(frame, { kind: "demo", page: beat.src, title: frame.title })
          : null;
        box.appendChild(skin ? skin.el : frame);
      }
      if (beat.hint) box.appendChild(paragraphs(Core.element("div", "pq-beat__hints"), beat.hint, "pq-beat__hint"));
      article.appendChild(box);
    },

    playground: function (view, beat, article) {
      // 迷你运行场由 #54 的宿主页承载；此前先给占位卡（仍计入已看）
      appendTitle(article, beat);
      appendCode(article, beat.code);
      var placeholder = Core.element("div", "pq-beat__placeholder");
      placeholder.setAttribute("data-pq-playground-placeholder", "");
      placeholder.setAttribute("role", "note");
      placeholder.appendChild(Core.element("strong", "", "运行场 · 即将开放"));
      placeholder.appendChild(Core.element("span", "", "这一拍先读代码即可；运行场开放后任何奖励也不依赖它。"));
      if (beat.expect) {
        placeholder.appendChild(Core.element("p", "pq-beat__note pq-beat__expect", "预期输出：" + beat.expect.split("\n").join(" / ")));
      }
      article.appendChild(placeholder);
    },

    check: function (view, beat, article) {
      var q = appendInline(Core.element("p", "pq-beat__question"), beat.q);
      q.id = "pq-beat-q-" + beat.id;
      article.appendChild(q);
      var opts = Core.element("div", "pq-beat__opts");
      opts.setAttribute("role", "group");
      opts.setAttribute("aria-labelledby", q.id);
      var buttons = beat.opts.map(function (opt, i) {
        var btn = Core.button("", "pq-beat__opt");
        btn.setAttribute("data-pq-option", String(i));
        btn.appendChild(Core.element("span", "pq-beat__opt-key", OPT_KEYS[i] || String(i + 1)));
        btn.appendChild(appendInline(Core.element("span", "pq-beat__opt-text"), opt));
        btn.addEventListener("click", function () { choose(view, beat, buttons, feedback, i); });
        opts.appendChild(btn);
        return btn;
      });
      article.appendChild(opts);
      var feedback = Core.element("div", "pq-beat__feedback");
      feedback.setAttribute("role", "status");
      feedback.setAttribute("aria-live", "polite");
      feedback.hidden = true;
      article.appendChild(feedback);
      if (recordOf(view).visited.indexOf(beat.id) >= 0) lockCheck(beat, buttons, feedback, view.answers[beat.id]);
    },

    fieldnote: function (view, beat, article) {
      // 课堂实录：只来自生产仓真实转写（GDD §3 安老师）；轻度裁剪，不编造
      article.classList.add("pq-beat--fieldnote");
      article.appendChild(Core.element("span", "pq-beat__fieldlabel", "课堂实录"));
      var date = Core.element("p", "pq-beat__date");
      var time = Core.element("time", "", beat.date);
      time.setAttribute("datetime", beat.date);
      date.appendChild(time);
      article.appendChild(date);
      article.appendChild(appendInline(Core.element("blockquote", "pq-beat__quote pq-serif"), beat.text)); // 课堂实录用衬线（#78）
      var footer = Core.element("footer", "pq-beat__context pq-serif");
      footer.appendChild(Core.element("strong", "", "安老师"));
      footer.appendChild(document.createTextNode(" · " + beat.context));
      article.appendChild(footer);
    },

    scene: function (view, beat, article) {
      var figure = Core.element("figure", "pq-beat__scene");
      figure.setAttribute("data-pq-art", beat.art);
      var art = Core.element("div", "pq-beat__art");
      art.appendChild(svg(SCENE_SVG, "pq-beat__art-svg"));
      figure.appendChild(art);
      figure.appendChild(appendInline(Core.element("figcaption", "pq-beat__caption"), beat.caption));
      article.appendChild(figure);
    },
  };

  // 锁定一道理解检查：chosen 为本次会话内的选择；undefined = 以前的会话答过（只知已答，不知对错）
  function lockCheck(beat, buttons, feedback, chosen) {
    buttons.forEach(function (btn, i) {
      btn.disabled = true; // 作答后锁定：不可改选
      btn.classList.toggle("is-correct", i === beat.a);
      btn.classList.toggle("is-chosen", i === chosen);
      btn.classList.toggle("is-wrong", i === chosen && i !== beat.a);
    });
    Core.clear(feedback);
    var verdict;
    if (chosen === undefined) verdict = Core.element("span", "pq-beat__verdict is-done", "已作答");
    else verdict = Core.element("span", "pq-beat__verdict " + (chosen === beat.a ? "is-correct" : "is-wrong"), chosen === beat.a ? "答对了" : "答错了");
    feedback.appendChild(verdict);
    feedback.appendChild(appendInline(Core.element("p", "pq-beat__explain pq-serif"), beat.explain)); // 解析用衬线（#78）
    feedback.hidden = false;
  }

  function choose(view, beat, buttons, feedback, option) {
    if (recordOf(view).visited.indexOf(beat.id) >= 0) return; // 已锁定
    view.answers[beat.id] = option;
    lockCheck(beat, buttons, feedback, option);
    play(option === beat.a ? "correct" : "wrong"); // 对错由反馈块（role=status）播报，页脚状态不重复
    markVisited(view, beat, true); // 理解检查作答后计入 visited（不计金币、不计星级）
  }

  function renderBeat(view, index) {
    var beat = view.journey.beats[index];
    var article = Core.element("article", "pq-beat pq-beat--" + beat.kind);
    article.tabIndex = -1;
    article.setAttribute("data-pq-beat", beat.id);
    article.setAttribute("data-pq-beat-kind", beat.kind);
    article.setAttribute("aria-label", "第 " + (index + 1) + " 节拍 · " + (KIND_LABEL[beat.kind] || beat.kind));
    (RENDERERS[beat.kind] || RENDERERS.narration)(view, beat, article);
    return article;
  }

  /* ---------- 屏幕 ---------- */

  function buildBar(view) {
    var section = view.section, level = view.level, region = view.region, journey = view.journey;
    var bar = Core.element("header", "pq-journey__bar");
    var heading = Core.element("div", "pq-journey__heading");
    heading.appendChild(Core.element("p", "pq-journey__eyebrow", (region ? region.name + " · " + region.module + " · " : "") + "课程旅程"));
    var title = Core.element("h2", "pq-journey__title pq-display", journey.title || level.title); // 屏幕标题用展示字体（#78）
    heading.appendChild(title); // 区域名用 Game#show 写的 aria-label（课程旅程 W01 · 标题），不再 aria-labelledby
    view.doneBadge = Core.element("span", "pq-journey__done");
    heading.appendChild(view.doneBadge);
    bar.appendChild(heading);

    var total = journey.beats.length;
    var progress = Core.element("div", "pq-journey__progress");
    progress.setAttribute("role", "progressbar");
    progress.setAttribute("aria-label", "课程旅程进度");
    progress.setAttribute("aria-valuemin", "1");
    progress.setAttribute("aria-valuemax", String(total));
    view.progressFill = Core.element("div", "pq-journey__progress-fill");
    view.progressText = Core.element("span", "pq-journey__progress-text");
    progress.appendChild(view.progressFill);
    progress.appendChild(view.progressText);
    bar.appendChild(progress);

    var actions = Core.element("div", "pq-journey__actions");
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", "课程旅程操作");
    var hint = Core.element("span", "pq-journey__hint", "即将开放");
    hint.id = "pq-journey-deck-hint";
    journey.decks.forEach(function (deck, i) {
      // 完整课件（#54 接线）：每份周课件一个禁用按钮，带站点根相对文件名
      var btn = Core.button("完整课件", "pq-btn pq-btn--sm pq-journey__deck");
      btn.setAttribute("data-pq-journey-deck", deck);
      btn.setAttribute("data-pq-journey-deck-index", String(i));
      btn.setAttribute("aria-describedby", hint.id);
      btn.disabled = true;
      actions.appendChild(btn);
    });
    actions.appendChild(hint);
    var back = Core.button("返回地图", "pq-btn pq-btn--ghost pq-btn--sm", function () { leave(view); });
    back.setAttribute("data-pq-journey-back", "");
    actions.appendChild(back);
    bar.appendChild(actions);

    if (journey.decks.length > 1) {
      // 多课件周（W07）：课件切换 tab 以禁用态占位，#54 接线后生效
      var tabs = Core.element("div", "pq-journey__decktabs");
      tabs.setAttribute("role", "tablist");
      tabs.setAttribute("aria-label", "课件切换");
      journey.decks.forEach(function (deck, i) {
        var tab = Core.button(journey.deckTabs[i] || deck, "pq-journey__tab");
        tab.setAttribute("role", "tab");
        tab.setAttribute("data-pq-journey-tab", String(i));
        tab.setAttribute("aria-selected", "false");
        tab.disabled = true;
        tabs.appendChild(tab);
      });
      bar.appendChild(tabs);
    }
    return bar;
  }

  function buildTrack(view) {
    var nav = Core.element("nav", "pq-journey__track");
    nav.setAttribute("aria-label", "节拍");
    view.journey.beats.forEach(function (beat, i) {
      var tick = Core.button("", "pq-journey__tick");
      tick.setAttribute("data-pq-journey-tick", String(i));
      tick.setAttribute("aria-label", "第 " + (i + 1) + " 节拍 · " + (KIND_LABEL[beat.kind] || beat.kind));
      tick.addEventListener("click", function () { showBeat(view, i); });
      nav.appendChild(tick);
    });
    view.ticks = Array.prototype.slice.call(nav.children);
    return nav;
  }

  function buildFooter(view) {
    var footer = Core.element("footer", "pq-journey__nav");
    view.prevBtn = Core.button("上一节拍", "pq-btn pq-btn--sm", function () { showBeat(view, view.index - 1); });
    view.prevBtn.setAttribute("data-pq-journey-prev", "");
    view.status = Core.element("p", "pq-journey__status");
    view.status.setAttribute("role", "status");
    view.status.setAttribute("aria-live", "polite");
    view.status.setAttribute("data-pq-journey-status", "");
    view.nextBtn = Core.button("下一节拍", "pq-btn pq-btn--sm pq-btn--primary", function () { showBeat(view, view.index + 1); });
    view.nextBtn.setAttribute("data-pq-journey-next", "");
    footer.appendChild(view.prevBtn);
    footer.appendChild(view.status);
    footer.appendChild(view.nextBtn);
    return footer;
  }

  function build(view) {
    var section = view.section;
    section.appendChild(buildBar(view));
    view.body = Core.element("div", "pq-journey__body");
    section.appendChild(view.body);
    section.appendChild(buildTrack(view));
    section.appendChild(buildFooter(view));
    renderDoneBadge(view);
  }

  function renderDoneBadge(view) {
    var rec = recordOf(view);
    Core.clear(view.doneBadge);
    view.doneBadge.textContent = rec.completed ? "已完成" : "进行中";
    view.doneBadge.className = "pq-journey__done" + (rec.completed ? " is-done" : "");
    view.section.setAttribute("data-pq-journey-completed", rec.completed ? "true" : "false");
  }

  function renderCompletion(view, granted) {
    var card = Core.element("div", "pq-journey__completion");
    card.setAttribute("role", "status");
    card.appendChild(Core.element("p", "pq-journey__completion-title pq-display", "课程旅程完成"));
    card.appendChild(Core.element("p", "pq-journey__completion-text",
      granted ? "看过 ≥80% 的节拍并答完全部理解检查，金币 +" + REWARD + "（仅首次）。" : "看过 ≥80% 的节拍并答完全部理解检查。"));
    card.appendChild(Core.button("返回地图", "pq-btn pq-btn--sm", function () { leave(view); }));
    view.body.appendChild(card);
  }

  function showBeat(view, index) {
    var beats = view.journey.beats;
    if (index < 0 || index >= beats.length) return;
    view.index = index;
    var beat = beats[index];
    if (view.native) { view.native.destroy(); view.native = null; } // 原生演示：换拍即卸载（切屏由 native.js 的屏幕钩子兜底）
    Core.clear(view.body);
    var article = renderBeat(view, index);
    view.body.appendChild(article);
    view.section.setAttribute("data-pq-beat-index", String(index));
    var n = index + 1, total = beats.length;
    view.section.setAttribute("data-pq-progress", n + "," + total);
    view.progressFill.style.width = (n / total * 100) + "%";
    view.progressText.textContent = n + " / " + total;
    view.section.querySelector('[role="progressbar"]').setAttribute("aria-valuenow", String(n));
    view.prevBtn.disabled = index === 0;
    view.nextBtn.disabled = index === total - 1;
    view.ticks.forEach(function (tick, i) {
      if (i === index) tick.setAttribute("aria-current", "step"); else tick.removeAttribute("aria-current");
    });
    view.status.textContent = "第 " + n + " 节拍 · " + (KIND_LABEL[beat.kind] || beat.kind);
    refreshTicks(view);
    markVisited(view, beat);
    Core.hooks.runAfter("showJourneyBeat", { game: view.game, id: view.id, journey: view.journey, index: index, beat: beat, article: article });
  }

  function refreshTicks(view) {
    var rec = recordOf(view);
    view.ticks.forEach(function (tick, i) {
      var id = view.journey.beats[i].id;
      var seen = rec.visited.indexOf(id) >= 0;
      tick.classList.toggle("is-visited", seen);
      tick.classList.toggle("is-check", view.journey.beats[i].kind === "check");
      tick.setAttribute("aria-label", "第 " + (i + 1) + " 节拍 · " + (KIND_LABEL[view.journey.beats[i].kind] || "") + (seen ? "（已看）" : ""));
    });
  }

  function leave(view) {
    flush(view);
    var game = view.game;
    if (current === view) current = null;
    game.showMap();
    if (window.PyQuestMap && typeof window.PyQuestMap.refresh === "function") window.PyQuestMap.refresh(game);
  }

  function open(game, id, options) {
    var level = Campaign.levelById(id);
    if (!level || !game.state) return null;
    var section = game.show("showJourney", "课程旅程 " + Campaign.weekLabel(level) + " · " + level.title, "journey");
    section.setAttribute("data-pq-journey", id);
    section.setAttribute("data-pq-journey-state", "loading");
    var region = Campaign.regionOf(id);
    if (region) section.style.setProperty("--pq-accent", region.accent);
    section.appendChild(Core.element("div", "pq-loading", "课程旅程加载中…"));
    var token = game.token;

    load(id).then(function (journey) {
      if (token !== game.token) return null; // 用户已离开：丢弃过期响应
      Core.ensureArchiveShape(game.state);   // 写 levels 前先补形（#40 导出即存档原样的规则）
      game.state.levelId = id;
      var view = { game: game, id: id, level: level, region: region, section: section, journey: journey, index: 0, answers: {}, timer: 0, dirty: false };
      current = view;
      Core.clear(section);
      build(view);
      section.setAttribute("data-pq-journey-state", "ready");
      // 指定起始节拍（完整课件模式返回原节拍）优先于续看位置；越界时退回续看位置
      var startIndex = options && Number.isInteger(options.startIndex) ? options.startIndex : NaN;
      showBeat(view, startIndex >= 0 && startIndex < journey.beats.length ? startIndex : resumeIndex(view));
      evaluate(view); // 导入的档案可能已满足完成条件（例如 rewarded=false 的旧档）
      Core.hooks.runAfter("showJourney", view);
      return view;
    }).catch(function (error) {
      if (token !== game.token) return;
      Core.clear(section);
      section.setAttribute("data-pq-journey-state", "error");
      var alert = Core.element("p", "pq-alert", "课程旅程暂时无法打开：" + (error && error.message ? error.message : "未知错误"));
      alert.setAttribute("role", "alert");
      section.appendChild(alert);
      section.appendChild(Core.button("返回地图", "pq-btn pq-btn--ghost", function () { game.showMap(); }));
    });
    return section;
  }

  /* ---------- 键盘：← → 换拍（iframe 内的按键不会冒泡到舞台） ---------- */

  document.addEventListener("keydown", function (event) {
    if (!current || event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    var section = current.section;
    if (!section.isConnected || !section.contains(event.target)) return;
    if (event.target.closest("iframe, [data-pq-native]")) return; // 原生演示（#71/#74）里的方向键归演示自己（如滑块）
    event.preventDefault();
    showBeat(current, current.index + (event.key === "ArrowRight" ? 1 : -1));
  });

  /* ---------- 关卡面板：启用「课程旅程」占位按钮 ---------- */

  Core.hooks.after("showLevelPanel", function (ctx) {
    var dialog = ctx.dialog;
    if (!dialog) return;
    var btn = dialog.querySelector('[data-pq-action="journey"]');
    var hint = dialog.querySelector("#pq-action-hint-journey");
    if (!btn) return;
    btn.disabled = false;
    btn.setAttribute("data-pq-journey-entry", ctx.id);
    btn.addEventListener("click", function () { ctx.close(); open(ctx.game, ctx.id); });
    if (!hint) return;
    var rec = ctx.game.state.levels && ctx.game.state.levels[ctx.id] && ctx.game.state.levels[ctx.id].journey;
    var visited = rec && Array.isArray(rec.visited) ? rec.visited.length : 0;
    var done = !!(rec && rec.completed);
    hint.textContent = done ? "已完成 · 可重温" : visited ? "已看 " + visited + " 个节拍 · 继续" : "按序呈现的本周课程内容";
    btn.textContent = done ? "重温" : visited ? "继续" : "进入";
    load(ctx.id).then(function (journey) {
      if (!hint.isConnected) return; // 面板已关闭
      var total = journey.beats.length;
      var checks = journey.beats.filter(function (b) { return b.kind === "check"; }).length;
      hint.textContent = done ? "已完成 · 可重温" : visited ? "已看 " + visited + " / " + total + " 个节拍 · 继续" : total + " 个节拍 · 含 " + checks + " 道理解检查";
    }).catch(function () {
      // 内容文件缺失：保持禁用占位（提示改写），不让玩家进到一个报错页
      if (!btn.isConnected) return;
      btn.disabled = true;
      btn.textContent = "进入";
      hint.textContent = "课程旅程内容暂缺";
    });
  });

  // 离开旅程前把合并中的落盘立刻写出（返回地图之外的所有屏幕切换路径）
  ["showMenu", "showMap", "showArchive", "showSettings", "showAbout", "showJourney"].forEach(function (name) {
    Core.hooks.before(name, function () { flush(); });
  });
  window.addEventListener("pagehide", function () { flush(); });

  window.PyQuestJourney = {
    RATIO: RATIO,
    REWARD: REWARD,
    open: open,
    load: load,
    current: function (game) {
      if (!current || (game && current.game !== game) || !current.section.isConnected) return null;
      return { id: current.id, index: current.index, beat: current.journey.beats[current.index], journey: current.journey };
    },
  };
})();
