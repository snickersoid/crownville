/*  Snd — ретро-синтезатор на Web Audio API, без внешних файлов. */
(function (global) {
  'use strict';

  const LANE_HZ = [1047, 880, 1319, 784]; // верх-лево, низ-лево, верх-право, низ-право

  const Snd = {
    ctx: null,
    out: null,
    enabled: true,

    /** Вызывать из обработчика жеста — браузеры не дают звук без касания. */
    unlock() {
      try {
        if (!this.ctx) {
          const AC = global.AudioContext || global.webkitAudioContext;
          if (!AC) return;
          this.ctx = new AC();
          const comp = this.ctx.createDynamicsCompressor();
          this.out = this.ctx.createGain();
          this.out.gain.value = 0.2;
          this.out.connect(comp);
          comp.connect(this.ctx.destination);
        }
        if (this.ctx.state === 'suspended') this.ctx.resume();
      } catch (e) { /* без звука — тоже игра */ }
    },

    _ready(force) {
      return (this.enabled || force) && this.ctx && this.ctx.state === 'running';
    },

    tone(freq, dur, o = {}) {
      if (!this._ready(o.force)) return;
      const c = this.ctx;
      const t0 = c.currentTime + (o.at || 0);
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = o.type || 'square';
      osc.frequency.setValueAtTime(freq, t0);
      if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + dur);
      const v = o.vol == null ? 1 : o.vol;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(v, t0 + 0.004);
      g.gain.setValueAtTime(v, t0 + Math.max(0.006, dur - 0.025));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(this.out);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    },

    noise(dur, o = {}) {
      if (!this._ready()) return;
      const c = this.ctx;
      const t0 = c.currentTime + (o.at || 0);
      const len = Math.ceil(c.sampleRate * dur);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = c.createBufferSource();
      src.buffer = buf;
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = o.freq || 1500;
      f.Q.value = 0.8;
      const g = c.createGain();
      g.gain.value = o.vol == null ? 1 : o.vol;
      src.connect(f); f.connect(g); g.connect(this.out);
      src.start(t0);
    },

    seq(notes, step, o = {}) {
      notes.forEach((f, i) => {
        if (f) this.tone(f, step * (o.len || 0.85), { ...o, at: (o.at || 0) + i * step });
      });
    },

    lane(k)   { this.tone(LANE_HZ[k], 0.045, { vol: 0.7 }); },
    catch()   { this.tone(1568, 0.035, { vol: 0.55 }); this.tone(2093, 0.06, { at: 0.04, vol: 0.55 }); },
    crash()   { this.noise(0.25, { vol: 0.9, freq: 1700 }); this.tone(440, 0.38, { to: 70, type: 'sawtooth', vol: 0.45, at: 0.02 }); },
    hatch()   { [0, 0.11, 0.22].forEach((a, i) => this.tone(2500 + i * 250, 0.05, { at: 0.5 + a, to: 3400, vol: 0.3, type: 'triangle' })); },
    start()   { this.seq([523, 659, 784, 1047, 0, 784, 1047], 0.085); },
    fanfare() { this.seq([784, 988, 1175, 1568, 0, 1175, 1568, 0, 2093, 2093, 2093], 0.08); },
    over()    { this.seq([784, 740, 698, 659, 0, 523, 0, 392, 330, 262], 0.15, { type: 'triangle', len: 0.95 }); },
    click()   { this.tone(2400, 0.015, { vol: 0.25 }); },

    setEnabled(on) {
      if (on) { this.enabled = true; this.seq([1047, 1568], 0.06); }
      else { this.seq([1568, 784], 0.06, { force: true }); this.enabled = false; }
    },
  };

  global.Snd = Snd;
})(window);
