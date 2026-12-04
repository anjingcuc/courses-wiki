/* ============================================================
 * pyquest-loader.js — 《蟒蛇远征》懒加载器（全站唯一的游戏入口脚本）
 *
 * 职责：
 *  1. 从 document.currentScript.src 推导站点根（site_url 带 /courses-wiki/ 子路径，
 *     CI 不改写原始 JS/CSS，所以不能写死绝对路径）；
 *  2. 仅当页面含 [data-pyquest-game] 挂载根时，按序注入样式与模块（带 ?v=VER）；
 *     非游戏页一个字节都不加载；
 *  3. 兼容 Material navigation.instant：document$ 每次触发都重新 boot；
 *     离开游戏页时由 PyQuestGame.mount(null) 销毁旧实例。
 *     Material 即时导航会把 <head> 同步成新页面的样子——我们注入的 <link> 会被移除，
 *     所以每次 boot 都检查样式表是否仍在文档中，缺了就重新注入；模块脚本只执行一次，
 *     执行完即从 <head> 移除，不留痕迹。
 *
 * 后续工单只需在 STYLES / MODULES 末尾各追加一行（保持「一行一个、只追加」的形状）。
 * ============================================================ */
(function () {
  "use strict";

  var me = document.currentScript;
  var jsRoot = me ? new URL("./", me.src).href : "";          // .../javascripts/
  var siteRoot = jsRoot ? new URL("../", jsRoot).href : "";   // 站点根（含子路径）

  var VER = "26"; // 改动 docs/javascripts/pyquest/ 或 stylesheets/pyquest/ 下任何文件后递增（#84 收口：21 → 22；t37 复审修复：22 → 23；t38 动效减弱 = 静态 3D：23 → 24；t39 轻快环境乐：24 → 25；三维库 r149 → r185 ES Modules 迁移：25 → 26）

  /* 有序样式表：后出现的可以覆盖先出现的 */
  var STYLES = [
    "stylesheets/pyquest/base.css",
    "stylesheets/pyquest/menu.css",
    "stylesheets/pyquest/map.css",
    "stylesheets/pyquest/trial.css",
    "stylesheets/pyquest/journey.css",
    "stylesheets/pyquest/labs.css",
    "stylesheets/pyquest/art.css",
    "stylesheets/pyquest/lab-new.css",
    "stylesheets/pyquest/map3d.css",
    "stylesheets/pyquest/deck.css",
    "stylesheets/pyquest/lab-new2.css",
    "stylesheets/pyquest/shop.css",
    "stylesheets/pyquest/rift.css",
    "stylesheets/pyquest/achievements.css",
    "stylesheets/pyquest/skin.css",
    "stylesheets/pyquest/chrome.css",
    "stylesheets/pyquest/native-rag.css",
    "stylesheets/pyquest/native-interpreter.css",
    "stylesheets/pyquest/native-objects.css",
    "stylesheets/pyquest/motion.css",
    "stylesheets/pyquest/native-base64.css",
  ];

  /* 有序模块：后出现的依赖先出现的（game.js 依赖 core.js） */
  var MODULES = [
    "javascripts/pyquest/core.js",
    "javascripts/pyquest/game.js",
    "javascripts/pyquest/audio.js",
    "javascripts/pyquest/campaign.js",
    "javascripts/pyquest/map.js",
    "javascripts/pyquest/questions.js",
    "javascripts/pyquest/economy.js",
    "javascripts/pyquest/trial.js",
    "javascripts/pyquest/journey.js",
    "javascripts/pyquest/labs.js",
    "javascripts/pyquest/lab-wrapped.js",
    "javascripts/pyquest/art.js",
    "javascripts/pyquest/lab-prompt-workshop.js",
    "javascripts/pyquest/lab-react.js",
    "javascripts/pyquest/map3d.js",
    "javascripts/pyquest/deck-skin.js",
    "javascripts/pyquest/lab-code-review.js",
    "javascripts/pyquest/lab-integration-pits.js",
    "javascripts/pyquest/lab-ability-model.js",
    "javascripts/pyquest/shop.js",
    "javascripts/pyquest/drop.js",
    "javascripts/pyquest/rift.js",
    "javascripts/pyquest/achievements.js",
    "javascripts/pyquest/skin.js",
    "javascripts/pyquest/native.js",
    "javascripts/pyquest/native-rag.js",
    "javascripts/pyquest/native-interpreter.js",
    "javascripts/pyquest/native-objects.js",
    "javascripts/pyquest/motion.js",
    "javascripts/pyquest/native-base64.js",
  ];

  function assetUrl(path) { return siteRoot + path + "?v=" + VER; }

  var styleLinks = []; // 与 STYLES 对应：仍挂在文档中的 <link>
  function ensureStyles() {
    return Promise.all(STYLES.map(function (path, index) {
      if (styleLinks[index] && styleLinks[index].isConnected) return Promise.resolve();
      return new Promise(function (resolve, reject) {
        var link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = assetUrl(path);
        link.setAttribute("data-pq-style", path);
        link.onload = function () { resolve(); };
        link.onerror = function () { reject(new Error("样式加载失败: " + path)); };
        document.head.appendChild(link);
        styleLinks[index] = link;
      });
    }));
  }

  var modulesLoaded = null; // Promise：模块只执行一次
  function ensureModules() {
    if (modulesLoaded) return modulesLoaded;
    modulesLoaded = MODULES.reduce(function (chain, path) {
      return chain.then(function () {
        return new Promise(function (resolve, reject) {
          var script = document.createElement("script");
          script.src = assetUrl(path);
          script.async = false; // 保持声明顺序执行
          script.onload = function () { script.remove(); resolve(); };
          script.onerror = function () { script.remove(); reject(new Error("模块加载失败: " + path)); };
          document.head.appendChild(script);
        });
      });
    }, Promise.resolve()).then(function () {
      if (window.PyQuestCore) {
        window.PyQuestCore.siteRoot = siteRoot;
        window.PyQuestCore.jsRoot = jsRoot;
        window.PyQuestCore.assetVersion = VER;
      }
    });
    return modulesLoaded;
  }

  var bootToken = 0;
  function boot() {
    var token = ++bootToken; // 首次加载时 DOMContentLoaded 与 document$ 各触发一次：只有最新那次挂载
    var root = document.querySelector("[data-pyquest-game]");
    if (!root) {
      // 即时导航离开了游戏页：若仍有实例（document$ 之外的路径）则销毁
      if (window.PyQuestGame && window.PyQuestGame.active) window.PyQuestGame.mount(null);
      return;
    }
    Promise.all([ensureStyles(), ensureModules()]).then(function () {
      // 资源加载期间用户可能已经离开或再次触发 boot：只对仍挂在文档中的那个根、且是最新一次 boot 时挂载
      if (token === bootToken && root.isConnected) window.PyQuestGame.mount(root);
    }).catch(function (error) {
      console.error("[pyquest]", error);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
  if (window.document$ && typeof window.document$.subscribe === "function") {
    window.document$.subscribe(function () { setTimeout(boot, 0); });
  }
})();
