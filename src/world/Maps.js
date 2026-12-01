import { rng, farFrom } from './Scenery.js';

/**
 * Maps — マップ定義（設計書 §12）。
 *
 * ここは「データと生成の分離」のデータ側。
 * 各マップは以下を持ちます：
 *   - theme  : 空・霧・地面・太陽の色（時間帯の違う 4 マップにするため）
 *   - palette: 置物の配色
 *   - build(s, ctx) : Scenery に物を置く関数（描画方法は Scenery が知っている）
 *   - targets: 目標配置（種類・座標）
 *
 * build では ctx.rng / ctx.farFrom / ctx.targets が使えます。
 * 目標の周囲を空けるのは、目標が建物に埋もれて理不尽にならないようにするため。
 */

const TARGET_CLEARANCE = 42;

export const MAPS = [
  // ═══════════════════════════════════════════════════════════
  // 1. 市街地
  // ═══════════════════════════════════════════════════════════
  {
    id: 'city',
    name: 'NEON DISTRICT',
    jp: '市街地',
    feature: '高層ビルの谷間。遮蔽は多いが、低空では視界が切れる',
    difficulty: 2,
    theme: {
      skyTop: 0x0e1b26,
      skyHorizon: 0x3d6274,
      fog: 0x24343f,
      fogNear: 260,
      fogFar: 1500,
      ground: 0x1a2430,
      grid: 0x2f6d80,
      sun: 0xffc591,
      sunIntensity: 2.1,
      ambient: 0x2c4c5c,
    },
    palette: {
      building: [0x141c26, 0x1b2632, 0x18202a],
      buildingLight: [0x2a3844, 0x33424f],
      roof: 0x1a2530,
      road: 0x121a22,
      prop: [0x242e38, 0x2e3a46],
      window: [0xffc177, 0x7fd8ff],
    },
    targets: [
      { type: 'HOUSE', x: 140, z: -40 },
      { type: 'RADAR', x: -30, z: 190 },
      { type: 'SUPPLY', x: -300, z: -10 },
      { type: 'TANK', x: 120, z: -240 },
      { type: 'HOUSE', x: -180, z: 110 },
      { type: 'TANK', x: 290, z: 170 },
      { type: 'TRENCH', x: -200, z: -190 },
      { type: 'AA', x: 30, z: 290 },
      { type: 'RADAR', x: -120, z: -300 },
      { type: 'HOUSE', x: 240, z: 60 },
    ],
    build(s, ctx) {
      const { rng: rand, targets, farFrom: far, palette: P } = ctx;
      const radius = 520;

      // 高層ビル：都市中心を空けつつ、目標の周囲も空ける
      const placed = [];
      for (let i = 0; i < 190; i++) {
        const ang = rand() * Math.PI * 2;
        const r = Math.sqrt(rand()) * radius;
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;
        const w = 14 + rand() * 26;
        const d = 14 + rand() * 26;
        const distC = Math.hypot(x, z);
        if (distC < 95) continue;
        if (!far(x, z, targets, TARGET_CLEARANCE)) continue;

        let overlap = false;
        for (const p of placed) {
          if (Math.abs(p.x - x) < (p.w + w) * 0.56 && Math.abs(p.z - z) < (p.d + d) * 0.56) {
            overlap = true;
            break;
          }
        }
        if (overlap) continue;
        placed.push({ x, z, w, d });

        const h = 14 + rand() * (20 + (1 - distC / radius) * 120);
        const bright = rand() > 0.86;
        const pal = bright ? P.buildingLight : P.building;
        const color = pal[Math.floor(rand() * pal.length)];
        s.box(w, h, d, { x, z, ry: Math.round(rand() * 4) * 0.09, color, collide: h > 40 });

        // 屋上の水タンク・アンテナ（高層のみ）
        if (h > 70 && rand() > 0.5) {
          s.cylinder(2.2, 5, { x: x + 3, y: h, z: z + 2, color: P.prop[0], collide: false });
        }
      }

      // 低層の街並み（外周に広がる住宅地）
      for (let i = 0; i < 120; i++) {
        const ang = rand() * Math.PI * 2;
        const r = radius + rand() * 180;
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;
        if (!far(x, z, targets, TARGET_CLEARANCE * 0.7)) continue;
        const w = 12 + rand() * 14;
        const d = 12 + rand() * 14;
        s.box(w, 8 + rand() * 14, d, { x, z, ry: rand() * 0.6, color: P.building[0] });
      }
    },
  },

  // ═══════════════════════════════════════════════════════════
  // 2. 軍基地
  // ═══════════════════════════════════════════════════════════
  {
    id: 'base',
    name: 'IRON BASE',
    jp: '軍基地',
    feature: '遮蔽が少なく見通しが良い。遠くから狙われる',
    difficulty: 3,
    theme: {
      skyTop: 0x161c22,
      skyHorizon: 0x6a5a48,
      fog: 0x3a3630,
      fogNear: 320,
      fogFar: 1700,
      ground: 0x2a2820,
      grid: 0x6a5c3e,
      sun: 0xffd2a0,
      sunIntensity: 2.4,
      ambient: 0x4a4436,
    },
    palette: {
      hangar: [0x3a4038, 0x454b40],
      concrete: [0x4a4a42, 0x56564c],
      container: [0x5a3a2a, 0x2f4a3a, 0x3a3a52],
      metal: 0x6a6a5a,
      warning: 0xd8a020,
    },
    targets: [
      { type: 'AA', x: -60, z: -120 },
      { type: 'RADAR', x: 120, z: -260 },
      { type: 'TANK', x: 60, z: 80 },
      { type: 'SUPPLY', x: -220, z: 60 },
      { type: 'AA', x: 250, z: 40 },
      { type: 'TANK', x: -140, z: 240 },
      { type: 'RADAR', x: -300, z: -180 },
      { type: 'TANK', x: 180, z: 250 },
      { type: 'SUPPLY', x: 320, z: -60 },
      { type: 'AA', x: -20, z: 320 },
    ],
    build(s, ctx) {
      const { rng: rand, targets, farFrom: far, palette: P } = ctx;

      // 滑走路（中央を縦に走る帯）
      s.box(70, 0.4, 620, { x: 0, z: 0, color: 0x3c3c38, collide: false });
      for (let i = -14; i <= 14; i++) {
        s.box(6, 0.5, 14, { x: 0, z: i * 22, color: 0xd8d8c8, collide: false }); // センターライン
      }
      // 誘導路
      s.box(300, 0.4, 26, { x: 0, z: 240, color: 0x343430, collide: false });
      s.box(26, 0.4, 300, { x: 160, z: 120, color: 0x343430, collide: false });

      // 格納庫（大きなアーチ屋根の箱）を滑走路沿いに
      for (let i = 0; i < 5; i++) {
        const z = -220 + i * 110;
        if (!far(70, z, targets, TARGET_CLEARANCE)) continue;
        s.box(46, 14, 34, { x: 70, z, color: P.hangar[0], ry: 0, collide: true });
        s.cone(26, 6, { x: 70, y: 14, z, color: P.hangar[1], ry: 0.785, collide: false });
      }

      // 兵舎（規則正しく並ぶ）
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 4; col++) {
          const x = -160 - col * 34;
          const z = -140 + row * 46;
          if (!far(x, z, targets, TARGET_CLEARANCE * 0.8)) continue;
          s.box(24, 7, 16, { x, z, color: P.concrete[0], collide: true });
          s.box(25, 0.6, 17, { x, y: 7, z, color: 0x2a2a26 });
        }
      }

      // 給油タンク（円柱）
      for (let i = 0; i < 4; i++) {
        const x = 210 + (i % 2) * 34;
        const z = -180 + Math.floor(i / 2) * 34;
        s.cylinder(11, 16, { x, z, color: 0x4e5248, collide: true });
        s.cylinder(11.4, 1.2, { x, y: 16, z, color: 0x6a6e62 });
      }

      // コンテナ（カラフルに積む）
      for (let i = 0; i < 26; i++) {
        const x = -260 + rand() * 60;
        const z = -260 + rand() * 60;
        if (!far(x, z, targets, 30)) continue;
        const c = P.container[Math.floor(rand() * 3)];
        s.box(12, 3, 2.7, { x, z, ry: Math.round(rand()) * 0.1, color: c, collide: false });
        if (rand() > 0.55) s.box(12, 3, 2.7, { x, y: 3, z, ry: Math.round(rand()) * 0.1, color: c });
      }

      // 管制塔
      s.box(10, 26, 10, { x: -110, z: 60, color: 0x585c52, collide: true });
      s.box(16, 8, 16, { x: -110, y: 26, z: 60, color: 0x2a3038 });
      s.sphere(9, { x: -110, y: 34, z: 60, color: 0x3a4a52 });

      // 外周フェンス（支柱だけ。数で圧迫感を出す）
      for (let i = 0; i < 60; i++) {
        const ang = (i / 60) * Math.PI * 2;
        const r = 430;
        s.box(1.2, 4, 1.2, {
          x: Math.cos(ang) * r,
          z: Math.sin(ang) * r,
          color: 0x3a3a34,
        });
      }

      // 散在する岩と地面の凹凸（遮蔽の少なさを強調）
      for (let i = 0; i < 40; i++) {
        const x = (rand() - 0.5) * 900;
        const z = (rand() - 0.5) * 900;
        if (!far(x, z, targets, 26)) continue;
        s.sphere(2 + rand() * 4, { x, z, y: 0, color: 0x3a3630 });
      }
    },
  },

  // ═══════════════════════════════════════════════════════════
  // 3. 農村
  // ═══════════════════════════════════════════════════════════
  {
    id: 'farm',
    name: 'GOLDEN FIELDS',
    jp: '農村',
    feature: '低い家と畑が広がる。塹壕が見つけにくい',
    difficulty: 2,
    theme: {
      skyTop: 0x4a6a8f,
      skyHorizon: 0xd8b878,
      fog: 0xbfa878,
      fogNear: 380,
      fogFar: 1900,
      ground: 0x5a5230,
      grid: 0x8a7a46,
      sun: 0xffe0a8,
      sunIntensity: 2.6,
      ambient: 0x6a6450,
    },
    palette: {
      field: [0x7a6a2a, 0x6a7a2e, 0x8a7a32, 0x5a6a26],
      house: [0x5a4a3a, 0x6a5a44, 0x4a4238],
      roof: [0x7a4432, 0x5a3a30, 0x6a5a3a],
      barn: 0x6a3428,
      tree: [0x3a5a2a, 0x46682e],
      hay: 0xb8a050,
    },
    targets: [
      { type: 'HOUSE', x: 100, z: 40 },
      { type: 'TRENCH', x: -80, z: -60 },
      { type: 'HOUSE', x: -200, z: 140 },
      { type: 'SUPPLY', x: 180, z: -180 },
      { type: 'TRENCH', x: 60, z: 260 },
      { type: 'TANK', x: -260, z: -140 },
      { type: 'HOUSE', x: 280, z: 120 },
      { type: 'TRENCH', x: -120, z: 300 },
      { type: 'SUPPLY', x: -320, z: 20 },
      { type: 'TANK', x: 220, z: -300 },
    ],
    build(s, ctx) {
      const { rng: rand, targets, farFrom: far, palette: P } = ctx;

      // 畑：地色の板を格子状に敷く（見た目のリズムを作る）
      for (let i = 0; i < 90; i++) {
        const x = (rand() - 0.5) * 1100;
        const z = (rand() - 0.5) * 1100;
        const w = 50 + rand() * 90;
        const d = 40 + rand() * 80;
        const c = P.field[Math.floor(rand() * 4)];
        s.box(w, 0.35, d, { x, z, color: c, collide: false });
        // 畝（細い線）で「耕した」感じに
        if (rand() > 0.6) {
          for (let k = 0; k < 5; k++) {
            s.box(w, 0.5, 2, { x, z: z - d / 2 + (k + 0.5) * (d / 5), color: 0x8a7a3a });
          }
        }
      }

      // 農家：切妻屋根を箱と円錐（三角柱の代わり）で
      for (let i = 0; i < 22; i++) {
        const x = (rand() - 0.5) * 800;
        const z = (rand() - 0.5) * 800;
        if (!far(x, z, targets, TARGET_CLEARANCE * 0.7)) continue;
        const w = 14 + rand() * 8;
        const d = 11 + rand() * 6;
        const h = 7 + rand() * 3;
        const wall = P.house[Math.floor(rand() * 3)];
        s.box(w, h, d, { x, z, ry: rand() * 0.5, color: wall, collide: true });
        s.box(w + 2, 0.4, d + 2, { x, y: h, z, color: P.roof[Math.floor(rand() * 3)], ry: 0 });
      }

      // 納屋（赤い大きな建物）
      for (let i = 0; i < 4; i++) {
        const ang = rand() * Math.PI * 2;
        const r = 260 + rand() * 180;
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;
        if (!far(x, z, targets, 50)) continue;
        s.box(26, 12, 18, { x, z, color: P.barn, collide: true });
        s.box(28, 0.6, 20, { x, y: 12, z, color: 0x3a2018 });
      }

      // サイロ
      for (let i = 0; i < 6; i++) {
        const x = (rand() - 0.5) * 700;
        const z = (rand() - 0.5) * 700;
        if (!far(x, z, targets, 40)) continue;
        s.cylinder(5, 20 + rand() * 8, { x, z, color: 0x6a6a5a, collide: true });
        s.cone(5.6, 4, { x, y: 20, z, color: 0x4a4a40 });
      }

      // 干し草のロール
      for (let i = 0; i < 40; i++) {
        const x = (rand() - 0.5) * 1000;
        const z = (rand() - 0.5) * 1000;
        if (!far(x, z, targets, 22)) continue;
        s.cylinder(2.2, 2.6, { x, z, ry: rand() * 3, color: P.hay });
      }

      // 点在する木（森ではない）
      for (let i = 0; i < 70; i++) {
        const x = (rand() - 0.5) * 1150;
        const z = (rand() - 0.5) * 1150;
        if (!far(x, z, targets, 28)) continue;
        s.cylinder(1.1, 7, { x, z, color: 0x4a3a28 });
        s.cone(6 + rand() * 3, 11, { x, y: 6, z, color: P.tree[Math.floor(rand() * 2)] });
      }

      // 水路（細長い暗い帯）
      s.box(1100, 0.3, 12, { x: 0, z: -420, color: 0x2a3a3a, collide: false });
    },
  },

  // ═══════════════════════════════════════════════════════════
  // 4. 森
  // ═══════════════════════════════════════════════════════════
  {
    id: 'forest',
    name: 'BLACK PINE',
    jp: '森林',
    feature: '密集した針葉樹が熱源を隠す。視界が最も悪い',
    difficulty: 3,
    theme: {
      skyTop: 0x0a1418,
      skyHorizon: 0x2e4a48,
      fog: 0x1d302c,
      fogNear: 130,
      fogFar: 900,
      ground: 0x1a2418,
      grid: 0x2a4a34,
      sun: 0x9fd8c0,
      sunIntensity: 1.5,
      ambient: 0x2a4a40,
    },
    palette: {
      trunk: [0x2a2018, 0x352a1e],
      pine: [0x1a3a24, 0x22452a, 0x183320],
      rock: 0x2a2f2a,
      cabin: 0x3a2e22,
    },
    targets: [
      { type: 'TRENCH', x: -60, z: -40 },
      { type: 'TANK', x: 130, z: 60 },
      { type: 'HOUSE', x: -180, z: 180 },
      { type: 'AA', x: 200, z: -160 },
      { type: 'TRENCH', x: -260, z: -200 },
      { type: 'TANK', x: 40, z: 280 },
      { type: 'TRENCH', x: 280, z: 240 },
      { type: 'AA', x: -300, z: 40 },
      { type: 'HOUSE', x: 320, z: -40 },
      { type: 'TANK', x: -100, z: -320 },
    ],
    build(s, ctx) {
      const { rng: rand, targets, farFrom: far, palette: P } = ctx;
      const radius = 700;

      // 針葉樹：樹冠を重ねて「黒い杉」らしく。
      // モバイル GPU 対策として、遠方の木は樹冠を 1 段だけにする（見た目は霧で溶ける）。
      let trees = 0;
      for (let i = 0; i < 1200 && trees < 430; i++) {
        const ang = rand() * Math.PI * 2;
        const r = Math.sqrt(rand()) * radius;
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;
        // 目標の周囲は空ける（ただし他マップより狭くして「隠れる」感を残す）
        if (!far(x, z, targets, 30)) continue;
        // 木が密になりすぎないよう最小間隔をチェック
        if (!far(x, z, ctx.trees, 10)) continue;
        ctx.trees.push({ x, z });

        const near = r < 380; // 近景だけディテールを上げる
        const h = (near ? 24 : 20) + rand() * (near ? 26 : 18);
        const pal = P.pine[Math.floor(rand() * 3)];

        if (near) {
          s.cylinder(1.4 + rand() * 0.8, h * 0.45, { x, z, color: P.trunk[Math.floor(rand() * 2)] });
          s.cone(h * 0.19, h * 0.55, { x, y: h * 0.22, z, color: pal });
          s.cone(h * 0.15, h * 0.45, { x, y: h * 0.46, z, color: pal });
          s.cone(h * 0.11, h * 0.36, { x, y: h * 0.68, z, color: pal });
        } else {
          // 遠景：1 本 1 プリミティブ（霧で細部は見えない）
          s.cone(h * 0.2, h * 0.95, { x, z, color: pal });
        }
        trees++;
      }

      // 岩（低い遮蔽）
      for (let i = 0; i < 60; i++) {
        const x = (rand() - 0.5) * 1300;
        const z = (rand() - 0.5) * 1300;
        if (!far(x, z, targets, 24)) continue;
        s.sphere(2.5 + rand() * 6, { x, z, color: P.rock });
      }

      // 林道（かすかに見える明るい筋）
      s.box(16, 0.25, 900, { x: 0, z: -100, color: 0x3a3a30, collide: false });
      s.box(700, 0.25, 14, { x: 100, z: 200, color: 0x3a3a30, collide: false });

      // 林の中の山小屋（目標の目印になる）
      for (let i = 0; i < 5; i++) {
        const ang = rand() * Math.PI * 2;
        const r = 180 + rand() * 320;
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;
        if (!far(x, z, targets, 45)) continue;
        s.box(10, 5.5, 8, { x, z, ry: rand() * 1.5, color: P.cabin, collide: true });
        s.cone(7, 4, { x, y: 5.5, z, color: 0x241a14, ry: 0.785 });
      }

      // 切り株・倒木（細かいディテール）
      for (let i = 0; i < 40; i++) {
        const x = (rand() - 0.5) * 1200;
        const z = (rand() - 0.5) * 1200;
        if (!far(x, z, targets, 20)) continue;
        s.cylinder(1.4, 1.2, { x, z, color: 0x3a2a1e });
      }

      // 湖（暗い水の面）
      s.box(260, 0.2, 180, { x: -380, z: 320, color: 0x16262a, collide: false });
    },
  },
];

/** id からマップを取得（不正な値は 0 番） */
export function getMap(idOrIndex) {
  if (typeof idOrIndex === 'number') return MAPS[idOrIndex] ?? MAPS[0];
  return MAPS.find((m) => m.id === idOrIndex) ?? MAPS[0];
}

/** マップ構築用のコンテキストを作る */
export function createBuildContext(map, seed) {
  return {
    rng: rng(seed),
    targets: map.targets,
    farFrom,
    palette: map.palette,
    trees: [],
  };
}
