// ============================================================
// 眨眼段（动态模式新段，PixelBreath 引入 2026-11-30）：不需要
// 闭眼图——在眼睛选区内逐帧合成眨眼与眼神。颜色全部从原图推断
// （移植 PixelBreath sprite_rig 的眨眼合成）：
//   肤色 = 眼睛正下方脸颊带的众数色；
//   睫毛色 = 每列最上方暗像素的众数色（眼睑线用它画）；
//   眼白 = 选区内亮色众数；虹膜 = 选区内最大暗连通域。
// 眼睑按列自上而下盖下（每列盖深 = (1−开合度) × 该列眼高，天然
// 贴合眼形），边界行落睫毛色；全闭时闭眼线落在眼高 62% 处。
// 睁眼时虹膜可按确定性周期在眼白范围内平移 1px（眼神），原位
// 补眼白。全部是 (像素, 选区, t, 种子) 的纯函数，无跨帧状态；
// 多实例只取第一个启用（firstBlinkParams，与宿主后处理同列）。
// 消费端：编辑器在 unified-render 部件像素定稿后、宿主后处理
// 之前接入；运行时包暂无选区合成通道，convert 给未进包警告。
// ============================================================

import type { PixelGrid, SpriteMark } from './unified-types';
import type { GlowMaskData } from './dynamic-patterns';
import { unpackMaskBits, resolveRegionCells } from './sprite-marks';
import { hostFxHash01, hostFxSeedOf } from './host-fx';

export type BlinkStyle = 'normal' | 'slow' | 'double' | 'sleepy';

/** 核心只依赖这组字段（DynamicPatternParams 的子集，结构兼容） */
export interface BlinkParamsLike {
  blinkEnabled: boolean;
  blinkPeriodSec: number;
  blinkCloseSec: number;
  blinkStyle: BlinkStyle | string;
  blinkGlanceEnabled: boolean;
  blinkGlanceSec: number;
  blinkMaskSource: 'color' | 'marked' | 'mark' | string;
  blinkMarkName: string;
  blinkPick: string;
  blinkTolerance: number;
  blinkMask?: GlowMaskData;
}

export function firstBlinkParams<T extends BlinkParamsLike>(list: readonly T[]): T | null {
  return list.find((p) => p.blinkEnabled) ?? null;
}

export const blinkSeedOf = hostFxSeedOf;

// ---- 选区（与发光段 glowMaskCells 同口径，字段换成本段的） ----

function normHex(c: string): string {
  const s = c.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return s;
}

export function blinkMaskCells(
  params: BlinkParamsLike,
  grid: PixelGrid,
  marks?: SpriteMark[],
): Uint8Array | null {
  if (!params.blinkEnabled) return null;
  const h = grid.length;
  const w = h > 0 ? grid[0].length : 0;
  if (!w || !h) return null;
  if (params.blinkMaskSource === 'mark') {
    if (!marks || !params.blinkMarkName) return null;
    return resolveRegionCells({ marks }, params.blinkMarkName, grid);
  }
  const cells = new Uint8Array(w * h);
  let any = false;
  if (params.blinkMaskSource === 'marked') {
    const m = params.blinkMask;
    if (!m || !m.w || !m.h) return null;
    const src = unpackMaskBits(m.bits, m.w * m.h);
    const mw = Math.min(w, m.w);
    const mh = Math.min(h, m.h);
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        if (src[y * m.w + x]) { cells[y * w + x] = 1; any = true; }
      }
    }
  } else {
    const pick = normHex(params.blinkPick || '');
    if (!pick.startsWith('#')) return null;
    const tol = Math.max(0, Math.min(1, params.blinkTolerance || 0));
    const pr = parseInt(pick.slice(1, 3), 16);
    const pg = parseInt(pick.slice(3, 5), 16);
    const pb = parseInt(pick.slice(5, 7), 16);
    const maxD = tol * 441.673; // sqrt(3)*255
    for (let y = 0; y < h; y++) {
      const row = grid[y];
      for (let x = 0; x < w; x++) {
        const c = row[x];
        if (!c) continue;
        const n = normHex(c);
        if (!n.startsWith('#')) continue;
        if (tol <= 0) {
          if (n === pick) { cells[y * w + x] = 1; any = true; }
        } else {
          const dr = parseInt(n.slice(1, 3), 16) - pr;
          const dg = parseInt(n.slice(3, 5), 16) - pg;
          const db = parseInt(n.slice(5, 7), 16) - pb;
          if (Math.sqrt(dr * dr + dg * dg + db * db) <= maxD) { cells[y * w + x] = 1; any = true; }
        }
      }
    }
  }
  return any ? cells : null;
}

// ---- 开合度曲线（时间的纯函数） ----

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (u: number) => { const t = clamp01(u); return t * t * (3 - 2 * t); };

/** 眨眼开合度 0..1（1 = 全睁，0 = 全闭）。周期带确定性抖动
 * （每周期起点按种子+周期序号哈希偏移，免得机械等距）；样式：
 * slow = 时长 ×1.8；double = 主眨后紧跟一次 85% 深的连眨；
 * sleepy = 基线半闭（0.55）且周期 ×1.5。 */
export function blinkOpennessAt(p: BlinkParamsLike, tSec: number, seed: number): number {
  const style = p.blinkStyle;
  const period = Math.max(0.5, p.blinkPeriodSec || 3.8) * (style === 'sleepy' ? 1.5 : 1);
  const closeDur = Math.max(0.08, p.blinkCloseSec || 0.24) * (style === 'slow' ? 1.8 : 1);
  const base = style === 'sleepy' ? 0.55 : 1;
  const k = Math.floor(tSec / period);
  const jitter = hostFxHash01(seed, k, 913) * Math.min(1.0, period * 0.25);
  const start = k * period + jitter;
  let o = base;
  const dip = (s: number, dur: number, depth: number) => {
    const u = (tSec - s) / dur;
    if (u < 0 || u > 1) return;
    const prof = u < 0.4 ? smooth(u / 0.4) : u > 0.6 ? 1 - smooth((u - 0.6) / 0.4) : 1;
    o = Math.min(o, base * (1 - depth * prof));
  };
  dip(start, closeDur, 1);
  if (style === 'double') dip(start + closeDur * 1.15, closeDur * 0.8, 0.85);
  return clamp01(o);
}

/** 眼神方向（确定性周期）：多半正视，偶尔向四边偏 1px */
export function blinkGlanceDirAt(p: BlinkParamsLike, tSec: number, seed: number): { dx: number; dy: number } {
  if (!p.blinkGlanceEnabled) return { dx: 0, dy: 0 };
  const g = Math.floor(tSec / Math.max(0.4, p.blinkGlanceSec || 2.4));
  const idx = Math.floor(hostFxHash01(seed, g, 517) * 7);
  switch (idx) {
    case 3: return { dx: 1, dy: 0 };
    case 4: return { dx: -1, dy: 0 };
    case 5: return { dx: 0, dy: 1 };
    case 6: return { dx: 0, dy: -1 };
    default: return { dx: 0, dy: 0 };
  }
}

// ---- 像素合成 ----

type Rgb = [number, number, number];
const lumOf = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function modeColor(colors: Rgb[]): Rgb | null {
  if (colors.length === 0) return null;
  const counts = new Map<string, { c: Rgb; n: number }>();
  for (const c of colors) {
    const key = `${c[0]},${c[1]},${c[2]}`;
    const e = counts.get(key);
    if (e) e.n++;
    else counts.set(key, { c, n: 1 });
  }
  let best: { c: Rgb; n: number } | null = null;
  for (const e of counts.values()) if (!best || e.n > best.n) best = e;
  return best ? best.c : null;
}

/** 把眨眼合成进一份 RGBA（返回新数组，不改入参）。mask 为 w×h
 * 的 0/1 选区；选区外像素永不写。推断不出肤色（眼下无不透明像
 * 素）时原样返回——宁可不眨，不发明颜色。 */
export function applyBlinkToRgba(
  data: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
  mask: Uint8Array,
  p: BlinkParamsLike,
  tSec: number,
  seed: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  if (w <= 0 || h <= 0 || mask.length < w * h) return out;
  // 选区几何与颜色采样
  let x0 = w, x1 = -1, y0 = h, y1 = -1, maskCount = 0;
  const maskColors: Rgb[] = [];
  const lums = new Float64Array(w * h).fill(-1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const a = data[i * 4 + 3];
      if (a === 0) continue;
      maskCount++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const c: Rgb = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
      maskColors.push(c);
      lums[i] = lumOf(c[0], c[1], c[2]);
    }
  }
  if (maskCount < 2 || x1 < 0) return out;
  // 虹膜 = 最大暗连通域（暗 = 亮度落在选区最暗 25% 亮度带内；
  // 按分位取阈值会在虹膜占比小时把眼白也算暗，故用极值带）
  const sortedLums = maskColors.map((c) => lumOf(c[0], c[1], c[2])).sort((a, b) => a - b);
  const darkThresh = sortedLums[0] + 0.25 * (sortedLums[sortedLums.length - 1] - sortedLums[0]);
  const iris = new Uint8Array(w * h);
  {
    const seen = new Uint8Array(w * h);
    let bestComp: number[] = [];
    for (let i = 0; i < w * h; i++) {
      if (!mask[i] || seen[i] || lums[i] < 0 || lums[i] > darkThresh) continue;
      const comp: number[] = [];
      const stack = [i];
      seen[i] = 1;
      while (stack.length) {
        const cur = stack.pop()!;
        comp.push(cur);
        const cx = cur % w, cy = (cur / w) | 0;
        for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]] as const) {
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const ni = ny * w + nx;
          if (!seen[ni] && mask[ni] && lums[ni] >= 0 && lums[ni] <= darkThresh) {
            seen[ni] = 1;
            stack.push(ni);
          }
        }
      }
      if (comp.length > bestComp.length) bestComp = comp;
    }
    for (const i of bestComp) iris[i] = 1;
  }
  const irisColors: Rgb[] = [];
  const scleraColors: Rgb[] = [];
  const lashColors: Rgb[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i] || lums[i] < 0) continue;
      const c: Rgb = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
      if (iris[i]) irisColors.push(c);
      if (lums[i] >= 170) scleraColors.push(c);
    }
  }
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      const i = y * w + x;
      if (mask[i] && lums[i] >= 0 && lums[i] < 120) {
        lashColors.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
        break; // 每列只取最上方暗像素
      }
    }
  }
  const irisRgb = modeColor(irisColors);
  const scleraRgb = modeColor(scleraColors) ?? modeColor(maskColors);
  const lashRgb = modeColor(lashColors) ?? irisRgb;
  // 肤色 = 眼下 3 行脸颊带的众数不透明色（带外扩 1 列）
  const cheekColors: Rgb[] = [];
  for (let y = y1 + 1; y <= Math.min(h - 1, y1 + 3); y++) {
    for (let x = Math.max(0, x0 - 1); x <= Math.min(w - 1, x1 + 1); x++) {
      const i = y * w + x;
      if (data[i * 4 + 3] > 0) cheekColors.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
    }
  }
  const skinRgb = modeColor(cheekColors);
  const o = blinkOpennessAt(p, tSec, seed);
  const setPx = (i: number, c: Rgb) => {
    out[i * 4] = c[0];
    out[i * 4 + 1] = c[1];
    out[i * 4 + 2] = c[2];
  };
  // 眼神：睁眼时虹膜整域在眼白内平移 1px（刚性平移的快照语义：
  // 新虹膜域 = 旧域逐格 +dir，只收落在选区内且原为眼白/虹膜的格；
  // 旧域未被新域覆盖的格补眼白。贴眼缘时新域会被眼白范围裁掉
  // 一截——虹膜滑到眼角被挡住，正是原机制的口径）
  const dir = blinkGlanceDirAt(p, tSec, seed);
  if (o > 0.85 && irisRgb && scleraRgb && (dir.dx !== 0 || dir.dy !== 0)) {
    const newIris = new Set<number>();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!iris[i]) continue;
        const tx = x + dir.dx, ty = y + dir.dy;
        if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
        const ti = ty * w + tx;
        if (!mask[ti] || lums[ti] < 0) continue;
        const tc: Rgb = [data[ti * 4], data[ti * 4 + 1], data[ti * 4 + 2]];
        if (iris[ti] || (tc[0] === scleraRgb[0] && tc[1] === scleraRgb[1] && tc[2] === scleraRgb[2])) {
          newIris.add(ti);
        }
      }
    }
    for (const ti of newIris) if (!iris[ti]) setPx(ti, irisRgb);
    for (let i = 0; i < w * h; i++) {
      if (iris[i] && !newIris.has(i)) setPx(i, scleraRgb);
    }
  }
  // 眼睑：逐列盖下（肤色），边界行落睫毛色
  if (o < 1 && skinRgb) {
    for (let x = x0; x <= x1; x++) {
      let top = -1, bottom = -1;
      for (let y = y0; y <= y1; y++) {
        const i = y * w + x;
        if (mask[i] && lums[i] >= 0) {
          if (top < 0) top = y;
          bottom = y;
        }
      }
      if (top < 0) continue;
      const colH = bottom - top + 1;
      const covered = Math.round((1 - o) * colH);
      if (covered <= 0) continue;
      for (let j = 0; j < covered && j < colH; j++) {
        const i = (top + j) * w + x;
        if (mask[i]) setPx(i, skinRgb);
      }
      if (lashRgb) {
        const lineY = covered < colH ? top + covered : top + Math.min(colH - 1, Math.round(colH * 0.62));
        const li = lineY * w + x;
        if (mask[li] && lums[li] >= 0) setPx(li, lashRgb);
      }
    }
  }
  return out;
}
