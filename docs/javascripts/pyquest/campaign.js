/* ============================================================
 * campaign.js — PyQuestCampaign：关卡表（16 关 / 8 地区 / 节点坐标 / 对照章节）
 *               与 levels 状态模块（GDD §13 形状）
 *
 * ------------------------------------------------------------
 * 接缝（后续工单只依赖这里公开的东西）
 * ------------------------------------------------------------
 * 坐标空间（#50 Three.js 半边与这里共用）
 *   PyQuestCampaign.WORLD = { width: 2560, height: 4320 }
 *   原点在左上；x 向右、y 向下；启程营地在左下（大 y）、凯旋门在右上（小 y）。
 *   底图像素坐标即世界坐标：Three.js 把 2560×4320 的大陆贴图铺在平面上，
 *   节点用 level.coordinate 直接落位；SVG 半边（map.js）用同一组坐标投影。
 *
 * 关卡表
 *   PyQuestCampaign.LEVELS —— 有序数组，主线顺序即解锁顺序，每项：
 *     { id: "w01", week: 1, title, summary, region: "camp", coordinate: [x, y],
 *       primaryCrossRef: "introduction" | null, secondaryCrossRef: ["…"],
 *       decks: ["w01.html"], deckTabs: [] }
 *   其中 title / summary / primaryCrossRef / secondaryCrossRef 与 CHAPTERS 来自文件中部的
 *   WEEKMAP 标记区（sync-week-map.py 从仓库根 week-map.json 渲染，勿手改）；
 *   region / coordinate / decks / deckTabs 是游戏专属数据，写在标记区之外的 LEVEL_TABLE。
 *   PyQuestCampaign.REGIONS —— 地区表，键见 REGION_ORDER，每项：
 *     { key, module: "M0", name: "启程营地", accent: "#e07a2f", levels: ["w01"],
 *       audioKey: "camp"（PyQuestAudio.setAmbient 的地区音层键，audio.js 的词汇表）,
 *       labModule: "m0", labTitle: "提问工坊", center: [x, y] }
 *   levelById(id) → 关卡或 null；regionOf(id) → 地区或 null；
 *   nextLevel(id) / prevLevel(id) → 关卡或 null（表首/表尾为 null）
 *   crossRefUrl(chapter) → 经典播放器 URL（站点根相对，加载器推导）；
 *   chapterLabel(chapter) → 「第00章 课程概述」
 *
 * 状态模块 'levels'（由本文件在加载时注册到 PyQuestCore）
 *   ensureState(state)     —— 幂等：为 16 周补全 GDD §13 形状
 *     levels[wXX] = { journey: { visited: [], completed: false, rewarded: false },
 *                     trial: { best: { correct, total, stars, perfect, unassistedStars,
 *                                       displayStars, starBoosted, assisted, attempts },
 *                              draft: null, lastOrder: [] },
 *                     rift: { completed: false, completions: 0, bestCorrect: 0, draft: null } }
 *   validateArchive(value) —— 导入即抛：未知周 id、负数、星级不在 0–3、
 *     displayStars 与 stars/starBoosted 不一致（displayStars = starBoosted ? 3 : stars，
 *     且补星只允许原始 ≥2 星）等。
 *   defaultLevel() → 单关全新形状；ensureLevel(entry) → 幂等补形并返回同一对象。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  if (!Core) { console.error("[pyquest] core.js 未加载"); return; }

  var WORLD = { width: 2560, height: 4320 };

  /* ---------- 周映射元数据：chapters + 每周 title / summary / 对照章节 ----------
   * 单一事实源是仓库根的 week-map.json（ADR-0001）；本区由 sync-week-map.py 渲染，
   * `uv run python sync-week-map.py` 重写、`--check` 校验漂移——marker 之间勿手改。 */
/* WEEKMAP:BEGIN pyquest */
  var WEEKMAP = {
    "chapters": {
      "introduction": {"num": "00", "name": "课程概述"},
      "basic": {"num": "01", "name": "基本概念"},
      "data-types-basic": {"num": "02", "name": "数据类型基础"},
      "control-flow": {"num": "03", "name": "程序结构"},
      "data-types-advanced": {"num": "04", "name": "数据类型进阶"},
      "io-file": {"num": "05", "name": "输入输出"},
      "file-and-path": {"num": "06", "name": "文件与目录"},
      "lib-and-packages": {"num": "07", "name": "模块与包"},
      "virtualenvs": {"num": "08", "name": "第三方库与虚拟环境"},
      "class": {"num": "09", "name": "函数进阶与类"},
      "web": {"num": "10", "name": "Web 开发"},
      "web-and-crawler": {"num": "11", "name": "Web 分析与爬虫"},
      "crawler": {"num": "12", "name": "爬虫"},
      "data-process-and-visualization": {"num": "13", "name": "数据处理与可视化"},
      "data-process-and-visualization-example": {"num": "14", "name": "数据处理与可视化实例"}
    },
    "weeks": [
      {"id": "w01", "week": 1, "title": "导论 · AI 时代为什么学编程", "summary": "三种能力 · 现场 AI 结对演示 · 提问的艺术 · 环境安装", "primaryCrossRef": "introduction", "secondaryCrossRef": []},
      {"id": "w02", "week": 2, "title": "环境与工具链", "summary": "命令行运行 · AI 编程工具 · 亲手调通大模型 API · Git 提交流程", "primaryCrossRef": "basic", "secondaryCrossRef": []},
      {"id": "w03", "week": 3, "title": "类型与数据结构", "summary": "看数据先看类型 · 四种结构一句话选型 · 推导式入门", "primaryCrossRef": "data-types-basic", "secondaryCrossRef": ["data-types-advanced"]},
      {"id": "w04", "week": 4, "title": "控制流与函数", "summary": "分支循环 · 循环两大杀手 · 函数契约四要素", "primaryCrossRef": "control-flow", "secondaryCrossRef": ["class"]},
      {"id": "w05", "week": 5, "title": "IO、异常与类", "summary": "文件持久化 · 异常处理 · 类封装状态 · 模块与包", "primaryCrossRef": "io-file", "secondaryCrossRef": ["file-and-path", "class"]},
      {"id": "w06", "week": 6, "title": "HTTP 与数据获取", "summary": "请求-响应模型 · F12 实测 · requests 调 API · 爬虫精要与伦理", "primaryCrossRef": "web-and-crawler", "secondaryCrossRef": ["crawler"]},
      {"id": "w07", "week": 7, "title": "数据可视化与虚拟环境", "summary": "Pandas 筛选统计 · Matplotlib 画图 · 依赖隔离与复现", "primaryCrossRef": "data-process-and-visualization", "secondaryCrossRef": ["virtualenvs", "data-process-and-visualization-example"]},
      {"id": "w08", "week": 8, "title": "代码质量与模块化", "summary": "AI 代码五类问题 · 审查三步法 · assert 测试 · 项目结构", "primaryCrossRef": "lib-and-packages", "secondaryCrossRef": []},
      {"id": "w09", "week": 9, "title": "API 深入与 Prompt 工程", "summary": "四参数 · 流式输出 · Prompt 五组件 · Few-shot 与 CoT", "primaryCrossRef": null, "secondaryCrossRef": []},
      {"id": "w10", "week": 10, "title": "结构化输出与 RAG 基础", "summary": "JSON Mode · Function Calling · 幻觉与 RAG 原理", "primaryCrossRef": null, "secondaryCrossRef": []},
      {"id": "w11", "week": 11, "title": "RAG 实战与多模态", "summary": "numpy 手搓完整 RAG 链路 · Vision 看图 · TTS 说话", "primaryCrossRef": null, "secondaryCrossRef": []},
      {"id": "w12", "week": 12, "title": "AI Agent", "summary": "ReAct 循环手写 · 工具设计 · 故障防护与能力边界", "primaryCrossRef": null, "secondaryCrossRef": []},
      {"id": "w13", "week": 13, "title": "FastAPI 前后端与方法论", "summary": "路由与 Pydantic · fetch 前端 · 对话记忆 · 五步开发流程", "primaryCrossRef": "web", "secondaryCrossRef": []},
      {"id": "w14", "week": 14, "title": "项目启动与冲刺一", "summary": "项目池选题 · MVP 定义 · 架构设计 · 后端与 AI 核心", "primaryCrossRef": null, "secondaryCrossRef": []},
      {"id": "w15", "week": 15, "title": "联调、独立排查与部署", "summary": "联调三坑 · 独立排查日 · Bug Bash · 部署就绪", "primaryCrossRef": null, "secondaryCrossRef": []},
      {"id": "w16", "week": 16, "title": "答辩与课程总结", "summary": "打磨与答辩 · 优秀代码复盘 · 能力模型与进阶路线", "primaryCrossRef": null, "secondaryCrossRef": []}
    ]
  };
/* WEEKMAP:END pyquest */

  var CHAPTERS = WEEKMAP.chapters; // 经典章节显示名（chapterLabel）

  /* ---------- 地区（GDD §2；center 为地区标签锚点，已避开节点卡片） ---------- */

  var REGION_ORDER = ["camp", "forge", "crown", "harbor", "fort", "spire", "lair", "triumph"];

  var REGIONS = {
    camp:    { key: "camp",    module: "M0", audioKey: "camp", name: "启程营地", accent: "#e07a2f", levels: ["w01"], labModule: "m0", labTitle: "提问工坊", center: [1380, 4050] },
    forge:   { key: "forge",   module: "M1", audioKey: "town", name: "工匠镇",   accent: "#b5651d", levels: ["w02"], labModule: "m1", labTitle: "解释器之旅", center: [380, 3740] },
    crown:   { key: "crown",   module: "M2", audioKey: "capital", name: "王城核心", accent: "#6b3fa0", levels: ["w03", "w04", "w05"], labModule: "m2", labTitle: "对象空间", center: [1080, 3200] },
    harbor:  { key: "harbor",  module: "M3", audioKey: "harbor", name: "港口渔村", accent: "#2b7bbf", levels: ["w06", "w07"], labModule: "m3", labTitle: "爬虫靶场", center: [1620, 2520] },
    fort:    { key: "fort",    module: "M4", audioKey: "fortress", name: "要塞",     accent: "#5a6b7a", levels: ["w08"], labModule: "m4", labTitle: "工匠诊所", center: [520, 2060] },
    spire:   { key: "spire",   module: "M5", audioKey: "tower", name: "魔导塔",   accent: "#19b3b3", levels: ["w09", "w10", "w11", "w12", "w13"], labModule: "m5", labTitle: "魔导工坊", center: [1420, 1420] },
    lair:    { key: "lair",    module: "M6", audioKey: "lair", name: "龙巢迷宫", accent: "#b23a3a", levels: ["w14", "w15"], labModule: "m6", labTitle: "联调哨塔", center: [2040, 760] },
    triumph: { key: "triumph", module: "M7", audioKey: "arch", name: "凯旋门",   accent: "#d4a017", levels: ["w16"], labModule: "m7", labTitle: "星象台", center: [1200, 330] },
  };

  /* ---------- 关卡表的游戏专属数据：地区 / 坐标（WORLD 像素）/ 课件 ----------
   * 标题 · 摘要 · 对照章节不在这里：来自上方 WEEKMAP 区（week-map.json 生成）。
   * 两张表按 id 合并成 PyQuestCampaign.LEVELS；周数不一致说明关卡表与映射脱节，直接报错而不是静默少一周。 */

  var LEVEL_TABLE = [
    { id: "w01", region: "camp",    coordinate: [420, 3960],  decks: ["w01.html"], deckTabs: [] },
    { id: "w02", region: "forge",   coordinate: [960, 3640],  decks: ["w02.html"], deckTabs: [] },
    { id: "w03", region: "crown",   coordinate: [1760, 3400], decks: ["w03.html"], deckTabs: [] },
    { id: "w04", region: "crown",   coordinate: [2100, 3120], decks: ["w04.html"], deckTabs: [] },
    { id: "w05", region: "crown",   coordinate: [1640, 2860], decks: ["w05.html"], deckTabs: [] },
    { id: "w06", region: "harbor",  coordinate: [900, 2600],  decks: ["w06.html"], deckTabs: [] },
    { id: "w07", region: "harbor",  coordinate: [560, 2300],  decks: ["w07.html", "w07-venv.html"], deckTabs: ["A 段 · 数据可视化", "B 段 · 虚拟环境与依赖管理"] },
    { id: "w08", region: "fort",    coordinate: [1080, 1980], decks: ["w08.html"], deckTabs: [] },
    { id: "w09", region: "spire",   coordinate: [1780, 1780], decks: ["w09.html"], deckTabs: [] },
    { id: "w10", region: "spire",   coordinate: [2100, 1520], decks: ["w10.html"], deckTabs: [] },
    { id: "w11", region: "spire",   coordinate: [1700, 1280], decks: ["w11.html"], deckTabs: [] },
    { id: "w12", region: "spire",   coordinate: [1160, 1100], decks: ["w12.html"], deckTabs: [] },
    { id: "w13", region: "spire",   coordinate: [760, 940],   decks: ["w13.html"], deckTabs: [] },
    { id: "w14", region: "lair",    coordinate: [1000, 680],  decks: ["w14.html"], deckTabs: [] },
    { id: "w15", region: "lair",    coordinate: [1480, 480],  decks: ["w15.html"], deckTabs: [] },
    { id: "w16", region: "triumph", coordinate: [1980, 260],  decks: ["w16.html"], deckTabs: [] },
  ];

  var byId = {};
  var LEVELS = (function () {
    if (WEEKMAP.weeks.length !== LEVEL_TABLE.length) {
      throw new Error("campaign.js：关卡表有 " + LEVEL_TABLE.length + " 关，week-map.json 却有 " + WEEKMAP.weeks.length + " 周");
    }
    var metaById = {};
    WEEKMAP.weeks.forEach(function (meta) { metaById[meta.id] = meta; });
    return LEVEL_TABLE.map(function (entry, index) {
      var meta = metaById[entry.id];
      if (!meta) throw new Error("campaign.js：week-map.json 里没有关卡 " + entry.id);
      var level = {
        id: entry.id, week: meta.week, title: meta.title, summary: meta.summary,
        region: entry.region, coordinate: entry.coordinate,
        primaryCrossRef: meta.primaryCrossRef, secondaryCrossRef: meta.secondaryCrossRef,
        decks: entry.decks, deckTabs: entry.deckTabs, index: index,
      };
      byId[level.id] = level;
      return level;
    });
  })();

  function levelById(id) { return byId[id] || null; }
  function regionOf(id) {
    var level = byId[id];
    return level ? REGIONS[level.region] || null : null;
  }
  function nextLevel(id) {
    var level = byId[id];
    return level && level.index + 1 < LEVELS.length ? LEVELS[level.index + 1] : null;
  }
  function prevLevel(id) {
    var level = byId[id];
    return level && level.index > 0 ? LEVELS[level.index - 1] : null;
  }
  function crossRefUrl(chapter) {
    return Core.siteRoot + "python/" + chapter + "/slideshow.html";
  }
  function chapterLabel(chapter) {
    var meta = CHAPTERS[chapter];
    return meta ? "第" + meta.num + "章 " + meta.name : chapter;
  }
  function weekLabel(level) { return "W" + (level.week < 10 ? "0" : "") + level.week; }

  /* ---------- levels 状态模块（GDD §13） ---------- */

  function defaultBest() {
    return { correct: 0, total: 0, stars: 0, perfect: false, unassistedStars: 0, displayStars: 0, starBoosted: false, assisted: false, attempts: 0 };
  }
  function defaultLevel() {
    return {
      journey: { visited: [], completed: false, rewarded: false },
      trial: { best: defaultBest(), draft: null, lastOrder: [] },
      rift: { completed: false, completions: 0, bestCorrect: 0, draft: null },
    };
  }

  var isPlainObject = Core.isPlainObject;
  var isUint = Core.isUint;

  // 补形只在字段「缺失或类型不对」时写默认值；已有的数值/布尔原样保留
  function fill(obj, key, fallback) {
    if (obj[key] === undefined) obj[key] = fallback;
    else if (typeof fallback === "boolean") { if (typeof obj[key] !== "boolean") obj[key] = fallback; }
    else if (typeof fallback === "number") { if (!isUint(obj[key])) obj[key] = fallback; }
    else if (Array.isArray(fallback)) { if (!Array.isArray(obj[key])) obj[key] = fallback; }
    else if (fallback === null) { if (obj[key] !== null && !isPlainObject(obj[key])) obj[key] = null; }
    return obj;
  }

  function ensureLevel(entry) {
    if (!isPlainObject(entry)) entry = {};
    if (!isPlainObject(entry.journey)) entry.journey = {};
    fill(entry.journey, "visited", []);
    fill(entry.journey, "completed", false);
    fill(entry.journey, "rewarded", false);
    if (!isPlainObject(entry.trial)) entry.trial = {};
    if (!isPlainObject(entry.trial.best)) entry.trial.best = {};
    Object.keys(defaultBest()).forEach(function (key) { fill(entry.trial.best, key, defaultBest()[key]); });
    fill(entry.trial, "draft", null);
    fill(entry.trial, "lastOrder", []);
    if (!isPlainObject(entry.rift)) entry.rift = {};
    fill(entry.rift, "completed", false);
    fill(entry.rift, "completions", 0);
    fill(entry.rift, "bestCorrect", 0);
    fill(entry.rift, "draft", null);
    return entry;
  }

  function ensureState(state) {
    if (!isPlainObject(state)) return state;
    if (!isPlainObject(state.levels)) state.levels = {};
    LEVELS.forEach(function (level) {
      state.levels[level.id] = ensureLevel(state.levels[level.id]);
    });
    return state;
  }

  function starIn(range, value) { return isUint(value) && value >= 0 && value <= range; }

  function validateLevel(id, entry) {
    if (!isPlainObject(entry)) throw new Core.ValidationError("关卡 " + id + " 记录必须是对象");
    if (!isPlainObject(entry.journey)) throw new Core.ValidationError("关卡 " + id + " 的课程旅程记录非法");
    if (!Array.isArray(entry.journey.visited) || entry.journey.visited.some(function (v) { return typeof v !== "string"; })) {
      throw new Core.ValidationError("关卡 " + id + " 的课程旅程进度非法");
    }
    if (typeof entry.journey.completed !== "boolean" || typeof entry.journey.rewarded !== "boolean") {
      throw new Core.ValidationError("关卡 " + id + " 的课程旅程完成标记非法");
    }
    if (!isPlainObject(entry.trial) || !isPlainObject(entry.trial.best)) {
      throw new Core.ValidationError("关卡 " + id + " 的试炼记录非法");
    }
    var best = entry.trial.best;
    ["correct", "total", "attempts"].forEach(function (key) {
      if (!isUint(best[key])) throw new Core.ValidationError("关卡 " + id + " 的试炼 " + key + " 必须是非负整数");
    });
    if (!starIn(3, best.stars)) throw new Core.ValidationError("关卡 " + id + " 的星级必须在 0–3 之间");
    if (!starIn(3, best.unassistedStars)) throw new Core.ValidationError("关卡 " + id + " 的无协助星级必须在 0–3 之间");
    if (!starIn(3, best.displayStars)) throw new Core.ValidationError("关卡 " + id + " 的地图星级必须在 0–3 之间");
    ["perfect", "starBoosted", "assisted"].forEach(function (key) {
      if (typeof best[key] !== "boolean") throw new Core.ValidationError("关卡 " + id + " 的试炼 " + key + " 标记非法");
    });
    if (best.correct > best.total) throw new Core.ValidationError("关卡 " + id + " 的答对数不能多于总题数");
    if (best.unassistedStars > best.stars) throw new Core.ValidationError("关卡 " + id + " 的无协助星级不能高于原始星级");
    if (best.starBoosted && best.stars < 2) throw new Core.ValidationError("关卡 " + id + "：补星只允许原始成绩已达 2 星");
    if (best.displayStars !== (best.starBoosted ? 3 : best.stars)) {
      throw new Core.ValidationError("关卡 " + id + "：地图星级与原始星级 / 补星标记不一致");
    }
    if (best.perfect && !(best.total > 0 && best.correct === best.total && best.stars === 3 && !best.assisted)) {
      throw new Core.ValidationError("关卡 " + id + "：完美通关标记与成绩不一致");
    }
    if (best.attempts === 0 && (best.correct || best.total || best.stars || best.perfect || best.unassistedStars || best.displayStars || best.starBoosted || best.assisted)) {
      throw new Core.ValidationError("关卡 " + id + "：没有试炼记录却声称成绩");
    }
    if (entry.trial.draft !== null && !isPlainObject(entry.trial.draft)) throw new Core.ValidationError("关卡 " + id + " 的试炼草稿非法");
    if (!Array.isArray(entry.trial.lastOrder) || entry.trial.lastOrder.some(function (q) { return typeof q !== "string"; })) {
      throw new Core.ValidationError("关卡 " + id + " 的题序记录非法");
    }
    if (!isPlainObject(entry.rift)) throw new Core.ValidationError("关卡 " + id + " 的裂隙记录非法");
    if (typeof entry.rift.completed !== "boolean") throw new Core.ValidationError("关卡 " + id + " 的裂隙完成标记非法");
    if (!isUint(entry.rift.completions) || !isUint(entry.rift.bestCorrect)) throw new Core.ValidationError("关卡 " + id + " 的裂隙次数必须是非负整数");
    if (entry.rift.completed !== entry.rift.completions > 0) throw new Core.ValidationError("关卡 " + id + " 的裂隙完成标记与次数不一致");
    if (entry.rift.draft !== null && !isPlainObject(entry.rift.draft)) throw new Core.ValidationError("关卡 " + id + " 的裂隙草稿非法");
  }

  function validateArchive(value) {
    if (!isPlainObject(value.levels)) throw new Core.ValidationError("档案损坏：关卡记录非法");
    Object.keys(value.levels).forEach(function (id) {
      if (!byId[id]) throw new Core.ValidationError("档案损坏：未知关卡 " + id);
      validateLevel(id, value.levels[id]);
    });
    return value;
  }

  Core.registerStateModule({ name: "levels", ensureState: ensureState, validateArchive: validateArchive });

  window.PyQuestCampaign = {
    WORLD: WORLD,
    LEVELS: LEVELS,
    REGIONS: REGIONS,
    REGION_ORDER: REGION_ORDER,
    CHAPTERS: CHAPTERS,
    levelById: levelById,
    regionOf: regionOf,
    nextLevel: nextLevel,
    prevLevel: prevLevel,
    crossRefUrl: crossRefUrl,
    chapterLabel: chapterLabel,
    weekLabel: weekLabel,
    defaultLevel: defaultLevel,
    ensureLevel: ensureLevel,
    ensureState: ensureState,
    validateArchive: validateArchive,
  };
})();
