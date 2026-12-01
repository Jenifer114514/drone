import * as THREE from 'three';
import { CONFIG } from '../config.js';

/**
 * Drone — 機体モデル + フライトモデル（設計書 §4）。
 *
 * 物理は自前のアーケードモデル：
 *   入力 → 目標速度（視線基準） → 指数減衰で現在速度を追従させる
 *   v += (vTarget - v) * (1 - exp(-k·dt))
 * これによりフレームレートに依存せず、かつ「滑る」慣性が出る。
 *
 * 見た目姿勢（bank / tilt）は物理状態とは別に補間する。三人称で機動が伝わるように。
 */
export class Drone {
  /**
   * @param {import('../core/Assets.js').Assets} assets
   * @param {object} [loadout] resolveLoadout() の戻り値（未指定なら CONFIG の基準値）
   */
  constructor(assets, loadout) {
    const d = CONFIG.drone;
    this.assets = assets;
    /** 実効ステータス（機体・装備で変化する） */
    this.stats = loadout?.droneStats ?? { ...CONFIG.drone };
    this.look = loadout?.look ?? { body: d.bodyColor, accent: d.accentColor, rotor: d.rotorColor, scale: 1 };

    this.position = new THREE.Vector3(d.spawn.x, d.spawn.y, d.spawn.z);
    this.velocity = new THREE.Vector3();
    this.yaw = 0; // 進行方向（rad）。0 = -Z 方向を向く
    this.pitch = -0.12; // 見下ろし気味で開始
    this.health = this.stats.maxHealth;
    this.alive = true;
    this.invuln = 0;
    this.boosting = false;

    // 見た目の姿勢（補間値）
    this.bank = 0;
    this.tilt = 0;
    this.rotorSpin = 0;
    this.thrustPulse = 0;

    this.object = new THREE.Group();
    this.object.name = 'drone';
    this.#buildModel();

    this.forward = new THREE.Vector3();
    this.tmpV = new THREE.Vector3();
    this.tmpQ = new THREE.Quaternion();
    this.updateForward();
  }

  // ───────────────────────── モデル ─────────────────────────
  #buildModel() {
    const d = CONFIG.drone;
    const a = this.assets;
    const g = this.object;
    const look = this.look;

    const bodyMat = a.metal(`droneBody:${look.body}`, look.body, { roughness: 0.4, metalness: 0.8 });
    const accentMat = a.emissive(`droneAccent:${look.accent}`, look.accent, 2.6);
    const rotorMat = a.material('rotorDisc', () =>
      new THREE.MeshBasicMaterial({ color: look.rotor, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
    );
    const bladeMat = a.metal('rotorBlade', 0x9fd8e6, { roughness: 0.3, metalness: 0.6 });

    // 中央ボディ（前後に細長い箱＋キャノピー）
    const body = new THREE.Mesh(a.geometry('droneBody', () => new THREE.BoxGeometry(0.9, 0.42, 1.7)), bodyMat);
    g.add(body);

    const canopy = new THREE.Mesh(a.geometry('droneCanopy', () => new THREE.SphereGeometry(0.52, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55)), accentMat);
    canopy.scale.set(0.95, 0.7, 1.4);
    canopy.position.set(0, 0.14, -0.18);
    g.add(canopy);

    // 機首のセンサー球（FPV カメラの位置を意識させる）
    const sensor = new THREE.Mesh(a.geometry('droneSensor', () => new THREE.SphereGeometry(0.22, 16, 12)), a.metal('sensorGlass', 0x0b1a22, { roughness: 0.1, metalness: 0.9 }));
    sensor.position.set(0, -0.18, -0.82);
    g.add(sensor);
    const sensorRing = new THREE.Mesh(a.geometry('sensorRing', () => new THREE.TorusGeometry(0.24, 0.035, 8, 20)), accentMat);
    sensorRing.position.copy(sensor.position);
    sensorRing.rotation.x = Math.PI / 2;
    g.add(sensorRing);

    // 4 本のアーム＋ローター
    const armGeo = a.geometry('droneArm', () => new THREE.BoxGeometry(0.1, 0.08, 1.55));
    const hubGeo = a.geometry('droneHub', () => new THREE.CylinderGeometry(0.13, 0.16, 0.18, 12));
    const discGeo = a.geometry('rotorDiscMesh', () => new THREE.CircleGeometry(0.72, 24));
    const bladeGeo = a.geometry('rotorBladeMesh', () => new THREE.BoxGeometry(1.36, 0.02, 0.1));

    this.rotors = [];
    const offsets = [
      [0.62, -0.62],
      [-0.62, -0.62],
      [0.62, 0.62],
      [-0.62, 0.62],
    ];
    for (const [x, z] of offsets) {
      const arm = new THREE.Mesh(armGeo, bodyMat);
      const len = Math.hypot(x, z);
      arm.position.set(x * 0.5, 0, z * 0.5);
      arm.scale.z = len / 1.55;
      arm.lookAt(new THREE.Vector3(x, 0, z));
      arm.rotateY(Math.PI);
      this.object.add(arm);

      const hub = new THREE.Mesh(hubGeo, bodyMat);
      hub.position.set(x, 0.02, z);
      g.add(hub);

      const rotor = new THREE.Group();
      rotor.position.set(x, 0.14, z);

      const blade = new THREE.Mesh(bladeGeo, bladeMat);
      rotor.add(blade);

      const disc = new THREE.Mesh(discGeo, rotorMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = 0.02;
      rotor.add(disc);

      // ローター先端のライト
      const tip = new THREE.Mesh(a.geometry('rotorTip', () => new THREE.SphereGeometry(0.045, 6, 5)), accentMat);
      tip.position.set(0.66, 0, 0);
      rotor.add(tip);

      g.add(rotor);
      this.rotors.push(rotor);
    }

    // 下部のペイロード（ロケットポッド）
    const pod = new THREE.Mesh(a.geometry('dronePod', () => new THREE.CylinderGeometry(0.16, 0.2, 0.9, 10)), bodyMat);
    pod.rotation.x = Math.PI / 2;
    pod.position.set(0, -0.34, 0.1);
    g.add(pod);
    for (const sx of [-1, 1]) {
      const tube = new THREE.Mesh(a.geometry('droneTube', () => new THREE.CylinderGeometry(0.09, 0.09, 0.95, 8)), a.emissive('tube', 0x7a2222, 1.2));
      tube.rotation.x = Math.PI / 2;
      tube.position.set(sx * 0.42, -0.3, 0);
      g.add(tube);
    }

    // バッテリー残量に応じて点滅させる LED（被弾表現）
    this.led = new THREE.Mesh(a.geometry('droneLed', () => new THREE.SphereGeometry(0.11, 10, 8)), a.emissive('droneLedRed', 0xff2a3a, 3));
    this.led.position.set(0, 0.05, 0.92);
    g.add(this.led);

    // スロットル光（下向きの淡い光。低空での位置把握に）
    const thr = new THREE.Mesh(
      a.geometry('thrustCone', () => new THREE.ConeGeometry(0.75, 1.9, 14, 1, true)),
      a.glow('thrust', 0x34e3ff, 0.13),
    );
    thr.rotation.x = Math.PI;
    thr.position.y = -1.05;
    g.add(thr);
    this.thrustGlow = thr;

    // 機体ごとのプロポーション（同じ見た目だと選ぶ意味がない／設計書 §13.6）
    this.object.scale.setScalar(look.scale ?? 1);
    this.object.position.copy(this.position);
  }

  /** 装備変更時に呼ぶ（色・スケールの再適用は作り直しが確実なので Game 側で行う） */
  get loadoutSignature() {
    return `${this.look.body}:${this.look.accent}:${this.look.scale}`;
  }

  // ───────────────────────── 更新 ─────────────────────────
  /**
   * @param {number} dt
   * @param {import('../core/TouchInput.js').TouchInput} input
   */
  update(dt, input) {
    const d = this.stats;
    if (!this.alive) {
      this.#animateIdle(dt);
      return;
    }

    // ── 視線（右スティック / config 由来の感度）
    // タッチ操作ではスティックの傾き量を「角速度」に変換する（設計書 §3）
    const look = input.lookAxes();
    const cfgTouch = CONFIG.touch;
    const lookSpeed = cfgTouch.lookSensitivity;
    this.yaw -= look.x * lookSpeed * dt;
    this.pitch += (cfgTouch.lookInvertY ? -1 : 1) * look.y * lookSpeed * dt * 0.85;
    this.pitch = THREE.MathUtils.clamp(this.pitch, d.pitchMin, d.pitchMax);

    // ── 水平移動（視線基準）
    const move = input.moveAxes();
    this.boosting = input.boosting;

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    // 前方向（yaw のみ。ピッチは移動に影響させない＝ホバリング機らしさ）
    const fx = -sinY;
    const fz = -cosY;
    // 右方向
    const rx = cosY;
    const rz = -sinY;

    const speed = d.maxSpeed * (this.boosting ? d.boostMultiplier : 1);
    const wantedX = (fx * move.forward + rx * move.strafe) * speed;
    const wantedZ = (fz * move.forward + rz * move.strafe) * speed;
    const wantedY = THREE.MathUtils.clamp(move.lift, -1, 1) * d.maxVerticalSpeed;

    const hasMove = Math.abs(move.forward) + Math.abs(move.strafe) + Math.abs(move.lift) > 0;
    const k = hasMove ? (this.boosting ? d.accel * d.boostAccel : d.accel) : d.drag;
    const alpha = 1 - Math.exp(-k * dt);

    this.velocity.x += (wantedX - this.velocity.x) * alpha;
    this.velocity.z += (wantedZ - this.velocity.z) * alpha;
    this.velocity.y += (wantedY - this.velocity.y) * alpha;

    // ── 位置
    this.position.addScaledVector(this.velocity, dt);
    this.position.y = THREE.MathUtils.clamp(this.position.y, d.altitudeMin, d.altitudeMax);
    if (this.position.y <= d.altitudeMin + 0.01) this.velocity.y = Math.max(0, this.velocity.y);

    // ── 境界（ソフトに押し戻す）
    const half = CONFIG.world.size / 2;
    const soft = d.boundarySoftness;
    for (const [axis, sign] of /** @type {const} */ ([['x', 1], ['x', -1], ['z', 1], ['z', -1]])) {
      const edge = half - soft;
      const v = this.position[axis] * sign;
      if (v > edge) {
        const over = v - edge;
        const push = Math.min(over / soft, 1);
        // 外側へ向かう速度を殺し、内向きに押し返す
        if (this.velocity[axis] * sign > 0) this.velocity[axis] *= 1 - Math.min(1, push * dt * 6);
        this.position[axis] -= sign * over * Math.min(1, dt * 2.2);
        this.velocity[axis] -= sign * (60 * push * dt);
      }
    }

    if (this.invuln > 0) this.invuln = Math.max(0, this.invuln - dt);

    this.#animate(dt, dt);
    this.updateForward();
    this.object.position.copy(this.position);
  }

  /** 姿勢とローターの見た目を更新 */
  #animate(dt) {
    const d = this.stats;

    // 速度を機体座標系に落とす
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const vx = this.velocity.x;
    const vz = this.velocity.z;
    const localRight = vx * cosY + vz * -sinY;
    const localForward = vx * -sinY + vz * -cosY;

    const targetBank = THREE.MathUtils.clamp(-localRight / d.maxSpeed, -1, 1) * d.bankAmount;
    const targetTilt = THREE.MathUtils.clamp(localForward / d.maxSpeed, -1, 1) * d.tiltAmount;
    const s = 1 - Math.exp(-d.viewLerpSpeed * dt);

    this.bank += (targetBank - this.bank) * s;
    this.tilt += (targetTilt - this.tilt) * s;

    // 機体の向き：yaw/pitch（視線）＋ 見た目のバンク
    // 視線のピッチはカメラ側で使う。機体は「前傾」だけ反映して自然に見せる。
    this.object.rotation.set(0, 0, 0);
    this.object.rotateY(this.yaw);
    this.object.rotateX(this.tilt * 0.9);
    this.object.rotateZ(this.bank);

    // ローター回転（ブーストで速く）
    const spin = d.rotorSpeed * (this.boosting ? 1.5 : 1) * dt;
    this.rotorSpin += spin;
    for (let i = 0; i < this.rotors.length; i++) {
      this.rotors[i].rotation.y = this.rotorSpin * (i % 2 === 0 ? 1 : -1);
    }

    // スロットル光の強さ
    const thr = Math.min(1, Math.abs(this.velocity.y) / d.maxVerticalSpeed + 0.25);
    this.thrustGlow.material.opacity = 0.08 + thr * 0.12;

    // 被弾 LED
    if (this.health < this.stats.maxHealth * 0.35) {
      const blink = 0.5 + 0.5 * Math.sin(performance.now() * 0.012);
      this.led.material.emissiveIntensity = 1 + blink * 3;
    } else {
      this.led.material.emissiveIntensity = 1.2;
    }
  }

  #animateIdle(dt) {
    // 撃墜後：少し傾いて落下
    this.object.rotation.z += dt * 1.4;
    this.position.y = Math.max(1.2, this.position.y - dt * 12);
    this.object.position.copy(this.position);
  }

  /** 視線方向の単位ベクトル */
  updateForward() {
    const cp = Math.cos(this.pitch);
    this.forward.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp).normalize();
  }

  /** FPV カメラが置かれるべきローカル位置（機体前方） */
  get fpvMountLocal() {
    const c = CONFIG.camera.fpv;
    return new THREE.Vector3(0, -c.down, -c.forward);
  }

  /**
   * ダメージを受ける。無敵時間中は無効。
   * @param {number} amount
   * @returns {boolean} 実際にダメージが入ったか
   */
  damage(amount) {
    if (!this.alive || this.invuln > 0) return false;
    this.health = Math.max(0, this.health - amount);
    this.invuln = CONFIG.game.respawnInvuln * 0.25;
    if (this.health <= 0) {
      this.alive = false;
      return true;
    }
    return true;
  }

  heal(amount) {
    this.health = Math.min(this.stats.maxHealth, this.health + amount);
  }

  reset() {
    const d = this.stats;
    this.position.set(d.spawn.x, d.spawn.y, d.spawn.z);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = -0.12;
    this.health = d.maxHealth;
    this.alive = true;
    this.invuln = 0;
    this.bank = 0;
    this.tilt = 0;
    this.object.rotation.set(0, 0, 0);
    this.object.position.copy(this.position);
    this.updateForward();
  }

  /** ロケットの発射位置（ワールド座標） */
  muzzleWorld(out = new THREE.Vector3()) {
    return out.copy(this.position).addScaledVector(this.forward, 1.9);
  }

  get speed() {
    return this.velocity.length();
  }
}
