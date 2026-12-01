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
    yawSpeed: 2.1,               // キーボード旋回速度（rad/s）
    pitchSpeed: 1.6,
    mouseSensitivity: 0.0022,    // rad / pixel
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
    RADAR:  { label: 'RADAR',  hp: 2, radius: 9,  score: 100, color: 0xff5d5d },
    AA:     { label: 'AA GUN', hp: 3, radius: 9,  score: 250, color: 0xff3b3b },
    SUPPLY: { label: 'SUPPLY', hp: 2, radius: 10, score: 150, color: 0xffb020 },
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
    supplyHeal: 20,
  },

  // ───────────────────────── ゲーム進行 ─────────────────────────
  game: {
    timeLimit: 150,
    maxTargets: 8,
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
    shake: {
      impact: 1.6,
      decay: 5.5,
    },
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
