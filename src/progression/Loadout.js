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

// ───────────────────────── 機体 ─────────────────────────
export const DRONES = [
  {
    id: 'sparrow',
    name: 'SPARROW',
    jp: 'スパロウ',
    level: 1,
    cost: 0,
    desc: '標準機。速さと装甲のバランスが良い',
    tags: ['バランス'],
    look: { body: 0x11161d, accent: 0x34e3ff, rotor: 0x8fe9ff, scale: 1.0 },
    mods: {
      maxHealth: 1.0, maxSpeed: 1.0, maxVerticalSpeed: 1.0,
      accel: 1.0, boostMultiplier: 1.0, bankAmount: 1.0,
    },
    // 武器・光学の倍率（機体固有の補正）
    weapon: { cooldown: 1.0, damage: 1.0, speed: 1.0 },
  },
  {
    id: 'hornet',
    name: 'HORNET',
    jp: 'ホーネット',
    level: 2,
    cost: 1800,
    desc: '軽量高速。装甲は薄いが森や市街地の回避に強い',
    tags: ['高速', '紙装甲'],
    look: { body: 0x1a1420, accent: 0xffb020, rotor: 0xffd88a, scale: 0.88 },
    mods: {
      maxHealth: 0.72, maxSpeed: 1.32, maxVerticalSpeed: 1.25,
      accel: 1.15, boostMultiplier: 1.15, bankAmount: 1.25,
    },
    weapon: { cooldown: 0.92, damage: 0.95, speed: 1.05 },
  },
  {
    id: 'hauler',
    name: 'HAULER',
    jp: 'ホーラー',
    level: 3,
    cost: 3200,
    desc: '重装甲・低速。射撃レートが高く撃ち合いに強い',
    tags: ['重装甲', '低速'],
    look: { body: 0x232a1e, accent: 0x7dffb2, rotor: 0xc8ffd8, scale: 1.18 },
    mods: {
      maxHealth: 1.55, maxSpeed: 0.78, maxVerticalSpeed: 0.82,
      accel: 0.86, boostMultiplier: 0.9, bankAmount: 0.75,
    },
    weapon: { cooldown: 0.78, damage: 1.1, speed: 1.0 },
  },
  {
    id: 'phantom',
    name: 'PHANTOM',
    jp: 'ファントム',
    level: 5,
    cost: 7500,
    desc: '高機動・長射程。装甲は薄いが一方的に撃てる',
    tags: ['高機動', '長射程'],
    look: { body: 0x141a2a, accent: 0xb07cff, rotor: 0xd8c4ff, scale: 0.94 },
    mods: {
      maxHealth: 0.85, maxSpeed: 1.42, maxVerticalSpeed: 1.35,
      accel: 1.28, boostMultiplier: 1.25, bankAmount: 1.35,
    },
    weapon: { cooldown: 0.95, damage: 1.0, speed: 1.35 },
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
 * 初期装備（sparrow / rocket / standard / color）は最初から所持している。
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
  const camera = {
    ...c,
    fovChase: Math.min(110, c.fovChase * om.fovChase),
    fovFpv: Math.min(130, c.fovFpv * om.fovFpv),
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
  const speed = (item.mods.maxSpeed - 0.7) / 0.75;
  const armor = (item.mods.maxHealth - 0.6) / 1.0;
  const agility = (item.mods.accel - 0.8) / 0.55;
  const fire = (1.05 - item.weapon.cooldown) / 0.32;
  const clamp = (v) => Math.max(0.05, Math.min(1, v));
  return {
    速度: clamp(speed),
    装甲: clamp(armor),
    機動: clamp(agility),
    連射: clamp(fire),
  };
}
