"""T35 · 轻快环境乐：100 bpm、D 大调五声的生成式垫底与友好性格的地区音层。

接缝（工单已约定）：只通过 window.PyQuestAudio 的公开接口与平台侧（Web Audio 原型）
的观察断言，不碰模块内部。两套观察面：

1. 真实页面——与 test_07 相同的 add_init_script 包装：数 AudioContext 与声源的创建，
   首次手势后 ~2 s 内旋律声部的每个振荡器频率都落在 D 大调五声音阶上；
2. 离线渲染台——把 window.AudioContext 换成 OfflineAudioContext 的替身，用 suspend / resume
   检查点手动推动模块自己的调度器，整段 8 小节循环可确定性地渲染成 PCM：做节拍 / 和声 /
   分轨电平 / 频谱质心的断言，并产出 WAV 预览。不依赖 headless 的自动播放策略。
"""

from __future__ import annotations

import base64
import io
import math
import statistics
import wave
from pathlib import Path

import pytest
from playwright.sync_api import Page

from test_07_audio import open_game  # type: ignore[import-not-found]  # tests/pyquest 是 conftest 所在目录


pytestmark = pytest.mark.pyquest

SFX_NAMES = ["click", "open", "close", "correct", "wrong", "coin", "star", "unlock", "achievement", "tick", "error"]
REGION_KEYS = ["camp", "town", "capital", "harbor", "fortress", "tower", "lair", "arch"]
BAR_SECONDS = 4 * 60 / 100  # 4/4、100 bpm：一小节 2.4 s
EIGHTH_SECONDS = 60 / 100 / 2  # 八分音符 0.3 s

# 十二平均律常量（A4 = 440），独立于模块：D 大调五声，以及 I–vi–IV–V（D / Bm / G / A）用到的 D 大调音级
PENTATONIC = {"D": 146.832, "E": 164.814, "F#": 184.997, "A": 220.000, "B": 246.942}
D_MAJOR = PENTATONIC | {"C#": 138.591, "G": 195.998}
# 混音电平（规格）：旋律 0 dB 为参考，低音 −6 dB、和声 −8 dB、地区层 −10 dB、打击 −12 dB
LEVELS = {"melody": 1.0, "bass": 10 ** (-6 / 20), "pad": 10 ** (-8 / 20), "region": 10 ** (-10 / 20), "perc": 10 ** (-12 / 20)}
ROOT = Path(__file__).resolve().parents[2]
NOTES_MUSIC_DIR = Path(r"D:\workspace\pyquest-notes\checkpoints\music")  # 实现者笔记目录（仓库外）；CI 上不存在则只写 test-results

# 平台侧探针：包装 Web Audio 原型，记录每个声源的启动时间与频率自动化、节点间的 connect 边、
# AudioParam 的全部自动化、以及模块生成的噪声缓冲。测试据此把声源归属到混音总线（按总线增益识别），
# 并区分「可闻声源」与「只接到 AudioParam 的调制 LFO」。
PROBE = r"""
(() => {
  const P = (window.__pqProbe = { contexts: [], count: 0, nodes: [], edges: [], modEdges: [], buffers: [] });
  const ids = new WeakMap();
  const params = new WeakMap(); // AudioParam → [[method, value, time], …]
  const kindOf = (n) =>
    n instanceof AudioDestinationNode ? "dest"
    : n instanceof OscillatorNode ? "osc"
    : n instanceof AudioBufferSourceNode ? "src"
    : n instanceof GainNode ? "gain"
    : n instanceof BiquadFilterNode ? "filter"
    : n instanceof DynamicsCompressorNode ? "comp"
    : "other";
  const idOf = (node) => {
    let id = ids.get(node);
    if (id === undefined) {
      id = P.nodes.length;
      ids.set(node, id);
      P.nodes.push({ id, kind: kindOf(node), node });
    }
    return id;
  };
  const eventsOf = (param) => {
    let list = params.get(param);
    if (!list) { list = []; params.set(param, list); }
    return list;
  };
  P.register = (ctx) => { P.contexts.push(ctx); idOf(ctx.destination); };
  const moduleBuffers = new WeakSet(); // 只统计模块经 createBuffer 生成的噪声缓冲，不含渲染结果
  for (const name of ["AudioContext", "webkitAudioContext"]) {
    const Native = window[name];
    if (!Native) continue;
    window[name] = class extends Native {
      constructor(...args) { super(...args); P.register(this); }
    };
  }
  for (const C of [window.AudioContext, window.webkitAudioContext, window.OfflineAudioContext, window.webkitOfflineAudioContext]) {
    if (!C) continue;
    for (const method of ["createOscillator", "createBufferSource", "createGain", "createBiquadFilter", "createDynamicsCompressor", "createBuffer"]) {
      const original = C.prototype[method];
      C.prototype[method] = function (...args) {
        const node = original.apply(this, args);
        if (method === "createOscillator" || method === "createBufferSource") P.count += 1;
        else if (method === "createBuffer") moduleBuffers.add(node);
        idOf(node);
        return node;
      };
    }
  }
  const AP = AudioParam.prototype;
  for (const method of ["setValueAtTime", "linearRampToValueAtTime", "exponentialRampToValueAtTime", "setTargetAtTime", "setValueCurveAtTime"]) {
    const original = AP[method];
    AP[method] = function (value, time, ...rest) {
      eventsOf(this).push([method, value, time]);
      return original.call(this, value, time, ...rest);
    };
  }
  const valueDesc = Object.getOwnPropertyDescriptor(AP, "value");
  Object.defineProperty(AP, "value", {
    configurable: true,
    enumerable: valueDesc.enumerable,
    get() { return valueDesc.get.call(this); },
    set(v) { eventsOf(this).push(["value", v, null]); return valueDesc.set.call(this, v); },
  });
  const when = (t) => (t === undefined ? 0 : t);
  const OS = OscillatorNode.prototype;
  const oscStart = OS.start, oscStop = OS.stop;
  OS.start = function (t) {
    const r = P.nodes[idOf(this)];
    r.started = when(t);
    r.type = this.type;
    r.detune = this.detune.value;
    r.freqEvents = (params.get(this.frequency) || []).slice();
    r.detuneEvents = (params.get(this.detune) || []).slice();
    return oscStart.call(this, t);
  };
  OS.stop = function (t) { P.nodes[idOf(this)].stopped = when(t); return oscStop.call(this, t); };
  const BS = AudioBufferSourceNode.prototype;
  const srcStart = BS.start, srcStop = BS.stop;
  BS.start = function (t, ...rest) {
    const r = P.nodes[idOf(this)];
    r.started = when(t);
    r.offset = rest[0] === undefined ? null : rest[0];
    r.loop = this.loop;
    return srcStart.call(this, t, ...rest);
  };
  BS.stop = function (t) { P.nodes[idOf(this)].stopped = when(t); return srcStop.call(this, t); };
  const AB = AudioBuffer.prototype;
  const getChannelData = AB.getChannelData;
  AB.getChannelData = function (i) {
    const data = getChannelData.call(this, i);
    if (moduleBuffers.has(this)) P.buffers.push(data);
    return data;
  };
  const AN = AudioNode.prototype;
  const connect = AN.connect;
  AN.connect = function (destination, ...rest) {
    const from = idOf(this);
    if (destination instanceof AudioParam) P.modEdges.push([from, destination]);
    else P.edges.push([from, idOf(destination)]);
    return connect.call(this, destination, ...rest);
  };

  const BUS_LEVELS = [1, 0.7, 0.6, 0.5011872336272722, 0.3981071705534972, 0.31622776601683794, 0.251188643150958];
  // 「静态增益」= 只被 .value 赋值过（没有任何自动化）；总线都是静态增益，音符包络不是
  const staticGain = (rec) => {
    const events = params.get(rec.node.gain);
    if (!events || events.length === 0) return rec.node.gain.value;
    return events.every((e) => e[0] === "value") ? events[events.length - 1][1] : null;
  };
  const isBus = (rec) => rec.kind === "gain" && BUS_LEVELS.some((l) => Math.abs(staticGain(rec) - l) < 1e-3 * l);
  const describe = (rec) => {
    if (rec.kind === "filter") return { kind: "filter", type: rec.node.type, freq: rec.node.frequency.value, q: rec.node.Q.value };
    if (rec.kind === "gain") {
      const values = (params.get(rec.node.gain) || []).map((e) => e[1]).filter((v) => typeof v === "number");
      return { kind: "gain", static: staticGain(rec), peak: values.length ? Math.max(...values) : rec.node.gain.value };
    }
    return { kind: rec.kind };
  };
  P.snapshot = function () {
    const adj = new Map();
    for (const [a, b] of P.edges) {
      if (!adj.has(a)) adj.set(a, []);
      adj.get(a).push(b);
    }
    // 向上走到 destination：可闻 = 能到达输出；沿途收集全部静态增益（即经过的混音总线）
    const walk = (start) => {
      const seen = new Set([start]);
      const stack = [start];
      const gains = [];
      let audible = false;
      while (stack.length) {
        const rec = P.nodes[stack.pop()];
        if (!rec) continue;
        if (rec.kind === "dest") { audible = true; continue; }
        if (rec.kind === "gain") {
          const g = staticGain(rec);
          if (g !== null && !gains.includes(g)) gains.push(g);
        }
        for (const next of adj.get(rec.id) || []) {
          if (!seen.has(next)) { seen.add(next); stack.push(next); }
        }
      }
      return { audible, gains };
    };
    // 声源到总线之间的处理链（滤波器参数、增益峰值）
    const chain = (start) => {
      const out = [];
      let id = start;
      for (let guard = 0; guard < 32; guard++) {
        const nexts = adj.get(id) || [];
        if (nexts.length !== 1) break;
        const rec = P.nodes[nexts[0]];
        if (!rec || rec.kind === "dest") break;
        out.push(describe(rec));
        if (isBus(rec)) break;
        id = rec.id;
      }
      return out;
    };
    return P.nodes.filter((r) => r.kind === "osc" || r.kind === "src").map((r) => {
      const w = walk(r.id);
      const out = { kind: r.kind, startAt: r.started, stopAt: r.stopped, audible: w.audible, gains: w.gains, chain: chain(r.id) };
      if (r.kind === "osc") {
        out.type = r.type;
        out.detune = r.detune;
        out.freqEvents = r.freqEvents || [];
        out.detuneEvents = r.detuneEvents || [];
      } else {
        out.loop = r.loop;
        out.offset = r.offset;
      }
      return out;
    });
  };
  // 噪声缓冲的统计：lag-1 自相关 ≈ 0 为白噪声，≈ 1 为布朗噪声
  P.buffersInfo = function () {
    return P.buffers.map((d) => {
      let s1 = 0, s2 = 0;
      for (let i = 1; i < d.length; i++) { s1 += d[i] * d[i - 1]; s2 += d[i] * d[i]; }
      return { length: d.length, lag1: s2 ? s1 / s2 : 0, rms: Math.sqrt(s2 / Math.max(1, d.length - 1)) };
    });
  };
  P.busGains = function () {
    const out = {};
    for (const rec of P.nodes) {
      if (rec.kind !== "gain") continue;
      const g = staticGain(rec);
      if (g !== null && BUS_LEVELS.includes(g)) (out[g] = out[g] || []).push(rec.node);
    }
    return out;
  };
})();
"""

# 离线渲染台：AudioContext 替身 = 一个 OfflineAudioContext；模块的 setInterval 变成手动泵，
# 渲染每到 step 秒挂起一次、跑一遍调度器再继续（提前量 0.3 s > step 0.1 s，事件都在发生前排好）。
OFFLINE_RENDER = """
async ({ seconds, region, solo, wantWav, step }) => {
  const P = window.__pqProbe;
  const Offline = window.OfflineAudioContext;
  const rate = 44100;
  const ctx = new Offline(1, Math.ceil(rate * seconds), rate);
  P.register(ctx);
  // 模块会在未暂停 / 销毁时调用无参 resume / suspend / close——离线上下文只认 suspend(time)，这里中立化
  ctx.resume = () => Promise.resolve();
  ctx.suspend = () => Promise.resolve();
  ctx.close = () => Promise.resolve();
  const realSuspend = Offline.prototype.suspend.bind(ctx);
  const realResume = Offline.prototype.resume.bind(ctx);
  window.AudioContext = window.webkitAudioContext = function () { return ctx; };
  const pumps = new Map();
  let timerId = 0;
  const nativeSetInterval = window.setInterval, nativeClearInterval = window.clearInterval;
  window.setInterval = (fn) => { pumps.set(++timerId, fn); return timerId; };
  window.clearInterval = (id) => { pumps.delete(id); };
  const run = () => { for (const fn of pumps.values()) fn(); };
  const A = window.PyQuestAudio;
  try {
    A.init();
    if (region) A.setAmbient(region);
    if (solo) {
      // 分轨独奏：只静音四条乐器总线与地区总线，不碰 musicBus(0.7) / master(0.6)
      const instruments = [1, 0.5011872336272722, 0.3981071705534972, 0.251188643150958, 0.31622776601683794];
      for (const [level, nodes] of Object.entries(P.busGains())) {
        if (instruments.includes(Number(level)) && !solo.some((s) => Math.abs(s - Number(level)) < 1e-9)) {
          nodes.forEach((n) => { n.gain.value = 0; });
        }
      }
    }
    run();
    for (let t = step; t < seconds - 1e-6; t += step) {
      realSuspend(t).then(() => { run(); realResume(); });
    }
    const rendered = await Promise.race([
      ctx.startRendering(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("offline render timed out")), 90000)),
    ]);
    const data = rendered.getChannelData(0);
    return { wav: wantWav ? wavBase64(data, rate) : null, stats: spectralStats(data, rate), sources: P.snapshot(), buffers: P.buffersInfo() };
  } finally {
    A.destroy();
    window.setInterval = nativeSetInterval;
    window.clearInterval = nativeClearInterval;
  }
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len / 2;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let j = 0; j < half; j++) {
          const ur = re[i + j], ui = im[i + j];
          const xr = re[i + j + half], xi = im[i + j + half];
          const vr = xr * cr - xi * ci, vi = xr * ci + xi * cr;
          re[i + j] = ur + vr; im[i + j] = ui + vi;
          re[i + j + half] = ur - vr; im[i + j + half] = ui - vi;
          const ncr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = ncr;
        }
      }
    }
  }
  function spectralStats(data, rate) {
    const N = 2048, centroids = [];
    let peak = 0, sumSq = 0;
    for (let offset = 0; offset + N <= data.length; offset += N) {
      const re = new Float64Array(N), im = new Float64Array(N);
      let energy = 0;
      for (let i = 0; i < N; i++) {
        const v = data[offset + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
        re[i] = v;
        energy += v * v;
      }
      if (energy / N < 1e-6) continue;
      fft(re, im);
      let num = 0, den = 0;
      for (let k = 1; k < N / 2; k++) {
        const p = re[k] * re[k] + im[k] * im[k];
        num += p * ((k * rate) / N);
        den += p;
      }
      centroids.push(num / den);
    }
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
      sumSq += data[i] * data[i];
    }
    return { centroids, peak, rms: Math.sqrt(sumSq / data.length) };
  }
  function wavBase64(data, rate) {
    const n = data.length, buffer = new ArrayBuffer(44 + n * 2), view = new DataView(buffer);
    const text = (offset, s) => { for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)); };
    text(0, "RIFF"); view.setUint32(4, 36 + n * 2, true); text(8, "WAVE");
    text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, "data"); view.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const s = Math.max(-1, Math.min(1, data[i]));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }
}
"""


@pytest.fixture
def offline(page, pyquest_server):
    """空白同源页 + 探针 + 构建产物里的 audio.js（绕开加载器与游戏外壳）；返回离线渲染函数。"""
    page.add_init_script(PROBE)
    page.route("**/audio-lab.html", lambda route: route.fulfill(status=200, content_type="text/html", body="<!doctype html><meta charset='utf-8'><title>audio lab</title>"))
    page.goto(f"{pyquest_server}audio-lab.html")
    page.evaluate("window.PyQuestCore = { hooks: { after: function () { return function () {}; } } };")
    page.add_script_tag(url=f"{pyquest_server}javascripts/pyquest/audio.js")
    page.wait_for_function("window.PyQuestAudio !== undefined")
    errors: list[str] = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def render(seconds: float, region: str | None = None, solo: list[float] | None = None, want_wav: bool = False) -> dict:
        result = page.evaluate(OFFLINE_RENDER, {"seconds": seconds, "region": region, "solo": solo, "wantWav": want_wav, "step": 0.1})
        assert not errors, errors
        return result

    yield render
    assert not errors, errors


def audio(page: Page, expression: str):
    return page.evaluate(f"window.PyQuestAudio.{expression}")


# ---------- 分析工具（期望值来自规格与乐理常量，不来自模块） ----------


def cents_off(freq: float, classes: dict[str, float]) -> float:
    """频率到最近音级（任意八度）的偏差，单位音分；±1% ≈ ±17 音分。"""
    return min(
        (1200 * math.log2(freq / (base * 2 ** round(math.log2(freq / base)))) for base in classes.values()),
        key=abs,
    )


def bus_of(source: dict) -> str:
    """声源归属：沿音频图向上收集静态增益，第一个命中的总线电平即归属；接不到输出的是调制 LFO。"""
    if not source["audible"]:
        return "modulator"
    gains = source["gains"]
    for name in ("region", "perc", "pad", "bass"):
        if any(abs(g - LEVELS[name]) <= 0.01 * LEVELS[name] for g in gains):
            return name
    if any(abs(g - 1.0) < 1e-6 for g in gains):
        # 旋律总线与音效总线都是 0 dB：旋律在 musicBus(−3 dB) 之下，音效直挂 master
        return "melody" if any(abs(g - 0.7) < 1e-6 for g in gains) else "sfx"
    return "other"


def freqs_of(source: dict) -> list[float]:
    """振荡器频率自动化里出现过的全部频率（Hz）。"""
    return [event[1] for event in source.get("freqEvents", []) if isinstance(event[1], (int, float))]


def is_kick(source: dict) -> bool:
    """底鼓下滑：正弦，在 0.2 s 内指数下滑到 70 Hz 以下并在 0.4 s 内停止。"""
    if source.get("type") != "sine":
        return False
    return any(
        event[0] == "exponentialRampToValueAtTime" and event[1] < 70 and event[2] is not None and event[2] - source["startAt"] <= 0.2
        for event in source["freqEvents"]
    ) and source["stopAt"] is not None and source["stopAt"] - source["startAt"] <= 0.4


def oscillators(sources: list[dict], bus: str) -> list[dict]:
    return [s for s in sources if s["kind"] == "osc" and bus_of(s) == bus]


def assert_pentatonic_melody_and_no_drones(sources: list[dict], minimum_melodic: int, note: str = "") -> list[dict]:
    melody = oscillators(sources, "melody")
    assert len(melody) >= minimum_melodic, f"旋律声部只建了 {len(melody)} 个振荡器{note}"
    pitched = [s for s in sources if s["kind"] == "osc" and s["audible"]]
    assert all(freqs_of(s) for s in pitched), "可闻振荡器必须显式设置频率"
    worst = max(((f, cents_off(f, PENTATONIC)) for s in melody for f in freqs_of(s)), key=lambda x: abs(x[1]))
    assert abs(worst[1]) <= 17, f"旋律音 {worst[0]:.2f} Hz 偏离 D 大调五声音阶 {worst[1]:.1f} 音分{note}"
    drones = [s for s in pitched if not is_kick(s) and min(freqs_of(s)) < 70]
    assert not drones, f"70 Hz 以下的嗡鸣（只允许底鼓下滑）：{[(round(min(freqs_of(s)), 1), s['type']) for s in drones]}{note}"
    return melody


def filters_of(source: dict, kind: str) -> list[dict]:
    return [node for node in source["chain"] if node["kind"] == "filter" and node["type"] == kind]


def has_event_at(times: list[float], expected: float, tolerance: float = 0.006) -> bool:
    return any(abs(t - expected) <= tolerance for t in times)


# ---------- 真实页面 ----------


def test_public_contract_tempo_reference_and_names_unchanged(pyquest_page: Page, pyquest_url: str) -> None:
    """PyQuestAudio.tempo 是节拍参考 100；music / sfx 仍是布尔开关；SFX_NAMES 与 REGION_KEYS 契约不变。"""
    open_game(pyquest_page, pyquest_url)
    assert audio(pyquest_page, "tempo") == 100
    assert isinstance(audio(pyquest_page, "music"), bool) and isinstance(audio(pyquest_page, "sfx"), bool)
    assert audio(pyquest_page, "SFX_NAMES") == SFX_NAMES
    assert audio(pyquest_page, "REGION_KEYS") == REGION_KEYS


def test_live_bed_is_d_major_pentatonic_without_drones(pyquest_page: Page, pyquest_url: str) -> None:
    """首次手势后垫底按节拍建声源：~2 s 内旋律声部的每个频率都在 D 大调五声上（±1%），没有 70 Hz 以下的嗡鸣。"""
    pyquest_page.add_init_script(PROBE)
    open_game(pyquest_page, pyquest_url)
    assert pyquest_page.evaluate("window.__pqProbe.count") == 0, "首次手势前不得创建任何声源"
    pyquest_page.get_by_role("button", name="开始游戏", exact=True).click()
    pyquest_page.wait_for_function("window.PyQuestAudio.started === true")
    pyquest_page.wait_for_timeout(2500)  # 让调度器跑过 ~2 s 的音符事件
    sources = pyquest_page.evaluate("window.__pqProbe.snapshot()")
    context_time = pyquest_page.evaluate("window.__pqProbe.contexts[0].currentTime")
    assert_pentatonic_melody_and_no_drones(sources, minimum_melodic=2, note=f"（context.currentTime={context_time:.2f}）")


# ---------- 离线渲染：整段循环 ----------


def test_full_loop_is_d_major_with_the_spec_groove(offline) -> None:
    """整段 8 小节循环：旋律全在五声音阶上，和声 ±4 音分失谐、低音 / 和声在 D 大调上，
    沙锤八分音符、底鼓与低音 1·3 拍、木鱼 2·4 拍、和弦每小节一换；噪声缓冲全是白噪声。"""
    rendered = offline(seconds=8 * BAR_SECONDS + 1.0)
    sources = rendered["sources"]
    melody = assert_pentatonic_melody_and_no_drones(sources, minimum_melodic=20)
    # 四句（2 小节一句）：拨弦 / 长笛交替——拨弦带 0.3 的二次谐波，长笛是三角波带 5 Hz 颤音
    assert any(s["type"] == "sine" for s in melody) and any(s["type"] == "triangle" for s in melody), "旋律应有拨弦（正弦）与长笛（三角波）两种音色"

    pad = oscillators(sources, "pad")
    assert len(pad) >= 6 * 8, "每小节至少 6 个和声声部"
    assert all(3.5 <= abs(s["detune"]) <= 4.5 for s in pad), "和声声部应 ±4 音分失谐"
    assert all(abs(cents_off(f, D_MAJOR)) <= 17 for s in pad for f in freqs_of(s)), "和弦音须在 D 大调上"
    assert all(any(node["kind"] == "filter" and node["type"] == "lowpass" and 1100 <= node["freq"] <= 1300 for node in s["chain"]) for s in pad), "和声须过低通 ~1.2 kHz"

    bass = oscillators(sources, "bass")
    assert bass and all(s["type"] == "sine" for s in bass)
    assert all(70 <= f and abs(cents_off(f, D_MAJOR)) <= 17 for s in bass for f in freqs_of(s)), "低音是 70 Hz 以上 D 大调上的正弦根音"

    perc = [s for s in sources if bus_of(s) == "perc"]
    shaker = [s for s in perc if s["kind"] == "src"]
    assert shaker and all(any(5000 <= node["freq"] <= 7000 for node in filters_of(s, "bandpass")) for s in shaker), "沙锤：带通 ~6 kHz 的白噪声"
    kicks = sorted(s["startAt"] for s in perc if s["kind"] == "osc" and is_kick(s))
    assert kicks, "缺少底鼓下滑"
    blocks = sorted(s["startAt"] for s in perc if s["kind"] == "osc" and s["type"] == "triangle" and any(770 <= f <= 830 for f in freqs_of(s)))
    assert blocks, "缺少 ~800 Hz 的木鱼"

    # 以第一个和弦（小节起点）对拍：100 bpm → 八分 0.3 s、拍 0.6 s、小节 2.4 s
    bar0 = min(s["startAt"] for s in pad)
    bars = sorted({round(s["startAt"] - bar0, 3) for s in pad})
    assert all(abs(b - i * BAR_SECONDS) <= 0.01 for i, b in enumerate(bars)), f"和弦应每小节一换：{bars}"
    eighth_times = sorted({round(t - bar0, 3) for t in (s["startAt"] for s in shaker)})
    assert len(eighth_times) >= 16 and all(abs(t - i * EIGHTH_SECONDS) <= 0.01 for i, t in enumerate(eighth_times[:16])), f"沙锤应走八分音符：{eighth_times[:16]}"
    for bar in bars[:-1]:
        assert has_event_at(kicks, bar0 + bar) and has_event_at(kicks, bar0 + bar + 1.2), "底鼓在第 1、3 拍"
        assert has_event_at(blocks, bar0 + bar + 0.6) and has_event_at(blocks, bar0 + bar + 1.8), "木鱼在第 2、4 拍"
    bass_times = [s["startAt"] for s in bass]
    for bar in bars[:-1]:
        assert has_event_at(bass_times, bar0 + bar) and has_event_at(bass_times, bar0 + bar + 1.2), "低音在第 1、3 拍"

    buffers = rendered["buffers"]
    assert buffers and all(abs(b["lag1"]) < 0.05 and 0.5 < b["rms"] < 0.65 for b in buffers), f"噪声缓冲应全为白噪声（无布朗噪声）：{buffers}"


def test_melody_is_the_loudest_stem_and_the_mix_is_bright(offline) -> None:
    """分轨渲染：旋律是最突出的声部；整体混音的频谱质心落在明亮频带且不削波。"""
    stems = {name: offline(seconds=8, solo=[LEVELS[name]])["stats"] for name in ("melody", "pad", "bass", "perc")}
    rms_db = {name: 20 * math.log10(stats["rms"]) for name, stats in stems.items()}
    assert rms_db["melody"] > rms_db["bass"] + 1 and rms_db["melody"] > rms_db["pad"] + 1 and rms_db["melody"] > rms_db["perc"] + 1, rms_db
    full = offline(seconds=8)["stats"]
    median = statistics.median(full["centroids"])
    assert 400 <= median <= 2500, f"频谱质心中位数 {median:.0f} Hz 不在明亮频带"
    assert full["peak"] < 0.99, f"削波：峰值 {full['peak']:.3f}"
    assert full["rms"] > 0.02, "混音不应近乎静音"


# ---------- 离线渲染：地区音层 ----------


@pytest.mark.parametrize("region", REGION_KEYS)
def test_region_layer_stays_friendly(offline, region: str) -> None:
    """每个地区层都在地区总线（−10 dB）上合成可闻声源、没有嗡鸣；龙巢无 200 Hz 以下的隆隆、塔与凯旋门用 1:2:3 谐和铃音、凯旋门另垫高八度和声。"""
    rendered = offline(seconds=3.2, region=region)
    mine = [s for s in rendered["sources"] if bus_of(s) == "region"]
    assert mine, f"{region} 层没有在地区总线上合成任何可闻声源"
    assert_pentatonic_melody_and_no_drones(rendered["sources"], minimum_melodic=1, note=f"（地区 {region}）")
    audible_osc = [s for s in mine if s["kind"] == "osc" and s["audible"]]
    noise = [s for s in mine if s["kind"] == "src" and s["audible"]]
    assert all(LEVELS["region"] in [g for g in s["gains"] if abs(g - LEVELS["region"]) < 1e-6] for s in mine)

    def chime_groups() -> list[list[float]]:
        groups: dict[float, list[float]] = {}
        for s in audible_osc:
            groups.setdefault(round(s["startAt"], 3), []).append(freqs_of(s)[0])
        return [sorted(f) for f in groups.values() if len(f) == 3]

    if region in ("camp", "town", "capital"):
        birds = [s for s in audible_osc if min(freqs_of(s)) >= 2000]
        assert birds, f"{region}：应有明亮的鸟鸣"
        assert any(s["loop"] for s in noise), f"{region}：应有持续的微风"
    elif region == "harbor":
        assert any(s["loop"] and filters_of(s, "lowpass") for s in noise), "港口：应有循环的白噪声浪"
        gulls = [s for s in audible_osc if 900 <= freqs_of(s)[0] <= 2000]
        assert gulls, "港口：进入后应有海鸥叫"
    elif region == "fortress":
        assert noise and not audible_osc, "要塞：只有轻风，没有任何振荡器声源"
    elif region in ("tower", "arch"):
        groups = chime_groups()
        assert groups, f"{region}：应有三件一组的铃音"
        assert all(abs(f[1] / f[0] - 2) <= 0.015 and abs(f[2] / f[0] - 3) <= 0.015 for f in groups), f"铃音泛音应为 1:2:3：{groups}"
        assert all(abs(cents_off(f[0], PENTATONIC)) <= 17 for f in groups), "铃音基音须在五声音阶上"
        if region == "arch":
            lift = [s for s in audible_osc if s["stopAt"] is None or s["stopAt"] - s["startAt"] >= 2.5]
            assert len(lift) >= 6 and all(min(freqs_of(s)) >= 293 for s in lift), "凯旋门：应垫着高八度的持续和声"
    elif region == "lair":
        assert noise, "龙巢：应有炭火噼啪的噪声颗粒"
        for s in noise:
            assert filters_of(s, "bandpass") or filters_of(s, "highpass"), "龙巢噪声须过高通 / 带通"
            assert all(node["freq"] >= 200 for node in s["chain"] if node["kind"] == "filter" and node["type"] in ("bandpass", "highpass"))
            assert all(node["freq"] >= 200 for node in filters_of(s, "lowpass")), "龙巢噪声不得有 200 Hz 以下的低通（隆隆声）"
        assert all(min(freqs_of(s)) >= 200 for s in audible_osc), "龙巢的马林巴脉冲应在主音 D4 以上"
        pulses = [s for s in audible_osc if any(abs(cents_off(f, {"D": 146.832})) <= 17 for f in freqs_of(s))]
        assert pulses, "龙巢：应有主音上的马林巴脉冲"


# ---------- 交付物：WAV 预览 ----------


def test_previews_rendered_to_wav(offline) -> None:
    """20 s 的垫底预览与垫底 + 港口层预览：44.1 kHz 单声道 16 位 PCM，有声不削波；写到实现者笔记的 checkpoints/music（存在时）与 test-results/music。"""
    targets = [ROOT / "test-results" / "music"]
    if NOTES_MUSIC_DIR.parents[1].exists():
        targets.append(NOTES_MUSIC_DIR)
    for target in targets:
        target.mkdir(parents=True, exist_ok=True)
    for name, region in (("bed-20s", None), ("bed-harbor-20s", "harbor")):
        rendered = offline(seconds=20.0, region=region, want_wav=True)
        pcm = base64.b64decode(rendered["wav"])
        with wave.open(io.BytesIO(pcm)) as wav_file:
            assert (wav_file.getnchannels(), wav_file.getsampwidth(), wav_file.getframerate()) == (1, 2, 44100)
            assert wav_file.getnframes() == 20 * 44100
        assert 0.02 < rendered["stats"]["rms"] and rendered["stats"]["peak"] < 0.99, rendered["stats"]["peak"]
        for target in targets:
            (target / f"{name}.wav").write_bytes(pcm)
