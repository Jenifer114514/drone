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
    // 実機の空力（設計書 §14.2）
    this.elapsed = 0;
    this.wind = new THREE.Vector3();
    this.turnRate = 0;      // 実際の旋回レート（バンク旋回の計算用）
    this.gustIntensity = 0; // 突風の強さ（映像の手ブレに効かせる）

    this.object = new THREE.Group();
    this.object.name = 'drone';
    this.#buildModel();

    this.forward = new THREE.Vector3();
    this.tmpV = new THREE.Vector3();
    this.tmpQ = new THREE.Quaternion();
    this.updateForward();
  }

  // ───────────────────────── モデル（設計書 §14.1） ─────────────────────────
  /**
   * 実機のプロポーションを再現する。
   * look.style ごとに「アーム長・ローター径・ボディ形状」を変え、
   * 実機らしいディテール（ジンバル・脚・アンテナ・プロペラのブラー）を付ける。
   */
  #buildModel() {
    const a = this.assets;
    const g = this.object;
    const look = this.look;
    const style = look.style ?? 'quad-mid';

    const armLen = look.armLength ?? 0.66;
    const rotorR = look.rotorRadius ?? 0.7;
    const bodyH = look.bodyHeight ?? 0.38;
    const key = style; // キャッシュキー（機体形状ごとに 1 度だけ生成）

    const bodyMat = a.metal(`droneBody:${look.body}`, look.body, { roughness: 0.42, metalness: 0.75 });
    const darkMat = a.metal(`droneDark:${look.body}`, 0x0b0f14, { roughness: 0.6, metalness: 0.6 });
    const accentMat = a.emissive(`droneAccent:${look.accent}`, look.accent, 2.6);
    const glassMat = a.metal('sensorGlass', 0x0b1a22, { roughness: 0.1, metalness: 0.9 });

    // プロペラ：実機の映像では回転ブラーでほぼ見えない（§14.1）
    const propBlurMat = a.material(`propBlur:${look.rotor}`, () =>
      new THREE.MeshBasicMaterial({
        color: look.rotor, transparent: true, opacity: 0.16,
        side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
      }),
    );
    const bladeMat = a.metal('rotorBlade', 0x8fa8b4, { roughness: 0.35, metalness: 0.5 });

    // ── ボディ（形状はスタイルで変える）
    if (style === 'fixed-wing') {
      // 固定翼：細長い胴体＋主翼＋尾翼（ローターは推進プロペラとして尾部に）
      const fuselage = new THREE.Mesh(
        a.geometry('fwFuselage', () => new THREE.CylinderGeometry(0.16, 0.1, 2.4, 10)),
        bodyMat,
      );
      fuselage.rotation.x = Math.PI / 2;
      g.add(fuselage);

      const nose = new THREE.Mesh(a.geometry('fwNose', () => new THREE.ConeGeometry(0.17, 0.55, 10)), bodyMat);
      nose.rotation.x = -Math.PI / 2;
      nose.position.z = -1.45;
      g.add(nose);

      const span = look.wingSpan ?? 2.6;
      const wing = new THREE.Mesh(a.geometry('fwWing', () => new THREE.BoxGeometry(1, 0.07, 0.4)), bodyMat);
      wing.scale.set(span, 1, 1);
      wing.position.set(0, 0.06, -0.1);
      g.add(wing);

      // 上反角（実機らしい V 字）
      const wingL = new THREE.Mesh(a.geometry('fwWingL', () => new THREE.BoxGeometry(span * 0.5, 0.06, 0.42)), bodyMat);
      wingL.position.set(-span * 0.25, 0.16, -0.1);
      wingL.rotation.z = 0.1;
      g.add(wingL);
      const wingR = wingL.clone();
      wingR.position.x = span * 0.25;
      wingR.rotation.z = -0.1;
      g.add(wingR);
      wing.visible = false;

      const tail = new THREE.Mesh(a.geometry('fwTail', () => new THREE.BoxGeometry(0.85, 0.06, 0.28)), bodyMat);
      tail.position.set(0, 0.1, 1.1);
      g.add(tail);
      const fin = new THREE.Mesh(a.geometry('fwFin', () => new THREE.BoxGeometry(0.06, 0.42, 0.3)), bodyMat);
      fin.position.set(0, 0.3, 1.15);
      g.add(fin);

      // 尾部の推進プロペラ
      const prop = new THREE.Group();
      prop.position.set(0, 0, 1.28);
      const pb = new THREE.Mesh(a.geometry('fwPropBlade', () => new THREE.BoxGeometry(0.7, 0.02, 0.07)), bladeMat);
      prop.add(pb);
      const disc = new THREE.Mesh(a.geometry('fwPropDisc', () => new THREE.CircleGeometry(0.36, 18)), propBlurMat);
      prop.add(disc);
      g.add(prop);
      this.rotors = [prop];

      // 首のジンバル
      const sensor = new THREE.Mesh(a.geometry('gimbalBall', () => new THREE.SphereGeometry(0.17, 14, 10)), glassMat);
      sensor.position.set(0, -0.16, -1.15);
      g.add(sensor);
      this.gimbal = sensor;
    } else {
      // ── マルチローター機：スタイルで太さ・長さを変える
      const isHeavy = style === 'heavy';
      const isFpv = style === 'fpv';
      const isSmall = style === 'quad-small';
      const bodyW = isHeavy ? 1.1 : isFpv ? 0.52 : isSmall ? 0.62 : 0.78;
      const bodyD = isHeavy ? 1.9 : isFpv ? 0.72 : isSmall ? 1.25 : 1.55;

      const body = new THREE.Mesh(
        a.geometry(`droneBodyMesh:${style}`, () => new THREE.BoxGeometry(bodyW, bodyH, bodyD)),
        bodyMat,
      );
      g.add(body);

      // 実機らしい「殻」の丸み（正面から見たときの印象）
      const shell = new THREE.Mesh(
        a.geometry(`droneShell:${style}`, () => new THREE.SphereGeometry(1, 14, 10)),
        bodyMat,
      );
      shell.scale.set(bodyW * 0.52, bodyH * 0.55, bodyD * 0.42);
      shell.position.y = bodyH * 0.18;
      g.add(shell);

      // バッテリーの張り出し（実機は背面が膨らむ）
      const batt = new THREE.Mesh(
        a.geometry(`droneBatt:${style}`, () => new THREE.BoxGeometry(bodyW * 0.72, bodyH * 0.5, bodyD * 0.5)),
        darkMat,
      );
      batt.position.set(0, bodyH * 0.62, bodyD * 0.06);
      g.add(batt);

      // アーム＋ローター
      const armGeo = a.geometry(`droneArm:${style}`, () => new THREE.BoxGeometry(isHeavy ? 0.16 : 0.09, 0.07, 1));
      const hubGeo = a.geometry(`droneHub:${style}`, () => new THREE.CylinderGeometry(0.1, 0.13, 0.16, 10));
      const discGeo = a.geometry(`propDisc:${style}`, () => new THREE.CircleGeometry(1, 20));
      const bladeGeo = a.geometry(`propBlade:${style}`, () => new THREE.BoxGeometry(1, 0.015, 0.075));

      this.rotors = [];
      const offsets = [
        [armLen, -armLen],
        [-armLen, -armLen],
        [armLen, armLen],
        [-armLen, armLen],
      ];
      for (const [x, z] of offsets) {
        const len = Math.hypot(x, z);

        const arm = new THREE.Mesh(armGeo, bodyMat);
        arm.position.set(x * 0.5, 0, z * 0.5);
        arm.scale.z = len;
        arm.lookAt(new THREE.Vector3(x, 0, z));
        arm.rotateY(Math.PI);
        g.add(arm);

        const hub = new THREE.Mesh(hubGeo, darkMat);
        hub.position.set(x, 0.01, z);
        g.add(hub);

        const rotor = new THREE.Group();
        rotor.position.set(x, 0.09, z);

        const blade = new THREE.Mesh(bladeGeo, bladeMat);
        blade.scale.set(rotorR * 2, 1, 1);
        rotor.add(blade);

        // 回転ブラー（実機の映像らしく半透明の円盤に見える）
        const disc = new THREE.Mesh(discGeo, propBlurMat);
        disc.rotation.x = -Math.PI / 2;
        disc.scale.setScalar(rotorR);
        rotor.add(disc);

        g.add(rotor);
        this.rotors.push(rotor);
      }

      // ジンバルカメラ（実機の象徴。STRIKER は固定カメラなので省く）
      if (look.gimbal) {
        const mount = new THREE.Mesh(
          a.geometry('gimbalMount', () => new THREE.BoxGeometry(0.16, 0.1, 0.16)),
          darkMat,
        );
        mount.position.set(0, -bodyH * 0.55, -bodyD * 0.34);
        g.add(mount);

        const ball = new THREE.Mesh(a.geometry('gimbalBall', () => new THREE.SphereGeometry(0.17, 14, 10)), glassMat);
        ball.position.set(0, -bodyH * 0.72, -bodyD * 0.38);
        g.add(ball);

        const ring = new THREE.Mesh(a.geometry('gimbalRing', () => new THREE.TorusGeometry(0.19, 0.022, 6, 16)), accentMat);
        ring.position.copy(ball.position);
        ring.rotation.x = Math.PI / 2;
        g.add(ring);
        this.gimbal = ball;
      } else {
        // FPV 機：機首に固定カメラ（上向きに傾ける）
        const cam = new THREE.Mesh(a.geometry('fpvCam', () => new THREE.BoxGeometry(0.22, 0.18, 0.24)), darkMat);
        cam.position.set(0, -0.06, -bodyD * 0.5);
        cam.rotation.x = look.cameraTilt ?? 0.28;
        g.add(cam);
        const lens = new THREE.Mesh(a.geometry('fpvLens', () => new THREE.CylinderGeometry(0.07, 0.07, 0.06, 10)), accentMat);
        lens.rotation.x = Math.PI / 2;
        lens.position.set(0, -0.06, -bodyD * 0.5 - 0.14);
        g.add(lens);
        this.gimbal = cam;
      }

      // 脚（実機は着陸脚が付く）
      if (look.legs) {
        for (const sx of [-1, 1]) {
          const leg = new THREE.Mesh(a.geometry('droneLeg', () => new THREE.CylinderGeometry(0.03, 0.03, bodyH * 1.1, 5)), darkMat);
          leg.position.set(sx * bodyW * 0.4, -bodyH * 0.85, 0);
          leg.rotation.z = sx * 0.18;
          g.add(leg);
          const foot = new THREE.Mesh(a.geometry('droneFoot', () => new THREE.BoxGeometry(0.18, 0.03, 0.12)), darkMat);
          foot.position.set(sx * bodyW * 0.44, -bodyH * 1.35, 0);
          g.add(foot);
        }
      }

      // アンテナ（実機は 1〜3 本）
      for (let i = 0; i < (look.antennas ?? 1); i++) {
        const ant = new THREE.Mesh(a.geometry('droneAntenna', () => new THREE.CylinderGeometry(0.012, 0.012, 0.42, 4)), darkMat);
        ant.position.set((i - (look.antennas - 1) / 2) * 0.18, bodyH * 0.9, bodyD * 0.34);
        ant.rotation.x = -0.35;
        g.add(ant);
      }

      // 武装ポッド（機体の性格を出す）
      if (isFpv) {
        // FPV 機：機首に「投下物」を載せる
        const payload = new THREE.Mesh(a.geometry('fpvPayload', () => new THREE.BoxGeometry(0.2, 0.2, 0.3)), darkMat);
        payload.position.set(0, -bodyH * 0.7, -0.05);
        g.add(payload);
      } else {
        for (const sx of [-1, 1]) {
          const tube = new THREE.Mesh(
            a.geometry(`droneTube:${style}`, () => new THREE.CylinderGeometry(0.07, 0.09, bodyD * 0.55, 8)),
            a.emissive('tube', 0x7a2222, 1.2),
          );
          tube.rotation.x = Math.PI / 2;
          tube.position.set(sx * bodyW * 0.52, -bodyH * 0.45, 0);
          g.add(tube);
        }
      }
    }

    // 航行灯（実機：赤=左翼/後、緑=右翼/前）
    this.led = new THREE.Mesh(a.geometry('droneLed', () => new THREE.SphereGeometry(0.075, 8, 6)), a.emissive('droneLedRed', 0xff2a3a, 3));
    this.led.position.set(-(look.armLength ?? 0.6), 0.02, (look.armLength ?? 0.6) * 0.9);
    g.add(this.led);
    const ledGreen = new THREE.Mesh(a.geometry('droneLedGreen', () => new THREE.SphereGeometry(0.065, 8, 6)), a.emissive('droneLedGreen', 0x2aff6a, 2.6));
    ledGreen.position.set(look.armLength ?? 0.6, 0.02, (look.armLength ?? 0.6) * 0.9);
    g.add(ledGreen);

    // スロットル光（低空での位置把握用の演出）
    const thr = new THREE.Mesh(
      a.geometry('thrustCone', () => new THREE.ConeGeometry(0.7, 1.7, 12, 1, true)),
      a.glow('thrust', look.accent, 0.1),
    );
    thr.rotation.x = Math.PI;
    thr.position.y = -1.0;
    g.add(thr);
    this.thrustGlow = thr;

    this.object.scale.setScalar(look.scale ?? 1);
    this.object.position.copy(this.position);
  }

  /** 装備変更時に呼ぶ（色・スケールの再適用は作り直しが確実なので Game 側で行う） */
  get loadoutSignature() {
    return `${this.look.style}:${this.look.body}:${this.look.accent}:${this.look.scale}`;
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
    this.elapsed += dt;
    const look = input.lookAxes();
    const lookSpeed = CONFIG.touch.lookSensitivity;
    this.yaw -= look.x * lookSpeed * dt;
    this.pitch += (CONFIG.touch.lookInvertY ? -1 : 1) * look.y * lookSpeed * dt * 0.85;
    this.pitch = THREE.MathUtils.clamp(this.pitch, d.pitchMin, d.pitchMax);

    // ── 水平移動（視線基準）
    const move = input.moveAxes();
    this.boosting = input.boosting;

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fx = -sinY;   // 前方向（yaw のみ。ピッチは移動に影響させない＝ホバリング機らしさ）
    const fz = -cosY;
    const rx = cosY;    // 右方向
    const rz = -sinY;

    const speed = d.maxSpeed * (this.boosting ? d.boostMultiplier : 1);
    const wantedX = (fx * move.forward + rx * move.strafe) * speed;
    const wantedZ = (fz * move.forward + rz * move.strafe) * speed;

    // 実機の癖：上昇より下降が速い（§14.2）
    const lift = THREE.MathUtils.clamp(move.lift, -1, 1);
    const vGain = lift < 0 ? (d.descentGain ?? 1.28) : 1;
    let wantedY = lift * d.maxVerticalSpeed * vGain;

    // 入力を離すとわずかに沈む（実機は高度保持が完璧ではない）
    const hasMove = Math.abs(move.forward) + Math.abs(move.strafe) + Math.abs(move.lift) > 0;
    if (Math.abs(lift) < 0.05 && this.stats.hoverSink) wantedY -= this.stats.hoverSink;

    // ── 突風：ゆっくり変化するノイズで位置を押す（§14.2）
    const windS = d.windStrength ?? 0;
    if (windS > 0) {
      const period = d.windPeriod ?? 7.5;
      const t = this.elapsed;
      const nx = Math.sin(t * (Math.PI * 2) / period) * 0.7 + Math.sin(t * 1.7 + 1.3) * 0.3;
      const nz = Math.cos(t * (Math.PI * 2) / (period * 1.31)) * 0.7 + Math.cos(t * 2.1 + 0.7) * 0.3;
      const gust = Math.min(1, Math.abs(nx) + Math.abs(nz));
      this.gustIntensity += (gust - this.gustIntensity) * Math.min(1, dt * 1.5);
      // 突風は「目標速度」をわずかにずらす（操作不能にはしない）
      this.wind.set(nx * windS, 0, nz * windS);
    } else {
      this.wind.set(0, 0, 0);
      this.gustIntensity = Math.max(0, this.gustIntensity - dt);
    }

    // ── 慣性（機体ごと）＋バンク旋回
    // 実機はバンクして曲がるので、前進速度が高いほど旋回がよく効く（§14.2）
    const fwd = this.velocity.x * fx + this.velocity.z * fz; // 前方向の速度成分
    const speedRatio = THREE.MathUtils.clamp(Math.abs(fwd) / Math.max(1, d.maxSpeed), 0, 1);
    this.turnRate = speedRatio * (d.turnGain ?? 1);

    const inertia = d.inertia ?? 1;
    const k = hasMove
      ? (this.boosting ? d.accel * d.boostAccel : d.accel) / inertia
      : d.drag / inertia;
    const alpha = 1 - Math.exp(-k * dt);

    this.velocity.x += (wantedX + this.wind.x - this.velocity.x) * alpha;
    this.velocity.z += (wantedZ + this.wind.z - this.velocity.z) * alpha;
    this.velocity.y += (wantedY - this.velocity.y) * alpha;

    // ── 固定翼：翼が揚力を保つため停止できない（§14.2）
    // 推力で最低速度を維持し、横流れは減衰させて「前へ進むしかない」挙動にする。
    if (d.fixedWing) {
      const minS = d.minSpeed ?? 22;
      const fwdNow = this.velocity.x * fx + this.velocity.z * fz;
      const latNow = this.velocity.x * rx + this.velocity.z * rz;
      const minKeep = minS + (this.boosting ? minS * 0.35 : 0);
      let fwdNext = fwdNow + (Math.max(fwdNow, minKeep) - fwdNow) * Math.min(1, dt * 3);
      // 空気抵抗で最低速度を割り込んだら、推力で押し戻す（失速させない）
      if (fwdNext < minKeep) fwdNext = Math.min(minKeep, fwdNext + (minKeep - fwdNext) * Math.min(1, dt * 14));
      const latNext = latNow * (1 - Math.min(1, dt * 1.6));
      this.velocity.x = fx * fwdNext + rx * latNext;
      this.velocity.z = fz * fwdNext + rz * latNext;
    }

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
