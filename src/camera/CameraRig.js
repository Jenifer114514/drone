import * as THREE from 'three';
import { CONFIG } from '../config.js';

/**
 * CameraRig — 三人称 / FPV をブレンドして 1 台のカメラを駆動する（設計書 §6）。
 *
 * なぜ 2 リグを評価して混ぜるのか：
 *  - カメラを 2 台持ち替えると、切替時に位置・FOV がワープして酔う。
 *  - 単一の「blend（0=三人称, 1=FPV）」を持ち、毎フレーム両方を評価して lerp すれば、
 *    切替中も両視点の情報を保ったまま連続的に遷移できる。
 */

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _m4 = new THREE.Matrix4();

export class CameraRig {
  /**
   * @param {THREE.PerspectiveCamera} camera
   * @param {import('../world/World.js').World} world
   * @param {object} [cameraConfig] resolveLoadout().camera（光学で FOV が変わる）
   */
  constructor(camera, world, cameraConfig) {
    this.camera = camera;
    this.world = world;
    /** 光学装備で変化するカメラ設定 */
    this.conf = cameraConfig ?? CONFIG.camera;

    /** 0 = 三人称, 1 = FPV */
    this.blend = 0;
    this.targetBlend = 0;

    this.position = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.fov = this.conf.fovChase;

    this.chasePos = new THREE.Vector3();
    this.chaseQuat = new THREE.Quaternion();
    this.fpvPos = new THREE.Vector3();
    this.fpvQuat = new THREE.Quaternion();

    this.smoothChasePos = new THREE.Vector3();
    this.smoothChaseQuat = new THREE.Quaternion();
    this.initialized = false;

    // 被弾シェイク
    this.shake = 0;
    this.shakeTime = 0;

    this.fpvRoll = 0;

    // ── 搭載カメラの再現（設計書 §14.3）
    /** 映像遅延のヒストリ（FPV のみ遅延をかける） */
    this.history = [];
    this.historyInterval = 1 / 60;
    this.historyAccum = 0;
    this.noiseT = 0;

    // 初回フレームから使えるよう、機体位置を仮置きする
    // （未初期化のまま #evalFpv が走ると NaN になるため）
    this.history.push({
      t: performance.now() * 0.001,
      px: 0, py: CONFIG.drone.spawn.y, pz: CONFIG.drone.spawn.z,
      yaw: 0, pitch: -0.12, bank: 0,
    });
  }

  /** @param {boolean} fpv */
  setMode(fpv) {
    this.targetBlend = fpv ? 1 : 0;
  }

  get isFpv() {
    return this.targetBlend > 0.5;
  }

  /** 被弾時の揺れを加える */
  addShake(amount) {
    this.shake = Math.min(2.4, this.shake + amount);
  }

  /**
   * @param {number} dt
   * @param {import('../entities/Drone.js').Drone} drone
   */
  update(dt, drone) {
    const c = this.conf;

    // ── ブレンド係数（切替は 0.45s 程度で滑らかに）
    const bStep = 1 - Math.exp(-c.blendSpeed * dt);
    this.blend += (this.targetBlend - this.blend) * bStep;
    // 端数はスナップ（無限小の補間を防ぐ）
    if (Math.abs(this.targetBlend - this.blend) < 0.0005) this.blend = this.targetBlend;

    const b = this.blend;

    // ── 三人称リグ
    this.#evalChase(drone, dt);
    // ── FPV リグ
    this.#evalFpv(drone, dt);

    // ── 合成
    this.position.lerpVectors(this.chasePos, this.fpvPos, b);
    this.camera.position.copy(this.position);

    this.quaternion.slerpQuaternions(this.chaseQuat, this.fpvQuat, b);
    if (b > 0.98) this.quaternion.copy(this.fpvQuat);
    this.camera.quaternion.copy(this.quaternion);

    this.fov = THREE.MathUtils.lerp(c.fovChase, c.fovFpv, b);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }

    // ── シェイク（減衰振動）
    if (this.shake > 0.001) {
      this.shakeTime += dt;
      this.shake = Math.max(0, this.shake - this.shake * (this.conf.shake?.decay ?? 5.5) * dt - 0.02 * dt);
      const s = this.shake;
      const t = this.shakeTime * 42;
      // 単純なノイズ（サイン合成）で十分リアルに見える
      const ox = Math.sin(t * 1.7) * 0.22 * s;
      const oy = Math.sin(t * 2.3 + 1.1) * 0.18 * s;
      this.camera.position.x += ox;
      this.camera.position.y += oy;
      _euler.set(
        Math.sin(t * 2.1 + 0.4) * 0.018 * s,
        Math.sin(t * 1.4 + 2.2) * 0.02 * s,
        Math.sin(t * 1.9 + 3.1) * 0.03 * s,
      );
      _q1.setFromEuler(_euler);
      this.camera.quaternion.multiply(_q1);
    }

    this.camera.updateMatrixWorld();
  }

  // ───────────────────────── 三人称 ─────────────────────────
  #evalChase(drone, dt) {
    const c = this.conf.chase;

    // 注視点：機体の少し前方
    const look = _v1.copy(drone.position).addScaledVector(drone.forward, c.lookAhead);

    // 理想位置：視線の逆方向 + 上方
    const back = _v2.copy(drone.forward).multiplyScalar(-c.distance);
    const desired = _v3.copy(drone.position).add(back);
    desired.y += c.height;

    // カメラコリジョン：建物にめり込まないように手前へ
    const dir = _v1.copy(desired).sub(drone.position);
    const dist = dir.length();
    if (dist > 0.01) {
      dir.divideScalar(dist);
      const clear = this.world.rayBoxDistance(drone.position, dir, dist);
      if (clear < dist) {
        desired.copy(drone.position).addScaledVector(dir, Math.max(1.8, clear - c.collisionPadding));
      }
    }
    // 地面より下に行かない
    desired.y = Math.max(1.1, desired.y);

    if (!this.initialized) {
      this.smoothChasePos.copy(desired);
      this.initialized = true;
    } else {
      // 位置は「バネ」ではなく指数補間（フレームレート非依存）
      const k = 1 - Math.exp(-c.positionLerp * dt);
      this.smoothChasePos.lerp(desired, k);
    }
    this.chasePos.copy(this.smoothChasePos);

    // 注視方向（ヨー/ピッチ + わずかなロール）
    _euler.set(drone.pitch * 0.72, drone.yaw, drone.bank * 0.28, 'YXZ');
    _q1.setFromEuler(_euler);
    // 位置と向きを直接作る（lookAt だとロールが消える）
    this.chaseQuat.slerp(_q1, 1 - Math.exp(-c.rotationLerp * dt));
    void look;
  }

  // ───────────────────────── FPV ─────────────────────────
  /**
   * FPV カメラ。実機の搭載カメラを再現する（設計書 §14.3）：
   *  - 映像遅延：数フレーム前の機体状態からカメラ姿勢を作る（latency）
   *  - 手ブレ：ジンバル無し/風の強さに応じて揺れる（jitter × 突風）
   */
  #evalFpv(drone, dt) {
    const cf = this.conf;
    const latency = Math.min(cf.maxLatency ?? 0.13, (cf.latency ?? 0) );

    // ── 遅延バッファ（一定間隔で機体状態を記録し、latency 秒前の状態を使う）
    this.historyAccum += dt;
    if (this.historyAccum >= this.historyInterval || this.history.length === 0) {
      this.historyAccum = 0;
      this.history.push({
        t: performance.now() * 0.001,
        px: drone.position.x, py: drone.position.y, pz: drone.position.z,
        yaw: drone.yaw, pitch: drone.pitch, bank: drone.bank,
      });
      // 0.2 秒ぶんだけ保持（メモリと精度のバランス）
      while (this.history.length > 1 && performance.now() * 0.001 - this.history[0].t > 0.22) {
        this.history.shift();
      }
    }

    let src = drone;
    if (latency > 0.001 && this.history.length > 0) {
      const nowT = performance.now() * 0.001;
      const want = nowT - latency;
      // 目的の時刻に最も近いスナップショットを選ぶ
      let best = this.history[0];
      let bestDiff = Infinity;
      for (const h of this.history) {
        const d2 = Math.abs(h.t - want);
        if (d2 < bestDiff) { bestDiff = d2; best = h; }
      }
      src = best;
    }

    // ── 位置（機体のローカルマウント → ワールド）
    // src は「ヒストリのスナップショット」か「ドローン本体」のどちらか
    const px = src.px ?? src.position.x;
    const py = src.py ?? src.position.y;
    const pz = src.pz ?? src.position.z;
    const syaw = src.yaw;
    const spitch = src.pitch;
    const sbank = src.bank ?? 0;

    const local = drone.fpvMountLocal;
    _m4.makeRotationY(syaw);
    local.applyMatrix4(_m4);
    this.fpvPos.set(px, py, pz).add(local);

    // ── 向き：ヨー / ピッチ + バンク（没入感）
    this.fpvRoll += (sbank * 0.55 - this.fpvRoll) * Math.min(1, dt * 10);
    _euler.set(spitch, syaw, this.fpvRoll, 'YXZ');
    this.fpvQuat.setFromEuler(_euler);

    // ── 手ブレ：機体の揺れ＋突風。jitter が大きい機体ほど揺れる
    this.noiseT += dt;
    const jit = (cf.jitter ?? 0) * (0.35 + (drone.gustIntensity ?? 0) * 1.4);
    if (jit > 0.001) {
      const t = this.noiseT;
      const jx = (Math.sin(t * 27.3) * 0.6 + Math.sin(t * 41.1 + 1.7) * 0.4) * 0.0042 * jit;
      const jy = (Math.sin(t * 23.7 + 1.3) * 0.6 + Math.sin(t * 37.9) * 0.4) * 0.0038 * jit;
      const jr = (Math.sin(t * 19.1 + 2.4) * 0.5 + Math.sin(t * 31.3) * 0.5) * 0.006 * jit;
      _q2.setFromEuler(_euler.set(jy, jx, jr, 'YXZ'));
      this.fpvQuat.multiply(_q2);
      // 位置の揺れ（実機は機体の振動が映像に乗る）
      this.fpvPos.x += Math.sin(t * 33.1) * 0.012 * jit;
      this.fpvPos.y += Math.sin(t * 29.7 + 1.1) * 0.014 * jit;
    }
  }

  /**
   * 照準方向。設計書 §6 のとおり、両視点で「同じワールド方向」を狙う。
   * 三人称でも FPV でも drone.forward（ヨー/ピッチ由来）を使うため、
   * 見た目のカメラが違っても弾道は一致する。
   * @param {import('../entities/Drone.js').Drone} drone
   * @param {THREE.Vector3} out
   */
  aimDirection(drone, out = new THREE.Vector3()) {
    return out.copy(drone.forward);
  }

  /** 光学装備の変更を反映する */
  setCameraConfig(cameraConfig) {
    this.conf = cameraConfig;
    this.history.length = 0; // 遅延バッファはリセット（機体変更で姿勢が飛ばないように）
    this.historyAccum = 0;
  }

  reset() {
    this.initialized = false;
    this.history.length = 0;
    this.historyAccum = 0;
    this.blend = 0;
    this.targetBlend = 0;
    this.shake = 0;
    this.fpvRoll = 0;
  }
}
