import {
  CATEGORIES, DRONES, WEAPONS, WARHEADS, OPTICS,
  cameraLabel, droneBars, findItem,
} from '../progression/Loadout.js';
import { Progress } from '../progression/Progress.js';

/**
 * Hangar — 機体・装備の解放と選択の画面（設計書 §13.7）。
 *
 * 設計意図：
 *  - 「買えない理由」を必ず表示する（レベル不足 / 資金不足）。理由が分からないと理不尽。
 *  - 所持済みは 1 タップで装備変更（無料）。比較検討がしやすい。
 *  - 数値は Loadout.js のデータをそのまま表示する（ハードコードしない）。
 */

const TABS = [
  { key: 'drone', label: '機体' },
  { key: 'weapon', label: '武装' },
  { key: 'warhead', label: '弾頭' },
  { key: 'optic', label: '光学' },
];

export class Hangar {
  /**
   * @param {Progress} progress
   * @param {{onUnlock?:Function, onEquip?:Function, onClose?:Function, onFeedback?:Function}} hooks
   */
  constructor(progress, hooks = {}) {
    this.progress = progress;
    this.hooks = hooks;
    this.tab = 'drone';

    this.root = document.getElementById('hangar');
    this.listEl = document.getElementById('hgList');
    this.tabsEl = document.getElementById('hgTabs');
    this.moneyEl = document.getElementById('hgMoney');
    this.levelEl = document.getElementById('hgLevel');
    this.expBar = document.getElementById('hgExpBar');
    this.expText = document.getElementById('hgExpText');
    this.closeBtn = document.getElementById('hgClose');

    this.#buildTabs();
    this.closeBtn?.addEventListener('click', () => this.close());
    this.root?.addEventListener('click', (e) => {
      // 背景（カード以外）をタップで閉じる
      if (e.target === this.root) this.close();
    });
  }

  #buildTabs() {
    if (!this.tabsEl) return;
    this.tabsEl.innerHTML = '';
    for (const t of TABS) {
      const b = document.createElement('button');
      b.className = 'hg-tab' + (t.key === this.tab ? ' active' : '');
      b.tabKey = t.key;
      // dataset が無い環境（テスト等）でも動くように両方に書く
      if (b.dataset) b.dataset.tab = t.key;
      b.textContent = t.label;
      b.addEventListener('click', () => {
        this.tab = t.key;
        for (const el of this.#tabs()) {
          el.classList.toggle('active', el.tabKey === t.key);
        }
        this.render();
      });
      this.tabsEl.appendChild(b);
    }
  }

  /** タブ要素の一覧（querySelectorAll が使えない環境でも動くように） */
  #tabs() {
    if (!this.tabsEl) return [];
    if (typeof this.tabsEl.querySelectorAll === 'function') {
      return Array.from(this.tabsEl.querySelectorAll('.hg-tab'));
    }
    return (this.tabsEl.children ?? []).filter((c) => c.tabKey);
  }

  open(tab) {
    if (tab) this.tab = tab;
    this.root?.classList.remove('hidden');
    this.root?.classList.add('open');
    for (const el of this.#tabs()) {
      el.classList.toggle('active', el.tabKey === this.tab);
    }
    this.render();
  }

  close() {
    this.root?.classList.add('hidden');
    this.root?.classList.remove('open');
    this.hooks.onClose?.();
  }

  get isOpen() {
    return !this.root?.classList.contains('hidden');
  }

  // ───────────────────────── 描画 ─────────────────────────

  render() {
    if (!this.root || !this.listEl) return;
    this.#renderHeader();

    const items = CATEGORIES[this.tab].list;
    this.listEl.innerHTML = '';
    // children が配列でない実装（テストスタブ）でも件数を数えられるように
    if (!Array.isArray(this.listEl.children)) this.listEl.children = [];

    for (const item of items) {
      this.listEl.appendChild(this.#card(this.tab, item));
    }
  }

  #renderHeader() {
    const p = this.progress;
    if (this.moneyEl) this.moneyEl.textContent = fmtMoney(p.money);
    if (this.levelEl) this.levelEl.textContent = `Lv ${p.level}`;
    if (this.expBar) this.expBar.style.width = `${p.expRatio * 100}%`;
    if (this.expText) this.expText.textContent = `${p.data.exp} / ${p.expToNext} EXP`;
  }

  /** 1 枚のカードを作る */
  #card(category, item) {
    const p = this.progress;
    const owned = p.isOwned(category, item.id);
    const equipped = p.equipped[category] === item.id;
    const check = p.canUnlock(category, item);

    const card = document.createElement('div');
    card.className = 'hg-card' +
      (equipped ? ' equipped' : '') +
      (owned ? ' owned' : '') +
      (check.ok ? ' buyable' : '') +
      (check.reason === 'level' ? ' locked-level' : '');

    // ── サムネイル（機体は色で、装備はアイコンで表現）
    const thumb = document.createElement('div');
    thumb.className = 'hg-thumb';
    if (category === 'drone') {
      thumb.style.background = `radial-gradient(circle at 50% 40%, #${hex(item.look.accent)}33, #${hex(item.look.body)} 70%)`;
      thumb.innerHTML = `<span class="hg-drone" style="color:#${hex(item.look.accent)}">◈</span>`;
    } else {
      thumb.innerHTML = `<span class="hg-icon">${iconFor(category, item.id)}</span>`;
    }
    card.appendChild(thumb);

    // ── 本文
    const body = document.createElement('div');
    body.className = 'hg-body';

    const title = document.createElement('div');
    title.className = 'hg-title';
    title.innerHTML = `<span class="hg-name">${item.name}</span><span class="hg-jp">${item.jp}</span>`;
    body.appendChild(title);

    const desc = document.createElement('div');
    desc.className = 'hg-desc';
    desc.textContent = item.desc;
    body.appendChild(desc);

    // 機体は「元にした実機」＋性能バー、装備は効果の数値
    if (category === 'drone') {
      if (item.real) {
        const real = document.createElement('div');
        real.className = 'hg-real';
        real.textContent = `実機ベース：${item.real}`;
        body.appendChild(real);
      }
      body.appendChild(barsEl(droneBars(item)));
      const cam = document.createElement('div');
      cam.className = 'hg-cam';
      cam.textContent = cameraLabel(item);
      body.appendChild(cam);
    } else {
      body.appendChild(effectEl(category, item));
    }
    card.appendChild(body);

    // ── フッター（状態 / ボタン）
    const foot = document.createElement('div');
    foot.className = 'hg-foot';

    const state = document.createElement('div');
    state.className = 'hg-state';

    if (equipped) {
      state.innerHTML = `<span class="tag eq">EQUIPPED</span>`;
      foot.appendChild(state);
    } else if (owned) {
      state.innerHTML = `<span class="tag own">OWNED</span>`;
      foot.appendChild(state);
      foot.appendChild(this.#button('装備する', 'equip', () => {
        if (p.equip(category, item.id)) {
          this.hooks.onEquip?.(category, item);
          this.render();
        }
      }));
    } else {
      const reasons = {
        level: `Lv ${item.level} で解放`,
        money: `資金が ${fmtMoney(item.cost - p.money)} 足りません`,
        owned: '',
        '': '',
      };
      state.innerHTML = `
        <span class="tag req ${p.level < item.level ? 'bad' : 'ok'}">Lv ${item.level}</span>
        <span class="tag cost ${p.money < item.cost ? 'bad' : 'ok'}">${fmtMoney(item.cost)}</span>`;
      foot.appendChild(state);

      if (check.ok) {
        foot.appendChild(this.#button('解放する', 'buy', () => this.#tryUnlock(category, item)));
      } else if (check.reason === 'level') {
        // レベルだけ足りない場合は「解放する」を押させず、理由を添える
        const btn = this.#button('LOCKED', 'locked', null);
        btn.disabled = true;
        foot.appendChild(btn);
        const why = document.createElement('div');
        why.className = 'hg-why';
        why.textContent = `Lv ${item.level} が必要`;
        foot.appendChild(why);
      } else {
        const btn = this.#button('ロック', 'locked', null);
        btn.disabled = true;
        foot.appendChild(btn);
        const why = document.createElement('div');
        why.className = 'hg-why';
        why.textContent = reasons[check.reason] ?? '';
        foot.appendChild(why);
      }
    }

    card.appendChild(foot);
    return card;
  }

  #button(label, kind, onClick) {
    const b = document.createElement('button');
    b.className = `hg-btn ${kind}`;
    b.type = 'button';
    b.textContent = label;
    if (onClick) {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
    }
    return b;
  }

  #tryUnlock(category, item) {
    const res = this.progress.unlock(category, item);
    if (res.ok) {
      // 解放したらすぐ装備する（買ったのに装備されていない混乱を避ける）
      this.progress.equip(category, item.id);
      this.hooks.onUnlock?.(category, item);
      this.hooks.onEquip?.(category, item);
      this.hooks.onFeedback?.({ kind: 'ok', text: `${item.name} を解放しました` });
    } else {
      const msg = {
        level: `Lv ${item.level} が必要です`,
        money: '資金が足りません',
        owned: 'すでに所持しています',
      }[res.reason] ?? '解放できません';
      this.hooks.onFeedback?.({ kind: 'bad', text: msg });
    }
    this.render();
  }
}

// ───────────────────────── 小さなヘルパ ─────────────────────────

function fmtMoney(v) {
  return `${Math.max(0, Math.round(v)).toLocaleString('ja-JP')} CR`;
}

function hex(n) {
  return (n & 0xffffff).toString(16).padStart(6, '0');
}

function barsEl(bars) {
  const wrap = document.createElement('div');
  wrap.className = 'hg-bars';
  for (const [label, v] of Object.entries(bars)) {
    const row = document.createElement('div');
    row.className = 'hg-bar-row';
    row.innerHTML = `
      <span class="hg-bar-k">${label}</span>
      <span class="hg-bar"><i style="width:${(v * 100).toFixed(0)}%"></i></span>`;
    wrap.appendChild(row);
  }
  return wrap;
}

function effectEl(category, item) {
  const wrap = document.createElement('div');
  wrap.className = 'hg-effect';
  const mods = item.mods ?? {};
  const rows = [];

  if (category === 'weapon') {
    rows.push(['威力', `×${(mods.damage ?? 1).toFixed(2)}`]);
    rows.push(['連射', mods.cooldown < 1 ? '速い' : mods.cooldown > 1 ? '遅い' : '標準']);
    if (mods.speed) rows.push(['弾速', `×${mods.speed.toFixed(2)}`]);
  } else if (category === 'warhead') {
    rows.push(['威力', `×${(mods.damage ?? 1).toFixed(2)}`]);
    rows.push(['爆風', mods.blast > 0 ? `${mods.blast} m` : 'なし']);
  } else if (category === 'optic') {
    rows.push(['視野', `×${(mods.fovFpv ?? 1).toFixed(2)}`]);
    rows.push(['熱映像', mods.thermalRange > 1 ? '強化' : '標準']);
  }

  for (const [k, v] of rows) {
    const row = document.createElement('div');
    row.className = 'hg-eff-row';
    row.innerHTML = `<span class="hg-eff-k">${k}</span><span class="hg-eff-v">${v}</span>`;
    wrap.appendChild(row);
  }
  return wrap;
}

function iconFor(category, id) {
  const map = {
    weapon: { rocket: '🚀', heavy: '💥', twin: '⋔' },
    warhead: { standard: '◎', frag: '✸', heat: '➤' },
    optic: { color: '◉', zoom: '⊕', wide: '◐' },
  };
  return map[category]?.[id] ?? '▪';
}

/** 定義の一覧（テスト・デバッグ用） */
export const HANGAR_LISTS = { DRONES, WEAPONS, WARHEADS, OPTICS, findItem };
