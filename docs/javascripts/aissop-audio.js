/* 《智域守望》原创合成音频：全部由 Web Audio 振荡器即时合成，没有外部音频文件；音乐默认关闭，只有玩家主动开启后才播放，
   音乐与音效分别控制并随冒险档案持久化。浏览器自动播放限制只会得到一条状态说明，不产生未处理错误。 */
(function () {
  "use strict";

  /* A 小调五声：四个和弦各两小节，琶音按固定图案循环——原创的舒缓赛博氛围，不引用任何现成旋律。 */
  var BEAT = 0.5;
  var BAR_BEATS = 8;
  var BAR_SECONDS = BEAT * BAR_BEATS;
  var CHORDS = [[110.0, 164.81, 220.0], [87.31, 130.81, 174.61], [98.0, 146.83, 196.0], [130.81, 196.0, 261.63]];
  var SCALE = [220.0, 261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
  var ARP = [0, 2, 4, 6, 4, 2, 5, 3];

  var settings = { music: false, sfx: false };
  var ctx = null;
  var musicGain = null;
  var sfxGain = null;
  var musicTimer = null;
  var barIndex = 0;
  var musicRunning = false;
  var blocked = false;
  var unavailable = false;
  var gestureBound = false;
  var gestureHandlers = null;
  var visibilityBound = null;

  function createContext() {
    if (ctx) return ctx;
    var Constructor = window.AudioContext || window.webkitAudioContext;
    if (!Constructor) {
      unavailable = true;
      return null;
    }
    try {
      ctx = new Constructor();
    } catch (error) {
      unavailable = true;
      ctx = null;
      return null;
    }
    var master = ctx.createGain();
    master.gain.value = 0.7;
    master.connect(ctx.destination);
    musicGain = ctx.createGain();
    musicGain.gain.value = 0.42;
    musicGain.connect(master);
    sfxGain = ctx.createGain();
    sfxGain.gain.value = 0.6;
    sfxGain.connect(master);
    return ctx;
  }

  /* resume() 可能因自动播放策略被拒绝：一律接住，只记录“被阻止”并刷新状态文案。 */
  function unlock() {
    if (!ctx) return Promise.resolve(false);
    if (ctx.state === "running") return Promise.resolve(true);
    if (typeof ctx.resume !== "function") return Promise.resolve(true);
    return ctx.resume().then(function () {
      blocked = ctx.state !== "running";
      refreshStatus();
      return !blocked;
    }).catch(function () {
      blocked = true;
      refreshStatus();
      return false;
    });
  }

  function statusText() {
    if (unavailable) return "当前浏览器不支持音频，游戏其余功能不受影响。";
    var parts = [];
    parts.push(settings.music ? (musicRunning ? "背景音乐播放中" : (blocked ? "背景音乐已开启，但浏览器暂时阻止了播放；与页面交互后会自动恢复" : "背景音乐已开启")) : "背景音乐关闭（默认）");
    parts.push(settings.sfx ? "短音效开启" : "短音效关闭（默认）");
    return parts.join(" · ") + "。音乐与音效均为本站原创合成，不加载任何外部音频。";
  }

  function refreshStatus() {
    var nodes = document.querySelectorAll("[data-audio-status]");
    for (var index = 0; index < nodes.length; index += 1) nodes[index].textContent = statusText();
  }

  function envelope(gainNode, start, peak, attack, hold, release) {
    var gain = gainNode.gain;
    gain.setValueAtTime(0.0001, start);
    gain.exponentialRampToValueAtTime(peak, start + attack);
    gain.setValueAtTime(peak, start + attack + hold);
    gain.exponentialRampToValueAtTime(0.0001, start + attack + hold + release);
  }

  function pad(frequency, start, duration) {
    var oscillator = ctx.createOscillator();
    var filter = ctx.createBiquadFilter();
    var gain = ctx.createGain();
    oscillator.type = "triangle";
    oscillator.frequency.value = frequency;
    filter.type = "lowpass";
    filter.frequency.value = 720;
    oscillator.connect(filter);
    filter.connect(gain);
    gain.connect(musicGain);
    envelope(gain, start, 0.16, duration * 0.35, duration * 0.3, duration * 0.4);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.1);
  }

  function pluck(frequency, start, loudness, destination, type) {
    var oscillator = ctx.createOscillator();
    var gain = ctx.createGain();
    oscillator.type = type || "sine";
    oscillator.frequency.value = frequency;
    oscillator.connect(gain);
    gain.connect(destination);
    envelope(gain, start, loudness, 0.012, 0.08, 0.32);
    oscillator.start(start);
    oscillator.stop(start + 0.5);
  }

  function scheduleBar() {
    if (!ctx || !musicRunning) return;
    var start = ctx.currentTime + 0.08;
    var chord = CHORDS[Math.floor(barIndex / 2) % CHORDS.length];
    chord.forEach(function (frequency) { pad(frequency, start, BAR_SECONDS); });
    ARP.forEach(function (scaleIndex, noteIndex) {
      var octave = barIndex % 8 >= 4 && noteIndex % 2 === 1 ? 2 : 1;
      pluck(SCALE[scaleIndex] * octave, start + noteIndex * BEAT, 0.11, musicGain);
    });
    barIndex += 1;
    musicTimer = window.setTimeout(scheduleBar, (BAR_SECONDS - 0.12) * 1000);
  }

  function startMusic() {
    if (!settings.music) return;
    if (!createContext()) {
      refreshStatus();
      return;
    }
    unlock().then(function (ok) {
      if (!ok || !settings.music) {
        refreshStatus();
        return;
      }
      if (musicRunning) return;
      musicRunning = true;
      barIndex = 0;
      scheduleBar();
      refreshStatus();
    });
  }

  function stopMusic() {
    musicRunning = false;
    if (musicTimer) {
      window.clearTimeout(musicTimer);
      musicTimer = null;
    }
  }

  /* 页面隐藏：暂停音乐调度并挂起音频上下文，不在后台堆叠计时器；恢复可见时再续播（续播失败同样只记状态）。 */
  function onVisibility() {
    if (!ctx) return;
    if (document.hidden) {
      stopMusic();
      if (ctx.state === "running" && typeof ctx.suspend === "function") {
        var suspended = ctx.suspend();
        if (suspended && typeof suspended.catch === "function") suspended.catch(function () {});
      }
      return;
    }
    if (settings.music) startMusic();
    else if (ctx && settings.sfx) unlock();
  }

  function bindOnce() {
    if (gestureBound) return;
    gestureBound = true;
    /* 导入的档案可能已开启音频：本页第一次真实交互时补一次解锁，之后音效与音乐才能发声。
       若此刻玩家什么都没开，就重新待命，下一次开启时再登记手势；任一手势触发时两个监听一起撤下。 */
    var unlockOnce = function () {
      document.removeEventListener("pointerdown", unlockOnce, true);
      document.removeEventListener("keydown", unlockOnce, true);
      gestureBound = false;
      gestureHandlers = null;
      if (!settings.music && !settings.sfx) return;
      if (settings.music) startMusic();
      else if (createContext()) unlock();
    };
    gestureHandlers = unlockOnce;
    document.addEventListener("pointerdown", unlockOnce, { capture: true, once: true });
    document.addEventListener("keydown", unlockOnce, { capture: true, once: true });
  }

  /* 挂载与设置变化时只同步偏好：没有用户手势不尝试启动音频，自动播放限制因此根本不会触发。 */
  function configure(next) {
    settings.music = !!(next && next.music);
    settings.sfx = !!(next && next.sfx);
    if (settings.music || settings.sfx) bindOnce();
    if (!settings.music) stopMusic();
    refreshStatus();
  }

  /* 短音效：金币（两声上行）、成功（三音琶音）、失败（下行低音）；只在玩家开启音效且上下文可用时发声。 */
  function play(name) {
    if (!settings.sfx || unavailable) return;
    if (!ctx) {
      if (!createContext()) return;
      unlock();
    }
    if (ctx.state !== "running") {
      unlock();
      return;
    }
    var start = ctx.currentTime + 0.02;
    if (name === "coin") {
      pluck(880, start, 0.22, sfxGain, "square");
      pluck(1318.5, start + 0.09, 0.18, sfxGain, "square");
    } else if (name === "success") {
      [523.25, 659.25, 783.99].forEach(function (frequency, index) { pluck(frequency, start + index * 0.11, 0.2, sfxGain); });
    } else if (name === "fail") {
      pluck(196, start, 0.22, sfxGain, "sawtooth");
      pluck(146.83, start + 0.14, 0.2, sfxGain, "sawtooth");
    }
  }

  function stop() {
    stopMusic();
    if (gestureHandlers) {
      document.removeEventListener("pointerdown", gestureHandlers, true);
      document.removeEventListener("keydown", gestureHandlers, true);
      gestureHandlers = null;
    }
    if (ctx && typeof ctx.close === "function") {
      var closed = ctx.close();
      if (closed && typeof closed.catch === "function") closed.catch(function () {});
    }
    ctx = null;
    musicGain = null;
    sfxGain = null;
    musicRunning = false;
    blocked = false;
    /* 下一个游戏实例挂载时重新登记一次性解锁手势。 */
    gestureBound = false;
  }

  function install() {
    if (visibilityBound) document.removeEventListener("visibilitychange", visibilityBound);
    visibilityBound = onVisibility;
    document.addEventListener("visibilitychange", visibilityBound);
  }

  window.ZhiyuAudio = {
    install: install,
    configure: configure,
    startMusic: startMusic,
    play: play,
    stop: stop,
    refreshStatus: refreshStatus
  };
}());
