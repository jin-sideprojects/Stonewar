/**
 * Procedural Web Audio API Sound Synthesizer for Neon Curling Arena
 * Generates realistic curling sound effects in real time without external audio files:
 * 1. Ice Slide Rumble: Low-frequency filtered granite-on-pebbled-ice rumble modulated by stone velocity
 * 2. Sweep Brush Scrub: High-frequency band-pass noise burst modulated by sweeping scrub intensity
 * 3. Granite Stone Clack: Heavy multi-modal granite impact knock + low thud scaled by collision velocity
 * 4. Arcade Synth Chimes: Clean release swoosh, call signal alert tones, and end scoring fanfare
 */
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.initialized = false;

    // Continuous slide & sweep audio nodes
    this.slideGain = null;
    this.slideFilter = null;
    this.sweepGain = null;
    this.sweepFilter = null;
    this.lastScrubSoundTime = 0;
  }

  /**
   * Initialize AudioContext on first user interaction
   */
  init() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.setupContinuousLoops();
      this.initialized = true;
    } catch (e) {
      console.warn('Web Audio API initialization skipped:', e);
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.muted && this.slideGain && this.ctx) {
      this.slideGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
      this.sweepGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
    }
    return this.muted;
  }

  toggleMute() {
    this.init();
    return this.setMuted(!this.muted);
  }

  /**
   * Create a reusable 2-second pink/white noise buffer for ice pebble & brush friction
   */
  createNoiseBuffer() {
    const sampleRate = this.ctx.sampleRate;
    const bufferSize = sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, bufferSize, sampleRate);
    const data = buffer.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  setupContinuousLoops() {
    if (!this.ctx) return;
    const noiseBuffer = this.createNoiseBuffer();

    // 1. Granite Ice Slide Loop (Low-pass + resonant pebble rumble)
    const slideSource = this.ctx.createBufferSource();
    slideSource.buffer = noiseBuffer;
    slideSource.loop = true;

    this.slideFilter = this.ctx.createBiquadFilter();
    this.slideFilter.type = 'bandpass';
    this.slideFilter.frequency.value = 135;
    this.slideFilter.Q.value = 1.6;

    this.slideGain = this.ctx.createGain();
    this.slideGain.gain.value = 0;

    slideSource.connect(this.slideFilter);
    this.slideFilter.connect(this.slideGain);
    this.slideGain.connect(this.ctx.destination);
    slideSource.start();

    // 2. Sweeping Brush Scrub Loop (High-frequency crispy brush friction)
    const sweepSource = this.ctx.createBufferSource();
    sweepSource.buffer = noiseBuffer;
    sweepSource.loop = true;

    this.sweepFilter = this.ctx.createBiquadFilter();
    this.sweepFilter.type = 'bandpass';
    this.sweepFilter.frequency.value = 1850;
    this.sweepFilter.Q.value = 2.1;

    this.sweepGain = this.ctx.createGain();
    this.sweepGain.gain.value = 0;

    sweepSource.connect(this.sweepFilter);
    this.sweepFilter.connect(this.sweepGain);
    this.sweepGain.connect(this.ctx.destination);
    sweepSource.start();
  }

  /**
   * Called every frame during the game loop to modulate continuous ice slide & sweep scrub audio
   * @param {number} stoneSpeed - current active stone speed in m/s (0..5.1)
   * @param {number} sweepIntensity - current sweeping intensity (0..1)
   */
  updateContinuous(stoneSpeed, sweepIntensity) {
    if (!this.initialized || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Ice Slide modulation
    if (stoneSpeed > 0.03) {
      const speedNorm = Math.min(1, stoneSpeed / 4.2);
      const targetGain = Math.min(0.32, Math.pow(speedNorm, 0.75) * 0.28);
      const targetFreq = 85 + speedNorm * 165;
      this.slideGain.gain.setTargetAtTime(targetGain, now, 0.04);
      this.slideFilter.frequency.setTargetAtTime(targetFreq, now, 0.04);
    } else {
      this.slideGain.gain.setTargetAtTime(0, now, 0.05);
    }

    // 2. Sweeping Brush Scrub modulation ("shhhk-shhhk" rhythm)
    if (stoneSpeed > 0.05 && sweepIntensity > 0.05) {
      const rhythmOsc = 0.65 + 0.35 * Math.sin(performance.now() * 0.032);
      const targetSweepGain = Math.min(0.35, sweepIntensity * 0.32 * rhythmOsc);
      const targetSweepFreq = 1350 + sweepIntensity * 1300 * rhythmOsc;
      this.sweepGain.gain.setTargetAtTime(targetSweepGain, now, 0.025);
      this.sweepFilter.frequency.setTargetAtTime(targetSweepFreq, now, 0.025);
    } else {
      this.sweepGain.gain.setTargetAtTime(0, now, 0.04);
    }
  }

  /**
   * 3. Heavy Granite-on-Granite Collision Sound ("CLACK!")
   * @param {number} intensity - collision intensity (0.1 .. 1.0)
   */
  playCollision(intensity = 0.8) {
    this.init();
    if (!this.ctx || this.muted) return;

    const now = this.ctx.currentTime;
    const vol = Math.max(0.15, Math.min(1.0, intensity));

    // Modal granite resonance frequencies (sharp crystalline granite knock)
    const freqs = [420, 910, 1680];
    freqs.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f * (0.96 + Math.random() * 0.08), now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.72, now + 0.09);

      const peak = (vol * 0.38) / (idx + 1);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085 + idx * 0.02);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.14);
    });

    // Low kinetic thud
    const thudOsc = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(145, now);
    thudOsc.frequency.exponentialRampToValueAtTime(48, now + 0.11);

    thudGain.gain.setValueAtTime(vol * 0.55, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    thudOsc.connect(thudGain);
    thudGain.connect(this.ctx.destination);
    thudOsc.start(now);
    thudOsc.stop(now + 0.13);
  }

  /**
   * 4a. Stone Throw Release Sound
   */
  playThrowRelease() {
    this.init();
    if (!this.ctx || this.muted) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  /**
   * 4b. Team Call Signal Synth Alert ('SWEEP' | 'STOP' | 'CURL')
   */
  playCallSignal(callType) {
    this.init();
    if (!this.ctx || this.muted) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    if (callType === 'SWEEP') {
      // Energetic double rising beep
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(587.33, now); // D5
      osc.frequency.setValueAtTime(880.0, now + 0.08); // A5
    } else if (callType === 'STOP') {
      // Firm descending alert
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(440.0, now);
      osc.frequency.linearRampToValueAtTime(261.63, now + 0.16);
    } else {
      // CURL pitch bend
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.16);
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  /**
   * 4c. End Score / Match Finish Fanfare Chime
   */
  playScoreFanfare(isPositive = true) {
    this.init();
    if (!this.ctx || this.muted) return;

    const now = this.ctx.currentTime;
    const notes = isPositive ? [523.25, 659.25, 783.99, 1046.5] : [440, 392, 349.23];

    notes.forEach((freq, i) => {
      const start = now + i * 0.085;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }
}
