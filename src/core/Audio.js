/**
 * Audio — WebAudio で合成する効果音（外部ファイル無し）。
 *
 * 設計意図：プロトタイプではアセット管理を増やしたくない。
 * 短い減衰音とノイズバーストをその場で合成すれば、ロケット・爆発・被弾の
 * 「それらしさ」は十分に出せて、追加の HTTP リクエストも 0 になる。
 *
 * AudioContext はユーザー操作（クリック）の後に生成する（自動再生ポリシー対策）。
 */

export class Audio {
  constructor() {
    /** @type {AudioContext|null} */
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.noise = null;
  }

  /** ユーザー操作の起点で呼ぶ */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.32;
    this.master.connect(this.ctx.destination);

    // 使い回すノイズバッファ（爆発・風切り用）
    const len = this.ctx.sampleRate * 1.2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;
  }

  #now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  #env(gainNode, t0, attack, peak, decay) {
    const g = gainNode.gain;
    g.cancelScheduledValues(t0);
    g.setValueAtTime(0.0001, t0);
    g.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    g.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }

  /** ロケット発射：ノイズのシューッという音＋低い「ドン」 */
  launch() {
    if (!this.ctx || this.muted) return;
    const t = this.#now();

    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 1.6;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2400, t);
    bp.frequency.exponentialRampToValueAtTime(420, t + 0.42);
    bp.Q.value = 1.1;
    const g = this.ctx.createGain();
    this.#env(g, t, 0.006, 0.5, 0.4);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.5);

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.16);
    const og = this.ctx.createGain();
    this.#env(og, t, 0.004, 0.34, 0.18);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.25);
  }

  /** 爆発：ローパスしたノイズ＋サインの下降 */
  explosion(scale = 1) {
    if (!this.ctx || this.muted) return;
    const t = this.#now();

    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.9;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2600 * scale, t);
    lp.frequency.exponentialRampToValueAtTime(160, t + 0.9 * scale);
    const g = this.ctx.createGain();
    this.#env(g, t, 0.008, Math.min(0.9, 0.5 * scale), 0.75 * scale);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 1.1 * scale);

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110 * scale, t);
    osc.frequency.exponentialRampToValueAtTime(26, t + 0.5 * scale);
    const og = this.ctx.createGain();
    this.#env(og, t, 0.006, 0.55 * Math.min(scale, 1.6), 0.55 * scale);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.8 * scale);
  }

  /** 命中（メタルヒット）：短い高音のパン */
  hit() {
    if (!this.ctx || this.muted) return;
    const t = this.#now();
    for (const [f, d, v] of [[1180, 0.09, 0.16], [1760, 0.07, 0.1]]) {
      const o = this.ctx.createOscillator();
      o.type = 'square';
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.6, t + d);
      const g = this.ctx.createGain();
      this.#env(g, t, 0.002, v, d);
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + d + 0.02);
    }
  }

  /** 被弾：低いブザー＋警告 */
  damage() {
    if (!this.ctx || this.muted) return;
    const t = this.#now();
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.3);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    const g = this.ctx.createGain();
    this.#env(g, t, 0.005, 0.42, 0.32);
    o.connect(f).connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.4);

    // 警告ビープ
    const b = this.ctx.createOscillator();
    b.type = 'sine';
    b.frequency.value = 1320;
    const bg = this.ctx.createGain();
    this.#env(bg, t + 0.06, 0.004, 0.09, 0.1);
    b.connect(bg).connect(this.master);
    b.start(t + 0.06);
    b.stop(t + 0.2);
  }

  /** 目標破壊のファンファーレ（短い 2 音） */
  destroyed() {
    if (!this.ctx || this.muted) return;
    const t = this.#now();
    [660, 990].forEach((f, i) => {
      const o = this.ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      const g = this.ctx.createGain();
      this.#env(g, t + i * 0.08, 0.005, 0.16, 0.16);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.08);
      o.stop(t + i * 0.08 + 0.24);
    });
  }

  /** 補給 */
  pickup() {
    if (!this.ctx || this.muted) return;
    const t = this.#now();
    [523, 784, 1046].forEach((f, i) => {
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = this.ctx.createGain();
      this.#env(g, t + i * 0.06, 0.004, 0.13, 0.14);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.06);
      o.stop(t + i * 0.06 + 0.2);
    });
  }

  /** 対空砲の発砲音（遠くても聞こえるよう控えめに） */
  aafire(distance = 100) {
    if (!this.ctx || this.muted) return;
    const vol = Math.max(0.02, 0.28 * (1 - Math.min(1, distance / 220)));
    const t = this.#now();
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(260, t);
    o.frequency.exponentialRampToValueAtTime(90, t + 0.12);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1200;
    const g = this.ctx.createGain();
    this.#env(g, t, 0.003, vol, 0.16);
    o.connect(f).connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.22);
  }

  /** カメラモード切替音（NOR ⇄ THR）。機械的な「カシャッ」 */
  cameraSwitch(thermal) {
    if (!this.ctx || this.muted) return;
    const t = this.#now();

    // ノイズのクリック
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = thermal ? 0.7 : 1.3;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(thermal ? 900 : 2200, t);
    bp.Q.value = 2.4;
    const g = this.ctx.createGain();
    this.#env(g, t, 0.002, 0.22, 0.08);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.16);

    // 立ち上がりのビープ（機器が切り替わる感じ）
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(thermal ? 420 : 880, t + 0.03);
    o.frequency.exponentialRampToValueAtTime(thermal ? 620 : 1320, t + 0.14);
    const og = this.ctx.createGain();
    this.#env(og, t + 0.03, 0.004, 0.09, 0.12);
    o.connect(og).connect(this.master);
    o.start(t + 0.03);
    o.stop(t + 0.22);
  }

  /** レベルアップ / 解放のファンファーレ */
  levelUp(isLevelUp = true) {
    if (!this.ctx || this.muted) return;
    const t = this.#now();
    const notes = isLevelUp ? [523, 659, 784, 1046] : [392, 523];
    notes.forEach((f, i) => {
      const o = this.ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      const g = this.ctx.createGain();
      this.#env(g, t + i * 0.1, 0.006, 0.15, 0.24);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.1);
      o.stop(t + i * 0.1 + 0.34);
    });
  }

  /** 購入・解放の「チャリン」 */
  purchase() {
    if (!this.ctx || this.muted) return;
    const t = this.#now();
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 2.2;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 3200;
    bp.Q.value = 3;
    const g = this.ctx.createGain();
    this.#env(g, t, 0.002, 0.2, 0.16);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.22);
    [1318, 1760].forEach((f, i) => {
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const og = this.ctx.createGain();
      this.#env(og, t + 0.02 + i * 0.07, 0.003, 0.1, 0.16);
      o.connect(og).connect(this.master);
      o.start(t + 0.02 + i * 0.07);
      o.stop(t + 0.02 + i * 0.07 + 0.24);
    });
  }

  /** 操作不可（レベル不足・資金不足） */
  denied() {
    if (!this.ctx || this.muted) return;
    const t = this.#now();
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(220, t);
    o.frequency.setValueAtTime(160, t + 0.09);
    const g = this.ctx.createGain();
    this.#env(g, t, 0.003, 0.12, 0.16);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.26);
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.32;
  }
}
