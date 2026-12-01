import { CONFIG } from '../config.js';

/**
 * TouchUI — 画面上のスティックとボタンの「見た目」担当（設計書 §3.1）。
 *
 * 入力の解釈は TouchInput が行い、ここは描画とイベントの橋渡しだけをする。
 * ボタンには data-action を付け、TouchInput がスティック操作として拾わないようにする。
 */
export class TouchUI {
  /** @param {import('../core/TouchInput.js').TouchInput} input */
  constructor(input) {
    this.input = input;
    this.root = document.getElementById('touchui');

    this.moveStick = document.getElementById('stickMove');
    this.lookStick = document.getElementById('stickLook');
    this.moveKnob = document.getElementById('knobMove');
    this.lookKnob = document.getElementById('knobLook');

    this.fireBtn = document.getElementById('btnFire');
    this.upBtn = document.getElementById('btnUp');
    this.downBtn = document.getElementById('btnDown');
    this.viewBtn = document.getElementById('btnView');
    this.camBtn = document.getElementById('btnCam');
    this.pauseBtn = document.getElementById('btnPause');

    // スティックの見た目更新（TouchInput から毎 move で呼ばれる）
    input.onStick = (which, stick) => this.#updateStick(which, stick);

    this.#bindButtons();
    this.#layout();
    window.addEventListener('resize', () => this.#layout());
    window.addEventListener('orientationchange', () => setTimeout(() => this.#layout(), 120));
  }

  #bindButtons() {
    /**
     * 押している間だけ効くボタン。
     * 指が少しずれて円から外れても「離した」扱いにしない（capture が効かない環境向けに
     * pointerleave の代わりに document の pointerup で確実に解除する）。
     */
    const press = (el, onDown, onUp) => {
      /** @type {number|null} */
      let activeId = null;
      const up = () => {
        if (activeId === null) return;
        activeId = null;
        el.classList.remove('held');
        onUp?.();
      };
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        // 既に別の指で押されている場合は無視（二重発火を防ぐ）
        if (activeId !== null) return;
        activeId = e.pointerId;
        el.classList.add('held');
        onDown?.();
        // 要素に capture できるなら取る（指が外れても up が来る）
        try { el.setPointerCapture?.(e.pointerId); } catch { /* 取れなくても下の保険で解除できる */ }
      });
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      // capture が使えない環境の保険：どの指を離してもこのボタンの押下は解除する
      document.addEventListener('pointerup', up);
      window.addEventListener('blur', up);
    };

    press(this.fireBtn, () => this.input.setFire(true), () => this.input.setFire(false));
    press(this.upBtn, () => this.input.setLift(1), () => this.input.setLift(0));
    press(this.downBtn, () => this.input.setLift(-1), () => this.input.setLift(0));

    const tap = (el, fn) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.classList.add('held');
        fn();
        setTimeout(() => el.classList.remove('held'), 140);
      });
    };

    tap(this.viewBtn, () => this.input.command('toggleView'));
    tap(this.camBtn, () => this.input.command('toggleCamera'));
    tap(this.pauseBtn, () => this.input.command('pause'));
  }

  /** スティックの可動半径を CSS 変数に反映（端末サイズに追従） */
  #layout() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const portrait = h > w;
    // 小さい画面では半径を縮める（設計書 §3.1）
    const base = Math.min(w, h);
    const radius = Math.round(clamp(base * 0.115, 48, CONFIG.touch.stickRadius));
    document.documentElement.style.setProperty('--stick-r', `${radius}px`);
    document.documentElement.style.setProperty('--stick-d', `${radius * 2}px`);
    this.portrait = portrait;
    this.root.classList.toggle('portrait', portrait);
  }

  show() {
    this.root.classList.remove('hidden');
    this.input.enabled = true;
  }

  hide() {
    this.root.classList.add('hidden');
    this.input.enabled = false;
    this.input.reset();
    this.#resetSticks();
  }

  #resetSticks() {
    for (const el of [this.moveKnob, this.lookKnob]) {
      el.style.transform = 'translate(-50%, -50%)';
    }
    for (const el of [this.moveStick, this.lookStick]) {
      el.classList.remove('active');
    }
  }

  /**
   * ノブを指の位置に合わせて動かす。
   * スティックの原点は「指を置いた位置」なので、外側リングも指に追従させる。
   */
  #updateStick(which, stick) {
    const ring = which === 'move' ? this.moveStick : this.lookStick;
    const knob = which === 'move' ? this.moveKnob : this.lookKnob;
    if (!ring || !knob) return;

    if (!stick.active) {
      ring.classList.remove('active');
      knob.style.transform = 'translate(-50%, -50%)';
      return;
    }

    ring.classList.add('active');
    // リングを指の原点へ移動（タッチした瞬間に「掴んだ」感を出す）
    const r = ring.offsetWidth / 2 || 60;
    ring.style.left = `${stick.originX}px`;
    ring.style.top = `${stick.originY}px`;

    const dx = stick.curX - stick.originX;
    const dy = stick.curY - stick.originY;
    const limit = CONFIG.touch.stickRadius;
    const len = Math.hypot(dx, dy);
    const k = len > limit ? limit / len : 1;
    knob.style.transform = `translate(calc(-50% + ${dx * k}px), calc(-50% + ${dy * k}px))`;
    void r;
  }

  /** カメラモード表示の更新 */
  setCameraMode(isThermal) {
    this.camBtn.classList.toggle('thermal', isThermal);
    this.camBtn.querySelector('.lbl').textContent = isThermal ? 'THR' : 'NOR';
  }

  setViewMode(isFpv) {
    this.viewBtn.querySelector('.lbl').textContent = isFpv ? 'FPV' : '3RD';
  }
}

function clamp(v, a, b) {
  return Math.min(b, Math.max(a, v));
}
