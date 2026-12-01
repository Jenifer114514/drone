import { fmtTime } from './Hud.js';

/**
 * Screens — タイトル / ポーズ / 結果画面の制御（設計書 §7）。
 * ポインタロックはユーザー操作起点でしか取得できないため、
 * タイトルの「CLICK TO DEPLOY」がその起点になっている。
 */
export class Screens {
  constructor() {
    this.title = document.getElementById('title');
    this.result = document.getElementById('result');
    this.paused = document.getElementById('paused');

    this.startBtn = document.getElementById('startBtn');
    this.retryBtn = document.getElementById('retryBtn');

    this.eyebrow = document.getElementById('resultEyebrow');
    this.rTitle = document.getElementById('resultTitle');
    this.rScore = document.getElementById('rsScore');
    this.rKills = document.getElementById('rsKills');
    this.rTime = document.getElementById('rsTime');
    this.rAcc = document.getElementById('rsAcc');
    this.rThr = document.getElementById('rsThr');
  }

  showTitle() {
    this.title.classList.remove('hidden');
    this.result.classList.add('hidden');
    this.paused.classList.add('hidden');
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
  }
}
