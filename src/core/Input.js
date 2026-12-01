/**
 * Input — キーボード / マウス / ポインタロックを 1 箇所で扱う。
 *
 * 設計意図：
 *  - ゲーム側は「押されているか」だけを見ればよく、フレーム依存の判定を持たない。
 *  - 視点操作はマウス移動量の累積を `consumeLook()` で取り出す（1 フレームに複数イベントが来ても失わない）。
 *  - ポインタロックはブラウザの制約で「ユーザー操作起点」でしか取れないため、
 *    取得できなかった場合はポーズ扱いにする（Game 側で判定）。
 */

const MOVE_BLOCK = new Set(['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

export class Input {
  /** @param {HTMLElement} dom */
  constructor(dom) {
    this.dom = dom;
    this.keys = new Set();
    this.mouse = { dx: 0, dy: 0, down: false };
    this.locked = false;
    this.enabled = false;
    this.listeners = { toggleView: [], restart: [], unlock: [], fire: [] };

    this._onKeyDown = (e) => this.#keyDown(e);
    this._onKeyUp = (e) => this.keys.delete(e.code);
    this._onMouseMove = (e) => {
      if (!this.locked || !this.enabled) return;
      this.mouse.dx += e.movementX || 0;
      this.mouse.dy += e.movementY || 0;
    };
    this._onMouseDown = (e) => {
      if (e.button !== 0) return;
      this.mouse.down = true;
      if (this.enabled && this.locked) this.#emit('fire');
    };
    this._onMouseUp = (e) => {
      if (e.button === 0) this.mouse.down = false;
    };
    this._onLockChange = () => {
      this.locked = document.pointerLockElement === this.dom;
      if (!this.locked) {
        this.keys.clear();
        this.mouse.down = false;
        this.mouse.dx = this.mouse.dy = 0;
        this.#emit('unlock');
      }
    };
    this._onBlur = () => {
      this.keys.clear();
      this.mouse.down = false;
    };
    this._onContextMenu = (e) => e.preventDefault();

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    dom.addEventListener('mousemove', this._onMouseMove);
    dom.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    dom.addEventListener('contextmenu', this._onContextMenu);
    document.addEventListener('pointerlockchange', this._onLockChange);
  }

  /** @param {'toggleView'|'restart'|'unlock'|'fire'} name @param {Function} fn */
  on(name, fn) {
    this.listeners[name].push(fn);
    return this;
  }

  #emit(name) {
    for (const fn of this.listeners[name]) fn();
  }

  #keyDown(e) {
    if (MOVE_BLOCK.has(e.code)) e.preventDefault();
    if (e.repeat) return;

    this.keys.add(e.code);

    // エッジトリガのアクション
    if (e.code === 'KeyC' || e.code === 'Tab') {
      if (this.enabled) this.#emit('toggleView');
    } else if (e.code === 'KeyR') {
      this.#emit('restart');
    } else if (e.code === 'KeyF') {
      this.mouse.down = true;
      if (this.enabled && this.locked) this.#emit('fire');
    }
  }

  /** 現在の視点操作量（-1..1）。マウスが無くても矢印キーで操作できる。 */
  lookAxes() {
    const x = (this.isDown('ArrowRight') ? 1 : 0) - (this.isDown('ArrowLeft') ? 1 : 0);
    const y = (this.isDown('ArrowUp') ? 1 : 0) - (this.isDown('ArrowDown') ? 1 : 0);
    return { x, y };
  }

  /** マウス移動量を消費して返す（rad 変換は呼び出し側） */
  consumeLook() {
    const d = { x: this.mouse.dx, y: this.mouse.dy };
    this.mouse.dx = 0;
    this.mouse.dy = 0;
    return d;
  }

  isDown(code) {
    return this.keys.has(code);
  }

  /** 移動入力（視線基準に変換するのは Drone 側） */
  moveAxes() {
    const f = (this.isDown('KeyW') ? 1 : 0) - (this.isDown('KeyS') ? 1 : 0);
    const s = (this.isDown('KeyD') ? 1 : 0) - (this.isDown('KeyA') ? 1 : 0);
    const u = (this.isDown('Space') ? 1 : 0) - (this.isDown('ControlLeft') || this.isDown('ControlRight') || this.isDown('KeyQ') ? 1 : 0);
    const d = (this.isDown('KeyE') ? 1 : 0);
    return { forward: f, strafe: s, lift: u + d };
  }

  get boosting() {
    return this.isDown('ShiftLeft') || this.isDown('ShiftRight');
  }

  get firing() {
    return this.mouse.down || this.isDown('KeyF');
  }

  async requestLock() {
    try {
      await this.dom.requestPointerLock({ unadjustedMovement: true });
    } catch {
      try {
        await this.dom.requestPointerLock();
      } catch {
        /* 取得できない環境ではポーズのまま */
      }
    }
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    this.dom.removeEventListener('mousemove', this._onMouseMove);
    this.dom.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    this.dom.removeEventListener('contextmenu', this._onContextMenu);
    document.removeEventListener('pointerlockchange', this._onLockChange);
  }
}
