import * as THREE from 'three';

/**
 * Scenery — マップの「置物」を集めて InstancedMesh に変換する共通基盤。
 *
 * なぜこの層が必要か：
 *  マップごとに生成コードを書くと、森は木を 500 本、市街地は建物を 200 棟…と
 *  それぞれが独自にメッシュを作ってドローコールが爆発する。
 *  ここで「形状の種類（box / cylinder / cone / sphere）」ごとに 1 つの
 *  InstancedMesh にまとめてしまえば、どんなに物を置いても**常に 4 ドローコール**で済む。
 *  色はインスタンスカラーで変える。
 *
 * 使い方（マップ定義側）:
 *    const s = new Scenery(assets);
 *    s.box(10, 30, 10, { x: 0, z: 0, y: 0, color: 0x223344, collide: true });
 *    s.commit(scene);
 */

/** 形状ごとの基本ジオメトリ。原点は「底面の中心」に揃える（地面に置きやすい） */
/** 境界球の中心（ワールド原点）。毎回 new しないための共有ベクトル */
const _origin = new THREE.Vector3(0, 0, 0);

const SHAPES = {
  box: () => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    g.translate(0, 0.5, 0);
    return g;
  },
  cylinder: () => {
    const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
    g.translate(0, 0.5, 0);
    return g;
  },
  /** 円錐（木の樹冠やテント） */
  cone: () => {
    const g = new THREE.ConeGeometry(0.5, 1, 9);
    g.translate(0, 0.5, 0);
    return g;
  },
  sphere: () => {
    const g = new THREE.SphereGeometry(0.5, 10, 7);
    g.translate(0, 0.5, 0);
    return g;
  },
};

export class Scenery {
  /** @param {import('../core/Assets.js').Assets} assets */
  constructor(assets) {
    this.assets = assets;
    /** @type {Record<string, Array<object>>} 形状ごとのインスタンス定義 */
    this.items = { box: [], cylinder: [], cone: [], sphere: [] };
    /** カメラコリジョン用 AABB */
    this.colliders = [];
    /** 熱マスク用に「冷たい」オブジェクトとして登録する対象 */
    this.coldGroups = [];
  }

  // ───────────────────────── 配置 API ─────────────────────────

  /**
   * 箱を置く（建物・格納庫・家・コンテナ）
   * @param {number} w @param {number} h @param {number} d
   * @param {{x:number,z:number,y?:number,ry?:number,color?:number,collide?:boolean}} o
   */
  box(w, h, d, o) {
    this.items.box.push({ sx: w, sy: h, sz: d, x: o.x, y: o.y ?? 0, z: o.z, ry: o.ry ?? 0, color: o.color ?? 0xffffff });
    if (o.collide) this.#collide(o.x, o.y ?? 0, o.z, w, h, d, o.ry ?? 0);
    return this;
  }

  /** 円柱（煙突・サイロ・木の幹・給油塔） */
  cylinder(radius, h, o) {
    this.items.cylinder.push({ sx: radius * 2, sy: h, sz: radius * 2, x: o.x, y: o.y ?? 0, z: o.z, ry: o.ry ?? 0, color: o.color ?? 0xffffff });
    if (o.collide) this.#collide(o.x, o.y ?? 0, o.z, radius * 2, h, radius * 2, 0);
    return this;
  }

  /** 円錐（木の樹冠・テント・山） */
  cone(radius, h, o) {
    this.items.cone.push({ sx: radius * 2, sy: h, sz: radius * 2, x: o.x, y: o.y ?? 0, z: o.z, ry: o.ry ?? 0, color: o.color ?? 0xffffff });
    if (o.collide) this.#collide(o.x, o.y ?? 0, o.z, radius * 1.4, h, radius * 1.4, 0);
    return this;
  }

  /** 球（岩・灌木・水タンク） */
  sphere(radius, o) {
    this.items.sphere.push({ sx: radius * 2, sy: radius * 2, sz: radius * 2, x: o.x, y: o.y ?? 0, z: o.z, ry: 0, color: o.color ?? 0xffffff });
    if (o.collide) this.#collide(o.x, o.y ?? 0, o.z, radius * 2, radius * 2, radius * 2, 0);
    return this;
  }

  /** AABB を登録（カメラのめり込み回避に使う） */
  #collide(x, y, z, w, h, d, ry) {
    // 回転している場合は外接する正方形で近似（保守的＝カメラが早めに寄る）
    const rotated = Math.abs(Math.sin(ry)) > 0.1;
    const hw = rotated ? Math.max(w, d) / 2 : w / 2;
    const hd = rotated ? Math.max(w, d) / 2 : d / 2;
    this.colliders.push({
      min: new THREE.Vector3(x - hw, y, z - hd),
      max: new THREE.Vector3(x + hw, y + h, z + hd),
    });
    return this;
  }

  // ───────────────────────── 構築 ─────────────────────────

  /**
   * 集めた定義を InstancedMesh としてシーンに追加する。
   * @param {THREE.Scene} scene
   * @returns {{ meshes: THREE.InstancedMesh[], dispose: () => void }}
   */
  commit(scene) {
    const meshes = [];
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const material = this.assets.material('scenery', () =>
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.22 }),
    );

    for (const [shape, list] of Object.entries(this.items)) {
      if (list.length === 0) continue;

      const geo = this.assets.geometry(`scenery:${shape}`, SHAPES[shape]);
      const mesh = new THREE.InstancedMesh(geo, material, list.length);
      mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        dummy.position.set(it.x, it.y, it.z);
        dummy.rotation.set(0, it.ry, 0);
        dummy.scale.set(it.sx, it.sy, it.sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        color.setHex(it.color);
        mesh.setColorAt(i, color);
      }

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      // 視錐台カリング用の境界球を手動で設定する。
      // InstancedMesh は既定で「原点中心・単位サイズ」の球を使ってしまい、
      // 上空から見下ろすと**まだ画面内なのに丸ごとカリング**される（地形が消える原因）。
      // 実際の配置範囲から球を作っておく。
      const sphere = new THREE.Sphere();
      mesh.computeBoundingSphere?.();
      if (mesh.boundingSphere) {
        sphere.copy(mesh.boundingSphere);
      } else {
        sphere.set(_origin, 2000);
      }
      mesh.boundingSphere = sphere;
      mesh.frustumCulled = true;
      mesh.name = `scenery:${shape}`;
      scene.add(mesh);
      meshes.push(mesh);
    }

    this.meshes = meshes;
    return { meshes, dispose: () => this.dispose(scene) };
  }

  /** 生成したインスタンスを破棄する（マップ切り替え時のリーク防止） */
  dispose(scene) {
    for (const m of this.meshes ?? []) {
      scene.remove(m);
      m.dispose(); // InstancedMesh のインスタンスバッファを解放
    }
    this.meshes = [];
    this.items = { box: [], cylinder: [], cone: [], sphere: [] };
    this.colliders.length = 0;
  }

  /** 統計（テスト・デバッグ用） */
  get stats() {
    return Object.fromEntries(Object.entries(this.items).map(([k, v]) => [k, v.length]));
  }

  get total() {
    return Object.values(this.items).reduce((a, v) => a + v.length, 0);
  }
}

/**
 * 決定的な乱数（同じマップは毎回同じ見た目になる）。
 * World.js からも使うためここで公開している。
 */
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** mulberry32 の別名（既存コードとの互換） */
export const mulberry32 = rng;

/** 距離の離れた点を探す補助（目標の周辺を空けるため） */
export function farFrom(x, z, points, minDist) {
  for (const p of points) {
    const dx = x - p.x;
    const dz = z - p.z;
    if (dx * dx + dz * dz < minDist * minDist) return false;
  }
  return true;
}
