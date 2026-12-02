/* ============================================================
 * skin.js — PyQuestSkin：通用「皮肤」模块（GDD §7「嵌入演示与换肤」，#71）
 *
 * 把 deck-skin.js（#54）里的课件换肤抽成通用模块：任何**同源** iframe 加载后，向其文档注入
 * style[data-pq-skin]——游戏调色（.pq-root 的 --pq-*）覆盖页面自己的设计 token 与硬编码色、
 * 字体（正文 / 等宽）、按钮 / 输入 / 开关样式、隐藏页眉与回链、羊皮纸底色；外层用去边框的
 * 游戏容器（工具条：标题 + 地区色 + 展开）包住。换肤只改外观不改内容：演示原件一行不动。
 * 展示字体（pq-display.woff2）是只含游戏标题字形的子集，不往演示正文里注。
 *
 * ------------------------------------------------------------
 * 接缝（后续工单只依赖这里公开的东西）
 * ------------------------------------------------------------
 * PyQuestSkin.apply(iframe, { kind, page, title?, accent?, toolbar?, frame?, onLoad? }) → entry | null
 *   kind   "deck" | "demo" | "playground"
 *   page   站点根相对路径或文件名（取文件名、忽略 ?mode= 查询串查映射表 PAGES）
 *   返回 entry = { iframe, el, opts, detach(), resolved() }：
 *     - 容器 div.pq-skin[data-pq-skin-host=kind][data-pq-skin-page] 包住 iframe，放在 iframe 原来的位置；
 *       iframe 尚未入文档时容器也先建好，调用方改 appendChild(entry.el)；
 *     - 工具条 div.pq-skin__bar[role=group] > span.pq-skin__accent（地区色圆点）+ span.pq-skin__title
 *       + button.pq-skin__expand「展开」（data-pq-skin-expand，aria-haspopup=dialog）；toolbar:false 不建；
 *     - frame:false 不建容器（deck-skin 自己有弹层），只做注入；
 *     - iframe 同源 load → inject()；跨源（被导航到别处）不注入；
 *     - onLoad(doc, win, entry) 在注入后回调（deck-skin 用它挂「返回游戏」/ Esc 转发）；
 *     - detach() 移除 load 监听（容器留在原地，调用方清理 DOM 即可）；
 *     - resolved() → { kind, page, accent, palette }：地区色 = 显式 accent，否则读容器处的 --pq-accent
 *   「展开」：宽弹层（role=dialog，.pq-modal--skin）里再开一份同样换肤的演示（allowfullscreen），
 *   底部「返回游戏」关闭；离开任何屏幕时自动关闭（与 deck-skin 同一兜底）。打开不发金币、不改进度。
 *
 * PyQuestSkin.inject(doc, opts) → <style data-pq-skin=kind>（幂等：已有则只改写文本）
 * PyQuestSkin.css(kind, opts) → 皮肤样式文本（纯函数；PyQuestDeck.skinCss 即 css("deck", …)）
 * PyQuestSkin.palette()     → { parchment, parchmentDeep, ink, forest, river, gold, rock, danger, camp,
 *                              fontBody, fontMono }（从 .pq-root 的 --pq-* 读取，读不到用 GDD §14 兜底）
 * PyQuestSkin.tones(accent, p) → 全部派生色（映射表的「角色」就是这里的键）
 * PyQuestSkin.PAGES / pageOf(src) —— 每页映射表 / 路径 → 文件名
 *
 * 每页映射的形状（PAGES[文件名]）
 *   tokens  "pyv2" —— 覆盖 pyv2.css 的 20 个 --pyv2-* token（链接 pyv2.css 的四个演示页）
 *   vars    { "--页面变量": 角色 } —— 页面自带的变量表（角色 = tones() 的键）
 *   hide    隐藏的页眉 / 回链选择器
 *   css(t)  页面里写死的颜色（面板、按钮、芯片、链接、语法高亮）→ CSS 行数组；t 是 tones()
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  if (!Core) { console.error("[pyquest] core.js 未加载"); return; }

  var KINDS = ["deck", "demo", "playground"];
  var EXPAND_LABEL = "展开";
  var BACK_LABEL = "返回游戏";
  var BODY_FONT = '"Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif';
  var MONO_FONT = '"JetBrains Mono","Fira Mono",ui-monospace,"Cascadia Code",Consolas,monospace';

  /* ---------- 调色 ---------- */

  // GDD §14 调色兜底：正常从 .pq-root 的 --pq-* token 读取（base.css 是单一事实源）
  var FALLBACK = {
    parchment: "#f3e7c9", parchmentDeep: "#e8d5a8", ink: "#2b1d0e",
    forest: "#2f6b3a", river: "#3aa7b8", gold: "#e3a33b", rock: "#8a7a66", danger: "#b23a3a", camp: "#e07a2f",
  };
  // 羊皮纸家族里 token 表没有的几档：卡纸（比羊皮纸亮一档）、金线褐、墨的弱化档、王城靛（GDD §2）
  var PAPER = "#fbf4e3", BORDER = "#d9c79c", BORDER_2 = "#b89f6a", MUTED = "#6b5a42", INDIGO = "#6b3fa0", INDIGO_DEEP = "#56328a";

  function palette() {
    var root = document.querySelector(".pq-root");
    var cs = root ? window.getComputedStyle(root) : null;
    function pick(token, fallback) {
      var v = cs ? cs.getPropertyValue(token).trim() : "";
      return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback;
    }
    function stack(token, fallback) {
      var v = cs ? cs.getPropertyValue(token).trim() : "";
      return v || fallback;
    }
    return {
      parchment: pick("--pq-parchment", FALLBACK.parchment),
      parchmentDeep: pick("--pq-parchment-deep", FALLBACK.parchmentDeep),
      ink: pick("--pq-ink", FALLBACK.ink),
      forest: pick("--pq-forest", FALLBACK.forest),
      river: pick("--pq-river", FALLBACK.river),
      gold: pick("--pq-gold", FALLBACK.gold),
      rock: pick("--pq-rock", FALLBACK.rock),
      danger: pick("--pq-danger", FALLBACK.danger),
      camp: pick("--pq-camp", FALLBACK.camp),
      fontBody: stack("--pq-font-body", BODY_FONT),
      fontMono: stack("--pq-font-mono", MONO_FONT),
    };
  }

  function hexToRgb(hex) {
    var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [0, 0, 0];
  }
  function shade(hex, factor) { // 变暗：强调色的 deep 档
    return "#" + hexToRgb(hex).map(function (c) { return Math.round(c * factor).toString(16).padStart(2, "0"); }).join("");
  }
  function rgba(hex, alpha) {
    var rgb = hexToRgb(hex);
    return "rgba(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + "," + alpha + ")";
  }
  function isHex(value) { return /^#[0-9a-f]{6}$/i.test(value || ""); }
  function accentOf(value) { return (isHex(value) && value.toLowerCase()) || FALLBACK.camp; }

  // 全部派生色：映射表与皮肤 CSS 只认这里的键
  function tones(accent, p) {
    accent = accentOf(accent);
    var deep = shade(accent, 0.72);
    return {
      // 基础（base.css token）
      parchment: p.parchment, parchmentDeep: p.parchmentDeep, ink: p.ink, forest: p.forest, river: p.river,
      gold: p.gold, rock: p.rock, danger: p.danger, camp: p.camp,
      // 羊皮纸家族
      paper: PAPER, border: BORDER, border2: BORDER_2, muted: MUTED, indigo: INDIGO, indigoDeep: INDIGO_DEEP,
      // 地区强调色及其色阶；页面里的「主色 / 链接 / 高亮」一律落到地区色（别名 sky）
      accent: accent, accentDeep: deep, accentSoft: rgba(accent, 0.12), accentDim: rgba(accent, 0.4), accentGlow: rgba(accent, 0.18),
      sky: accent, skyDeep: deep,
      // 其它语义色的色阶
      riverDeep: shade(p.river, 0.72), violet: INDIGO, violetDeep: INDIGO_DEEP, violetSoft: rgba(INDIGO, 0.12), violetDim: rgba(INDIGO, 0.35),
      forestSoft: rgba(p.forest, 0.12), dangerSoft: rgba(p.danger, 0.1), dangerDeep: shade(p.danger, 0.75),
      goldDeep: shade(p.gold, 0.66), goldSoft: rgba(p.gold, 0.14),
      // 墨与纸的透明档
      inkSoft: rgba(p.ink, 0.72), inkFaint: rgba(p.ink, 0.06), cream: "#fff8e8",
      // 字体栈
      fontBody: p.fontBody, fontMono: p.fontMono,
    };
  }

  /* ---------- 映射表 ---------- */

  // pyv2.css :root 的 20 个 token（课件与四个链接它的演示页共用）；grad / radius / 字体三项在 tokenCss 里写
  var PYV2_TOKENS = {
    "--pyv2-bg": "parchment", "--pyv2-bg-soft": "parchmentDeep", "--pyv2-surface": "paper", "--pyv2-surface-2": "parchmentDeep",
    "--pyv2-border": "border", "--pyv2-border-2": "border2",
    "--pyv2-sky": "sky", "--pyv2-sky-deep": "skyDeep", "--pyv2-violet": "violet", "--pyv2-violet-deep": "violetDeep",
    "--pyv2-green": "forest", "--pyv2-red": "danger", "--pyv2-amber": "gold",
    "--pyv2-text": "ink", "--pyv2-body": "ink", "--pyv2-muted": "muted", "--pyv2-muted-2": "rock",
    "--pyv2-grad": "linear-gradient(92deg, SKY, GOLD)",
    "--pyv2-radius": "14px", "--pyv2-font-mono": "MONO",
  };

  // W07 两个实验室共用的变量表（同一位作者、同一套语义）
  function w07Vars() {
    return {
      "--ink": "ink", "--body": "ink", "--muted": "muted", "--paper": "parchment", "--card": "paper", "--line": "border",
      "--blue": "sky", "--blue-soft": "accentSoft", "--green": "forest", "--green-soft": "forestSoft",
      "--amber": "goldDeep", "--amber-soft": "goldSoft", "--red": "danger", "--red-soft": "dangerSoft",
      "--violet": "indigo", "--violet-soft": "violetSoft", "--mono": "fontMono",
    };
  }

  // 按钮的通用三态：次按钮卡纸底墨字，主按钮日落金
  function buttonRules(t, selector) {
    return [
      selector + "{border-color:" + t.border2 + ";background:" + t.paper + ";color:" + t.ink + ";}",
      selector + ":hover{border-color:" + t.sky + ";color:" + t.skyDeep + ";}",
      selector + ".primary{background:" + t.gold + ";color:" + t.ink + ";border-color:" + t.ink + ";}",
    ];
  }
  // 拼接 CSS 行：子数组（如 buttonRules 的返回值）先摊平，否则会被 join 用逗号粘成非法的选择器列表
  function join(list) { return [].concat.apply([], list).filter(Boolean).join("\n"); }

  var PAGES = {
    /* ---- 链接 pyv2.css 的四个演示页：token 走 PYV2_TOKENS，再补页面里写死的白 / 蓝 ---- */
    "interpreter.html": {
      tokens: "pyv2",
      hide: [".top"],
      css: function (t) {
        return join([
          "body{background-image:none !important;}",
          ".lane.py h2{color:" + t.sky + ";}",
          ".stage.on .box{border-color:" + t.sky + ";box-shadow:0 0 26px " + t.accentGlow + ";background:" + t.accentSoft + ";}",
          ".lane.c .stage.on .box{border-color:" + t.danger + ";box-shadow:0 0 26px " + t.dangerSoft + ";background:" + t.dangerSoft + ";}",
          ".token{background:" + t.paper + ";border-color:" + t.sky + ";color:" + t.skyDeep + ";box-shadow:0 6px 18px " + t.accentGlow + ";}",
          ".lane.c .token{border-color:" + t.danger + ";color:" + t.danger + ";}",
          ".console{background:" + t.paper + ";}",
          buttonRules(t, ".ctrl button"),
        ]);
      },
    },
    "base64.html": {
      tokens: "pyv2",
      hide: [".top"],
      css: function (t) {
        return join([
          ".inrow input{background:" + t.paper + ";border-color:" + t.border2 + ";color:" + t.skyDeep + ";}",
          ".inrow input:focus{border-color:" + t.sky + ";}",
          ".inrow .presets button{background:" + t.accentSoft + ";border-color:" + t.accentDim + ";color:" + t.skyDeep + ";}",
          ".inrow .presets button:hover{background:" + t.gold + ";color:" + t.ink + ";}",
          ".stagebox{background:" + t.paper + ";box-shadow:0 12px 40px " + t.inkFaint + ";}",
          buttonRules(t, ".ctrl button"),
          ".code-ref{background:" + t.paper + ";border-color:" + t.border2 + ";}",
          ".code-ref pre{color:" + t.ink + ";}",
          ".code-ref .k{color:" + t.violetDeep + ";}.code-ref .s{color:" + t.forest + ";}.code-ref .f{color:" + t.riverDeep + ";}.code-ref .c{color:" + t.rock + ";}",
        ]);
      },
    },
    "objects.html": {
      tokens: "pyv2",
      hide: [".top"],
      css: function (t) {
        return join([
          "#hint3d{background:" + t.paper + ";}",
          ".codebox{background:" + t.paper + ";}",
          ".codebox .ln{color:" + t.ink + ";}",
          ".codebox .ln.cur{background:" + t.accentSoft + ";color:" + t.skyDeep + ";}",
          ".codebox .ln.done{color:" + t.rock + ";}",
          buttonRules(t, ".ctrls button"),
          ".inspector{background:" + t.paper + ";}",
          ".inspector h3{color:" + t.ink + ";}",
          ".inspector .row span:last-child{color:" + t.skyDeep + ";}",
        ]);
      },
    },
    "rag.html": {
      tokens: "pyv2",
      hide: [".top"],
      css: function (t) {
        return join([
          ".askrow input[type=text]{background:" + t.paper + ";border-color:" + t.border2 + ";color:" + t.ink + ";}",
          ".askrow input[type=text]:focus{border-color:" + t.sky + ";}",
          ".askrow .presets button{background:" + t.accentSoft + ";border-color:" + t.accentDim + ";color:" + t.skyDeep + ";}",
          ".askrow .presets button:hover{background:" + t.gold + ";color:" + t.ink + ";}",
          ".askrow .go{background:" + t.gold + ";color:" + t.ink + ";}",
          ".ragtoggle .sw{background:" + t.parchmentDeep + ";border-color:" + t.border2 + ";}",
          ".ragtoggle .sw::after{background:" + t.rock + ";}",
          ".ragtoggle.on .sw{background:" + t.accentSoft + ";border-color:" + t.sky + ";}",
          ".ragtoggle.on .sw::after{background:" + t.sky + ";}",
          ".pipe .st.on{border-color:" + t.sky + ";background:" + t.accentSoft + ";box-shadow:0 0 24px " + t.accentGlow + ";}",
          ".pipe .st.on b{color:" + t.skyDeep + ";}",
          ".panel h3{color:" + t.muted + ";}",
          "#vecCanvas{background:" + t.paper + ";}",
          ".promptbox{background:" + t.paper + ";border-color:" + t.border + ";color:" + t.ink + ";}",
          ".promptbox .hl{color:" + t.skyDeep + ";}.promptbox .q{color:" + t.goldDeep + ";}.promptbox .chunk{color:" + t.forest + ";}",
          ".answer{background:" + t.accentSoft + ";border-color:" + t.accentDim + ";color:" + t.skyDeep + ";}",
          ".answer .cite{color:" + t.skyDeep + ";background:" + t.accentSoft + ";}",
          ".answer.hallu{background:" + t.dangerSoft + ";border-color:" + t.danger + ";color:" + t.dangerDeep + ";}",
          ".caption b{color:" + t.skyDeep + ";}",
          ".doc{background:" + t.violetSoft + ";border-color:" + t.violetDim + ";color:" + t.violetDeep + ";}",
        ]);
      },
    },

    /* ---- 自带变量的三个页面：各自一张变量表 + 写死色的兜底 ---- */
    "crawler-web-bp.html": {
      vars: {
        "--bg": "parchment", "--bg-deep": "parchmentDeep", "--sheet": "paper", "--sheet-2": "paper", "--sheet-3": "parchmentDeep",
        "--text": "ink", "--text-2": "ink", "--text-3": "muted",
        "--line": "accentDim", "--line-2": "border2", "--line-3": "border", "--grid": "inkFaint", "--grid-2": "accentSoft",
        "--accent": "sky", "--accent-soft": "accentSoft", "--accent-dim": "accentDim",
        "--violet": "indigo", "--violet-soft": "violetSoft",
        "--amber": "goldDeep", "--amber-soft": "goldSoft", "--lime": "forest", "--lime-soft": "forestSoft",
        "--red": "danger", "--red-soft": "dangerSoft", "--blue": "sky", "--blue-soft": "accentSoft",
        "--sans": "fontBody", "--mono": "fontMono",
      },
      hide: [".reader-hero", ".reader-back", ".reader-end nav"],
      css: function (t) {
        return join([
          "body{background-image:none !important;}",
          ".scene:focus-visible{outline-color:" + t.gold + ";}",
        ]);
      },
    },
    "w07-visualization-lab.html": {
      vars: w07Vars,
      hide: [".lab-header", ".skip-link"],
      css: function (t) {
        return join([
          "html,body{background-image:none !important;}",
          "tr:focus-within{outline-color:" + t.gold + ";}",
          ".btn{border-color:" + t.border2 + ";background:" + t.paper + ";color:" + t.ink + ";}",
          ".btn.primary{background:" + t.sky + ";border-color:" + t.sky + ";color:" + t.cream + ";}",
          ".btn.primary:hover:not(:disabled){background:" + t.skyDeep + ";}",
          ".step-btn[aria-current=step]{color:" + t.skyDeep + ";}",
          ".code-note,.table-note,.chart-summary,.feedback{background:" + t.paper + ";}",
          ".code-box{color:" + t.parchment + ";background:" + t.ink + ";}",
          "th{color:" + t.skyDeep + ";background:" + t.paper + ";}",
          ".mapping-inspector code{color:" + t.skyDeep + ";}",
          ".sim-badge{border-color:" + t.goldDeep + ";color:" + t.goldDeep + ";}",
        ]);
      },
    },
    "w07-venv-lab.html": {
      vars: w07Vars,
      hide: [".lab-header", ".skip-link"],
      css: function (t) {
        return join([
          "html,body{background-image:none !important;}",
          ".btn{border-color:" + t.border2 + ";background:" + t.paper + ";color:" + t.ink + ";}",
          ".btn.primary{background:" + t.violet + ";border-color:" + t.violet + ";color:" + t.cream + ";}",
          ".btn.primary:hover:not(:disabled){background:" + t.violetDeep + ";}",
          ".btn.danger{color:" + t.danger + ";border-color:" + t.danger + ";background:" + t.paper + ";}",
          ".tag{color:" + t.skyDeep + ";}",
          ".tag.measured{color:" + t.forest + ";border-color:" + t.forest + ";}",
          ".tag.simulated{color:" + t.goldDeep + ";border-color:" + t.goldDeep + ";}",
          ".tag.counter{color:" + t.danger + ";border-color:" + t.danger + ";}",
          ".note,.diag-command,.diag-fix,.eco-observe{background:" + t.paper + ";}",
          ".code-box,.terminal,.terminal.measured{color:" + t.parchment + ";background:" + t.ink + ";}",
          ".inline-code,.eco-observe code,.diag-command code{color:" + t.skyDeep + ";}",
          ".case-csv{border-color:" + t.sky + ";background:" + t.accentSoft + ";}",
          ".case-global,.case-node.shared{border-color:" + t.danger + ";background:" + t.dangerSoft + ";}",
          ".case-global-flow{border-color:" + t.danger + ";}",
          ".case-verdict{color:" + t.forest + ";}.case-verdict.warn{color:" + t.danger + ";}",
          ".resolver{color:" + t.violetDeep + ";background:" + t.violetSoft + ";border-color:" + t.violet + ";}",
          ".eco-tool{color:" + t.violetDeep + ";}",
          ".eco-counter strong,.eco-counter p{color:" + t.danger + ";}",
          ".practice-step[aria-current=step]{color:" + t.violetDeep + ";}",
          ".diag-fix p{color:" + t.forest + ";}",
          ".diag-symptom{color:" + t.danger + ";}",
        ]);
      },
    },

    /* ---- 运行场宿主页：pyv2 运行场组件在 CDN 探测通过后才加载，所以这里的规则一律 !important ---- */
    "playground.html": {
      css: function (t) {
        return join([
          ":root{--pq-parchment:" + t.parchment + ";--pq-parchment-deep:" + t.parchmentDeep + ";--pq-ink:" + t.ink + ";--pq-ink-soft:" + t.inkSoft + ";" +
            "--pq-gold:" + t.gold + ";--pq-gold-line:" + t.goldSoft + ";--pq-forest:" + t.forest + ";--pq-danger:" + t.danger + ";" +
            "--pq-accent:" + t.accent + ";--pq-font-body:" + t.fontBody + ";--pq-font-mono:" + t.fontMono + ";}",
          "html,body{background:" + t.parchment + " !important;color:" + t.ink + " !important;font-family:" + t.fontBody + " !important;}",
          ".py-playground{background:" + t.parchment + " !important;border:0 !important;box-shadow:none !important;}",
          ".py-playground .pg-head{background:" + t.parchmentDeep + " !important;border-color:" + t.border2 + " !important;}",
          ".py-playground .pg-title{color:" + t.muted + " !important;}",
          ".py-playground .pg-title .lang{color:" + t.forest + " !important;}",
          ".py-playground .pg-btn{background:" + t.paper + " !important;border-color:" + t.border2 + " !important;color:" + t.ink + " !important;}",
          ".py-playground .pg-btn:hover{border-color:" + t.sky + " !important;color:" + t.skyDeep + " !important;}",
          ".py-playground .pg-btn.run{background:" + t.gold + " !important;color:" + t.ink + " !important;border-color:" + t.ink + " !important;}",
          ".py-playground textarea{background:" + t.paper + " !important;color:" + t.ink + " !important;font-family:" + t.fontMono + " !important;}",
          ".py-playground .pg-out{background:" + t.parchmentDeep + " !important;border-color:" + t.border2 + " !important;color:" + t.ink + " !important;font-family:" + t.fontMono + " !important;}",
          ".py-playground .pg-out .err{color:" + t.danger + " !important;}",
          ".py-playground .pg-out .ok{color:" + t.forest + " !important;}",
          ".py-playground .pg-out .dim{color:" + t.muted + " !important;}",
          ".py-playground .pg-status .spin{border-color:" + t.accentDim + " !important;border-top-color:" + t.sky + " !important;}",
        ]);
      },
    },
  };

  // 站点根相对路径 / 带查询串 → 映射表的键（文件名）
  function pageOf(src) {
    if (typeof src !== "string" || !src) return "";
    var path = src.split(/[?#]/)[0];
    return path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  }

  /* ---------- 样式文本（纯函数） ---------- */

  // 变量表 → ":root{…}"；值是 tones() 的键（→ 派生色）或字面量（14px）；SKY / GOLD 占位符替换为地区色 / 日落金
  function tokenCss(map, t) {
    return ":root{" + Object.keys(map).map(function (name) {
      var role = map[name];
      var value = Object.prototype.hasOwnProperty.call(t, role) ? t[role] : role;
      return name + ":" + String(value).replace(/SKY/g, t.sky).replace(/GOLD/g, t.gold) + ";";
    }).join("") + "}";
  }

  // 课件（pyv2.css）:root 的 20 个 token 全部覆盖；pyv2.css 里写死的白/蓝也一并落到羊皮纸与墨
  function deckCss(accent, p) {
    var t = tones(accent, p);
    var body = "body.sl-page,.pyv2-slides:fullscreen";
    return [
      ":root{",
      "--pyv2-bg:" + p.parchment + ";",
      "--pyv2-bg-soft:" + p.parchmentDeep + ";",
      "--pyv2-surface:" + PAPER + ";",
      "--pyv2-surface-2:" + p.parchmentDeep + ";",
      "--pyv2-border:" + BORDER + ";",
      "--pyv2-border-2:" + BORDER_2 + ";",
      "--pyv2-sky:" + t.accent + ";",
      "--pyv2-sky-deep:" + t.accentDeep + ";",
      "--pyv2-violet:" + INDIGO + ";",
      "--pyv2-violet-deep:" + INDIGO_DEEP + ";",
      "--pyv2-green:" + p.forest + ";",
      "--pyv2-red:" + p.danger + ";",
      "--pyv2-amber:" + p.gold + ";",
      "--pyv2-text:" + p.ink + ";",
      "--pyv2-body:" + p.ink + ";",
      "--pyv2-muted:" + MUTED + ";",
      "--pyv2-muted-2:" + p.rock + ";",
      "--pyv2-grad:linear-gradient(92deg, " + t.accent + ", " + p.gold + ");",
      "--pyv2-radius:14px;",
      "--pyv2-font-mono:" + MONO_FONT + ";",
      "}",
      "header.sl-top{display:none !important;}", // 课件自带头部：周次/站内导航由游戏接管
      ".pyv2-slides{height:100vh !important;}", // 头部隐藏后课件铺满
      body + "{background:" + p.parchment + ";}",
      ".pyv2-slides section.slide::-webkit-scrollbar-thumb{background:" + BORDER_2 + ";}",
      ".slide code{background:" + t.accentSoft + ";color:" + t.accentDeep + ";}",
      ".slide table th{background:" + rgba(t.accent, 0.1) + ";color:" + t.accentDeep + ";}",
      ".slide table tr:nth-child(even) td{background:" + rgba(p.ink, 0.035) + ";}",
      ".slide .scard,.flowline .node,.slide .demo-frame,.slide.cover .meta span,.slide .ext-svg{background:" + PAPER + ";}",
      ".slide .scard:hover{border-color:" + t.accentDim + ";}",
      ".slide .scard .tag,.slide .lab{color:" + t.accentDeep + ";background:" + t.accentSoft + ";}",
      ".slide .scard .tag.v{color:" + INDIGO_DEEP + ";background:" + rgba(INDIGO, 0.12) + ";}",
      ".slide .scard .tag.g{color:" + p.forest + ";background:" + rgba(p.forest, 0.12) + ";}",
      ".slide .scard .tag.r{color:" + p.danger + ";background:" + rgba(p.danger, 0.1) + ";}",
      ".slide.cover .meta span,.flowline .node{color:" + MUTED + ";}",
      ".flowline .node.hot{border-color:" + t.accent + ";color:" + t.accentDeep + ";background:" + rgba(t.accent, 0.1) + ";}",
      ".flowline .arrow{color:" + p.rock + ";}",
      ".slide .demo-frame .frame-tag{color:" + t.accentDeep + ";background:" + rgba(PAPER, 0.92) + ";border-color:" + t.accentDim + ";}",
      ".slide pre{background:" + p.ink + ";color:" + p.parchment + ";}", // 代码块：墨底羊皮纸字
      ".slide pre .c{color:" + rgba(p.parchment, 0.55) + ";}",
      ".sl-bar{background:" + rgba(PAPER, 0.94) + ";}",
      ".pq-deck-back{position:absolute;left:16px;bottom:18px;z-index:32;min-height:38px;padding:0 18px;border-radius:999px;" +
        "border:1.5px solid " + p.ink + ";background:" + p.parchment + ";color:" + p.ink + ";" +
        "font:600 14px/1 " + BODY_FONT + ";cursor:pointer;box-shadow:0 8px 24px " + rgba(p.ink, 0.18) + ";}",
      ".pq-deck-back:hover{background:#fff;}",
      ".pq-deck-back:focus-visible{outline:3px solid " + p.gold + ";outline-offset:2px;}",
    ].join("\n");
  }

  // 演示 / 运行场：页面变量表 → 隐藏页眉 → 底色与字体 → 页面写死色
  function pageCss(page, accent, p) {
    var t = tones(accent, p);
    var lines = [];
    if (page.tokens) lines.push(tokenCss(page.tokens === "pyv2" ? PYV2_TOKENS : page.tokens, t));
    if (page.vars) lines.push(tokenCss(typeof page.vars === "function" ? page.vars() : page.vars, t));
    (page.hide || []).forEach(function (selector) { lines.push(selector + "{display:none !important;}"); });
    if (page.tokens || page.vars) {
      // 页面自带的渐变底纹（蓝 / 紫光晕、方格纸）去掉，底色统一为羊皮纸；字体与焦点环跟游戏走
      lines.push("html,body{background-color:" + p.parchment + " !important;background-image:none !important;color:" + p.ink + " !important;}");
      lines.push("body{font-family:" + t.fontBody + " !important;}");
      lines.push("a{color:" + t.sky + ";}");
      lines.push("a:focus-visible,button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible,[tabindex]:focus-visible{outline-color:" + p.gold + " !important;}");
    }
    return lines.concat(page.css ? page.css(t) : []).join("\n");
  }

  function css(kind, opts) {
    opts = opts || {};
    var p = opts.palette || palette();
    if (kind === "deck") return deckCss(accentOf(opts.accent), p);
    var key = pageOf(opts.page) || (kind === "playground" ? "playground.html" : "");
    var page = PAGES[key];
    return page ? pageCss(page, opts.accent, p) : "";
  }

  /* ---------- 注入 ---------- */

  function sameOriginDoc(frame) {
    try {
      var doc = frame.contentDocument;
      if (!doc || !doc.documentElement) return null;
      if (frame.contentWindow.location.origin !== window.location.origin) return null; // 被导航到别处：不注入
      return doc;
    } catch (error) {
      return null;
    }
  }

  function inject(doc, opts) {
    opts = opts || {};
    var style = doc.querySelector("style[data-pq-skin]");
    if (!style) {
      style = doc.createElement("style");
      style.setAttribute("data-pq-skin", opts.kind || "");
      (doc.head || doc.documentElement).appendChild(style);
    }
    style.textContent = css(opts.kind, opts);
    return style;
  }

  /* ---------- 展开：宽弹层里再开一份 ---------- */

  var openExpand = null; // 同一时刻只开一个「展开」弹层

  function closeExpand() {
    if (openExpand) openExpand.api.close();
  }

  function expand(entry) {
    closeExpand();
    var opts = entry.opts;
    var accent = entry.resolved().accent;
    var title = opts.title || entry.iframe.title || "演示";
    var box = Core.element("div", "pq-skin pq-skin--expanded");
    box.setAttribute("data-pq-skin-host", opts.kind);
    if (opts.page) box.setAttribute("data-pq-skin-page", pageOf(opts.page));
    var frame = document.createElement("iframe");
    frame.className = entry.iframe.className;
    frame.title = entry.iframe.title;
    frame.setAttribute("allowfullscreen", "");
    frame.setAttribute("allow", "fullscreen");
    frame.tabIndex = 0; // 进入弹窗焦点圈
    box.appendChild(frame);
    var big = PyQuestSkin.apply(frame, { kind: opts.kind, page: opts.page, title: title, accent: accent, frame: false, onLoad: opts.onLoad });
    frame.src = entry.iframe.src;
    var api = Core.openModal({
      title: EXPAND_LABEL + " · " + title,
      content: box,
      actions: [{ label: BACK_LABEL, className: "pq-btn pq-btn--primary", onClick: function (close) { close(); } }],
      onClose: function () {
        if (big) big.detach();
        if (openExpand && openExpand.api === api) openExpand = null;
      },
    });
    api.dialog.classList.add("pq-modal--skin");
    api.dialog.style.setProperty("--pq-accent", accent);
    var closeButton = api.dialog.querySelector(".pq-modal__actions button");
    if (closeButton) closeButton.setAttribute("data-pq-skin-close", "");
    openExpand = { api: api, entry: entry };
    return api;
  }

  /* ---------- 容器 + 工具条 ---------- */

  function buildBar(entry) {
    var title = entry.opts.title || entry.iframe.title || "演示";
    var bar = Core.element("div", "pq-skin__bar");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "演示工具条");
    var dot = Core.element("span", "pq-skin__accent");
    dot.setAttribute("aria-hidden", "true");
    bar.appendChild(dot);
    bar.appendChild(Core.element("span", "pq-skin__title", title));
    var btn = Core.button(EXPAND_LABEL, "pq-btn pq-btn--sm pq-skin__expand", function () { expand(entry); });
    btn.setAttribute("data-pq-skin-expand", "");
    btn.setAttribute("aria-haspopup", "dialog");
    btn.setAttribute("aria-label", EXPAND_LABEL + "：" + title);
    bar.appendChild(btn);
    return bar;
  }

  function onFrameLoad(entry) {
    return function (event) {
      if (event.currentTarget !== entry.iframe) return;
      var frame = entry.iframe;
      var doc = sameOriginDoc(frame);
      if (!doc) return;
      var resolved = entry.resolved();
      inject(doc, resolved);
      if (typeof entry.opts.onLoad === "function") entry.opts.onLoad(doc, frame.contentWindow, entry);
      // 弹层把焦点放在框架上：文档就绪后把键盘焦点真正交给嵌入页，用户已移走焦点则不打扰
      if (document.activeElement === frame && frame.contentWindow && frame.contentWindow.focus) frame.contentWindow.focus();
    };
  }

  function apply(iframe, opts) {
    opts = opts || {};
    if (!iframe || KINDS.indexOf(opts.kind) < 0) {
      console.error("[pyquest] skin.apply 需要 iframe 与 kind（deck / demo / playground）");
      return null;
    }
    var entry = { iframe: iframe, el: iframe, opts: opts };
    // 地区色：显式给了就用；否则从容器所在处的 --pq-accent 读（旅程 / 实验室屏幕都写在这个变量上）
    entry.resolved = function () {
      var accent = isHex(opts.accent) ? opts.accent.toLowerCase() : "";
      if (!accent && entry.el.isConnected) {
        var v = window.getComputedStyle(entry.el).getPropertyValue("--pq-accent").trim();
        if (isHex(v)) accent = v.toLowerCase();
      }
      return { kind: opts.kind, page: opts.page, accent: accent, palette: palette() };
    };
    if (opts.frame !== false) {
      var parent = iframe.parentNode;
      var next = iframe.nextSibling;
      var box = Core.element("div", "pq-skin pq-skin--" + opts.kind);
      box.setAttribute("data-pq-skin-host", opts.kind);
      if (opts.page) box.setAttribute("data-pq-skin-page", pageOf(opts.page));
      if (opts.toolbar !== false) box.appendChild(buildBar(entry));
      var frameBox = Core.element("div", "pq-skin__frame");
      box.appendChild(frameBox);
      if (parent) parent.insertBefore(box, next); // 容器接替 iframe 的位置
      frameBox.appendChild(iframe);
      entry.el = box;
    }
    entry.onLoad = onFrameLoad(entry);
    entry.detach = function () { iframe.removeEventListener("load", entry.onLoad); };
    iframe.addEventListener("load", entry.onLoad);
    return entry;
  }

  // 离开任何屏幕时关掉「展开」弹层（弹层本身遮住了一切退出路径，这里是兜底）
  Core.SCREEN_NAMES.forEach(function (name) {
    if (name === "showLevelPanel") return;
    Core.hooks.before(name, function () { closeExpand(); });
  });

  var PyQuestSkin = {
    apply: apply,
    inject: inject,
    css: css,
    palette: palette,
    tones: tones,
    pageOf: pageOf,
    PAGES: PAGES,
  };
  window.PyQuestSkin = PyQuestSkin;
})();
