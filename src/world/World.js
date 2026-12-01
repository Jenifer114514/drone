import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Scenery, rng, mulberry32 } from './Scenery.js';
import { MAPS, getMap, createBuildContext } from './Maps.js';

/**
 * World — 1 つのマップを構築し、破棄できる世界（設計書 §12）。
 *
 * 設計意図：
 *  - 「何を置くか」は Maps.js、「どう描くか」は Scenery.js。ここは組み立てと破棄だけ。
 *  - マップ切り替えでジオメトリ・インスタンスを必ず破棄する（VRAM リーク防止）。
 *  - 空・霧・地面・太陽はマップごとの theme で塗り替える。
 *  - 建物の AABB はカメラコリジョンにのみ使う（機体は貫通。設計書 §10）。
 */

export class World {
  /** @param {THREE.Scene} scene @param {import('../core/Assets.js').Assets} assets */
  constructor(scene, assets) {
    this.scene = scene;
    this.assets = assets;
    this.groundY = 0;

    /** カメラコリジョン用の AABB 群 */
    this.colliders = [];
    /** 目標配置データ（Game が Target に変換する） */
    this.targetSpawns = [];
    /** 現在のマップ定義 */
    this.map = MAPS[0];
    this.mapIndex = 0;

    /** マップごとに作ったリソース（破棄用） */
    this._disposables = [];
    this._scenery = null;

    this.#buildLights();
    this.#buildSky();
    this.#buildGround();
    this.load(0);
  }

  // ───────────────────────── 変化しない土台 ─────────────────────────
  #buildLights() {
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.sun.position.set(-260, 180, -320);
    this.scene.add(this.sun);

    this.hemi = new THREE.HemisphereLight(0x2c4c5c, 0x0a1118, 1.15);
    this.scene.add(this.hemi);

    this.fill = new THREE.DirectionalLight(0x4fa8c8, 0.55);
    this.fill.position.set(300, 90, 240);
    this.scene.add(this.fill);
  }

  #buildSky() {
    const geo = this.assets.geometry('sky', () => new THREE.SphereGeometry(2200, 32, 16));
    const mat = this.assets.material('sky', () =>
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);

    // 頂点色はマップごとに塗り替えるので、属性だけ用意しておく
    const pos = geo.attributes.position;
    if (!geo.attributes.color) {
      geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.count * 3), 3));
    }
  }

  #buildGround() {
    const c = CONFIG.world;
    // 設計書 §8：地面はプレイ範囲の 3 倍だと、上空から見たときに縁（＝地形の切れ目）が
    // 画面に入り「途中から地形が消えた」ように見える。視界（far 2600）を覆う大きさにする。
    const groundSize = Math.max(c.size * 3, 6000);
    const geo = this.assets.geometry('ground', () => new THREE.PlaneGeometry(groundSize, groundSize, 1, 1));
    this.groundSize = groundSize;
    const mat = this.assets.material('ground', () =>
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0.05 }),
    );
    this.ground = new THREE.Mesh(geo, mat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.02;
    this.scene.add(this.ground);

    // グリッド（マップごとに色を変える）
    // GridHelper は範囲外が「何もない」＝地面の切れ目に見えるので、
    // 地面と同じ広さを覆い、さらに外側はフェードさせる（下の追加板）。
    this.grid = new THREE.GridHelper(groundSize * 0.92, 160, 0x2f6d80, 0x1d3844);
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.32;
    this.grid.material.depthWrite = false;
    this.grid.position.y = 0.02;
    this.scene.add(this.grid);

    // ── 地平線の果て（地面の縁を隠す）
    // 地面の外側は「何も描かれない」＝空の色がそのまま出て、地形が切れて見える。
    // 視界の外側までフォグ色で塗った大きな板を 1 枚だけ置いて切れ目を消す（1 ドローコール）。
    const hazeSize = 12000;
    const hazeGeo = this.assets.geometry('haze', () => new THREE.PlaneGeometry(hazeSize, hazeSize, 1, 1));
    const hazeMat = this.assets.material('haze', () => new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, depthWrite: false }));
    this.haze = new THREE.Mesh(hazeGeo, hazeMat);
    this.haze.rotation.x = -Math.PI / 2;
    this.haze.position.y = -1.5;   // 地面より下（Z ファイト回避）
    this.haze.renderOrder = -0.5;  // 空の後、地面の前
    this.scene.add(this.haze);

    // 目標エリアを示すリング
    const ringGeo = this.assets.geometry('areaRing', () =>
      new THREE.RingGeometry(c.cityRadius * 0.28, c.cityRadius * 0.288, 96),
    );
    const ringMat = this.assets.material('areaRing', () =>
      new THREE.MeshBasicMaterial({
        color: 0x2f90a8,
        transparent: true,
        opacity: 0.18,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.areaRing = new THREE.Mesh(ringGeo, ringMat);
    this.areaRing.rotation.x = -Math.PI / 2;
    this.areaRing.position.y = 0.05;
    this.scene.add(this.areaRing);
  }

  // ───────────────────────── マップ読み込み ─────────────────────────

  /**
   * マップを構築する。呼ぶたびに前のマップを破棄する。
   * @param {number|string} idOrIndex
   */
  load(idOrIndex) {
    const map = getMap(idOrIndex);
    this.map = map;
    this.mapIndex = MAPS.indexOf(map);
    this.#unload();

    this.#applyTheme(map);

    // ── 置物を集めて InstancedMesh に
    const scenery = new Scenery(this.assets);
    const ctx = createBuildContext(map, 1337 + this.mapIndex * 977);
    map.build(scenery, ctx);
    const { meshes } = scenery.commit(this.scene);

    this.buildings = meshes; // 後方互換（サーマルが参照する）
    this.scenery = scenery;
    this.colliders = scenery.colliders.slice(0, 120);
    this.targetSpawns = map.targets;
    this._scenery = scenery;

    // ── 窓明かり（市街地のみ / マップの雰囲気に合わせる）
    if (map.id === 'city' || map.id === 'base') {
      this.#buildWindows(map);
    }

    // ── 草・木の葉の揺らぎは省略（モバイルのため）
    return this;
  }

  /** マップ固有のリソースを破棄する */
  #unload() {
    if (this._scenery) {
      this._scenery.dispose(this.scene);
      this._scenery = null;
    }
    // 窓明かり
    if (this.windows) {
      this.scene.remove(this.windows);
      this.windows.geometry.dispose();
      this.windows.material.dispose();
      this.windows = null;
    }
    for (const d of this._disposables) d();
    this._disposables.length = 0;
  }

  /** 空・霧・地面・ライトをマップの theme で塗り替える */
  #applyTheme(map) {
    const t = map.theme;

    this.scene.fog = new THREE.Fog(t.fog, t.fogNear, t.fogFar);
    this.scene.background = new THREE.Color(t.fog);

    // 空の頂点色（上＝暗く、地平＝明るく）
    const geo = this.sky.geometry;
    const pos = geo.attributes.position;
    const colAttr = geo.attributes.color;
    const top = new THREE.Color(t.skyTop);
    const horizon = new THREE.Color(t.skyHorizon);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 2200;
      const k = THREE.MathUtils.clamp((y + 0.05) / 0.9, 0, 1);
      tmp.copy(horizon).lerp(top, Math.pow(k, 0.75));
      colAttr.setXYZ(i, tmp.r, tmp.g, tmp.b);
    }
    colAttr.needsUpdate = true;

    this.ground.material.color.setHex(t.ground);
    // 遠景は「フォグに溶ける色」にする。地形の切れ目を目立たせない
    this.haze?.material.color.setHex(t.fog ?? t.ground);
    this.grid.material.color.setHex(t.grid);
    this.grid.material.opacity = map.id === 'forest' ? 0.16 : 0.3;
    this.areaRing.material.color.setHex(t.grid);
    this.areaRing.material.opacity = map.id === 'farm' ? 0.1 : 0.18;

    this.sun.color.setHex(t.sun);
    this.sun.intensity = t.sunIntensity;
    this.hemi.color.setHex(t.ambient);
    this.hemi.groundColor.setHex(t.ground);
    this.hemi.intensity = map.id === 'forest' ? 1.35 : 1.15;
  }

  /** 窓明かりの点群（市街地・基地） */
  #buildWindows(map) {
    const isCity = map.id === 'city';
    const count = isCity ? 1400 : 500;
    const rand = rng(4242 + this.mapIndex);
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const warm = new THREE.Color(map.palette.window?.[0] ?? 0xffc177);
    const cool = new THREE.Color(map.palette.window?.[1] ?? 0x7fd8ff);
    const tmp = new THREE.Color();
    const radius = isCity ? 520 : 460;

    for (let i = 0; i < count; i++) {
      const ang = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * radius;
      positions[i * 3] = Math.cos(ang) * r;
      positions[i * 3 + 1] = 6 + rand() * (isCity ? 90 : 40);
      positions[i * 3 + 2] = Math.sin(ang) * r;
      tmp.copy(rand() > 0.3 ? warm : cool).multiplyScalar(0.5 + rand() * 0.5);
      colors[i * 3] = tmp.r;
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

  // ───────────────────────── ユーティリティ ─────────────────────────

  /**
   * カメラ用：AABB 群との最近傍交点までの距離を返す（無ければ maxDist）。
   * @param {THREE.Vector3} origin @param {THREE.Vector3} dir 正規化済み
   */
  rayBoxDistance(origin, dir, maxDist) {
    let best = maxDist;
    for (const b of this.colliders) {
      const t = rayAabb(origin, dir, b.min, b.max);
      if (t !== null && t > 0 && t < best) best = t;
    }
    return best;
  }

  /** 太陽の向き */
  get sunDirection() {
    return this.sun.position.clone().normalize();
  }

  /** 目標の種類の内訳（マップ選択カードの表示に使う） */
  get targetSummary() {
    const counts = {};
    for (const t of this.targetSpawns) counts[t.type] = (counts[t.type] ?? 0) + 1;
    return counts;
  }

  dispose() {
    this.#unload();
  }
}

/** 決定的な乱数（互換のため再エクスポート） */
export { rng, mulberry32 };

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
