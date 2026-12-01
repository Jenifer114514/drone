import * as THREE from 'three';
import { CONFIG } from '../config.js';

/**
 * PostFX — NOR（通常）と THR（サーマル）の合成（設計書 §6.2）。
 *
 * 2 枚のテクスチャ（通常レンダー / 熱マスク）を 1 パスで混ぜる。
 *  - uMix = 0 → 通常映像そのまま
 *  - uMix = 1 → 熱マスクをパレット変換した画像
 *  - 0 < uMix < 1 → クロスフェード（切替の気持ちよさ）
 *
 * EffectComposer は使わない：フルスクリーン三角形 1 枚で足りるため。
 * 依存を増やさず、パスの順序も明示的に制御できる。
 */

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uScene;
  uniform sampler2D uThermal;
  uniform float uMix;         // 0=通常 1=サーマル
  uniform float uVignette;    // 被弾演出
  uniform float uAberration;  // 被弾時の色収差
  uniform float uScan;        // サーマルの走査線強度
  uniform float uFeed;        // FPV 映像の「荒さ」0=クリア 1=アナログFPV（設計書 §14.3）
  uniform float uVignetteFpv;
  uniform float uTime; // FPV のレンズビネット
  uniform vec3 uCold;
  uniform vec3 uMid;
  uniform vec3 uHot;
  uniform vec2 uResolution;
  varying vec2 vUv;

  // 熱マスク（輝度）→ パレット
  vec3 thermalPalette(float h) {
    h = clamp(h, 0.0, 1.0);
    // 青紫 → マゼンタ → 白 の 3 点グラデーション
    vec3 c = mix(uCold, uMid, smoothstep(0.02, 0.55, h));
    c = mix(c, uHot, smoothstep(0.5, 1.0, h));
    return c;
  }

  // 擬似乱数（ノイズ用）
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  void main() {
    vec2 uv = vUv;

    // ── アナログ FPV の「荒れ」：走査線のずれ＋色ずれ＋粒状ノイズ
    if (uFeed > 0.001) {
      // 走査線の横方向のずれ（同期の乱れ）
      float lineNoise = hash(vec2(floor(uv.y * 240.0), floor(uTime * 18.0)));
      uv.x += (lineNoise - 0.5) * 0.0016 * uFeed;
      // 画面全体の微妙な揺れ
      uv.y += sin(uv.x * 9.0 + uTime * 4.0) * 0.0008 * uFeed;
    }

    // ── 通常映像（被弾時は色収差を加える）
    vec2 dir = uv - 0.5;
    float ab = uAberration * dot(dir, dir);
    vec3 nor;
    nor.r = texture2D(uScene, uv + dir * ab).r;
    nor.g = texture2D(uScene, uv).g;
    nor.b = texture2D(uScene, uv - dir * ab).b;

    // ── サーマル映像
    float h = texture2D(uThermal, uv).r;
    // 中心をわずかに持ち上げて視認性を上げる
    vec3 thr = thermalPalette(h);

    // 走査線（サーマルらしさ／機器越しの視線を表現）
    float line = 0.5 + 0.5 * sin(uv.y * uResolution.y * 0.7);
    thr *= 1.0 - uScan * line * 0.16;

    // 地形の起伏（熱マスクに焼いた面の明暗）を残したまま持ち上げる。
    // 以前は 0.55 倍まで沈めていたため地形がほぼ黒く潰れていた（設計書 §6.2 改）。
    // 熱源（h が高い）は白く残し、地形は「見えるが熱源より暗い」バランスにする。
    float terrain = smoothstep(0.0, 0.28, h);
    thr *= 0.80 + 0.20 * terrain;

    // 低熱域にわずかな環境光を足して、建物の稜線と地面の境目を読めるようにする
    thr += vec3(0.22, 0.28, 0.42) * (1.0 - terrain);

    // 稜線を立てる（エッジを強調して地形の形が分かるように）
    vec2 px = 1.0 / uResolution;
    float hL = texture2D(uThermal, uv - vec2(px.x, 0.0)).r;
    float hR = texture2D(uThermal, uv + vec2(px.x, 0.0)).r;
    float hD = texture2D(uThermal, uv - vec2(0.0, px.y)).r;
    float hU = texture2D(uThermal, uv + vec2(0.0, px.y)).r;
    float edge = abs(hL - hR) + abs(hD - hU);
    thr += vec3(0.30, 0.42, 0.62) * clamp(edge * 14.0, 0.0, 0.6) * (1.0 - terrain);

    // 熱源（建物・戦車・兵士）は白く飛ばして「索敵しやすい」状態を保つ。
    // 地形を持ち上げた分、熱源との差をここで稼ぐ。
    float hot = smoothstep(0.35, 1.0, h);
    thr = mix(thr, uHot, hot * 0.8);

    vec3 col = mix(nor, thr, uMix);

    // ── ビネット（被弾演出。通常時のみ）
    float v = smoothstep(0.25, 0.92, length(dir) * 1.45);
    vec3 danger = vec3(0.85, 0.04, 0.09);
    col = mix(col, danger, v * uVignette * (1.0 - uMix * 0.4));

    // ── アナログ FPV の画質劣化（設計書 §14.3）
    if (uFeed > 0.001) {
      // 色収差（安価なレンズ・伝送の色ずれ）
      float r = texture2D(uScene, uv + vec2(0.0018, 0.0) * uFeed).r;
      float b = texture2D(uScene, uv - vec2(0.0018, 0.0) * uFeed).b;
      col.r = mix(col.r, r, uFeed * 0.7);
      col.b = mix(col.b, b, uFeed * 0.7);

      // 走査線
      float scan = 0.5 + 0.5 * sin(uv.y * uResolution.y * 1.6);
      col *= 1.0 - uFeed * scan * 0.22;

      // 粒状ノイズ（フィルムグレインより強い）
      float gn = hash(uv * uResolution + vec2(uTime * 60.0, 0.0));
      col += (gn - 0.5) * 0.16 * uFeed;

      // 白飛び・黒つぶれ（コントラスト過多）
      col = clamp((col - 0.5) * (1.0 + 0.35 * uFeed) + 0.5, 0.0, 1.0);
      col = floor(col * mix(255.0, 18.0, uFeed)) / mix(255.0, 18.0, uFeed);
    }

    // 全体の締め：わずかなフィルムグレインで安っぽさを消す
    float grain = fract(sin(dot(uv * uResolution, vec2(12.9898, 78.233))) * 43758.5453);
    col += (grain - 0.5) * 0.012;

    // FPV レンズの周辺減光
    if (uVignetteFpv > 0.001) {
      col *= 1.0 - smoothstep(0.35, 0.85, length(dir) * 1.3) * uVignetteFpv;
    }

    // ACES 風トーンマップ（設計書 §6.2 の「通常映像そのまま」を再現）
    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
    // リニア → sRGB（RT はリニア空間で保持している）
    col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class PostFX {
  /** @param {THREE.WebGLRenderer} renderer */
  constructor(renderer) {
    const c = CONFIG.thermal;
    this.renderer = renderer;

    // 通常映像のレンダーターゲット（デバイスピクセル比込みのサイズ）
    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    // トーンマップをシェーダ側で行うため、RT はリニアのまま扱う
    this.sceneTarget.texture.colorSpace = THREE.NoColorSpace;

    // サーマル未使用時にサンプラへ null を渡さないための 1x1 黒テクスチャ
    this.blackTexture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.blackTexture.needsUpdate = true;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uScene: { value: this.sceneTarget.texture },
        uThermal: { value: this.blackTexture },
        uMix: { value: 0 },
        uVignette: { value: 0 },
        uAberration: { value: 0 },
        uScan: { value: 1 },
        uFeed: { value: 0 },
        uVignetteFpv: { value: 0 },
        uTime: { value: 0 },
        uCold: { value: new THREE.Vector3(c.tint.r, c.tint.g, c.tint.b) },
        uMid: { value: new THREE.Vector3(c.hotLow.r, c.hotLow.g, c.hotLow.b) },
        uHot: { value: new THREE.Vector3(c.hotHigh.r, c.hotHigh.g, c.hotHigh.b) },
        uResolution: { value: new THREE.Vector2(1, 1) },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
    });

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.quad = new THREE.Mesh(geo, this.material);
    this.quad.frustumCulled = false;

    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.postScene = new THREE.Scene();
    this.postScene.add(this.quad);

    this.mix = 0;          // 現在のブレンド（0=通常, 1=サーマル）
    this.targetMix = 0;
    this.vignette = 0;
    this.aberration = 0;
    this.thermalTexture = null;
    this.feed = 0;          // 現在の「荒さ」（0..1）
    this.time = 0;
  }

  /**
   * 搭載カメラの画質を設定する（設計書 §14.3）。
   * @param {number} quality 0..1（1=高画質）。低いほど荒れる
   * @param {boolean} isFpv FPV のときだけ荒れさせる
   */
  setFeedQuality(quality, isFpv) {
    // quality 1.0 → 0、0.4 → 約 0.83
    const raw = Math.max(0, Math.min(1, (1 - quality) / 0.7));
    this.feedTarget = isFpv ? raw : 0;
  }

  resize(w, h) {
    this.sceneTarget.setSize(Math.max(2, w), Math.max(2, h));
    this.material.uniforms.uResolution.value.set(w, h);
  }

  /**
   * レンダラのトーンマップを無効化する。
   * これをしないと「RT へ書き出す時点」と「画面へ出す時点」で 2 回適用され、
   * 通常映像が暗く（または白飛びして）見える。
   */
  applyRendererState(renderer) {
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  }

  /** トグル（Game から呼ぶ） */
  setThermal(on) {
    this.targetMix = on ? 1 : 0;
  }

  get isThermal() {
    return this.targetMix > 0.5;
  }

  /** 被弾演出 */
  damage(amount = 1) {
    this.vignette = Math.min(1, this.vignette + 0.35 + amount * 0.02);
    this.aberration = Math.min(0.08, this.aberration + 0.02 + amount * 0.001);
  }

  reset() {
    this.mix = 0;
    this.targetMix = 0;
    this.vignette = 0;
    this.aberration = 0;
    this.feed = 0;
    this.feedTarget = 0;
  }

  /**
   * 通常パスを描き、続けてサーマルを合成して画面へ出す。
   * @param {number} dt
   * @param {THREE.Scene} scene
   * @param {THREE.PerspectiveCamera} camera
   * @param {import('./ThermalPass.js').ThermalPass|null} thermal
   */
  render(dt, scene, camera, thermal) {
    const c = CONFIG.thermal;

    // クロスフェード
    const k = 1 - Math.exp(-c.fadeSpeed * dt);
    this.mix += (this.targetMix - this.mix) * k;
    if (Math.abs(this.targetMix - this.mix) < 0.002) this.mix = this.targetMix;

    // 被弾演出の減衰
    this.vignette = Math.max(0, this.vignette - dt * 1.9);
    this.aberration = Math.max(0, this.aberration - dt * 0.22);

    // 映像の荒さ（機体のカメラ品質）。切替はなめらかに
    this.time += dt;
    const feedTarget = this.feedTarget ?? 0;
    this.feed += (feedTarget - this.feed) * (1 - Math.exp(-8 * dt));
    this.material.uniforms.uFeed.value = this.feed;
    this.material.uniforms.uVignetteFpv.value = this.feed * 0.55;
    this.material.uniforms.uTime.value = this.time;

    const renderer = this.renderer;

    // ── 0. カメラ行列を確定（RT 描画では自動更新に頼れない）
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    // ── 1. 通常シーンを RT に描く
    renderer.setRenderTarget(this.sceneTarget);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);

    // ── 2. サーマルマスクを描く（必要なときだけ）
    if (thermal && this.mix > 0.001) {
      thermal.render(camera);
      this.thermalTexture = thermal.target.texture;
      this.material.uniforms.uThermal.value = this.thermalTexture;
    }

    // ── 3. 合成して画面へ
    this.material.uniforms.uMix.value = this.mix;
    this.material.uniforms.uVignette.value = this.vignette;
    this.material.uniforms.uAberration.value = this.aberration;
    renderer.setRenderTarget(null);
    renderer.render(this.postScene, this.ortho);
  }

  dispose() {
    this.sceneTarget.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
