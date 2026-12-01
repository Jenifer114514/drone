import * as THREE from 'three';

/**
 * Assets — ジオメトリとマテリアルのキャッシュ。
 * 同じ見た目のものを何個も作らないことで、GC と GPU メモリを節約する。
 */
export class Assets {
  constructor() {
    /** @type {Map<string, THREE.BufferGeometry>} */
    this.geo = new Map();
    /** @type {Map<string, THREE.Material>} */
    this.mat = new Map();
  }

  /** @param {string} key @param {() => THREE.BufferGeometry} factory */
  geometry(key, factory) {
    let g = this.geo.get(key);
    if (!g) {
      g = factory();
      this.geo.set(key, g);
    }
    return g;
  }

  /** @param {string} key @param {() => THREE.Material} factory */
  material(key, factory) {
    let m = this.mat.get(key);
    if (!m) {
      m = factory();
      this.mat.set(key, m);
    }
    return m;
  }

  /** 発光するフラットなマテリアル（ドローン・目標のパーツ用） */
  emissive(key, color, intensity = 2.2) {
    return this.material(`emissive:${key}:${intensity}`, () =>
      new THREE.MeshStandardMaterial({
        color: 0x000000,
        emissive: new THREE.Color(color),
        emissiveIntensity: intensity,
        roughness: 1,
        metalness: 0,
      }),
    );
  }

  /** ざらっとした金属質のマテリアル */
  metal(key, color, opts = {}) {
    return this.material(`metal:${key}`, () =>
      new THREE.MeshStandardMaterial({
        color,
        roughness: opts.roughness ?? 0.45,
        metalness: opts.metalness ?? 0.75,
      }),
    );
  }

  /** 加算合成のグロー用 */
  glow(key, color, opacity = 1) {
    return this.material(`glow:${key}:${opacity}`, () =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
  }

  dispose() {
    for (const g of this.geo.values()) g.dispose();
    for (const m of this.mat.values()) m.dispose();
    this.geo.clear();
    this.mat.clear();
  }
}
