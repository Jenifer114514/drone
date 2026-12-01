import * as THREE from 'three';
import { CONFIG } from '../config.js';

/**
 * Hud — DOM ベースの HUD（設計書 §7）。
 *
 * 3D シーンに文字を混ぜず DOM オーバーレイにすることで、
 * 解像度に依存せず常に鮮明な文字になり、レイアウトも CSS で簡単に変えられる。
 * 毎フレームの DOM 書き換えを避けるため、値が変化したときだけ更新する。
 */

const MARKER_SVG = `
<svg viewBox="0 0 34 34" fill="none">
  <path d="M17 3 L27 9 V25 L17 31 L7 25 V9 Z" stroke="currentColor" stroke-width="1.8" />
  <circle cx="17" cy="17" r="3.2" fill="currentColor" />
</svg>`;

const ARROW_SVG = `
<svg viewBox="0 0 34 34" fill="none">
  <path d="M17 6 L27 26 L17 21 L7 26 Z" fill="currentColor" />
</svg>`;

export class Hud {
  constructor() {
    this.root = document.getElementById('hud');
    this.markerLayer = document.getElementById('markers');
    this.hpBar = document.getElementById('hpbar');
    this.hpVal = document.getElementById('hpval');
    this.boostBar = document.getElementById('boostbar');
    this.scoreEl = document.getElementById('score');
    this.targetsEl = document.getElementById('targets');
    this.timeEl = document.getElementById('time');
    this.altEl = document.getElementById('alt');
    this.spdEl = document.getElementById('spd');
    this.viewEl = document.getElementById('view');
    this.acftEl = document.getElementById('acft');
    this.gustEl = document.getElementById('gust');
    this.vignette = document.getElementById('vignette');
    this.announceEl = document.getElementById('announce');
    this.cooldownRing = document.querySelector('.xh-cd');
    this.crosshair = document.getElementById('crosshair');

    this.cache = new Map();
    /** @type {Map<import('../world/Target.js').Target, HTMLElement>} */
    this.markers = new Map();
    this.announceTimer = 0;
    this.vignetteLevel = 0;
    this.thermal = false;
    this.maxHealth = CONFIG.drone.maxHealth;
    this._v = new THREE.Vector3();
  }

  /** 機体ごとに最大耐久が変わる（設計書 §13.6） */
  setMaxHealth(v) {
    this.maxHealth = v || CONFIG.drone.maxHealth;
  }

  /** THR（サーマル）中はマーカーを出さない（設計書 §6.2） */
  setThermal(on) {
    this.thermal = on;
    this.markerLayer.style.opacity = on ? '0' : '1';
    this.markerLayer.style.transition = 'opacity 0.25s ease';
    this.crosshair.classList.toggle('thermal', on);
  }

  onResize() {
    this.cache.delete('w');
  }

  show() {
    this.root.classList.remove('hidden');
  }

  hide() {
    this.root.classList.add('hidden');
  }

  /** 値が変わった時だけ textContent を書く */
  #text(el, key, value) {
    if (this.cache.get(key) === value) return;
    this.cache.set(key, value);
    el.textContent = value;
  }

  /**
   * @param {number} dt
   * @param {object} s 状態
   */
  update(dt, s) {
    const { drone, camera, targets, score, remaining, timeLeft, cooldownRatio, fpv } = s;

    // ── 耐久
    const hpPct = Math.max(0, drone.health / this.maxHealth);
    this.hpBar.style.width = `${hpPct * 100}%`;
    this.hpBar.className = hpPct < 0.35 ? 'low' : '';
    this.#text(this.hpVal, 'hp', String(Math.ceil(drone.health)));
    // 低耐久で点滅
    if (hpPct < 0.3) {
      this.hpBar.style.opacity = 0.55 + 0.45 * Math.sin(performance.now() * 0.012);
    } else {
      this.hpBar.style.opacity = 1;
    }

    // ── ブースト（簡易：速度比率で表現）
    const spd = drone.speed;
    const maxSpd = (drone.stats?.maxSpeed ?? CONFIG.drone.maxSpeed) * (drone.stats?.boostMultiplier ?? CONFIG.drone.boostMultiplier);
    const boostPct = Math.min(1, spd / maxSpd);
    this.boostBar.style.width = `${boostPct * 100}%`;
    this.boostBar.className = drone.boosting ? 'warn' : '';

    // ── ミッション
    this.#text(this.scoreEl, 'score', String(score));
    this.#text(this.targetsEl, 'targets', String(remaining));
    this.#text(this.timeEl, 'time', fmtTime(timeLeft));
    this.timeEl.style.color = timeLeft < 20 ? CONFIG.ui.danger : '';

    // ── 飛行情報
    this.#text(this.altEl, 'alt', `${drone.position.y.toFixed(0)} m`);
    this.#text(this.spdEl, 'spd', `${(spd * 3.6).toFixed(0)} km/h`);
    this.#text(this.viewEl, 'view', fpv ? 'FPV' : 'CHASE');
    if (s.droneName) this.#text(this.acftEl, 'acft', s.droneName);

    // 突風インジケータ（実機の「風に流される」感を可視化：設計書 §14.2）
    if (this.gustEl) {
      const g = s.gust ?? 0;
      const bars = g > 0.66 ? '▮▮▮' : g > 0.33 ? '▮▮▯' : g > 0.1 ? '▮▯▯' : '▯▯▯';
      this.#text(this.gustEl, 'gust', bars);
      this.gustEl.style.color = g > 0.66 ? CONFIG.ui.danger : g > 0.33 ? CONFIG.ui.warn : '';
    }

    // ── クールダウンリング（発射可能になるまで円弧が戻る）
    this.cooldownRing.style.strokeDashoffset = String(213.6 * cooldownRatio);

    // ── クロスヘアの色（射程内に目標があれば赤）
    this.crosshair.style.color = s.locked ? CONFIG.ui.danger : '';

    // ── マーカー
    this.#updateMarkers(camera, targets, drone);

    // ── ビネット減衰
    if (this.vignetteLevel > 0) {
      this.vignetteLevel = Math.max(0, this.vignetteLevel - dt * 2.6);
      this.vignette.style.opacity = String(Math.min(1, this.vignetteLevel));
    }

    // ── アナウンス
    if (this.announceTimer > 0) {
      this.announceTimer -= dt;
      if (this.announceTimer <= 0) this.announceEl.classList.remove('show');
    }
  }

  /**
   * 目標マーカーを画面座標に投影して配置する。
   * 画面外は端に矢印でクランプ（設計書 §7）。
   */
  #updateMarkers(camera, targets, drone) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const halfW = w / 2;
    const halfH = h / 2;
    const margin = 34;

    for (const t of targets) {
      let el = this.markers.get(t);
      if (!t.alive) {
        if (el) el.style.display = 'none';
        continue;
      }
      if (!el) {
        el = document.createElement('div');
        el.className = 'marker';
        el.innerHTML = MARKER_SVG;
        el.innerHTML += `
          <span class="m-label">${t.label}</span>
          <span class="m-dist"></span>`;
        this.markerLayer.appendChild(el);
        this.markers.set(t, el);
        this.cache.set(`dist:${t.id}`, null);
      }

      const p = this._v.set(t.position.x, t.position.y + t.radius, t.position.z);
      const dist = drone.position.distanceTo(p);

      // 視錐台の内外（NDC に投影して判定）
      p.project(camera);
      const behind = p.z > 1;
      let x = p.x * halfW;
      let y = -p.y * halfH;

      const offscreen = behind || Math.abs(x) > halfW - margin || Math.abs(y) > halfH - margin;

      if (offscreen) {
        // 画面端へクランプする。後方にある場合は下側へ逃がす（見失わないように）
        let dx = x;
        let dy = y;
        if (behind) {
          dx = -x;
          dy = halfH * 0.9;
        }
        const len = Math.hypot(dx, dy) || 1;
        const maxX = halfW - margin;
        const maxY = halfH - margin;
        // 方向ベクトルを矩形の内側に収める
        const k = Math.min(maxX / Math.max(1e-3, Math.abs(dx)), maxY / Math.max(1e-3, Math.abs(dy)));
        const cx = THREE.MathUtils.clamp(dx * k, -maxX, maxX);
        const cy = THREE.MathUtils.clamp(dy * k, -maxY, maxY);
        if (!el.classList.contains('offscreen')) {
          el.classList.add('offscreen');
          el.innerHTML = ARROW_SVG;
        }
        el.style.left = `${cx + halfW}px`;
        el.style.top = `${cy + halfH}px`;
        el.style.opacity = '0.85';
        // 矢印の向き（画面中心から外側へ）
        el.style.transform = `translate(-50%, -50%) rotate(${Math.atan2(cx, -cy)}rad)`;
        void len;
      } else {
        if (el.classList.contains('offscreen')) {
          el.classList.remove('offscreen');
          el.innerHTML = MARKER_SVG + `<span class="m-label">${t.label}</span><span class="m-dist"></span>`;
        }
        el.style.left = `${x + halfW}px`;
        el.style.top = `${y + halfH}px`;
        // 距離に応じて縮小（遠い目標は小さく）
        const sc = THREE.MathUtils.clamp(1.25 - dist / 900, 0.55, 1.15);
        el.style.transform = `translate(-50%, -50%) scale(${sc})`;
        el.style.opacity = String(THREE.MathUtils.clamp(1.4 - dist / 1100, 0.35, 1));
        const dEl = el.querySelector('.m-dist');
        if (dEl) {
          const dv = `${dist.toFixed(0)}m`;
          if (this.cache.get(`dist:${t.id}`) !== dv) {
            this.cache.set(`dist:${t.id}`, dv);
            dEl.textContent = dv;
          }
        }
      }

      // 射程内なら赤（塗りつぶし）。危険な目標（対空砲・戦車）は常に警告色。
      const inRange = dist < 210;
      if (el.classList.contains('in-range') !== inRange) {
        el.classList.toggle('in-range', inRange);
      }
      const hostile = t.type === 'AA' || t.type === 'TANK';
      if (el.classList.contains('hostile') !== hostile) {
        el.classList.toggle('hostile', hostile);
      }
    }
  }

  /** 中央下のメッセージ */
  announce(text, kind = '', duration = 1.6) {
    this.announceEl.textContent = text;
    this.announceEl.className = `show ${kind}`;
    this.announceTimer = duration;
  }

  /** 被弾演出 */
  flashDamage(amount) {
    this.vignetteLevel = Math.min(1, this.vignetteLevel + 0.55 + amount * 0.02);
    this.vignette.style.opacity = String(this.vignetteLevel);
  }

  reset(targets) {
    for (const el of this.markers.values()) el.remove();
    this.markers.clear();
    this.cache.clear();
    this.vignetteLevel = 0;
    this.vignette.style.opacity = '0';
    this.announceTimer = 0;
    this.announceEl.classList.remove('show');
    // 再登録（マーカーは次フレームで作り直される）
    void targets;
  }
}

/** 秒 → m:ss */
export function fmtTime(sec) {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
