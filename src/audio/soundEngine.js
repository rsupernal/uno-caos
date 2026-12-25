const MUTE_KEY = 'uno_caos_muted';

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = this._loadMute();
  }

  _loadMute() {
    try {
      return localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      return false;
    }
  }

  _saveMute() {
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      // ignora em ambiente sem storage
    }
  }

  isMuted() {
    return this.muted;
  }

  toggleMute() {
    this.muted = !this.muted;
    this._saveMute();
    if (!this.muted) {
      this.click();
    }
    return this.muted;
  }

  _ensureContext() {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _tone(freq, duration, { type = 'sine', volume = 0.14, delay = 0, slideTo = null } = {}) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  _noise(duration, { volume = 0.12, filterFreq = 1200, filterType = 'bandpass', delay = 0 } = {}) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start(now);
    source.stop(now + duration + 0.02);
  }

  click() {
    this._tone(520, 0.045, { type: 'triangle', volume: 0.08, slideTo: 620 });
  }

  playCard() {
    this._noise(0.06, { volume: 0.12, filterFreq: 1900, filterType: 'highpass' });
    this._tone(320, 0.07, { type: 'triangle', volume: 0.08, slideTo: 180 });
  }

  comboPlay(stepIndex = 0, total = 2) {
    const idx = Math.max(0, Math.min(Number(stepIndex) || 0, 8));
    const scale = [392, 494, 587, 740, 880, 988, 1175, 1319, 1480];
    const freq = scale[idx] || 587;
    this._noise(0.05, { volume: 0.11, filterFreq: 1850 + idx * 140, filterType: 'highpass' });
    this._tone(freq, 0.09, { type: 'triangle', volume: 0.1, slideTo: freq * 1.12 });
    if (idx === total - 1 && total >= 2) {
      this._tone(freq * 1.25, 0.16, { type: 'sine', volume: 0.11, delay: 0.05 });
    }
  }

  drawCard(stepIndex = 0) {
    const step = Math.max(0, Math.min(Number(stepIndex) || 0, 12));
    this._noise(0.055, {
      volume: 0.09,
      filterFreq: 1350 + step * 75,
      filterType: 'bandpass',
    });
    this._tone(240 + step * 18, 0.06, {
      type: 'sine',
      volume: 0.055,
      slideTo: 360 + step * 22,
    });
  }

  dealCard(stepIndex = 0) {
    const step = Math.max(0, Math.min(Number(stepIndex) || 0, 20));
    this._noise(0.04, {
      volume: 0.065,
      filterFreq: 1650 + (step % 7) * 90,
      filterType: 'highpass',
    });
    this._tone(290 + (step % 7) * 16, 0.04, {
      type: 'triangle',
      volume: 0.038,
      slideTo: 210,
    });
  }

  cardFlip() {
    this._noise(0.045, { volume: 0.075, filterFreq: 2300, filterType: 'bandpass' });
    this._tone(420, 0.05, { type: 'sine', volume: 0.045, slideTo: 580 });
  }

  reverse() {
    this._tone(340, 0.12, { type: 'triangle', volume: 0.09, slideTo: 620 });
    this._tone(620, 0.14, { type: 'triangle', volume: 0.08, delay: 0.08, slideTo: 360 });
  }

  skip() {
    this._tone(540, 0.08, { type: 'square', volume: 0.07, slideTo: 420 });
    this._tone(360, 0.12, { type: 'square', volume: 0.075, delay: 0.075, slideTo: 240 });
  }

  colorChime(color = 'wild') {
    const freqMap = {
      red: 440,
      yellow: 554,
      green: 523,
      blue: 494,
    };
    const base = freqMap[color] || 523;
    this._tone(base, 0.11, { type: 'sine', volume: 0.09 });
    this._tone(base * 1.25, 0.16, { type: 'triangle', volume: 0.085, delay: 0.06 });
  }

  shuffle() {
    for (let i = 0; i < 6; i++) {
      this._noise(0.045, {
        volume: 0.09,
        filterFreq: 900 + i * 260,
        delay: i * 0.05,
      });
    }
  }

  shield() {
    this._tone(660, 0.16, { type: 'triangle', volume: 0.14, slideTo: 990 });
    this._tone(1320, 0.22, { type: 'sine', volume: 0.1, delay: 0.04, slideTo: 1080 });
  }

  bombTick(count = 2) {
    const baseFreq = count <= 1 ? 920 : count === 2 ? 700 : 520;
    this._tone(baseFreq, 0.08, { type: 'square', volume: 0.06, slideTo: baseFreq * 0.85 });
    if (count <= 1) {
      this._tone(baseFreq * 1.15, 0.07, { type: 'square', volume: 0.05, delay: 0.11 });
    }
  }

  bombDefuse() {
    this._tone(523, 0.1, { type: 'sine', volume: 0.11 });
    this._tone(659, 0.1, { type: 'sine', volume: 0.11, delay: 0.08 });
    this._tone(784, 0.18, { type: 'triangle', volume: 0.12, delay: 0.16 });
  }

  bombExplode() {
    this._noise(0.42, { volume: 0.24, filterFreq: 380, filterType: 'lowpass' });
    this._tone(140, 0.38, { type: 'sawtooth', volume: 0.16, slideTo: 35 });
  }

  storm() {
    this._noise(0.32, { volume: 0.16, filterFreq: 1600, filterType: 'bandpass' });
    this._tone(420, 0.22, { type: 'triangle', volume: 0.1, slideTo: 880 });
  }

  vortex() {
    this.shuffle();
    this._tone(260, 0.36, { type: 'sawtooth', volume: 0.09, slideTo: 780 });
    this._tone(780, 0.28, { type: 'sine', volume: 0.08, delay: 0.24, slideTo: 220 });
  }

  lock() {
    this._tone(280, 0.08, { type: 'square', volume: 0.09, slideTo: 180 });
    this._tone(420, 0.1, { type: 'square', volume: 0.08, delay: 0.08, slideTo: 300 });
  }

  gift() {
    this._tone(440, 0.09, { type: 'triangle', volume: 0.1, slideTo: 554 });
    this._tone(554, 0.14, { type: 'triangle', volume: 0.1, delay: 0.09, slideTo: 659 });
  }

  uno() {
    this._tone(587, 0.11, { type: 'triangle', volume: 0.15 });
    this._tone(880, 0.24, { type: 'triangle', volume: 0.17, delay: 0.1 });
  }

  victory() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((f, idx) => {
      this._tone(f, idx === notes.length - 1 ? 0.38 : 0.14, {
        type: 'triangle',
        volume: 0.15,
        delay: idx * 0.1,
      });
    });
  }

  defeat() {
    const notes = [392, 349, 311, 261];
    notes.forEach((f, idx) => {
      this._tone(f, idx === notes.length - 1 ? 0.36 : 0.16, {
        type: 'sawtooth',
        volume: 0.09,
        delay: idx * 0.12,
      });
    });
  }
}

export const soundEngine = new SoundEngine();
