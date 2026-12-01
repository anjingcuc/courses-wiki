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
 * 音效名（GDD §14）
 *   click 点击木声（已自动：.pq-root 内所有可用按钮 / 开关的委托监听）
 *   open / close 弹窗开 / 关（已自动：观察 [data-pq-modal]）
 *   correct 答对拨弦 · wrong 答错闷响 · coin 金币叮 · star 星星琶音 ·
 *   unlock 解锁号角 · achievement 成就小号 · tick 裂隙滴答 · error 出错
 *   （以上由各业务模块在对应时机调用，本模块不自动触发）
 *
 * 地区音层（setAmbient 的键）
 *   camp / town / capital 稀疏鸟鸣 · harbor 滤波噪声浪 · fortress 低频风声 ·
 *   tower / lair / arch 铃状泛音闪烁（塔高亮、巢低暗、凯旋门稀疏）
 *
 * 环境乐 = D 宫五声音阶（D E F# A B）上的三声部慢速垫底 + 最多一层地区音层，
 * 菜单只有垫底。设置里的音效 / 音乐开关写入冒险档案 settings.sfx / settings.music，
 * 并通过 PyQuestAudio.setSfx / setMusic 立即生效。
 * ============================================================ */
(function () {
  "use strict";

  var Core = window.PyQuestCore;
  if (!Core) { console.error("[pyquest] core.js 未加载"); return; }

  var SFX_NAMES = ["click", "open", "close", "correct", "wrong", "coin", "star", "unlock", "achievement", "tick", "error"];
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
    SFX_NAMES: SFX_NAMES.slice(),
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
  var root = null, modalHost = null;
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

  /* ---------- 调度：每 200ms 看一眼垫底与地区层要不要发新事件 ---------- */

  function tick() {
    if (!ctx) return;
    var now = ctx.currentTime;
    if (bed) bed.tick(now);
    if (layer && layer.tick) layer.tick(now);
  }
  function startScheduler() { if (!scheduler) scheduler = window.setInterval(tick, 200); }
  function stopScheduler() { if (scheduler) { window.clearInterval(scheduler); scheduler = 0; } }

  /* ---------- 音乐开关 ---------- */

  function applyMusic() {
    if (!ctx) return;
    if (api.music) {
      if (!bed) bed = startBed();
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
    if (ctx.state === "suspended") { var p = ctx.resume(); if (p && p.catch) p.catch(noop); }
    applyMusic();
  }

  function play(name) {
    if (!ctx || !api.sfx || api.isPaused) return;
    if (SFX_NAMES.indexOf(name) < 0) { console.warn("[pyquest] 未知音效：" + name); return; }
    // 音效合成见下节
  }

  function setAmbient(region) {
    if (region !== null && REGION_KEYS.indexOf(region) < 0) { console.warn("[pyquest] 未知地区：" + region); return; }
    api.region = region;
    if (!ctx || !api.music) return;
    if (layer) { layer.stop(ctx.currentTime); layer = null; }
    // 地区音层合成见下节
  }

  /* ---------- 挂载 / 销毁（由屏幕钩子驱动，不猴子补丁） ---------- */

  function onClick(event) {
    var target = event.target;
    var el = target && target.closest ? target.closest(CLICKABLE) : null;
    if (!el || el.disabled) return;
    init();
    play("click");
  }

  function attach(game) {
    if (!game || !game.root || root === game.root) return;
    root = game.root;
    root.addEventListener("click", onClick, true); // 捕获：在按钮自己的处理器之前 init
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
  api.pause = noop;
  api.resume = noop;
  api.destroy = noop;
  window.PyQuestAudio = api;
})();
