/**
 * Progress — セーブデータ（資金・EXP・レベル・解放状況）の管理（設計書 §13.5）。
 *
 * 設計意図：
 *  - localStorage は「壊れる前提」で扱う。JSON 失敗・型違い・欠損はすべて初期化して続行する
 *    （進行データが壊れて起動できなくなるのが最悪なので、失うより動く方を優先）。
 *  - 保存は明示的なタイミング（報酬確定・解放・装備変更）で 1 回だけ書く。
 *    毎フレーム書くとモバイルで I/O が重くなる。
 *  - localStorage が使えない環境（プライベートブラウズ等）でも動くよう、
 *    メモリ上のフォールバックを持つ。
 */

const KEY = 'dronestrike.save.v1';

/**
 * 旧バージョン（rev.4 まで）の機体 ID → 新しい実機ベースの機体 ID（設計書 §14.4）。
 * セーブを壊さずに引き継ぐための対応表。
 */
const DRONE_RENAME = {
  sparrow: 'hunter',   // 軽量偵察機 → HUNTER
  hornet: 'recon',     // 中速バランス → RECON
  hauler: 'gunship',   // 重装甲 → GUNSHIP
  phantom: 'wraith',   // 高機動高価 → WRAITH
};

/** 初期値（新規プレイヤー） */
function freshSave() {
  return {
    v: 1,
    money: 0,
    exp: 0,
    level: 1,
    ownedDrones: ['hunter'],
    ownedWeapons: ['rocket'],
    ownedWarheads: ['standard'],
    ownedOptics: ['color'],
    equipped: { drone: 'hunter', weapon: 'rocket', warhead: 'standard', optic: 'color' },
    cleared: {},        // マップID → クリア回数
    stats: { missions: 0, wins: 0, kills: 0, bestScore: 0 },
  };
}

export class Progress {
  /** @param {Storage|null} [storage] テスト用に差し替え可能 */
  constructor(storage) {
    this.storage = storage ?? safeStorage();
    this.data = this.#load();
    /** レベルアップなどを UI に知らせる購読 */
    this.listeners = [];
  }

  // ───────────────────────── 読み書き ─────────────────────────

  #load() {
    try {
      const raw = this.storage?.getItem(KEY);
      if (!raw) return freshSave();
      const parsed = JSON.parse(raw);
      return this.#sanitize(parsed);
    } catch {
      // 壊れていたら初期化（設計書 §13.5）
      return freshSave();
    }
  }

  /** 型・欠損を検査して、正しい形に矯正する */
  #sanitize(raw) {
    const base = freshSave();
    if (!raw || typeof raw !== 'object') return base;

    const num = (v, fallback = 0) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback);
    const arr = (v, fallback) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : fallback);

    const data = {
      v: 1,
      money: num(raw.money),
      exp: num(raw.exp),
      level: Math.max(1, num(raw.level, 1)),
      ownedDrones: arr(raw.ownedDrones, base.ownedDrones),
      ownedWeapons: arr(raw.ownedWeapons, base.ownedWeapons),
      ownedWarheads: arr(raw.ownedWarheads, base.ownedWarheads),
      ownedOptics: arr(raw.ownedOptics, base.ownedOptics),
      equipped: { ...base.equipped, ...(typeof raw.equipped === 'object' && raw.equipped ? raw.equipped : {}) },
      cleared: typeof raw.cleared === 'object' && raw.cleared ? raw.cleared : {},
      stats: { ...base.stats, ...(typeof raw.stats === 'object' && raw.stats ? raw.stats : {}) },
    };

    // 旧機体 ID を新 ID に移行（重複は除去）
    data.ownedDrones = [...new Set(data.ownedDrones.map((id) => DRONE_RENAME[id] ?? id))];
    if (DRONE_RENAME[data.equipped.drone]) {
      data.equipped.drone = DRONE_RENAME[data.equipped.drone];
    }

    // 初期装備は必ず所持している状態に
    for (const [list, id] of [
      ['ownedDrones', 'hunter'],
      ['ownedWeapons', 'rocket'],
      ['ownedWarheads', 'standard'],
      ['ownedOptics', 'color'],
    ]) {
      if (!data[list].includes(id)) data[list].push(id);
    }

    // 装備中のものが未所持なら初期装備へ戻す
    if (!data.ownedDrones.includes(data.equipped.drone)) data.equipped.drone = 'hunter';
    if (!data.ownedWeapons.includes(data.equipped.weapon)) data.equipped.weapon = 'rocket';
    if (!data.ownedWarheads.includes(data.equipped.warhead)) data.equipped.warhead = 'standard';
    if (!data.ownedOptics.includes(data.equipped.optic)) data.equipped.optic = 'color';

    return data;
  }

  save() {
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // 容量不足・プライベートモード等。ゲームは続行する。
    }
  }

  reset() {
    this.data = freshSave();
    this.save();
    this.#emit();
  }

  // ───────────────────────── レベル ─────────────────────────

  /** L → L+1 に必要な EXP（設計書 §13.3） */
  static expForLevel(level) {
    return Math.round(120 * Math.pow(Math.max(1, level), 1.35));
  }

  get expToNext() {
    return Progress.expForLevel(this.data.level);
  }

  /** 現在レベル内での進捗 0..1 */
  get expRatio() {
    return Math.min(1, this.data.exp / this.expToNext);
  }

  get level() {
    return this.data.level;
  }

  get money() {
    return this.data.money;
  }

  /** 現在レベル内の EXP */
  get exp() {
    return this.data.exp;
  }

  /**
   * EXP を加算し、レベルアップを処理する。
   * @param {number} amount
   * @returns {number} 上がったレベル数
   */
  addExp(amount) {
    const gain = Math.max(0, Math.floor(amount));
    if (gain === 0) return 0;
    this.data.exp += gain;
    let ups = 0;
    // 1 回で複数レベル上がることもある
    while (this.data.exp >= Progress.expForLevel(this.data.level) && ups < 50) {
      this.data.exp -= Progress.expForLevel(this.data.level);
      this.data.level++;
      ups++;
    }
    return ups;
  }

  addMoney(amount) {
    this.data.money = Math.max(0, this.data.money + Math.floor(amount));
  }

  // ───────────────────────── 解放 ─────────────────────────

  /** カテゴリ → 所持リストのキー */
  static ownedKey(category) {
    return {
      drone: 'ownedDrones',
      weapon: 'ownedWeapons',
      warhead: 'ownedWarheads',
      optic: 'ownedOptics',
    }[category];
  }

  isOwned(category, id) {
    const key = Progress.ownedKey(category);
    return !!key && this.data[key].includes(id);
  }

  /**
   * 解放できるか判定する（UI の理由表示にも使う）
   * @param {'drone'|'weapon'|'warhead'|'optic'} category
   * @param {{id:string, level:number, cost:number}} item
   * @returns {{ok:boolean, reason:''|'owned'|'level'|'money'}}
   */
  canUnlock(category, item) {
    if (this.isOwned(category, item.id)) return { ok: false, reason: 'owned' };
    if (this.data.level < item.level) return { ok: false, reason: 'level' };
    if (this.data.money < item.cost) return { ok: false, reason: 'money' };
    return { ok: true, reason: '' };
  }

  /**
   * 解放する。
   * @returns {{ok:boolean, reason:string}}
   */
  unlock(category, item) {
    const check = this.canUnlock(category, item);
    if (!check.ok) return check;

    this.data.money -= item.cost;
    this.data[Progress.ownedKey(category)].push(item.id);
    this.save();
    this.#emit();
    return { ok: true, reason: '' };
  }

  /** 装備を変更する（所持しているものだけ） */
  equip(category, id) {
    if (!this.isOwned(category, id)) return false;
    this.data.equipped[category] = id;
    this.save();
    this.#emit();
    return true;
  }

  get equipped() {
    return { ...this.data.equipped };
  }

  // ───────────────────────── 戦績・報酬 ─────────────────────────

  /**
   * ミッション結果を記録して報酬を計算する（設計書 §13.2）。
   * @param {{win:boolean, mapIndex:number, difficulty:number, targetScore:number, kills:number, timeLeft:number}} r
   * @returns {{money:number, exp:number, levelUps:number, firstClear:boolean}}
   */
  applyResult(r) {
    const mapId = `map${r.mapIndex}`;
    const firstClear = r.win && !this.data.cleared[mapId];

    let money;
    let exp;
    if (r.win) {
      money = Math.round(
        r.difficulty * 120 +
        r.targetScore * 0.5 +
        r.timeLeft * 12 +
        (firstClear ? 400 : 0),
      );
      exp = Math.round(90 + r.difficulty * 40 + r.timeLeft * 1.5);
    } else {
      // 失敗しても少量は入る（試行に意味を持たせる）
      money = Math.round(r.targetScore * 0.15);
      exp = Math.round(r.kills * 8);
    }

    this.addMoney(money);
    const levelUps = this.addExp(exp);

    if (r.win) {
      this.data.cleared[mapId] = (this.data.cleared[mapId] ?? 0) + 1;
      this.data.stats.wins++;
    }
    this.data.stats.missions++;
    this.data.stats.kills += r.kills;

    this.save();
    this.#emit();
    return { money, exp, levelUps, firstClear };
  }

  /** マップのクリア回数 */
  clearsFor(mapIndex) {
    return this.data.cleared[`map${mapIndex}`] ?? 0;
  }

  // ───────────────────────── 変更通知 ─────────────────────────

  onChange(fn) {
    this.listeners.push(fn);
    return this;
  }

  #emit() {
    for (const fn of this.listeners) fn(this);
  }

  /** テスト・デバッグ用：保存先を消す */
  static clearStorage(storage) {
    try {
      (storage ?? safeStorage())?.removeItem(KEY);
    } catch {
      /* noop */
    }
  }

  static get STORAGE_KEY() {
    return KEY;
  }
}

/** localStorage が使えない環境でも落ちないようにする */
function safeStorage() {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    const probe = '__ds_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}
