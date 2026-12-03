/* ============================================================
 * audio.js — PyQuestAudio：《蟒蛇远征》Web Audio 合成音效与生成式轻快环境乐
 *
 * 无音频文件、无外部库：只有振荡器、噪声缓冲、双二阶滤波与增益包络。
 * 首次用户手势（.pq-root 内任一可用按钮 / 开关的 click，含键盘触发）之前
 * 不创建 AudioContext，页面绝对静音。
 *
 * ------------------------------------------------------------
 * 公开接口 window.PyQuestAudio（后续工单只依赖这些）
 * ------------------------------------------------------------
 *   PyQuestAudio.started          —— init() 已在手势内创建过 AudioContext
 *   PyQuestAudio.active           —— 上下文仍存活（destroy() 后为 false）
 *   PyQuestAudio.isPaused         —— pause() 或页面隐藏期间为 true
 *   PyQuestAudio.sfx / .music     —— 当前音效 / 音乐开关（与档案 settings 同步）
 *   PyQuestAudio.region           —— 当前环境音层地区（null = 只有垫底）
 *   PyQuestAudio.tempo            —— 环境乐的节拍参考：100（bpm，常量）
 *   PyQuestAudio.SFX_NAMES        —— 全部音效名（数组）
 *   PyQuestAudio.REGION_KEYS      —— 全部地区键（数组）
 *
 *   PyQuestAudio.init()           —— 幂等；由首次手势自动调用，其他模块不必自己调
 *   PyQuestAudio.play(name)       —— 播一个音效；未 init / 已暂停 / 音效关时静默
 *   PyQuestAudio.setAmbient(key)  —— key ∈ REGION_KEYS：切换地区音层；null = 只留垫底
 *   PyQuestAudio.setSfx(bool)     —— 立即生效（不需要重新 init）
 *   PyQuestAudio.setMusic(bool)   —— 立即生效：开 = 建垫底 + 当前地区层，关 = 淡出拆掉
 *   PyQuestAudio.pause() / resume() —— 页面级暂停 / 恢复（与 visibilitychange 叠加）
 *   PyQuestAudio.destroy()        —— 关 AudioContext、移除监听、清定时器；离开游戏页自动调用
 *
 * 音效名（GDD §14；全部为英文标识符，由各业务模块在对应时机调用）
 *   click      点击木声 —— 已自动：.pq-root 内所有可用按钮 / 开关的委托监听
 *   open/close 弹窗开 / 关 —— 已自动：观察 [data-pq-modal]
 *   correct    答对拨弦        wrong 答错闷响        coin  金币叮
 *   star       星星琶音        unlock 解锁号角       achievement 成就小号
 *   tick       裂隙滴答        error 出错
 *
 * 地区音层（setAmbient 的键；一次只挂一层，切换时交叉淡出）——性格保留，但一律友好
 *   camp / town / capital 明亮稀疏的鸟鸣 + 微风（密度与音高各不相同）
 *   harbor   柔和的白噪声浪（更慢的涌动）+ 偶尔一声友善的海鸥
 *   fortress 只有轻风（白噪声，没有布朗噪声的低鸣）
 *   tower    谐和泛音（1:2:3）的明亮铃音，稀疏
 *   lair     主音上的温暖马林巴脉冲 + 轻微的炭火噼啪（全部在 2 kHz 以上）
 *   arch     更亮的铃音 + 高一个八度的和声垫，跟着垫底的和弦进行
 *
 * 环境乐（垫底）= 100 bpm、4/4、8 小节循环的轻快配乐，全部在 D 大调上：
 *   旋律  卡林巴 / 马林巴式拨弦（正弦 + 0.3 的二次谐波，0.4–0.7 s 指数衰减）奏
 *         D 大调五声音阶（D E F# A B）上由固定种子生成的 2 小节乐句，隔一句由
 *         较轻的长笛式三角波答句接替；乐句带小变化地循环（与动效减弱无关）
 *   和声  每小节一个 I–vi–IV–V（D / Bm / G / A）的温暖三和弦：每个和弦音两个
 *         ±4 音分失谐的三角 / 锯齿声部过低通 1.2 kHz，0.8 s 慢起音
 *   低音  正弦根音（D2–B2），第 1、3 拍
 *   打击  沙锤（带通 6 kHz 白噪声，八分音符，反拍重音）、软底鼓（正弦 120→50 Hz，
 *         第 1、3 拍）、木鱼（~800 Hz 三角波短音，第 2、4 拍）
 *   电平  旋律 0 dB 为参考，低音 −6 dB、和声 −8 dB、打击 −12 dB、地区层 −10 dB
 * 菜单只有垫底。设置里的音效 / 音乐开关写入冒险档案 settings.sfx / settings.music，
 * 并通过 PyQuestAudio.setSfx / setMusic 立即生效。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  if (!Core) { console.error("[pyquest] core.js 未加载"); return; }

  var REGION_KEYS = ["camp", "town", "capital", "harbor", "fortress", "tower", "lair", "arch"];

  /* ---------- 乐理常量：D 大调五声、100 bpm、I–vi–IV–V ---------- */

  // D 大调五声音阶（D E F# A B），D3 … D6：旋律、琶音与铃音都从这里取音
  var SCALE = [
    146.83, 164.81, 185.00, 220.00, 246.94, // D3 E3 F#3 A3 B3
    293.66, 329.63, 369.99, 440.00, 493.88, // D4 E4 F#4 A4 B4
    587.33, 659.26, 739.99, 880.00, 987.77, // D5 E5 F#5 A5 B5
    1174.66,                               // D6
  ];
  var MELO_LO = 5, MELO_HI = 15; // 旋律音域：D4 … D6（SCALE 下标）

  var TEMPO = 100;                      // bpm（PyQuestAudio.tempo）
  var BEAT = 60 / TEMPO;                // 0.6 s
  var EIGHTH = BEAT / 2;                // 0.3 s
  var BAR = BEAT * 4;                   // 2.4 s
  var LOOP_BARS = 8;                    // 8 小节一循环
  var LOOP_EIGHTHS = LOOP_BARS * 8;     // 64 个八分音符
  var LOOKAHEAD = 0.3;                  // 调度提前量（s），必须大于调度间隔

  // I–vi–IV–V（D / Bm / G / A）每小节换一次；低音取根音，和声声部在 D3–A4 温暖排列
  var PROGRESSION = [
    { root: 73.42,  tones: [220.00, 293.66, 369.99] }, // D： A3 D4 F#4
    { root: 123.47, tones: [185.00, 246.94, 293.66] }, // Bm：F#3 B3 D4
    { root: 98.00,  tones: [196.00, 246.94, 293.66] }, // G： G3 B3 D4
    { root: 110.00, tones: [164.81, 220.00, 277.18] }, // A： E3 A3 C#4
  ];
  var CHORD_ORDER = [0, 1, 2, 3, 0, 1, 2, 3];
  function chord(bar) { return PROGRESSION[CHORD_ORDER[((bar % LOOP_BARS) + LOOP_BARS) % LOOP_BARS]]; }

  // 混音电平（dB → 线性）：旋律 0 dB 为参考
  function db(x) { return Math.pow(10, x / 20); }
  var LEVEL = { melody: db(0), bass: db(-6), pad: db(-8), perc: db(-12), region: db(-10) };

  var CLICKABLE = "button, [role='button'], input[type='checkbox'], label.pq-btn";

  function noop() {}
  function rand(lo, hi) { return lo + Math.random() * (hi - lo); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /* ---------- 模块状态（销毁后全部归零，可被下一次挂载重建） ---------- */

  var api = {
    SFX_NAMES: null, // 由 SFX 的键生成，见下
    REGION_KEYS: REGION_KEYS.slice(),
    tempo: TEMPO,
    started: false, active: false, isPaused: false,
    sfx: true, music: true, region: null,
  };

  var ctx = null;          // AudioContext（首次手势后才有）
  var master = null, sfxBus = null, musicBus = null;
  var whiteBuffer = null;
  var bed = null;          // 垫底（音序器）
  var layer = null;        // 当前地区音层
  var scheduler = 0;       // 生成式调度 setInterval 句柄
  var root = null;
  var detachObserver = null, modalObserver = null;
  var userPaused = false, autoPaused = false;

  /* ---------- 档案里的设置（唯一事实源） ---------- */

  function effectiveSettings(game) {
    // 钩子回调拿到的 game 才是可靠的：首次挂载时 PyQuestGame.active 要等 mount() 返回后才赋值
    game = game || (window.PyQuestGame && window.PyQuestGame.active);
    if (game && game.state && game.state.settings) return game.state.settings;
    if (game && game.guestSettings) return game.guestSettings;
    return {};
  }

  function syncSettings(game) {
    var s = effectiveSettings(game);
    setSfx(s.sfx !== false);
    setMusic(s.music !== false);
  }

  /* ---------- 噪声缓冲（白噪声，init 时生成一次；沙锤、风、浪、噼啪共用） ---------- */

  function makeNoise() {
    var length = Math.floor(ctx.sampleRate * 2);
    var buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  /* ---------- 旋律：固定种子生成的 2 小节乐句，带小变化地循环 ---------- */

  // mulberry32：跨引擎一致的 32 位种子随机（Math.random 不可复现，旋律要能「循环得像一首曲子」）
  function seeded(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), seed | 1);
      t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 一句 = 16 个八分音符（2 小节）；每个模板是连续音符的时值（八分音符数），合计 16
  var PLUCK_RHYTHMS = [
    [2, 1, 1, 2, 2, 2, 1, 1, 2, 2],
    [3, 1, 2, 2, 1, 1, 2, 4],
    [2, 2, 4, 1, 1, 1, 1, 4],
    [1, 1, 2, 1, 1, 2, 2, 1, 1, 2, 2],
    [2, 1, 1, 1, 1, 2, 4, 4],
  ];
  var FLUTE_RHYTHMS = [[4, 4, 8], [6, 2, 4, 4], [4, 2, 2, 4, 4], [3, 1, 2, 2, 4, 4]];

  // 沿音阶级进的随机游走：以级进为主，偶尔三度 / 四度跳进；前半句偏高后半句回落（拱形），
  // 结尾两三个音朝目标音靠拢，最后落在 end 上
  function walk(rnd, count, start, end, lo, hi) {
    var notes = [], degree = start;
    for (var i = 0; i < count; i++) {
      var left = count - 1 - i;
      if (i === 0 || left === 0) { notes.push(left === 0 ? end : degree); continue; }
      var step;
      if (left <= 2) {
        var toEnd = end - degree;
        step = toEnd === 0 ? (rnd() < 0.5 ? 1 : -1) * (left === 1 ? 1 : 2) : (toEnd > 0 ? 1 : -1);
      } else {
        var drift = i < count / 2 ? 0.62 : 0.42, r = rnd();
        if (r < 0.50) step = rnd() < drift ? 1 : -1;               // 级进
        else if (r < 0.66) step = 0;                                // 重复
        else if (r < 0.86) step = (rnd() < drift ? 1 : -1) * 2;     // 三度
        else step = (rnd() < drift ? 1 : -1) * 3;                   // 四度
      }
      degree = clamp(degree + step, lo, hi);
      notes.push(degree);
    }
    return notes;
  }

  // 小变化：保留节奏与大部分音，只改写结尾两音（落到新的收束音）和一个中间音
  function vary(rnd, src, end) {
    var degrees = src.degrees.slice(), n = degrees.length;
    degrees[n - 1] = end;
    if (Math.abs(degrees[n - 2] - end) > 2) degrees[n - 2] = end + (degrees[n - 2] > end ? 1 : -1);
    var k = 1 + Math.floor(rnd() * (n - 3));
    degrees[k] = clamp(degrees[k] + (rnd() < 0.5 ? 1 : -1), MELO_LO, MELO_HI);
    return { rhythm: src.rhythm, degrees: degrees };
  }

  // 四句 × 2 小节 = 8 小节：拨弦问句 → 长笛答句 → 拨弦变奏 → 长笛变奏
  var MELODY = (function () {
    var rnd = seeded(20261203), vel = seeded(20261204), events = [], onset = 0;
    function phrase(rhythms, startLo, startSpan, end) {
      var rhythm = rhythms[Math.floor(rnd() * rhythms.length)];
      var degrees = walk(rnd, rhythm.length, startLo + Math.floor(rnd() * startSpan), end, MELO_LO, MELO_HI);
      return { rhythm: rhythm, degrees: degrees };
    }
    var question = phrase(PLUCK_RHYTHMS, 8, 3, 8 + Math.floor(rnd() * 2));      // A4–D5 起，A4 / B4 收
    var answer = phrase(FLUTE_RHYTHMS, 7, 3, rnd() < 0.5 ? 5 : 10);              // 较低较轻，收在主音 D
    var second = [vary(rnd, question, 10), vary(rnd, answer, answer.degrees[answer.degrees.length - 1] === 5 ? 10 : 5)];
    [question, answer].concat(second).forEach(function (p, index) {
      var voice = index % 2 === 0 ? "pluck" : "flute";
      p.degrees.forEach(function (degree, i) {
        events.push({
          e: onset, dur: p.rhythm[i], freq: SCALE[degree], voice: voice,
          vel: (onset % 2 === 0 ? 1 : 0.85) * (onset % 8 === 0 ? 1.08 : 1) * (1 + (vel() - 0.5) * 0.08),
        });
        onset += p.rhythm[i];
      });
    });
    return events;
  })();

  /* ---------- 乐器 ---------- */

  // 卡林巴 / 马林巴式拨弦：正弦 + 0.3 的二次谐波，快起音 + 指数衰减（旋律 0.4–0.7 s，龙巢脉冲 0.35 s）
  // （音效区另有同名的 SFX 拨弦 pluck，函数声明会提升，这里不能也叫 pluck）
  function marimba(out, t, freq, vel, decay) {
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(vel, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    var body = ctx.createOscillator(); body.type = "sine"; body.frequency.setValueAtTime(freq, t);
    var harmonic = ctx.createOscillator(); harmonic.type = "sine"; harmonic.frequency.setValueAtTime(freq * 2, t);
    var harmonicGain = ctx.createGain(); harmonicGain.gain.value = 0.3;
    body.connect(gain); harmonic.connect(harmonicGain); harmonicGain.connect(gain); gain.connect(out);
    body.start(t); harmonic.start(t); body.stop(t + decay + 0.05); harmonic.stop(t + decay + 0.05);
  }

  // 长笛式答句：三角波，5 Hz 颤音（延迟起振），过低通 2 kHz
  function flute(out, t, freq, vel, length) {
    var attack = 0.07, release = 0.12, end = t + Math.max(0.25, length - 0.05);
    var lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 2000; lp.Q.value = 0.3;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(vel, t + attack);
    gain.gain.setValueAtTime(vel, end);
    gain.gain.linearRampToValueAtTime(0, end + release);
    var osc = ctx.createOscillator(); osc.type = "triangle"; osc.frequency.setValueAtTime(freq, t);
    var lfo = ctx.createOscillator(); lfo.type = "sine"; lfo.frequency.value = 5;
    var depth = ctx.createGain(); depth.gain.setValueAtTime(0, t); depth.gain.linearRampToValueAtTime(6, t + 0.35);
    lfo.connect(depth); depth.connect(osc.detune); // 颤音只接 AudioParam，不进可闻通路
    osc.connect(lp); lp.connect(gain); gain.connect(out);
    osc.start(t); lfo.start(t); osc.stop(end + release + 0.05); lfo.stop(end + release + 0.05);
  }

  // 和声：每小节一个三和弦，每个和弦音两个 ±4 音分失谐的三角 / 锯齿声部过低通，0.8 s 慢起音，小节尾交叉释放
  function padChord(out, t, tones, level, cutoff) {
    var lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = cutoff; lp.Q.value = 0.5;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + 0.8);
    gain.gain.setValueAtTime(level, t + BAR - 0.05);
    gain.gain.linearRampToValueAtTime(0, t + BAR + 0.5);
    lp.connect(gain); gain.connect(out);
    tones.forEach(function (f) {
      [["triangle", -4], ["sawtooth", 4]].forEach(function (v) {
        var osc = ctx.createOscillator(); osc.type = v[0];
        osc.frequency.setValueAtTime(f, t); osc.detune.value = v[1];
        osc.connect(lp); osc.start(t); osc.stop(t + BAR + 0.6);
      });
    });
  }

  // 低音：正弦根音，第 1 拍饱满、第 3 拍稍轻
  function bassNote(out, t, freq, vel) {
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.5 * vel, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    var osc = ctx.createOscillator(); osc.type = "sine"; osc.frequency.setValueAtTime(freq, t);
    osc.connect(gain); gain.connect(out); osc.start(t); osc.stop(t + 0.6);
  }

  // 沙锤：带通 ~6 kHz 的白噪声，30 ms 衰减；反拍重音
  function shaker(out, t, vel) {
    var src = ctx.createBufferSource(); src.buffer = whiteBuffer;
    var bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 6000; bp.Q.value = 1.4;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(vel, t); gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    src.connect(bp); bp.connect(gain); gain.connect(out);
    src.start(t, Math.random() * 1.5); src.stop(t + 0.05);
  }

  // 软底鼓：正弦 120→50 Hz / 120 ms
  function kick(out, t) {
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.7, t); gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    var osc = ctx.createOscillator(); osc.type = "sine";
    osc.frequency.setValueAtTime(120, t); osc.frequency.exponentialRampToValueAtTime(50, t + 0.12);
    osc.connect(gain); gain.connect(out); osc.start(t); osc.stop(t + 0.25);
  }

  // 木鱼：~800 Hz 三角波短音
  function woodblock(out, t) {
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.22, t); gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    var osc = ctx.createOscillator(); osc.type = "triangle";
    osc.frequency.setValueAtTime(800, t); osc.frequency.exponentialRampToValueAtTime(760, t + 0.04);
    osc.connect(gain); gain.connect(out); osc.start(t); osc.stop(t + 0.07);
  }

  /* ---------- 生成式垫底：100 bpm 的 lookahead 音序器（每 100 ms 排一次未来 0.3 s 的事件） ---------- */

  function startBed() {
    var now = ctx.currentTime;
    var t0 = now + 0.05; // 第 0 个八分音符的绝对时间
    var fade = ctx.createGain(); // 垫底总包络：淡入 / 淡出
    fade.gain.setValueAtTime(0, now);
    fade.gain.setTargetAtTime(1, now, 0.4);
    fade.connect(musicBus);
    var bus = {};
    ["melody", "pad", "bass", "perc"].forEach(function (name) {
      var g = ctx.createGain(); g.gain.value = LEVEL[name]; g.connect(fade); bus[name] = g;
    });
    // 时钟：地区层据此与垫底对拍（第 k 个八分音符的绝对时间 / 某时刻所在的八分音符序号）
    var clock = {
      timeOf: function (eighth) { return t0 + eighth * EIGHTH; },
      eighthAt: function (time) { return Math.floor((time - t0) / EIGHTH); },
    };

    function scheduleEighth(k) {
      var t = clock.timeOf(k), loop = k % LOOP_EIGHTHS, bar = Math.floor(loop / 8), e = loop % 8;
      var onBeat = e % 2 === 0, beat = e / 2;
      shaker(bus.perc, t, onBeat ? 0.38 : 0.6);                                 // 八分音符，反拍重音
      if (onBeat && (beat === 0 || beat === 2)) kick(bus.perc, t);              // 第 1、3 拍
      if (onBeat && (beat === 1 || beat === 3)) woodblock(bus.perc, t);         // 第 2、4 拍
      if (onBeat && (beat === 0 || beat === 2)) bassNote(bus.bass, t, chord(bar).root, beat === 0 ? 1 : 0.8);
      if (e === 0) padChord(bus.pad, t, chord(bar).tones, 0.09, 1200);          // 每小节换一次和弦
      for (var i = 0; i < MELODY.length; i++) {
        var n = MELODY[i];
        if (n.e !== loop) continue;
        if (n.voice === "pluck") marimba(bus.melody, t, n.freq, 0.5 * n.vel, clamp(n.dur * EIGHTH * 0.95, 0.4, 0.7));
        else flute(bus.melody, t, n.freq, 0.22 * n.vel, n.dur * EIGHTH);
      }
    }

    var nextEighth = 0;
    function tick(now) {
      while (clock.timeOf(nextEighth) < now + LOOKAHEAD) { scheduleEighth(nextEighth); nextEighth += 1; }
    }
    tick(now); // 手势落下的一刻就排好第一拍，不等下一个调度周期

    return {
      clock: clock,
      tick: tick,
      // 已排好的音符各自带停止时间，淡出总线即可；不需要逐个追停
      stop: function (at) { fade.gain.setTargetAtTime(0, at, 0.25); },
    };
  }

  /* ---------- 音效合成（全部短促、电平克制） ---------- */

  // 单个振荡器音：可选滑频、低通扫频、起音 + 指数衰减
  function tone(opts) {
    var t = ctx.currentTime + (opts.when || 0);
    var dur = opts.dur || 0.2, peak = opts.gain || 0.15, attack = opts.attack || 0.005;
    var osc = ctx.createOscillator();
    osc.type = opts.type || "sine";
    osc.frequency.setValueAtTime(opts.freq, t);
    if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, t + dur);
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    var tail = osc;
    if (opts.filter) {
      var lp = ctx.createBiquadFilter(); lp.type = "lowpass";
      lp.frequency.setValueAtTime(opts.filter, t);
      if (opts.filterTo) lp.frequency.exponentialRampToValueAtTime(opts.filterTo, t + dur);
      osc.connect(lp); tail = lp;
    }
    tail.connect(gain); gain.connect(sfxBus);
    osc.start(t); osc.stop(t + dur + 0.05);
  }

  // 短噪声：滤波后快速衰减（点击木声）
  function burst(opts) {
    var t = ctx.currentTime + (opts.when || 0), dur = opts.dur || 0.06;
    var src = ctx.createBufferSource(); src.buffer = whiteBuffer;
    var bp = ctx.createBiquadFilter(); bp.type = opts.kind || "bandpass";
    bp.frequency.value = opts.freq || 1800; bp.Q.value = opts.Q || 1;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(opts.gain || 0.15, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp); bp.connect(gain); gain.connect(sfxBus);
    src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.02);
  }

  // 拨弦：三角波 + 高八度正弦，过低通快速闭合（答对 / 星星）
  function pluck(freq, when, dur) {
    var t = ctx.currentTime + when; dur = dur || 0.5;
    var lp = ctx.createBiquadFilter(); lp.type = "lowpass";
    lp.frequency.setValueAtTime(freq * 6, t); lp.frequency.exponentialRampToValueAtTime(freq * 1.5, t + dur * 0.6);
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.2, t); gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    var body = ctx.createOscillator(); body.type = "triangle"; body.frequency.value = freq;
    var shimmer = ctx.createOscillator(); shimmer.type = "sine"; shimmer.frequency.value = freq * 2;
    var shimmerGain = ctx.createGain(); shimmerGain.gain.value = 0.3;
    body.connect(lp); shimmer.connect(shimmerGain); shimmerGain.connect(lp);
    lp.connect(gain); gain.connect(sfxBus);
    body.start(t); shimmer.start(t); body.stop(t + dur + 0.05); shimmer.stop(t + dur + 0.05);
  }

  // 号角：锯齿波过柔和低通，起音 40ms、延音、收尾（解锁 / 成就）
  function horn(freq, when, dur, peak) {
    var t = ctx.currentTime + when; peak = peak || 0.1;
    var lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1800; lp.Q.value = 0.7;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(peak, t + 0.04);
    gain.gain.setValueAtTime(peak, t + dur - 0.08); gain.gain.linearRampToValueAtTime(0, t + dur);
    var osc = ctx.createOscillator(); osc.type = "sawtooth"; osc.frequency.value = freq;
    osc.connect(lp); lp.connect(gain); gain.connect(sfxBus);
    osc.start(t); osc.stop(t + dur + 0.05);
  }

  function ding(freq, when, dur) {
    tone({ type: "sine", freq: freq, dur: dur, gain: 0.16, attack: 0.003, when: when });
    tone({ type: "sine", freq: freq * 2, dur: dur * 0.6, gain: 0.05, attack: 0.003, when: when });
  }

  var SFX = {
    // 点击木声：带通噪声脆响 + 三角波短促下滑
    click: function () {
      burst({ dur: 0.05, gain: 0.16, freq: 2200, Q: 1.2 });
      tone({ type: "triangle", freq: 900, to: 500, dur: 0.06, gain: 0.1 });
    },
    open: function () {
      tone({ type: "sine", freq: 440, dur: 0.12, gain: 0.09, attack: 0.01 });
      tone({ type: "sine", freq: 587.33, dur: 0.18, gain: 0.09, attack: 0.01, when: 0.06 });
    },
    close: function () {
      tone({ type: "sine", freq: 587.33, dur: 0.12, gain: 0.07, attack: 0.01 });
      tone({ type: "sine", freq: 440, dur: 0.16, gain: 0.07, attack: 0.01, when: 0.06 });
    },
    correct: function () { pluck(587.33, 0, 0.45); pluck(880, 0.08, 0.5); },                 // D5 → A5
    wrong: function () { tone({ type: "sine", freq: 170, to: 70, dur: 0.28, gain: 0.25, filter: 500, filterTo: 150 }); },
    coin: function () { ding(987.77, 0, 0.35); ding(1318.51, 0.08, 0.45); },                  // B5 → E6
    star: function () { [587.33, 739.99, 880, 1174.66].forEach(function (f, i) { pluck(f, i * 0.07, 0.4); }); }, // D5 F#5 A5 D6
    unlock: function () { horn(293.66, 0, 0.5); horn(440, 0.02, 0.5); horn(587.33, 0.26, 0.45); }, // D4 + A4 → D5
    achievement: function () { [440, 587.33, 739.99, 880].forEach(function (f, i) { horn(f, i * 0.1, 0.45, 0.09); }); }, // A4 D5 F#5 A5
    tick: function () { tone({ type: "square", freq: 1800, dur: 0.03, gain: 0.07, filter: 3000, attack: 0.002 }); },
    error: function () { tone({ type: "sawtooth", freq: 140, to: 110, dur: 0.25, gain: 0.16, filter: 700 }); },
  };
  api.SFX_NAMES = Object.keys(SFX);

  /* ---------- 地区音层：一次只挂一层，切换时交叉淡出；性格保留，但一律友好 ---------- */

  // 持续噪声层（微风 / 浪 / 风）：白噪声环 → 低通 → 电平；一个慢速 LFO 同时调制截止频率与音量形成起伏
  function noiseLayer(opts) {
    return function (out, now) {
      var src = ctx.createBufferSource(); src.buffer = whiteBuffer; src.loop = true;
      var filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = opts.cutoff; filter.Q.value = opts.q;
      var gain = ctx.createGain(); gain.gain.value = opts.level;
      var lfo = ctx.createOscillator(); lfo.frequency.value = opts.lfoHz;
      var toCutoff = ctx.createGain(); toCutoff.gain.value = opts.cutoffDepth;
      var toLevel = ctx.createGain(); toLevel.gain.value = opts.levelDepth;
      lfo.connect(toCutoff); toCutoff.connect(filter.frequency);
      lfo.connect(toLevel); toLevel.connect(gain.gain);
      src.connect(filter); filter.connect(gain); gain.connect(out);
      src.start(now); lfo.start(now);
      return { sources: [src, lfo] };
    };
  }

  // 事件层（鸟鸣 / 海鸥 / 铃音）：没有持续声源，由调度器按随机间隔触发一次性发声；firstMax 限制进入后第一声的延迟
  function eventLayer(emit, minGap, maxGap, firstMax) {
    return function (out, now) {
      var nextAt = now + rand(0, firstMax || 0);
      return {
        sources: [],
        tick: function (t) {
          if (t < nextAt) return;
          emit(out, t + rand(0, 0.15));
          nextAt = t + rand(minGap, maxGap);
        },
      };
    };
  }

  // 几个子层叠成一层：调度依次驱动，声源合并
  function mixLayer(parts) {
    return function (out, now, clock) {
      var built = parts.map(function (make) { return make(out, now, clock); });
      return {
        sources: [].concat.apply([], built.map(function (b) { return b.sources || []; })),
        tick: function (t, c) { built.forEach(function (b) { if (b.tick) b.tick(t, c); }); },
      };
    };
  }

  // 鸟鸣：2–3 声上扬的正弦啁啾，base 越高越明亮
  function chirp(out, t, base) {
    var count = 2 + Math.floor(Math.random() * 2);
    for (var i = 0; i < count; i++) {
      var at = t + i * 0.13, f = base * rand(0.9, 1.2);
      var osc = ctx.createOscillator(); osc.type = "sine";
      osc.frequency.setValueAtTime(f, at);
      osc.frequency.exponentialRampToValueAtTime(f * 1.45, at + 0.05);
      osc.frequency.exponentialRampToValueAtTime(f * 1.2, at + 0.1);
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(0.06, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
      osc.connect(gain); gain.connect(out); osc.start(at); osc.stop(at + 0.15);
    }
  }

  // 海鸥：两声短促下滑的正弦叫
  function gull(out, t) {
    [[0, 1400], [0.17, 1300]].forEach(function (call) {
      var at = t + call[0];
      var osc = ctx.createOscillator(); osc.type = "sine";
      osc.frequency.setValueAtTime(call[1], at);
      osc.frequency.exponentialRampToValueAtTime(call[1] * 0.72, at + 0.13);
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(0.045, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
      osc.connect(gain); gain.connect(out); osc.start(at); osc.stop(at + 0.2);
    });
  }

  // 铃：谐和泛音 1 : 2 : 3 各自指数衰减（高泛音衰减更快），无失谐——明亮而不阴森；partials 为各泛音的相对电平
  function chime(out, t, freq, partials) {
    [[1, 1, 3.2], [2, 0.5, 2.2], [3, 0.25, 1.3]].forEach(function (p, i) {
      var osc = ctx.createOscillator(); osc.type = "sine";
      osc.frequency.setValueAtTime(freq * p[0], t);
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(0.045 * partials[i], t + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + p[2]);
      osc.connect(gain); gain.connect(out); osc.start(t); osc.stop(t + p[2] + 0.05);
    });
  }

  // 炭火噼啪：极短的带通噪声颗粒（2.4–4.2 kHz），没有任何低频隆隆
  function emberLayer() {
    return function (out) {
      return {
        sources: [],
        tick: function (t) {
          var n = Math.random() < 0.6 ? 1 : (Math.random() < 0.25 ? 2 : 0);
          for (var i = 0; i < n; i++) {
            var at = t + rand(0, 0.25), dur = rand(0.012, 0.03);
            var src = ctx.createBufferSource(); src.buffer = whiteBuffer;
            var bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = rand(2400, 4200); bp.Q.value = 2.5;
            var gain = ctx.createGain();
            gain.gain.setValueAtTime(rand(0.02, 0.06), at); gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
            src.connect(bp); bp.connect(gain); gain.connect(out);
            src.start(at, Math.random() * 1.5); src.stop(at + dur + 0.02);
          }
        },
      };
    };
  }

  // 龙巢的马林巴脉冲：与垫底对拍，每小节第 2 拍的后半拍 D4、第 4 拍 D4 / D5（隔小节交替）
  function marimbaLayer() {
    return function (out, now, clock) {
      var nextEighth = Math.max(0, clock ? clock.eighthAt(now) : 0);
      return {
        sources: [],
        tick: function (t, c) {
          if (!c) return;
          var limit = Math.max(0, c.eighthAt(t)) + 2; // 排到未来两个八分音符
          for (var k = nextEighth; k < limit; k++) {
            var loop = ((k % LOOP_EIGHTHS) + LOOP_EIGHTHS) % LOOP_EIGHTHS, bar = Math.floor(loop / 8), e = loop % 8;
            if (e === 3) marimba(out, c.timeOf(k), 293.66, 0.3, 0.35);
            else if (e === 6) marimba(out, c.timeOf(k), bar % 2 === 0 ? 587.33 : 293.66, 0.3, 0.35);
          }
          nextEighth = limit;
        },
      };
    };
  }

  // 凯旋门的和声垫高：与垫底同样的三和弦声部高一个八度，跟着和弦进行滑到新和弦
  function padLift() {
    return function (out, now, clock) {
      var lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1800; lp.Q.value = 0.5;
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0, now); gain.gain.linearRampToValueAtTime(0.07, now + 1.5);
      lp.connect(gain); gain.connect(out);
      var voices = [], lastBar = null;
      function barAt(t) { return Math.floor(Math.max(0, clock.eighthAt(t + 0.02)) / 8); }
      function retune(t, bar, glide) {
        chord(bar).tones.forEach(function (f, i) {
          [voices[i * 2], voices[i * 2 + 1]].forEach(function (osc) {
            if (glide) osc.frequency.setTargetAtTime(f * 2, t, 0.08); else osc.frequency.setValueAtTime(f * 2, t);
          });
        });
      }
      for (var i = 0; i < 6; i++) {
        var osc = ctx.createOscillator(); osc.type = i % 2 === 0 ? "triangle" : "sawtooth"; osc.detune.value = i % 2 === 0 ? -4 : 4;
        osc.connect(lp); voices.push(osc);
      }
      if (clock) { lastBar = barAt(now); retune(now, lastBar, false); } // 起声前就对准当前小节的和弦
      voices.forEach(function (osc) { osc.start(now); });
      return {
        sources: voices,
        tick: function (t, c) {
          if (!c) return;
          var bar = barAt(t);
          if (bar === lastBar) return;
          retune(t, bar, true);
          lastBar = bar;
        },
      };
    };
  }

  var LAYERS = {
    camp: mixLayer([noiseLayer({ cutoff: 650, q: 0.3, level: 0.018, lfoHz: 0.12, cutoffDepth: 120, levelDepth: 0.008 }),
                    eventLayer(function (out, t) { chirp(out, t, 2900); }, 2.0, 5.0)]),
    town: mixLayer([noiseLayer({ cutoff: 700, q: 0.3, level: 0.02, lfoHz: 0.1, cutoffDepth: 120, levelDepth: 0.008 }),
                    eventLayer(function (out, t) { chirp(out, t, 3300); }, 1.6, 4.2)]),
    capital: mixLayer([noiseLayer({ cutoff: 600, q: 0.3, level: 0.015, lfoHz: 0.14, cutoffDepth: 100, levelDepth: 0.006 }),
                       eventLayer(function (out, t) { chirp(out, t, 2500); }, 2.6, 6.4)]),
    harbor: mixLayer([noiseLayer({ cutoff: 480, q: 0.7, level: 0.05, lfoHz: 0.06, cutoffDepth: 220, levelDepth: 0.035 }),
                      eventLayer(gull, 4, 9, 2)]),
    fortress: noiseLayer({ cutoff: 420, q: 0.4, level: 0.035, lfoHz: 0.08, cutoffDepth: 160, levelDepth: 0.02 }),
    tower: eventLayer(function (out, t) { chime(out, t, SCALE[10 + Math.floor(Math.random() * 5)], [1, 0.5, 0.25]); }, 2.5, 6), // D5 … B5
    lair: mixLayer([marimbaLayer(), emberLayer()]),
    arch: mixLayer([eventLayer(function (out, t) { chime(out, t, SCALE[10 + Math.floor(Math.random() * 6)], [1, 0.6, 0.35]); }, 3.5, 7.5), padLift()]), // D5 … D6
  };

  function startLayer(key) {
    var now = ctx.currentTime;
    var level = ctx.createGain(); level.gain.value = LEVEL.region; level.connect(musicBus); // 地区层电平 −10 dB
    var fade = ctx.createGain();
    fade.gain.setValueAtTime(0, now);
    fade.gain.setTargetAtTime(1, now, 0.6); // 淡入
    fade.connect(level);
    var built = LAYERS[key](fade, now, bed ? bed.clock : null);
    return {
      tick: built.tick,
      stop: function (at) {
        fade.gain.setTargetAtTime(0, at, 0.3); // 淡出
        built.sources.forEach(function (s) { s.stop(at + 1.2); });
      },
    };
  }

  /* ---------- 调度：每 100ms 排一次未来 0.3s 内的音符事件（垫底与地区层共用一个时钟） ---------- */

  function tick() {
    if (!ctx || api.isPaused) return;
    var now = ctx.currentTime;
    if (bed) bed.tick(now);
    if (layer && layer.tick) layer.tick(now, bed ? bed.clock : null);
  }
  // 暂停期间不起调度器：上下文时间冻结，否则会在恢复瞬间把积压的事件一次性放出来
  function startScheduler() { if (!scheduler && !api.isPaused) scheduler = window.setInterval(tick, 100); }
  function stopScheduler() { if (scheduler) { window.clearInterval(scheduler); scheduler = 0; } }

  /* ---------- 暂停 / 恢复：用户与页面可见性两个来源叠加 ---------- */

  function updatePaused() {
    var paused = userPaused || autoPaused;
    if (paused === api.isPaused) return;
    api.isPaused = paused;
    if (!ctx) return;
    stopScheduler();
    if (paused) { var s = ctx.suspend(); if (s && s.catch) s.catch(noop); }
    else {
      var r = ctx.resume(); if (r && r.catch) r.catch(noop);
      if (api.music) startScheduler();
    }
  }
  function pause() { userPaused = true; updatePaused(); }
  function resume() { userPaused = false; updatePaused(); }
  function onVisibility() { autoPaused = document.hidden; updatePaused(); }

  /* ---------- 音乐 / 音效开关 ---------- */

  function applyMusic() {
    if (!ctx) return;
    if (api.music) {
      if (!bed) bed = startBed();
      if (api.region && !layer) layer = startLayer(api.region);
      startScheduler();
    } else {
      stopScheduler();
      var now = ctx.currentTime;
      if (layer) { layer.stop(now); layer = null; }
      if (bed) { bed.stop(now); bed = null; }
    }
  }

  function setMusic(on) {
    api.music = !!on;
    applyMusic();
  }

  function setSfx(on) {
    api.sfx = !!on;
    if (sfxBus) sfxBus.gain.setTargetAtTime(api.sfx ? 1 : 0, ctx.currentTime, 0.01);
  }

  /* ---------- 首次手势：建上下文（幂等） ---------- */

  function init() {
    if (ctx) return;
    var Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return; // 没有 Web Audio：全程静音，不报错
    ctx = new Ctor();
    master = ctx.createGain(); master.gain.value = 0.6;
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4;
    master.connect(comp); comp.connect(ctx.destination);
    sfxBus = ctx.createGain(); sfxBus.gain.value = api.sfx ? 1 : 0; sfxBus.connect(master);
    musicBus = ctx.createGain(); musicBus.gain.value = 0.7; musicBus.connect(master);
    whiteBuffer = makeNoise();
    api.started = true;
    api.active = true;
    if (api.isPaused) { var s = ctx.suspend(); if (s && s.catch) s.catch(noop); }
    else if (ctx.state === "suspended") { var p = ctx.resume(); if (p && p.catch) p.catch(noop); }
    applyMusic();
  }

  function play(name) {
    if (!ctx || !api.sfx || api.isPaused) return;
    var synth = SFX[name];
    if (!synth) { console.warn("[pyquest] 未知音效：" + name); return; }
    synth();
  }

  function setAmbient(region) {
    if (region !== null && REGION_KEYS.indexOf(region) < 0) { console.warn("[pyquest] 未知地区：" + region); return; }
    if (region === api.region) return;
    api.region = region;
    if (!ctx || !api.music) return;
    if (layer) { layer.stop(ctx.currentTime); layer = null; }
    if (region) layer = startLayer(region);
  }

  /* ---------- 挂载 / 销毁（由屏幕钩子驱动，不猴子补丁） ---------- */

  function onClick(event) {
    var target = event.target;
    var el = target && target.closest ? target.closest(CLICKABLE) : null;
    if (!el || el.disabled) return;
    init();
    play("click");
  }

  // 弹窗开 / 关：观察 [data-pq-modal] 下 backdrop 的增减——核心没有弹窗钩子，这是不打猴子补丁的办法
  function onModals(mutations) {
    if (!root || !root.isConnected) return; // 离开页面时 closeAllModals 不该出声
    mutations.forEach(function (m) {
      m.addedNodes.forEach(function (n) { if (n.nodeType === 1 && n.classList.contains("pq-modal-backdrop")) play("open"); });
      m.removedNodes.forEach(function (n) { if (n.nodeType === 1 && n.classList.contains("pq-modal-backdrop")) play("close"); });
    });
  }

  // 挂载根脱离文档 = 离开游戏页（即时导航）。与 game.js 同样的观察器：document$ 在 Material 中途抛错时不会触发
  function onDomMutations() {
    if (root && !root.isConnected) destroy();
  }

  function attach(game) {
    if (!game || !game.root || root === game.root) return;
    root = game.root;
    root.addEventListener("click", onClick, true); // 捕获：在按钮自己的处理器之前 init
    document.addEventListener("visibilitychange", onVisibility);
    modalObserver = new MutationObserver(onModals);
    modalObserver.observe(game.modalHost || root.querySelector("[data-pq-modal]") || root, { childList: true });
    detachObserver = new MutationObserver(onDomMutations);
    detachObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  function destroy() {
    stopScheduler();
    if (detachObserver) { detachObserver.disconnect(); detachObserver = null; }
    if (modalObserver) { modalObserver.disconnect(); modalObserver = null; }
    if (root) root.removeEventListener("click", onClick, true);
    document.removeEventListener("visibilitychange", onVisibility);
    root = null;
    bed = null;
    layer = null;
    userPaused = false; autoPaused = false;
    api.isPaused = false;
    api.region = null;
    api.started = false;
    api.active = false;
    var closing = ctx;
    ctx = null;
    master = sfxBus = musicBus = null;
    whiteBuffer = null;
    if (closing) { var p = closing.close(); if (p && p.catch) p.catch(noop); }
  }

  function onMenuShown(game) {
    attach(game);
    syncSettings(game);
    setAmbient(null); // 菜单只有垫底
  }

  Core.hooks.after("showMenu", onMenuShown);
  Core.hooks.after("showArchive", syncSettings); // 导入档案后音效 / 音乐跟随档案

  api.init = init;
  api.play = play;
  api.setAmbient = setAmbient;
  api.setSfx = setSfx;
  api.setMusic = setMusic;
  api.pause = pause;
  api.resume = resume;
  api.destroy = destroy;
  window.PyQuestAudio = api;
})();
