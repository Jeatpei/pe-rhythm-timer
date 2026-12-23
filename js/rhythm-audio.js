/**
 * 操場節拍音樂＆語音提示引擎（Web Audio API 精準 Lookahead Sequencer）
 * - 100% 離線合成、無版權問題、藍牙喇叭低延遲高穿透力
 * - 依訓練階段自動切換動態編曲：
 *   - prep：準備輕拍節拍器
 *   - work：完整鼓組＋貝斯＋和弦推進（鎖定 80~190 BPM）
 *   - rest：自動切換柔和舒緩律動（或自動把外部 MP3 音量淡出壓低）
 * - 同時支援掛載《旅人停泊的歌》原創熱血歌曲或手機本機 MP3！
 */

export const GROOVE_STYLES = [
  { id: 'edm', name: '🔥 動感電音', defaultBpm: 136, desc: '四拍強大鼓＋推進貝斯，最適合 Tabata 與開合跳' },
  { id: 'drumline', name: '🥁 操場鼓隊', defaultBpm: 128, desc: '高穿透軍鼓與大鼓節奏，戶外大風也聽得超清楚' },
  { id: 'sprint', name: '⚡ 熱血衝刺', defaultBpm: 152, desc: '快節奏碎鈸與高能節拍，跳繩與折返衝刺專用' },
  { id: 'warmup', name: '🎵 輕快暖身', defaultBpm: 116, desc: '愉悅彈跳和弦律動，適合課前伸展與慢跑暖身' },
  { id: 'traveler-tomorrow', name: '🎤 原創：《跑向明天》', defaultBpm: 132, desc: '播放老師的原創熱血歌曲，休息時自動壓低音量', audioUrl: 'https://github.com/Jeatpei/traveler-songs/releases/download/v1.0.0/01-song-tomorrow.mp3' },
  { id: 'custom-mp3', name: '📁 自選本機 MP3', defaultBpm: 128, desc: '選擇手機或電腦裡的任何音樂檔當訓練配樂' },
];

export class RhythmAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;

    this.style = 'edm';
    this.bpm = 136;
    this.phase = 'idle'; // idle | prep | work | rest | done
    this.volume = 0.85;
    this.voiceEnabled = true;
    this.musicEnabled = true;
    this.overlayMetronomeOnTrack = false;

    // Lookahead sequencer state
    this.isRunning = false;
    this.currentStep = 0; // 0..15 (16th notes per bar)
    this.barCount = 0;
    this.nextNoteTime = 0;
    this.schedulerTimer = null;
    this.onBeatCallback = null;

    // External track audio element (Traveler Songs or user local MP3)
    this.extAudio = new Audio();
    this.extAudio.loop = true;
    this.extAudio.preload = 'auto';
    this.customMp3Url = '';
    this.customMp3Name = '';
  }

  ensureContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!this.ctx) {
      this.ctx = new Ctx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this._createNoiseBuffer();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _createNoiseBuffer() {
    const sampleRate = this.ctx.sampleRate;
    const len = Math.floor(sampleRate * 0.4);
    const buf = this.ctx.createBuffer(1, len, sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
    }
    this._syncExtAudioVolume();
  }

  setBpm(bpm) {
    this.bpm = Math.max(80, Math.min(190, Math.round(bpm)));
  }

  setStyle(styleId) {
    this.style = styleId;
    if (this.isRunning) {
      this._syncExternalTrackPlayback();
    }
  }

  setCustomMp3(file) {
    if (this.customMp3Url) URL.revokeObjectURL(this.customMp3Url);
    this.customMp3Url = URL.createObjectURL(file);
    this.customMp3Name = file.name;
    this.style = 'custom-mp3';
    if (this.isRunning) this._syncExternalTrackPlayback();
  }

  isExternalTrackStyle() {
    return this.style === 'traveler-tomorrow' || this.style === 'custom-mp3';
  }

  _syncExtAudioVolume() {
    if (!this.extAudio) return;
    const factor = this.phase === 'work' ? 1.0 : this.phase === 'rest' ? 0.28 : 0.35;
    this.extAudio.volume = Math.max(0, Math.min(1, this.volume * factor));
  }

  _syncExternalTrackPlayback() {
    if (!this.musicEnabled || !this.isRunning || !this.isExternalTrackStyle()) {
      this.extAudio.pause();
      return;
    }
    const targetUrl =
      this.style === 'custom-mp3'
        ? this.customMp3Url
        : GROOVE_STYLES.find((g) => g.id === this.style)?.audioUrl || '';

    if (!targetUrl) {
      this.extAudio.pause();
      return;
    }
    if (this.extAudio.src !== targetUrl) {
      this.extAudio.src = targetUrl;
    }
    this._syncExtAudioVolume();
    this.extAudio.play().catch(() => {});
  }

  setPhase(phase) {
    this.phase = phase;
    this._syncExtAudioVolume();
  }

  start(phase = 'work') {
    const ctx = this.ensureContext();
    this.phase = phase;
    if (this.isRunning) {
      this._syncExternalTrackPlayback();
      return;
    }
    this.isRunning = true;
    this.currentStep = 0;
    this.barCount = 0;
    if (ctx) {
      this.nextNoteTime = ctx.currentTime + 0.04;
      this.schedulerTimer = setInterval(() => this._scheduler(), 25);
    }
    this._syncExternalTrackPlayback();
  }

  stop() {
    this.isRunning = false;
    this.phase = 'idle';
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.extAudio.pause();
  }

  /* ---------- Lookahead Scheduler ---------- */
  _scheduler() {
    if (!this.ctx || !this.isRunning) return;
    const scheduleAheadSec = 0.12;
    while (this.nextNoteTime < this.ctx.currentTime + scheduleAheadSec) {
      this._scheduleStep(this.currentStep, this.barCount, this.nextNoteTime);
      const secondsPer16th = 60.0 / this.bpm / 4.0;
      this.nextNoteTime += secondsPer16th;
      this.currentStep = (this.currentStep + 1) % 16;
      if (this.currentStep === 0) this.barCount += 1;
    }
  }

  _scheduleStep(step, bar, time) {
    const isQuarter = step % 4 === 0;
    const beatIndex = Math.floor(step / 4); // 0..3

    // Visual beat callback synchronized roughly to audio time
    if (isQuarter && this.onBeatCallback) {
      const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
      setTimeout(() => {
        if (this.isRunning) this.onBeatCallback(beatIndex, this.phase);
      }, delayMs);
    }

    if (!this.musicEnabled) return;

    // External track mode: optional subtle beat click overlay only
    if (this.isExternalTrackStyle()) {
      if (this.overlayMetronomeOnTrack && isQuarter) {
        this._playMetronomeTick(time, beatIndex === 0, 0.22);
      }
      return;
    }

    // Prep phase: crisp encouraging metronome
    if (this.phase === 'prep') {
      if (isQuarter) this._playMetronomeTick(time, beatIndex === 0, 0.35);
      return;
    }

    // Rest phase: soft chill heartbeat groove so kids relax & breathe
    if (this.phase === 'rest') {
      if (step === 0 || step === 8) this._playKick(time, 0.28, 115);
      if (step === 4 || step === 12) this._playHiHat(time, 0.08, 0.03);
      if (step === 0) {
        const restChords = [
          [261.63, 329.63, 392.0], // C major
          [220.0, 261.63, 329.63], // Am
        ];
        this._playWarmPad(time, restChords[bar % 2], 60 / this.bpm * 3.5, 0.08);
      }
      return;
    }

    if (this.phase !== 'work') return;

    // WORK phase: full synchronized BPM groove by style!
    if (this.style === 'edm') {
      // Punchy 4-on-the-floor + offbeat hats + energetic bass + chord stabs
      if (step % 4 === 0) this._playKick(time, 0.82, 155);
      if (step === 4 || step === 12) this._playSnare(time, 0.48);
      if (step % 2 === 0) this._playHiHat(time, step % 4 === 2 ? 0.22 : 0.1, 0.045);

      const bassNotes = [110.0, 110.0, 130.81, 146.83]; // A2, A2, C3, D3
      const root = bassNotes[bar % 4];
      if (step % 2 === 0) {
        const freq = step % 4 === 2 ? root * 2 : root;
        this._playBass(time, freq, 0.13, 0.26);
      }
      if (step === 0 || step === 6 || step === 10) {
        this._playSynthStab(time, [root * 4, root * 5, root * 6], 0.14, 0.12);
      }
    } else if (this.style === 'drumline') {
      // Outdoor playground marching drumline — ultra crisp through Bluetooth speakers!
      if (step === 0 || step === 6 || step === 8 || step === 14) {
        this._playKick(time, 0.88, 145);
      }
      if (step === 4 || step === 12 || step === 15) {
        this._playSnare(time, step === 15 ? 0.32 : 0.62);
      }
      if (step === 2 || step === 10) {
        this._playTom(time, 190, 0.42);
      }
      if (step % 4 === 0) {
        this._playHiHat(time, 0.2, 0.035);
      }
    } else if (this.style === 'sprint') {
      // High-energy double-time sprint beat
      if (step === 0 || step === 4 || step === 8 || step === 12 || step === 14) {
        this._playKick(time, 0.84, 165);
      }
      if (step === 4 || step === 12) this._playSnare(time, 0.56);
      this._playHiHat(time, step % 2 === 0 ? 0.18 : 0.09, 0.03);
      const arp = [220, 261.63, 329.63, 392.0, 440, 392.0, 329.63, 261.63];
      if (step % 2 === 0) {
        this._playBass(time, arp[(step / 2 + bar * 2) % arp.length], 0.1, 0.16);
      }
    } else if (this.style === 'warmup') {
      // Joyful bouncy pop warmup groove
      if (step === 0 || step === 10) this._playKick(time, 0.68, 138);
      if (step === 4 || step === 12) this._playSnare(time, 0.38);
      if (step % 2 === 0) this._playHiHat(time, 0.12, 0.04);
      const prog = [
        [261.63, 329.63, 392.0], // C
        [293.66, 369.99, 440.0], // D
        [246.94, 293.66, 392.0], // G/B
        [261.63, 329.63, 392.0], // C
      ];
      if (step === 0 || step === 6 || step === 12) {
        this._playWarmPad(time, prog[bar % 4], 0.24, 0.14);
      }
    }
  }

  /* ---------- Drum & Synth Voices ---------- */
  _playKick(time, vol = 0.8, startFreq = 150) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.2);
  }

  _playSnare(time, vol = 0.5) {
    // Noise burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1100;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(vol, time);
    nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    src.start(time);
    src.stop(time + 0.15);

    // Snare body tone
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, time);
    osc.frequency.exponentialRampToValueAtTime(115, time + 0.08);
    oGain.gain.setValueAtTime(vol * 0.6, time);
    oGain.gain.exponentialRampToValueAtTime(0.001, time + 0.1);
    osc.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.11);
  }

  _playHiHat(time, vol = 0.16, dur = 0.04) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6500;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(time);
    src.stop(time + dur + 0.01);
  }

  _playTom(time, freq = 180, vol = 0.4) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.55, time + 0.12);
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.16);
  }

  _playBass(time, freq, dur = 0.12, vol = 0.22) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, time);
    filter.frequency.exponentialRampToValueAtTime(260, time + dur);
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  _playSynthStab(time, freqs, dur = 0.14, vol = 0.1) {
    freqs.forEach((f) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, time);
      gain.gain.setValueAtTime(vol / freqs.length, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    });
  }

  _playWarmPad(time, freqs, dur = 0.3, vol = 0.12) {
    freqs.forEach((f) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, time);
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(vol / freqs.length, time + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(time);
      osc.stop(time + dur + 0.03);
    });
  }

  _playMetronomeTick(time, accented = false, vol = 0.3) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accented ? 1280 : 880, time);
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  /* ---------- Workout Cues, Whistle, Starting Gun & Voice ---------- */
  playCountdownPip(isFinalGo = false) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isFinalGo ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isFinalGo ? 1320 : 880, now);
    const dur = isFinalGo ? 0.38 : 0.14;
    gain.gain.setValueAtTime(0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playWhistle(duration = 0.45) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.5, now + 0.02);
    gain.gain.setValueAtTime(0.45, now + duration - 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    gain.connect(this.masterGain);

    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoG = ctx.createGain();
    osc.frequency.setValueAtTime(2750, now);
    lfo.frequency.setValueAtTime(38, now);
    lfoG.gain.setValueAtTime(110, now);
    lfo.connect(lfoG);
    lfoG.connect(osc.frequency);
    osc.connect(gain);
    osc.start(now);
    lfo.start(now);
    osc.stop(now + duration + 0.02);
    lfo.stop(now + duration + 0.02);
  }

  playStartingGun() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 950;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.95, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.3);
  }

  playCompleteFanfare() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const t = now + i * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.32, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.44);
    });
  }

  speak(text) {
    if (!this.voiceEnabled || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'zh-TW';
      utter.rate = 1.12;
      utter.volume = Math.min(1, this.volume + 0.1);
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speech errors
    }
  }
}
