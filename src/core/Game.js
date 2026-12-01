import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Assets } from './Assets.js';
import { TouchInput } from './TouchInput.js';
import { Audio } from './Audio.js';
import { World } from '../world/World.js';
import { MAPS } from '../world/Maps.js';
import { Progress } from '../progression/Progress.js';
import { resolveLoadout } from '../progression/Loadout.js';
import { Target } from '../world/Target.js';
import { Drone } from '../entities/Drone.js';
import { RocketPool, BulletPool } from '../entities/Rocket.js';
import { Effects } from '../entities/Effects.js';
import { CameraRig } from '../camera/CameraRig.js';
import { ThermalPass } from '../camera/ThermalPass.js';
import { PostFX } from '../camera/PostFX.js';
import { TouchUI } from '../ui/TouchUI.js';
import { Hud } from '../ui/Hud.js';
import { Screens } from '../ui/Screens.js';
import { Hangar } from '../ui/Hangar.js';

/**
 * Game — 状態機械（design §2, §7）とメインループ。
 *
 *    title ──tap──▶ playing ──全滅──▶ won
 *                     │  └──撃墜/時間切れ──▶ lost
 *                     └──❙❙──▶ paused（タップで再開）
 *    won / lost ──RETRY──▶ playing
 *
 * すべてのサブシステムはこのクラスが所有し、明示的に update 順序を決める。
 * （Three.js の自動更新に頼らないことで、当たり判定と描画の順序を保証する）
 */
export class Game {
  /** @param {HTMLElement} container */
  constructor(container) {
    this.container = container;
    this.state = 'title';

    // ── レンダラ
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    // モバイル向け：ピクセル比を 2 で上限（設計書 §8）
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    // トーンマップと色空間は PostFX が管理する（2 パス合成のため）
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      CONFIG.camera.fovChase,
      window.innerWidth / window.innerHeight,
      CONFIG.camera.near,
      CONFIG.camera.far,
    );

    // ── 進行データ（localStorage）と実効ロードアウト
    this.progress = new Progress();
    this.loadout = resolveLoadout(this.progress.equipped);

    // ── サブシステム
    this.assets = new Assets();
    this.world = new World(this.scene, this.assets);
    this.drone = new Drone(this.assets, this.loadout);
    this.scene.add(this.drone.object);
    this.effects = new Effects(this.scene, 1400);
    this.rockets = new RocketPool(this.scene, this.assets, this.loadout.weaponStats);
    this.bullets = new BulletPool(this.scene, this.assets);
    this.rig = new CameraRig(this.camera, this.world, this.loadout.camera);

    // ── カメラ 2 種（NOR / THR）と合成
    this.postfx = new PostFX(this.renderer);
    this.thermal = new ThermalPass(this.renderer);
    this.thermal.registerStatic(this.world);
    this.postfx.applyRendererState(this.renderer);

    // ── 入力（タッチ専用）
    this.input = new TouchInput(container);
    this.touchUI = new TouchUI(this.input);
    this.audio = new Audio();
    this.hud = new Hud();
    this.screens = new Screens();

    // ── ハンガー（機体・装備の解放）
    this.hangar = new Hangar(this.progress, {
      onUnlock: () => this.audio.purchase(),
      onEquip: () => {
        this.applyLoadout();
        this.audio.hit();
      },
      onFeedback: (fb) => {
        this.#toast(fb.text, fb.kind);
        if (fb.kind === 'bad') this.audio.denied();
      },
      onClose: () => {
        if (this.state === 'title') this.#refreshTitleProfile();
      },
    });

    this.#resizePost();

    /** @type {Target[]} */
    this.targets = [];
    this.score = 0;
    this.kills = 0;
    this.thermalUses = 0;
    this.timeLeft = CONFIG.game.timeLimit;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.cooldown = 0;
    this.locked = false;
    this.hitStop = 0;

    this.clock = new THREE.Clock();
    this.raf = 0;

    this.mapIndex = 0;

    this.#wireEvents();
    this.#buildTargets();

    // タイトル画面の背景として街を回しておく（被写体があると世界観が伝わる）
    this.titleSpin = 0;
    this.screens.showTitle(0, MAPS);
    this.screens.onMapPick = (i) => this.previewMap(i);
    this.hud.setMaxHealth(this.loadout.droneStats.maxHealth);
    this.#refreshTitleProfile();

    window.addEventListener('resize', this.#onResize);
    this.#loop();
  }

  // ───────────────────────── セットアップ ─────────────────────────

  /**
   * 装備を変更して、ゲーム内の実効ステータスへ反映する（設計書 §13.6）。
   * ドローンとロケットはモデル・プールを作り直す（色や弾数のため）。
   */
  applyLoadout() {
    this.loadout = resolveLoadout(this.progress.equipped);

    // ── ドローン：色・スケールが変わるので作り直す
    const oldDrone = this.drone;
    const pos = oldDrone?.position.clone();
    const health = oldDrone?.health;
    const yaw = oldDrone?.yaw ?? 0;
    const pitch = oldDrone?.pitch ?? -0.12;

    if (oldDrone) this.scene.remove(oldDrone.object);
    this.drone = new Drone(this.assets, this.loadout);
    if (pos) this.drone.position.copy(pos);
    this.drone.yaw = yaw;
    this.drone.pitch = pitch;
    this.drone.updateForward();
    this.drone.health = Math.min(health ?? this.loadout.droneStats.maxHealth, this.loadout.droneStats.maxHealth);
    this.drone.object.position.copy(this.drone.position);
    this.scene.add(this.drone.object);

    // ── ロケット：弾数（プール）が変わるので作り直す
    this.rockets.dispose();
    this.rockets = new RocketPool(this.scene, this.assets, this.loadout.weaponStats);

    // ── カメラ：光学で FOV が変わる
    this.rig.setCameraConfig(this.loadout.camera);

    // ── HUD の最大耐久の基準も変わる
    this.hud.setMaxHealth(this.loadout.droneStats.maxHealth);

    return this.loadout;
  }

  /**
   * マップを切り替える（設計書 §12.3）。
   * 世界を作り直し、熱マスク・目標・ドローン位置をすべて再構築する。
   * @param {number|string} idOrIndex
   */
  loadMap(idOrIndex) {
    this.world.load(idOrIndex);
    this.mapIndex = this.world.mapIndex;

    // サーマルの静的な熱マスクを新しい地形で作り直す
    this.thermal.clearStatic();
    this.thermal.registerStatic(this.world);

    // 目標を作り直す
    this.#buildTargets();

    // スポーン位置をマップに合わせて調整（森は木に埋もれないよう高めに）
    const spawn = CONFIG.drone.spawn;
    this.drone.position.set(spawn.x, this.world.map.id === 'forest' ? 96 : spawn.y, spawn.z);
    this.drone.velocity.set(0, 0, 0);
    this.drone.yaw = Math.atan2(spawn.x, spawn.z);
    this.drone.updateForward();
    this.rig.reset();
    this.rig.update(1 / 60, this.drone);

    return this.world.map;
  }

  /** 現在のマップ定義 */
  get map() {
    return this.world.map;
  }

  #buildTargets() {
    for (const t of this.targets) {
      this.scene.remove(t.object);
    }
    // サーマル側の熱源も破棄（再スタートでリークしないように）
    this.thermal.clearTargets();
    // マップごとの目標をすべて使う（config の上限は安全弁として残す）
    const spawns = this.world.targetSpawns.slice(0, Math.max(CONFIG.game.maxTargets, this.world.targetSpawns.length));
    this.targets = spawns.map((s) => {
      const t = new Target(s.type, s.x, s.z, this.assets);
      this.scene.add(t.object);
      // 民家の煙突から煙を出す（演出のフック）
      if (t.type === 'HOUSE') t.smokeOut = (p) => this.effects.smokeEmber(p);
      return t;
    });

    // サーマルパスに熱源として登録
    for (const t of this.targets) this.thermal.registerTarget(t);
    this.totalTargets = this.targets.length;
  }

  #wireEvents() {
    this.input.on('toggleView', () => {
      if (this.state !== 'playing') return;
      const next = !this.rig.isFpv;
      this.rig.setMode(next);
      this.touchUI.setViewMode(next);
      this.audio.hit();
      this.hud.announce(next ? 'FPV CAMERA' : 'CHASE CAMERA', '', 0.9);
    });

    this.input.on('toggleCamera', () => {
      if (this.state !== 'playing') return;
      const next = !this.postfx.isThermal;
      this.postfx.setThermal(next);
      this.touchUI.setCameraMode(next);
      this.thermal.enabled = next;
      if (next) this.thermalUses++;
      // THR 中は目標マーカーを出さない（設計書 §6.2）
      this.hud.setThermal(next);
      this.audio.cameraSwitch(next);
      this.hud.announce(next ? 'THERMAL IMAGING  ON' : 'COLOR IMAGING  ON', '', 1.1);
    });

    this.input.on('pause', () => {
      if (this.state === 'playing') this.pause();
      else if (this.state === 'paused') this.resume();
    });

    this.input.on('restart', () => {
      if (this.state === 'won' || this.state === 'lost') this.restart();
      else if (this.state === 'title') this.start();
    });

    this.input.on('fire', () => {
      // 実際の発射は update 内でクールダウンを見て行う（入力の取りこぼしを防ぐ）
      this.fireRequested = true;
    });

    // ── タイトル：マップ選択 → そのマップで開始
    // ── ハンガー
    document.getElementById('hangarBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openHangar();
    });
    document.getElementById('resultHangarBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openHangar();
    });

    this.screens.startBtn.addEventListener('click', () => this.start(this.screens.mapIndex));
    this.screens.retryBtn.addEventListener('click', () => this.restart());
    this.screens.changeMapBtn?.addEventListener('click', () => this.toTitle());
    document.getElementById('pauseMapBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toTitle();
    });

    // ポーズ画面の「MAP」ボタン以外のタップで再開
    this.screens.paused.addEventListener('click', (e) => {
      if (e.target.closest?.('#pauseMapBtn')) return; // ボタンは別処理
      this.resume();
    });
  }

  /** マップ選択（タイトル）へ戻る */
  toTitle() {
    this.state = 'title';
    this.input.enabled = false;
    this.input.reset();
    this.touchUI.hide();
    this.hud.hide();
    this.screens.showTitle(this.world.mapIndex, MAPS);
    this.#refreshTitleProfile();
    this.drone.reset();
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.screens.showPaused(true);
    this.input.enabled = false;
    this.input.reset();
  }

  #resizePost() {
    const w = Math.floor(window.innerWidth * this.pixelRatio);
    const h = Math.floor(window.innerHeight * this.pixelRatio);
    this.postfx.resize(w, h);
    this.thermal.resize(w, h);
  }

  #onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.#resizePost();
    // 縦横比が変わったらレイアウトも追従
    this.hud.onResize?.();
    this.portraitHint = h > w;
    this.touchUI.root.classList.toggle('portrait', this.portraitHint);
  };

  // ───────────────────────── 状態遷移 ─────────────────────────
  /**
   * ミッション開始。
   * @param {number|string} [mapIdOrIndex] マップ指定（省略時は現在のマップ）
   */
  start(mapIdOrIndex) {
    // AudioContext はユーザー操作（タップ）の起点で生成する（モバイルの自動再生ポリシー）
    this.audio.init();
    this.hangar.close();
    // ハンガーで装備を変えた可能性があるので、開始時に必ず反映する
    this.applyLoadout();
    if (mapIdOrIndex !== undefined) this.loadMap(mapIdOrIndex);
    this.#resetRun();
    this.screens.hideAll();
    this.hud.show();
    this.touchUI.show();
    this.hud.announce(`${this.world.map.name}  ·  ${this.world.map.jp}`, 'good', 2.4);
    this.state = 'playing';
    this.input.enabled = true;
  }

  resume() {
    this.screens.showPaused(false);
    this.state = 'playing';
    this.input.enabled = true;
    this.input.reset();
  }

  restart() {
    this.applyLoadout();
    this.#resetRun();
    this.screens.hideAll();
    this.hud.show();
    this.touchUI.show();
    this.state = 'playing';
    this.input.enabled = true;
    this.audio.init();
    this.hud.announce(`${this.world.map.name}  ·  REDEPLOYED`, 'good', 1.6);
  }

  #resetRun() {
    this.score = 0;
    this.kills = 0;
    this.thermalUses = 0;
    this.timeLeft = CONFIG.game.timeLimit;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.cooldown = 0;
    this.hitStop = 0;

    this.#buildTargets();
    this.drone.reset();
    // マップに応じたスポーン高度（森は木の上から始める）
    if (this.world.map.id === 'forest') this.drone.position.y = 96;
    this.rockets.reset();
    this.bullets.reset();
    this.effects.reset();
    this.rig.reset();
    this.postfx.reset();
    this.thermal.enabled = false;
    this.touchUI.setCameraMode(false);
    this.touchUI.setViewMode(false);
    this.hud.setThermal(false);
    this.hud.setMaxHealth(this.loadout.droneStats.maxHealth);
    this.hud.reset(this.targets);

    // 初期位置と向き：マップ中心を向いてスポーン
    this.drone.yaw = Math.atan2(this.drone.position.x, this.drone.position.z);
    this.drone.pitch = -0.12;
    this.drone.updateForward();
    this.rig.reset();
    this.rig.update(1 / 60, this.drone);
  }

  #win() {
    this.state = 'won';
    this.input.enabled = false;
    this.touchUI.hide();
    this.hud.hide();
    this.audio.destroyed();
    const r = this.#result();
    r.reward = this.#grantReward(r, true);
    this.screens.showResult(r, true);
    this.audio.levelUp?.(r.reward.levelUps > 0);
  }

  #lose() {
    this.state = 'lost';
    this.input.enabled = false;
    this.touchUI.hide();
    this.hud.hide();
    const r = this.#result();
    r.reward = this.#grantReward(r, false);
    this.screens.showResult(r, false);
    this.audio.levelUp?.(r.reward.levelUps > 0);
  }

  /**
   * 報酬を進行データに反映する（設計書 §13.2）。
   * @returns {{money:number, exp:number, levelUps:number, firstClear:boolean}}
   */
  #grantReward(result, win) {
    const map = this.world.map;
    const targetScore = this.targets.reduce((a, t) => a + (t.alive ? 0 : t.score), 0);
    return this.progress.applyResult({
      win,
      mapIndex: this.world.mapIndex,
      difficulty: map.difficulty,
      targetScore,
      kills: this.kills,
      timeLeft: win ? Math.max(0, this.timeLeft) : 0,
    });
  }

  #result() {
    const used = CONFIG.game.timeLimit - Math.max(0, this.timeLeft);
    return {
      score: this.score,
      kills: this.kills,
      total: this.totalTargets,
      timeUsed: used,
      accuracy: this.shotsFired > 0 ? (this.shotsHit / this.shotsFired) * 100 : 0,
      thermalUses: this.thermalUses,
      mapName: `${this.world.map.name}`,
      level: this.progress.level,
      money: this.progress.money,
    };
  }

  // ───────────────────────── メインループ ─────────────────────────
  #loop = () => {
    this.raf = requestAnimationFrame(this.#loop);
    // タブ復帰時に巨大な dt が来るのを防ぐ（最大 1/20 秒）
    const dt = Math.min(this.clock.getDelta(), 0.05);

    if (this.state === 'playing') {
      this.#update(dt);
    } else if (this.state === 'title') {
      this.#updateTitle(dt);
    } else if (this.state === 'paused') {
      // ポーズ中もカメラは静止、HUD はそのまま
      this.rig.update(dt * 0.2, this.drone);
    } else {
      // 勝敗画面：残骸の煙だけ進める
      this.effects.update(dt);
      this.drone.update(dt, this.input);
      this.rig.update(dt, this.drone);
    }

    // サーマル熱源の明滅（見た目のために常に進める）
    this.thermal.update(performance.now() * 0.001);

    // NOR / THR のマルチパス合成
    this.postfx.render(dt, this.scene, this.camera, this.thermal);
  };

  /** タイトルの所持金・レベル表示を更新する */
  #refreshTitleProfile() {
    this.screens.updateProfile(this.progress);
  }

  /** 画面下のトースト（解放・失敗の通知） */
  #toast(text, kind = 'ok', ms = 1800) {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.className = `toast show ${kind}`;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      el.className = 'toast';
    }, ms);
  }

  /** ハンガーを開く（タイトル・リザルトから） */
  openHangar() {
    this.audio.init();
    this.audio.hit();
    this.hangar.open();
  }

  /** タイトルで選んだマップを背景に反映する */
  previewMap(index) {
    if (index === this.world.mapIndex) return;
    this.loadMap(index);
    this.titleSpin = 0;
  }

  #updateTitle(dt) {
    // タイトル用のゆっくりしたシネマティック（マップごとに寄り方を変える）
    this.titleSpin += dt * 0.055;
    const map = this.world.map;
    const forest = map.id === 'forest';
    const r = forest ? 150 : 210;
    const h = forest ? 70 : 108;
    const t = this.titleSpin;
    this.camera.position.set(Math.cos(t) * r, h + Math.sin(t * 0.7) * 16, Math.sin(t) * r);
    this.camera.lookAt(0, forest ? 26 : 18, 0);
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
    this.postfx.setFeedQuality(1, false);
    this.effects.update(dt);
    for (const tg of this.targets) {
      tg.update(dt, this.drone.position, this.drone.velocity, false, () => {});
    }
  }

  #update(dt) {
    // ヒットストップ（目標破壊時に一瞬だけ時間を止めて手応えを出す）
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      dt *= 0.18;
    }

    // ── 時間
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.#lose();
      return;
    }

    // ── 入力 → 機体
    this.drone.update(dt, this.input);

    // ── 射撃
    this.cooldown = Math.max(0, this.cooldown - dt);
    const wantsFire = this.input.firing || this.fireRequested;
    this.fireRequested = false;
    if (wantsFire && this.cooldown <= 0 && this.drone.alive) {
      this.#fireRocket();
      this.cooldown = this.loadout.weaponStats.fireCooldown;
    }

    // ── ロケット
    this.rockets.update(dt, (pos, prev) => this.#rocketImpact(pos, prev), this.effects);

    // ── 敵弾
    const bulletHit = this.bullets.update(dt, this.drone.position, CONFIG.drone.radius, this.effects);
    if (bulletHit && this.drone.alive) {
      this.#droneDamaged(CONFIG.targets.aa.bulletDamage);
    }

    // ── 目標
    const lockedTarget = this.#findLockedTarget();
    this.locked = lockedTarget !== null;
    for (const t of this.targets) {
      t.update(
        dt,
        this.drone.position,
        this.drone.velocity,
        this.drone.alive,
        (muzzle, droneVel) => {
          this.bullets.fire(muzzle, this.drone.position, droneVel);
          this.audio.aafire(muzzle.distanceTo(this.drone.position));
        },
      );
    }

    // ── エフェクト
    this.effects.update(dt);

    // ── カメラ（光学・搭載カメラの画質を反映：設計書 §14.3）
    this.rig.update(dt, this.drone);
    this.postfx.setFeedQuality(this.loadout.camera.quality ?? 1, this.rig.isFpv);

    // ── HUD
    const aliveCount = this.targets.filter((t) => t.alive).length;
    this.hud.update(dt, {
      drone: this.drone,
      camera: this.camera,
      targets: this.targets,
      score: this.score,
      remaining: aliveCount,
      timeLeft: this.timeLeft,
      cooldownRatio: this.cooldown / this.loadout.weaponStats.fireCooldown,
      fpv: this.rig.isFpv,
      locked: this.locked,
      droneName: this.loadout.drone.name,
      gust: this.drone.gustIntensity,
      maxHealth: this.loadout.droneStats.maxHealth,
    });

    // ── 撃墜判定
    if (!this.drone.alive) {
      this.#lose();
      return;
    }
    // ── 勝利判定
    if (aliveCount === 0) {
      this.score += Math.round(this.timeLeft) * 20; // タイムボーナス
      this.#win();
    }
  }

  // ───────────────────────── 戦闘 ─────────────────────────
  #fireRocket() {
    const origin = this.drone.muzzleWorld(new THREE.Vector3());
    const dir = this.drone.forward;
    this.rockets.fire(origin, dir, this.drone.velocity);
    this.shotsFired++;
    this.cooldown = this.loadout.weaponStats.fireCooldown;

    // 反動（わずかに後ろへ）
    this.drone.velocity.addScaledVector(dir, -1.6);
    this.rig.addShake(0.28);
    this.audio.launch();
    this.effects.hit(origin, 0.25);
  }

  /**
   * ロケットの命中判定（設計書 §5.1：線分 vs 球でトンネリング防止）
   * @returns {'hit'|'none'}
   */
  #rocketImpact(pos, prev) {
    const w = this.loadout.weaponStats;
    let anyHit = false;

    // 直撃した目標
    for (const t of this.targets) {
      if (!t.alive) continue;
      if (t.segmentHit(prev, pos, 0.6)) {
        this.shotsHit++;
        this.#damageTarget(t, w.damage, pos);
        anyHit = true;
        break;
      }
    }

    // 爆風（榴弾）：直撃地点から blastRadius 内の目標にもダメージ（設計書 §13.4）
    if (anyHit && w.blastRadius > 0) {
      for (const t of this.targets) {
        if (!t.alive) continue;
        const d = t.position.distanceTo(pos);
        if (d < w.blastRadius + t.radius) {
          // 距離減衰（中心ほど強い）
          const falloff = 1 - Math.min(1, d / (w.blastRadius + t.radius));
          const dmg = Math.max(1, Math.round(w.damage * (0.4 + falloff * 0.6)));
          this.#damageTarget(t, dmg, t.position.clone().setY(3));
        }
      }
      this.effects.explosion(_blastVec.copy(pos), 1.4);
      this.audio.explosion(1.1);
    }

    return anyHit ? 'hit' : 'none';
  }

  /** 目標にダメージを与え、破壊時の処理をまとめる */
  #damageTarget(t, amount, hitPos) {
    const res = t.damage(amount);
    this.effects.hit(hitPos, 0.9);
    this.audio.hit();
    if (res === 'destroyed') {
      this.#onTargetDestroyed(t);
    } else {
      this.rig.addShake(0.35);
    }
  }

  #onTargetDestroyed(t) {
    const p = new THREE.Vector3(t.position.x, 3, t.position.z);
    // 目標の「重さ」で爆発の規模を変える（手応えの差別化）
    const scale =
      t.type === 'SUPPLY' ? 2.8 :
      t.type === 'TANK' ? 2.6 :
      t.type === 'HOUSE' ? 2.1 :
      t.type === 'TRENCH' ? 1.5 : 2.2;

    this.effects.bigExplosion(p, scale);
    this.audio.explosion(Math.min(2, scale * 0.7));
    this.rig.addShake(scale * 0.55);
    this.hitStop = 0.09;

    if (t.type === 'TANK' || t.type === 'AA') this.hitStop = 0.14;
    this.score += t.score;
    this.kills++;
    // サーマルでは残骸が冷えて見えるように
    this.thermal.coolDown(t.object);

    if (t.type === 'SUPPLY') {
      this.drone.heal(CONFIG.targets.supplyHeal);
      this.audio.pickup();
      this.hud.announce(`SUPPLY DESTROYED  +${t.score}  ·  HULL +${CONFIG.targets.supplyHeal}`, 'good', 1.8);
    } else {
      this.hud.announce(`${t.label} DESTROYED  +${t.score}`, 'good', 1.5);
    }

    // 地面の火災（鎮火しない残り火）
    this.#groundFire(t.position);
  }

  #groundFire(position) {
    // 一定時間、煙と炎を出し続ける簡易表現（数回に分けて放出）
    let n = 0;
    const spawn = () => {
      if (n++ > 14) return;
      const p = new THREE.Vector3(position.x + (Math.random() - 0.5) * 8, 1.2, position.z + (Math.random() - 0.5) * 8);
      this.effects.explosion(p, 0.32);
      setTimeout(spawn, 220 + Math.random() * 220);
    };
    spawn();
  }

  #droneDamaged(amount) {
    const applied = this.drone.damage(amount);
    if (!applied) return;
    this.audio.damage();
    this.hud.flashDamage(amount);
    this.postfx.damage(amount);
    this.rig.addShake(0.9);
    if (!this.drone.alive) {
      this.effects.explosion(this.drone.position.clone(), 2.4);
      this.audio.explosion(2);
    }
  }

  /**
   * 画面中央に近い目標（ロックオン表示用）
   * @returns {Target|null}
   */
  #findLockedTarget() {
    const camDir = _tmpDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    let best = null;
    let bestDot = 0.985;
    for (const t of this.targets) {
      if (!t.alive) continue;
      const to = _tmpV
        .set(t.position.x, t.position.y + t.radius * 0.8, t.position.z)
        .sub(this.camera.position);
      const dist = to.length();
      if (dist > 420) continue;
      to.divideScalar(dist);
      const dot = to.dot(camDir);
      if (dot > bestDot) {
        bestDot = dot;
        best = t;
      }
    }
    return best;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.#onResize);
    this.input.dispose();
    this.renderer.dispose();
    this.assets.dispose();
  }
}

const _tmpDir = new THREE.Vector3();
const _blastVec = new THREE.Vector3();
const _tmpV = new THREE.Vector3();
