import { CONFIG } from '../config.js';

/**
 * TouchInput — スマートフォン専用の入力（設計書 §3）。
 *
 * 設計上の要点：
 *  1. **Pointer Events を使う**（touchstart ではなく）。iOS Safari / Android Chrome の
 *     両方で動き、マウスやペンでもそのままテストできる。
 *  2. **マルチタッチを pointerId で追跡**する。左スティック（移動）と
 *     右スティック（視線）を同時に操作するため、指の取り違えが起きないことが必須。
 *  3. スティックは「指を置いた位置が原点」で動的に原点を取る（固定位置だと小さい画面で届かない）。
 *     ただし画面の役割（左＝移動、右＝視線）は固定し、誤操作を防ぐ。
 *  4. 出力はデッドゾーン → 正規化 → 応答曲線（pow）。細かい操作と全開の両立。
 *
 * DOM の見た目は TouchUI が担当し、ここは「状態」だけを持つ。
 */

export class TouchInput {
  /** @param {HTMLElement} surface ゲーム画面全体（canvas の親） */
  constructor(surface) {
    this.surface = surface;
    this.enabled = false;

    /** 左スティック（移動）: x, y は -1..1 */
    this.move = { x: 0, y: 0, active: false, id: null, originX: 0, originY: 0, curX: 0, curY: 0 };
    /** 右スティック（視線）: x, y は -1..1 */
    this.look = { x: 0, y: 0, active: false, id: null, originX: 0, originY: 0, curX: 0, curY: 0 };

    this.fireHeld = false;
    this.lift = 0;               // -1..1（上昇/下降ボタン）
    this.boost = false;          // スティック全開で自動ブースト

    // 一時的なコマンド（Game が 1 フレームで消費する）
    this.pending = /** @type {string[]} */ ([]);
    this.listeners = { toggleView: [], toggleCamera: [], pause: [], restart: [], unlock: [], fire: [] };

    this.surface.classList.add('touch-surface');
    this.#bind();
  }

  on(name, fn) {
    this.listeners[name]?.push(fn);
    return this;
  }

  #emit(name) {
    for (const fn of this.listeners[name] ?? []) fn();
  }

  // ───────────────────────── バインド ─────────────────────────
  #bind() {
    // スクロール・ズーム・長押しメニューを抑止（設計書 §8 の罠と対策）
    const prevent = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
    };
    this._prevent = prevent;
    for (const type of ['touchstart', 'touchmove', 'touchend', 'gesturestart']) {
      this.surface.addEventListener(type, prevent, { passive: false });
    }
    this.surface.addEventListener('contextmenu', (e) => e.preventDefault());

    this._onDown = (e) => this.#pointerDown(e);
    this._onMove = (e) => this.#pointerMove(e);
    this._onUp = (e) => this.#pointerUp(e);

    this.surface.addEventListener('pointerdown', this._onDown);
    this.surface.addEventListener('pointermove', this._onMove);
    window.addEventListener('pointerup', this._onUp);
    window.addEventListener('pointercancel', this._onUp);
  }

  /**
   * 画面を左右に分割してスティックの役割を決める。
   * UI ボタン（data-ui 属性）に触れた場合はスティックに取られない。
   */
  #pointerDown(e) {
    if (!this.enabled) return;
    const target = /** @type {HTMLElement} */ (e.target);
    if (target.closest?.('[data-action]')) return; // ボタンが処理する

    const half = window.innerWidth / 2;
    const swap = CONFIG.touch.swapHanded;
    const isLeftHalf = e.clientX < half;
    const useMove = swap ? !isLeftHalf : isLeftHalf;
    const stick = useMove ? this.move : this.look;

    if (stick.active) return; // そのスティックは既に使用中

    stick.active = true;
    stick.id = e.pointerId;
    stick.originX = e.clientX;
    stick.originY = e.clientY;
    stick.curX = e.clientX;
    stick.curY = e.clientY;
    stick.x = 0;
    stick.y = 0;

    this.surface.setPointerCapture?.(e.pointerId);
    this.#notifyStick(useMove ? 'move' : 'look', stick);
  }

  #pointerMove(e) {
    if (!this.enabled) return;
    for (const [key, stick] of [['move', this.move], ['look', this.look]]) {
      if (stick.id !== e.pointerId) continue;
      stick.curX = e.clientX;
      stick.curY = e.clientY;
      this.#computeStick(stick);
      this.#notifyStick(key, stick);
    }
    // 全開でブースト（設計書 §3 のボーナス）
    const m = Math.hypot(this.move.x, this.move.y);
    this.boost = m > 0.92;
  }

  #pointerUp(e) {
    for (const [key, stick] of [['move', this.move], ['look', this.look]]) {
      if (stick.id !== e.pointerId) continue;
      stick.active = false;
      stick.id = null;
      stick.x = 0;
      stick.y = 0;
      this.#notifyStick(key, stick);
    }
    if (!this.move.active) this.boost = false;
  }

  /** 画面座標 → 正規化スティック値 */
  #computeStick(stick) {
    const r = CONFIG.touch.stickRadius;
    let dx = (stick.curX - stick.originX) / r;
    let dy = (stick.curY - stick.originY) / r;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    // デッドゾーン → 正規化 → 応答曲線
    const dz = CONFIG.touch.deadZone;
    const mag = Math.hypot(dx, dy);
    if (mag < dz) {
      stick.x = 0;
      stick.y = 0;
      return;
    }
    const norm = (mag - dz) / (1 - dz);
    const curved = Math.pow(norm, CONFIG.touch.response);
    const ux = dx / mag;
    const uy = dy / mag;
    stick.x = ux * curved;
    stick.y = uy * curved;
  }

  /** TouchUI にスティック状態を通知（見た目の更新用） */
  #notifyStick(which, stick) {
    if (this.onStick) this.onStick(which, stick);
  }

  // ───────────────────────── ボタンからの API ─────────────────────────
  setFire(down) {
    this.fireHeld = down;
    if (down) this.#emit('fire');
  }

  setLift(v) {
    this.lift = v;
  }

  command(name) {
    this.#emit(name);
  }

  // ───────────────────────── Drone / Game から見るインターフェース ─────────────────────────

  /** 移動入力（-1..1）。forward は「前進が +1」に変換して返す */
  moveAxes() {
    return {
      forward: -this.move.y, // 上に倒す = 前進
      strafe: this.move.x,
      lift: this.lift,
    };
  }

  /** 視線入力（-1..1）。右スティックの上方向 = 見上げる */
  lookAxes() {
    return {
      x: this.look.x,
      y: -this.look.y,
    };
  }

  get boosting() {
    return this.boost;
  }

  get firing() {
    return this.fireHeld;
  }

  isDown() {
    return false;
  }

  consumeLook() {
    return { x: 0, y: 0 };
  }

  /** ポーズ解除・再開時の後始末 */
  reset() {
    for (const stick of [this.move, this.look]) {
      stick.active = false;
      stick.id = null;
      stick.x = 0;
      stick.y = 0;
    }
    this.fireHeld = false;
    this.lift = 0;
    this.boost = false;
  }

  dispose() {
    this.surface.removeEventListener('pointerdown', this._onDown);
    this.surface.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
    window.removeEventListener('pointercancel', this._onUp);
  }
}
