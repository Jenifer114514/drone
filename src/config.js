/**
 * DRONE STRIKE — 全パラメータ集約ファイル。
 * ゲームバランス・操作感・配色は基本的にここだけで調整できるようにしている。
 */

export const CONFIG = {
  // ───────────────────────── 世界・スケール ─────────────────────────
  world: {
    size: 1400,            // マップ一辺（m）
    cityRadius: 520,       // 都市の広がり
    fogNear: 260,
    fogFar: 1500,
    groundColor: 0x1a2430,
    fogColor: 0x24343f,
    skyTop: 0x0e1b26,
    skyHorizon: 0x3d6274,
    sunColor: 0xffc591,
    ambientColor: 0x2c4c5c,
    buildingCount: 210,
  },

  // ───────────────────────── ドローン ─────────────────────────
  drone: {
    maxHealth: 100,
    radius: 1.2,                 // 当たり半径
    maxSpeed: 46,                // 水平最高速（m/s）
    maxVerticalSpeed: 22,        // 上下最高速
    boostMultiplier: 1.65,       // ブースト時の最高速倍率
    accel: 3.2,                  // 目標速度への追従係数（大きいほどキビキビ）
    boostAccel: 2.2,
    drag: 2.6,                   // 入力が無い時の減速係数
    pitchMin: -1.48,             // 見下ろし限界（-85°）
    pitchMax: 1.22,              // 見上げ限界（+70°）
    yawSpeed: 2.2,               // スティック全倒し時の旋回速度（rad/s）
    pitchSpeed: 1.7,
    altitudeMin: 2.2,
    altitudeMax: 240,
    boundarySoftness: 60,        // 端からこの距離で押し戻し開始
    spawn: { x: 0, y: 70, z: 420 },
    // 見た目
    bodyColor: 0x11161d,
    accentColor: 0x34e3ff,
    rotorColor: 0x8fe9ff,
    rotorSpeed: 26,
    bankAmount: 0.42,            // 横移動時のバンク量（rad）
    tiltAmount: 0.30,            // 前後移動時のピッチ量（rad）
    viewLerpSpeed: 8,            // 見た目姿勢の追従速度
    // 実機の空力挙動（設計書 §14.2）。数値は機体ごとの mods で乗算される
    turnGain: 1.0,               // 前進速度によるバンク旋回の効き
    descentGain: 1.28,           // 下降は上昇より速い（実機の癖）
    hoverSink: 0.6,              // 入力を離したときのわずかな沈み（m/s）
    windStrength: 2.2,           // 突風の強さ（m/s 相当）。0 でオフ
    windPeriod: 7.5,             // 突風のゆっくりした周期（秒）
  },

  // ───────────────────────── 武器 ─────────────────────────
  weapon: {
    rocketSpeed: 105,
    rocketGravity: 5,            // わずかな落下（偏差射撃させる）
    rocketLife: 4.0,
    fireCooldown: 0.34,
    spread: 0.006,               // 初期拡散（rad）
    damage: 2,
    poolSize: 48,
    trailLength: 6,
  },

  // ───────────────────────── 目標 ─────────────────────────
  targets: {
    // 種類ごとの定義
    RADAR:  { label: 'RADAR',  hp: 2, radius: 9,  score: 100, color: 0xff5d5d, heat: 0.55 },
    TRENCH: { label: 'TRENCH', hp: 2, radius: 13, score: 150, color: 0xff8a3d, heat: 0.80 },
    HOUSE:  { label: 'HOUSE',  hp: 2, radius: 10, score: 120, color: 0xffc35d, heat: 0.45 },
    TANK:   { label: 'TANK',   hp: 4, radius: 8,  score: 300, color: 0xff2f2f, heat: 0.95 },
    AA:     { label: 'AA GUN', hp: 3, radius: 9,  score: 250, color: 0xff3b3b, heat: 0.75 },
    SUPPLY: { label: 'SUPPLY', hp: 2, radius: 10, score: 150, color: 0xffb020, heat: 0.60 },
    // 対空砲 AI
    aa: {
      range: 160,
      fireInterval: 1.5,
      bulletSpeed: 42,
      bulletDamage: 7,
      spread: 2.2,               // 予測射撃の誤差（m）
      bulletRadius: 1.6,
      maxBullets: 90,
      leadFactor: 0.85,
    },
    // 戦車 AI（対空砲より弱いが硬い／射程が短い／旋回が遅い）
    tank: {
      range: 110,
      fireInterval: 2.4,
      bulletSpeed: 38,
      bulletDamage: 6,
      spread: 3.0,
      turretTurnSpeed: 1.5,       // 対空砲の半分（設計書 §5.2）
    },
    supplyHeal: 20,
  },

  // ───────────────────────── ゲーム進行 ─────────────────────────
  game: {
    timeLimit: 180,
    maxTargets: 10,
    respawnInvuln: 1.2,          // 被弾後の無敵時間
  },

  // ───────────────────────── カメラ ─────────────────────────
  camera: {
    fovChase: 62,
    fovFpv: 96,
    near: 0.35,
    far: 2600,
    blendSpeed: 3.4,             // 視点切替の速さ（1/s）
    chase: {
      distance: 9.5,
      height: 3.4,
      lookAhead: 26,
      positionLerp: 7,           // 位置追従の滑らかさ
      rotationLerp: 9,
      collisionPadding: 1.2,
    },
    fpv: {
      forward: 1.6,              // 機首カメラの前方向オフセット
      down: 0.35,
    },
    // 搭載カメラの再現（設計書 §14.3）。機体ごとの cam 設定で乗算される
    latencyScale: 1.0,           // 映像遅延の倍率（0 で無効）
    jitterScale: 1.0,            // 手ブレの倍率（0 で無効）
    maxLatency: 0.13,            // 遅延の上限（秒）
    shake: {
      impact: 1.6,
      decay: 5.5,
    },
  },

  // ───────────────────────── タッチ操作（設計書 §3） ─────────────────────────
  touch: {
    deadZone: 0.08,              // スティック中央の遊び
    response: 1.35,              // 応答曲線の指数（1 で線形）
    stickRadius: 68,             // スティックの可動半径（CSS px）
    lookSensitivity: 2.9,        // 右スティック全倒し時の視線速度（rad/s）
    lookInvertY: false,
    swapHanded: false,           // true で左右のスティックを入れ替え（左利き）
    fireRepeat: true,            // 押しっぱなしで連射
  },

  // ───────────────────────── サーマル（設計書 §6.2） ─────────────────────────
  thermal: {
    resolutionScale: 0.6,        // THR パスの解像度（モバイル GPU 対策）
    fadeSpeed: 4.0,              // モード切替のクロスフェード速度
    // 低温側は「暗い青紫」にしておく。明るいと地面がグレーに飛び、地形が消えたように見える。
    tint: { r: 0.02, g: 0.05, b: 0.14 },   // 低温側（暗い青紫）
    hotLow: { r: 0.30, g: 0.06, b: 0.20 }, // 中間（暗いマゼンタ）
    hotHigh: { r: 1.0, g: 0.94, b: 0.84 }, // 高温（白）
    // 地形の熱レベル。0 だと地面が真っ黒になり「どこを飛んでいるか」が分からないため、
    // うっすら暖かい値にして起伏が読めるようにする（設計書 §6.2 改）
    groundHeat: 0.26,
    buildingHeat: 0.34,
    flicker: 0.06,               // 熱源の明滅量
  },

  // ───────────────────────── 配色（HUD と整合） ─────────────────────────
  ui: {
    accent: '#34e3ff',
    danger: '#ff4d5e',
    warn: '#ffb020',
    ok: '#7dffb2',
  },
};

/** 便利関数：rad → deg */
export const DEG = 180 / Math.PI;
