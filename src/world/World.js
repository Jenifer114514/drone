import * as THREE from 'three';
import { CONFIG } from '../config.js';

/**
 * World — 空・地面・霧・都市・配置の生成。
 *
 * 設計意図：
 *  - 都市は InstancedMesh（1 ドローコール）。200 棟でも描画負荷が殆ど増えない。
 *  - 建物の「箱」情報（AABB）を保持し、カメラのめり込み回避に使う。
 *    機体自体は建物を貫通する（設計書 §10 の判断）。
 *  - 目標の座標はデータ（配列）で持ち、生成ロジックと分離する。
 */

const BUILDING_MAT = 0x141c26;
const BUILDING_MAT2 = 0x1b2632;

export class World {
  /** @param {THREE.Scene} scene @param {import('../core/Assets.js').Assets} assets */
  constructor(scene, assets) {
    this.scene = scene;
    this.assets = assets;
    this.groundY = 0;

    /** カメラコリジョン用の AABB 群（少数に間引いて使う） */
    this.colliders = [];
    /** 目標配置データ（spawn 時に Target に変換される） */
    this.targetSpawns = [];

    this.#buildSky();
    this.#buildGround();
    this.#buildCity();
    this.#buildTargetLayout();
  }

  // ───────────────────────── 空 ─────────────────────────
  #buildSky() {
    const c = CONFIG.world;

    this.scene.fog = new THREE.Fog(c.fogColor, c.fogNear, c.fogFar);
    this.scene.background = new THREE.Color(c.fogColor);

    // 空のグラデーション（頂点色で上を暗く、地平を明るく）
    const skyGeo = this.assets.geometry('sky', () => new THREE.SphereGeometry(2200, 32, 16));
    const colors = [];
    const pos = skyGeo.attributes.position;
    const top = new THREE.Color(c.skyTop);
    const horizon = new THREE.Color(c.skyHorizon);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 2200; // -1..1
      const t = THREE.MathUtils.clamp((y + 0.05) / 0.9, 0, 1);
      tmp.copy(horizon).lerp(top, Math.pow(t, 0.75));
      colors.push(tmp.r, tmp.g, tmp.b);
    }
    skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

    const skyMat = this.assets.material('sky', () =>
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.sky = new THREE.Mesh(skyGeo, skyMat);
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);

    // ライティング：低い太陽（オレンジ）＋寒色の空光で「夕暮れの都市」に
    const sun = new THREE.DirectionalLight(c.sunColor, 2.1);
    sun.position.set(-260, 180, -320);
    this.scene.add(sun);
    this.sun = sun;

    const hemi = new THREE.HemisphereLight(c.ambientColor, 0x0a1118, 1.15);
    this.scene.add(hemi);

    const fill = new THREE.DirectionalLight(0x4fa8c8, 0.55);
    fill.position.set(300, 90, 240);
    this.scene.add(fill);
  }

  // ───────────────────────── 地面 ─────────────────────────
  #buildGround() {
    const c = CONFIG.world;
    const geo = this.assets.geometry('ground', () => new THREE.PlaneGeometry(c.size * 3, c.size * 3, 1, 1));
    const mat = this.assets.material('ground', () =>
      new THREE.MeshStandardMaterial({ color: c.groundColor, roughness: 0.96, metalness: 0.05 }),
    );
    this.ground = new THREE.Mesh(geo, mat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.02;
    this.scene.add(this.ground);

    // グリッド：高度感と速度感を出す（霧で自然に消える）
    const grid = new THREE.GridHelper(c.size * 2, 120, 0x2f6d80, 0x1d3844);
    grid.position.y = 0.02;
    grid.material.transparent = true;
    grid.material.opacity = 0.35;
    grid.material.depthWrite = false;
    this.scene.add(grid);
    this.grid = grid;

    // 目標エリアを示す地面のリング（位置の手掛かり）
    this.areaRing = new THREE.Mesh(
      this.assets.geometry('areaRing', () => new THREE.RingGeometry(c.cityRadius * 0.28, c.cityRadius * 0.288, 96)),
      this.assets.material('areaRing', () =>
        new THREE.MeshBasicMaterial({ color: 0x2f90a8, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }),
      ),
    );
    this.areaRing.rotation.x = -Math.PI / 2;
    this.areaRing.position.y = 0.05;
    this.scene.add(this.areaRing);
  }

  // ───────────────────────── 都市 ─────────────────────────
  #buildCity() {
    const c = CONFIG.world;
    const n = c.buildingCount;

    const boxGeo = this.assets.geometry('building', () => new THREE.BoxGeometry(1, 1, 1));
    // 箱の底面を原点に置きたいので、ジオメトリ自体を上にずらす
    boxGeo.translate(0, 0.5, 0);

    const mat = this.assets.material('building', () =>
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.35 }),
    );

    this.buildings = new THREE.InstancedMesh(boxGeo, mat, n);
    this.buildings.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const rand = mulberry32(1337);
    const placed = [];

    for (let i = 0; i < n; i++) {
      let x = 0;
      let z = 0;
      let w = 0;
      let d = 0;
      let h = 0;
      let ok = false;

      // 重ならない位置を探す（最大 24 回）
      for (let attempt = 0; attempt < 24 && !ok; attempt++) {
        const ang = rand() * Math.PI * 2;
        const r = Math.sqrt(rand()) * c.cityRadius;
        x = Math.cos(ang) * r;
        z = Math.sin(ang) * r;
        w = 12 + rand() * 26;
        d = 12 + rand() * 26;

        // 都市中心は広場として空ける（目標と機体の視界を確保）
        const distToCenter = Math.hypot(x, z);
        if (distToCenter < 90) continue;

        const hmax = 18 + (1 - distToCenter / c.cityRadius) * 110;
        h = 12 + rand() * hmax;

        ok = true;
        for (const p of placed) {
          if (Math.abs(p.x - x) < (p.w + w) * 0.58 && Math.abs(p.z - z) < (p.d + d) * 0.58) {
            ok = false;
            break;
          }
        }
      }
      if (!ok) {
        // 置けなかった場合は遠くに小さく置く（インスタンス数を維持）
        x = (rand() - 0.5) * c.size * 0.95;
        z = (rand() - 0.5) * c.size * 0.95;
        w = d = 10 + rand() * 14;
        h = 8 + rand() * 24;
      }

      placed.push({ x, z, w, d });

      dummy.position.set(x, 0, z);
      dummy.rotation.set(0, Math.round(rand() * 4) * (Math.PI / 2) * 0.16, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      this.buildings.setMatrixAt(i, dummy.matrix);

      // 上位 15% は明るい色で「ランドマーク」に
      const bright = rand() > 0.85;
      color.setHex(bright ? BUILDING_MAT2 : BUILDING_MAT);
      color.offsetHSL(0, 0, (rand() - 0.5) * 0.05);
      this.buildings.setColorAt(i, color);

      // カメラコリジョン用（高い建物だけ間引いて登録：最大 ~90 個）
      if (h > 34 && this.colliders.length < 90) {
        this.colliders.push({
          min: new THREE.Vector3(x - w / 2, 0, z - d / 2),
          max: new THREE.Vector3(x + w / 2, h, z + d / 2),
        });
      }
    }

    this.buildings.instanceMatrix.needsUpdate = true;
    if (this.buildings.instanceColor) this.buildings.instanceColor.needsUpdate = true;
    this.scene.add(this.buildings);

    // 建物の窓明かり（点で「都市」らしさを出す。1 ドローコール）
    this.#buildWindows(rand);
  }

  #buildWindows(rand) {
    const count = 1400;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const c = CONFIG.world;
    const warm = new THREE.Color(0xffc177);
    const cool = new THREE.Color(0x7fd8ff);
    const tmp = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const ang = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * c.cityRadius;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      positions[i * 3 + 0] = x;
      positions[i * 3 + 1] = 6 + rand() * 70;
      positions[i * 3 + 2] = z;

      tmp.copy(rand() > 0.3 ? warm : cool).multiplyScalar(0.5 + rand() * 0.5);
      colors[i * 3 + 0] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: 1.7,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    this.windows = new THREE.Points(geo, mat);
    this.windows.frustumCulled = false;
    this.scene.add(this.windows);
  }

  // ───────────────────────── 目標配置 ─────────────────────────
  #buildTargetLayout() {
    // 設計書 §5.3：序盤は撃つだけの目標（レーダー・民家・塹壕）、後半に戦車・対空砲。
    // 座標は手置き（プロトタイプ）。データ駆動なので後から JSON 化できる。
    this.targetSpawns = [
      { type: 'HOUSE',  x:  140, z:  -40 },
      { type: 'TRENCH', x:  -60, z:  -80 },
      { type: 'RADAR',  x:  -30, z:  190 },
      { type: 'HOUSE',  x: -180, z:  110 },
      { type: 'SUPPLY', x: -300, z:  -10 },
      { type: 'TANK',   x:  120, z: -240 },
      { type: 'TRENCH', x: -200, z: -190 },
      { type: 'AA',     x:   30, z:  290 },
      { type: 'TANK',   x:  290, z:  170 },
      { type: 'RADAR',  x: -120, z: -300 },
    ];
  }

  // ───────────────────────── ユーティリティ ─────────────────────────

  /**
   * カメラ用：AABB 群との最近傍交点までの距離を返す（無ければ maxDist）。
   * レイキャストで毎フレーム全メッシュを走らせるより遥かに軽い。
   * @param {THREE.Vector3} origin
   * @param {THREE.Vector3} dir 正規化済み
   */
  rayBoxDistance(origin, dir, maxDist) {
    let best = maxDist;
    for (const b of this.colliders) {
      const t = rayAabb(origin, dir, b.min, b.max);
      if (t !== null && t > 0 && t < best) best = t;
    }
    return best;
  }

  /** 太陽の向き（エフェクトの向きに使う） */
  get sunDirection() {
    return this.sun.position.clone().normalize();
  }
}

/** 決定的な乱数（毎回同じ街並みになる） */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * レイ vs AABB（スラブ法）。交差しなければ null、すれば原点からの距離。
 * @param {THREE.Vector3} o @param {THREE.Vector3} d @param {THREE.Vector3} min @param {THREE.Vector3} max
 */
export function rayAabb(o, d, min, max) {
  let tmin = -Infinity;
  let tmax = Infinity;
  for (const axis of ['x', 'y', 'z']) {
    const oa = o[axis];
    const da = d[axis];
    if (Math.abs(da) < 1e-8) {
      if (oa < min[axis] || oa > max[axis]) return null;
      continue;
    }
    const inv = 1 / da;
    let t1 = (min[axis] - oa) * inv;
    let t2 = (max[axis] - oa) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  return tmin > 0 ? tmin : tmax > 0 ? 0 : null;
}
