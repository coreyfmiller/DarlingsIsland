// Drive-mode sound, synthesized live with the Web Audio API (no recordings, so no licences).
//
// Truck: a V8 (firing frequency = rpm / 60 x 4) made from a sawtooth plus a half-frequency square
// for the burble, a little grit from a wave shaper, and a low-pass filter that opens with throttle.
// The rpm comes from a simple 6-speed automatic, so the note drops at each shift. Tyre noise rises
// with speed (rougher and louder off-road and on gravel), and wind with the square of speed.
// Boat: three outboard V8s, each slightly detuned so they beat against each other, with a gear
// whine on top; rpm follows the throttle more than the speed, like a planing hull. Water: hull slap
// and spray hiss with speed, and slow lapping at idle.
// Bumps: a short low-passed noise burst.
//
// API: start(kind) with kind "truck" or "boat", update({ speed, throttle, brake, surface, top }),
// bump(strength 0..1), stop(), setEnabled(on). The audio context is created on the first start()
// (a click, so browsers allow it).

export function makeSound() {
  let ac = null, master = null, noise = null, kind = null, parts = null, enabled = true;
  let rpm = 750, throttleS = 0;

  function init() {
    if (ac) return;
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain();
    master.gain.value = 0;
    const comp = ac.createDynamicsCompressor(); // keeps three engines plus water from clipping
    comp.threshold.value = -14; comp.ratio.value = 4;
    master.connect(comp).connect(ac.destination);
    // Two seconds of white noise, looped by every noise source.
    noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const set = (param, v, t = 0.08) => param.setTargetAtTime(v, ac.currentTime, t);
  const noiseSrc = () => { const s = ac.createBufferSource(); s.buffer = noise; s.loop = true; s.loopStart = Math.random(); s.start(); return s; };
  const filter = (type, f, q = 0.7) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const gain = (v = 0) => { const g = ac.createGain(); g.gain.value = v; return g; };
  const grit = () => {
    const w = ac.createWaveShaper(), n = 1024, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(2.2 * x); }
    w.curve = c;
    return w;
  };

  // One engine voice: sawtooth at the firing frequency + square at half, shaped and filtered.
  function engine(out, detune = 1) {
    const saw = ac.createOscillator(), sub = ac.createOscillator(), rough = noiseSrc();
    saw.type = "sawtooth"; sub.type = "square";
    const mix = gain(1), subG = gain(0.5), roughF = filter("bandpass", 120, 1.2), roughG = gain(0.25);
    saw.connect(mix); sub.connect(subG).connect(mix); rough.connect(roughF).connect(roughG).connect(mix);
    const shape = grit(), lp = filter("lowpass", 400, 1.4), vol = gain(0);
    mix.connect(shape).connect(lp).connect(vol).connect(out);
    saw.start(); sub.start();
    return {
      set(freq, open, level) {
        set(saw.frequency, freq * detune, 0.05); set(sub.frequency, (freq * detune) / 2, 0.05);
        set(roughF.frequency, freq * 2.2, 0.05);
        set(lp.frequency, open, 0.06); set(vol.gain, level, 0.06);
      },
      nodes: [saw, sub, rough],
    };
  }
  function noiseVoice(out, type, f, q) {
    const s = noiseSrc(), fl = filter(type, f, q), g = gain(0);
    s.connect(fl).connect(g).connect(out);
    return { f: fl, g, nodes: [s] };
  }

  function build(k) {
    const bus = gain(1);
    bus.connect(master);
    if (k === "boat") {
      const engines = [engine(bus, 1), engine(bus, 1.011), engine(bus, 0.989)];
      const whine = ac.createOscillator(); whine.type = "triangle";
      const whineG = gain(0); whine.connect(whineG).connect(bus); whine.start();
      const slap = noiseVoice(bus, "bandpass", 380, 0.9);
      const spray = noiseVoice(bus, "highpass", 2400, 0.5);
      const lap = noiseVoice(bus, "lowpass", 260, 0.8);
      const lfo = ac.createOscillator(), lfoG = gain(0.05); // slow swell on the lapping
      lfo.frequency.value = 0.45; lfo.connect(lfoG).connect(lap.g.gain); lfo.start();
      return { bus, engines, whine, whineG, slap, spray, lap, nodes: [whine, lfo, ...engines.flatMap((e) => e.nodes), ...slap.nodes, ...spray.nodes, ...lap.nodes] };
    }
    const eng = engine(bus, 1);
    const tyre = noiseVoice(bus, "lowpass", 700, 0.6);
    const wind = noiseVoice(bus, "bandpass", 900, 0.4);
    return { bus, engines: [eng], tyre, wind, nodes: [...eng.nodes, ...tyre.nodes, ...wind.nodes] };
  }
  function teardown(p) {
    if (!p) return;
    const t = ac.currentTime;
    p.bus.gain.setTargetAtTime(0, t, 0.15);
    setTimeout(() => { for (const n of p.nodes) { try { n.stop(); } catch { /* already stopped */ } } p.bus.disconnect(); }, 900);
  }

  // Simple 6-speed automatic for the truck: upper speed of each gear (km/h).
  const GEARS = [0, 22, 42, 65, 90, 120, 200];
  function truckRpm(kmh, throttle) {
    if (kmh < 3) return 750 + throttle * 1400;               // idling or pulling away
    const g = Math.max(1, GEARS.findIndex((x) => kmh < x)), lo = GEARS[g - 1], hi = GEARS[g];
    const f = (kmh - lo) / (hi - lo);
    return 1100 + f * (throttle > 0.1 ? 2900 : 1700) + throttle * 300;
  }

  return {
    start(k) {
      init();
      ac.resume?.();
      if (kind === k && parts) return;
      teardown(parts);
      kind = k; parts = build(k);
      rpm = 750; throttleS = 0;
      set(master.gain, enabled ? 0.55 : 0, 0.3);
    },
    stop() {
      if (!ac) return;
      set(master.gain, 0, 0.2);
      const p = parts; parts = null; kind = null;
      setTimeout(() => teardown(p), 600);
    },
    setEnabled(on) { enabled = on; if (ac && parts) set(master.gain, on ? 0.55 : 0, 0.15); },
    update({ speed, throttle = 0, brake = 0, surface = "", top = 30 }) {
      if (!parts) return;
      const kmh = Math.abs(speed) * 3.6;
      throttleS += (Math.max(throttle, speed < -0.3 ? brake : 0) - throttleS) * 0.12;
      if (kind === "boat") {
        // rpm follows the throttle (the props load the engines), plus a little with speed.
        const target = 650 + 4900 * (0.65 * throttleS + 0.35 * Math.min(1, kmh / (top * 3.6)));
        rpm += (target - rpm) * 0.08;
        const f = (rpm / 60) * 4;
        for (const e of parts.engines) e.set(f, 180 + throttleS * 1400 + rpm * 0.12, 0.11 + throttleS * 0.13);
        set(parts.whine.frequency, f * 3.1, 0.05);
        set(parts.whineG.gain, 0.012 * throttleS + 0.004);
        const v = Math.min(1, kmh / 70);
        set(parts.slap.g.gain, 0.05 + 0.32 * v); set(parts.slap.f.frequency, 300 + 500 * v);
        set(parts.spray.g.gain, 0.2 * v ** 1.5);
        set(parts.lap.g.gain, 0.12 * (1 - v));
      } else {
        const target = truckRpm(kmh, throttleS);
        rpm += (target - rpm) * (target < rpm - 600 ? 0.25 : 0.1); // shifts up quickly
        const f = (rpm / 60) * 4;
        parts.engines[0].set(f, 220 + throttleS * 1600 + rpm * 0.15, 0.16 + throttleS * 0.2);
        const rough = /Off-road|Gravel|Shallow/.test(surface), v = Math.min(1, kmh / 100);
        set(parts.tyre.g.gain, (rough ? 0.22 : 0.1) * Math.min(1, kmh / 25));
        set(parts.tyre.f.frequency, rough ? 1400 : 650 + 500 * v);
        set(parts.wind.g.gain, 0.16 * v * v);
        set(parts.wind.f.frequency, 600 + 900 * v);
      }
    },
    bump(strength = 1) {
      if (!ac || !parts || !enabled) return;
      const s = noiseSrc(), lp = filter("lowpass", kind === "boat" ? 400 : 220, 1), g = gain(0);
      s.connect(lp).connect(g).connect(master);
      const t = ac.currentTime, a = 0.6 * Math.min(1, strength);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      s.stop(t + 0.4);
    },
    get state() { return { running: !!parts, kind, rpm: Math.round(rpm), context: ac?.state ?? "none", enabled }; },
  };
}
