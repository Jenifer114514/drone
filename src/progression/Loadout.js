import { CONFIG } from '../config.js';

/**
 * Loadout — 機体と装備の定義、および「実効ステータス」の算出（設計書 §13.4 / §13.6）。
 *
 * 設計意図：
 *  - 数値はすべてここに集約（バランス調整はこのファイルだけ）。
 *  - CONFIG は「基準値」として残し、ここでは乗算で上書きした**新しいオブジェクト**を作る。
 *    CONFIG 自体を書き換えないので、リセット・比較・切り替えが壊れない。
 *  - 機体ごとに見た目（色・スケール）も変える。数値だけ違っても選ぶ楽しさが出ないため。
 */

// ───────────────────────── 機体（実機準拠 / 設計書 §14.1） ─────────────────────────
/**
 * look : 見た目（形状は Drone.js が look.style で組み分ける）
 * aero : 空力（設計書 §14.2）  turnGain=バンク旋回の効き / inertia=慣性の強さ
 *        windVulnerability=突風に流されやすさ / fixedWing=固定翼（ホバリング不可）
 * cam  : 搭載カメラ（設計書 §14.3） latency=映像遅延(秒) / jitter=手ブレ / quality=画質(0..1)
 */
export const DRONES = [
  {
    id: 'hunter',
    name: 'HUNTER',
    jp: 'ハンター',
    real: '小型偵察クアッド（DJI Mini 級・250g）',
    level: 1,
    cost: 0,
    desc: '軽量な偵察機。静かで扱いやすく、映像の手ブレ補正が優秀',
    tags: ['軽量', '扱いやすい'],
    look: {
      style: 'quad-small',
      body: 0x14181f, accent: 0x34e3ff, rotor: 0x9fe8ff,
      scale: 0.82, armLength: 0.55, rotorRadius: 0.62, bodyHeight: 0.34,
      gimbal: true, legs: false, antennas: 1,
    },
    mods: {
      maxHealth: 0.78, maxSpeed: 0.92, maxVerticalSpeed: 0.95,
      accel: 1.05, boostMultiplier: 1.1, bankAmount: 1.0,
    },
    aero: { turnGain: 1.05, inertia: 0.95, windVulnerability: 1.35 },
    weapon: { cooldown: 1.0, damage: 1.0, speed: 1.0 },
    cam: { fovFpv: 0.92, latency: 0.04, jitter: 0.25, quality: 0.92 },
  },
  {
    id: 'recon',
    name: 'RECON',
    jp: 'リーコン',
    real: '中型測量・偵察機（DJI Mavic 3 級）',
    level: 2,
    cost: 1800,
    desc: '安定した中型機。望遠カメラで遠くの目標を先に見つけられる',
    tags: ['安定', '望遠'],
    look: {
      style: 'quad-mid',
      body: 0x1b222c, accent: 0x7dffb2, rotor: 0xc8ffe0,
      scale: 0.95, armLength: 0.66, rotorRadius: 0.7, bodyHeight: 0.38,
      gimbal: true, legs: true, antennas: 2,
    },
    mods: {
      maxHealth: 1.0, maxSpeed: 0.95, maxVerticalSpeed: 1.0,
      accel: 1.0, boostMultiplier: 1.0, bankAmount: 0.95,
    },
    aero: { turnGain: 0.95, inertia: 1.05, windVulnerability: 0.9 },
    weapon: { cooldown: 1.0, damage: 1.0, speed: 1.0 },
    // 望遠：FOV を狭める（=画角が狭い）。ただし画質が良いので遠くまで見える
    cam: { fovFpv: 0.78, latency: 0.06, jitter: 0.1, quality: 1.0 },
  },
  {
    id: 'striker',
    name: 'STRIKER',
    jp: 'ストライカー',
    real: '攻撃用 FPV 機（10 インチ級・アナログ伝送）',
    level: 3,
    cost: 2600,
    desc: '速さと機敏さで押す攻撃機。映像は荒く、遅延は小さい',
    tags: ['高速', '荒い映像'],
    look: {
      style: 'fpv',
      body: 0x1a1218, accent: 0xff5d3a, rotor: 0xffb08a,
      scale: 0.9, armLength: 0.8, rotorRadius: 0.86, bodyHeight: 0.3,
      gimbal: false, legs: true, antennas: 2, cameraTilt: 0.28,
    },
    mods: {
      maxHealth: 0.82, maxSpeed: 1.34, maxVerticalSpeed: 1.3,
      accel: 1.32, boostMultiplier: 1.2, bankAmount: 1.3,
    },
    aero: { turnGain: 1.25, inertia: 0.8, windVulnerability: 1.1 },
    weapon: { cooldown: 0.9, damage: 0.95, speed: 1.05 },
    // アナログ FPV：超広角・低遅延・手ブレ大・画質低
    cam: { fovFpv: 1.32, latency: 0.03, jitter: 0.9, quality: 0.42 },
  },
  {
    id: 'gunship',
    name: 'GUNSHIP',
    jp: 'ガンシップ',
    real: '大型業務機（DJI Agras 級・農業/運搬）',
    level: 4,
    cost: 4200,
    desc: '大型機を武装化。重装甲で撃ち合いに強いが、動きは鈍い',
    tags: ['重装甲', '低速'],
    look: {
      style: 'heavy',
      body: 0x232a1e, accent: 0xffb020, rotor: 0xffd88a,
      scale: 1.22, armLength: 0.78, rotorRadius: 0.95, bodyHeight: 0.5,
      gimbal: true, legs: true, antennas: 2,
    },
    mods: {
      maxHealth: 1.62, maxSpeed: 0.76, maxVerticalSpeed: 0.8,
      accel: 0.84, boostMultiplier: 0.9, bankAmount: 0.72,
    },
    aero: { turnGain: 0.8, inertia: 1.35, windVulnerability: 0.55 },
    weapon: { cooldown: 0.76, damage: 1.12, speed: 0.95 },
    cam: { fovFpv: 0.88, latency: 0.08, jitter: 0.15, quality: 0.9 },
  },
  {
    id: 'ghost',
    name: 'GHOST',
    jp: 'ゴースト',
    real: '固定翼 UAV（eBee 級）',
    level: 5,
    cost: 6500,
    desc: '固定翼。高速で巡航するが、その場に留まれない',
    tags: ['高速巡航', '低機動'],
    look: {
      style: 'fixed-wing',
      body: 0x2a2f3a, accent: 0xb07cff, rotor: 0xd8c4ff,
      scale: 1.0, armLength: 1.5, rotorRadius: 0.34, bodyHeight: 0.3,
      gimbal: true, legs: false, antennas: 1, wingSpan: 2.6,
    },
    mods: {
      maxHealth: 0.95, maxSpeed: 1.45, maxVerticalSpeed: 0.7,
      accel: 0.72, boostMultiplier: 1.15, bankAmount: 1.15,
    },
    // 固定翼：ホバリング不可・旋回半径が大きい
    aero: { turnGain: 0.62, inertia: 1.5, windVulnerability: 0.8, fixedWing: true, minSpeed: 24 },
    weapon: { cooldown: 1.0, damage: 1.0, speed: 1.2 },
    cam: { fovFpv: 0.95, latency: 0.07, jitter: 0.35, quality: 0.85 },
  },
  {
    id: 'wraith',
    name: 'WRAITH',
    jp: 'レイス',
    real: '軍用クアッド（ANAFI 級・軍用規格）',
    level: 7,
    cost: 9800,
    desc: '軍用規格の万能機。サーマル感度が高く、全ての面で高水準',
    tags: ['万能', '高性能'],
    look: {
      style: 'military',
      body: 0x12161c, accent: 0x7dffb2, rotor: 0xb8ffd0,
      scale: 0.96, armLength: 0.72, rotorRadius: 0.76, bodyHeight: 0.36,
      gimbal: true, legs: true, antennas: 3,
    },
    mods: {
      maxHealth: 1.15, maxSpeed: 1.18, maxVerticalSpeed: 1.15,
      accel: 1.18, boostMultiplier: 1.1, bankAmount: 1.1,
    },
    aero: { turnGain: 1.12, inertia: 0.95, windVulnerability: 0.75 },
    weapon: { cooldown: 0.9, damage: 1.05, speed: 1.1 },
    cam: { fovFpv: 0.9, latency: 0.05, jitter: 0.12, quality: 1.0, thermalGain: 1.3 },
  },
];

// ───────────────────────── 武装 ─────────────────────────
export const WEAPONS = [
  {
    id: 'rocket',
    name: 'ROCKET POD',
    jp: '標準ロケット',
    level: 1,
    cost: 0,
    desc: 'バランスの取れた連装ロケット',
    mods: { cooldown: 1.0, damage: 1.0, speed: 1.0, spread: 1.0, pool: 1.0 },
  },
  {
    id: 'heavy',
    name: 'HEAVY ROCKET',
    jp: '重ロケット',
    level: 2,
    cost: 1200,
    desc: '高威力・低連射。硬い戦車向き',
    mods: { cooldown: 1.9, damage: 2.4, speed: 0.86, spread: 0.7, pool: 1.0 },
  },
  {
    id: 'twin',
    name: 'TWIN POD',
    jp: '連射ポッド',
    level: 3,
    cost: 2600,
    desc: '連射速度 2 倍。1 発は軽いが手数で押す',
    mods: { cooldown: 0.5, damage: 0.62, speed: 1.05, spread: 1.5, pool: 1.0 },
  },
];

// ───────────────────────── 弾頭 ─────────────────────────
// radius: 着弾時に追加で当たる半径（爆風）。1 発で複数の目標に当たる。
export const WARHEADS = [
  {
    id: 'standard',
    name: 'STANDARD',
    jp: '標準弾頭',
    level: 1,
    cost: 0,
    desc: '標準的な単体破壊',
    mods: { damage: 1.0, blast: 0 },
  },
  {
    id: 'frag',
    name: 'FRAG',
    jp: '榴弾',
    level: 2,
    cost: 1500,
    desc: '爆発半径が広く、固まった目標に有効',
    mods: { damage: 1.0, blast: 14 },
  },
  {
    id: 'heat',
    name: 'HEAT',
    jp: '対戦車弾',
    level: 4,
    cost: 3000,
    desc: '単体への破壊力が高い。戦車に有効',
    mods: { damage: 1.6, blast: 0 },
  },
];

// ───────────────────────── 光学 ─────────────────────────
export const OPTICS = [
  {
    id: 'color',
    name: 'COLOR',
    jp: '標準光学',
    level: 1,
    cost: 0,
    desc: '標準の視野',
    mods: { fovChase: 1.0, fovFpv: 1.0, thermalRange: 1.0 },
  },
  {
    id: 'zoom',
    name: 'THERMAL ZOOM',
    jp: '熱映像ズーム',
    level: 3,
    cost: 2200,
    desc: 'サーマルの視認距離が伸びる',
    mods: { fovChase: 0.94, fovFpv: 0.88, thermalRange: 1.6 },
  },
  {
    id: 'wide',
    name: 'WIDE FOV',
    jp: '広角',
    level: 4,
    cost: 1800,
    desc: '視野が広く索敵が速い。遠くは小さく見える',
    mods: { fovChase: 1.14, fovFpv: 1.12, thermalRange: 1.0 },
  },
];

export const CATEGORIES = {
  drone: { list: DRONES, label: '機体', key: 'ownedDrones' },
  weapon: { list: WEAPONS, label: '武装', key: 'ownedWeapons' },
  warhead: { list: WARHEADS, label: '弾頭', key: 'ownedWarheads' },
  optic: { list: OPTICS, label: '光学', key: 'ownedOptics' },
};

/**
 * id から項目を引く。
 * 注意：装備は「解放（購入）」してから選択する（Progress.equip が所持を検査する）。
 * 初期装備（hunter / rocket / standard / color）は最初から所持している。
 */
export function findItem(category, id) {
  const cat = CATEGORIES[category];
  if (!cat) return null;
  return cat.list.find((i) => i.id === id) ?? cat.list[0];
}

export function allItems(category) {
  return CATEGORIES[category]?.list ?? [];
}

// ───────────────────────── 実効ステータスの算出 ─────────────────────────

/**
 * 選択中の機体・装備から、そのミッションで使う実効ステータスを作る。
 * CONFIG は書き換えない（新しいオブジェクトを返す）。
 *
 * @param {{drone:string, weapon:string, warhead:string, optic:string}} equipped
 * @returns {{
 *   drone: object, weapon: object,
 *   droneStats: object, weaponStats: object, camera: object, look: object,
 *   items: {drone:object, weapon:object, warhead:object, optic:object}
 * }}
 */
export function resolveLoadout(equipped) {
  const dItem = findItem('drone', equipped?.drone);
  const wItem = findItem('weapon', equipped?.weapon);
  const hItem = findItem('warhead', equipped?.warhead);
  const oItem = findItem('optic', equipped?.optic);

  const base = CONFIG.drone;
  const w = CONFIG.weapon;

  const dm = dItem.mods;
  const aero = dItem.aero ?? {};
  const droneStats = {
    maxHealth: Math.round(base.maxHealth * dm.maxHealth),
    maxSpeed: base.maxSpeed * dm.maxSpeed,
    maxVerticalSpeed: base.maxVerticalSpeed * dm.maxVerticalSpeed,
    accel: base.accel * dm.accel,
    boostMultiplier: base.boostMultiplier * dm.boostMultiplier,
    bankAmount: base.bankAmount * dm.bankAmount,
    tiltAmount: base.tiltAmount,
    // ここから下は config のまま
    pitchMin: base.pitchMin,
    pitchMax: base.pitchMax,
    yawSpeed: base.yawSpeed,
    pitchSpeed: base.pitchSpeed,
    drag: base.drag,
    altitudeMin: base.altitudeMin,
    altitudeMax: base.altitudeMax,
    radius: base.radius,
    boundarySoftness: base.boundarySoftness,
    spawn: base.spawn,
    viewLerpSpeed: base.viewLerpSpeed,
    rotorSpeed: base.rotorSpeed,
    // ── 実機の空力（設計書 §14.2）
    turnGain: (base.turnGain ?? 1) * (aero.turnGain ?? 1),
    descentGain: base.descentGain ?? 1.28,
    hoverSink: base.hoverSink ?? 0.6,
    windStrength: (base.windStrength ?? 0) * (aero.windVulnerability ?? 1),
    windPeriod: base.windPeriod ?? 7.5,
    inertia: aero.inertia ?? 1,
    fixedWing: aero.fixedWing === true,
    minSpeed: aero.minSpeed ?? 0,
  };

  // 武器：機体補正 × 武装補正 × 弾頭補正
  const wm = wItem.mods;
  const hm = hItem.mods;
  const weaponStats = {
    rocketSpeed: w.rocketSpeed * wm.speed * dItem.weapon.speed,
    rocketGravity: w.rocketGravity,
    rocketLife: w.rocketLife,
    fireCooldown: w.fireCooldown * wm.cooldown * dItem.weapon.cooldown,
    spread: w.spread * wm.spread,
    damage: Math.max(1, Math.round(w.damage * wm.damage * hm.damage * dItem.weapon.damage)),
    // プール数は「絶対値」。ここで倍率を掛けておき、利用側では再乗算しない
    poolSize: Math.round(w.poolSize * (wm.pool ?? 1)),
    trailLength: w.trailLength,
    /** 着弾時の爆風半径（0 なら単体） */
    blastRadius: hm.blast,
  };

  const c = CONFIG.camera;
  const om = oItem.mods;
  const cam = dItem.cam ?? {};
  const camera = {
    ...c,
    fovChase: Math.min(110, c.fovChase * om.fovChase),
    // FPV は機体のレンズ画角 × 光学装備
    fovFpv: Math.min(130, c.fovFpv * om.fovFpv * (cam.fovFpv ?? 1)),
    // ── 搭載カメラの再現（設計書 §14.3）
    latency: Math.min(c.maxLatency, (cam.latency ?? 0.05) * (c.latencyScale ?? 1)),
    jitter: (cam.jitter ?? 0.2) * (c.jitterScale ?? 1),
    quality: cam.quality ?? 1,
    thermalGain: cam.thermalGain ?? 1,
  };

  return {
    items: { drone: dItem, weapon: wItem, warhead: hItem, optic: oItem },
    drone: dItem,
    weapon: wItem,
    warhead: hItem,
    optic: oItem,
    droneStats,
    weaponStats,
    camera,
    look: dItem.look,
    thermalRange: om.thermalRange,
  };
}

/** 機体の性能を 0..1 で表す（ハンガーの性能バー用） */
export function droneBars(item) {
  const clamp = (v) => Math.max(0.05, Math.min(1, v));
  return {
    速度: clamp((item.mods.maxSpeed - 0.7) / 0.78),
    装甲: clamp((item.mods.maxHealth - 0.7) / 1.0),
    機動: clamp((item.mods.accel - 0.65) / 0.7),
    安定: clamp(1 - ((item.aero?.windVulnerability ?? 1) - 0.5) / 1.0),
  };
}

/** ハンガー用：機体のカメラ性能を文章で返す */
export function cameraLabel(item) {
  const cam = item.cam ?? {};
  const fov = cam.fovFpv ?? 1;
  const fovText = fov > 1.2 ? '超広角' : fov < 0.85 ? '望遠' : '標準';
  const qty = (cam.quality ?? 1) >= 0.9 ? '高画質' : (cam.quality ?? 1) >= 0.7 ? '標準画質' : '低画質';
  const jit = (cam.jitter ?? 0) > 0.6 ? '手ブレ大' : (cam.jitter ?? 0) > 0.25 ? '手ブレ中' : '手ブレ小';
  return `${fovText} / ${qty} / ${jit}`;
}
