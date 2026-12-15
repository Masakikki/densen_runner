/**
 * ============================================================================
 * Web Audio API プロシージャル効果音 & BGM シンセサイザー
 * ============================================================================
 * 外部音声ファイルを一切使わず、オシレーターとノイズバッファで効果音とBGMを生成します。
 */

const midiToFreq = (n) => 440 * Math.pow(2, (n - 69) / 12);

class SoundManager {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.noiseBuffer = null;

    // 滑走中の持続ジリジリ音ノード
    this.slideGain = null;
    this.slideFilter = null;
    this.slideOsc = null;
    this.isSliding = false;

    // BGM専用オーディオバス（効果音用 this.masterGain とは分離）
    this.bgmMasterGain = null;
    this.bgmFilter = null;
    this.bgmChanGain = null;
    this.hatClosedBuffer = null;
    this.hatOpenBuffer = null;

    // BGMシーケンサー状態
    this.bgmTimer = null;
    this.bgmFadeTimeout = null;
    this.bgmSessionId = 0;
    this.bgmPlaying = false;
    this.bgmPausedByVisibility = false;
    this.bgmStep = 0;
    this.bgmNextStepTime = 0;
    this.bgmFillBar = -1;
    this.bgmSwitchBar = -1;
    this.bgmRampStartBar = -1;
    this.bgmRampEndBar = -1;
    this.bgmBoostActive = false;
    this._visibilityBound = false;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !(typeof document !== 'undefined' && document.hidden)) {
        this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();

    // 効果音用マスターバス
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.65;
    this.masterGain.connect(this.ctx.destination);

    // BGM専用バス (bgmChanGain -> bgmFilter -> bgmMasterGain -> destination)
    const bgmCfg = typeof BGM_CONFIG !== 'undefined' ? BGM_CONFIG : {
      volume: 0.26,
      filterBaseFreq: 4800,
      filterBaseQ: 0.8,
    };
    this.bgmChanGain = this.ctx.createGain();
    this.bgmChanGain.gain.value = 0;

    this.bgmFilter = this.ctx.createBiquadFilter();
    this.bgmFilter.type = 'lowpass';
    this.bgmFilter.frequency.value = bgmCfg.filterBaseFreq;
    this.bgmFilter.Q.value = bgmCfg.filterBaseQ;

    this.bgmMasterGain = this.ctx.createGain();
    this.bgmMasterGain.gain.value = this.muted ? 0 : bgmCfg.volume;

    this.bgmChanGain.connect(this.bgmFilter);
    this.bgmFilter.connect(this.bgmMasterGain);
    this.bgmMasterGain.connect(this.ctx.destination);

    // ホワイトノイズバッファ生成 (1秒分)
    const bufferSize = this.ctx.sampleRate * 1.0;
    this.noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // ハイハット用減衰ノイズバッファを事前生成 (GC防止)
    this.hatClosedBuffer = this._createHatBuffer(0.04);
    this.hatOpenBuffer = this._createHatBuffer(0.12);

    this._setupSlideHum();
    this._bindVisibilityHandler();
  }

  _createHatBuffer(durSec) {
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * durSec));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    return buf;
  }

  _bindVisibilityHandler() {
    if (this._visibilityBound || typeof document === 'undefined' || !document.addEventListener) {
      return;
    }
    this._visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) {
        if (this.bgmTimer) {
          clearInterval(this.bgmTimer);
          this.bgmTimer = null;
          if (this.bgmPlaying) {
            this.bgmPausedByVisibility = true;
          }
        }
        if (this.ctx.state === 'running' && this.ctx.suspend) {
          this.ctx.suspend();
        }
      } else {
        if (this.ctx.state === 'suspended' && this.ctx.resume) {
          this.ctx.resume();
        }
        if (this.bgmPlaying && this.bgmPausedByVisibility) {
          this.bgmPausedByVisibility = false;
          this.bgmNextStepTime = this.ctx.currentTime + 0.06;
          this._bgmTick();
          const intervalMs = typeof BGM_CONFIG !== 'undefined' ? BGM_CONFIG.tickIntervalMs : 40;
          this.bgmTimer = setInterval(() => this._bgmTick(), intervalMs);
        }
      }
    });
  }

  _setupSlideHum() {
    if (!this.ctx) return;

    // 電線滑走時の微かな摩擦＆電気ハム音
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;

    this.slideFilter = this.ctx.createBiquadFilter();
    this.slideFilter.type = 'bandpass';
    this.slideFilter.frequency.value = 1800;
    this.slideFilter.Q.value = 3.5;

    this.slideGain = this.ctx.createGain();
    this.slideGain.gain.value = 0.0;

    noise.connect(this.slideFilter);
    this.slideFilter.connect(this.slideGain);
    this.slideGain.connect(this.masterGain);
    noise.start();
  }

  updateSlideSound(active, speedRatio = 0.5, isHighVoltage = false, isBoost = false) {
    if (!this.ctx || !this.slideGain) return;
    const now = this.ctx.currentTime;
    if (!active || this.muted) {
      this.slideGain.gain.setTargetAtTime(0.0, now, 0.04);
      return;
    }

    const targetGain = isBoost ? 0.09 : isHighVoltage ? 0.075 : 0.045;
    const targetFreq = (isHighVoltage ? 2600 : 1650) + speedRatio * 1100;
    this.slideGain.gain.setTargetAtTime(targetGain, now, 0.05);
    this.slideFilter.frequency.setTargetAtTime(targetFreq, now, 0.06);
  }

  toggleMute() {
    this.muted = !this.muted;
    const now = this.ctx ? this.ctx.currentTime : 0;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setValueAtTime(this.muted ? 0 : 0.65, now);
    }
    if (this.ctx && this.bgmMasterGain) {
      const bgmVol = typeof BGM_CONFIG !== 'undefined' ? BGM_CONFIG.volume : 0.26;
      this.bgmMasterGain.gain.setValueAtTime(this.muted ? 0 : bgmVol, now);
    }
    return this.muted;
  }

  // ============================================================================
  // BGM シーケンサー (Sunset Am-F-C-G 132BPM -> 700m Night City Am-Am-F-E 140BPM)
  // ============================================================================

  _clearBgmTimers() {
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    if (this.bgmFadeTimeout) {
      clearTimeout(this.bgmFadeTimeout);
      this.bgmFadeTimeout = null;
    }
  }

  startBgm() {
    this.init();
    if (!this.ctx || typeof BGM_CONFIG === 'undefined') return;

    this._clearBgmTimers();
    this.bgmSessionId++;
    this.bgmPlaying = true;
    this.bgmPausedByVisibility = false;
    this.bgmStep = 0;
    this.bgmFillBar = -1;
    this.bgmSwitchBar = -1;
    this.bgmRampStartBar = -1;
    this.bgmRampEndBar = -1;
    this.bgmBoostActive = false;

    const now = this.ctx.currentTime;
    if (this.bgmFilter) {
      this.bgmFilter.frequency.cancelScheduledValues(now);
      this.bgmFilter.frequency.setValueAtTime(BGM_CONFIG.filterBaseFreq, now);
      this.bgmFilter.Q.cancelScheduledValues(now);
      this.bgmFilter.Q.setValueAtTime(BGM_CONFIG.filterBaseQ, now);
    }

    if (this.bgmChanGain) {
      this.bgmChanGain.gain.cancelScheduledValues(now);
      const fadeIn = BGM_CONFIG.fadeInSec;
      if (fadeIn > 0) {
        this.bgmChanGain.gain.setValueAtTime(0.001, now);
        this.bgmChanGain.gain.linearRampToValueAtTime(1.0, now + fadeIn);
      } else {
        this.bgmChanGain.gain.setValueAtTime(1.0, now);
      }
    }

    this.bgmNextStepTime = now + 0.06;

    if (typeof document !== 'undefined' && document.hidden) {
      this.bgmPausedByVisibility = true;
      return;
    }

    this._bgmTick();
    this.bgmTimer = setInterval(() => this._bgmTick(), BGM_CONFIG.tickIntervalMs);
  }

  transitionBgmToNight() {
    if (!this.bgmPlaying || this.bgmSwitchBar !== -1 || typeof BGM_CONFIG === 'undefined') {
      return;
    }
    const curBar = Math.floor(this.bgmStep / 16);
    const curS16 = this.bgmStep % 16;
    // 切替直前の小節後半 (s16 >= 12) にハット連打フィルインを入れるため、余裕がある小節を選択
    const fillBar = curS16 < 10 ? curBar : curBar + 1;
    this.bgmFillBar = fillBar;
    this.bgmSwitchBar = fillBar + 1;
    this.bgmRampStartBar = fillBar;
    this.bgmRampEndBar = fillBar + BGM_CONFIG.transitionBars;
  }

  setBgmBoost(active) {
    this.bgmBoostActive = Boolean(active);
    if (!this.ctx || !this.bgmFilter || typeof BGM_CONFIG === 'undefined') return;
    const now = this.ctx.currentTime;
    this.bgmFilter.frequency.setTargetAtTime(
      this.bgmBoostActive ? BGM_CONFIG.filterBoostFreq : BGM_CONFIG.filterBaseFreq,
      now,
      0.08
    );
    this.bgmFilter.Q.setTargetAtTime(
      this.bgmBoostActive ? BGM_CONFIG.filterBoostQ : BGM_CONFIG.filterBaseQ,
      now,
      0.08
    );
  }

  stopBgm(fadeSec = typeof BGM_CONFIG !== 'undefined' ? BGM_CONFIG.fadeOutSec : 0.85) {
    if (!this.bgmPlaying && !this.bgmTimer && !this.bgmFadeTimeout) return;

    this.bgmPlaying = false;
    this.bgmPausedByVisibility = false;
    this.bgmBoostActive = false;

    if (this.bgmFadeTimeout) {
      clearTimeout(this.bgmFadeTimeout);
      this.bgmFadeTimeout = null;
    }
    const stopSessionId = ++this.bgmSessionId;

    if (fadeSec <= 0 || !this.ctx || !this.bgmChanGain) {
      this._clearBgmTimers();
      if (this.ctx && this.bgmChanGain) {
        const now = this.ctx.currentTime;
        this.bgmChanGain.gain.cancelScheduledValues(now);
        this.bgmChanGain.gain.setValueAtTime(0, now);
      }
      return;
    }

    const now = this.ctx.currentTime;
    this.bgmChanGain.gain.cancelScheduledValues(now);
    const curGain = Math.max(0.0001, this.bgmChanGain.gain.value || 1.0);
    this.bgmChanGain.gain.setValueAtTime(curGain, now);
    this.bgmChanGain.gain.linearRampToValueAtTime(0, now + fadeSec);

    this.bgmFadeTimeout = setTimeout(() => {
      if (this.bgmSessionId !== stopSessionId) return;
      if (this.bgmTimer) {
        clearInterval(this.bgmTimer);
        this.bgmTimer = null;
      }
      this.bgmFadeTimeout = null;
    }, fadeSec * 1000 + 80);
  }

  _bgmTone(freq, t, dur, wave, vol) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = wave;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(this.bgmChanGain);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  _bgmKick(t, vol) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    o.connect(g);
    g.connect(this.bgmChanGain);
    o.start(t);
    o.stop(t + 0.16);
  }

  _bgmHat(t, open, vol) {
    const buf = open ? this.hatOpenBuffer : this.hatClosedBuffer;
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7000;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(hp);
    hp.connect(g);
    g.connect(this.bgmChanGain);
    src.start(t);
  }

  _bgmTick() {
    if (!this.ctx || !this.bgmPlaying || typeof BGM_CONFIG === 'undefined') return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    // ドリフト防止：大きく遅れた場合は現在時刻へ再同期して溜まった音の一気鳴りを防ぐ
    if (this.bgmNextStepTime < now - 0.25) {
      this.bgmNextStepTime = now + 0.05;
    }

    const patA = BGM_CONFIG.patterns.sunset;
    const patB = BGM_CONFIG.patterns.nightCity;

    while (this.bgmNextStepTime < now + BGM_CONFIG.scheduleAheadSec) {
      const bar = Math.floor(this.bgmStep / 16);
      const s16 = this.bgmStep % 16;
      const isNight = this.bgmSwitchBar !== -1 && bar >= this.bgmSwitchBar;
      const pat = isNight ? patB : patA;

      let bpm = patA.bpm;
      if (this.bgmRampStartBar !== -1) {
        if (bar >= this.bgmRampEndBar) {
          bpm = patB.bpm;
        } else if (bar >= this.bgmRampStartBar) {
          const prog =
            (bar - this.bgmRampStartBar + s16 / 16) /
            Math.max(1, BGM_CONFIG.transitionBars);
          bpm = patA.bpm + (patB.bpm - patA.bpm) * prog;
        }
      }
      if (this.bgmBoostActive) {
        bpm += BGM_CONFIG.boostBpmBonus;
      }

      const stepDur = 60 / bpm / 4;
      const chordBar = isNight ? bar - this.bgmSwitchBar : bar;
      const chord = pat.chords[chordBar % pat.chords.length];
      const t = this.bgmNextStepTime;

      if (!this.muted) {
        // アルペジオ（1オクターブ上）
        this._bgmTone(
          midiToFreq(chord[pat.arp[s16]] + 12),
          t,
          stepDur * 0.95,
          pat.arpWave,
          pat.arpVol
        );

        // ベース
        if (pat.bass[s16] >= 0) {
          this._bgmTone(
            midiToFreq(chord[0] - 12 + pat.bass[s16]),
            t,
            stepDur * 1.8,
            pat.bassWave,
            pat.bassVol
          );
        }

        // パッド（小節頭）
        if (s16 === 0) {
          for (let i = 0; i < chord.length; i++) {
            this._bgmTone(
              midiToFreq(chord[i]),
              t,
              stepDur * 16,
              pat.padWave,
              pat.padVol
            );
          }
        }

        // キック＆ハイハット
        if (pat.kick && s16 % 4 === 0) {
          this._bgmKick(t, pat.kickVol);
        }
        if (pat.hat && s16 % 2 === 1) {
          const isOpen = s16 === 14;
          this._bgmHat(t, isOpen, isOpen ? pat.hatOpenVol : pat.hatClosedVol);
        }

        // 切替直前の小節後半：ハット連打フィルインで夜への移行を合図
        if (bar === this.bgmFillBar && s16 >= 12) {
          this._bgmHat(t, false, pat.hatClosedVol);
        }
      }

      this.bgmStep++;
      this.bgmNextStepTime += stepDur;
    }
  }

  // フック吸着・乗り換え着地の「バチッ！」音
  playHookSnap(isHighVoltage = false) {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. スパークノイズバースト
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(isHighVoltage ? 2400 : 1800, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.34, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.09);

    // 2. 金属＆電気アタック音
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    const baseFreq = isHighVoltage ? 980 : 680;
    osc.frequency.setValueAtTime(baseFreq * 1.7, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.45, now + 0.07);

    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.22, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    osc.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  // ジャンプ音
  playJump() {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.16);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  // 急降下音
  playFastDrop() {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.14);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  // 左右レーン移動の風切り音
  playLaneSwitch() {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(560, now + 0.09);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  // ジャスト回避「JUST!」成功音（気持ちいい電撃チャイム）
  playJustDodge(combo = 1) {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pitchBoost = Math.min(combo * 35, 280);

    const notes = [880 + pitchBoost, 1174.66 + pitchBoost, 1760 + pitchBoost];
    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      const t = now + idx * 0.042;
      osc.frequency.setValueAtTime(freq, t);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.18, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.23);
    });

    // バチッ！スパーク強調
    this.playHookSnap(true);
  }

  // 充電100%完了チャイム
  playChargeFull() {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    [659.25, 987.77, 1318.5].forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(freq, t);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.22, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.32);
    });
  }

  // サンダーブースト発動の雷撃音
  playThunderBoost() {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. 落雷クラッシュノイズ
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1200, now);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.65);
    filter.Q.value = 1.2;

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.55, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.72);

    // 2. 覚醒ライジングシンセ
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(1120, now + 0.45);

    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.32, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);

    osc.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.55);
  }

  // サンダーブースト中の障害物吹き飛ばし音
  playSmashObstacle() {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    // 重低音インパクト
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.2);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.38, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);

    // 電撃破砕ノイズ
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.35, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    noise.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.17);
  }

  // サンダーブースト終了間近の軽快なカウントダウン予告音（耳で残り時間を把握）
  playBoostEndingTick(isUrgent = false) {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const freq = isUrgent ? 1046.5 : 784.0;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.12, now + 0.055);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(isUrgent ? 0.14 : 0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  // 高圧電線オーバーヒート警告ビープ
  playOverheatBeep() {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1250, now);
    osc.frequency.setValueAtTime(920, now + 0.045);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  // 高圧電線オーバーヒート弾き飛ばし爆発音
  playOverheatEject() {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.45, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    noise.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.36);

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(85, now + 0.32);
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.3, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.35);
  }

  // ゲームオーバー音
  playGameOver() {
    this.init();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this.updateSlideSound(false);

    // 衝撃ノイズ
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.42, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    noise.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.34);

    // パワーダウン下降音
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(380, now + 0.04);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.65);

    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.32, now + 0.04);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.68);

    osc.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(now + 0.04);
    osc.stop(now + 0.7);
  }
}
