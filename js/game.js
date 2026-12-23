/**
 * ============================================================================
 * 電線ランナー (DENSEN RUNNER) - メインゲームエンジン
 * ============================================================================
 */

class DensenRunnerGame {
  constructor() {
    this.canvasContainer = document.getElementById('canvas-container');
    this.sound = new SoundManager();

    // ゲーム状態: 'READY' (タイトル画面) | 'PLAYING' | 'GAMEOVER'
    this.state = 'READY';
    this.gameOverTimestamp = 0;

    // プレイ計測データ（称号・リザルト・Xシェア用）
    this.distance = 0;
    this.score = 0;
    this.bestScore = Number(localStorage.getItem('densen_runner_best') || 0);
    this.justCombo = 0;
    this.maxJustCombo = 0;
    this.justComboTimer = 0;
    this.justCount = 0;
    this.boostSmashCount = 0;
    this.highVoltageTime = 0;
    this.deathReason = ''; // 'crow' | 'fall' | 'overheat' | 'obstacle'
    this.earnedTitle = '';
    this.earnedMessage = '';

    // スピード・充電ステータス
    this.speed = GAME_CONFIG.speed.initial;
    this.charge = 0;
    this.wasChargeFull = false;

    // プレイヤー物理・レーン状態
    this.lane = 1; // 0:左, 1:中, 2:右
    this.x = GAME_CONFIG.lanes.positionsX[1];
    this.y = GAME_CONFIG.lanes.lowerWireY;
    this.vy = 0;
    this.lateralVel = 0;

    // レーン乗り換え補間（山なり放物線スナップ）
    this.switchActive = false;
    this.switchTimer = 0;
    this.switchStartX = 0;
    this.switchTargetX = 0;

    // フック接地状態
    this.isHooked = true;
    this.currentTier = 'lower'; // 'lower' | 'upper'
    this.coyoteTimer = 0;
    this.ignoreUpperSnapTimer = 0;

    // 高圧電線オーバーヒート管理（連続滞在タイマー）
    this.highVoltageHeatTimer = 0;
    this.overheatBeepCooldown = 0;

    // サンダーブースト管理
    this.isBoosting = false;
    this.boostTimer = 0;
    this.boostWarnCooldown = 0;

    // カメラシェイク＆高圧線見下ろしカメラ補間状態
    this.shakeIntensity = 0;
    this.upperCamBlend = 0;
    this.smoothLookY = GAME_CONFIG.lanes.lowerWireY - 0.45;
    this.nightCityShown = false;
    this.areaBannerTimerId = null;

    // 毎フレームの一時オブジェクト生成を防ぐ作業用構造体 ＆ HUD差分キャッシュ
    this._playerUpdateArg = {
      dt: 0,
      elapsed: 0,
      x: 0,
      y: 0,
      lateralVel: 0,
      isHooked: true,
      isHighVoltage: false,
      isOverheating: false,
      chargePercent: 0,
      isBoosting: false,
      isBoostEnding: false,
      boostTimeLeft: 0,
    };
    this._slideSparkArg = {
      x: 0,
      y: 0,
      z: 0.05,
      count: 2,
      colorHex: 0x4deeea,
      altColorHex: 0xffffff,
      spread: 1.7,
      backwardSpeed: 12,
      upwardBias: 1.4,
      scale: 0.9,
      life: 0.22,
    };
    this._hudCache = {
      distInt: -1,
      scoreInt: -1,
      combo: -1,
      barPctInt: -1,
      percentText: '',
      titleText: '',
      subText: '',
      onHv: null,
      overheatWarn: null,
      boosting: null,
      boostEnding: null,
      ready: null,
    };

    this._initThree();
    this._cacheDomElements();
    this._bindInputs();
    this._resetRunState();

    // 初期起動時はタイトル画面を表示し、プレイ用HUDを非表示にする
    this.dom.hud.classList.add('hidden');
    this.dom.startOverlay.classList.remove('hidden');
    this.dom.gameoverOverlay.classList.add('hidden');

    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this._animate = this._animate.bind(this);
    requestAnimationFrame(this._animate);
  }

  _initThree() {
    const perf = GAME_CONFIG.performance;
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    const maxTouch = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) || 0;
    this.isMobile =
      /iPhone|iPad|iPod|Android/i.test(ua) ||
      (maxTouch > 1 && window.innerWidth < 1024);

    this.scene = new THREE.Scene();

    // camera.far を fog.far と一致させ、霧の奥の見えないオブジェクトを描画対象外にする
    const initialFogFar = THEME_CONFIG.phases.sunset.fog.far;
    this.camera = new THREE.PerspectiveCamera(
      GAME_CONFIG.camera.baseFov,
      window.innerWidth / window.innerHeight,
      0.25,
      initialFogFar
    );

    this.renderer = new THREE.WebGLRenderer({
      antialias: this.isMobile ? perf.antialiasMobile : perf.antialiasDesktop,
      powerPreference: 'high-performance',
      stencil: false,
    });
    // スマホ負荷が非常に高いリアルタイムシャドウマップは明示的に無効化
    if (this.renderer.shadowMap) {
      this.renderer.shadowMap.enabled = false;
    }

    const maxPR = this.isMobile ? perf.maxPixelRatioMobile : perf.maxPixelRatioDesktop;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPR));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.canvasContainer.appendChild(this.renderer.domElement);

    const maxSparks = this.isMobile
      ? perf.maxParticlesMobile
      : perf.maxParticlesDesktop;
    this.sparks = new SparkParticleSystem(this.scene, maxSparks);
    this.world = new WorldManager(this.scene, this.sparks);
    this.player = new PlayerRig(this.scene);

    window.addEventListener('resize', () => this._onResize());
    this._onResize();
  }

  _onResize() {
    const perf = GAME_CONFIG.performance;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / h;

    const maxPR = this.isMobile ? perf.maxPixelRatioMobile : perf.maxPixelRatioDesktop;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPR));

    this.camera.aspect = aspect;
    // スマホ縦画面 (aspect < 0.8) でも左右3本の電線がしっかり収まるよう視野・カメラ距離を自動補正
    this.portraitFactor =
      aspect < 0.8 ? THREE.MathUtils.clamp((0.8 - aspect) * 1.6, 0, 0.65) : 0;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _cacheDomElements() {
    this.dom = {
      hud: document.getElementById('hud'),
      distanceVal: document.getElementById('distance-val'),
      scoreVal: document.getElementById('score-val'),
      comboBadge: document.getElementById('combo-badge'),
      comboVal: document.getElementById('combo-val'),
      chargeTitle: document.getElementById('charge-title'),
      chargeBarFill: document.getElementById('charge-bar-fill'),
      chargePercent: document.getElementById('charge-percent'),
      chargeContainer: document.getElementById('charge-container'),
      boostBtn: document.getElementById('boost-btn'),
      boostBtnSub: document.getElementById('boost-btn-sub'),
      muteBtn: document.getElementById('mute-btn'),
      areaBanner: document.getElementById('area-banner'),
      areaBannerText: document.getElementById('area-banner-text'),
      popupLayer: document.getElementById('popup-layer'),
      speedLines: document.getElementById('speed-lines'),
      startOverlay: document.getElementById('start-overlay'),
      startBtn: document.getElementById('start-btn'),
      gameoverOverlay: document.getElementById('gameover-overlay'),
      resTitleText: document.getElementById('res-title-text'),
      resMessageText: document.getElementById('res-message-text'),
      resDistance: document.getElementById('res-distance'),
      resScore: document.getElementById('res-score'),
      resBest: document.getElementById('res-best'),
      resCombo: document.getElementById('res-combo'),
      retryBtn: document.getElementById('retry-btn'),
      shareXBtn: document.getElementById('share-x-btn'),
    };
  }

  _bindInputs() {
    // 長押しコンテキストメニューや選択・ダブルタップ拡大を徹底防止
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length > 1) e.preventDefault();
      },
      { passive: false }
    );

    // PCキーボード操作
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const code = e.code;

      if (this.state === 'READY') {
        if (['Space', 'Enter'].includes(code)) {
          e.preventDefault();
          this.startGame();
        }
        return;
      }

      if (this.state === 'GAMEOVER') {
        if (['Space', 'Enter', 'KeyR'].includes(code)) {
          e.preventDefault();
          if (performance.now() - this.gameOverTimestamp > 260) {
            this.startGame();
          }
        }
        return;
      }

      // PLAYING中
      if (code === 'KeyA' || code === 'ArrowLeft') {
        e.preventDefault();
        this._inputSwitchLane(-1);
      } else if (code === 'KeyD' || code === 'ArrowRight') {
        e.preventDefault();
        this._inputSwitchLane(1);
      } else if (code === 'KeyW' || code === 'Space' || code === 'ArrowUp') {
        e.preventDefault();
        this._inputJump();
      } else if (code === 'KeyS' || code === 'ArrowDown') {
        e.preventDefault();
        this._inputFastDrop();
      } else if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyE') {
        e.preventDefault();
        this._inputActivateBoost();
      } else if (code === 'KeyM') {
        this._toggleMute();
      }
    });

    // タイトル画面：ボタンまたは画面どこでもワンタップで即スタート
    this.dom.startBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (this.state === 'READY') {
        this.startGame();
      }
    });
    this.dom.startOverlay.addEventListener('pointerdown', () => {
      if (this.state === 'READY') {
        this.startGame();
      }
    });

    // スマホ・タッチジェスチャー（プレイ中の上下左右スワイプ＋画面タップでブースト）
    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartTime = 0;
    let swipeHandled = false;

    this.canvasContainer.addEventListener(
      'pointerdown',
      (e) => {
        if (this.state === 'READY') {
          this.startGame();
          return;
        }
        if (this.state !== 'PLAYING') return;

        touchStartX = e.clientX;
        touchStartY = e.clientY;
        touchStartTime = performance.now();
        swipeHandled = false;
      },
      { passive: true }
    );

    this.canvasContainer.addEventListener(
      'pointermove',
      (e) => {
        if (this.state !== 'PLAYING' || swipeHandled) return;
        if (e.buttons === 0 && e.pointerType === 'mouse') return;

        const dx = e.clientX - touchStartX;
        const dy = e.clientY - touchStartY;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        const swipeThreshold = 26;

        if (Math.max(absX, absY) >= swipeThreshold) {
          swipeHandled = true;
          if (absX > absY) {
            this._inputSwitchLane(dx > 0 ? 1 : -1);
          } else {
            if (dy < 0) {
              this._inputJump();
            } else {
              this._inputFastDrop();
            }
          }
        }
      },
      { passive: true }
    );

    this.canvasContainer.addEventListener(
      'pointerup',
      (e) => {
        if (this.state !== 'PLAYING' || swipeHandled) return;
        const dx = Math.abs(e.clientX - touchStartX);
        const dy = Math.abs(e.clientY - touchStartY);
        const dtMs = performance.now() - touchStartTime;

        // スワイプではない短時間タップ → サンダーブースト発動（100%充電時）
        if (dx < 16 && dy < 16 && dtMs < 320) {
          this._inputActivateBoost();
        }
      },
      { passive: true }
    );

    // リザルト画面：[ もう一度走る ] ボタンまたは背景タップでタイトルを挟まず即再スタート
    this.dom.retryBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.startGame();
    });

    this.dom.gameoverOverlay.addEventListener('click', (e) => {
      if (e.target === this.dom.gameoverOverlay) {
        if (performance.now() - this.gameOverTimestamp > 320) {
          this.startGame();
        }
      }
    });

    this.dom.boostBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (this.state === 'PLAYING') {
        this._inputActivateBoost();
      }
    });

    this.dom.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._toggleMute();
    });

    this.dom.shareXBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._shareResult();
    });
  }

  _toggleMute() {
    const muted = this.sound.toggleMute();
    this.dom.muteBtn.textContent = muted ? '🔇 OFF' : '🔊 ON';
    this.dom.muteBtn.classList.toggle('muted', muted);
  }

  _resetRunState() {
    this.distance = 0;
    this.score = 0;
    this.speed = GAME_CONFIG.speed.initial;
    this.charge = 0;
    this.wasChargeFull = false;

    // 称号・リザルト用計測データの初期化
    this.justCombo = 0;
    this.maxJustCombo = 0;
    this.justComboTimer = 0;
    this.justCount = 0;
    this.boostSmashCount = 0;
    this.highVoltageTime = 0;
    this.deathReason = '';
    this.earnedTitle = '';
    this.earnedMessage = '';

    this.lane = 1;
    this.x = GAME_CONFIG.lanes.positionsX[1];
    this.y = GAME_CONFIG.lanes.lowerWireY;
    this.vy = 0;
    this.lateralVel = 0;

    this.switchActive = false;
    this.switchTimer = 0;
    this.isHooked = true;
    this.currentTier = 'lower';
    this.coyoteTimer = 0;
    this.ignoreUpperSnapTimer = 0;

    this.highVoltageHeatTimer = 0;
    this.overheatBeepCooldown = 0;
    this.isBoosting = false;
    this.boostTimer = 0;
    this.boostWarnCooldown = 0;
    this.shakeIntensity = 0;
    this.upperCamBlend = 0;
    this.smoothLookY = GAME_CONFIG.lanes.lowerWireY - 0.45;
    this.nightCityShown = false;
    if (this.areaBannerTimerId) {
      clearTimeout(this.areaBannerTimerId);
      this.areaBannerTimerId = null;
    }

    this.sparks.clear();
    this.world.reset();
    this.dom.speedLines.classList.remove('active', 'ending');
    this.dom.areaBanner.classList.add('hidden');
    this.dom.chargeContainer.classList.remove('high-voltage', 'overheat-warn', 'boost-ending');
    this.dom.boostBtn.classList.remove('boost-ending');
    this._hudCache.onHv = false;
    this._hudCache.overheatWarn = false;
    this._hudCache.boostEnding = false;
    this.dom.popupLayer.innerHTML = '';
    this._updateHud();
  }

  startGame() {
    this.sound.init();
    this._resetRunState();
    this.state = 'PLAYING';

    // タイトル・リザルトを閉じ、プレイ用HUDを表示
    this.dom.startOverlay.classList.add('hidden');
    this.dom.gameoverOverlay.classList.add('hidden');
    this.dom.hud.classList.remove('hidden');

    this.sound.playHookSnap(false);
    this.sound.startBgm();
  }

  // --- プレイヤーアクション入力 ---

  _inputSwitchLane(dir) {
    const nextLane = THREE.MathUtils.clamp(this.lane + dir, 0, 2);
    if (nextLane === this.lane) return;

    // 移動前に直前の障害物・断線の「ギリギリ乗り換え (JUST!)」判定を行う
    this._checkJustDodge('switch');

    this.lane = nextLane;
    this.switchStartX = this.x;
    this.switchTargetX = GAME_CONFIG.lanes.positionsX[this.lane];
    this.switchTimer = 0;
    this.switchActive = true;

    // 上段レーンから上段電線が無い隣レーンへ移った場合は自然にフック解除して下段へ降りる
    if (this.isHooked && this.currentTier === 'upper') {
      if (!this.world.hasUpperWireAt(this.lane, 0)) {
        this.isHooked = false;
        this.vy = 2.0;
      }
    }

    this.sound.playLaneSwitch();
  }

  _inputJump() {
    const canJump = this.isHooked || this.coyoteTimer > 0;
    if (!canJump) return;

    // ジャンプでの直前回避「JUST!」判定
    this._checkJustDodge('jump');

    const wasUpper = this.isHooked && this.currentTier === 'upper';
    this.isHooked = false;
    this.coyoteTimer = 0;

    if (wasUpper) {
      this.vy = GAME_CONFIG.physics.jumpVelocity * 0.82;
      this.ignoreUpperSnapTimer = 0.22;
    } else {
      this.vy = GAME_CONFIG.physics.jumpVelocity;
      this.ignoreUpperSnapTimer = 0;
    }

    this.sound.playJump();
    this.sparks.emit({
      x: this.x,
      y: this.y,
      z: 0,
      count: 10,
      colorHex: 0x4deeea,
      altColorHex: 0xffffff,
      spread: 3.5,
      backwardSpeed: 12,
      upwardBias: 3.0,
      scale: 1.1,
    });
  }

  _inputFastDrop() {
    if (this.isHooked && this.currentTier === 'lower') return;

    if (this.isHooked && this.currentTier === 'upper') {
      this._checkJustDodge('drop');
    }

    this.isHooked = false;
    this.ignoreUpperSnapTimer = 0.4;
    this.vy = Math.min(this.vy, GAME_CONFIG.physics.fastDropVelocity);
    this.sound.playFastDrop();
  }

  _inputActivateBoost() {
    if (this.isBoosting || this.charge < 100) return;

    this.charge = 0;
    this.wasChargeFull = false;
    this.isBoosting = true;
    this.boostTimer = GAME_CONFIG.charge.boostDuration;
    this.boostWarnCooldown = 0;
    this.highVoltageHeatTimer = 0;

    // 落下中でも電線高さへ電撃復帰
    if (this.y < GAME_CONFIG.lanes.lowerWireY) {
      this.y = GAME_CONFIG.lanes.lowerWireY;
      this.vy = 0;
      this.isHooked = true;
      this.currentTier = 'lower';
    }

    this.shakeIntensity = 0.48;
    this.dom.speedLines.classList.remove('ending');
    this.dom.speedLines.classList.add('active');
    this.sound.playThunderBoost();
    this.sound.setBgmBoost(true);
    this._spawnPopup('⚡ THUNDER BOOST!! ⚡', 'boost');

    this.sparks.emit({
      x: this.x,
      y: this.y,
      z: 0,
      count: 36,
      colorHex: 0x38f2ff,
      altColorHex: 0xffffff,
      spread: 8.5,
      backwardSpeed: 18,
      upwardBias: 4.0,
      scale: 1.6,
      life: 0.45,
    });
  }

  /**
   * 障害物・断線の直前ギリギリ回避（ジャスト回避）チェック
   */
  _checkJustDodge(actionType) {
    if (this.isBoosting) return;

    const windowDist = GAME_CONFIG.charge.justDodgeWindowDist;
    const activeTier =
      this.y > (GAME_CONFIG.lanes.lowerWireY + GAME_CONFIG.lanes.upperWireY) * 0.5
        ? 'upper'
        : 'lower';

    for (const obs of this.world.obstacles) {
      if (obs.justDodged || obs.smashed) continue;
      if (obs.lane !== this.lane || obs.tier !== activeTier) continue;

      const worldZ = obs.chunkGroup.position.z + obs.localZ;
      const distAhead = -worldZ;

      // 断線に対して通常ジャンプしても上段電線が無ければ助からないため、断線ジャンプは上段電線がある場合のみJUST扱い
      if (obs.type === 'gap' && actionType === 'jump') {
        if (!this.world.hasUpperWireAt(this.lane, 0)) continue;
      }

      if (distAhead >= -0.8 && distAhead <= windowDist) {
        obs.justDodged = true;
        this.justCount++;
        this.justCombo++;
        this.maxJustCombo = Math.max(this.maxJustCombo, this.justCombo);
        this.justComboTimer = 6.5;

        const bonusScore =
          GAME_CONFIG.score.justDodgePoints + Math.min(this.justCombo, 20) * 50;
        this.score += bonusScore;

        this._addCharge(GAME_CONFIG.charge.justDodgeBonus);
        this.sound.playJustDodge(this.justCombo);
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.16);

        this._spawnPopup(
          `JUST! +${GAME_CONFIG.charge.justDodgeBonus}%`,
          'just'
        );

        this.sparks.emit({
          x: this.x,
          y: this.y,
          z: 0,
          count: 26,
          colorHex: 0xffe64d,
          altColorHex: 0x4deeea,
          spread: 6.5,
          backwardSpeed: 16,
          upwardBias: 3.5,
          scale: 1.45,
          life: 0.38,
        });
        break;
      }
    }
  }

  _addCharge(amount) {
    if (this.isBoosting) return;
    this.charge = Math.min(100, this.charge + amount);
    if (this.charge >= 100 && !this.wasChargeFull) {
      this.wasChargeFull = true;
      this.sound.playChargeFull();
      this._spawnPopup('⚡ CHARGE 100% READY! ⚡', 'ready');
    }
  }

  _spawnPopup(text, styleClass = 'just') {
    const el = document.createElement('div');
    el.className = `popup-text ${styleClass}`;
    el.textContent = text;
    this.dom.popupLayer.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 850);
  }

  _showAreaBanner(label) {
    if (this.areaBannerTimerId) {
      clearTimeout(this.areaBannerTimerId);
    }
    this.dom.areaBannerText.textContent = label;
    this.dom.areaBanner.classList.remove('hidden');
    // CSSアニメーションを再トリガー
    void this.dom.areaBanner.offsetWidth;

    this.areaBannerTimerId = setTimeout(() => {
      this.dom.areaBanner.classList.add('hidden');
      this.areaBannerTimerId = null;
    }, 1600);
  }

  // --- メイン更新ループ ---

  _animate() {
    requestAnimationFrame(this._animate);

    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, GAME_CONFIG.performance.maxDeltaTime);
    this.elapsed += dt;

    if (this.state === 'READY') {
      // タイトル画面：夕暮れの住宅街と電線をゆっくり前進しつつカメラを滑らかにパン演出
      const demoSpeed = 14.5;
      this.world.update(dt, this.elapsed, demoSpeed, 0);

      const sp = this._slideSparkArg;
      sp.x = this.x;
      sp.y = this.y;
      sp.z = 0;
      sp.count = 1;
      sp.colorHex = 0x4deeea;
      sp.spread = 1.5;
      sp.backwardSpeed = 9;
      sp.upwardBias = 1.2;
      sp.scale = 0.85;
      sp.life = 0.22;
      this.sparks.emit(sp);
      this.sparks.update(dt);

      const pa = this._playerUpdateArg;
      pa.dt = dt;
      pa.elapsed = this.elapsed;
      pa.x = this.x;
      pa.y = this.y;
      pa.lateralVel = Math.sin(this.elapsed * 1.4) * 1.2;
      pa.isHooked = true;
      pa.isHighVoltage = false;
      pa.isOverheating = false;
      pa.chargePercent = 75;
      pa.isBoosting = false;
      pa.isBoostEnding = false;
      pa.boostTimeLeft = 0;
      this.player.update(pa);

      this._updateTitleCamera(dt);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.state === 'PLAYING') {
      this._updatePlaying(dt);
    } else if (this.state === 'GAMEOVER') {
      this.sparks.update(dt);
      this._updateCamera(dt);
    }

    this.renderer.render(this.scene, this.camera);
  }

  _updateTitleCamera(dt) {
    const portraitFovAdd = this.portraitFactor * 14;
    const targetFov = GAME_CONFIG.camera.baseFov + 2 + portraitFovAdd;
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 4));
    this.camera.updateProjectionMatrix();

    // 電線と夕焼けの街並みをゆったり左右・上下にパンするシネマティックカメラ
    const panX = Math.sin(this.elapsed * 0.45) * 2.8;
    const panY =
      GAME_CONFIG.lanes.lowerWireY +
      1.65 +
      Math.sin(this.elapsed * 0.32) * 0.65 +
      this.portraitFactor * 0.7;
    const panZ = 6.4 + Math.cos(this.elapsed * 0.38) * 0.8 + this.portraitFactor * 2.2;

    this.camera.position.set(panX, panY, panZ);
    if (this.world.skyDome) {
      this.world.skyDome.position.copy(this.camera.position);
    }
    this.camera.lookAt(
      Math.sin(this.elapsed * 0.45) * 0.9,
      GAME_CONFIG.lanes.lowerWireY + 0.35,
      -18.0
    );
  }

  _updatePlaying(dt) {
    // ジャスト回避コンボの持続タイマー（ブースト中はタイマー停止でコンボ維持）
    if (this.justCombo > 0 && !this.isBoosting) {
      this.justComboTimer -= dt;
      if (this.justComboTimer <= 0) {
        this.justCombo = 0;
      }
    }

    // 1. 速度とサンダーブースト時間管理
    const baseTargetSpeed = Math.min(
      GAME_CONFIG.speed.max,
      GAME_CONFIG.speed.initial + this.distance * 0.024
    );

    if (this.isBoosting) {
      this.boostTimer -= dt;
      if (this.boostTimer <= 0) {
        this.isBoosting = false;
        this.boostTimer = 0;
        this.boostWarnCooldown = 0;
        this.dom.speedLines.classList.remove('active', 'ending');
        this.sound.setBgmBoost(false);
      } else if (this.boostTimer <= GAME_CONFIG.charge.boostWarnTime) {
        // 終了2秒前警告：控えめな予告音を鳴らす（残り1秒未満はテンポアップ）
        this.boostWarnCooldown -= dt;
        if (this.boostWarnCooldown <= 0) {
          const isUrgent = this.boostTimer <= 1.0;
          this.sound.playBoostEndingTick(isUrgent);
          this.boostWarnCooldown = isUrgent ? 0.28 : 0.48;
        }
      }
    }

    const isBoostEnding =
      this.isBoosting && this.boostTimer <= GAME_CONFIG.charge.boostWarnTime;

    const targetSpeed = this.isBoosting
      ? baseTargetSpeed * GAME_CONFIG.speed.boostMultiplier
      : baseTargetSpeed;
    this.speed = THREE.MathUtils.lerp(this.speed, targetSpeed, Math.min(1, dt * 7));

    // 距離＆スコア加算
    const distDelta = this.speed * dt * 0.45;
    this.distance += distDelta;

    // 夜エリア突入演出（700m到達時に NIGHT CITY を1.6秒フェード表示）
    if (
      !this.nightCityShown &&
      this.distance >= THEME_CONFIG.distances.nightBannerTrigger
    ) {
      this.nightCityShown = true;
      this._showAreaBanner('NIGHT CITY');
      this.sound.transitionBgmToNight();
    }

    const tierMultiplier =
      this.isHooked && this.currentTier === 'upper'
        ? GAME_CONFIG.highVoltage.scoreMultiplier
        : 1.0;
    const boostScoreMult = this.isBoosting ? 2.0 : 1.0;
    this.score +=
      distDelta * GAME_CONFIG.score.distanceFactor * tierMultiplier * boostScoreMult;

    // 2. ワールドスクロール更新
    this.world.update(dt, this.elapsed, this.speed, this.distance);

    // 3. 左右レーン乗り換え（放物線スナップ移動）
    let switchArcOffsetY = 0;
    if (this.switchActive) {
      this.switchTimer += dt;
      const dur = GAME_CONFIG.physics.laneSwitchDuration;
      const p = Math.min(1.0, this.switchTimer / dur);
      const ease = 1 - Math.pow(1 - p, 2.4);
      const prevX = this.x;
      this.x = THREE.MathUtils.lerp(this.switchStartX, this.switchTargetX, ease);
      this.lateralVel = (this.x - prevX) / Math.max(dt, 0.001);

      switchArcOffsetY =
        Math.sin(p * Math.PI) * GAME_CONFIG.physics.laneSwitchArcHeight;

      if (p >= 1.0) {
        this.switchActive = false;
        this.x = this.switchTargetX;
        this.lateralVel = 0;

        const hasWireHere =
          this.currentTier === 'upper'
            ? this.world.hasUpperWireAt(this.lane, 0)
            : this.world.hasLowerWireAt(this.lane, 0);

        if (this.isHooked && (hasWireHere || this.isBoosting)) {
          this.sound.playHookSnap(this.currentTier === 'upper');
          this.sparks.emit({
            x: this.x,
            y: this.y,
            z: 0,
            count: 18,
            colorHex: this.currentTier === 'upper' ? 0xff476f : 0x4deeea,
            altColorHex: 0xffffff,
            spread: 5.2,
            backwardSpeed: 15,
            upwardBias: 2.8,
            scale: 1.3,
            life: 0.32,
          });
        }
      }
    } else {
      this.lateralVel = THREE.MathUtils.lerp(this.lateralVel, 0, Math.min(1, dt * 15));
    }

    // 4. 上下物理・電線フック吸着・断線落下判定
    if (this.ignoreUpperSnapTimer > 0) {
      this.ignoreUpperSnapTimer -= dt;
    }

    const lowerY = GAME_CONFIG.lanes.lowerWireY;
    const upperY = GAME_CONFIG.lanes.upperWireY;
    const hasLower = this.world.hasLowerWireAt(this.lane, 0);
    const hasUpper = this.world.hasUpperWireAt(this.lane, 0);

    if (this.isHooked) {
      this.coyoteTimer = 0.09;

      if (this.currentTier === 'upper') {
        this.y = upperY;
        if (!hasUpper && !this.switchActive) {
          this.isHooked = false;
          this.vy = 0;
        }
      } else {
        this.y = lowerY;
        if (!hasLower && !this.switchActive && !this.isBoosting) {
          this.isHooked = false;
          this.vy = -1.5;
          this.sound.playFastDrop();
        }
      }
    } else {
      if (this.coyoteTimer > 0) this.coyoteTimer -= dt;
      const prevY = this.y;
      this.vy += GAME_CONFIG.physics.gravity * dt;
      this.y += this.vy * dt;

      // 上段・高圧電線へのフック吸着判定
      if (
        hasUpper &&
        this.ignoreUpperSnapTimer <= 0 &&
        this.vy <= 3.5 &&
        prevY >= upperY - 0.38 &&
        this.y <= upperY + 0.45
      ) {
        this.y = upperY;
        this.vy = 0;
        this.isHooked = true;
        this.currentTier = 'upper';
        this.sound.playHookSnap(true);
        this.sparks.emit({
          x: this.x,
          y: upperY,
          z: 0,
          count: 20,
          colorHex: 0xff3355,
          altColorHex: 0xffffff,
          spread: 5.5,
          backwardSpeed: 15,
          upwardBias: 3.0,
          scale: 1.35,
        });
      }
      // 下段・通常電線へのフック吸着判定
      else if (
        (hasLower || this.isBoosting) &&
        this.vy <= 0 &&
        prevY >= lowerY - 0.55 &&
        this.y <= lowerY + 0.12
      ) {
        this.y = lowerY;
        this.vy = 0;
        this.isHooked = true;
        this.currentTier = 'lower';
        this.sound.playHookSnap(false);
        this.sparks.emit({
          x: this.x,
          y: lowerY,
          z: 0,
          count: 16,
          colorHex: 0x4deeea,
          altColorHex: 0xffffff,
          spread: 4.8,
          backwardSpeed: 14,
          upwardBias: 2.5,
          scale: 1.2,
        });
      }

      // 断線から道路へ落下したらゲームオーバー (deathReason = 'fall')
      if (this.y < GAME_CONFIG.physics.fallGameOverY) {
        this._triggerGameOver('fall');
        return;
      }
    }

    const visualY = this.y + switchArcOffsetY;

    // 5. 自動充電＆高圧電線累計時間・オーバーヒート管理
    const onHighVoltage = this.isHooked && this.currentTier === 'upper';

    if (onHighVoltage) {
      // 称号判定用：高圧電線に乗っていた累計時間（秒）を加算
      this.highVoltageTime += dt;
    }

    if (this.isHooked && !this.isBoosting) {
      const rateMult = onHighVoltage ? GAME_CONFIG.charge.upperWireMultiplier : 1.0;
      this._addCharge(GAME_CONFIG.charge.baseRatePerSec * rateMult * dt);
    }

    if (onHighVoltage && !this.isBoosting) {
      this.highVoltageHeatTimer += dt;

      if (this.highVoltageHeatTimer >= GAME_CONFIG.highVoltage.warnTime) {
        this.overheatBeepCooldown -= dt;
        if (this.overheatBeepCooldown <= 0) {
          this.sound.playOverheatBeep();
          this.overheatBeepCooldown = 0.22;
        }
      }

      // 限界時間超過 → 高圧線オーバーヒート爆発で弾き飛ばされてゲームオーバー (deathReason = 'overheat')
      if (this.highVoltageHeatTimer >= GAME_CONFIG.highVoltage.maxSafeTime) {
        this.sound.playOverheatEject();
        this.sparks.emit({
          x: this.x,
          y: visualY,
          z: 0,
          count: 45,
          colorHex: 0xff1e38,
          altColorHex: 0xffbe55,
          spread: 10.0,
          backwardSpeed: 10,
          upwardBias: 6.0,
          scale: 1.6,
          life: 0.5,
        });
        this._triggerGameOver('overheat');
        return;
      }
    } else {
      // 高圧電線から離れると急速クールダウン
      this.highVoltageHeatTimer = Math.max(0, this.highVoltageHeatTimer - dt * 2.4);
    }

    const isOverheating =
      this.highVoltageHeatTimer >= GAME_CONFIG.highVoltage.warnTime && !this.isBoosting;

    // 6. 滑走中の常時火花エフェクト＆滑走サウンド (作業用オブジェクト再利用で new ゼロ)
    if (this.isHooked || this.isBoosting) {
      const sp = this._slideSparkArg;
      sp.x = this.x;
      sp.y = visualY;
      sp.z = 0.05;
      sp.count = this.isBoosting ? 3 : onHighVoltage ? 2 : 1;
      sp.colorHex = this.isBoosting
        ? 0x5efcff
        : onHighVoltage
          ? 0xff3b5c
          : 0x4deeea;
      sp.spread = this.isBoosting ? 3.2 : 1.7;
      sp.backwardSpeed = this.speed * 0.48;
      sp.upwardBias = 1.4;
      sp.scale = this.isBoosting ? 1.25 : 0.9;
      sp.life = 0.22;
      this.sparks.emit(sp);
    }

    const speedRatio =
      (this.speed - GAME_CONFIG.speed.initial) /
      (GAME_CONFIG.speed.max - GAME_CONFIG.speed.initial);
    this.sound.updateSlideSound(
      this.isHooked || this.isBoosting,
      THREE.MathUtils.clamp(speedRatio, 0, 1),
      onHighVoltage,
      this.isBoosting
    );

    // 7. 障害物（カラス・碍子変圧器）との衝突判定
    for (const obs of this.world.obstacles) {
      if (obs.type === 'gap' || obs.smashed) continue;

      const worldZ = obs.chunkGroup.position.z + obs.localZ;
      const zHitRange = this.isBoosting ? 1.55 : 0.82;
      if (Math.abs(worldZ) > zHitRange) continue;

      const obsX = GAME_CONFIG.lanes.positionsX[obs.lane];
      const obsY =
        obs.tier === 'upper'
          ? GAME_CONFIG.lanes.upperWireY
          : GAME_CONFIG.lanes.lowerWireY;

      const xHitRange = this.isBoosting ? 1.25 : 0.78;
      if (Math.abs(this.x - obsX) > xHitRange) continue;

      const hitVertically = this.isBoosting
        ? Math.abs(visualY - obsY) < 1.85
        : visualY > obsY - 1.05 && visualY < obsY + 1.12;

      if (hitVertically) {
        if (this.isBoosting) {
          // サンダーブースト中：体当たりで吹き飛ばしてボーナススコア変換！
          this.world.smashObstacle(obs, this.speed);
          this.boostSmashCount++;

          const pts = GAME_CONFIG.score.smashObstaclePoints;
          this.score += pts;
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.34);
          this.sound.playSmashObstacle();
          this._spawnPopup(`SMASH! +${pts}`, 'boost');

          this.sparks.emit({
            x: obsX,
            y: obsY,
            z: worldZ,
            count: 28,
            colorHex: 0x38f2ff,
            altColorHex: 0xffe64d,
            spread: 9.0,
            backwardSpeed: 8,
            upwardBias: 4.5,
            scale: 1.5,
            life: 0.38,
          });
        } else {
          // 通常時：カラス ('crow') または 碍子・変圧器 ('obstacle') 衝突でゲームオーバー
          const reasonCode = obs.type === 'crow' ? 'crow' : 'obstacle';
          this._triggerGameOver(reasonCode);
          return;
        }
      }
    }

    // 8. キャラクター・パーティクル・カメラ・HUD更新
    const pa = this._playerUpdateArg;
    pa.dt = dt;
    pa.elapsed = this.elapsed;
    pa.x = this.x;
    pa.y = visualY;
    pa.lateralVel = this.lateralVel;
    pa.isHooked = this.isHooked;
    pa.isHighVoltage = onHighVoltage;
    pa.isOverheating = isOverheating;
    pa.chargePercent = this.charge;
    pa.isBoosting = this.isBoosting;
    pa.isBoostEnding = isBoostEnding;
    pa.boostTimeLeft = this.boostTimer;
    this.player.update(pa);

    this.sparks.update(dt);
    this._updateCamera(dt, visualY);
    this._updateHud();
  }

  _updateCamera(dt, playerVisualY = this.y) {
    const camCfg = GAME_CONFIG.camera;
    const portraitFovAdd = this.portraitFactor * 14;
    const targetFov =
      (this.isBoosting ? camCfg.boostFov : camCfg.baseFov) + portraitFovAdd;

    let projNeedsUpdate = false;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(
        this.camera.fov,
        targetFov,
        Math.min(1, dt * 8.5)
      );
      projNeedsUpdate = true;
    }

    // camera.far を常に fog.far と一致させ、フォグの奥の見えないオブジェクトをカリング
    if (this.scene.fog && Math.abs(this.camera.far - this.scene.fog.far) > 0.25) {
      this.camera.far = this.scene.fog.far;
      projNeedsUpdate = true;
    }
    if (projNeedsUpdate) {
      this.camera.updateProjectionMatrix();
    }

    // 上段・高圧線に乗っている間はカメラを高く持ち上げ、注視点を下段電線側へ下げて俯角（見下ろし視界）を作る
    const onUpperView =
      this.state === 'PLAYING' &&
      this.currentTier === 'upper' &&
      (this.isHooked || playerVisualY > GAME_CONFIG.lanes.lowerWireY + 1.8);

    this.upperCamBlend = THREE.MathUtils.lerp(
      this.upperCamBlend,
      onUpperView ? 1.0 : 0.0,
      Math.min(1, dt * camCfg.upperTransitionSpeed)
    );

    const normalCamY =
      Math.max(2.6, playerVisualY * 0.65 + camCfg.offsetY) +
      this.portraitFactor * 0.7;
    const upperCamY =
      GAME_CONFIG.lanes.upperWireY +
      camCfg.upperExtraCamY +
      this.portraitFactor * 0.9;

    const normalCamZ = camCfg.offsetZ + this.portraitFactor * 2.4;
    const upperCamZ =
      camCfg.offsetZ + camCfg.upperExtraCamZ + this.portraitFactor * 2.6;

    const camTargetX = this.x * 0.58;
    const camTargetY = THREE.MathUtils.lerp(normalCamY, upperCamY, this.upperCamBlend);
    const camTargetZ = THREE.MathUtils.lerp(normalCamZ, upperCamZ, this.upperCamBlend);

    this.camera.position.x = THREE.MathUtils.lerp(
      this.camera.position.x,
      camTargetX,
      Math.min(1, dt * 9)
    );
    this.camera.position.y = THREE.MathUtils.lerp(
      this.camera.position.y,
      camTargetY,
      Math.min(1, dt * 8)
    );
    this.camera.position.z = THREE.MathUtils.lerp(
      this.camera.position.z,
      camTargetZ,
      Math.min(1, dt * 8)
    );

    if (this.shakeIntensity > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity = THREE.MathUtils.lerp(
        this.shakeIntensity,
        0,
        Math.min(1, dt * 11)
      );
    } else {
      this.shakeIntensity = 0;
    }

    const normalLookY = Math.max(2.2, playerVisualY - 0.45);
    const targetLookY = THREE.MathUtils.lerp(
      normalLookY,
      camCfg.upperLookAtY,
      this.upperCamBlend
    );
    this.smoothLookY = THREE.MathUtils.lerp(
      this.smoothLookY,
      targetLookY,
      Math.min(1, dt * 8.5)
    );

    if (this.world.skyDome) {
      this.world.skyDome.position.copy(this.camera.position);
    }

    this.camera.lookAt(this.x * 0.32, this.smoothLookY, camCfg.lookAheadZ);
  }

  /**
   * 値に変化があった項目のみDOMを更新し、スマホでのスタイル再計算・レイアウトスラッシングを防止
   */
  _updateHud() {
    const c = this._hudCache;
    const distInt = Math.floor(this.distance);
    const scoreInt = Math.floor(this.score);
    const chargeInt = Math.floor(this.charge);

    if (distInt !== c.distInt) {
      c.distInt = distInt;
      this.dom.distanceVal.textContent = `${distInt}m`;
    }

    if (scoreInt !== c.scoreInt) {
      c.scoreInt = scoreInt;
      this.dom.scoreVal.textContent = scoreInt.toLocaleString();
    }

    if (this.justCombo !== c.combo) {
      c.combo = this.justCombo;
      if (this.justCombo >= 2) {
        this.dom.comboBadge.classList.remove('hidden');
        this.dom.comboVal.textContent = `${this.justCombo}`;
      } else {
        this.dom.comboBadge.classList.add('hidden');
      }
    }

    const onHighVoltage =
      this.state === 'PLAYING' &&
      this.isHooked &&
      this.currentTier === 'upper' &&
      !this.isBoosting;
    const isOverheatWarn =
      onHighVoltage && this.highVoltageHeatTimer >= GAME_CONFIG.highVoltage.warnTime;

    if (onHighVoltage !== c.onHv) {
      c.onHv = onHighVoltage;
      this.dom.chargeContainer.classList.toggle('high-voltage', onHighVoltage);
    }
    if (isOverheatWarn !== c.overheatWarn) {
      c.overheatWarn = isOverheatWarn;
      this.dom.chargeContainer.classList.toggle('overheat-warn', isOverheatWarn);
    }

    let targetTitle;
    let targetPercentText;
    let targetBarPctInt;
    let targetSubText;
    const isBoosting = this.isBoosting;
    const isBoostEnding =
      isBoosting && this.boostTimer <= GAME_CONFIG.charge.boostWarnTime;
    const isReady = !isBoosting && chargeInt >= 100;

    if (isBoosting) {
      targetBarPctInt = Math.max(
        0,
        Math.round((this.boostTimer / GAME_CONFIG.charge.boostDuration) * 100)
      );
      if (isBoostEnding) {
        const remainSec = Math.max(0.1, this.boostTimer).toFixed(1);
        targetTitle = '⚠ BOOST ENDING';
        targetPercentText = `${remainSec}s`;
        targetSubText = 'まもなく無敵終了！前方の障害物に注意';
      } else {
        targetTitle = '⚡ THUNDER BOOST';
        targetPercentText = 'BOOST!!';
        targetSubText = '無敵超加速中！障害物を吹き飛ばせ！';
      }
    } else {
      targetBarPctInt = chargeInt;
      targetPercentText = `${chargeInt}%`;
      if (isOverheatWarn) {
        targetTitle = '⚡ HIGH VOLTAGE 2.5x ⚠ DANGER!';
      } else if (onHighVoltage) {
        targetTitle = '⚡ HIGH VOLTAGE 2.5x';
      } else {
        targetTitle = 'CHARGE';
      }
      targetSubText = isReady
        ? 'TAP / Shift / E で発動！'
        : `CHARGING... ${chargeInt}%`;
    }

    if (isBoosting !== c.boosting) {
      c.boosting = isBoosting;
      this.dom.chargeContainer.classList.toggle('boosting', isBoosting);
      this.dom.boostBtn.classList.toggle('boosting', isBoosting);
    }
    if (isBoostEnding !== c.boostEnding) {
      c.boostEnding = isBoostEnding;
      this.dom.chargeContainer.classList.toggle('boost-ending', isBoostEnding);
      this.dom.boostBtn.classList.toggle('boost-ending', isBoostEnding);
      this.dom.speedLines.classList.toggle('ending', isBoostEnding);
    }
    if (isReady !== c.ready) {
      c.ready = isReady;
      this.dom.chargeContainer.classList.toggle('ready', isReady);
      this.dom.boostBtn.classList.toggle('ready', isReady);
    }
    if (targetTitle !== c.titleText) {
      c.titleText = targetTitle;
      this.dom.chargeTitle.textContent = targetTitle;
    }
    if (targetPercentText !== c.percentText) {
      c.percentText = targetPercentText;
      this.dom.chargePercent.textContent = targetPercentText;
    }
    if (targetBarPctInt !== c.barPctInt) {
      c.barPctInt = targetBarPctInt;
      // width の代わりに GPU コンポジタで動く scaleX を使用してリフローをゼロにする
      this.dom.chargeBarFill.style.transform = `scaleX(${targetBarPctInt / 100})`;
    }
    if (targetSubText !== c.subText) {
      c.subText = targetSubText;
      this.dom.boostBtnSub.textContent = targetSubText;
    }
  }

  /**
   * 優先度ルールに従って「称号」と「一言メッセージ」を判定する
   */
  _evaluateTitleAndMessage(finalDist) {
    // 優先度1：プレイスタイル特化
    if (this.highVoltageTime >= 8) {
      return {
        title: '高圧線の住人',
        message: '高圧電線をバチバチに駆け抜けました。',
      };
    }
    if (this.boostSmashCount >= 10) {
      return {
        title: 'カラス界の天敵',
        message: `サンダーブーストで障害物を${this.boostSmashCount}個吹き飛ばしました。`,
      };
    }
    if (this.justCount >= 8) {
      return {
        title: 'コンマ1秒の魔術師',
        message: 'ギリギリ回避を連発して火花を散らしました。',
      };
    }

    // 優先度2：特徴的な失敗（距離が300m未満かつ該当死因の場合）
    if (finalDist < 300) {
      if (this.deathReason === 'overheat') {
        return {
          title: '充電しすぎて爆発',
          message: '高圧線に居座りすぎてオーバーヒートしました。',
        };
      }
      if (this.deathReason === 'crow') {
        return {
          title: 'カラスと正面衝突',
          message: `${finalDist}m地点でカラスに敗北しました。`,
        };
      }
      if (this.deathReason === 'fall') {
        return {
          title: '重力には勝てなかった',
          message: '断線に気づかず夕暮れの街へ落下しました。',
        };
      }
    }

    // 優先度3：走行距離ベース
    if (finalDist >= 2000) {
      return {
        title: '伝説の架線マスター',
        message: `夕暮れの電線を${finalDist}m制覇し、伝説のランナーとなりました！`,
      };
    }
    if (finalDist >= 1000) {
      return {
        title: '地域一帯の停電原因',
        message: `激しい火花を散らしながら夕暮れの電線を${finalDist}m爆走しました！`,
      };
    }
    if (finalDist >= 500) {
      return {
        title: '町内最速の稲妻',
        message: `稲妻のようなスピードで夕暮れの電線を${finalDist}m駆け抜けました！`,
      };
    }
    if (finalDist >= 200) {
      return {
        title: '夕焼けの電線ランナー',
        message: `夕暮れの電線を${finalDist}m爆走しました！`,
      };
    }
    return {
      title: '電柱1本分の男',
      message: `夕暮れの電線を${finalDist}m滑走しました！`,
    };
  }

  _triggerGameOver(deathReason) {
    this.state = 'GAMEOVER';
    this.gameOverTimestamp = performance.now();
    this.deathReason = deathReason;

    this.dom.speedLines.classList.remove('active', 'ending');
    this.dom.chargeContainer.classList.remove('high-voltage', 'overheat-warn', 'boost-ending');
    this.dom.boostBtn.classList.remove('boost-ending');
    this._hudCache.boostEnding = false;
    this.dom.hud.classList.add('hidden');

    this.shakeIntensity = 0.65;
    this.sound.setBgmBoost(false);
    this.sound.stopBgm(BGM_CONFIG.fadeOutSec);
    this.sound.playGameOver();

    this.sparks.emit({
      x: this.x,
      y: Math.max(0.8, this.y),
      z: 0,
      count: 42,
      colorHex: 0xff3b5c,
      altColorHex: 0xffbe55,
      spread: 9.0,
      backwardSpeed: 8,
      upwardBias: 5.0,
      scale: 1.5,
      life: 0.55,
    });

    const finalScore = Math.floor(this.score);
    const finalDist = Math.floor(this.distance);
    if (finalScore > this.bestScore) {
      this.bestScore = finalScore;
      localStorage.setItem('densen_runner_best', String(this.bestScore));
    }

    const result = this._evaluateTitleAndMessage(finalDist);
    this.earnedTitle = result.title;
    this.earnedMessage = result.message;

    this.dom.resTitleText.textContent = `【${this.earnedTitle}】`;
    this.dom.resMessageText.textContent = this.earnedMessage;
    this.dom.resDistance.textContent = `${finalDist}m`;
    this.dom.resScore.textContent = `${finalScore.toLocaleString()}pt`;
    this.dom.resBest.textContent = `${this.bestScore.toLocaleString()}pt`;
    this.dom.resCombo.textContent = `${this.maxJustCombo} JUST!`;

    this.dom.gameoverOverlay.classList.remove('hidden');
  }

  async _shareResult() {
    const finalDist = Math.floor(this.distance);
    const finalScore = Math.floor(this.score);

    const text =
      `⚡『電線ランナー』\n` +
      `距離：${finalDist}m / スコア：${finalScore}pt\n` +
      `最大コンボ：${this.maxJustCombo} JUST!\n` +
      `称号：【${this.earnedTitle}】\n\n` +
      `${this.earnedMessage}\n` +
      `#電線ランナー #ブラウザゲーム`;

    // 短縮リンクが設定されていれば優先使用し、未設定時はWeb公開URLを自動付与
    const customShortUrl = (GAME_CONFIG.share && GAME_CONFIG.share.shortUrl || '').trim();
    let shareUrl = '';
    if (customShortUrl) {
      shareUrl = customShortUrl;
    } else if (
      window.location.protocol === 'https:' ||
      (window.location.protocol === 'http:' &&
        !window.location.hostname.includes('localhost') &&
        window.location.hostname !== '127.0.0.1')
    ) {
      shareUrl = window.location.href.split('?')[0];
    }

    const shareText = shareUrl ? `${text}\n${shareUrl}` : text;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ text: shareText });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return;
        }
      }
    }

    let intentUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
    if (shareUrl) {
      intentUrl += `&url=${encodeURIComponent(shareUrl)}`;
    }

    window.open(intentUrl, '_blank', 'noopener,noreferrer');
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new DensenRunnerGame();
});
