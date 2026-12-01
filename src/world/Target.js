import * as THREE from 'three';
import { CONFIG } from '../config.js';

/**
 * Target — 破壊可能な地上目標（設計書 §5.2）。
 *
 * 3 種類を 1 クラスで扱い、モデルだけ差し替える。
 * 対空砲（AA）は射程内のドローンに予測射撃する。
 */
export class Target {
  /** 砲口フラッシュ用（AA のみ生成） */
  #flashLight = null;
  #flashT = 0;

  /**
   * @param {'RADAR'|'AA'|'SUPPLY'} type
   * @param {number} x @param {number} z
   * @param {import('../core/Assets.js').Assets} assets
   */
  constructor(type, x, z, assets) {
    const cfg = CONFIG.targets[type];
    this.id = Target.nextId++;
    this.type = type;
    this.label = cfg.label;
    this.maxHp = cfg.hp;
    this.hp = cfg.hp;
    this.radius = cfg.radius;
    this.score = cfg.score;
    this.color = cfg.color;
    this.alive = true;
    this.hitFlash = 0;
    this.fireTimer = Math.random() * CONFIG.targets.aa.fireInterval * 0.6;
    this.assets = assets;

    this.position = new THREE.Vector3(x, 0, z);
    this.object = new THREE.Group();
    this.object.position.copy(this.position);

    // 地面の土台
    const padMat = assets.material('targetPad', () =>
      new THREE.MeshStandardMaterial({ color: 0x2a3138, roughness: 0.9, metalness: 0.15 }),
    );
    const pad = new THREE.Mesh(assets.geometry('targetPadGeo', () => new THREE.CylinderGeometry(cfg.radius * 0.86, cfg.radius * 0.94, 1.4, 24)), padMat);
    pad.position.y = 0.7;
    this.object.add(pad);

    this.parts = [];
    if (type === 'RADAR') this.#buildRadar();
    else if (type === 'AA') this.#buildAA();
    else this.#buildSupply();

    // HP リング（破壊可能距離で光る。HUD と二重だが 3D 上で分かりやすい）
    this.hpRing = new THREE.Mesh(
      assets.geometry('hpRing', () => new THREE.RingGeometry(cfg.radius * 1.05, cfg.radius * 1.18, 40)),
      assets.material(`hpRing:${type}`, () =>
        new THREE.MeshBasicMaterial({
          color: cfg.color,
          transparent: true,
          opacity: 0.0,
          side: THREE.DoubleSide,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
    );
    this.hpRing.rotation.x = -Math.PI / 2;
    this.hpRing.position.y = 0.12;
    this.object.add(this.hpRing);

    // 破壊後の残骸（黒こげ）をあらかじめ作っておく
    this.wreckOpacityTarget = 0;

    /** デバッグ/性能用：破壊時に外すメッシュ */
    this.allMeshes = [];
    this.object.traverse((o) => {
      if (o.isMesh) this.allMeshes.push(o);
    });
  }

  // ───────────────────────── モデル ─────────────────────────
  #buildRadar() {
    const a = this.assets;
    const metal = a.metal('radarMetal', 0x3a4650, { roughness: 0.6, metalness: 0.7 });
    const glowMat = a.emissive('radarGlow', 0x8f3a3a, 1.6);

    const mast = new THREE.Mesh(a.geometry('radarMast', () => new THREE.CylinderGeometry(1.1, 1.5, 14, 10)), metal);
    mast.position.y = 7.7;
    this.object.add(mast);

    const dish = new THREE.Group();
    dish.position.y = 16;
    const shell = new THREE.Mesh(
      a.geometry('radarDish', () => new THREE.SphereGeometry(5.4, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.42)),
      metal,
    );
    shell.rotation.x = -Math.PI * 0.55;
    shell.scale.set(1, 0.75, 1);
    dish.add(shell);

    const feed = new THREE.Mesh(a.geometry('radarFeed', () => new THREE.CylinderGeometry(0.16, 0.16, 4.4, 6)), metal);
    feed.rotation.x = Math.PI / 2;
    feed.position.set(0, 1.4, 1.6);
    dish.add(feed);

    const beacon = new THREE.Mesh(a.geometry('radarBeacon', () => new THREE.SphereGeometry(0.42, 8, 6)), glowMat);
    beacon.position.set(0, 2.4, 3.4);
    dish.add(beacon);

    this.object.add(dish);
    this.dish = dish;
    this.parts.push(dish);

    // ケーブルラック
    for (let i = 0; i < 3; i++) {
      const box = new THREE.Mesh(a.geometry(`radarBox${i}`, () => new THREE.BoxGeometry(1.8, 1.1, 1.2)), metal);
      const ang = (i / 3) * Math.PI * 2;
      box.position.set(Math.cos(ang) * 4.6, 0.9, Math.sin(ang) * 4.6);
      box.rotation.y = ang;
      this.object.add(box);
    }
  }

  #buildAA() {
    const a = this.assets;
    const metal = a.metal('aaMetal', 0x3d4045, { roughness: 0.55, metalness: 0.8 });
    const dark = a.metal('aaDark', 0x22262b, { roughness: 0.7, metalness: 0.6 });
    const glowMat = a.emissive('aaGlow', 0xff3a2a, 2.4);

    // 三脚台座
    const base = new THREE.Mesh(a.geometry('aaBase', () => new THREE.CylinderGeometry(4.2, 5.2, 2.2, 8)), dark);
    base.position.y = 1.9;
    this.object.add(base);

    // 旋回する塔
    const turret = new THREE.Group();
    turret.position.y = 3.6;
    const body = new THREE.Mesh(a.geometry('aaBody', () => new THREE.BoxGeometry(4.6, 3, 4.2)), metal);
    body.position.y = 1.6;
    turret.add(body);

    const head = new THREE.Mesh(a.geometry('aaHead', () => new THREE.SphereGeometry(2.2, 14, 10)), metal);
    head.position.y = 3.2;
    head.scale.set(1, 0.8, 1);
    turret.add(head);

    // 連装砲身（上向き）
    this.barrels = [];
    for (const sx of [-1.1, 1.1]) {
      const barrel = new THREE.Mesh(a.geometry('aaBarrel', () => new THREE.CylinderGeometry(0.34, 0.42, 7.2, 8)), metal);
      barrel.rotation.x = Math.PI * 0.42;
      barrel.position.set(sx, 4.4, -1.2);
      turret.add(barrel);
      const muzzle = new THREE.Mesh(a.geometry('aaMuzzle', () => new THREE.SphereGeometry(0.4, 8, 6)), glowMat);
      muzzle.position.set(sx, 6.5, -3.4);
      turret.add(muzzle);
      this.barrels.push(muzzle);
    }

    // レーダー小皿
    const small = new THREE.Mesh(a.geometry('aaSmallDish', () => new THREE.SphereGeometry(1.3, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.45)), metal);
    small.position.set(0, 4.6, 1.4);
    small.rotation.x = -0.9;
    turret.add(small);

    this.object.add(turret);
    this.turret = turret;
    this.parts.push(turret);

    // 弾の出る位置（ワールド座標で更新）
    this.muzzleOffset = new THREE.Vector3(0, 6.5, -3.2);
  }

  #buildSupply() {
    const a = this.assets;
    const wall = a.metal('supplyWall', 0x3b3f3a, { roughness: 0.85, metalness: 0.3 });
    const glowMat = a.emissive('supplyGlow', 0xffb020, 1.8);

    const main = new THREE.Mesh(a.geometry('supplyMain', () => new THREE.BoxGeometry(13, 6, 9)), wall);
    main.position.y = 3;
    this.object.add(main);

    const roof = new THREE.Mesh(a.geometry('supplyRoof', () => new THREE.CylinderGeometry(5, 5, 13, 3, 1, false, 0, Math.PI)), wall);
    roof.position.y = 6;
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI;
    roof.scale.set(1, 1, 0.62);
    this.object.add(roof);

    // 燃料タンク
    this.tanks = [];
    for (let i = 0; i < 2; i++) {
      const tank = new THREE.Mesh(a.geometry('supplyTank', () => new THREE.CylinderGeometry(1.9, 1.9, 7, 14)), a.metal('supplyTankMat', 0x4a4f45, { roughness: 0.6 }));
      tank.position.set(-3 + i * 6, 3.5, 7.2);
      this.object.add(tank);
      this.tanks.push(tank);
    }

    // 識別灯
    for (let i = 0; i < 4; i++) {
      const light = new THREE.Mesh(a.geometry('supplyLight', () => new THREE.SphereGeometry(0.3, 6, 5)), glowMat);
      light.position.set(-5 + i * 3.3, 6.4, 4.6);
      this.object.add(light);
    }
  }

  // ───────────────────────── 更新 ─────────────────────────

  /**
   * @param {number} dt
   * @param {THREE.Vector3} dronePos
   * @param {THREE.Vector3} droneVel
   * @param {boolean} droneAlive
   * @param {(pos: THREE.Vector3, vel: THREE.Vector3) => void} fireCallback
   */
  update(dt, dronePos, droneVel, droneAlive, fireCallback) {
    if (!this.alive) return;

    // 砲口フラッシュの減衰（AA のみ）
    if (this.#flashT > 0) {
      this.#flashT = Math.max(0, this.#flashT - dt);
      if (this.#flashLight) {
        this.#flashLight.intensity = 42 * (this.#flashT / 0.09);
        if (this.#flashT === 0) this.#flashLight.intensity = 0;
      }
    }

    const dist = this.position.distanceTo(dronePos);

    // 破壊可能距離でのリング表示
    const inRange = dist < 190;
    const targetOpacity = inRange ? 0.16 + 0.1 * Math.sin(performance.now() * 0.004) : 0;
    this.hpRing.material.opacity += (targetOpacity - this.hpRing.material.opacity) * Math.min(1, dt * 6);

    // 被弾フラッシュ
    // マテリアルは Assets で共有しているため、emissive を書き換えると
    // 同種の全目標が光ってしまう。代わりに一瞬だけスケールを揺らす（局所的な反応）。
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 4);
      const f = this.hitFlash;
      const s = 1 + Math.sin(f * Math.PI * 4) * f * 0.05;
      this.object.scale.set(s, s, s);
    } else if (this.object.scale.x !== 1) {
      this.object.scale.set(1, 1, 1);
    }

    if (this.type === 'RADAR') {
      // 皿がゆっくり旋回＋上下
      this.dish.rotation.y += dt * 0.55;
      this.dish.rotation.x = Math.sin(performance.now() * 0.0007) * 0.14;
    } else if (this.type === 'SUPPLY') {
      // タンクが微妙に揺れる（生存確認）
    } else if (this.type === 'AA') {
      // 射程内なら常に機体を向く
      const aa = CONFIG.targets.aa;
      if (droneAlive && dist < aa.range * 1.6) {
        const desired = Math.atan2(dronePos.x - this.position.x, dronePos.z - this.position.z);
        let diff = desired - this.turret.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.turret.rotation.y += diff * Math.min(1, dt * 3.2);
      }

      if (!droneAlive || dist > aa.range) return;

      this.fireTimer -= dt;
      if (this.fireTimer <= 0) {
        this.fireTimer = aa.fireInterval * (0.85 + Math.random() * 0.3);
        this.turret.updateMatrixWorld(true);
        const muzzle = this.muzzleOffset.clone().applyMatrix4(this.turret.matrixWorld);
        fireCallback(muzzle, droneVel);
        this.#muzzleFlash();
      }
    }
  }

  /** 砲口の光（マテリアルは共有なので、専用の一時ライトで表現する） */
  #muzzleFlash() {
    const light = this.#flashLight ?? this.#createFlashLight();
    light.intensity = 42;
    this.#flashT = 0.09;
  }

  #createFlashLight() {
    const l = new THREE.PointLight(0xff7a2a, 0, 42, 2);
    l.position.copy(this.position).add(new THREE.Vector3(0, 6, -2));
    this.object.add(l);
    this.#flashLight = l;
    return l;
  }

  /**
   * ダメージを与える。
   * @param {number} amount
   * @returns {'destroyed'|'hit'|'none'}
   */
  damage(amount) {
    if (!this.alive) return 'none';
    this.hp -= amount;
    this.hitFlash = 1;
    if (this.hp <= 0) {
      this.alive = false;
      this.#destroy();
      return 'destroyed';
    }
    return 'hit';
  }

  #destroy() {
    // 破壊後：残骸を暗くして倒す
    this.object.traverse((o) => {
      if (o.isMesh && o.material) {
        if (o.material === this.hpRing.material) return;
        const m = o.material.clone();
        m.color?.multiplyScalar(0.22);
        if (m.emissive) m.emissive.multiplyScalar(0.1);
        m.transparent = true;
        m.opacity = 1;
        o.material = m;
        o.userData.wreck = true;
      }
    });
    // 少し傾けて崩す
    this.object.rotation.z = (Math.random() - 0.5) * 0.24;
    this.object.rotation.x = (Math.random() - 0.5) * 0.18;
    this.object.position.y = -0.4;
    this.hpRing.visible = false;
  }

  /** 当たり判定：点 vs 球（この目標のバウンディング球） */
  sphereHit(pos, extraRadius = 0) {
    if (!this.alive) return false;
    const dx = pos.x - this.position.x;
    const dy = pos.y - (this.position.y + this.radius * 0.75);
    const dz = pos.z - this.position.z;
    const r = this.radius + extraRadius;
    return dx * dx + dy * dy + dz * dz < r * r;
  }

  /** 線分 vs 球：ロケットのトンネリング防止（設計書 §5.1） */
  segmentHit(a, b, extraRadius = 0) {
    if (!this.alive) return false;
    const c = _c.set(this.position.x, this.position.y + this.radius * 0.75, this.position.z);
    const r = this.radius + extraRadius;
    const ab = _ab.subVectors(b, a);
    const ac = _ac.subVectors(c, a);
    const t = THREE.MathUtils.clamp(ac.dot(ab) / Math.max(1e-6, ab.lengthSq()), 0, 1);
    const closest = _cl.copy(a).addScaledVector(ab, t);
    return closest.distanceToSquared(c) < r * r;
  }

  get hpRatio() {
    return this.hp / this.maxHp;
  }
}

Target.nextId = 1;

const _c = new THREE.Vector3();
const _ab = new THREE.Vector3();
const _ac = new THREE.Vector3();
const _cl = new THREE.Vector3();
