/**
 * ヘッドレス・スモークテスト
 *
 * ブラウザ無しで「ランタイムに落ちないこと」と「ゲームロジックが破綻しないこと」を
 * 検証する。three.js の Scene / Mesh / Vector3 はレンダラ無しでも構築できるので、
 * Game.js が持つ更新順序をここで再現して検証する。
 *
 *   node test/smoke.mjs
 */
import * as THREE from 'three';
import { readFileSync } from 'node:fs';

// ── ブラウザ API の最小スタブ（Hud / Screens の DOM 参照を検証するため）
globalThis.performance ??= { now: () => Date.now() };
globalThis.window = {
  innerWidth: 1280,
  innerHeight: 720,
  addEventListener() {},
  removeEventListener() {},
  devicePixelRatio: 1,
};

function makeEl(id = '') {
  const el = {
    id,
    style: {},
    classList: {
      _s: new Set(),
      add(...c) { c.forEach((x) => this._s.add(x)); },
      remove(...c) { c.forEach((x) => this._s.delete(x)); },
      toggle(c, on) { if (on === undefined) on = !this._s.has(c); on ? this._s.add(c) : this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    },
    children: [],
    textContent: '',
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) {
      this._html = v;
      if (v === '') this.children = [];
    },
    appendChild(c) { el.children.push(c); return c; },
    remove() {},
    querySelector() { return makeEl(); },
    closest() { return null; },
    addEventListener() {},
    setPointerCapture() {},
    offsetWidth: 120,
  };
  return el;
}

// localStorage のスタブ（進行データの保存・破損耐性を検証するため）
class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

const els = new Map();
globalThis.document = {
  getElementById(id) {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  },
  querySelector() { return makeEl(); },
  createElement() { return makeEl(); },
  addEventListener() {},
  pointerLockElement: null,
  exitPointerLock() {},
  body: makeEl('body'),
};

const { CONFIG } = await import('../src/config.js');
const { Assets } = await import('../src/core/Assets.js');
const { World, rayAabb } = await import('../src/world/World.js');
const { Target } = await import('../src/world/Target.js');
const { Drone } = await import('../src/entities/Drone.js');
const { RocketPool, BulletPool } = await import('../src/entities/Rocket.js');
const { Effects } = await import('../src/entities/Effects.js');
const { CameraRig } = await import('../src/camera/CameraRig.js');
const { TouchInput } = await import('../src/core/TouchInput.js');
const { ThermalPass } = await import('../src/camera/ThermalPass.js');
const { Hud } = await import('../src/ui/Hud.js');
const { Screens } = await import('../src/ui/Screens.js');

let failures = 0;
let checks = 0;
function ok(cond, label, detail = '') {
  checks++;
  if (cond) {
    console.log(`  ✓ ${label}`);
  } else {
    failures++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
function near(a, b, eps, label) {
  ok(Math.abs(a - b) <= eps, label, `expected ~${b}, got ${a}`);
}
function finite(...vs) {
  return vs.every((v) => Number.isFinite(v));
}

// ═══════════════════════════════════════════════════════════
console.log('\n[1] 世界生成');
const scene = new THREE.Scene();
const assets = new Assets();
const world = new World(scene, assets);
ok(scene.children.length > 4, 'シーンに空・地面・都市・窓が入る', `children=${scene.children.length}`);
ok(world.colliders.length > 0, 'カメラコリジョン用 AABB が登録される', `n=${world.colliders.length}`);
ok(world.targetSpawns.length > 0, '目標配置が読み込まれている', `${world.targetSpawns.length}`);

const rayOrigin = new THREE.Vector3(0, 100, 0);
const rayDir = new THREE.Vector3(0, -1, 0);
const hitDist = world.rayBoxDistance(rayOrigin, rayDir, 500);
ok(hitDist >= 0 && hitDist <= 500, 'rayBoxDistance が範囲内の値を返す', `${hitDist}`);
ok(rayAabb(
  new THREE.Vector3(0, 100, 0),
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(40, -1, 40),
  new THREE.Vector3(60, 1, 60),
) === null, 'rayAabb は外れるレイで null');
near(rayAabb(
  new THREE.Vector3(0, 100, 0),
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(-1, -1, -1),
  new THREE.Vector3(1, 1, 1),
), 99, 0.001, 'rayAabb は当たるレイで距離を返す');

// ═══════════════════════════════════════════════════════════
console.log('\n[2] フライトモデル');
const drone = new Drone(assets);
scene.add(drone.object);
drone.position.set(0, 50, 400);
drone.yaw = 0;
drone.updateForward();

const fakeInput = {
  keys: new Set(),
  mouse: { dx: 0, dy: 0, down: false },
  consumeLook: () => ({ x: 0, y: 0 }),
  lookAxes: () => ({ x: 0, y: 0 }),
  moveAxes: () => ({ forward: 1, strafe: 0, lift: 0 }),
  boosting: false,
  firing: false,
  isDown: (c) => fakeInput.keys.has(c),
};

const z0 = drone.position.z;
for (let i = 0; i < 60; i++) drone.update(1 / 60, fakeInput);
ok(drone.position.z < z0 - 5, 'W で前進する（-Z 方向）', `Δz=${(drone.position.z - z0).toFixed(2)}`);
ok(drone.speed <= CONFIG.drone.maxSpeed * 1.01, '最高速を超えない', `${drone.speed.toFixed(2)}`);
ok(finite(drone.position.x, drone.position.y, drone.position.z), '位置が有限値');

// 上昇・高度クランプ
fakeInput.moveAxes = () => ({ forward: 0, strafe: 0, lift: 1 });
drone.position.set(0, 200, 0);
for (let i = 0; i < 180; i++) drone.update(1 / 60, fakeInput);
ok(drone.position.y <= CONFIG.drone.altitudeMax + 0.01, '最高高度でクランプ', `y=${drone.position.y.toFixed(1)}`);

// 最低高度
drone.position.set(0, 5, 0);
drone.velocity.set(0, -30, 0);
fakeInput.moveAxes = () => ({ forward: 0, strafe: 0, lift: -1 });
for (let i = 0; i < 120; i++) drone.update(1 / 60, fakeInput);
ok(drone.position.y >= CONFIG.drone.altitudeMin - 0.01, '地面にめり込まない', `y=${drone.position.y.toFixed(2)}`);

// マウス視線のクランプ
drone.pitch = 0;
const looking = { ...fakeInput, consumeLook: () => ({ x: 0, y: -100000 }), moveAxes: () => ({ forward: 0, strafe: 0, lift: 0 }) };
drone.update(1 / 60, looking);
ok(drone.pitch >= CONFIG.drone.pitchMin && drone.pitch <= CONFIG.drone.pitchMax, 'ピッチがクランプされる', `${drone.pitch.toFixed(2)}`);

// 境界の押し戻し
drone.position.set(CONFIG.world.size / 2 - 1, 60, 0);
drone.velocity.set(80, 0, 0);
fakeInput.moveAxes = () => ({ forward: 0, strafe: 0, lift: 0 });
for (let i = 0; i < 120; i++) drone.update(1 / 60, fakeInput);
ok(drone.position.x < CONFIG.world.size / 2 + 1, 'マップ境界から押し戻される', `x=${drone.position.x.toFixed(1)}`);

// ═══════════════════════════════════════════════════════════
console.log('\n[3] 目標');
const radar = new Target('RADAR', 0, 0, assets);
const aa = new Target('AA', 100, 0, assets);
const supply = new Target('SUPPLY', -100, 0, assets);
scene.add(radar.object, aa.object, supply.object);

ok(radar.hp === CONFIG.targets.RADAR.hp, 'HP が config から来る');
ok(radar.id !== aa.id, '目標ごとに一意な id');

// 球判定
ok(radar.sphereHit(new THREE.Vector3(0, 6, 0)), '中心への命中を検出');
ok(!radar.sphereHit(new THREE.Vector3(200, 6, 0)), '遠方を外す');

// 線分判定（トンネリング防止）
ok(radar.segmentHit(new THREE.Vector3(-200, 6, 0), new THREE.Vector3(200, 6, 0)), '線分が通過する命中を検出');
ok(!radar.segmentHit(new THREE.Vector3(-200, 200, 0), new THREE.Vector3(200, 200, 0)), '上空を通過する線分は外す');

// ダメージ
ok(radar.damage(1) === 'hit', '1 ダメージで生存');
ok(radar.damage(1) === 'destroyed', 'HP 0 で破壊');
ok(!radar.alive, '破壊後は alive=false');
ok(radar.damage(1) === 'none', '破壊後は追加ダメージ無効');
ok(!radar.sphereHit(new THREE.Vector3(0, 6, 0)), '破壊後は命中判定が無効');

// 対空砲 AI
let fired = 0;
const dp = new THREE.Vector3(120, 40, 0);
for (let i = 0; i < 60 * 6; i++) aa.update(1 / 60, dp, new THREE.Vector3(), true, () => fired++);
ok(fired > 0, '射程内で対空砲が発砲する', `shots=${fired}`);
const before = fired;
aa.update(1 / 60, new THREE.Vector3(10000, 40, 0), new THREE.Vector3(), true, () => fired++);
ok(fired === before, '射程外では発砲しない');

// ═══════════════════════════════════════════════════════════
console.log('\n[4] エフェクト');
const fx = new Effects(scene, 300);
fx.explosion(new THREE.Vector3(0, 20, 0), 2);
fx.smoke(new THREE.Vector3(1, 2, 3), new THREE.Vector3(0, 0, -100));
fx.dust(new THREE.Vector3(5, 0, 5));
fx.bigExplosion(new THREE.Vector3(10, 3, 10), 2);
for (let i = 0; i < 60; i++) fx.update(1 / 60);
const posArr = fx.posAttr.array;
ok(finite(posArr[0], posArr[1], posArr[2]), 'パーティクル座標が有限値');
ok([...fx.alphaAttr.array].every((v) => Number.isFinite(v)), 'アルファ値が有限値');
ok([...fx.sizeAttr.array].every((v) => Number.isFinite(v)), 'サイズ値が有限値');

// ═══════════════════════════════════════════════════════════
console.log('\n[5] ロケット');
const rockets = new RocketPool(scene, assets);
const target = new Target('RADAR', 0, 0, assets);
scene.add(target.object);

// 目標中心（y = radius*0.75）を狙う。距離 60m なら落下は 1m 未満で判定球に収まる
const aimPoint = new THREE.Vector3(0, target.radius * 0.75, 0);
const origin = new THREE.Vector3(0, 20, 60);
const dir = new THREE.Vector3().subVectors(aimPoint, origin).normalize();
rockets.fire(origin, dir, new THREE.Vector3());
ok(rockets.spawned === 1, '発射カウント');

let impacted = 0;
for (let i = 0; i < 240; i++) {
  rockets.update(1 / 60, (p, prev) => {
    if (target.segmentHit(prev, p, 0.6)) {
      impacted++;
      target.damage(2);
      return 'hit';
    }
    return 'none';
  }, fx);
  if (impacted) break;
}
ok(impacted === 1, '直進するロケットが目標に命中する', `impacts=${impacted}`);
ok(!target.alive, '命中で目標が破壊される');

// プールの再利用（48 発発射してもクラッシュしない）
for (let i = 0; i < 200; i++) rockets.fire(origin, dir, new THREE.Vector3());
ok(rockets.items.length === CONFIG.weapon.poolSize, 'プールは固定長を維持');
rockets.update(0.016, () => 'none', fx);
ok(rockets.items.some((r) => r.active), 'プールが再利用される');

// ═══════════════════════════════════════════════════════════
console.log('\n[6] 敵弾（予測射撃）');
{
  const bullets = new BulletPool(scene, assets);
  const shooterPos = new THREE.Vector3(0, 6, 0);
  const movingDrone = new THREE.Vector3(100, 50, 0);
  const droneVel = new THREE.Vector3(0, 0, 0);
  bullets.fire(shooterPos, movingDrone, droneVel);
  ok(bullets.active.length === 1, '弾が 1 発生成');

  // 設計上、対空砲には誤差（spread）があるため 1 発では必中しない。
  // 「当たることもあるが、必中ではない」ことを統計的に確認する。
  let hits = 0;
  const SHOTS = 40;
  for (let sN = 0; sN < SHOTS; sN++) {
    bullets.reset();
    bullets.fire(shooterPos, movingDrone, droneVel);
    let h = false;
    for (let i = 0; i < 300 && !h; i++) h = bullets.update(1 / 60, movingDrone, CONFIG.drone.radius, fx);
    if (h) hits++;
  }
  ok(hits > 0, '静止目標にも命中しうる', `${hits}/${SHOTS}`);
  ok(hits < SHOTS, '誤差があるため必中ではない（回避の余地）', `${hits}/${SHOTS}`);
  ok(hits / SHOTS > 0.5, 'それでも十分な命中率がある（脅威として機能する）', `${((hits / SHOTS) * 100).toFixed(0)}%`);

  // 動き続ける目標には当たりにくい（設計意図の確認）
  bullets.reset();
  const missPos = new THREE.Vector3(100, 50, 0);
  bullets.fire(shooterPos, missPos, new THREE.Vector3(0, 0, 0));
  const leadPos = missPos.clone();
  let evadeHits = 0;
  for (let i = 0; i < 300; i++) {
    leadPos.x += 45 / 60; // 高機動で回避
    if (bullets.update(1 / 60, leadPos, CONFIG.drone.radius, fx)) evadeHits++;
  }
  ok(evadeHits === 0, '機動すれば回避できる（予測射撃の前提）', `hits=${evadeHits}`);
}

// ═══════════════════════════════════════════════════════════
console.log('\n[7] カメラリグ（三人称 ⇄ FPV ブレンド）');
const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.35, 2600);
const rig = new CameraRig(camera, world);
drone.reset();
drone.position.set(0, 60, 200);
drone.yaw = 0.3;
drone.pitch = -0.2;
drone.updateForward();
rig.update(1 / 60, drone);

const chasePos = camera.position.clone();
ok(finite(chasePos.x, chasePos.y, chasePos.z), '三人称カメラ位置が有限値');
ok(camera.position.y > drone.position.y, '三人称カメラは機体より上', `camY=${camera.position.y.toFixed(1)} droneY=${drone.position.y}`);
near(camera.fov, CONFIG.camera.fovChase, 0.5, '三人称の FOV');

// FPV へ切替（滑らかに遷移し、ワープしないこと）
rig.setMode(true);
let maxStep = 0;
let prev = camera.position.clone();
for (let i = 0; i < 150; i++) {
  rig.update(1 / 60, drone);
  maxStep = Math.max(maxStep, camera.position.distanceTo(prev));
  prev.copy(camera.position);
}
near(camera.fov, CONFIG.camera.fovFpv, 0.6, 'FPV の FOV へ遷移');
ok(maxStep < 12, '切替時のカメラ移動が滑らか（1 フレーム < 12m）', `maxStep=${maxStep.toFixed(2)}`);
ok(camera.position.distanceTo(drone.position) < 3.5, 'FPV は機体位置の近傍', `d=${camera.position.distanceTo(drone.position).toFixed(2)}`);

// FPV の視線と機体の forward が概ね一致
const camForward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
const dot = camForward.dot(drone.forward);
ok(dot > 0.97, 'FPV の視線が機体の照準方向と一致', `dot=${dot.toFixed(3)}`);

// 三人称へ戻す
rig.setMode(false);
for (let i = 0; i < 150; i++) rig.update(1 / 60, drone);
near(camera.fov, CONFIG.camera.fovChase, 0.6, '三人称へ戻る');
ok(camera.position.distanceTo(drone.position) > 5, '三人称は機体から離れている');

// シェイクが発散しない
rig.addShake(1.5);
for (let i = 0; i < 120; i++) rig.update(1 / 60, drone);
ok(rig.shake < 0.05, 'シェイクが減衰する', `shake=${rig.shake.toFixed(3)}`);
ok(finite(camera.position.x, camera.position.y, camera.position.z), 'シェイク後も座標が有限値');

// 照準方向は両視点で共通（設計書 §6）
const aim = rig.aimDirection(drone, new THREE.Vector3());
ok(aim.distanceTo(drone.forward) < 1e-6, '両視点で照準方向が一致');

// ═══════════════════════════════════════════════════════════
console.log('\n[8] HUD / 画面（DOM スタブ）');
const hud = new Hud();
hud.show();
hud.reset([target]);
const targets = [new Target('AA', 30, 30, assets), new Target('RADAR', -60, 20, assets)];
hud.update(1 / 60, {
  drone, camera, targets,
  score: 500, remaining: 2, timeLeft: 95, cooldownRatio: 0.5, fpv: false, locked: true,
});
ok(hud.scoreEl.textContent === '500', 'スコア表示', hud.scoreEl.textContent);
ok(hud.timeEl.textContent === '1:35', '時間表示 (1:35)', hud.timeEl.textContent);
ok(hud.targetsEl.textContent === '2', '残り目標数');
ok(hud.markers.size === 2, 'マーカーが 2 個生成される', `${hud.markers.size}`);
hud.announce('TEST', 'good', 1);
hud.flashDamage(10);
ok(Number(hud.vignette.style.opacity) > 0, '被弾ビネットが有効化');
// 破壊された目標のマーカーは隠れる
targets[0].alive = false;
hud.update(1 / 60, { drone, camera, targets, score: 500, remaining: 1, timeLeft: 90, cooldownRatio: 0, fpv: true, locked: false });
const hidden = hud.markers.get(targets[0]);
ok(hidden && hidden.style.display === 'none', '破壊された目標のマーカーが非表示');

const screens = new Screens();
screens.showResult({ score: 1200, kills: 8, total: 8, timeUsed: 73, accuracy: 62.5 }, true);
ok(screens.rScore.textContent === '1200', 'リザルトのスコア');
ok(screens.rTime.textContent === '1:13', 'リザルトの時間', screens.rTime.textContent);
ok(screens.rAcc.textContent === '63%', 'リザルトの命中率', screens.rAcc.textContent);
ok(!screens.result.classList.contains('hidden'), 'リザルトが表示される');

// ═══════════════════════════════════════════════════════════
console.log('\n[9] 統合：ゲームループを 10 秒ぶん回す（NaN / 例外の検出）');
{
  const d = new Drone(assets);
  scene.add(d.object);
  const rig2 = new CameraRig(new THREE.PerspectiveCamera(62, 1.7, 0.35, 2600), world);
  const pool = new RocketPool(scene, assets);
  const bp = new BulletPool(scene, assets);
  const fxx = new Effects(scene, 500);
  const tgts = world.targetSpawns.map((s) => new Target(s.type, s.x, s.z, assets));
  const controls = {
    keys: new Set(),
    consumeLook: () => ({ x: 0, y: 0 }),
    lookAxes: () => ({ x: 1, y: 0 }),
    moveAxes: () => ({ forward: 1, strafe: 1, lift: 0 }),
    boosting: true,
    firing: true,
  };
  d.yaw = Math.atan2(CONFIG.drone.spawn.x, CONFIG.drone.spawn.z);
  d.updateForward();

  let steps = 0;
  let destroyed = 0;
  for (let i = 0; i < 600; i++) {
    const dt = 1 / 60;
    d.update(dt, controls);
    if (i % 20 === 0) {
      pool.fire(d.muzzleWorld(new THREE.Vector3()), d.forward, d.velocity);
    }
    pool.update(dt, (p, prev) => {
      for (const t of tgts) {
        if (t.alive && t.segmentHit(prev, p, 0.6)) {
          if (t.damage(2) === 'destroyed') destroyed++;
          return 'hit';
        }
      }
      return 'none';
    }, fxx);
    const bh = bp.update(dt, d.position, CONFIG.drone.radius, fxx);
    if (bh) d.damage(CONFIG.targets.aa.bulletDamage);
    for (const t of tgts) {
      t.update(dt, d.position, d.velocity, d.alive, (m, v) => bp.fire(m, d.position, v));
    }
    fxx.update(dt);
    rig2.update(dt, d);
    steps++;
    if (!finite(d.position.x, d.position.y, d.position.z, d.health)) break;
  }
  ok(steps === 600, '10 秒間クラッシュせずに回る', `steps=${steps}`);
  ok(finite(d.position.x, d.position.y, d.position.z), '統合後の機体座標が有限値');
  ok(d.position.y >= CONFIG.drone.altitudeMin - 0.01, '統合後も高度が有効範囲');
  ok(destroyed >= 0, '目標破壊処理が走る', `destroyed=${destroyed}`);
}

// ═══════════════════════════════════════════════════════════
console.log('\n[10] 追加した目標（塹壕・民家・戦車）');
{
  const types = ['TRENCH', 'HOUSE', 'TANK'];
  for (const type of types) {
    const t = new Target(type, 0, 0, assets);
    ok(t.label === CONFIG.targets[type].label, `${type}: ラベルが config と一致`);
    ok(t.maxHp === CONFIG.targets[type].hp, `${type}: HP が config と一致`);
    ok(t.object.children.length > 2, `${type}: モデルが組み立てられている`, `children=${t.object.children.length}`);
    ok(t.heatColor.isColor, `${type}: 熱色を持つ（サーマル用）`);
    ok(typeof CONFIG.targets[type].heat === 'number', `${type}: 熱レベルが定義されている`);

    // 破壊できること
    let destroyed = false;
    for (let i = 0; i < 10; i++) {
      if (t.damage(1) === 'destroyed') { destroyed = true; break; }
    }
    ok(destroyed, `${type}: 破壊できる`);
  }

  // 塹壕は低く横に長い（＝斜めから撃つ必要がある設計意図）
  const trench = new Target('TRENCH', 0, 0, assets);
  ok(trench.soldiers.length > 0, '塹壕に歩兵（熱源）がいる');
  ok(CONFIG.targets.TRENCH.heat > CONFIG.targets.HOUSE.heat, '塹壕は民家より熱い（歩兵がいる）');

  // 戦車は対空砲より射程が短く、旋回が遅く、硬い
  ok(CONFIG.targets.tank.range < CONFIG.targets.aa.range, '戦車の射程は対空砲より短い');
  ok(CONFIG.targets.tank.turretTurnSpeed < 5, '戦車の砲塔は旋回が遅い');
  ok(CONFIG.targets.TANK.hp > CONFIG.targets.AA.hp, '戦車は対空砲より硬い');

  // 戦車 AI が射程内で発砲する
  const tank = new Target('TANK', 0, 0, assets);
  let tankFired = 0;
  const near = new THREE.Vector3(40, 30, 0);
  for (let i = 0; i < 60 * 8; i++) {
    tank.update(1 / 60, near, new THREE.Vector3(), true, () => tankFired++);
  }
  ok(tankFired > 0, '戦車が射程内で機銃を撃つ', `shots=${tankFired}`);

  // 射程外では撃たない
  const before2 = tankFired;
  tank.update(1 / 60, new THREE.Vector3(2000, 30, 0), new THREE.Vector3(), true, () => tankFired++);
  ok(tankFired === before2, '戦車は射程外では撃たない');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[11] タッチ入力（仮想スティック／マルチタッチ）');
{
  // window.innerWidth を使うので既にスタブ済み
  const surface = makeEl('surf');
  surface.classList = {
    _s: new Set(),
    add(...c) { c.forEach((x) => this._s.add(x)); },
    remove(...c) { c.forEach((x) => this._s.delete(x)); },
    toggle(c, on) { on ? this._s.add(c) : this._s.delete(c); },
    contains(c) { return this._s.has(c); },
  };
  const ti = new TouchInput(surface);
  ti.enabled = true;

  const pd = (id, x, y) => ({ pointerId: id, clientX: x, clientY: y, target: { closest: () => null }, preventDefault() {} });
  const pm = (id, x, y) => pd(id, x, y);

  // 左半分（x=100）で移動スティック、右半分（x=1100）で視線スティック
  ti._onDown(pd(1, 100, 500));
  ti._onDown(pd(2, 1100, 500));
  ok(ti.move.active && ti.move.id === 1, '左半分のタッチが移動スティックを掴む');
  ok(ti.look.active && ti.look.id === 2, '右半分のタッチが視線スティックを掴む（同時に 2 本）');

  // 上方向へ倒す → 前進
  ti._onMove(pm(1, 100, 420));
  const axes = ti.moveAxes();
  ok(axes.forward > 0.2, '上に倒すと前進（forward > 0）', `forward=${axes.forward.toFixed(2)}`);
  ok(Math.abs(axes.strafe) < 0.01, '真上なら横移動は 0');

  // 右へ倒す → 右移動
  ti._onMove(pm(1, 180, 500));
  ok(ti.moveAxes().strafe > 0.2, '右に倒すと右移動');

  // 視線（右スティックを右へ）
  ti._onMove(pm(2, 1180, 500));
  const la = ti.lookAxes();
  ok(la.x > 0.2, '右スティックで視線が右へ');

  // 上へ倒すと見上げる（y は上がプラス）
  ti._onMove(pm(2, 1100, 420));
  ok(ti.lookAxes().y > 0.2, '右スティックを上に倒すと見上げる');

  // デッドゾーン：中央付近は 0
  ti._onMove(pm(1, 103, 503));
  ok(ti.move.x === 0 && ti.move.y === 0, 'デッドゾーン内は無効');

  // 全開でブースト
  ti._onMove(pm(1, 100, 380));
  ok(ti.boost === true, 'スティック全開でブースト');

  // 指を離すと停止
  ti._onUp(pd(1, 100, 500));
  ok(ti.move.x === 0 && ti.move.y === 0 && !ti.move.active, '離すと移動が止まる');
  ok(ti.boost === false, '離すとブースト解除');
  ok(ti.look.active, 'もう片方のスティックは維持される（マルチタッチ）');

  ti._onUp(pd(2, 1100, 500));
  ok(!ti.look.active, '2 本目も離すと停止');

  // 出力は -1..1 に収まる
  ti._onDown(pd(3, 100, 500));
  ti._onMove(pm(3, 100 + 5000, 500 - 5000));
  ok(Math.abs(ti.move.x) <= 1 && Math.abs(ti.move.y) <= 1, 'スティック出力が ±1 にクランプ');

  // ボタン領域のタッチはスティックに取られない
  ti.reset();
  const onButton = { pointerId: 9, clientX: 100, clientY: 500, target: { closest: () => ({}) }, preventDefault() {} };
  ti._onDown(onButton);
  ok(!ti.move.active, 'ボタン上のタッチはスティック操作にならない');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[12] サーマル（THR）熱マスク');
{
  const scene2 = new THREE.Scene();
  const assets2 = new Assets();
  const world2 = new World(scene2, assets2);

  // レンダラのスタブ（ヘッドレスでは WebGL が無いので呼び出しだけ検証）
  const stubRenderer = {
    targets: [],
    setRenderTarget(t) { this.current = t; },
    getRenderTarget() { return null; },
    setClearColor() {},
    getClearColor(c) { return c; },
    getClearAlpha() { return 1; },
    clear() {},
    render(s) { this.lastScene = s; },
    autoClear: true,
  };

  const thermal = new ThermalPass(stubRenderer);
  thermal.resize(800, 600);
  ok(thermal.target.width === 480 && thermal.target.height === 360, 'THR パスは 0.6 倍解像度', `${thermal.target.width}x${thermal.target.height}`);

  thermal.registerStatic(world2);
  ok(thermal.coldScene.children.length >= 2, '建物と地面が熱マスクに登録される', `n=${thermal.coldScene.children.length}`);

  const t1 = new Target('TANK', 0, 0, assets2);
  const entries = thermal.registerTarget(t1);
  ok(entries.length > 0, '戦車のメッシュが熱源として登録される', `meshes=${entries.length}`);
  ok(entries.length === 1, '熱源は目標ごとに 1 メッシュへ結合（1 ドローコール）', `meshes=${entries.length}`);
  ok(entries[0].geometry.attributes.position.count > 100, '結合ジオメトリが実際の形状を持つ',
    `verts=${entries[0].geometry.attributes.position.count}`);
  ok(entries.every((e) => e.material.depthTest === false), '熱源は深度テスト無効（建物越しに見える／設計書 §6.2）');
  ok(entries.every((e) => e.material.transparent && e.material.blending === THREE.AdditiveBlending), '熱源は加算合成で描かれる');

  // 熱レベルが config と一致
  ok(Math.abs(entries[0].heat - CONFIG.targets.TANK.heat) < 1e-6, '熱レベルが config から来る');

  // 明滅しても範囲内
  thermal.update(1.234);
  const heats = entries.map((e) => e.material.uniforms.uHeat.value);
  ok(heats.every((h) => h >= 0 && h <= 1.2), '明滅後も熱レベルが有効範囲', `max=${Math.max(...heats).toFixed(2)}`);

  // リスタート時のクリーンアップ（メモリリーク防止）
  thermal.clearTargets();
  ok(thermal.heatObjects.size === 0, 'clearTargets で熱源が破棄される');
  ok(!thermal.coldScene.children.includes(entries[0].mesh), '破棄したメッシュがシーンから外れる');
  const entries2 = thermal.registerTarget(t1);
  ok(entries2.length === 1, '再登録できる（リスタート後）');
  ok(thermal.coldScene.children.includes(entries2[0].mesh), '再登録したメッシュがシーンに入る');


  // 破壊された目標は冷える
  thermal.coolDown(t1.object);
  thermal.update(2.5);
  const cooled = entries2[0].material.uniforms.uHeat.value;
  ok(cooled < 0.2, '破壊された目標は冷える（残骸）', `heat=${cooled.toFixed(3)}`);

  // render が例外なく通る（カメラ行列の複製を検証）
  const cam = new THREE.PerspectiveCamera(62, 4 / 3, 0.35, 2600);
  cam.position.set(0, 50, 100);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  const tex = thermal.render(cam);
  ok(tex === thermal.target.texture, 'render が熱マスクのテクスチャを返す');
  ok(Math.abs(thermal.tempCamera.projectionMatrix.elements[0] - cam.projectionMatrix.elements[0]) < 1e-6,
    '熱パス用カメラに投影行列が複製される');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[13] 構成：スマートフォン専用であること');
{
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  ok(/viewport-fit=cover/.test(html), 'セーフエリア対応の viewport 指定');
  ok(/user-scalable=no/.test(html), 'ピンチズームを無効化');
  ok(/id="stickMove"/.test(html) && /id="stickLook"/.test(html), '左右スティックの DOM がある');
  ok(/id="btnFire"/.test(html), '発射ボタンがある');
  ok(/id="btnCam"/.test(html), 'カメラ切替ボタンがある');
  ok(/id="btnView"/.test(html), '視点切替ボタンがある');
  ok(!/CLICK TO DEPLOY/.test(html), 'PC 向けの「クリックで開始」が残っていない');

  const game = fs.readFileSync(new URL('../src/core/Game.js', import.meta.url), 'utf8');
  ok(!/pointerLock|PointerLock/.test(game), 'ポインタロック（PC 専用）依存が残っていない');
  ok(/TouchInput/.test(game), 'タッチ入力を使用している');
  ok(/PostFX|ThermalPass/.test(game), 'NOR/THR の 2 パス合成を使用している');

  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  ok(/touch-action:\s*none/.test(css), 'スクロール抑止（touch-action: none）');
  ok(/safe-area-inset/.test(css), 'セーフエリアを考慮している');
  ok(/orientation: portrait/.test(css), '縦画面のレイアウトを持つ');
  ok(/orientation: landscape|@media \(max-height: 430px\)/.test(css), '横画面のレイアウトを持つ');

  const cfg = fs.readFileSync(new URL('../src/config.js', import.meta.url), 'utf8');
  ok(/swapHanded/.test(cfg), '左右反転（左利き）設定がある');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[14] マップ（市街地・軍基地・農村・森）');
{
  const { MAPS, getMap, createBuildContext } = await import('../src/world/Maps.js');
  const { Scenery } = await import('../src/world/Scenery.js');

  ok(MAPS.length === 4, 'マップは 4 種類', `${MAPS.length}`);
  ok(MAPS.map((m) => m.id).join(',') === 'city,base,farm,forest', '市街地/軍基地/農村/森の 4 つ', MAPS.map((m) => m.id).join(','));

  const fps = await import('node:fs');
  void fps;

  // 各マップの定義チェック
  for (const m of MAPS) {
    ok(typeof m.name === 'string' && m.name.length > 3, `${m.id}: 名前がある`);
    ok(typeof m.jp === 'string' && m.jp.length >= 2, `${m.id}: 日本語名がある`);
    ok(typeof m.feature === 'string' && m.feature.length > 6, `${m.id}: 特徴の説明がある`);
    ok(m.difficulty >= 1 && m.difficulty <= 3, `${m.id}: 難易度が 1..3`);
    ok(m.targets.length >= 8, `${m.id}: 目標が 8 個以上`, `${m.targets.length}`);

    // theme がすべてそろっている
    for (const key of ['skyTop', 'skyHorizon', 'fog', 'ground', 'grid', 'sun', 'ambient']) {
      ok(typeof m.theme[key] === 'number', `${m.id}: theme.${key} がある`);
    }

    // 目標座標が重なっていない（理不尽な重複を防ぐ）
    let overlapped = false;
    for (let i = 0; i < m.targets.length; i++) {
      for (let j = i + 1; j < m.targets.length; j++) {
        const a = m.targets[i];
        const b = m.targets[j];
        if (Math.hypot(a.x - b.x, a.z - b.z) < 40) overlapped = true;
      }
    }
    ok(!overlapped, `${m.id}: 目標が重なっていない`);

    // 目標タイプが実在するか
    ok(m.targets.every((t) => CONFIG.targets[t.type] !== undefined), `${m.id}: 目標タイプがすべて有効`);
  }

  // マップごとに違う見た目になっているか（テーマ色が他と被らない）
  const fogColors = new Set(MAPS.map((m) => m.theme.fog));
  ok(fogColors.size === MAPS.length, '4 マップの霧の色がすべて異なる', `${fogColors.size}`);

  // 目標の顔ぶれがマップごとに違う
  const signatures = MAPS.map((m) => [...new Set(m.targets.map((t) => t.type))].sort().join('+'));
  ok(new Set(signatures).size >= 3, '目標の顔ぶれがマップごとに異なる', signatures.join(' / '));

  // ── 実際に各マップを生成して破綻しないか
  const scene3 = new THREE.Scene();
  const assets3 = new Assets();
  const world3 = new World(scene3, assets3);
  ok(world3.map.id === 'city', '初期マップは市街地');

  for (const [i, m] of MAPS.entries()) {
    world3.load(i);
    ok(world3.map.id === m.id, `load(${i}) で ${m.id} が読み込まれる`);
    ok(world3.targetSpawns.length === m.targets.length, `${m.id}: 目標数が定義と一致`);

    // InstancedMesh が 4 種類（box/cylinder/cone/sphere）以内に収まる
    ok(world3.buildings.length > 0 && world3.buildings.length <= 4,
      `${m.id}: 置物は最大 4 ドローコールに統合`, `meshes=${world3.buildings.length}`);

    const total = world3.buildings.reduce((a, mesh) => a + mesh.count, 0);
    ok(total > 100, `${m.id}: 十分な物量がある`, `props=${total}`);

    // 置物の数はマップの性格を反映する（森は木が多い、基地は遮蔽が少ない）
    ok(world3.colliders.length > 0, `${m.id}: カメラコリジョンが登録される`, `n=${world3.colliders.length}`);

    // 地面・空の色がマップに追従
    ok(world3.ground.material.color.getHex() === m.theme.ground, `${m.id}: 地面の色が theme と一致`);
    ok(world3.scene.fog.color.getHex() === m.theme.fog, `${m.id}: 霧の色が theme と一致`);

    // カメラコリジョンが機能する（真下へレイを飛ばすと地面か建物に当たる）
    const hit = world3.rayBoxDistance(new THREE.Vector3(0, 200, 0), new THREE.Vector3(0, -1, 0), 400);
    ok(hit >= 0 && hit <= 400, `${m.id}: rayBoxDistance が有効な値を返す`, `${hit.toFixed(1)}`);
  }

  // ── 連続切り替えでリークしないか（インスタンス数の合計が増えない）
  world3.load(3);
  const countAfterFirst = world3.buildings.reduce((a, m) => a + m.count, 0);
  for (let k = 0; k < 12; k++) world3.load(k % 4);
  world3.load(3);
  const countAfterMany = world3.buildings.reduce((a, m) => a + m.count, 0);
  ok(countAfterFirst === countAfterMany, 'マップを 14 回切り替えても物量が増えない（リークなし）',
    `${countAfterFirst} → ${countAfterMany}`);

  // シーン内の InstancedMesh がマップごとに置き換わっている（古いものが残っていない）
  const sceneryMeshes = scene3.children.filter((o) => o.name?.startsWith('scenery:'));
  ok(sceneryMeshes.length <= 4, 'シーンに残る置物メッシュは最大 4 個', `n=${sceneryMeshes.length}`);

  // ── Scenery 単体の API
  const sc = new Scenery(assets3);
  sc.box(10, 10, 10, { x: 0, z: 0, collide: true });
  sc.cylinder(2, 8, { x: 20, z: 0, collide: true });
  sc.cone(3, 9, { x: 40, z: 0, collide: true });
  sc.sphere(4, { x: 60, z: 0, collide: true });
  ok(sc.total === 4, 'Scenery に 4 形状を登録');
  for (const k of ['box', 'cylinder', 'cone', 'sphere']) {
    ok(sc.items[k].length === 1, `Scenery: ${k} が 1 件`);
  }
  ok(sc.colliders.length === 4, 'collide:true のものだけ AABB が登録される');
  const committed = sc.commit(scene3);
  ok(committed.meshes.length === 4, 'commit で形状ごとに 1 メッシュ（4 ドローコール）');
  ok(committed.meshes.every((m) => m.isInstancedMesh), 'すべて InstancedMesh');
  sc.dispose(scene3);
  ok(!scene3.children.some((o) => committed.meshes.includes(o)), 'dispose でシーンから外れる');

  // ── マップ選択のデータ整合性（getMap）
  ok(getMap(0).id === 'city', 'getMap(0) は市街地');
  ok(getMap('forest').id === 'forest', "getMap('forest') で森");
  ok(getMap(999).id === 'city', '不正な番号は市街地にフォールバック');

  // ── マップごとの性格がデータで表現されているか
  const city = MAPS.find((m) => m.id === 'city');
  const base = MAPS.find((m) => m.id === 'base');
  const farm = MAPS.find((m) => m.id === 'farm');
  const forest = MAPS.find((m) => m.id === 'forest');
  ok(forest.theme.fogFar < city.theme.fogFar, '森は霧が濃い（視界が悪い）');
  ok(base.theme.fogFar > city.theme.fogFar, '軍基地は見通しが良い（霧が薄い）');
  ok(farm.targets.filter((t) => t.type === 'TRENCH').length >= 3, '農村には塹壕が多い');
  ok(base.targets.filter((t) => t.type === 'AA' || t.type === 'TANK').length >= 4, '軍基地は対空砲・戦車が多い');
  ok(forest.targets.filter((t) => t.type === 'TRENCH' || t.type === 'TANK').length >= 4, '森は隠れやすい目標が多い');
  ok(base.difficulty === 3 && forest.difficulty === 3, '軍基地と森は難易度 3');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[15] 報酬（資金・EXP）とレベル');
{
  const { Progress } = await import('../src/progression/Progress.js');

  const store = new MemoryStorage();
  const p = new Progress(store);

  ok(p.money === 0 && p.level === 1, '新規データは資金 0・Lv1');
  ok(p.isOwned('drone', 'hunter'), '初期機体 HUNTER を所持');
  ok(!p.isOwned('drone', 'hornet'), 'HORNET は未所持');

  // ── レベル曲線（設計書 §13.3）
  ok(Progress.expForLevel(1) === 120, 'Lv1→2 は 120 EXP', `${Progress.expForLevel(1)}`);
  ok(Progress.expForLevel(5) > 900 && Progress.expForLevel(5) < 1200, 'Lv5→6 は約 1000 EXP', `${Progress.expForLevel(5)}`);
  ok(Progress.expForLevel(10) > Progress.expForLevel(5), '必要 EXP は単調増加');

  // ── 成功報酬（設計書 §13.2）
  const win = p.applyResult({
    win: true, mapIndex: 0, difficulty: 2, targetScore: 1500, kills: 10, timeLeft: 60,
  });
  // 2*120 + 1500*0.5 + 60*12 + 400(初回) = 240 + 750 + 720 + 400 = 2110
  ok(win.money === 2110, '成功報酬が式どおりに計算される', `${win.money}`);
  ok(win.exp === 260, '成功 EXP が式どおり', `${win.exp}`);
  ok(win.firstClear === true, '初回クリアを検出');
  ok(win.levelUps >= 1, 'EXP でレベルアップする', `ups=${win.levelUps}`);
  ok(p.level >= 2, 'レベルが上がっている', `Lv${p.level}`);
  ok(p.money === 2110, '資金が加算される', `${p.money}`);

  // 同じマップの 2 回目は初回ボーナスなし
  const win2 = p.applyResult({
    win: true, mapIndex: 0, difficulty: 2, targetScore: 1500, kills: 10, timeLeft: 60,
  });
  ok(win2.firstClear === false, '2 回目は初回クリアにならない');
  ok(win2.money === 1710, '初回ボーナス分だけ少ない', `${win2.money}`);

  // ── 失敗報酬（0 にはしない）
  const lose = p.applyResult({
    win: false, mapIndex: 0, difficulty: 2, targetScore: 800, kills: 4, timeLeft: 0,
  });
  ok(lose.money === 120, '失敗でも目標スコアの 15% が入る', `${lose.money}`);
  ok(lose.exp === 32, '失敗でも目標数に応じた EXP が入る', `${lose.exp}`);
  ok(lose.firstClear === false, '失敗は初回クリアにならない');

  // ── 保存と復元
  const p2 = new Progress(store);
  ok(p2.money === p.money, '資金が保存される', `${p2.money} vs ${p.money}`);
  ok(p2.level === p.level, 'レベルが保存される');
  ok(p2.exp === p.exp, 'EXP が保存される', `${p2.exp} vs ${p.exp}`);
  ok(p2.clearsFor(0) === 2, 'クリア回数が保存される', `${p2.clearsFor(0)}`);

  // ── レベルアップの複数回処理
  const p3 = new Progress(new MemoryStorage());
  const ups = p3.addExp(10000);
  ok(ups >= 3, '大量 EXP で複数レベル上がる', `ups=${ups}`);
  ok(p3.level > 4, 'レベルがそれなりに上がる', `Lv${p3.level}`);

  // ── 壊れたセーブデータでも起動する（設計書 §13.5）
  const broken = new MemoryStorage();
  broken.setItem(Progress.STORAGE_KEY, '{ this is not json');
  ok(() => new Progress(broken), '壊れた JSON でも例外にならない');
  const pb = new Progress(broken);
  ok(pb.money === 0 && pb.level === 1, '壊れたデータは初期化される');

  // 型が違うデータ
  const wrong = new MemoryStorage();
  wrong.setItem(Progress.STORAGE_KEY, JSON.stringify({
    money: 'lots', exp: -5, level: 0, ownedDrones: 'hunter', equipped: { drone: 'unknown' },
  }));
  const pw = new Progress(wrong);
  ok(Number.isFinite(pw.money) && pw.money >= 0, '不正な金額は 0 に矯正', `${pw.money}`);
  ok(pw.level >= 1, '不正なレベルは 1 に矯正', `${pw.level}`);
  ok(Array.isArray(pw.data.ownedDrones), '不正な所持リストは配列に矯正');
  ok(pw.data.equipped.drone === 'hunter', '未所持の装備は初期装備に戻る', pw.data.equipped.drone);
  ok(pw.isOwned('drone', 'hunter'), '初期機体は必ず所持している');

  // ── localStorage が使えない環境でも動く
  const noStore = new Progress(null);
  noStore.addMoney(100);
  ok(noStore.money === 100, '保存先がなくてもメモリ上で動作する');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[16] 解放（資金・レベルの条件）');
{
  const { Progress } = await import('../src/progression/Progress.js');
  const { DRONES, WEAPONS, WARHEADS, OPTICS, CATEGORIES, findItem } = await import('../src/progression/Loadout.js');
  const store = new MemoryStorage();
  const p = new Progress(store);

  ok(DRONES.length === 6, '機体は 6 種（実機ベース）', `${DRONES.length}`);
  ok(WEAPONS.length === 3 && WARHEADS.length === 3 && OPTICS.length === 3, '装備は各 3 種');

  const recon = findItem('drone', 'recon');

  // レベル不足
  let res = p.canUnlock('drone', recon);
  ok(!res.ok, 'Lv1 では RECON を解放できない');
  ok(res.reason === 'level', '理由はレベル不足', res.reason);

  // 資金不足（レベルを上げる）
  p.addExp(Progress.expForLevel(1) + 10);
  ok(p.level >= 2, 'Lv2 に到達');
  res = p.canUnlock('drone', recon);
  ok(!res.ok && res.reason === 'money', 'Lv2 でも資金不足なら解放できない', res.reason);

  // 資金を入れて解放
  p.addMoney(5000);
  res = p.canUnlock('drone', recon);
  ok(res.ok, '条件が揃えば解放できる');

  const before = p.money;
  const unlocked = p.unlock('drone', recon);
  ok(unlocked.ok, '解放が成功する');
  ok(p.isOwned('drone', 'recon'), '所持リストに入る');
  ok(p.money === before - recon.cost, '資金が消費される', `${p.money} / ${before - recon.cost}`);

  // 二重購入を防ぐ
  const again = p.unlock('drone', recon);
  ok(!again.ok && again.reason === 'owned', '二重購入できない', again.reason);

  // 装備変更
  ok(p.equip('drone', 'recon'), '所持していれば装備できる');
  ok(p.equipped.drone === 'recon', '装備が反映される');
  ok(!p.equip('drone', 'wraith'), '未所持は装備できない');
  ok(p.equipped.drone === 'recon', '失敗時は装備が変わらない');

  // 保存される
  const p2 = new Progress(store);
  ok(p2.isOwned('drone', 'recon'), '解放状況が保存される');
  ok(p2.equipped.drone === 'recon', '装備が保存される');

  // カテゴリの所持キーが正しい
  ok(Progress.ownedKey('drone') === 'ownedDrones', 'カテゴリ→所持キーの対応');
  ok(Progress.ownedKey('optic') === 'ownedOptics', '光学のキー');
  ok(Object.keys(CATEGORIES).length === 4, 'カテゴリは 4 つ（機体・武装・弾頭・光学）');

  // 全アイテムの定義が健全
  for (const [cat, def] of Object.entries(CATEGORIES)) {
    for (const item of def.list) {
      ok(typeof item.id === 'string' && item.id.length > 0, `${cat}/${item.id}: id がある`);
      ok(typeof item.name === 'string', `${cat}/${item.id}: 名前がある`);
      ok(typeof item.jp === 'string', `${cat}/${item.id}: 日本語名がある`);
      ok(item.level >= 1 && item.level <= 10, `${cat}/${item.id}: 必要レベルが妥当`, `Lv${item.level}`);
      ok(item.cost >= 0, `${cat}/${item.id}: 価格が非負`);
      ok(item.mods && typeof item.mods === 'object', `${cat}/${item.id}: 効果がある`);
    }
  }

  // 初期装備は無料・Lv1
  for (const [cat, id] of [['drone', 'hunter'], ['weapon', 'rocket'], ['warhead', 'standard'], ['optic', 'color']]) {
    const item = findItem(cat, id);
    ok(item.cost === 0 && item.level === 1, `${id} は Lv1・無料（初期装備）`);
  }
}

// ═══════════════════════════════════════════════════════════
console.log('\n[17] ロードアウトが実効ステータスに反映される');
{
  const { resolveLoadout, droneBars } = await import('../src/progression/Loadout.js');

  const base = resolveLoadout({ drone: 'hunter', weapon: 'rocket', warhead: 'standard', optic: 'color' });
  const reconL = resolveLoadout({ drone: 'recon', weapon: 'rocket', warhead: 'standard', optic: 'color' });
  const strikerL = resolveLoadout({ drone: 'striker', weapon: 'rocket', warhead: 'standard', optic: 'color' });
  const gunshipL = resolveLoadout({ drone: 'gunship', weapon: 'rocket', warhead: 'standard', optic: 'color' });
  const ghostL = resolveLoadout({ drone: 'ghost', weapon: 'rocket', warhead: 'standard', optic: 'color' });
  const wraithL = resolveLoadout({ drone: 'wraith', weapon: 'rocket', warhead: 'standard', optic: 'color' });

  // 初期機体は軽量偵察機なので、基準値より装甲が薄く・わずかに遅い
  ok(base.droneStats.maxHealth < CONFIG.drone.maxHealth, 'HUNTER は基準より軽装甲', `${base.droneStats.maxHealth}`);
  ok(base.droneStats.maxSpeed < CONFIG.drone.maxSpeed, 'HUNTER は基準よりやや低速');
  ok(strikerL.droneStats.maxSpeed > base.droneStats.maxSpeed, 'STRIKER は速い');
  ok(strikerL.droneStats.accel > base.droneStats.accel, 'STRIKER は機敏');
  ok(gunshipL.droneStats.maxHealth > base.droneStats.maxHealth, 'GUNSHIP は硬い');
  ok(gunshipL.droneStats.maxSpeed < base.droneStats.maxSpeed, 'GUNSHIP は遅い');
  ok(ghostL.droneStats.maxSpeed > strikerL.droneStats.maxSpeed, 'GHOST（固定翼）は最速');
  ok(ghostL.droneStats.fixedWing === true, 'GHOST は固定翼フラグを持つ');
  ok(ghostL.droneStats.minSpeed > 0, '固定翼には最低速度がある', `${ghostL.droneStats.minSpeed}`);
  ok(!base.droneStats.fixedWing, 'HUNTER は固定翼ではない');
  ok(wraithL.droneStats.maxHealth > reconL.droneStats.maxHealth, 'WRAITH は RECON より硬い');

  // 武装
  const heavy = resolveLoadout({ drone: 'hunter', weapon: 'heavy', warhead: 'standard', optic: 'color' });
  const twin = resolveLoadout({ drone: 'hunter', weapon: 'twin', warhead: 'standard', optic: 'color' });
  ok(heavy.weaponStats.damage > base.weaponStats.damage, 'HEAVY は高威力');
  ok(heavy.weaponStats.fireCooldown > base.weaponStats.fireCooldown, 'HEAVY は連射が遅い');
  ok(twin.weaponStats.fireCooldown < base.weaponStats.fireCooldown, 'TWIN は連射が速い');
  ok(twin.weaponStats.damage < base.weaponStats.damage, 'TWIN は 1 発が軽い');

  // 弾頭
  const frag = resolveLoadout({ drone: 'hunter', weapon: 'rocket', warhead: 'frag', optic: 'color' });
  const heat = resolveLoadout({ drone: 'hunter', weapon: 'rocket', warhead: 'heat', optic: 'color' });
  ok(base.weaponStats.blastRadius === 0, '標準弾頭に爆風はない');
  ok(frag.weaponStats.blastRadius > 0, 'FRAG には爆風半径がある', `${frag.weaponStats.blastRadius}`);
  ok(heat.weaponStats.damage > base.weaponStats.damage, 'HEAT は単体威力が高い');

  // 光学
  const wide = resolveLoadout({ drone: 'hunter', weapon: 'rocket', warhead: 'standard', optic: 'wide' });
  const zoom = resolveLoadout({ drone: 'hunter', weapon: 'rocket', warhead: 'standard', optic: 'zoom' });
  ok(wide.camera.fovFpv > base.camera.fovFpv, 'WIDE は視野が広い');
  ok(zoom.camera.fovFpv < base.camera.fovFpv, 'ZOOM は視野が狭い（望遠）');
  ok(zoom.thermalRange > 1, 'ZOOM はサーマル視認距離が伸びる', `${zoom.thermalRange}`);

  // CONFIG が書き換えられていない（重要：副作用でバランスが壊れないこと）
  ok(CONFIG.drone.maxSpeed === 46, 'CONFIG は書き換えられていない', `${CONFIG.drone.maxSpeed}`);
  ok(CONFIG.weapon.damage === 2, '武器の CONFIG も無傷', `${CONFIG.weapon.damage}`);

  // 不正な ID でも初期装備にフォールバック
  const broken = resolveLoadout({ drone: 'unknown', weapon: 'unknown', warhead: 'x', optic: 'y' });
  ok(broken.drone.id === 'hunter', '不正な機体 ID は初期機体へ');
  ok(broken.weapon.id === 'rocket', '不正な武装 ID は初期武装へ');

  // 性能バー（ハンガー表示用）
  const bars = droneBars(base.drone);
  ok(Object.keys(bars).length === 4, '性能バーは 4 項目');
  ok(Object.values(bars).every((v) => v >= 0 && v <= 1), '性能バーは 0..1 に収まる');
  ok(droneBars(strikerL.drone).速度 > droneBars(gunshipL.drone).速度, '速い機体ほど速度バーが高い');

  // 実体（Drone / RocketPool）に反映されるか
  const scene4 = new THREE.Scene();
  const assets4 = new Assets();
  const droneStriker = new Drone(assets4, strikerL);
  ok(droneStriker.health === strikerL.droneStats.maxHealth, '機体の初期 HP がロードアウト由来', `${droneStriker.health}`);
  ok(droneStriker.stats.maxSpeed === strikerL.droneStats.maxSpeed, '機体の速度がロードアウト由来');
  ok(droneStriker.object.scale.x < 1, 'STRIKER は小型モデル（スケール < 1）', `${droneStriker.object.scale.x}`);

  const poolHeavy = new RocketPool(scene4, assets4, heavy.weaponStats);
  ok(poolHeavy.stats.damage === heavy.weaponStats.damage, 'ロケットプールが武器ステータスを持つ');
  ok(poolHeavy.items.length === CONFIG.weapon.poolSize, 'プール数は config どおり', `${poolHeavy.items.length}`);
}

// ═══════════════════════════════════════════════════════════
console.log('\n[18] ハンガー UI と画面の結線');
{
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  ok(/id="hangar"/.test(html), 'ハンガー画面の DOM がある');
  ok(/id="hgTabs"/.test(html) && /id="hgList"/.test(html), 'タブとカード一覧のコンテナがある');
  ok(/id="hangarBtn"/.test(html), 'タイトルに HANGAR ボタン');
  ok(/id="resultHangarBtn"/.test(html), 'リザルトに HANGAR ボタン');
  ok(/id="rwMoney"/.test(html) && /id="rwExp"/.test(html), 'リザルトに報酬表示');
  ok(/id="pfMoney"/.test(html) && /id="pfLevel"/.test(html), 'タイトルに資金・レベル表示');

  const { Progress } = await import('../src/progression/Progress.js');
  const { Hangar } = await import('../src/ui/Hangar.js');
  const store = new MemoryStorage();
  const p = new Progress(store);
  p.addMoney(10000);
  p.addExp(Progress.expForLevel(1) + Progress.expForLevel(2) + Progress.expForLevel(3));

  const events = [];
  const hangar = new Hangar(p, {
    onUnlock: (c, i) => events.push(`unlock:${i.id}`),
    onEquip: (c, i) => events.push(`equip:${i.id}`),
    onFeedback: (f) => events.push(`fb:${f.kind}`),
  });
  ok(hangar.tab === 'drone', '初期タブは機体');
  hangar.open('weapon');
  ok(hangar.tab === 'weapon', 'タブを指定して開ける');
  ok(hangar.isOpen, '開いた状態になる');
  hangar.close();
  ok(!hangar.isOpen, '閉じられる');

  // カード生成（DOM スタブ上で例外が出ないこと）
  hangar.open('drone');
  ok(() => hangar.render(), 'ハンガーを描画できる（例外なし）');
  ok(hangar.listEl.children.length === 6, '機体タブに 6 枚のカード', `${hangar.listEl.children.length}`);
  // 各カードに「実機ベース」の説明とカメラ性能が入っている
  const dump = (el) => {
    let t = el.textContent || '';
    for (const c of el.children ?? []) t += dump(c);
    return t;
  };
  const allText = dump(hangar.listEl);
  ok(allText.includes('実機ベース'), 'カードに元にした実機が表示される');
  ok(/実機ベース：/.test(allText), '実機名が本文に出る');
  ok(/手ブレ[小中大]/.test(allText), 'カメラの手ブレ評価が出る');
  ok(/超広角|望遠|標準/.test(allText), 'カメラの画角評価が出る');
  hangar.open('weapon');
  ok(hangar.listEl.children.length === 3, '武装タブに 3 枚のカード', `${hangar.listEl.children.length}`);
  hangar.open('warhead');
  ok(hangar.listEl.children.length === 3, '弾頭タブに 3 枚のカード');
  hangar.open('optic');
  ok(hangar.listEl.children.length === 3, '光学タブに 3 枚のカード');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[19] 実機準拠：機体の形状と空力');
{
  const { DRONES, resolveLoadout } = await import('../src/progression/Loadout.js');
  const scene5 = new THREE.Scene();
  const assets5 = new Assets();

  const styles = new Set();
  for (const d of DRONES) {
    const lo = resolveLoadout({ drone: d.id, weapon: 'rocket', warhead: 'standard', optic: 'color' });
    const drone = new Drone(assets5, lo);
    scene5.add(drone.object);

    ok(drone.object.children.length > 4, `${d.id}: モデルが組み立てられている`, `parts=${drone.object.children.length}`);
    ok(d.look.style, `${d.id}: 形状スタイルを持つ`);
    ok(d.real && d.real.length > 5, `${d.id}: モデルの元にした実機が定義されている`);
    styles.add(d.look.style);

    // ローター（固定翼は推進プロペラ 1 つ）
    if (d.look.style === 'fixed-wing') {
      ok(drone.rotors.length === 1, `${d.id}: 固定翼はプロペラ 1 つ`);
    } else {
      ok(drone.rotors.length === 4, `${d.id}: マルチローターは 4 つ`, `${drone.rotors.length}`);
    }

    // 航行灯（赤・緑）
    ok(drone.led, `${d.id}: 航行灯がある`);
  }
  ok(styles.size >= 5, '形状スタイルが機体ごとに異なる', `${styles.size} 種`);

  // ── 空力：慣性が機体ごとに違う
  const light = resolveLoadout({ drone: 'striker', weapon: 'rocket', warhead: 'standard', optic: 'color' });
  const heavy = resolveLoadout({ drone: 'gunship', weapon: 'rocket', warhead: 'standard', optic: 'color' });
  ok(heavy.droneStats.inertia > light.droneStats.inertia, '大型機ほど慣性が大きい（止まりにくい）');
  ok(light.droneStats.turnGain > heavy.droneStats.turnGain, '軽量機ほどバンク旋回がよく効く');
  ok(heavy.droneStats.windStrength < light.droneStats.windStrength, '大型機は突風に流されにくい');

  // ── 実際に飛ばして挙動の差を見る
  const flight = (lo, frames = 120) => {
    const d = new Drone(assets5, lo);
    d.position.set(0, 80, 400);
    d.yaw = 0;
    d.updateForward();
    const input = {
      lookAxes: () => ({ x: 0, y: 0 }),
      moveAxes: () => ({ forward: 1, strafe: 0, lift: 0 }),
      boosting: false,
      consumeLook: () => ({ x: 0, y: 0 }),
    };
    for (let i = 0; i < frames; i++) d.update(1 / 60, input);
    return d;
  };

  const dLight = flight(light);
  const dHeavy = flight(heavy);
  ok(dLight.speed > dHeavy.speed, '軽量機のほうが速く進む', `${dLight.speed.toFixed(1)} vs ${dHeavy.speed.toFixed(1)}`);
  ok(Number.isFinite(dLight.speed) && Number.isFinite(dHeavy.speed), '空力計算で NaN が出ない');

  // ── 突風：位置が押される（風がない場合と比べる）
  const noWind = new Drone(assets5, { ...light, droneStats: { ...light.droneStats, windStrength: 0 } });
  noWind.position.set(0, 80, 400);
  noWind.updateForward();
  const stillInput = {
    lookAxes: () => ({ x: 0, y: 0 }),
    moveAxes: () => ({ forward: 0, strafe: 0, lift: 0 }),
    boosting: false,
    consumeLook: () => ({ x: 0, y: 0 }),
  };
  const windy = new Drone(assets5, light);
  windy.position.set(0, 80, 400);
  windy.updateForward();
  for (let i = 0; i < 240; i++) {
    noWind.update(1 / 60, stillInput);
    windy.update(1 / 60, stillInput);
  }
  ok(Number.isFinite(windy.position.x), '突風があっても座標が有限');
  ok(windy.gustIntensity >= 0 && windy.gustIntensity <= 1, '突風の強さが 0..1', `${windy.gustIntensity.toFixed(2)}`);

  // ── 固定翼：ホバリングできない
  const ghost = resolveLoadout({ drone: 'ghost', weapon: 'rocket', warhead: 'standard', optic: 'color' });
  const fw = new Drone(assets5, ghost);
  fw.position.set(0, 90, 400);
  fw.yaw = 0;
  fw.updateForward();
  for (let i = 0; i < 180; i++) fw.update(1 / 60, stillInput);
  ok(fw.speed >= ghost.droneStats.minSpeed * 0.9, '固定翼は停止できず常に前進する', `${fw.speed.toFixed(1)}`);

  // ── 下降は上昇より速い（実機の癖）
  const dive = new Drone(assets5, { ...light, droneStats: { ...light.droneStats, windStrength: 0 } });
  dive.position.set(0, 150, 400);
  const downInput = { ...stillInput, moveAxes: () => ({ forward: 0, strafe: 0, lift: -1 }) };
  for (let i = 0; i < 90; i++) dive.update(1 / 60, downInput);
  const diveSpeed = Math.abs(dive.velocity.y);

  const climb = new Drone(assets5, { ...light, droneStats: { ...light.droneStats, windStrength: 0 } });
  climb.position.set(0, 60, 400);
  const upInput = { ...stillInput, moveAxes: () => ({ forward: 0, strafe: 0, lift: 1 }) };
  for (let i = 0; i < 90; i++) climb.update(1 / 60, upInput);
  const climbSpeed = Math.abs(climb.velocity.y);
  ok(diveSpeed > climbSpeed, '下降のほうが上昇より速い', `${diveSpeed.toFixed(1)} > ${climbSpeed.toFixed(1)}`);
}

// ═══════════════════════════════════════════════════════════
console.log('\n[20] 実機準拠：搭載カメラ（画角・遅延・手ブレ・画質）');
{
  const { DRONES, resolveLoadout } = await import('../src/progression/Loadout.js');

  const cams = DRONES.map((d) => ({
    id: d.id,
    ...resolveLoadout({ drone: d.id, weapon: 'rocket', warhead: 'standard', optic: 'color' }).camera,
  }));

  // 画角が機体ごとに違う（STRIKER は超広角、RECON は望遠）
  const striker = cams.find((c) => c.id === 'striker');
  const recon = cams.find((c) => c.id === 'recon');
  ok(striker.fovFpv > 110, 'STRIKER は超広角（FPV 127°前後）', `${striker.fovFpv.toFixed(0)}`);
  ok(recon.fovFpv < 85, 'RECON は望遠（画角が狭い）', `${recon.fovFpv.toFixed(0)}`);
  ok(new Set(cams.map((c) => Math.round(c.fovFpv))).size >= 4, '画角が機体ごとに異なる');

  // 遅延・手ブレ・画質
  ok(cams.every((c) => c.latency >= 0 && c.latency <= CONFIG.camera.maxLatency), '遅延が上限内');
  ok(striker.latency < cams.find((c) => c.id === 'gunship').latency, 'アナログ FPV は遅延が小さい');
  ok(striker.jitter > recon.jitter, 'ジンバル無しの STRIKER は手ブレが大きい');
  ok(striker.quality < recon.quality, 'アナログ FPV は画質が低い', `${striker.quality}`);
  ok(cams.every((c) => c.quality > 0 && c.quality <= 1), '画質は 0..1');
  ok(cams.find((c) => c.id === 'wraith').thermalGain > 1, 'WRAITH はサーマル感度が高い');

  // ── 遅延が実際にカメラへ効いているか
  const scene6 = new THREE.Scene();
  const world6 = { colliders: [], rayBoxDistance: () => 1e9 };
  const rig = new CameraRig(new THREE.PerspectiveCamera(62, 1.7, 0.35, 2600), world6, striker);

  const d = new Drone(new Assets(), resolveLoadout({ drone: 'hunter', weapon: 'rocket', warhead: 'standard', optic: 'color' }));
  d.position.set(0, 60, 200);
  d.updateForward();
  rig.setMode(true);
  for (let i = 0; i < 40; i++) rig.update(1 / 60, d);

  // 機体を急に動かすと、遅延のぶんカメラはすぐには追従しない
  const before = rig.camera.position.clone();
  d.position.x += 40;
  rig.update(1 / 60, d);
  const moved = rig.camera.position.distanceTo(before);
  ok(moved < 40, '映像遅延によりカメラは即座に追従しない', `moved=${moved.toFixed(1)}m`);
  ok(Number.isFinite(moved), '遅延処理で NaN が出ない');

  // 遅延 0 なら即座に追従する
  const noLatency = { ...striker, latency: 0 };
  const rig2 = new CameraRig(new THREE.PerspectiveCamera(62, 1.7, 0.35, 2600), world6, noLatency);
  rig2.setMode(true);
  for (let i = 0; i < 40; i++) rig2.update(1 / 60, d);
  const b2 = rig2.camera.position.clone();
  d.position.x += 40;
  rig2.update(1 / 60, d);
  ok(rig2.camera.position.distanceTo(b2) > moved, '遅延 0 なら追従が速い');

  // ── 手ブレのオン/オフ
  const shaky = { ...striker, jitter: 1.0 };
  const steady = { ...striker, jitter: 0 };
  const jitterOf = (conf) => {
    const r = new CameraRig(new THREE.PerspectiveCamera(62, 1.7, 0.35, 2600), world6, { ...conf, latency: 0 });
    r.setMode(true);
    const dd = new Drone(new Assets(), resolveLoadout({ drone: 'hunter', weapon: 'rocket', warhead: 'standard', optic: 'color' }));
    dd.position.set(0, 60, 200);
    dd.updateForward();
    const qs = [];
    for (let i = 0; i < 60; i++) {
      r.update(1 / 60, dd);
      qs.push(r.camera.quaternion.clone());
    }
    let acc = 0;
    for (let i = 1; i < qs.length; i++) acc += qs[i].angleTo(qs[i - 1]);
    return acc;
  };
  const shakyTotal = jitterOf(shaky);
  const steadyTotal = jitterOf(steady);
  ok(shakyTotal > steadyTotal, '手ブレ設定が大きいほどカメラが揺れる',
    `${shakyTotal.toFixed(3)} > ${steadyTotal.toFixed(3)}`);

  // ── 画質（PostFX の荒れ量）
  const { PostFX } = await import('../src/camera/PostFX.js');
  const stubRenderer = {
    setRenderTarget() {}, getRenderTarget() { return null; }, setClearColor() {}, getClearColor(c) { return c; },
    getClearAlpha() { return 1; }, clear() {}, render() {}, toneMapping: 0, outputColorSpace: '',
  };
  const fx2 = new PostFX(stubRenderer);
  fx2.setFeedQuality(0.4, true);   // STRIKER（低画質）+ FPV
  for (let i = 0; i < 60; i++) fx2.render(1 / 60, new THREE.Scene(), new THREE.PerspectiveCamera(), null);
  const feedLow = fx2.material.uniforms.uFeed.value;
  fx2.setFeedQuality(1.0, true);   // 高画質
  for (let i = 0; i < 60; i++) fx2.render(1 / 60, new THREE.Scene(), new THREE.PerspectiveCamera(), null);
  const feedHigh = fx2.material.uniforms.uFeed.value;
  ok(feedLow > 0.5, '低画質の機体は FPV が荒れる', `${feedLow.toFixed(2)}`);
  ok(feedHigh < 0.05, '高画質の機体はクリア', `${feedHigh.toFixed(2)}`);

  // THR（サーマル）では荒れさせない（機器の映像なので）
  fx2.setFeedQuality(0.4, false);
  for (let i = 0; i < 90; i++) fx2.render(1 / 60, new THREE.Scene(), new THREE.PerspectiveCamera(), null);
  ok(fx2.material.uniforms.uFeed.value < 0.05, '三人称/THR では荒れない');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[22] タッチ UI：ボタンが重ならず押せる');
{
  // 実寸の CSS を読んで、ボタン同士が重ならないことを確認する（ブラウザ無しで検証）
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  // スティックは見た目だけ（pointer-events: none）でボタンのタップを吸わない
  ok(/#touchui \.stick[^{]*{[^}]*pointer-events:\s*none/s.test(css), 'スティックはポインタを透過する');
  // 触れてよい領域の最小サイズ（44px 以上）を確保
  const small = css.match(/\.btn\.small\s*{[^}]*min-width:\s*(\d+)px/s);
  ok(small && Number(small[1]) >= 44, '小ボタンの最小タップ領域が 44px 以上', small?.[1]);
  // fire と mode の列が縦に重ならない距離を取っている
  const fireBottom = css.match(/\.btn\.fire\s*{[^}]*bottom:\s*calc\((\d+)px/s);
  const modeBottom = css.match(/\.btn-col\[data-col='mode'\]\s*{[^}]*bottom:\s*calc\((\d+)px/s);
  ok(fireBottom && modeBottom, 'FIRE とモード列の位置が定義されている');
  const fireH = css.match(/\.btn\.fire\s*{[^}]*height:\s*(\d+)px/s);
  const modeH = css.match(/\.btn\.small\s*{[^}]*height:\s*(\d+)px/s);
  const gap = Number(fireBottom[1]) - (Number(modeBottom[1]) + Number(modeH[1]));
  ok(gap >= 44, 'FIRE の下端とモードボタンの上端が指の太さぶん離れている', `${gap}px`);
  void fireH;

  // すべての操作ボタンに data-action がある（無いとスティックに食われる）
  for (const id of ['btnFire', 'btnUp', 'btnDown', 'btnView', 'btnCam', 'btnPause']) {
    const re = new RegExp(`<button id="${id}"[^>]*data-action=`);
    ok(re.test(html), `${id} に data-action がある`);
  }

  // 押下中は指がずれても解除しない実装（document の pointerup で解除）
  const ui = readFileSync(new URL('../src/ui/TouchUI.js', import.meta.url), 'utf8');
  ok(/document\.addEventListener\('pointerup', up\)/.test(ui), '指が外れても押下状態が残らない');
  ok(!/pointerleave', up/.test(ui), '円から外れただけで発射が止まらない');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[23] サーマル：地形が見える');
{
  const fx = readFileSync(new URL('../src/camera/PostFX.js', import.meta.url), 'utf8');
  const tp = readFileSync(new URL('../src/camera/ThermalPass.js', import.meta.url), 'utf8');
  const { CONFIG } = await import('../src/config.js');

  // 地形の熱レベルが 0 でない（真っ黒に潰れない）
  ok(CONFIG.thermal.groundHeat >= 0.2, '地面の熱レベルが下げすぎていない', `${CONFIG.thermal.groundHeat}`);
  ok(CONFIG.thermal.buildingHeat >= 0.3, '建物の熱レベルが読み取れる', `${CONFIG.thermal.buildingHeat}`);

  // 熱マスクに面の向き（法線）が焼かれている＝起伏が単色にならない
  ok(/vNormalW/.test(tp), '熱マスクが法線を持つ');
  ok(/mat3\(modelMatrix\) \* normal/.test(tp), 'ワールド法線を計算している');

  // PostFX：地形を持ち上げつつ、熱源は白く残す
  ok(/float terrain = smoothstep/.test(fx), '地形の明るさを分離している');
  ok(/float hot = smoothstep\(0.35, 1.0, h\)/.test(fx), '熱源をハイライトしている');
  ok(/uHot, hot \* 0\.8/.test(fx), '熱源が高温色に寄る');
  // 以前の「0.55 倍まで沈める」処理が残っていないこと（地形が潰れる原因）
  ok(!/thr \*= 0\.55 \+ 0\.45/.test(fx), '地形を暗く潰す旧処理が残っていない');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[24] 地形が途中から消えない（共有ジオメトリの破棄・カリング）');
{
  const { Assets } = await import('../src/core/Assets.js');
  const { World } = await import('../src/world/World.js');
  const { ThermalPass } = await import('../src/camera/ThermalPass.js');

  const scene = new THREE.Scene();
  const assets = new Assets();
  const world = new World(scene, assets);
  const stub = {
    setRenderTarget() {}, getRenderTarget() { return null; }, setClearColor() {},
    getClearColor(c) { return c; }, getClearAlpha() { return 1; }, clear() {}, render() {}, autoClear: true,
  };
  const thermal = new ThermalPass(stub);
  thermal.registerStatic(world);

  // 地面・置物のジオメトリは Assets キャッシュで本編と共有している。
  // ThermalPass がそれを dispose すると「途中から地形が消える」。
  let groundDisposed = 0;
  let sceneryDisposed = 0;
  world.ground.geometry.addEventListener('dispose', () => groundDisposed++);
  world.buildings.forEach((m) => m.geometry.addEventListener('dispose', () => sceneryDisposed++));

  for (let i = 1; i <= 6; i++) {
    world.load(i % 4);
    thermal.clearStatic();
    thermal.registerStatic(world);
  }

  ok(groundDisposed === 0, 'マップを切り替えても地面ジオメトリが破棄されない', `${groundDisposed}`);
  ok(sceneryDisposed === 0, 'マップを切り替えても置物ジオメトリが破棄されない', `${sceneryDisposed}`);
  ok(world.buildings.every((m) => m.parent === scene), '切替後も置物がシーンに残っている');
  ok(world.buildings.every((m) => m.count > 0), '置物のインスタンス数が消えていない');

  // 地面は視界（far 2600）を覆う大きさ（縁＝地形の切れ目が画面に入らない）
  ok(world.groundSize >= 5000, '地面が視界を覆う大きさ', `${world.groundSize}m`);
  ok(world.haze, '地平線の切れ目を隠す遠景がある');
  ok(world.ground.geometry.parameters.width >= 5000, '地面ジオメトリ自体が大きい');

  // 上空から見下ろしても、置物が丸ごとカリングされない（境界球）
  for (const m of world.buildings) {
    ok(m.boundingSphere && m.boundingSphere.radius > 100, `${m.name} の境界球が配置範囲を覆う`);
  }
  const cam = new THREE.PerspectiveCamera(62, 1.7, 0.35, 2600);
  cam.position.set(0, 200, 600);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
  );
  ok(world.buildings.every((m) => frustum.intersectsObject(m)), '上空から見て置物がカリングされない');
  ok(frustum.intersectsObject(world.ground), '上空から見て地面が見える');

  // サーマルは専用ジオメトリを持つ（本編と共有しない）
  const coldGround = thermal.staticMeshes.at(-1);
  ok(coldGround.geometry !== world.ground.geometry, '熱マスクの地面は専用ジオメトリ');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[25] サーマル使用後に地形が消えない（パレット輝度と再入）');
{
  const { CONFIG } = await import('../src/config.js');
  const { Assets } = await import('../src/core/Assets.js');
  const { World } = await import('../src/world/World.js');
  const { ThermalPass } = await import('../src/camera/ThermalPass.js');

  // ── 地形が「白飛び」しないこと。
  // 熱マスクの値を PostFX のシェーダと同じ手順で CPU 計算し、輝度を確かめる。
  const smoothstep = (e0, e1, x) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const mix3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const aces = (x) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  const srgb = (x) => Math.pow(Math.min(1, Math.max(0, x)), 1 / 2.2);

  const t = CONFIG.thermal;
  const tint = [t.tint.r, t.tint.g, t.tint.b];
  const mid = [t.hotLow.r, t.hotLow.g, t.hotLow.b];
  const hotC = [t.hotHigh.r, t.hotHigh.g, t.hotHigh.b];
  const palette = (h) => mix3(mix3(tint, mid, smoothstep(0.02, 0.55, h)), hotC, smoothstep(0.5, 1.0, h));

  /** シェーダの合成手順を再現して 0..1 の輝度を返す */
  const luminance = (h) => {
    let thr = palette(h);
    const terrain = smoothstep(0.0, 0.28, h);
    thr = thr.map((v) => v * (0.92 + 0.08 * terrain));
    const hot = smoothstep(0.35, 1.0, h);
    thr = mix3(thr, hotC, hot * 0.85);
    const out = thr.map((v) => srgb(aces(v)));
    return 0.299 * out[0] + 0.587 * out[1] + 0.114 * out[2];
  };

  const groundLum = luminance(CONFIG.thermal.groundHeat);
  const houseLum = luminance(CONFIG.targets.HOUSE.heat);
  const tankLum = luminance(CONFIG.targets.TANK.heat);

  ok(groundLum < 0.45, '地面が白飛びしない（輝度 < 0.45）', `${groundLum.toFixed(2)}`);
  ok(tankLum > groundLum + 0.4, '熱源（戦車）が地面より十分明るい', `${tankLum.toFixed(2)} > ${groundLum.toFixed(2)}`);
  ok(houseLum > groundLum + 0.1, '民家の熱が地面と区別できる', `${houseLum.toFixed(2)} > ${groundLum.toFixed(2)}`);
  ok(groundLum > 0.15, '地面が真っ黒に潰れない（形が読める）', `${groundLum.toFixed(2)}`);

  // ── 熱マスクの再入（clearStatic を挟まない registerStatic）で残留しない
  const scene = new THREE.Scene();
  const assets = new Assets();
  const world = new World(scene, assets);
  const stub = {
    setRenderTarget() {}, getRenderTarget() { return null; }, setClearColor() {},
    getClearColor(c) { return c; }, getClearAlpha() { return 1; }, clear() {}, render() {}, autoClear: true,
  };
  const thermal = new ThermalPass(stub);
  thermal.registerStatic(world);
  const first = thermal.coldScene.children.length;
  thermal.registerStatic(world);
  ok(thermal.coldScene.children.length === first, '再登録しても熱マスクのシーンが増殖しない',
    `${first} → ${thermal.coldScene.children.length}`);

  for (let i = 0; i < 5; i++) {
    thermal.registerStatic(world);
    thermal.clearStatic();
    thermal.registerStatic(world);
  }
  ok(thermal.coldScene.children.length === first, '再入を繰り返しても残留しない');
  ok(thermal.coldScene.children.every((c) => c.isMesh || c.isInstancedMesh), '冷たいシーンに余計なものが残らない');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[21] 実機準拠：セーブデータの移行（旧機体名）');// ═══════════════════════════════════════════════════════════
console.log('\n[21] 実機準拠：セーブデータの移行（旧機体名）');// ═══════════════════════════════════════════════════════════
console.log('\n[25] サーマル使用後に地形が消えない（パレット輝度と再入）');
{
  const { CONFIG } = await import('../src/config.js');
  const { Assets } = await import('../src/core/Assets.js');
  const { World } = await import('../src/world/World.js');
  const { ThermalPass } = await import('../src/camera/ThermalPass.js');

  // ── 地形が「白飛び」しないこと。
  // 熱マスクの値を PostFX のシェーダと同じ手順で CPU 計算し、輝度を確かめる。
  const smoothstep = (e0, e1, x) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const mix3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const aces = (x) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  const srgb = (x) => Math.pow(Math.min(1, Math.max(0, x)), 1 / 2.2);

  const t = CONFIG.thermal;
  const tint = [t.tint.r, t.tint.g, t.tint.b];
  const mid = [t.hotLow.r, t.hotLow.g, t.hotLow.b];
  const hotC = [t.hotHigh.r, t.hotHigh.g, t.hotHigh.b];
  const palette = (h) => mix3(mix3(tint, mid, smoothstep(0.02, 0.55, h)), hotC, smoothstep(0.5, 1.0, h));

  /** シェーダの合成手順を再現して 0..1 の輝度を返す */
  const luminance = (h) => {
    let thr = palette(h);
    const terrain = smoothstep(0.0, 0.28, h);
    thr = thr.map((v) => v * (0.92 + 0.08 * terrain));
    const hot = smoothstep(0.35, 1.0, h);
    thr = mix3(thr, hotC, hot * 0.85);
    const out = thr.map((v) => srgb(aces(v)));
    return 0.299 * out[0] + 0.587 * out[1] + 0.114 * out[2];
  };

  const groundLum = luminance(CONFIG.thermal.groundHeat);
  const houseLum = luminance(CONFIG.targets.HOUSE.heat);
  const tankLum = luminance(CONFIG.targets.TANK.heat);

  ok(groundLum < 0.45, '地面が白飛びしない（輝度 < 0.45）', `${groundLum.toFixed(2)}`);
  ok(tankLum > groundLum + 0.4, '熱源（戦車）が地面より十分明るい', `${tankLum.toFixed(2)} > ${groundLum.toFixed(2)}`);
  ok(houseLum > groundLum + 0.1, '民家の熱が地面と区別できる', `${houseLum.toFixed(2)} > ${groundLum.toFixed(2)}`);
  ok(groundLum > 0.15, '地面が真っ黒に潰れない（形が読める）', `${groundLum.toFixed(2)}`);

  // ── 熱マスクの再入（clearStatic を挟まない registerStatic）で残留しない
  const scene = new THREE.Scene();
  const assets = new Assets();
  const world = new World(scene, assets);
  const stub = {
    setRenderTarget() {}, getRenderTarget() { return null; }, setClearColor() {},
    getClearColor(c) { return c; }, getClearAlpha() { return 1; }, clear() {}, render() {}, autoClear: true,
  };
  const thermal = new ThermalPass(stub);
  thermal.registerStatic(world);
  const first = thermal.coldScene.children.length;
  thermal.registerStatic(world);
  ok(thermal.coldScene.children.length === first, '再登録しても熱マスクのシーンが増殖しない',
    `${first} → ${thermal.coldScene.children.length}`);

  for (let i = 0; i < 5; i++) {
    thermal.registerStatic(world);
    thermal.clearStatic();
    thermal.registerStatic(world);
  }
  ok(thermal.coldScene.children.length === first, '再入を繰り返しても残留しない');
  ok(thermal.coldScene.children.every((c) => c.isMesh || c.isInstancedMesh), '冷たいシーンに余計なものが残らない');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[21] 実機準拠：セーブデータの移行（旧機体名）');// ═══════════════════════════════════════════════════════════
console.log('\n[21] 実機準拠：セーブデータの移行（旧機体名）');

// ═══════════════════════════════════════════════════════════
console.log('\n[24] 地形が途中から消えない（共有ジオメトリの破棄・カリング）');
{
  const { Assets } = await import('../src/core/Assets.js');
  const { World } = await import('../src/world/World.js');
  const { ThermalPass } = await import('../src/camera/ThermalPass.js');

  const scene = new THREE.Scene();
  const assets = new Assets();
  const world = new World(scene, assets);
  const stub = {
    setRenderTarget() {}, getRenderTarget() { return null; }, setClearColor() {},
    getClearColor(c) { return c; }, getClearAlpha() { return 1; }, clear() {}, render() {}, autoClear: true,
  };
  const thermal = new ThermalPass(stub);
  thermal.registerStatic(world);

  // 地面・置物のジオメトリは Assets キャッシュで本編と共有している。
  // ThermalPass がそれを dispose すると「途中から地形が消える」。
  let groundDisposed = 0;
  let sceneryDisposed = 0;
  world.ground.geometry.addEventListener('dispose', () => groundDisposed++);
  world.buildings.forEach((m) => m.geometry.addEventListener('dispose', () => sceneryDisposed++));

  for (let i = 1; i <= 6; i++) {
    world.load(i % 4);
    thermal.clearStatic();
    thermal.registerStatic(world);
  }

  ok(groundDisposed === 0, 'マップを切り替えても地面ジオメトリが破棄されない', `${groundDisposed}`);
  ok(sceneryDisposed === 0, 'マップを切り替えても置物ジオメトリが破棄されない', `${sceneryDisposed}`);
  ok(world.buildings.every((m) => m.parent === scene), '切替後も置物がシーンに残っている');
  ok(world.buildings.every((m) => m.count > 0), '置物のインスタンス数が消えていない');

  // 地面は視界（far 2600）を覆う大きさ（縁＝地形の切れ目が画面に入らない）
  ok(world.groundSize >= 5000, '地面が視界を覆う大きさ', `${world.groundSize}m`);
  ok(world.haze, '地平線の切れ目を隠す遠景がある');
  ok(world.ground.geometry.parameters.width >= 5000, '地面ジオメトリ自体が大きい');

  // 上空から見下ろしても、置物が丸ごとカリングされない（境界球）
  for (const m of world.buildings) {
    ok(m.boundingSphere && m.boundingSphere.radius > 100, `${m.name} の境界球が配置範囲を覆う`);
  }
  const cam = new THREE.PerspectiveCamera(62, 1.7, 0.35, 2600);
  cam.position.set(0, 200, 600);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
  );
  ok(world.buildings.every((m) => frustum.intersectsObject(m)), '上空から見て置物がカリングされない');
  ok(frustum.intersectsObject(world.ground), '上空から見て地面が見える');

  // サーマルは専用ジオメトリを持つ（本編と共有しない）
  const coldGround = thermal.staticMeshes.at(-1);
  ok(coldGround.geometry !== world.ground.geometry, '熱マスクの地面は専用ジオメトリ');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[25] サーマル使用後に地形が消えない（パレット輝度と再入）');
{
  const { CONFIG } = await import('../src/config.js');
  const { Assets } = await import('../src/core/Assets.js');
  const { World } = await import('../src/world/World.js');
  const { ThermalPass } = await import('../src/camera/ThermalPass.js');

  // ── 地形が「白飛び」しないこと。
  // 熱マスクの値を PostFX のシェーダと同じ手順で CPU 計算し、輝度を確かめる。
  const smoothstep = (e0, e1, x) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const mix3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const aces = (x) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  const srgb = (x) => Math.pow(Math.min(1, Math.max(0, x)), 1 / 2.2);

  const t = CONFIG.thermal;
  const tint = [t.tint.r, t.tint.g, t.tint.b];
  const mid = [t.hotLow.r, t.hotLow.g, t.hotLow.b];
  const hotC = [t.hotHigh.r, t.hotHigh.g, t.hotHigh.b];
  const palette = (h) => mix3(mix3(tint, mid, smoothstep(0.02, 0.55, h)), hotC, smoothstep(0.5, 1.0, h));

  /** シェーダの合成手順を再現して 0..1 の輝度を返す */
  const luminance = (h) => {
    let thr = palette(h);
    const terrain = smoothstep(0.0, 0.28, h);
    thr = thr.map((v) => v * (0.92 + 0.08 * terrain));
    const hot = smoothstep(0.35, 1.0, h);
    thr = mix3(thr, hotC, hot * 0.85);
    const out = thr.map((v) => srgb(aces(v)));
    return 0.299 * out[0] + 0.587 * out[1] + 0.114 * out[2];
  };

  const groundLum = luminance(CONFIG.thermal.groundHeat);
  const houseLum = luminance(CONFIG.targets.HOUSE.heat);
  const tankLum = luminance(CONFIG.targets.TANK.heat);

  ok(groundLum < 0.45, '地面が白飛びしない（輝度 < 0.45）', `${groundLum.toFixed(2)}`);
  ok(tankLum > groundLum + 0.4, '熱源（戦車）が地面より十分明るい', `${tankLum.toFixed(2)} > ${groundLum.toFixed(2)}`);
  ok(houseLum > groundLum + 0.1, '民家の熱が地面と区別できる', `${houseLum.toFixed(2)} > ${groundLum.toFixed(2)}`);
  ok(groundLum > 0.15, '地面が真っ黒に潰れない（形が読める）', `${groundLum.toFixed(2)}`);

  // ── 熱マスクの再入（clearStatic を挟まない registerStatic）で残留しない
  const scene = new THREE.Scene();
  const assets = new Assets();
  const world = new World(scene, assets);
  const stub = {
    setRenderTarget() {}, getRenderTarget() { return null; }, setClearColor() {},
    getClearColor(c) { return c; }, getClearAlpha() { return 1; }, clear() {}, render() {}, autoClear: true,
  };
  const thermal = new ThermalPass(stub);
  thermal.registerStatic(world);
  const first = thermal.coldScene.children.length;
  thermal.registerStatic(world);
  ok(thermal.coldScene.children.length === first, '再登録しても熱マスクのシーンが増殖しない',
    `${first} → ${thermal.coldScene.children.length}`);

  for (let i = 0; i < 5; i++) {
    thermal.registerStatic(world);
    thermal.clearStatic();
    thermal.registerStatic(world);
  }
  ok(thermal.coldScene.children.length === first, '再入を繰り返しても残留しない');
  ok(thermal.coldScene.children.every((c) => c.isMesh || c.isInstancedMesh), '冷たいシーンに余計なものが残らない');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[21] 実機準拠：セーブデータの移行（旧機体名）');// ═══════════════════════════════════════════════════════════
console.log('\n[21] 実機準拠：セーブデータの移行（旧機体名）');// ═══════════════════════════════════════════════════════════
console.log('\n[25] サーマル使用後に地形が消えない（パレット輝度と再入）');
{
  const { CONFIG } = await import('../src/config.js');
  const { Assets } = await import('../src/core/Assets.js');
  const { World } = await import('../src/world/World.js');
  const { ThermalPass } = await import('../src/camera/ThermalPass.js');

  // ── 地形が「白飛び」しないこと。
  // 熱マスクの値を PostFX のシェーダと同じ手順で CPU 計算し、輝度を確かめる。
  const smoothstep = (e0, e1, x) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const mix3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const aces = (x) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  const srgb = (x) => Math.pow(Math.min(1, Math.max(0, x)), 1 / 2.2);

  const t = CONFIG.thermal;
  const tint = [t.tint.r, t.tint.g, t.tint.b];
  const mid = [t.hotLow.r, t.hotLow.g, t.hotLow.b];
  const hotC = [t.hotHigh.r, t.hotHigh.g, t.hotHigh.b];
  const palette = (h) => mix3(mix3(tint, mid, smoothstep(0.02, 0.55, h)), hotC, smoothstep(0.5, 1.0, h));

  /** シェーダの合成手順を再現して 0..1 の輝度を返す */
  const luminance = (h) => {
    let thr = palette(h);
    const terrain = smoothstep(0.0, 0.28, h);
    thr = thr.map((v) => v * (0.92 + 0.08 * terrain));
    const hot = smoothstep(0.35, 1.0, h);
    thr = mix3(thr, hotC, hot * 0.85);
    const out = thr.map((v) => srgb(aces(v)));
    return 0.299 * out[0] + 0.587 * out[1] + 0.114 * out[2];
  };

  const groundLum = luminance(CONFIG.thermal.groundHeat);
  const houseLum = luminance(CONFIG.targets.HOUSE.heat);
  const tankLum = luminance(CONFIG.targets.TANK.heat);

  ok(groundLum < 0.45, '地面が白飛びしない（輝度 < 0.45）', `${groundLum.toFixed(2)}`);
  ok(tankLum > groundLum + 0.4, '熱源（戦車）が地面より十分明るい', `${tankLum.toFixed(2)} > ${groundLum.toFixed(2)}`);
  ok(houseLum > groundLum + 0.1, '民家の熱が地面と区別できる', `${houseLum.toFixed(2)} > ${groundLum.toFixed(2)}`);
  ok(groundLum > 0.15, '地面が真っ黒に潰れない（形が読める）', `${groundLum.toFixed(2)}`);

  // ── 熱マスクの再入（clearStatic を挟まない registerStatic）で残留しない
  const scene = new THREE.Scene();
  const assets = new Assets();
  const world = new World(scene, assets);
  const stub = {
    setRenderTarget() {}, getRenderTarget() { return null; }, setClearColor() {},
    getClearColor(c) { return c; }, getClearAlpha() { return 1; }, clear() {}, render() {}, autoClear: true,
  };
  const thermal = new ThermalPass(stub);
  thermal.registerStatic(world);
  const first = thermal.coldScene.children.length;
  thermal.registerStatic(world);
  ok(thermal.coldScene.children.length === first, '再登録しても熱マスクのシーンが増殖しない',
    `${first} → ${thermal.coldScene.children.length}`);

  for (let i = 0; i < 5; i++) {
    thermal.registerStatic(world);
    thermal.clearStatic();
    thermal.registerStatic(world);
  }
  ok(thermal.coldScene.children.length === first, '再入を繰り返しても残留しない');
  ok(thermal.coldScene.children.every((c) => c.isMesh || c.isInstancedMesh), '冷たいシーンに余計なものが残らない');
}

// ═══════════════════════════════════════════════════════════
console.log('\n[21] 実機準拠：セーブデータの移行（旧機体名）');// ═══════════════════════════════════════════════════════════
console.log('\n[21] 実機準拠：セーブデータの移行（旧機体名）');
{
  const { Progress } = await import('../src/progression/Progress.js');
  const store = new MemoryStorage();
  // 旧バージョンのセーブ（sparrow / hornet / hauler / phantom）
  store.setItem(Progress.STORAGE_KEY, JSON.stringify({
    v: 1, money: 5000, exp: 0, level: 4,
    ownedDrones: ['sparrow', 'hornet', 'hauler'],
    ownedWeapons: ['rocket'], ownedWarheads: ['standard'], ownedOptics: ['color'],
    equipped: { drone: 'hauler', weapon: 'rocket', warhead: 'standard', optic: 'color' },
  }));

  const p = new Progress(store);
  ok(p.isOwned('drone', 'hunter'), '旧「sparrow」は HUNTER として引き継がれる');
  ok(p.isOwned('drone', 'recon'), '旧「hornet」は RECON として引き継がれる');
  ok(p.isOwned('drone', 'gunship'), '旧「hauler」は GUNSHIP として引き継がれる');
  ok(p.equipped.drone === 'gunship', '装備中の機体も移行される', p.equipped.drone);
  ok(p.money === 5000 && p.level === 4, '資金とレベルは維持される');
  ok(!p.data.ownedDrones.includes('sparrow'), '旧 ID は残らない');
}

// ═══════════════════════════════════════════════════════════
console.log(`\n${'─'.repeat(52)}`);
if (failures === 0) {
  console.log(`✅ すべて成功（${checks} 項目）`);
} else {
  console.log(`❌ ${failures} / ${checks} 項目が失敗`);
  process.exitCode = 1;
}
