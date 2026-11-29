// ============================================================
// 智能魔棒（色阶选区）：一次点选拿下整个部件，而不是一种颜色。
// 移植自 PixelBreath（FGTCA/PixelBreath，Apache-2.0）的
// tools/segui/smartwand.js —— 算法与常量逐式对齐，输入改走我方
// PixelGrid：
//   1. 颜色按「色阶」归组：OKLab 距离里明度权重低（同一色相的
//      高光→本色→阴影连成一阶）、低彩度时明度权重回升（灰阶靠
//      明度分）、暗色色度拉伸（藏青/黑/暗红不混）。色阶按完全
//      连锁层次聚类（簇距取最大成对距，不链式串色），范围
//      1..5 级 = 合并高度切 [0, 0.05, 0.1, 0.16, 0.24]；
//      1 级 = 精确同色。调色板超 128 色时只聚类最常见的 128
//      色，其余颜色归最近的代表色。
//   2. 漫水不越描边：描边 = 两侧（四轴任一）都比自己亮 0.18
//      以上的暗像素（或一侧亮、一侧开放/透明）；点中描边本身
//      时改为沿描边漫水。
//   3. 描边归属：选区边缘的暗像素按 8 邻域多数决（本方 ≥ 对方
//      才收，平局归点击方）。
//   4. 小斑点：被选区基本包围的小连通域（高光/杂色，≤ 选区
//      4%、上限 8 格）一并吞入。
// prepare 一次备好整图（调色板/描边/各级色阶表），region 按
// 点击与级别取选区。纯函数、无状态。
// ============================================================

import type { PixelGrid } from './unified-types';

const LEVELS = [0, 0.05, 0.1, 0.16, 0.24]; // 各级合并高度切（1..5 级）
const WL = 0.25; // 彩色之间明度的权重
const LINE = 0.18; // 描边判定：比两侧亮像素暗出这个量

type Lab = [number, number, number];

function oklab(c: number): Lab {
  const f = (v: number) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const r = f((c >> 16) & 255), g = f((c >> 8) & 255), b = f(c & 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const b2 = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const k = 0.8 / (L + 0.2); // 暗色拉伸：同样的色相差在暗处看起来更大
  return [L, a * k, b2 * k];
}

function dist(p: Lab, q: Lab): number {
  // 彩色之间明度不值钱（色阶本就明→暗）；近灰时明度是主要区别，权重回升
  const cm = Math.min(Math.hypot(p[1], p[2]), Math.hypot(q[1], q[2]));
  const g = Math.max(0, Math.min(1, 1 - cm / 0.09));
  const dl = (p[0] - q[0]) * (WL + (0.9 - WL) * g);
  const da = p[1] - q[1], db = p[2] - q[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

export interface SmartWandPrep {
  W: number;
  H: number;
  idx: Int32Array; // 每格的颜色序号（-1 = 透明）
  cols: number[];
  lab: Lab[];
  line: Uint8Array; // 描边掩码
  ramps: Int32Array[]; // 每级的颜色→色阶号
}

function hexToInt(c: string | null): number {
  if (!c) return -1;
  const s = c.trim().toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(s)) return -1;
  return parseInt(s.slice(1), 16);
}

/** 备图：rgb 由 PixelGrid 逐格换算（null/非法色 = 透明） */
export function smartWandPrepare(grid: PixelGrid): SmartWandPrep {
  const H = grid.length;
  const W = H > 0 ? grid[0].length : 0;
  const N = W * H;
  const rgb = new Int32Array(N).fill(-1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) rgb[y * W + x] = hexToInt(grid[y][x]);
  }
  const cols: number[] = [];
  const idx = new Int32Array(N).fill(-1);
  const seen = new Map<number, number>();
  for (let i = 0; i < N; i++) {
    const c = rgb[i];
    if (c < 0) continue;
    let k = seen.get(c);
    if (k === undefined) { k = cols.length; seen.set(c, k); cols.push(c); }
    idx[i] = k;
  }
  const n = cols.length;
  const lab = cols.map(oklab);
  const count = new Int32Array(n);
  for (let i = 0; i < N; i++) if (idx[i] >= 0) count[idx[i]]++;
  // 描边：四轴任一方向上，两侧都明显更亮（或一侧亮、一侧开放）
  const line = new Uint8Array(N);
  const Lp = (i: number) => (idx[i] < 0 ? -1 : lab[idx[i]][0]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (idx[i] < 0) continue;
      const L = Lp(i);
      if (L > 0.6) continue;
      const at = (dx: number, dy: number) => {
        const qx = x + dx, qy = y + dy;
        return qx < 0 || qy < 0 || qx >= W || qy >= H ? -1 : Lp(qy * W + qx);
      };
      const lighter = (v: number) => v > L + LINE;
      const open = (v: number) => v < 0;
      for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
        const a = at(dx, dy), b = at(-dx, -dy);
        if ((lighter(a) && (lighter(b) || open(b))) || (open(a) && lighter(b))) {
          line[i] = 1;
          break;
        }
      }
    }
  }
  // 完全连锁层次聚类（代表色 ≤ 128），合并高度即簇间最大成对距
  const order = [...Array(n).keys()].sort((p, q) => count[q] - count[p]);
  const m = Math.min(n, 128);
  const rep = order.slice(0, m);
  const M: Float64Array[] = [];
  for (let i = 0; i < m; i++) {
    M.push(new Float64Array(m));
    for (let j = 0; j < m; j++) M[i][j] = dist(lab[rep[i]], lab[rep[j]]);
  }
  const alive = new Uint8Array(m).fill(1);
  const merges: [number, number, number][] = [];
  const top = LEVELS[LEVELS.length - 1];
  for (;;) {
    let best = Infinity, bi = -1, bj = -1;
    for (let i = 0; i < m; i++) {
      if (!alive[i]) continue;
      for (let j = i + 1; j < m; j++) {
        if (alive[j] && M[i][j] < best) { best = M[i][j]; bi = i; bj = j; }
      }
    }
    if (bi < 0 || best > top) break;
    merges.push([bi, bj, best]);
    alive[bj] = 0;
    for (let k = 0; k < m; k++) M[bi][k] = M[k][bi] = Math.max(M[bi][k], M[bj][k]);
  }
  const near = new Int32Array(n);
  for (let c = 0; c < n; c++) {
    let bd = Infinity;
    for (let r = 0; r < m; r++) {
      const d = dist(lab[c], lab[rep[r]]);
      if (d < bd) { bd = d; near[c] = r; }
    }
  }
  const ramps = LEVELS.map((cut) => {
    if (cut <= 0) return Int32Array.from({ length: n }, (_, c) => c);
    const r = new Int32Array(m);
    for (let i = 0; i < m; i++) r[i] = i;
    const find = (a: number): number => {
      while (r[a] !== a) { a = r[a] = r[r[a]]; }
      return a;
    };
    merges.forEach(([a, b, h]) => { if (h <= cut + 1e-9) r[find(b)] = find(a); });
    const out = new Int32Array(n);
    for (let c = 0; c < n; c++) out[c] = find(near[c]);
    return out;
  });
  return { W, H, idx, cols, lab, line, ramps };
}

/** 一次点击的选区（[x, y] 列表）。level 1..5；claimed 为已被别处
 * 占用的格（1 = 不取，我方 handler 不传、保留原口径）。 */
export function smartWandRegion(
  P: SmartWandPrep,
  x: number,
  y: number,
  level: number,
  claimed?: Uint8Array,
): [number, number][] {
  const { W, H, idx, lab, line } = P;
  const N = W * H;
  const ramp = P.ramps[Math.max(1, Math.min(LEVELS.length, level | 0)) - 1];
  const free = (i: number) => idx[i] >= 0 && !(claimed && claimed[i]);
  if (x < 0 || y < 0 || x >= W || y >= H) return [];
  const s = y * W + x;
  if (!free(s)) return [];
  const want = ramp[idx[s]];
  const onLine = !!line[s];
  const inR = new Uint8Array(N);
  const st = [s];
  inR[s] = 1;
  const nb = (i: number) => {
    const cx = i % W;
    const o: number[] = [];
    if (cx > 0) o.push(i - 1);
    if (cx < W - 1) o.push(i + 1);
    if (i >= W) o.push(i - W);
    if (i < N - W) o.push(i + W);
    return o;
  };
  // 点中描边时沿描边漫水；否则同色阶非描边格漫水
  const ok = (j: number) => free(j) && ramp[idx[j]] === want && (onLine ? !!line[j] : !line[j]);
  let Ls = 0, cnt = 0;
  while (st.length) {
    const i = st.pop()!;
    Ls += lab[idx[i]][0];
    cnt++;
    for (const j of nb(i)) {
      if (!inR[j] && ok(j)) { inR[j] = 1; st.push(j); }
    }
  }
  if (!onLine) {
    const Lmean = Ls / cnt;
    // 描边归属：边缘暗格按 8 邻域多数决（本方 ≥ 对方亮色邻居才收）
    const ring = new Set<number>();
    for (let i = 0; i < N; i++) {
      if (inR[i] === 1) for (const j of nb(i)) if (!inR[j] && free(j)) ring.add(j);
    }
    const add: number[] = [];
    ring.forEach((j) => {
      const L = lab[idx[j]][0];
      if (L > Lmean - 0.06 && !line[j]) return;
      const jx = j % W, jy = (j / W) | 0;
      let mine = 0, other = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const qx = jx + dx, qy = jy + dy;
          if (qx < 0 || qy < 0 || qx >= W || qy >= H) continue;
          const q = qy * W + qx;
          if (inR[q]) mine++;
          else if (idx[q] >= 0 && !line[q] && lab[idx[q]][0] > L + 0.04) other++;
        }
      }
      if (mine >= other) add.push(j);
    });
    add.forEach((j) => { inR[j] = 2; });
  }
  // 小斑点：被选区基本包围的小连通域一并吞入
  let total = 0;
  for (let i = 0; i < N; i++) if (inR[i]) total++;
  const speck = Math.min(8, Math.max(2, Math.round(total * 0.04)));
  const seen = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (inR[i] || seen[i] || !free(i)) continue;
    const comp = [i], q = [i];
    seen[i] = 1;
    let mine = 0, other = 0, big = false;
    while (q.length) {
      const a = q.pop()!;
      const ax = a % W, ay = (a / W) | 0;
      if (ax === 0 || ay === 0 || ax === W - 1 || ay === H - 1) other++;
      for (const b of nb(a)) {
        if (inR[b]) mine++;
        else if (!free(b)) other++;
        else if (!seen[b]) {
          seen[b] = 1;
          q.push(b);
          comp.push(b);
          if (comp.length > speck) big = true;
        }
      }
      if (big) break;
    }
    if (!big && mine >= 3 * other && mine > 0) comp.forEach((a) => { inR[a] = 3; });
  }
  const out: [number, number][] = [];
  for (let i = 0; i < N; i++) if (inR[i]) out.push([i % W, (i / W) | 0]);
  return out;
}

export const SMART_WAND_MAX_LEVEL = LEVELS.length;
