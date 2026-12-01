/* ============================================================
 * audio.js — PyQuestAudio：《蟒蛇远征》Web Audio 合成音效与生成式环境乐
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
 * 地区音层（setAmbient 的键；一次只挂一层，切换时交叉淡出）
 *   camp / town / capital 稀疏鸟鸣（密度与音高各不相同）
 *   harbor   滤波白噪声浪：截止频率与音量随 0.07 Hz 慢波一起起伏
 *   fortress 布朗噪声低风：阵风同时抬高亮度与音量
 *   tower / lair / arch 铃状非谐泛音闪烁（塔高亮、巢低暗、凯旋门稀疏）
 *
 * 环境乐 = D 宫五声音阶（D E F# A B）上的三声部慢速垫底 + 最多一层地区音层，
 * 菜单只有垫底。设置里的音效 / 音乐开关写入冒险档案 settings.sfx / settings.music，
 * 并通过 PyQuestAudio.setSfx / setMusic 立即生效。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  if (!Core) { console.error("[pyquest] core.js 未加载"); return; }

  var REGION_KEYS = ["camp", "town", "capital", "harbor", "fortress", "tower", "lair", "arch"];

  // D 宫五声音阶三个八度：垫底声部与铃音层都从这里取音（D3 … B5）
  var SCALE = [
    146.83, 164.81, 185.00, 220.00, 246.94, // D3 E3 F#3 A3 B3
    293.66, 329.63, 369.99, 440.00, 493.88, // D4 E4 F#4 A4 B4
    587.33, 659.26, 739.99, 880.00, 987.77, // D5 E5 F#5 A5 B5
  ];

  var CLICKABLE = "button, [role='button'], input[type='checkbox'], label.pq-btn";

  function noop() {}
  function rand(lo, hi) { return lo + Math.random() * (hi - lo); }
  function pickScale(lo, hi) { return SCALE[lo + Math.floor(Math.random() * (hi - lo + 1))]; }

  /* ---------- 模块状态（销毁后全部归零，可被下一次挂载重建） ---------- */

  var api = {
    SFX_NAMES: null, // 由 SFX 的键生成，见下
    REGION_KEYS: REGION_KEYS.slice(),
    started: false, active: false, isPaused: false,
    sfx: true, music: true, region: null,
  };

  var ctx = null;          // AudioContext（首次手势后才有）
  var master = null, sfxBus = null, musicBus = null;
  var whiteBuffer = null, brownBuffer = null;
  var bed = null;          // 垫底声部组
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

  /* ---------- 噪声缓冲（白 / 布朗），init 时生成一次 ---------- */

  function makeNoise(kind) {
    var length = Math.floor(ctx.sampleRate * 2);
    var buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    var last = 0;
    for (var i = 0; i < length; i++) {
      var white = Math.random() * 2 - 1;
      if (kind === "brown") { last = (last + 0.02 * white) / 1.02; data[i] = last * 3.5; }
      else data[i] = white;
    }
    return buffer;
  }

  /* ---------- 生成式垫底：三声部慢速游走于 D 宫五声 ---------- */

  // [音域下标区间, 波形, 电平]：低音三角波铺底，高两声部正弦
  var VOICES = [
    { range: [0, 3], type: "triangle", level: 0.075 },
    { range: [5, 9], type: "sine", level: 0.06 },
    { range: [8, 12], type: "sine", level: 0.045 },
  ];

  function glideVoice(voice, now) {
    var f = pickScale(voice.range[0], voice.range[1]);
    voice.oscs.forEach(function (o) { o.frequency.setTargetAtTime(f, now, 1.6); });
    voice.filter.frequency.setTargetAtTime(f * 5, now, 1.6);
    voice.nextAt = now + rand(6, 12);
  }

  function startBed() {
    var now = ctx.currentTime;
    var bus = ctx.createGain();
    bus.gain.setValueAtTime(0, now);
    bus.gain.setTargetAtTime(1, now, 1.2); // 淡入
    var tone = ctx.createBiquadFilter();
    tone.type = "lowpass"; tone.frequency.value = 1500; tone.Q.value = 0.2;
    bus.connect(tone); tone.connect(musicBus);

    var voices = VOICES.map(function (spec, i) {
      var filter = ctx.createBiquadFilter();
      filter.type = "lowpass"; filter.frequency.value = 1200; filter.Q.value = 0.5;
      var gain = ctx.createGain();
      gain.gain.value = spec.level;
      // 缓慢的振幅 LFO 让每个声部呼吸
      var lfo = ctx.createOscillator(); lfo.frequency.value = rand(0.03, 0.08);
      var lfoGain = ctx.createGain(); lfoGain.gain.value = spec.level * 0.35;
      lfo.connect(lfoGain); lfoGain.connect(gain.gain); lfo.start(now);
      var f = pickScale(spec.range[0], spec.range[1]);
      var oscs = [-6, 6].map(function (cents) {
        var o = ctx.createOscillator(); o.type = spec.type; o.frequency.value = f; o.detune.value = cents;
        o.connect(filter); o.start(now); return o;
      });
      filter.connect(gain); gain.connect(bus);
      return { oscs: oscs, filter: filter, lfo: lfo, range: spec.range, nextAt: now + 2 + i * 1.5 + rand(0, 3) };
    });

    return {
      stop: function (at) {
        bus.gain.setTargetAtTime(0, at, 0.25);
        voices.forEach(function (v) { v.oscs.forEach(function (o) { o.stop(at + 1.2); }); v.lfo.stop(at + 1.2); });
      },
      tick: function (now) { voices.forEach(function (v) { if (now >= v.nextAt) glideVoice(v, now); }); },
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

  /* ---------- 地区音层：一次只挂一层，切换时交叉淡出 ---------- */

  // 持续噪声层（浪 / 风）：噪声环 → 低通 → 增益；一个慢速 LFO 同时调制截止频率与音量形成起伏
  function noiseLayer(kind, cutoff, q, level, lfoHz, cutoffDepth, levelDepth) {
    return function (out, now) {
      var src = ctx.createBufferSource(); src.buffer = kind === "brown" ? brownBuffer : whiteBuffer; src.loop = true;
      var filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = cutoff; filter.Q.value = q;
      var gain = ctx.createGain(); gain.gain.value = level;
      var lfo = ctx.createOscillator(); lfo.frequency.value = lfoHz;
      var toCutoff = ctx.createGain(); toCutoff.gain.value = cutoffDepth;
      var toLevel = ctx.createGain(); toLevel.gain.value = levelDepth;
      lfo.connect(toCutoff); toCutoff.connect(filter.frequency);
      lfo.connect(toLevel); toLevel.connect(gain.gain);
      src.connect(filter); filter.connect(gain); gain.connect(out);
      src.start(now); lfo.start(now);
      return { sources: [src, lfo] };
    };
  }

  // 事件层（鸟鸣 / 铃音）：没有持续声源，由调度器按随机间隔触发一次性发声；进入地区立刻来一声
  function eventLayer(emit, minGap, maxGap) {
    return function (out, now) {
      var nextAt = now;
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

  // 鸟鸣：1–3 声短促上扬的正弦啁啾
  function chirp(out, t, base) {
    var count = 1 + Math.floor(Math.random() * 3);
    for (var i = 0; i < count; i++) {
      var at = t + i * 0.11, f = base * rand(0.85, 1.25);
      var osc = ctx.createOscillator(); osc.type = "sine";
      osc.frequency.setValueAtTime(f, at);
      osc.frequency.exponentialRampToValueAtTime(f * 1.5, at + 0.06);
      osc.frequency.exponentialRampToValueAtTime(f * 1.1, at + 0.11);
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(0.05, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
      osc.connect(gain); gain.connect(out); osc.start(at); osc.stop(at + 0.15);
    }
  }

  // 铃：非谐泛音（1 : 2.76 : 5.40 : 8.93）各自指数衰减，微微失谐产生闪烁的拍频；bright 越小越暗
  function bell(out, t, freq, bright) {
    [[1, 1, 3.5], [2.76, 0.5 * bright, 2.2], [5.40, 0.25 * bright, 1.3], [8.93, 0.1 * bright, 0.7]]
      .forEach(function (p) {
        var osc = ctx.createOscillator(); osc.type = "sine";
        osc.frequency.value = freq * p[0]; osc.detune.value = rand(-4, 4);
        var gain = ctx.createGain();
        gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(0.05 * p[1], t + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + p[2]);
        osc.connect(gain); gain.connect(out); osc.start(t); osc.stop(t + p[2] + 0.05);
      });
  }

  var LAYERS = {
    camp: eventLayer(function (out, t) { chirp(out, t, 2600); }, 1.5, 4.5),
    town: eventLayer(function (out, t) { chirp(out, t, 3000); }, 1.2, 3.8),
    capital: eventLayer(function (out, t) { chirp(out, t, 2000); }, 2.0, 5.5),
    harbor: noiseLayer("white", 520, 0.9, 0.09, 0.07, 380, 0.07),
    fortress: noiseLayer("brown", 240, 0.5, 0.14, 0.05, 120, 0.07),
    tower: eventLayer(function (out, t) { bell(out, t, pickScale(10, 14), 1); }, 2.5, 6),
    lair: eventLayer(function (out, t) { bell(out, t, pickScale(0, 4), 0.5); }, 3, 7),
    arch: eventLayer(function (out, t) { bell(out, t, pickScale(7, 14), 1.2); }, 4, 8),
  };

  function startLayer(key) {
    var now = ctx.currentTime;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.setTargetAtTime(1, now, 0.6); // 淡入
    gain.connect(musicBus);
    var built = LAYERS[key](gain, now);
    return {
      tick: built.tick,
      stop: function (at) {
        gain.gain.setTargetAtTime(0, at, 0.3); // 淡出
        built.sources.forEach(function (s) { s.stop(at + 1.2); });
      },
    };
  }

  /* ---------- 调度：每 200ms 看一眼垫底与地区层要不要发新事件 ---------- */

  function tick() {
    if (!ctx || api.isPaused) return;
    var now = ctx.currentTime;
    if (bed) bed.tick(now);
    if (layer && layer.tick) layer.tick(now);
  }
  // 暂停期间不起调度器：上下文时间冻结，否则会在恢复瞬间把积压的事件一次性放出来
  function startScheduler() { if (!scheduler && !api.isPaused) scheduler = window.setInterval(tick, 200); }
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
    whiteBuffer = makeNoise("white");
    brownBuffer = makeNoise("brown");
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
    whiteBuffer = brownBuffer = null;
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
