import * as THREE from 'three';
import { CONFIG } from '../config.js';

/**
 * RocketPool — ロケットのプール（設計書 §5.1）
 *
 * - 生成/破棄をせず固定数のメッシュを使い回す（GC スパイク防止）
 * - 当たり判定は「移動前後の線分 vs 球」。1 フレームの移動距離が長いので
 *   dt を分割する代わりに、線分と球の最近距離で判定してトンネリングを防ぐ。
 */

const BODY_GEO = () => {
  const g = new THREE.CylinderGeometry(0.11, 0.11, 1.5, 6);
  g.rotateX(Math.PI / 2); // -Z 向きに
  return g;
};

export class RocketPool {
  /**
   * @param {THREE.Scene} scene
   * @param {import('../core/Assets.js').Assets} assets
   * @param {object} [weaponStats] resolveLoadout().weaponStats（未指定なら CONFIG の基準値）
   */
  constructor(scene, assets, weaponStats) {
    this.scene = scene;
    /** 実効ステータス（武装・弾頭で変化する） */
    this.stats = weaponStats ?? { ...CONFIG.weapon, blastRadius: 0 };
    // weaponStats.poolSize は解決済みの絶対値（ここで倍率を掛けない）
    const n = Math.max(8, Math.round(weaponStats?.poolSize ?? CONFIG.weapon.poolSize));

    const bodyMat = assets.material('rocketBody', () =>
      new THREE.MeshStandardMaterial({ color: 0xcfd8dd, roughness: 0.4, metalness: 0.7, emissive: 0x140404, emissiveIntensity: 1 }),
    );
    const glowMat = assets.glow('rocketGlow', 0xffa13c, 0.95);
    const geo = assets.geometry('rocketBody', BODY_GEO);
    const tipGeo = assets.geometry('rocketTip', () => {
      const g = new THREE.ConeGeometry(0.11, 0.36, 6);
      g.rotateX(-Math.PI / 2);
      return g;
    });
    const flameGeo = assets.geometry('rocketFlame', () => {
      const g = new THREE.ConeGeometry(0.17, 1.1, 7, 1, true);
      g.rotateX(Math.PI / 2);
      return g;
    });

    /** @type {Array<{mesh: THREE.Group, pos: THREE.Vector3, vel: THREE.Vector3, life: number, active: boolean}>} */
    this.items = [];
    for (let i = 0; i < n; i++) {
      const group = new THREE.Group();
      group.add(new THREE.Mesh(geo, bodyMat));
      const tip = new THREE.Mesh(tipGeo, bodyMat);
      tip.position.z = -0.9;
      group.add(tip);
      const flame = new THREE.Mesh(flameGeo, glowMat);
      flame.position.z = 1.15;
      flame.rotation.x = Math.PI / 2;
      group.add(flame);
      group.visible = false;
      scene.add(group);

      this.items.push({
        mesh: group,
        flame,
        pos: new THREE.Vector3(),
        prev: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        active: false,
      });
    }

    this.cursor = 0;
    this.spawned = 0;
  }

  /**
   * 発射する。
   * @param {THREE.Vector3} origin @param {THREE.Vector3} dir 正規化済み
   * @param {THREE.Vector3} [inheritedVel] 機体の速度（慣性を引き継ぐ）
   */
  fire(origin, dir, inheritedVel) {
    const w = this.stats;
    const item = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;

    // 拡散
    const spread = w.spread;
    const v = _tmpDir.copy(dir);
    v.x += (Math.random() - 0.5) * spread * 2;
    v.y += (Math.random() - 0.5) * spread * 2;
    v.z += (Math.random() - 0.5) * spread * 2;
    v.normalize();

    item.vel.copy(v).multiplyScalar(w.rocketSpeed);
    if (inheritedVel) item.vel.addScaledVector(inheritedVel, 0.35);
    item.pos.copy(origin);
    item.prev.copy(origin);
    item.life = w.rocketLife;
    item.active = true;
    item.mesh.visible = true;
    item.mesh.position.copy(origin);
    item.mesh.lookAt(_tmpLook.copy(origin).add(item.vel));
    this.spawned++;
    return item;
  }

  /**
   * 更新。命中したかどうかはコールバックで返す（呼び出し側がダメージを決める）。
   * @param {number} dt
   * @param {(pos: THREE.Vector3, prev: THREE.Vector3, vel: THREE.Vector3) => 'hit'|'none'} onImpact
   * @param {import('./Effects.js').Effects} fx
   */
  update(dt, onImpact, fx) {
    const g = this.stats.rocketGravity ?? CONFIG.weapon.rocketGravity;
    for (const r of this.items) {
      if (!r.active) continue;

      r.prev.copy(r.pos);
      r.vel.y -= g * dt;
      r.pos.addScaledVector(r.vel, dt);
      r.life -= dt;

      // 見た目
      r.mesh.position.copy(r.pos);
      r.mesh.lookAt(_tmpLook.copy(r.pos).add(r.vel));
      r.flame.visible = Math.sin(performance.now() * 0.05) > -0.3;

      fx.smoke(r.pos, r.vel);

      // 判定
      const res = onImpact(r.pos, r.prev, r.vel);
      const hitGround = r.pos.y <= 0.4;

      if (res === 'hit' || hitGround) {
        if (hitGround) {
          fx.dust(r.pos);
          fx.hit(r.pos, 0.6);
        }
        this.#kill(r);
      } else if (r.life <= 0 || r.pos.lengthSq() > 2.2e6) {
        fx.hit(r.pos, 0.5);
        this.#kill(r);
      }
    }
  }

  #kill(r) {
    r.active = false;
    r.mesh.visible = false;
  }

  reset() {
    for (const r of this.items) this.#kill(r);
    this.spawned = 0;
  }

  /** 装備変更で作り直すときに呼ぶ（メッシュをシーンから外す） */
  dispose() {
    for (const r of this.items) {
      this.scene.remove(r.mesh);
    }
    this.items.length = 0;
  }
}

// ループ内のアロケーション削減用
const _tmpDir = new THREE.Vector3();
const _tmpLook = new THREE.Vector3();

// ─────────────────────────────────────────────────────────────
// 対空砲の弾（設計書 §5.2）
// ─────────────────────────────────────────────────────────────

export class BulletPool {
  /** @param {THREE.Scene} scene @param {import('../core/Assets.js').Assets} assets */
  constructor(scene, assets) {
    const max = CONFIG.targets.aa.maxBullets;
    const geo = assets.geometry('aabullet', () => new THREE.SphereGeometry(0.55, 8, 6));
    const mat = assets.glow('aabullet', 0xff7a2a, 1);
    const tracerMat = assets.glow('aabulletTracer', 0xff3a1a, 0.5);

    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);

    // 曳光（見やすさのため長细い箱を弾の後ろに）
    this.tracer = new THREE.InstancedMesh(
      assets.geometry('aabulletTracerGeo', () => new THREE.BoxGeometry(0.22, 0.22, 5)),
      tracerMat,
      max,
    );
    this.tracer.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tracer.frustumCulled = false;
    this.tracer.count = 0;
    scene.add(this.tracer);

    /** @type {Array<{pos: THREE.Vector3, vel: THREE.Vector3, life: number}>} */
    this.active = [];
    this.max = max;
    this.dummy = new THREE.Object3D();
  }

  /**
   * 発射。予測射撃（設計書 §5.2）：機体の速度を使って未来位置を狙う。
   * @param {THREE.Vector3} origin @param {THREE.Vector3} targetPos @param {THREE.Vector3} targetVel
   */
  fire(origin, targetPos, targetVel) {
    if (this.active.length >= this.max) {
      // 最古の弾を消してでも発射する（見た目優先）
      this.active.shift();
    }
    const aa = CONFIG.targets.aa;
    const speed = aa.bulletSpeed;

    // 1 次近似のリード計算を 2 回まわして精度を上げる
    const p = _tmp1.copy(targetPos);
    let t = origin.distanceTo(p) / speed;
    for (let i = 0; i < 2; i++) {
      p.copy(targetPos).addScaledVector(targetVel, t * aa.leadFactor);
      t = origin.distanceTo(p) / speed;
    }

    // 誤差（当たりすぎないように）
    p.x += (Math.random() - 0.5) * aa.spread * 2;
    p.y += (Math.random() - 0.5) * aa.spread * 2;
    p.z += (Math.random() - 0.5) * aa.spread * 2;

    const vel = new THREE.Vector3().subVectors(p, origin).normalize().multiplyScalar(speed);
    this.active.push({
      pos: origin.clone(),
      vel,
      life: 4.5,
    });
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} dronePos
   * @param {number} droneRadius
   * @param {import('./Effects.js').Effects} fx
   * @returns {boolean} 命中したか
   */
  update(dt, dronePos, droneRadius, fx) {
    let hit = false;
    const d = this.dummy;
    let w = 0;

    for (let i = this.active.length - 1; i >= 0; i--) {
      const b = this.active[i];
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;

      // 命中判定（点 vs 球）
      if (b.pos.distanceToSquared(dronePos) < (droneRadius + 1.2) ** 2) {
        fx.hit(b.pos, 0.5);
        this.active.splice(i, 1);
        hit = true;
        continue;
      }
      // 地面/寿命
      if (b.pos.y <= 0.3 || b.life <= 0) {
        if (b.pos.y <= 0.3) fx.dust(b.pos);
        this.active.splice(i, 1);
        continue;
      }
    }

    // インスタンス行列を書き出し
    for (const b of this.active) {
      d.position.copy(b.pos);
      d.lookAt(_tmp2.copy(b.pos).add(b.vel));
      d.updateMatrix();
      this.mesh.setMatrixAt(w, d.matrix);
      this.tracer.setMatrixAt(w, d.matrix);
      w++;
    }
    this.mesh.count = w;
    this.tracer.count = w;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.tracer.instanceMatrix.needsUpdate = true;

    return hit;
  }

  /** 当たり判定用：弾の位置一覧（デバッグ/拡張用） */
  get positions() {
    return this.active.map((b) => b.pos);
  }

  reset() {
    this.active.length = 0;
    this.mesh.count = 0;
    this.tracer.count = 0;
  }
}

const _tmp1 = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();
