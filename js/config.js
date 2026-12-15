/**
 * ============================================================================
 * 電線ランナー (DENSEN RUNNER) - ゲーム調整・環境テーマ設定ファイル
 * ============================================================================
 * 速度・重力・充電速度・障害物バランスは GAME_CONFIG で、
 * 空・フォグ・ライト・建物の発光などの環境色は THEME_CONFIG で一元管理しています。
 */

const GAME_CONFIG = {
  // --- パフォーマンス・軽量化設定 (スマホ実機で重い場合はここを下げるとさらに軽くなります) ---
  performance: {
    maxPixelRatioMobile: 1.5,     // スマホ時の最大PixelRatio (さらに軽くする場合は 1.0〜1.25)
    maxPixelRatioDesktop: 2.0,    // PC時の最大PixelRatio
    antialiasMobile: false,       // スマホ時はアンチエイリアスOFFでGPU負荷・発熱を大幅削減
    antialiasDesktop: true,       // PC時はアンチエイリアスON
    maxParticlesMobile: 48,       // スマホ時の火花パーティクル同時表示上限 (InstancedMesh 1ドローコール)
    maxParticlesDesktop: 64,      // PC時の火花パーティクル同時表示上限
    buildingsPerChunkSide: 2,     // 1チャンク片側あたりの建物数 (1にするとさらに軽量化可能)
    chunkPoolSize: 8,             // 事前生成して使い回す街並みチャンク数
    obstaclePoolPerType: 18,      // カラス・変圧器それぞれの事前生成プール数
    maxDeltaTime: 0.05,           // フレーム落ち・復帰時の経過時間上限キャップ (秒)
  },

  // --- 障害物スポーン間隔・難易度バランス設定 (距離ベースの最小・最大間隔保証) ---
  obstacleBalance: {
    safeStartWorldZ: 64.0,          // 開始直後の完全安全距離 (ワールドZ単位 / 約29m相当)
    earlyCalmDistanceM: 200.0,      // 序盤の穏やかな区間 (表示距離 0〜200m)
    fullDifficultyDistanceM: 1200.0,// 難易度が最大に達する表示距離 (m)

    // 前回の障害物からの距離保証 (ワールドZ単位: 1Z ≒ 0.45m表示)
    // MIN_SPAWN_DISTANCE 未満では絶対に生成せず、MAX_SPAWN_DISTANCE で必ず1ウェーブ生成する
    minSpawnDistStartZ: 25.0,       // 序盤の MIN_SPAWN_DISTANCE (最小間隔)
    maxSpawnDistStartZ: 36.0,       // 序盤の MAX_SPAWN_DISTANCE (最大間隔：虚無時間を防止)
    minSpawnDistEndZ: 16.0,         // 終盤 (1200m〜) の MIN_SPAWN_DISTANCE
    maxSpawnDistEndZ: 24.0,         // 終盤 (1200m〜) の MAX_SPAWN_DISTANCE

    twoLaneBlockStartDistM: 220.0,  // 2レーン同時配置を解禁する距離 (それ未満は必ず1レーンのみ)
    twoLaneBlockMaxChance: 0.38,    // 後半で2レーン同時配置になる最大確率 (上限2レーン・3レーン封鎖は0%)

    gapMinStartDistM: 95.0,         // 断線ギミックが初めて出現する表示距離 (m)
    earlyGapChance: 0.14,           // 序盤のチャンク断線確率
    lateGapChance: 0.25,            // 終盤のチャンク断線確率
    minChunksBetweenGaps: 3,        // 断線チャンク同士の最小間隔 (連続断線の防止)
  },

  // --- 走行スピード設定 (m/s 相当) ---
  speed: {
    initial: 28.0,          // 開始時の基本速度
    max: 56.0,              // 通常走行時の最高速度
    acceleration: 0.42,     // 時間経過による加速度 (毎秒)
    boostMultiplier: 1.75,  // サンダーブースト中の速度倍率
  },

  // --- レーン・電線の座標設定 ---
  lanes: {
    positionsX: [-3.4, 0, 3.4], // 左・中・右の3レーンX座標
    lowerWireY: 4.2,            // 通常電線の高さ (フック接点基準)
    upperWireY: 7.4,            // 上段・高圧電線の高さ
    poleInterval: 28.0,         // 電柱の配置間隔 (Z方向)
  },

  // --- 物理・ジャンプ・乗り換え挙動 ---
  physics: {
    gravity: -38.0,             // 重力加速度 (負の値)
    jumpVelocity: 16.2,         // ジャンプ初速 (上段電線 7.4m に届く高さ)
    fastDropVelocity: -28.0,    // 急降下 (S / ↓ / 下スワイプ) 時の下向き速度
    laneSwitchDuration: 0.19,   // 左右レーン乗り換えにかかる秒数
    laneSwitchArcHeight: 0.95,  // 左右乗り換え時の山なり放物線の高さ
    fallGameOverY: 0.4,         // これより下に落下したらゲームオーバー
  },

  // --- 充電＆スキル『サンダーブースト』設定 ---
  charge: {
    baseRatePerSec: 8.5,        // 通常電線の自動充電速度 (%/秒)
    upperWireMultiplier: 2.5,   // 高圧電線での充電速度倍率 (2.5倍)
    justDodgeBonus: 20.0,       // ジャスト回避 (ギリギリ乗り換え/ジャンプ) ボーナス (%)
    justDodgeWindowDist: 8.5,   // 障害物・断線の何m手前以内で回避すると「JUST!」になるか
    boostDuration: 4.0,         // サンダーブースト持続時間 (秒)
    boostWarnTime: 2.0,         // ブースト終了前の警告開始タイミング (残り秒数)
    overheatDischarge: 25.0,    // 高圧電線オーバーヒート時の放電ペナルティ (%)
  },

  // --- 高圧電線（上段レーン）リスク＆リターン設定 ---
  highVoltage: {
    scoreMultiplier: 2.0,       // 高圧電線滑走中の距離スコア倍率
    warnTime: 2.1,              // オーバーヒート警告が始まる秒数
    maxSafeTime: 3.5,           // 弾き飛ばされるまでの限界秒数 (3.5秒)
    ejectUpVelocity: 9.5,       // 弾き飛ばし時の上向き反動
  },

  // --- スコア設定 ---
  score: {
    distanceFactor: 10,         // 1mあたりの基本スコア
    justDodgePoints: 300,       // ジャスト回避ボーナス点 (×コンボ補正)
    smashObstaclePoints: 500,   // サンダーブースト体当たり撃破ボーナス点
  },

  // --- カメラ演出設定 ---
  camera: {
    baseFov: 62,                // 通常時の視野角 (FOV)
    boostFov: 86,               // サンダーブースト中の視野角 (広角で超スピード感)
    offsetY: 2.35,              // プレイヤー基準のカメラ高さオフセット
    offsetZ: 6.8,               // プレイヤー手前へのカメラ距離
    lookAheadZ: -14.0,          // カメラ注視点の奥行き
    // 高圧電線（上段）乗車時の見下ろし（俯角）カメラ補正値
    upperExtraCamY: 3.45,       // 上段乗車時にカメラをさらに高く持ち上げる量
    upperExtraCamZ: 0.85,       // 上段乗車時に少し引いて足元〜前方を見渡しやすくする量
    upperLookAtY: 4.45,         // 上段乗車時の注視点Y（下段電線 4.2m 付近を見下ろす俯角）
    upperTransitionSpeed: 6.5,  // 上段⇔下段カメラ切り替えの補間速度
  },

  // --- コース生成設定 ---
  spawner: {
    visibleAheadDist: 148.0,    // 奥方向の表示距離（fog.far / camera.far と一致させて無駄な描画を削減）
    cleanupBehindDist: 22.0,    // カメラ後方のプール回収距離
    safeStartDist: 45.0,        // 開始直後の障害物なし安全距離
  },

  // --- X（Twitter）シェア設定 ---
  share: {
    // 短縮リンク（例: 'https://x.gd/xxxxx' や 'https://bit.ly/xxxxx'）を設定すると、
    // Xシェア時のURLがこの短縮リンクに置き換わります。
    // 空文字 '' の場合は、Web公開時（GitHub Pages等）のページURLが自動で使用されます。
    shortUrl: 'https://x.gd/O985z',
  },
};

/**
 * ============================================================================
 * 環境テーマ設定オブジェクト (THEME_CONFIG)
 * ============================================================================
 * 走行距離 (distance) に応じて 3フェーズを滑らかに線形補間 (lerp) します：
 *   - 0m 〜 sunsetEnd (300m)       : フェーズ1「夕暮れの住宅街」を維持
 *   - sunsetEnd 〜 magicHourEnd    : フェーズ1 → フェーズ2「マジックアワー」へ補間
 *   - magicHourEnd 〜 nightNeonFull: フェーズ2 → フェーズ3「夜のネオン街」へ補間（以降は夜を維持）
 */
const THEME_CONFIG = {
  enableDynamicTransition: true,

  // --- フェーズ遷移の距離設定 (m) ---
  distances: {
    sunsetEnd: 300,          // 夕暮れ維持の終了距離（ここからマジックアワーへ遷移開始）
    magicHourEnd: 700,       // マジックアワー完了距離（ここから夜のネオン街へ遷移開始）
    nightNeonFull: 1000,     // 夜のネオン街への完全移行距離（1000m以降は夜を維持）
    nightBannerTrigger: 700, // 画面上部に「NIGHT CITY」演出を表示する距離 (m)
  },

  // --- 3つの環境フェーズ定義（カラーコード・光量・発光強度） ---
  phases: {
    // フェーズ1：夕暮れの住宅街（0m 〜 300m）
    sunset: {
      sky: {
        topColor: '#1c1040',      // 天頂：深い群青〜赤紫
        midColor: '#8c2d68',      // 中層：夕暮れマゼンタパープル
        horizonColor: '#ff6426',  // 地平線：鮮やかな夕焼けオレンジ
        sunGlowColor: '#ffc252',  // 夕日のハイライト色
        sunIntensity: 1.0,        // 夕日の輝き強度
      },
      fog: {
        color: '#dc593e',         // 遠景に溶け込む夕焼けフォグ
        near: 32,
        far: 155,
      },
      lights: {
        ambientColor: '#6b3a5c',
        ambientIntensity: 0.88,
        dirColor: '#ff8e3c',      // 温かみのあるオレンジ平行光
        dirIntensity: 1.65,
        hemiSkyColor: '#853c7d',
        hemiGroundColor: '#261122',
        hemiIntensity: 0.72,
      },
      buildings: {
        bodyColor: '#110a18',     // 黒いシルエットの住宅
        roofColor: '#08050e',
        windowEmissiveIntensity: 0.0, // 窓の明かりオフ
        neonEmissiveIntensity: 0.0,   // ネオン看板オフ
      },
      street: {
        groundColor: '#120a18',
        poleColor: '#150e1f',
      },
      wires: {
        normalColor: '#140f1d',       // 夕焼け空に映える黒シルエット電線
        normalEmissive: '#000000',
        normalEmissiveIntensity: 0.0,
        highVoltageBase: '#550a14',
        highVoltageEmissive: '#ff1e38',
        highVoltageIntensityBoost: 0.0,
      },
    },

    // フェーズ2：マジックアワー（300m 〜 700m で徐々に到達）
    magicHour: {
      sky: {
        topColor: '#0a0b2b',      // 天頂：深い夜色への入り口
        midColor: '#2c1b5c',      // 中層：ディープバイオレット
        horizonColor: '#7a2b6e',  // 地平線：トワイライトパープル
        sunGlowColor: '#ff4d79',  // 沈みゆく残照ピンク
        sunIntensity: 0.32,       // 夕日が沈んで薄れる
      },
      fog: {
        color: '#341c59',         // 藍〜紫のマジックアワーフォグ
        near: 31,
        far: 152,
      },
      lights: {
        ambientColor: '#372866',
        ambientIntensity: 0.8,
        dirColor: '#7d6bff',      // 青紫系へシフトする平行光
        dirIntensity: 1.35,
        hemiSkyColor: '#3a2773',
        hemiGroundColor: '#110b21',
        hemiIntensity: 0.65,
      },
      buildings: {
        bodyColor: '#0c0a1c',
        roofColor: '#060512',
        windowEmissiveIntensity: 0.55, // 家の暖かい明かり・白い窓が灯り始める
        neonEmissiveIntensity: 0.28,   // ネオン看板がうっすら点灯開始
      },
      street: {
        groundColor: '#0b0919',
        poleColor: '#111024',
      },
      wires: {
        normalColor: '#1c233d',
        normalEmissive: '#3b629b',
        normalEmissiveIntensity: 0.32, // 電線にうっすらリム発光が乗り始める
        highVoltageBase: '#55091d',
        highVoltageEmissive: '#ff1a40',
        highVoltageIntensityBoost: 0.25,
      },
    },

    // フェーズ3：夜のネオン街（700m 〜 1000m で完全移行、以降は夜を維持）
    nightNeon: {
      sky: {
        topColor: '#02030a',      // 天頂：漆黒に近いミッドナイトブルー
        midColor: '#060b21',      // 中層：深い紺の夜空
        horizonColor: '#11183b',  // 地平線：ネオン街のほのかな夜景グロー
        sunGlowColor: '#00e5ff',  // 太陽は消え、地平に微かなシアングローのみ
        sunIntensity: 0.05,
      },
      fog: {
        color: '#090d24',         // 深い紺〜黒の夜霧
        near: 30,
        far: 148,
      },
      lights: {
        ambientColor: '#222654',
        ambientIntensity: 0.76,
        dirColor: '#4deeea',      // ネオン街のクールなリムライト
        dirIntensity: 1.25,
        hemiSkyColor: '#1a2254',
        hemiGroundColor: '#060712',
        hemiIntensity: 0.62,
      },
      buildings: {
        bodyColor: '#070813',
        roofColor: '#04050c',
        windowEmissiveIntensity: 1.0,  // ビル・住宅の窓がくっきり発光
        neonEmissiveIntensity: 1.3,    // シアン・マゼンタ・イエローのネオン看板が最大発光
      },
      street: {
        groundColor: '#05060f',
        poleColor: '#0c0e1f',
      },
      wires: {
        normalColor: '#28385c',
        normalEmissive: '#70dcff',     // 夜空でも電線を見失わない青白い発光
        normalEmissiveIntensity: 0.72,
        highVoltageBase: '#5c0824',
        highVoltageEmissive: '#ff1744',
        highVoltageIntensityBoost: 0.55, // 夜背景で高圧線の赤い明滅がより鮮烈に際立つ
      },
    },
  },

  // ネオン看板のカラーパレット（シアン・マゼンタ・イエロー）
  neonPalette: {
    cyan: '#00f5ff',
    magenta: '#ff2a9d',
    yellow: '#ffe033',
  },
};

/**
 * ============================================================================
 * BGM設定オブジェクト (BGM_CONFIG)
 * ============================================================================
 * Web Audio API ステップシーケンサー用のBPM・音量・フィルター・コード進行を管理します。
 */
const BGM_CONFIG = {
  volume: 0.26,             // BGMマスター音量 (効果音 0.65 より控えめ)
  fadeInSec: 0.22,          // 開始時のフェードイン秒数
  fadeOutSec: 0.85,         // ゲームオーバー時のフェードアウト秒数
  filterBaseFreq: 4800,     // 通常時のローパスフィルター周波数 (Hz)
  filterBaseQ: 0.8,         // 通常時のフィルターQ値
  filterBoostFreq: 9500,    // THUNDER BOOST 中のフィルター開度 (Hz)
  filterBoostQ: 2.2,        // THUNDER BOOST 中のフィルターQ値
  boostBpmBonus: 6,         // THUNDER BOOST 中のBPM加算
  transitionBars: 3,        // 700m到達切替で 132→140 BPM へ漸増する小節数
  scheduleAheadSec: 0.18,   // 先読みスケジュール時間 (秒)
  tickIntervalMs: 40,       // シーケンサーティック間隔 (ms)

  patterns: {
    // パターンA：サンセット・シンセウェーブ (Am–F–C–G / BPM132)
    sunset: {
      bpm: 132,
      bassWave: 'sawtooth',
      arpWave: 'square',
      padWave: 'triangle',
      arpVol: 0.05,
      bassVol: 0.16,
      padVol: 0.035,
      kickVol: 0.45,
      hatClosedVol: 0.065,
      hatOpenVol: 0.095,
      hat: true,
      kick: true,
      chords: [
        [57, 60, 64], // Am
        [53, 57, 60], // F
        [48, 52, 55], // C
        [55, 59, 62], // G
      ],
      arp: [0, 1, 2, 1, 0, 1, 2, 1, 0, 1, 2, 1, 0, 1, 2, 1],
      bass: [0, -1, 0, -1, 0, -1, 12, -1, 0, -1, 0, -1, 0, -1, 7, -1],
    },

    // パターンB：ナイトシティ・エレクトロ (Am–Am–F–E / BPM140 / Aと同調のAマイナー調)
    nightCity: {
      bpm: 140,
      bassWave: 'sawtooth',
      arpWave: 'sawtooth',
      padWave: 'triangle',
      arpVol: 0.045,
      bassVol: 0.18,
      padVol: 0.035,
      kickVol: 0.48,
      hatClosedVol: 0.07,
      hatOpenVol: 0.10,
      hat: true,
      kick: true,
      chords: [
        [57, 60, 64], // Am
        [57, 60, 64], // Am
        [53, 57, 60], // F
        [52, 56, 59], // E
      ],
      arp: [0, 2, 1, 2, 0, 2, 1, 2, 0, 2, 1, 2, 0, 2, 1, 2],
      bass: [0, 0, -1, 0, 0, -1, 0, 0, 0, 0, -1, 0, 12, -1, 10, -1],
    },
  },
};
