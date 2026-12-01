import * as THREE from 'three';
import { CONFIG } from '../config.js';

/**
 * Target — 破壊可能な地上目標（設計書 §5.2）。
 *
 * 3 種類を 1 クラスで扱い、モデルだけ差し替える。
 * 対空砲（AA）は射程内のドローンに予測射撃する。
 */
export class Target {
  /** 砲口フラッシュ用（AA のみ生成） */
  #flashLight = null;
  #flashT = 0;

  /**
   * @param {'RADAR'|'AA'|'SUPPLY'} type
   * @param {number} x @param {number} z
   * @param {import('../core/Assets.js').Assets} assets
   */
  constructor(type, x, z, assets) {
    const cfg = CONFIG.targets[type];
    this.id = Target.nextId++;
    this.type = type;
    this.label = cfg.label;
    this.maxHp = cfg.hp;
    this.hp = cfg.hp;
    this.radius = cfg.radius;
    this.score = cfg.score;
    this.color = cfg.color;
    // サーマル用の熱色（熱い＝白っぽく、冷たい＝暗い赤紫）
    this.heatColor = new THREE.Color(cfg.color).lerp(new THREE.Color(0xffffff), 0.45);
    this.alive = true;
    this.hitFlash = 0;
    this.fireTimer = Math.random() * CONFIG.targets.aa.fireInterval * 0.6;
    this.assets = assets;

    this.position = new THREE.Vector3(x, 0, z);
    this.object = new THREE.Group();
    this.object.position.copy(this.position);

    // 地面の土台
    const padMat = assets.material('targetPad', () =>
      new THREE.MeshStandardMaterial({ color: 0x2a3138, roughness: 0.9, metalness: 0.15 }),
    );
    const pad = new THREE.Mesh(assets.geometry('targetPadGeo', () => new THREE.CylinderGeometry(cfg.radius * 0.86, cfg.radius * 0.94, 1.4, 24)), padMat);
    pad.position.y = 0.7;
    this.object.add(pad);

    this.parts = [];
    if (type === 'RADAR') this.#buildRadar();
    else if (type === 'AA') this.#buildAA();
    else if (type === 'TRENCH') this.#buildTrench();
    else if (type === 'HOUSE') this.#buildHouse();
    else if (type === 'TANK') this.#buildTank();
    else this.#buildSupply();

    // HP リング（破壊可能距離で光る。HUD と二重だが 3D 上で分かりやすい）
    this.hpRing = new THREE.Mesh(
      assets.geometry('hpRing', () => new THREE.RingGeometry(cfg.radius * 1.05, cfg.radius * 1.18, 40)),
      assets.material(`hpRing:${type}`, () =>
        new THREE.MeshBasicMaterial({
          color: cfg.color,
          transparent: true,
          opacity: 0.0,
          side: THREE.DoubleSide,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
    );
    this.hpRing.rotation.x = -Math.PI / 2;
    this.hpRing.position.y = 0.12;
    this.object.add(this.hpRing);

    // 破壊後の残骸（黒こげ）をあらかじめ作っておく
    this.wreckOpacityTarget = 0;

    /** デバッグ/性能用：破壊時に外すメッシュ */
    this.allMeshes = [];
    this.object.traverse((o) => {
      if (o.isMesh) this.allMeshes.push(o);
    });
  }

  // ───────────────────────── モデル ─────────────────────────
  #buildRadar() {
    const a = this.assets;
    const metal = a.metal('radarMetal', 0x3a4650, { roughness: 0.6, metalness: 0.7 });
    const glowMat = a.emissive('radarGlow', 0x8f3a3a, 1.6);

    const mast = new THREE.Mesh(a.geometry('radarMast', () => new THREE.CylinderGeometry(1.1, 1.5, 14, 10)), metal);
    mast.position.y = 7.7;
    this.object.add(mast);

    const dish = new THREE.Group();
    dish.position.y = 16;
    const shell = new THREE.Mesh(
      a.geometry('radarDish', () => new THREE.SphereGeometry(5.4, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.42)),
      metal,
    );
    shell.rotation.x = -Math.PI * 0.55;
    shell.scale.set(1, 0.75, 1);
    dish.add(shell);

    const feed = new THREE.Mesh(a.geometry('radarFeed', () => new THREE.CylinderGeometry(0.16, 0.16, 4.4, 6)), metal);
    feed.rotation.x = Math.PI / 2;
    feed.position.set(0, 1.4, 1.6);
    dish.add(feed);

    const beacon = new THREE.Mesh(a.geometry('radarBeacon', () => new THREE.SphereGeometry(0.42, 8, 6)), glowMat);
    beacon.position.set(0, 2.4, 3.4);
    dish.add(beacon);

    this.object.add(dish);
    this.dish = dish;
    this.parts.push(dish);

    // ケーブルラック
    for (let i = 0; i < 3; i++) {
      const box = new THREE.Mesh(a.geometry(`radarBox${i}`, () => new THREE.BoxGeometry(1.8, 1.1, 1.2)), metal);
      const ang = (i / 3) * Math.PI * 2;
      box.position.set(Math.cos(ang) * 4.6, 0.9, Math.sin(ang) * 4.6);
      box.rotation.y = ang;
      this.object.add(box);
    }
  }

  #buildAA() {
    const a = this.assets;
    const metal = a.metal('aaMetal', 0x3d4045, { roughness: 0.55, metalness: 0.8 });
    const dark = a.metal('aaDark', 0x22262b, { roughness: 0.7, metalness: 0.6 });
    const glowMat = a.emissive('aaGlow', 0xff3a2a, 2.4);

    // 三脚台座
    const base = new THREE.Mesh(a.geometry('aaBase', () => new THREE.CylinderGeometry(4.2, 5.2, 2.2, 8)), dark);
    base.position.y = 1.9;
    this.object.add(base);

    // 旋回する塔
    const turret = new THREE.Group();
    turret.position.y = 3.6;
    const body = new THREE.Mesh(a.geometry('aaBody', () => new THREE.BoxGeometry(4.6, 3, 4.2)), metal);
    body.position.y = 1.6;
    turret.add(body);

    const head = new THREE.Mesh(a.geometry('aaHead', () => new THREE.SphereGeometry(2.2, 14, 10)), metal);
    head.position.y = 3.2;
    head.scale.set(1, 0.8, 1);
    turret.add(head);

    // 連装砲身（上向き）
    this.barrels = [];
    for (const sx of [-1.1, 1.1]) {
      const barrel = new THREE.Mesh(a.geometry('aaBarrel', () => new THREE.CylinderGeometry(0.34, 0.42, 7.2, 8)), metal);
      barrel.rotation.x = Math.PI * 0.42;
      barrel.position.set(sx, 4.4, -1.2);
      turret.add(barrel);
      const muzzle = new THREE.Mesh(a.geometry('aaMuzzle', () => new THREE.SphereGeometry(0.4, 8, 6)), glowMat);
      muzzle.position.set(sx, 6.5, -3.4);
      turret.add(muzzle);
      this.barrels.push(muzzle);
    }

    // レーダー小皿
    const small = new THREE.Mesh(a.geometry('aaSmallDish', () => new THREE.SphereGeometry(1.3, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.45)), metal);
    small.position.set(0, 4.6, 1.4);
    small.rotation.x = -0.9;
    turret.add(small);

    this.object.add(turret);
    this.turret = turret;
    this.parts.push(turret);

    // 弾の出る位置（ワールド座標で更新）
    this.muzzleOffset = new THREE.Vector3(0, 6.5, -3.2);
  }


  /**
   * 塹壕（TRENCH）
   * 地面を掘り下げた線状の陣地。土嚢・丸太・中に伏せる歩兵（熱源）。
   * 設計意図：上から見ると細く、斜めから見ると横に長い → 進入角度を考えさせる。
   */
  #buildTrench() {
    const a = this.assets;
    const soil = a.metal('trenchSoil', 0x2f2a22, { roughness: 0.98, metalness: 0.02 });
    const sandbag = a.metal('sandbag', 0x5f5a45, { roughness: 0.95, metalness: 0.05 });
    const timber = a.metal('timber', 0x3a2c1e, { roughness: 0.95, metalness: 0.05 });
    const tarp = a.metal('tarp', 0x37402c, { roughness: 0.9, metalness: 0.1 });

    // 掘り下げた溝：地面より低く、両側に土の壁
    const dug = new THREE.Mesh(
      a.geometry('trenchDug', () => new THREE.BoxGeometry(26, 1.6, 3.4)),
      soil,
    );
    dug.position.y = -0.35;
    this.object.add(dug);

    // 土を盛った土手（左右の壁）
    for (const sz of [-1, 1]) {
      const berm = new THREE.Mesh(
        a.geometry('trenchBerm', () => new THREE.BoxGeometry(26, 1.1, 2.2)),
        soil,
      );
      berm.position.set(0, 0.35, sz * 2.7);
      berm.scale.z = 1;
      this.object.add(berm);
    }

    // 土嚢の壁（でこぼこさせて「手で積んだ」感じに）
    const bagGeo = a.geometry('sandbagGeo', () => new THREE.CapsuleGeometry(0.42, 0.7, 4, 8));
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < 11; i++) {
        const bag = new THREE.Mesh(bagGeo, sandbag);
        bag.rotation.z = Math.PI / 2;
        bag.rotation.y = (Math.random() - 0.5) * 0.2;
        bag.position.set(-11 + i * 2.2 + (row % 2) * 1.1, 0.85 + row * 0.5, -3.6);
        bag.scale.setScalar(0.9 + Math.random() * 0.25);
        this.object.add(bag);
      }
    }

    // 丸太の支柱
    for (let i = 0; i < 5; i++) {
      const post = new THREE.Mesh(
        a.geometry('trenchPost', () => new THREE.CylinderGeometry(0.22, 0.26, 2.6, 6)),
        timber,
      );
      post.position.set(-9 + i * 4.5, 1.0, 2.2);
      post.rotation.z = (Math.random() - 0.5) * 0.14;
      this.object.add(post);
    }

    // 覆い（タープ）：細長い天蓋 → 上から見ると細く映る
    const cover = new THREE.Mesh(
      a.geometry('trenchCover', () => new THREE.BoxGeometry(17, 0.14, 3.2)),
      tarp,
    );
    cover.position.set(-2, 2.15, 1.6);
    cover.rotation.x = -0.1;
    this.object.add(cover);
    this.parts.push(cover);

    // 中の歩兵（熱源 0.8）。頭だけ出している
    const helmetMat = a.metal('helmet', 0x3c4230, { roughness: 0.8, metalness: 0.2 });
    const bodyMat = a.metal('soldier', 0x2f3626, { roughness: 0.9, metalness: 0.1 });
    this.soldiers = [];
    for (let i = 0; i < 3; i++) {
      const s = new THREE.Group();
      const head = new THREE.Mesh(a.geometry('soldierHead', () => new THREE.SphereGeometry(0.36, 10, 8)), helmetMat);
      head.position.y = 0.5;
      s.add(head);
      const torso = new THREE.Mesh(a.geometry('soldierTorso', () => new THREE.BoxGeometry(0.62, 0.8, 0.42)), bodyMat);
      torso.position.y = 0.05;
      s.add(torso);
      s.position.set(-7 + i * 6.5, 0.7, 0.4);
      s.rotation.y = (Math.random() - 0.5) * 0.6;
      this.object.add(s);
      this.soldiers.push(s);
    }

    // 弾薬箱
    for (let i = 0; i < 3; i++) {
      const box = new THREE.Mesh(a.geometry('ammoBox', () => new THREE.BoxGeometry(1.3, 0.7, 0.8)), a.metal('ammoBoxMat', 0x4a4a2e, { roughness: 0.9 }));
      box.position.set(-6 + i * 6, 0.35, -1.5);
      box.rotation.y = Math.random() * 0.8;
      this.object.add(box);
    }
  }

  /**
   * 民家（HOUSE）
   * 切妻屋根の木造家屋。柔らかい目標で、破壊すると屋根が崩れる。
   */
  #buildHouse() {
    const a = this.assets;
    const wall = a.metal('houseWall', 0x4d4034, { roughness: 0.92, metalness: 0.05 });
    const beam = a.metal('houseBeam', 0x2e241a, { roughness: 0.95, metalness: 0.05 });
    const roof = a.metal('houseRoof', 0x53302a, { roughness: 0.88, metalness: 0.08 });
    const windowMat = a.emissive('houseWindow', 0xffb460, 1.1);

    // 本体
    const body = new THREE.Mesh(a.geometry('houseBody', () => new THREE.BoxGeometry(11, 7, 8.5)), wall);
    body.position.y = 3.5;
    this.object.add(body);

    // 切妻屋根（三角柱を 2 枚の板で）
    const roofGeo = a.geometry('houseRoofGeo', () => new THREE.BoxGeometry(12.6, 0.4, 5.6));
    this.roofParts = [];
    for (const sz of [-1, 1]) {
      const panel = new THREE.Mesh(roofGeo, roof);
      panel.position.set(0, 7.6, sz * 2.25);
      panel.rotation.x = sz * 0.62;
      this.object.add(panel);
      this.roofParts.push(panel);
    }
    // 棟
    const ridge = new THREE.Mesh(a.geometry('houseRidge', () => new THREE.BoxGeometry(12.8, 0.5, 0.5)), beam);
    ridge.position.set(0, 8.9, 0);
    this.object.add(ridge);
    this.roofParts.push(ridge);

    // 柱と窓
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(a.geometry('housePost', () => new THREE.BoxGeometry(0.42, 7, 0.42)), beam);
        post.position.set(sx * 5.4, 3.5, sz * 4.15);
        this.object.add(post);
      }
    }
    for (let i = 0; i < 3; i++) {
      const win = new THREE.Mesh(a.geometry('houseWin', () => new THREE.BoxGeometry(1.8, 1.6, 0.16)), windowMat);
      win.position.set(-3.4 + i * 3.4, 4.4, -4.3);
      this.object.add(win);
    }
    // 煙突（熱源の手掛かり）
    const chimney = new THREE.Mesh(a.geometry('houseChimney', () => new THREE.BoxGeometry(1.2, 3.4, 1.2)), wall);
    chimney.position.set(3.6, 9.2, 1.2);
    this.object.add(chimney);
    this.chimney = chimney;

    // 塀
    for (const sz of [-1, 1]) {
      const fence = new THREE.Mesh(a.geometry('houseFence', () => new THREE.BoxGeometry(15, 1.3, 0.22)), beam);
      fence.position.set(0, 0.65, sz * 7.4);
      this.object.add(fence);
    }
  }

  /**
   * 戦車（TANK）
   * 車体＋履帯＋砲塔＋主砲。射程内なら緩慢に機体を追尾して機銃を撃つ。
   * 設計意図：硬いが旋回が遅いので、側面に回り込めば一方的に撃てる（設計書 §5.2）。
   */
  #buildTank() {
    const a = this.assets;
    const armor = a.metal('tankArmor', 0x38412f, { roughness: 0.7, metalness: 0.55 });
    const dark = a.metal('tankDark', 0x1d221a, { roughness: 0.85, metalness: 0.4 });
    const track = a.metal('tankTrack', 0x14171a, { roughness: 0.95, metalness: 0.35 });

    // 履帯（左右）
    const trackGeo = a.geometry('tankTrackGeo', () => new THREE.BoxGeometry(11, 1.7, 1.9));
    for (const sx of [-1, 1]) {
      const t = new THREE.Mesh(trackGeo, track);
      t.position.set(0, 0.85, sx * 2.7);
      this.object.add(t);
      // 転輪
      for (let i = 0; i < 5; i++) {
        const wheel = new THREE.Mesh(a.geometry('tankWheel', () => new THREE.CylinderGeometry(0.62, 0.62, 0.5, 10)), dark);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(-4 + i * 2, 0.7, sx * 3.6);
        this.object.add(wheel);
      }
    }

    // 車体（傾斜装甲っぽく前面を斜めに）
    const hull = new THREE.Mesh(a.geometry('tankHull', () => new THREE.BoxGeometry(10, 2.2, 4.6)), armor);
    hull.position.y = 2.4;
    this.object.add(hull);

    const glacis = new THREE.Mesh(a.geometry('tankGlacis', () => new THREE.BoxGeometry(3.2, 2.4, 4.4)), armor);
    glacis.position.set(-4.4, 2.2, 0);
    glacis.rotation.z = 0.55;
    this.object.add(glacis);

    // 砲塔（旋回する）
    const turret = new THREE.Group();
    turret.position.y = 3.7;
    const turretBody = new THREE.Mesh(a.geometry('tankTurret', () => new THREE.CylinderGeometry(2.5, 2.9, 1.9, 8)), armor);
    turret.add(turretBody);
    const mantlet = new THREE.Mesh(a.geometry('tankMantlet', () => new THREE.BoxGeometry(1.6, 1.2, 1.8)), dark);
    mantlet.position.set(-1.6, 0.1, 0);
    turret.add(mantlet);

    const barrel = new THREE.Mesh(a.geometry('tankBarrel', () => new THREE.CylinderGeometry(0.24, 0.3, 7.4, 8)), dark);
    barrel.rotation.z = Math.PI / 2;
    barrel.position.set(-5.2, 0.15, 0);
    turret.add(barrel);
    // 砲口制退器
    const muzzle = new THREE.Mesh(a.geometry('tankMuzzle', () => new THREE.CylinderGeometry(0.42, 0.42, 1.1, 8)), dark);
    muzzle.rotation.z = Math.PI / 2;
    muzzle.position.set(-8.4, 0.15, 0);
    turret.add(muzzle);

    // 機銃（機体を狙って撃つのはこちら）
    const mg = new THREE.Mesh(a.geometry('tankMG', () => new THREE.CylinderGeometry(0.14, 0.14, 1.8, 6)), dark);
    mg.rotation.z = Math.PI / 2;
    mg.position.set(-1.2, 1.1, 0.6);
    turret.add(mg);

    // ハッチ・アンテナ・識別灯
    const hatch = new THREE.Mesh(a.geometry('tankHatch', () => new THREE.CylinderGeometry(0.8, 0.8, 0.3, 10)), dark);
    hatch.position.set(0.4, 1.0, 0);
    turret.add(hatch);
    const antenna = new THREE.Mesh(a.geometry('tankAntenna', () => new THREE.CylinderGeometry(0.05, 0.05, 3.4, 4)), dark);
    antenna.position.set(1.8, 1.9, -1);
    turret.add(antenna);

    this.object.add(turret);
    this.turret = turret;
    this.muzzleOffset = new THREE.Vector3(-8.6, 4.0, 0);
    // 戦車は yaw 方向が -X（主砲の向き）なので、追尾計算用に補正値を保持
    this.turretYawOffset = Math.PI / 2;

    // 排気（熱源 0.95 の手掛かり）
    const exhaust = new THREE.Mesh(a.geometry('tankExhaust', () => new THREE.CylinderGeometry(0.5, 0.5, 0.6, 8)), dark);
    exhaust.rotation.z = Math.PI / 2;
    exhaust.position.set(4.9, 2.9, 1.2);
    this.object.add(exhaust);
  }

  #buildSupply() {
    const a = this.assets;
    const wall = a.metal('supplyWall', 0x3b3f3a, { roughness: 0.85, metalness: 0.3 });
    const glowMat = a.emissive('supplyGlow', 0xffb020, 1.8);

    const main = new THREE.Mesh(a.geometry('supplyMain', () => new THREE.BoxGeometry(13, 6, 9)), wall);
    main.position.y = 3;
    this.object.add(main);

    const roof = new THREE.Mesh(a.geometry('supplyRoof', () => new THREE.CylinderGeometry(5, 5, 13, 3, 1, false, 0, Math.PI)), wall);
    roof.position.y = 6;
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI;
    roof.scale.set(1, 1, 0.62);
    this.object.add(roof);

    // 燃料タンク
    this.tanks = [];
    for (let i = 0; i < 2; i++) {
      const tank = new THREE.Mesh(a.geometry('supplyTank', () => new THREE.CylinderGeometry(1.9, 1.9, 7, 14)), a.metal('supplyTankMat', 0x4a4f45, { roughness: 0.6 }));
      tank.position.set(-3 + i * 6, 3.5, 7.2);
      this.object.add(tank);
      this.tanks.push(tank);
    }

    // 識別灯
    for (let i = 0; i < 4; i++) {
      const light = new THREE.Mesh(a.geometry('supplyLight', () => new THREE.SphereGeometry(0.3, 6, 5)), glowMat);
      light.position.set(-5 + i * 3.3, 6.4, 4.6);
      this.object.add(light);
    }
  }

  // ───────────────────────── 更新 ─────────────────────────

  /**
   * @param {number} dt
   * @param {THREE.Vector3} dronePos
   * @param {THREE.Vector3} droneVel
   * @param {boolean} droneAlive
   * @param {(pos: THREE.Vector3, vel: THREE.Vector3) => void} fireCallback
   */
  update(dt, dronePos, droneVel, droneAlive, fireCallback) {
    if (!this.alive) return;

    // 砲口フラッシュの減衰（AA のみ）
    if (this.#flashT > 0) {
      this.#flashT = Math.max(0, this.#flashT - dt);
      if (this.#flashLight) {
        this.#flashLight.intensity = 42 * (this.#flashT / 0.09);
        if (this.#flashT === 0) this.#flashLight.intensity = 0;
      }
    }

    const dist = this.position.distanceTo(dronePos);

    // 破壊可能距離でのリング表示
    const inRange = dist < 190;
    const targetOpacity = inRange ? 0.16 + 0.1 * Math.sin(performance.now() * 0.004) : 0;
    this.hpRing.material.opacity += (targetOpacity - this.hpRing.material.opacity) * Math.min(1, dt * 6);

    // 被弾フラッシュ
    // マテリアルは Assets で共有しているため、emissive を書き換えると
    // 同種の全目標が光ってしまう。代わりに一瞬だけスケールを揺らす（局所的な反応）。
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 4);
      const f = this.hitFlash;
      const s = 1 + Math.sin(f * Math.PI * 4) * f * 0.05;
      this.object.scale.set(s, s, s);
    } else if (this.object.scale.x !== 1) {
      this.object.scale.set(1, 1, 1);
    }

    if (this.type === 'RADAR') {
      // 皿がゆっくり旋回＋上下
      this.dish.rotation.y += dt * 0.55;
      this.dish.rotation.x = Math.sin(performance.now() * 0.0007) * 0.14;
    } else if (this.type === 'TRENCH') {
      // 歩兵が時々身をかがめる（生きている＝熱源として明滅する根拠）
      const t = performance.now() * 0.001;
      for (let i = 0; i < this.soldiers.length; i++) {
        const s = this.soldiers[i];
        s.position.y = 0.7 + Math.sin(t * 1.7 + i * 2.1) * 0.06;
        s.rotation.y += Math.sin(t * 0.8 + i) * dt * 0.35;
      }
    } else if (this.type === 'HOUSE') {
      // 煙突の煙（破壊前のみ）。熱源の手掛かり。
      this.smokeTimer = (this.smokeTimer ?? 0) + dt;
      if (this.smokeTimer > 0.5 && this.smokeOut) {
        this.smokeTimer = 0;
        this.smokeOut(this.position.clone().add(new THREE.Vector3(3.6, 10.5, 1.2)));
      }
    } else if (this.type === 'TANK') {
      // 戦車：砲塔が緩慢に機体を追尾し、射程内で機銃を撃つ（設計書 §5.2）
      const cfg = CONFIG.targets.tank;
      if (droneAlive && dist < cfg.range * 1.7) {
        // 主砲は -X 方向を向いているので、ヨーに補正をかける
        const desired = Math.atan2(dronePos.x - this.position.x, dronePos.z - this.position.z) + this.turretYawOffset;
        let diff = desired - this.turret.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        // 旋回は対空砲の半分の速さ → 側面に回り込めば撃たれない
        this.turret.rotation.y += THREE.MathUtils.clamp(diff, -cfg.turretTurnSpeed * dt, cfg.turretTurnSpeed * dt);
      }

      if (!droneAlive || dist > cfg.range) return;

      this.fireTimer -= dt;
      if (this.fireTimer <= 0) {
        this.fireTimer = cfg.fireInterval * (0.9 + Math.random() * 0.3);
        this.turret.updateMatrixWorld(true);
        const muzzle = this.muzzleOffset.clone().applyMatrix4(this.turret.matrixWorld);
        fireCallback(muzzle, droneVel);
        this.#muzzleFlash();
      }
    } else if (this.type === 'AA') {
      // 射程内なら常に機体を向く
      const aa = CONFIG.targets.aa;
      if (droneAlive && dist < aa.range * 1.6) {
        const desired = Math.atan2(dronePos.x - this.position.x, dronePos.z - this.position.z);
        let diff = desired - this.turret.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.turret.rotation.y += diff * Math.min(1, dt * 3.2);
      }

      if (!droneAlive || dist > aa.range) return;

      this.fireTimer -= dt;
      if (this.fireTimer <= 0) {
        this.fireTimer = aa.fireInterval * (0.85 + Math.random() * 0.3);
        this.turret.updateMatrixWorld(true);
        const muzzle = this.muzzleOffset.clone().applyMatrix4(this.turret.matrixWorld);
        fireCallback(muzzle, droneVel);
        this.#muzzleFlash();
      }
    }
  }

  /** 砲口の光（マテリアルは共有なので、専用の一時ライトで表現する） */
  #muzzleFlash() {
    const light = this.#flashLight ?? this.#createFlashLight();
    light.intensity = 42;
    this.#flashT = 0.09;
  }

  #createFlashLight() {
    const l = new THREE.PointLight(0xff7a2a, 0, 42, 2);
    l.position.copy(this.position).add(new THREE.Vector3(0, 6, -2));
    this.object.add(l);
    this.#flashLight = l;
    return l;
  }

  /**
   * ダメージを与える。
   * @param {number} amount
   * @returns {'destroyed'|'hit'|'none'}
   */
  damage(amount) {
    if (!this.alive) return 'none';
    this.hp -= amount;
    this.hitFlash = 1;
    if (this.hp <= 0) {
      this.alive = false;
      this.#destroy();
      return 'destroyed';
    }
    return 'hit';
  }

  #destroy() {
    // 破壊後：残骸を暗くして倒す
    this.object.traverse((o) => {
      if (o.isMesh && o.material) {
        if (o.material === this.hpRing.material) return;
        const m = o.material.clone();
        m.color?.multiplyScalar(0.22);
        if (m.emissive) m.emissive.multiplyScalar(0.1);
        m.transparent = true;
        m.opacity = 1;
        o.material = m;
        o.userData.wreck = true;
      }
    });
    // 種類ごとの崩れ方（「効いている」ことが見た目で分かるように）
    if (this.type === 'HOUSE' && this.roofParts) {
      // 屋根が落ちる
      for (const p of this.roofParts) {
        p.position.y -= 2.2;
        p.rotation.x += (Math.random() - 0.5) * 0.5;
      }
    } else if (this.type === 'TANK') {
      // 砲塔が吹き飛ぶ
      this.turret.rotation.z = 0.5;
      this.turret.position.y -= 0.8;
      this.turret.rotation.x = 0.25;
    } else if (this.type === 'TRENCH') {
      // 土砂が崩れて埋まる
      for (const s of this.soldiers ?? []) s.visible = false;
      this.object.position.y = -1.2;
    }

    // 少し傾けて崩す
    this.object.rotation.z = (Math.random() - 0.5) * 0.24;
    this.object.rotation.x = (Math.random() - 0.5) * 0.18;
    this.object.position.y = (this.type === 'TRENCH' ? -1.2 : -0.4);
    this.hpRing.visible = false;
  }

  /** 当たり判定：点 vs 球（この目標のバウンディング球） */
  sphereHit(pos, extraRadius = 0) {
    if (!this.alive) return false;
    const dx = pos.x - this.position.x;
    const dy = pos.y - (this.position.y + this.radius * 0.75);
    const dz = pos.z - this.position.z;
    const r = this.radius + extraRadius;
    return dx * dx + dy * dy + dz * dz < r * r;
  }

  /** 線分 vs 球：ロケットのトンネリング防止（設計書 §5.1） */
  segmentHit(a, b, extraRadius = 0) {
    if (!this.alive) return false;
    const c = _c.set(this.position.x, this.position.y + this.radius * 0.75, this.position.z);
    const r = this.radius + extraRadius;
    const ab = _ab.subVectors(b, a);
    const ac = _ac.subVectors(c, a);
    const t = THREE.MathUtils.clamp(ac.dot(ab) / Math.max(1e-6, ab.lengthSq()), 0, 1);
    const closest = _cl.copy(a).addScaledVector(ab, t);
    return closest.distanceToSquared(c) < r * r;
  }

  get hpRatio() {
    return this.hp / this.maxHp;
  }
}

Target.nextId = 1;

const _c = new THREE.Vector3();
const _ab = new THREE.Vector3();
const _ac = new THREE.Vector3();
const _cl = new THREE.Vector3();
