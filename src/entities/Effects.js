import * as THREE from 'three';

/**
 * Effects — パーティクル + 衝撃波リングのプール。
 *
 * 設計意図：
 *  - すべての粒子を 1 つの Points（1 ドローコール）に統合。
 *    爆発・土煙・火花・ロケットの排気を全部ここで賄う。
 *  - 生死は CPU 側のフラット配列で管理し、毎フレーム GPU バッファへ書き出す。
 *    Buffer の再確保（＝GC スパイク）を一切起こさない。
 *  - サイズと透明度は ShaderMaterial の attribute で制御（PointsMaterial では不可）。
 */

const PARTICLE_VS = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (300.0 / max(-mv.z, 1.0));
    gl_Position = projectionMatrix * mv;
  }
`;

const PARTICLE_FS = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    // 中心が明るく、縁が柔らかい円
    float a = smoothstep(0.5, 0.06, d) * vAlpha;
    gl_FragColor = vec4(vColor * (0.6 + 0.4 * (1.0 - d * 2.0)), a);
  }
`;

export class Effects {
  /** @param {THREE.Scene} scene */
  constructor(scene, capacity = 1200) {
    this.scene = scene;
    this.capacity = capacity;
    this.cursor = 0;

    // ── CPU 側の状態（構造体配列の代わりにフラット配列）
    this.px = new Float32Array(capacity * 3);
    this.vx = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.size0 = new Float32Array(capacity);
    this.size1 = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.cr = new Float32Array(capacity);
    this.cg = new Float32Array(capacity);
    this.cb = new Float32Array(capacity);

    // ── GPU バッファ
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3);
    this.sizeAttr = new THREE.BufferAttribute(new Float32Array(capacity), 1);
    this.alphaAttr = new THREE.BufferAttribute(new Float32Array(capacity), 1);
    this.colorAttr = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setAttribute('aColor', this.colorAttr);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);

    this.material = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VS,
      fragmentShader: PARTICLE_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);

    // ── 衝撃波リングのプール
    this.rings = [];
    const ringGeo = new THREE.RingGeometry(0.72, 1, 40);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfff0c8,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const m = new THREE.Mesh(ringGeo, mat);
      m.visible = false;
      m.renderOrder = 6;
      scene.add(m);
      this.rings.push({ mesh: m, t: 0, life: 0, max: 0.55, size: 1 });
    }
    this.ringCursor = 0;

    // ── ライトフラッシュ（爆発時に一瞬強くなる）
    this.flash = new THREE.PointLight(0xffa04a, 0, 90, 2);
    scene.add(this.flash);
    this.flashT = 0;
  }

  // ───────────────────────── 放出 API ─────────────────────────

  /**
   * パーティクルを 1 個放出する（内部用）。
   * プールが満杯なら古いものを上書きする（実用上、見た目は破綻しない）。
   */
  #emit(x, y, z, vx, vy, vz, opts) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.px[i * 3] = x;
    this.px[i * 3 + 1] = y;
    this.px[i * 3 + 2] = z;
    this.vx[i * 3] = vx;
    this.vx[i * 3 + 1] = vy;
    this.vx[i * 3 + 2] = vz;
    this.life[i] = opts.life;
    this.maxLife[i] = opts.life;
    this.size0[i] = opts.size0;
    this.size1[i] = opts.size1 ?? opts.size0 * 1.8;
    this.drag[i] = opts.drag ?? 1.4;
    this.gravity[i] = opts.gravity ?? 0;
    this.cr[i] = opts.r;
    this.cg[i] = opts.g;
    this.cb[i] = opts.b;
  }

  /**
   * 爆発：火球 + 火花 + 煙 + 衝撃波 + ライトフラッシュ
   * @param {THREE.Vector3} p
   * @param {number} scale 1 = 標準
   */
  explosion(p, scale = 1) {
    const { r, g, b } = this.#rand;
    // 火球
    const fireCount = Math.round(26 * scale);
    for (let i = 0; i < fireCount; i++) {
      const dir = randSphere();
      const speed = (6 + Math.random() * 26) * scale;
      const t = Math.random();
      this.#emit(
        p.x + dir.x * 0.6, p.y + dir.y * 0.6, p.z + dir.z * 0.6,
        dir.x * speed, dir.y * speed + 4 * scale, dir.z * speed,
        {
          life: 0.24 + Math.random() * 0.34,
          size0: (5 + Math.random() * 7) * scale,
          size1: (12 + Math.random() * 14) * scale,
          drag: 3.4,
          gravity: 6,
          r: 1, g: 0.55 + t * 0.35, b: 0.16 + t * 0.2,
        },
      );
    }
    // 火花（速く、細く、白っぽい）
    for (let i = 0; i < Math.round(20 * scale); i++) {
      const dir = randSphere();
      const speed = (18 + Math.random() * 46) * scale;
      this.#emit(p.x, p.y, p.z, dir.x * speed, dir.y * speed + 8, dir.z * speed, {
        life: 0.28 + Math.random() * 0.5,
        size0: 1.8 * scale,
        size1: 0.3,
        drag: 0.7,
        gravity: 22,
        r: 1, g: 0.92, b: 0.66,
      });
    }
    // 煙（ゆっくり広がり、沈む）
    for (let i = 0; i < Math.round(18 * scale); i++) {
      const dir = randSphere();
      const speed = (3 + Math.random() * 9) * scale;
      this.#emit(p.x, p.y + 1, p.z, dir.x * speed, dir.y * speed * 0.6 + 3, dir.z * speed, {
        life: 0.9 + Math.random() * 1.3,
        size0: 5 * scale,
        size1: (22 + Math.random() * 16) * scale,
        drag: 1.1,
        gravity: -1.2,
        r: 0.32, g: 0.3, b: 0.3,
      });
    }
    this.#ring(p, scale);
    this.flash.position.copy(p);
    this.flash.intensity = 260 * scale;
    this.flashT = 0.16;
    void r; void g; void b;
  }

  /** 小爆発（ロケットの寿命切れ・命中） */
  hit(p, scale = 0.45) {
    for (let i = 0; i < 14; i++) {
      const dir = randSphere();
      const speed = (8 + Math.random() * 24) * scale;
      this.#emit(p.x, p.y, p.z, dir.x * speed, dir.y * speed, dir.z * speed, {
        life: 0.16 + Math.random() * 0.26,
        size0: 3.5 * scale * 2,
        size1: 6 * scale * 3,
        drag: 4,
        r: 1, g: 0.75, b: 0.32,
      });
    }
  }

  /** 目標が破壊されたときの大きな爆発 + 二次爆発 */
  bigExplosion(p, scale = 2.2) {
    this.explosion(p, scale);
    for (let i = 0; i < 4; i++) {
      const off = new THREE.Vector3((Math.random() - 0.5) * 12, Math.random() * 6, (Math.random() - 0.5) * 12);
      const t = new THREE.Vector3().copy(p).add(off);
      setTimeout(() => this.explosion(t, scale * 0.55), 90 + i * 110);
    }
  }

  /** ロケットの排気 */
  smoke(p, vel) {
    for (let i = 0; i < 2; i++) {
      this.#emit(
        p.x + (Math.random() - 0.5) * 0.6,
        p.y + (Math.random() - 0.5) * 0.6,
        p.z + (Math.random() - 0.5) * 0.6,
        -vel.x * 0.06 + (Math.random() - 0.5) * 2,
        -vel.y * 0.06 + (Math.random() - 0.5) * 2,
        -vel.z * 0.06 + (Math.random() - 0.5) * 2,
        {
          life: 0.32 + Math.random() * 0.3,
          size0: 1.5,
          size1: 6 + Math.random() * 4,
          drag: 2.2,
          r: 0.55, g: 0.78, b: 0.95,
        },
      );
    }
  }

  /** 民家の煙突の煙・残り火（設計書 §5.2 の「生きている」表現） */
  smokeEmber(p) {
    this.#emit(p.x, p.y, p.z,
      (Math.random() - 0.5) * 1.2, 2.4 + Math.random() * 1.4, (Math.random() - 0.5) * 1.2,
      {
        life: 1.6 + Math.random() * 1.2,
        size0: 2.2,
        size1: 14 + Math.random() * 8,
        drag: 0.55,
        gravity: -0.35,
        r: 0.4, g: 0.38, b: 0.38,
      });
    if (Math.random() > 0.6) {
      this.#emit(p.x, p.y, p.z,
        (Math.random() - 0.5) * 0.8, 3.2, (Math.random() - 0.5) * 0.8,
        { life: 0.5, size0: 1.4, size1: 0.2, drag: 1.2, r: 1, g: 0.62, b: 0.2 });
    }
  }

  /** 地面の土煙（着弾時） */
  dust(p) {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 6 + Math.random() * 16;
      this.#emit(p.x, 0.5, p.z, Math.cos(a) * sp, 2 + Math.random() * 7, Math.sin(a) * sp, {
        life: 0.5 + Math.random() * 0.7,
        size0: 2.5,
        size1: 10 + Math.random() * 10,
        drag: 2.6,
        r: 0.42, g: 0.36, b: 0.3,
      });
    }
  }

  #ring(p, scale) {
    const r = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.rings.length;
    r.mesh.position.copy(p);
    r.mesh.rotation.set(-Math.PI / 2 + (Math.random() - 0.5) * 1.2, Math.random() * Math.PI, 0);
    r.t = 0;
    r.size = 3 * scale;
    r.mesh.scale.setScalar(r.size);
    r.mesh.visible = true;
  }

  get #rand() {
    return { r: 1, g: 1, b: 1 };
  }

  // ───────────────────────── 更新 ─────────────────────────
  update(dt) {
    const pos = this.posAttr.array;
    const size = this.sizeAttr.array;
    const alpha = this.alphaAttr.array;
    const col = this.colorAttr.array;

    const px = this.px, vx = this.vx;
    const n = this.capacity;

    for (let i = 0; i < n; i++) {
      const l = this.life[i];
      const o = i * 3;
      if (l <= 0) {
        alpha[i] = 0;
        size[i] = 0;
        pos[o] = px[o];
        pos[o + 1] = px[o + 1];
        pos[o + 2] = px[o + 2];
        continue;
      }
      const nl = l - dt;
      this.life[i] = nl > 0 ? nl : 0;

      const drag = 1 - Math.min(1, this.drag[i] * dt);
      vx[o] *= drag;
      vx[o + 1] = vx[o + 1] * drag - this.gravity[i] * dt;
      vx[o + 2] *= drag;

      px[o] += vx[o] * dt;
      px[o + 1] += vx[o + 1] * dt;
      px[o + 2] += vx[o + 2] * dt;

      // 地面で跳ねずに止める
      if (px[o + 1] < 0.2) {
        px[o + 1] = 0.2;
        vx[o + 1] = 0;
        vx[o] *= 0.86;
        vx[o + 2] *= 0.86;
      }

      const t = 1 - Math.max(0, nl) / this.maxLife[i]; // 0 → 1
      const s = this.size0[i] + (this.size1[i] - this.size0[i]) * t;
      const fade = nl <= 0 ? 0 : Math.min(1, t * 6) * (1 - t * t);

      pos[o] = px[o];
      pos[o + 1] = px[o + 1];
      pos[o + 2] = px[o + 2];
      size[i] = s;
      alpha[i] = fade * 0.95;
      col[o] = this.cr[i];
      col[o + 1] = this.cg[i];
      col[o + 2] = this.cb[i];
    }

    this.posAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;

    // リング
    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.t += dt;
      const t = r.t / r.max;
      if (t >= 1) {
        r.mesh.visible = false;
        continue;
      }
      r.mesh.scale.setScalar(r.size * (0.4 + t * 5.5));
      r.mesh.material.opacity = (1 - t) * 0.55 * (1 - t);
    }

    // フラッシュ減衰
    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt);
      this.flash.intensity *= Math.exp(-14 * dt);
      if (this.flashT === 0) this.flash.intensity = 0;
    }
  }

  reset() {
    this.life.fill(0);
    this.alphaAttr.array.fill(0);
    this.sizeAttr.array.fill(0);
    for (const r of this.rings) r.mesh.visible = false;
    this.flash.intensity = 0;
  }
}

/** 単位球面上のランダム方向 */
function randSphere() {
  const u = Math.random() * 2 - 1;
  const th = Math.random() * Math.PI * 2;
  const r = Math.sqrt(1 - u * u);
  return { x: r * Math.cos(th), y: u, z: r * Math.sin(th) };
}
