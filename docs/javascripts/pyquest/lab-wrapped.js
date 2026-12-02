/* ============================================================
 * lab-wrapped.js — 七个「包装场景」：演示 + 1 道验证题
 *
 * GDD §11：包装演示的场景 = 演示（iframe 换肤嵌入 / 原生演示）+ 1 道验证题（奖励要求验证题答对，杜绝「点开即得」）。
 * 每个场景通过 PyQuestLabs.register({ id, scenes }) 追加到 labs.js 预置的实验室里；
 * 题目、选项与解析只在本文件（闭包），注册表只拷贝契约字段。
 *
 * 场景 id 与归属（#53 / #56 / #57 的对接表）
 *   lab-m1 解释器之旅  m1-interpreter   ← 原生演示 interpreter-pipeline（#81：按 interpreter.html 在游戏内重制，不再嵌 iframe；
 *                                        kind="native"。旅程 W01 仍嵌入原件，不在该工单范围）
 *   lab-m2 对象空间    m2-objects       ← 原生演示 object-space（#83：按 objects.html 在游戏内重制，不再嵌 iframe；
 *                                        kind="native"。原生演示在游戏自己的三维内存空间里逐条执行语句）
 *                      m2-base64        ← 原生演示 base64-encoder（#82：按 base64.html 在游戏内重制，不再嵌 iframe；
 *                                        kind="native"）
 *   lab-m3 爬虫靶场    m3-selectors     ← /python/demos/crawler-web-bp.html（加载后滚到 #sc-selectors 工作台）
 *                      m3-pipeline      ← /python/demos/w07-visualization-lab.html?mode=pipeline
 *   lab-m4 工匠诊所    m4-venv-conflict ← /python/demos/w07-venv-lab.html?mode=conflict
 *   lab-m5 魔导工坊    m5-rag-retrieval ← 原生演示 rag-retrieval（#74：按 rag.html 在游戏内重制，不再嵌 iframe；
 *                                        kind="native"。成就 rag-handmade 以 /^m5-rag/ 或标题含 RAG 识别本场景。
 *                                        本文件先于 lab-react.js 加载，所以场景顺序与 GDD §11 一致：RAG · ReAct）
 *
 * 演示页的站点 URL 由 PyQuestCore.siteRoot 在「打开场景时」拼接（加载器在全部模块加载完
 * 之后才注入站点根，模块加载期间读到的只是兜底值）。所有演示都不依赖 Pyodide / 外网。
 *
 * 草稿（每个场景一份，记入 archive.labs[lab].drafts[sceneId]）
 *   { order: number[4], selected: number|null }   order = 展示位 → 选项下标 的排列（档案种子洗出，可复现）
 *
 * 换肤（#71）：iframe 经 PyQuestSkin.apply 包进 div.pq-skin[data-pq-skin-host=demo]（工具条 + 展开），
 * 同源加载后注入游戏皮肤；容器是操作区（.pq-lab-scene__challenge）的 flex 子项，样式在 skin.css。
 * 原生演示（#74）：wrapped({ native }) 的场景不建 iframe，操作区挂 PyQuestNative.mount 的容器
 * div.pq-native[data-pq-native=<id>]（同一套工具条 / 重置 / 展开；切屏由 native.js 的屏幕钩子卸载）。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  var Labs = window.PyQuestLabs;
  if (!Core || !Labs) { console.error("[pyquest] core.js / labs.js 未加载"); return; }

  var isUint = Core.isUint;
  function bad(message) { return new Error("草稿" + message); }

  // 草稿形状由场景自己校验：导入非法草稿即抛（labs 状态模块会调用）
  function validateDraft(scene, draft) {
    var order = draft.order;
    if (!Array.isArray(order) || order.length !== 4) throw bad("的选项顺序必须是 4 项");
    var seen = {};
    order.forEach(function (n) {
      if (!isUint(n) || n > 3 || seen[n]) throw bad("的选项顺序不是 0–3 的排列");
      seen[n] = true;
    });
    var selected = draft.selected;
    if (selected !== undefined && selected !== null && !(isUint(selected) && selected <= 3)) throw bad("的已选项越界");
  }

  // 场景定义：data 是闭包数据（演示地址 / 题目），注册表只拿契约字段
  function wrapped(data) {
    return {
      id: data.id,
      title: data.title,
      brief: data.brief,
      hint: data.hint,
      explanation: data.question.explain,
      kind: data.native ? "native" : "wrapped", // 原生演示承载的包装场景（#74）与 iframe 包装场景区分
      validateDraft: validateDraft,
      showScene: function (lab, scene, frame) { renderWrapped(frame, scene, data); },
    };
  }

  /* ============================================================
   * 渲染：演示（操作区：iframe 换肤嵌入 / 原生演示容器）+ 四选一验证题（侧栏；原生 radio 组，键盘可操作）
   *   提交 → recordAttempt → 判定 → 答对 completeScene / frame.pass；答错 frame.fail
   * ============================================================ */

  function renderWrapped(frame, scene, data) {
    var game = frame.game, lab = frame.lab;
    Core.ensureArchiveShape(game.state);
    var q = data.question;

    if (data.native) {
      // 原生演示（#74）：不建 iframe，操作区挂 PyQuestNative 容器；演示 id 须已由 native-*.js 注册
      var Native = window.PyQuestNative;
      if (Native && typeof Native.mount === "function") {
        Native.mount(frame.challenge, {
          id: data.native,
          title: data.frameTitle,
          ctx: { game: game, lab: lab, scene: scene, frame: frame },
        });
      } else {
        frame.challenge.appendChild(Core.element("p", "pq-alert", "原生演示容器未加载"));
      }
    } else {
      // 演示：站点根相对地址在打开场景时拼接（加载器在模块加载完之后才注入站点根）
      var iframe = document.createElement("iframe");
      iframe.className = "pq-lab-demo";
      iframe.title = data.frameTitle;
      iframe.src = Core.siteRoot + data.src;
      iframe.setAttribute("allowfullscreen", "");
      iframe.setAttribute("allow", "fullscreen");
      // 换肤（#71）：先于下面的定位监听注册——load 时皮肤先注入，定位按换肤后的布局算（页眉隐藏会改变滚动位置）；
      // 地区色由皮肤模块从场景 section 的 --pq-accent 读取。皮肤模块缺失时退回裸 iframe。
      var skin = window.PyQuestSkin && typeof PyQuestSkin.apply === "function"
        ? PyQuestSkin.apply(iframe, { kind: "demo", page: data.src, title: data.frameTitle })
        : null;
      // 不用 #fragment 定位：浏览器的原生片段滚动会穿过 iframe 把游戏自己的 overflow:hidden 容器也滚走；
      // 改为同源加载后在 iframe 内部滚到目标场景，并把游戏容器的 scrollTop 归零兜底
      iframe.addEventListener("load", function () {
        // 兜底：任何嵌入页若仍触发穿 frame 的滚动，把游戏侧整条祖先链的 scrollTop 归零
        for (var node = frame.screen; node && node !== document.body; node = node.parentNode) {
          if (node.scrollTop) node.scrollTop = 0;
        }
        if (!data.anchor || !iframe.contentDocument) return;
        var target = iframe.contentDocument.getElementById(data.anchor);
        if (!target) return;
        var win = iframe.contentWindow;
        var top = target.getBoundingClientRect().top + (win && (win.scrollY || win.pageYOffset) || 0);
        if (win && typeof win.scrollTo === "function") win.scrollTo(0, Math.max(0, top));
      });
      frame.challenge.appendChild(skin ? skin.el : iframe);
    }

    // 题序：草稿里有就沿用（刷新后不变），否则用档案种子洗一次并立刻记入草稿（尚未选择也保留顺序）
    var draft = game.state.labs[lab.id].drafts[scene.id];
    var order = draft && Array.isArray(draft.order) && draft.order.length === q.opts.length
      ? draft.order
      : Labs.seededShuffle(game, q.opts.map(function (_, i) { return i; }));
    var selected = draft && isUint(draft.selected) ? draft.selected : null;
    if (!(draft && Array.isArray(draft.order))) Labs.saveDraft(game, lab, scene, { order: order, selected: null });

    var form = Core.element("form", "pq-lab-question");
    form.setAttribute("novalidate", "");
    var set = Core.element("fieldset", "pq-lab-question__set");
    set.appendChild(Core.element("legend", "pq-lab-question__legend", "验证题：" + q.q));
    var inputs = [];
    order.forEach(function (optionIndex) {
      var label = Core.element("label", "pq-lab-opt");
      var input = document.createElement("input");
      input.type = "radio";
      input.name = "pq-lab-opt-" + scene.id;
      input.value = String(optionIndex);
      input.checked = selected === optionIndex;
      input.addEventListener("change", function () {
        if (!input.checked || frame.passed) return;
        selected = optionIndex;
        submitBtn.disabled = false;
        Labs.saveDraft(game, lab, scene, { order: order, selected: optionIndex });
      });
      inputs.push(input);
      label.appendChild(input);
      label.appendChild(Core.element("span", "pq-lab-opt__text", q.opts[optionIndex]));
      set.appendChild(label);
    });
    var submitBtn = Core.button("提交", "pq-btn pq-btn--primary pq-lab-question__submit");
    submitBtn.type = "submit"; // radio 上按 Enter 也走同一条提交路径（表单 submit 事件只判定一次）
    submitBtn.disabled = selected === null;
    form.appendChild(set);
    form.appendChild(submitBtn);
    frame.controls.appendChild(form);

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (frame.passed || selected === null) return;
      Labs.recordAttempt(game, lab, scene);
      if (selected === q.a) {
        inputs.forEach(function (input) { input.disabled = true; });
        form.removeChild(submitBtn);
        frame.pass("回答正确！");
      } else {
        frame.fail("还差一点，再想想——回到左边的演示核对一遍。", "答错不扣金币，验证题可以反复尝试；答对才算完成。");
      }
    });
  }

  /* ============================================================
   * 七个场景
   * ============================================================ */

  Labs.register({
    id: "lab-m1",
    scenes: [wrapped({
      id: "m1-interpreter",
      title: "编译 vs 解释流水线",
      native: "interpreter-pipeline", // #81：原生演示（native-interpreter.js），不再嵌 interpreter.html
      frameTitle: "交互演示 · 编译 vs 解释",
      brief: "同一段「向世界问好」沿两条路线走 8 步。点「播放」或「下一步 →」，盯住右侧 Python 路线：hello.py 在被执行之前先变成了什么、.pyc 又是干什么用的。走完 0 → 8 全部步骤再来答题。",
      hint: "回看第 2 步：右侧的 .pyc 只是缓存；真正逐条取指执行的是第 3 步的 PVM。",
      question: {
        q: "在 Python 路线里，hello.py 被执行之前经历了什么？",
        opts: [
          "先编译成机器码 hello.exe，再由 CPU 直接执行",
          "先编译成字节码（.pyc 只是它的缓存），再由 PVM 逐条解释执行",
          "先经过预处理器展开头文件，再变成汇编代码",
          "什么都不经历：PVM 直接读源代码逐行执行",
        ],
        a: 1,
        explain: "Python 是「编译 + 解释」两段式：源码先一次性编译成字节码（.pyc 只是这份字节码的缓存，下次运行可跳过这一步），再由 PVM 逐条取指、译码、执行。机器码与预处理器是左侧 C 路线的事，所以改一行 Python 保存即生效，而 C 要重新编译链接。",
      },
    })],
  });

  Labs.register({
    id: "lab-m2",
    scenes: [
      wrapped({
        id: "m2-objects",
        title: "名字绑定与 is / ==",
        native: "object-space", // #83：原生演示（native-objects.js），不再嵌 objects.html
        frameTitle: "交互演示 · 一切皆对象",
        brief: "在 3D 内存空间里逐条执行语句：点预设「a = \"hello\"」看绿色多面体诞生、名字 a 连过去；再点「b = a」，数一数绿色的字符串对象有几个、名字 a 和 b 各连向哪里；然后点「a = \"world\"」看 a 的线怎么换、b 还连着谁；最后点「c = \"hello\"」，对比「a is c」与「a == c」的判定芯片——拖拽或用视角按钮旋转，点对象查信息卡。做完再来答题。",
        hint: "回看 b = a 那一步的说明：两个名字、一个对象——赋值不创建新对象。",
        question: {
          q: "执行 b = a 之后，下列说法正确的是？",
          opts: [
            "创建了一个新的字符串对象，b 指向这个新对象",
            "没有新对象：b 只是另一个名字，和 a 绑定到同一个对象，所以 a is b 为 True",
            "b 是 a 的副本，修改 a 会同步影响 b",
            "a 和 b 的值相等但身份不同，所以 a is b 为 False",
          ],
          a: 1,
          explain: "赋值语句做两件事：右侧创建对象、左侧绑定名字。b = a 的右侧没有新建对象，只是多了一个名字指向同一个绿色对象——所以 a == b 和 a is b 都是 True。而 e = \"hello\" 是另建一个对象：值相等、身份不同，a is e 为 False。判断 None 用 is，比较内容用 ==。",
        },
      }),
      wrapped({
        id: "m2-base64",
        title: "Base64 重排台",
        native: "base64-encoder", // #82：原生演示（native-base64.js），不再嵌 base64.html
        frameTitle: "Manim 风格演示 · Base64 编码原理",
        brief: "依次点「Man」「Py」「A」三个预设，每次看 3 个 ASCII 字符如何变成 24 位比特流、再按 6 位一组查表得到 Base64 字符。留意：为什么恰好 3 个字符进、4 个字符出？输入 2 个或 1 个字符时末尾多出的「=」又是怎么回事？",
        hint: "3 个字节 = 24 比特；24 ÷ 6 = 4。",
        question: {
          q: "输入「Man」得到 4 个 Base64 字符（TWFu）。「3 进 4 出」的原因是？",
          opts: [
            "3 个字节共 24 比特，按 6 比特一组正好切成 4 组，每组查表得到一个字符",
            "Base64 把每个字符加密成 4 个字符以提高安全性",
            "ASCII 只有 64 个可见字符，所以要 4 个字符才够表示",
            "每个 Base64 字符携带 3 个比特，3 个字符的 24 位要 4 个才装得下",
          ],
          a: 0,
          explain: "Base64 是编码不是加密：3 字节 = 24 位，按 6 位一组切成 4 组，每组 0–63 查字母表得到一个字符。不足 3 字节时（「Py」2 字节 = 16 位 → 3 组）用 = 补齐到 4 的倍数，所以「Py」是 UHk=、「A」是 QQ==。",
        },
      }),
    ],
  });

  Labs.register({
    id: "lab-m3",
    scenes: [
      wrapped({
        id: "m3-selectors",
        title: "选择器工作台",
        src: "python/demos/crawler-web-bp.html",
        anchor: "sc-selectors", // 加载后滚到「表达式工作台」（不能用 #fragment，见 renderWrapped）
        frameTitle: "Web 分析与爬虫 · CSS 与 XPath 选择器工作台",
        brief: "工作台左侧是同一份 B 站风页面的渲染效果和源码，右侧是表达式输入框（默认 .title，命中 3 个）。把它改成 #app 看命中数怎么变，再试 .card 和 a；然后切到 XPath 模式输入 //a/@href——注意对照表里哪几行 CSS 一侧是空的。",
        hint: "回看对照表：#app 那行写着「id 全页唯一，像身份证」，.card 那行写着「class 可以对应多个元素」。",
        question: {
          q: "把 .title 换成 #app 后命中数从 3 变成 1，最合理的解释是？",
          opts: [
            "#app 是 id 选择器，id 在页面里唯一，所以最多命中 1 个；.title 是 class，可以对应多个元素",
            "#app 写错了，页面只把第一个结果当提示返回",
            "CSS 选择器一次只能命中一个元素，要多个结果得用 XPath",
            "id 的优先级比 class 高，class 的命中被覆盖掉了",
          ],
          a: 0,
          explain: "CSS 按 id / class / 标签这些样式特征去问 DOM 树：id 全页唯一，#app 只会命中 1 个；class 可以重复，.title 命中了 3 个标题。要直接取属性值或文本（//a/@href、//a/text()）CSS 表达不了，那是 XPath 按层级、位置、属性这些结构关系提问的领域。",
        },
      }),
      wrapped({
        id: "m3-pipeline",
        title: "数据变形器",
        src: "python/demos/w07-visualization-lab.html?mode=pipeline",
        frameTitle: "W07-A 数据变形器 · 教学仿真",
        brief: "同一份 9 行天气记录走四步变形：读取 → 清洗 → 变形 → 绘图。逐步点下去，重点看第 02 步（r03 的温度是 None）和第 03 步的数据表：行数从 9 → 8 → 3，表格标题从「df · 原始记录」变成「city_mean · 汇总表」。四步走完再来答题。",
        hint: "回看第 03 步的说明：groupby 改变数据形状，排序只改变顺序。",
        question: {
          q: "第 03 步「变形」之后，数据表从 8 行变成 3 行（广州 32.0、北京 29.0、上海 27.3）。这一步做的是？",
          opts: [
            "删除了 5 行不合格记录，只保留每个城市最热的一天",
            "groupby(\"city\") 按城市求平均：每个城市的多条记录被压成一行均值，所以 8 行变 3 行",
            "只是按平均温度降序排序，行数并没有变",
            "把 None 填成 0 之后再统计，所以少了几行",
          ],
          a: 1,
          explain: "clean_df.groupby(\"city\")[\"temperature\"].mean() 把 8 条有效记录按城市聚合成 3 个均值——groupby 改变数据形状；随后的 sort_values 只改变顺序。删掉缺失行是第 02 步的事，而 None 表示「没有观测到」，不能当成 0℃ 画成柱高 0。",
        },
      }),
    ],
  });

  Labs.register({
    id: "lab-m4",
    scenes: [wrapped({
      id: "m4-venv-conflict",
      title: "虚拟环境诊所 · 版本冲突探针",
      src: "python/demos/w07-venv-lab.html?mode=conflict",
      frameTitle: "W07-B 虚拟环境实验室 · 版本实验",
      brief: "两个安全实验：①「两个版本能不能一起装？」看 UV 对 numpy==1.26.4 与 numpy==2.0.2 同在一个 requirements 里的裁决；②「升级后旧写法还能用吗？」把 NumPy 切到 2.0.2，对比 np.float_ 与 np.mean 的输出。两个实验都看完再来答题。",
      hint: "回看实验①的「怎么办」：UV 不会自动装两份，也不会随便选一版。",
      question: {
        q: "实验①里同一个项目同时要求 numpy==1.26.4 和 numpy==2.0.2，UV 给出「No solution found」。正确的解决思路是？",
        opts: [
          "让 UV 随便挑一个版本装上，跑不起来再说",
          "把两个版本都装进全局 Python，用的时候再指定",
          "两个项目各自使用独立的虚拟环境，分别安装自己需要的版本",
          "删掉 requirements 文件，让每个 import 自己去找版本",
        ],
        a: 2,
        explain: "同一个环境里一个包只能有一个版本：1.26.4 与 2.0.2 互相矛盾，UV 不会强装也不会替你选。依赖隔离的意义就在这里——不同项目各用一个独立环境，互不干扰；这也是实验②里「旧写法 np.float_ 在 2.0.2 被移除」只影响那个项目的原因，而两版都能用的写法是 np.float64。",
      },
    })],
  });

  Labs.register({
    id: "lab-m5",
    scenes: [wrapped({
      id: "m5-rag-retrieval",
      title: "RAG 检索台",
      native: "rag-retrieval", // #74：原生演示（native-rag.js），不再嵌 rag.html
      frameTitle: "交互模拟 · RAG 检索增强生成",
      brief: "点「提问 →」看一遍完整链路：知识库 → 切分 → 向量化 → 提问 → 检索 top-k → 拼接 Prompt → 生成，盯住「组装出的 Prompt」面板里被拼进去的资料块和回答末尾的引用编号。然后拖动 top-k 滑块从 3 调到 1 再提问，看语义空间里金色的命中块和 Prompt 里的资料怎么变；最后点「RAG 开启」开关关掉 RAG 再提问，看看没有资料佐证时模型编出了什么——这就是幻觉。三件事都做完再来答题。",
      hint: "回看关掉 RAG 后底部说明：阶段 4 检索与阶段 5 拼接都没有亮起，流水线直接跳到了生成。",
      question: {
        q: "关掉 RAG 开关再点「提问」，流水线停在哪几步、回答变成了什么？",
        opts: [
          "照常走完切分、向量化与检索，只是回答里不再显示引用编号",
          "跳过检索与拼接，问题直接交给大模型；没有资料可依据，回答是模型按「常见课程」编出来的（幻觉）",
          "七个阶段照常逐个亮起，只是生成阶段会拒绝回答",
          "只跳过切分这一步，仍然会去知识库里检索 top-k 块",
        ],
        a: 1,
        explain: "RAG（检索增强生成）的关键就在中间两步：先把文档切分、向量化，提问时检索出最相近的 top-k 块，再与「仅依据以下资料回答」的指令一起拼进 prompt，回答才有据可依、能标注引用。关掉开关后阶段 4 检索与阶段 5 拼接都不执行，问题直接发给大模型——它并不了解这门课程，只能凭先验编出一个看似合理的答案，这就是幻觉；调大 top-k 则多拼几块资料，调到 1 只留最相近的一块。",
      },
    })],
  });
})();
