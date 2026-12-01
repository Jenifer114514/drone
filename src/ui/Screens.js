import { fmtTime } from './Hud.js';

/**
 * Screens — タイトル / ポーズ / 結果画面の制御（設計書 §7）。
 * ポインタロックはユーザー操作起点でしか取得できないため、
 * タイトルの「CLICK TO DEPLOY」がその起点になっている。
 */
export class Screens {
  constructor() {
    this.title = document.getElementById('title');
    this.mapList = document.getElementById('mapList');
    this.selectedMap = 0;
    this.onMapPick = null;
    this.result = document.getElementById('result');
    this.paused = document.getElementById('paused');

    this.startBtn = document.getElementById('startBtn');
    this.retryBtn = document.getElementById('retryBtn');
    this.changeMapBtn = document.getElementById('changeMapBtn');

    this.eyebrow = document.getElementById('resultEyebrow');
    this.rTitle = document.getElementById('resultTitle');
    this.rScore = document.getElementById('rsScore');
    this.rKills = document.getElementById('rsKills');
    this.rTime = document.getElementById('rsTime');
    this.rAcc = document.getElementById('rsAcc');
    this.rThr = document.getElementById('rsThr');
    this.rMap = document.getElementById('rsMap');
    // 進行・報酬（設計書 §13.7）
    this.pfLevel = document.getElementById('pfLevel');
    this.pfExpBar = document.getElementById('pfExpBar');
    this.pfExp = document.getElementById('pfExp');
    this.pfMoney = document.getElementById('pfMoney');
    this.rwMoney = document.getElementById('rwMoney');
    this.rwExp = document.getElementById('rwExp');
    this.rwTotalMoney = document.getElementById('rwTotalMoney');
    this.rwLevel = document.getElementById('rwLevel');
    this.rwLevelUp = document.getElementById('rwLevelUp');
    this.rwFirst = document.getElementById('rwFirst');
    this.reward = document.getElementById('reward');
  }

  /**
   * タイトルを表示し、マップ選択カードを描画する（設計書 §12.4）。
   * @param {number} selected 現在のマップ番号
   * @param {Array} maps マップ定義
   */
  /** タイトルの所持金・レベル表示（設計書 §13.7） */
  updateProfile(progress) {
    if (!progress) return;
    if (this.pfLevel) this.pfLevel.textContent = `Lv ${progress.level}`;
    if (this.pfMoney) this.pfMoney.textContent = `${progress.money.toLocaleString('ja-JP')} CR`;
    if (this.pfExpBar) this.pfExpBar.style.width = `${progress.expRatio * 100}%`;
    if (this.pfExp) this.pfExp.textContent = `${progress.data.exp} / ${progress.expToNext}`;
  }

  showTitle(selected = 0, maps = []) {
    this.title.classList.remove('hidden');
    this.result.classList.add('hidden');
    this.paused.classList.add('hidden');
    if (maps.length) this.renderMapList(maps, selected);
  }

  /**
   * マップ選択カードを生成する。
   * カードはタップで選択 → もう一度タップ（または DEPLOY）で開始。
   * @param {Array} maps
   * @param {number} selected
   */
  renderMapList(maps, selected) {
    if (!this.mapList) return;
    this.mapList.innerHTML = '';
    this.selectedMap = selected;

    maps.forEach((m, i) => {
      const card = document.createElement('button');
      card.className = 'mapcard' + (i === selected ? ' selected' : '');
      card.dataset.index = String(i);
      card.innerHTML = `
        <span class="mc-thumb" data-map="${m.id}"></span>
        <span class="mc-body">
          <span class="mc-name">${m.name}</span>
          <span class="mc-jp">${m.jp}</span>
          <span class="mc-feature">${m.feature}</span>
        </span>
        <span class="mc-meta">
          <span class="mc-diff">${'★'.repeat(m.difficulty)}${'☆'.repeat(3 - m.difficulty)}</span>
          <span class="mc-targets">${m.targets.length} TGT</span>
        </span>`;
      card.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectMap(i);
      });
      this.mapList.appendChild(card);
    });
  }

  /** カードの選択状態を更新する */
  selectMap(i) {
    this.selectedMap = i;
    for (const el of this.mapList.querySelectorAll('.mapcard')) {
      el.classList.toggle('selected', Number(el.dataset.index) === i);
    }
    this.onMapPick?.(i);
  }

  /** 選択中のマップ番号 */
  get mapIndex() {
    return this.selectedMap;
  }

  hideAll() {
    this.title.classList.add('hidden');
    this.result.classList.add('hidden');
    this.paused.classList.add('hidden');
  }

  showPaused(show) {
    this.paused.classList.toggle('hidden', !show);
  }

  /**
   * @param {object} r リザルト
   * @param {boolean} win
   */
  showResult(r, win) {
    this.title.classList.add('hidden');
    this.paused.classList.add('hidden');
    this.result.classList.remove('hidden');
    this.result.classList.toggle('lost', !win);

    this.eyebrow.textContent = win ? 'MISSION ACCOMPLISHED' : 'MISSION FAILED';
    this.rTitle.textContent = win ? 'COMPLETE' : 'DRONE LOST';
    this.rScore.textContent = String(r.score);
    this.rKills.textContent = `${r.kills} / ${r.total}`;
    this.rTime.textContent = fmtTime(r.timeUsed);
    this.rAcc.textContent = `${r.accuracy.toFixed(0)}%`;
    if (this.rThr) this.rThr.textContent = String(r.thermalUses ?? 0);
    if (this.rMap) this.rMap.textContent = r.mapName ?? '—';

    // ── 報酬（設計書 §13.2）
    const rw = r.reward;
    if (this.reward) this.reward.classList.toggle('hidden', !rw);
    if (rw) {
      this.rwMoney.textContent = `+${rw.money.toLocaleString('ja-JP')} CR`;
      this.rwExp.textContent = `+${rw.exp}`;
      this.rwTotalMoney.textContent = `${r.money.toLocaleString('ja-JP')} CR`;
      this.rwLevel.textContent = `Lv ${r.level}`;
      this.rwLevelUp.classList.toggle('hidden', !(rw.levelUps > 0));
      if (rw.levelUps > 0) this.rwLevelUp.textContent = `LEVEL UP!  → Lv ${r.level}`;
      this.rwFirst.classList.toggle('hidden', !rw.firstClear);
    }
  }
}
