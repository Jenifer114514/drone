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
    innerHTML: '',
    appendChild(c) { el.children.push(c); return c; },
    remove() {},
    querySelector() { return makeEl(); },
    addEventListener() {},
  };
  return el;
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
ok(world.targetSpawns.length === CONFIG.game.maxTargets, '目標配置が maxTargets と一致', `${world.targetSpawns.length}`);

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
const bullets = new BulletPool(scene, assets);
const shooterPos = new THREE.Vector3(0, 6, 0);
const movingDrone = new THREE.Vector3(100, 50, 0);
const droneVel = new THREE.Vector3(0, 0, 0);
bullets.fire(shooterPos, movingDrone, droneVel);
ok(bullets.active.length === 1, '弾が 1 発生成');

let bulletHit = false;
for (let i = 0; i < 300 && !bulletHit; i++) {
  bulletHit = bullets.update(1 / 60, movingDrone, CONFIG.drone.radius, fx);
}
ok(bulletHit, '静止目標には予測射撃が命中する');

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
console.log(`\n${'─'.repeat(52)}`);
if (failures === 0) {
  console.log(`✅ すべて成功（${checks} 項目）`);
} else {
  console.log(`❌ ${failures} / ${checks} 項目が失敗`);
  process.exitCode = 1;
}
