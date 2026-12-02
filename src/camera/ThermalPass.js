import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config.js';

/**
 * ThermalPass — THR（サーマル）映像の生成（設計書 §6.2）。
 *
 * 設計の核心：
 *  「色を変えるだけのフィルタ」では索敵の意味が生まれないので、
 *  ここでは**別のレンダーターゲットに「熱の強さ」だけを描く**。
 *  - 目標メッシュは熱レベル（0..1）に応じた明るさで描かれる
 *  - 深度テストを無効化して描くため、**建物越しでも熱源が見える**
 *  - 地面・建物は「冷たい」一定値で暗く描く
 * そのマスクを PostFX がパレット（青紫 → マゼンタ → 白）に変換して画面に出す。
 *
 * 実装上の工夫：
 *  - シーンを丸ごと差し替えるのではなく、`scene.overrideMaterial` は使わずに
 *    オブジェクトの `layers` と専用マテリアルで「熱マスク用シーン」を作る。
 *    こうすることで、ゲーム側のマテリアルには一切手を触れない。
 */

const HEAT_VS = /* glsl */ `
  varying float vHeat;
  varying float vFacing;
  varying vec3 vNormalW;
  void main() {
    vHeat = 0.0;
    vFacing = 1.0;
    // 法線をワールド空間へ（形状の起伏を熱マスクに残すため）
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const HEAT_FS = /* glsl */ `
  uniform float uHeat;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vHeat;
  varying float vFacing;
  varying vec3 vNormalW;
  void main() {
    // 空に近い面は冷たく、地面に近い面は暖かい＝地形の起伏が読める（設計書 §6.2 改）
    float up = clamp(vNormalW.y * 0.5 + 0.5, 0.0, 1.0);
    float shade = mix(0.72, 1.0, up);
    // 面の向きでわずかに明暗を付ける（のっぺりした単色を避ける）
    float facing = clamp(dot(normalize(vNormalW), vec3(0.45, 0.8, 0.35)), 0.0, 1.0);
    shade *= mix(0.86, 1.06, facing);
    gl_FragColor = vec4(uColor * shade, uOpacity * (0.35 + uHeat * 0.65));
  }
`;

/** 熱マスク用の単色マテリアル（メッシュごとに uHeat を差し替える） */
class HeatMaterial extends THREE.ShaderMaterial {
  constructor(heat, color) {
    super({
      uniforms: {
        uHeat: { value: heat },
        uColor: { value: new THREE.Color(color) },
        uOpacity: { value: 1.0 },
      },
      vertexShader: HEAT_VS,
      fragmentShader: HEAT_FS,
      transparent: false,
      depthWrite: true,
    });
  }
}

export class ThermalPass {
  /** @param {import('three').WebGLRenderer} renderer */
  constructor(renderer) {
    const c = CONFIG.thermal;
    this.renderer = renderer;
    this.scale = c.resolutionScale;
    this.enabled = false;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
      stencilBuffer: false,
      type: THREE.UnsignedByteType,
    });
    this.target.texture.colorSpace = THREE.NoColorSpace;

    // 熱マスク用のシーン：建物・地面は「冷たい」単色で描く
    this.coldScene = new THREE.Scene();
    this.coldScene.background = new THREE.Color(0x000000);

    /** @type {Map<THREE.Object3D, {mesh: THREE.Mesh, material: HeatMaterial, heat: number}[]>} */
    this.heatObjects = new Map();

    this.tempColor = new THREE.Color();
    // 熱パス用カメラ：ゲームカメラの行列を毎フレーム複製する（別インスタンスにする）
    this.tempCamera = new THREE.PerspectiveCamera();
    this.tempCamera.matrixAutoUpdate = false;
  }

  /** 画面サイズ変更に追従（0.6 倍） */
  resize(width, height) {
    const w = Math.max(2, Math.floor(width * this.scale));
    const h = Math.max(2, Math.floor(height * this.scale));
    if (this.target.width !== w || this.target.height !== h) {
      this.target.setSize(w, h);
    }
  }

  /**
   * ワールドの静的オブジェクトを熱マスク用シーンに登録する。
   * （都市・地面。熱レベルは config の値）
   *
   * 注意：ここのジオメトリは Assets がキャッシュしている**本編と共有のもの**。
   * dispose すると通常描画まで壊れるため、破棄は Assets 側（dispose）だけに任せる。
   */
  registerStatic(world) {
    // ★再入しても壊れないようにする（設計書 §15.5）。
    // 以前は呼ぶたびに coldScene へ追加していたため、clearStatic を挟まずに
    // 2 回呼ばれると熱マスクの地面が二重に残り、サーマル後に地形が重なって見えた。
    this.clearStatic();

    const mat = new HeatMaterial(CONFIG.thermal.buildingHeat, 0x2a1a1a);
    this.coldMaterial = mat;
    this.staticMaterial = mat;

    // マップの置物（InstancedMesh の配列）を、マテリアルだけ差し替えたクローンで登録する。
    // インスタンス行列を共有するのでメモリはほぼ増えない。
    const list = Array.isArray(world.buildings) ? world.buildings : [world.buildings];
    this.staticMeshes = [];
    for (const source of list) {
      if (!source || !source.count) continue;
      // 共有ジオメトリをそのまま使う（clone するとインスタンス数ぶんメモリを食う）
      const cold = new THREE.InstancedMesh(source.geometry, mat, source.count);
      cold.instanceMatrix = source.instanceMatrix;
      cold.instanceColor = null;
      cold.frustumCulled = false;
      this.coldScene.add(cold);
      this.staticMeshes.push(cold);
    }

    const groundMat = new HeatMaterial(CONFIG.thermal.groundHeat, 0x2a2a2a);
    this.groundMaterial = groundMat;
    // 地面は熱マスク用に**専用のジオメトリ**を持つ。
    // （本編の ground は Assets キャッシュで共有しているため）
    const gg = world.ground.geometry.clone();
    this.groundGeometry = gg;
    const ground = new THREE.Mesh(gg, groundMat);
    ground.rotation.copy(world.ground.rotation);
    ground.position.copy(world.ground.position);
    ground.frustumCulled = false;
    this.coldScene.add(ground);
    this.staticMeshes.push(ground);

    // 熱マスク用の地面は「うっすら暖かい」ので、遠景でも輪郭が読めるよう
    // 地面の下に暗いフォグ用の板を置かない（余計なドローコールを増やさない）
  }

  /**
   * 目標を熱源として登録する。
   * @param {import('../world/Target.js').Target} target
   */
  registerTarget(target) {
    const heat = CONFIG.targets[target.type].heat ?? 0.5;

    // 目標を構成する全メッシュのジオメトリをワールド座標で結合し、
    // 1 つのメッシュ（= 1 ドローコール）にする。
    // モバイル GPU では「目標 10 個 × メッシュ 30 個」のドローコールが重いため。
    target.object.updateWorldMatrix(true, true);
    const geometries = [];
    target.object.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const g = o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      // 属性を揃える（merge の前提条件）
      for (const key of Object.keys(g.attributes)) {
        if (key !== 'position' && key !== 'normal' && key !== 'uv') g.deleteAttribute(key);
      }
      if (!g.attributes.uv) {
        const count = g.attributes.position.count;
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      geometries.push(g);
    });
    if (geometries.length === 0) return [];

    const merged = mergeGeometries(geometries, false) ?? geometries[0];
    for (const g of geometries) if (g !== merged) g.dispose();

    const mat = new HeatMaterial(heat, target.heatColor);
    mat.depthTest = false;   // ★建物を透過させる（設計書 §6.2）
    mat.depthWrite = false;
    mat.blending = THREE.AdditiveBlending;
    mat.transparent = true;

    const mesh = new THREE.Mesh(merged, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    mesh.matrixAutoUpdate = false;
    this.coldScene.add(mesh);

    const entries = [{ mesh, material: mat, heat, base: heat, geometry: merged }];
    this.heatObjects.set(target.object, entries);
    return entries;
  }

  /**
   * マップ切り替え時に静的な熱マスクを破棄して登録し直せるようにする。
   *
   * ★重要：ここで InstancedMesh を dispose してはいけない。
   * registerStatic が使うジオメトリは Assets のキャッシュ（本編と共有）なので、
   * dispose すると通常描画の建物・木まで描けなくなる。
   * 専用ジオメトリ（地面のクローン）と専用マテリアルだけを解放する。
   */
  clearStatic() {
    for (const m of this.staticMeshes ?? []) {
      this.coldScene.remove(m);
    }
    this.staticMeshes = [];
    // coldScene に残骸があれば掃除する（古いバージョンで登録された分の保険）
    for (const child of [...this.coldScene.children]) {
      if (child.isInstancedMesh) this.coldScene.remove(child);
    }
    // 熱マスク専用の地面ジオメトリ／マテリアルはここで解放
    this.groundGeometry?.dispose?.();
    this.groundGeometry = null;
    this.groundMaterial?.dispose?.();
    this.groundMaterial = null;
    this.staticMaterial?.dispose?.();
    this.staticMaterial = null;
  }

  /** リスタート時に目標の熱源をすべて破棄する（メモリリーク防止） */
  clearTargets() {
    for (const entries of this.heatObjects.values()) {
      for (const e of entries) {
        this.coldScene.remove(e.mesh);
        e.geometry?.dispose?.();
        e.material.dispose();
      }
    }
    this.heatObjects.clear();
  }

  /** 破壊された目標は熱源でなくなる（残骸は冷えて見える） */
  coolDown(targetObject) {
    const entries = this.heatObjects.get(targetObject);
    if (!entries) return;
    for (const e of entries) {
      e.base = 0.06;
      e.material.uniforms.uColor.value.setHex(0x0a0a12);
      e.material.uniforms.uOpacity.value = 0.25;
    }
  }

  /** 熱源の明滅（生きている感じ。設計書 §6.2） */
  update(elapsed) {
    const flicker = CONFIG.thermal.flicker;
    for (const entries of this.heatObjects.values()) {
      for (const e of entries) {
        const f = e.base * (1 + Math.sin(elapsed * 3.1 + e.base * 9) * flicker);
        e.material.uniforms.uHeat.value = f;
        // 熱いものほど白く飛ばす（パレットの上側へ）
        this.tempColor.setRGB(0.25 + f * 0.75, 0.18 + f * 0.82, 0.5 + f * 0.5);
        e.material.uniforms.uColor.value.copy(this.tempColor);
      }
    }
  }

  /**
   * THR パスを描く。戻り値のテクスチャを PostFX が合成する。
   * @param {THREE.PerspectiveCamera} cameraWorld ゲーム用カメラ（位置と向きを流用）
   */
  render(cameraWorld) {
    // 熱マスクは「カメラ基準」で描くので、同じ行列を使う
    const prevTarget = this.renderer.getRenderTarget();
    const prevClear = this.renderer.getClearColor(new THREE.Color());
    const prevClearAlpha = this.renderer.getClearAlpha();
    const prevAutoClear = this.renderer.autoClear;

    this.renderer.setRenderTarget(this.target);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.clear(true, true, true);
    this.renderer.autoClear = false;

    // ゲーム用カメラの行列をそのまま複製する（位置合わせのズレを防ぐ）
    this.tempCamera.projectionMatrix.copy(cameraWorld.projectionMatrix);
    this.tempCamera.projectionMatrixInverse.copy(cameraWorld.projectionMatrixInverse);
    this.tempCamera.matrixWorld.copy(cameraWorld.matrixWorld);
    this.tempCamera.matrixWorldInverse.copy(cameraWorld.matrixWorldInverse);
    this.tempCamera.near = cameraWorld.near;
    this.tempCamera.far = cameraWorld.far;
    this.tempCamera.fov = cameraWorld.fov;
    this.tempCamera.aspect = cameraWorld.aspect;
    this.renderer.render(this.coldScene, this.tempCamera);

    this.renderer.autoClear = prevAutoClear;
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.setClearColor(prevClear, prevClearAlpha);
    return this.target.texture;
  }
}
