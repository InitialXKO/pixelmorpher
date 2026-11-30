// single-image-anim.ts — 单图动画烘焙器（PixelBreath 范式引入）
//
// 范式：原图是唯一真相，部件不拆成独立图——部件 = 精灵上的
// region 标记（掩码）；运动 = 单一驱动（呼吸起伏 + 虚拟摇摆）
// + 挂在驱动上的阻尼弹簧群（复用 dynamic-patterns 的周期稳态
// 预解 springSteadyPoses，纯函数查表）；阵风是先过弹簧的力；
// 逐帧用位移场逆映射重采样，只搬原图像素、不产生调色板外颜色。
// 眨眼复用 blink-fx（选区像素推断合成）。
//
// 适用（2026-11-30 用户补裁）：背景元素 / 无交互 NPC 的整图
// 帧动画；以及角色某个局部的整图运动（该局部不拆节点）。
// 不替代角色/人偶管线。
import { springSteadyPoses, type FollowPose } from './dynamic-patterns';
import { applyBlinkToRgba, type BlinkParamsLike } from './blink-fx';
import { pixelGridToRgba, rgbaToPixelGrid } from './host-fx';
import { resolveRegionCells } from './sprite-marks';
import type { PixelGrid, Sprite } from './unified-types';

/** 一个部件（= 一个 region 标记）的运动参数 */
export interface SingleAnimPartConfig {
  markName: string;
  /** driver = 主体：直接跟随驱动（呼吸掩码）；spring = 软部件：
   * 阻尼弹簧跟随驱动 + 阵风 */
  mode: 'driver' | 'spring';
  /** 柔软度 0..1（springPhysParams 映射：硬 3.2Hz → 软 0.7Hz） */
  soft: number;
  /** 阻尼比显式值，-1 = 按柔软度派生 */
  damp: number;
  /** 位移倍率（弹簧/驱动输出 × amp） */
  amp: number;
  /** 根→梢传播延迟（帧）：标记按行距根（顶行）分带，越梢的
   * 带输入越滞后，呈垂挂摆动感 */
  spread: number;
}

export interface SingleAnimConfig {
  /** 循环帧数（含第 0 帧 = 原图本身） */
  frames: number;
  fps: number;
  /** 呼吸起伏幅度（px，纵向 0→amp→0 一圈） */
  breathAmp: number;
  /** 摇摆幅度（px，横向正弦） */
  swayAmp: number;
  /** 阵风幅度（px，只过弹簧部件，包络信号） */
  windAmp: number;
  parts: SingleAnimPartConfig[];
  /** 眨眼用的 region 标记名，'' = 不眨眼 */
  eyeMarkName: string;
  blinkPeriodSec: number;
  blinkStyle: 'normal' | 'slow' | 'double' | 'sleepy';
}

export function defaultSingleAnimConfig(): SingleAnimConfig {
  return {
    frames: 24,
    fps: 12,
    breathAmp: 1,
    swayAmp: 1,
    windAmp: 0,
    parts: [],
    eyeMarkName: '',
    blinkPeriodSec: 3.8,
    blinkStyle: 'normal',
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function normalizeSingleAnimConfig(c: SingleAnimConfig): SingleAnimConfig {
  return {
    frames: Math.round(clamp(c.frames || 24, 4, 96)),
    fps: clamp(c.fps || 12, 4, 30),
    breathAmp: clamp(c.breathAmp || 0, 0, 6),
    swayAmp: clamp(c.swayAmp || 0, 0, 6),
    windAmp: clamp(c.windAmp || 0, 0, 8),
    parts: (c.parts ?? []).map((p) => ({
      markName: String(p.markName ?? ''),
      mode: p.mode === 'driver' ? 'driver' : 'spring',
      soft: clamp(p.soft ?? 0.55, 0, 1),
      damp: p.damp === undefined ? -1 : clamp(p.damp, -1, 1.5),
      amp: clamp(p.amp ?? 1, 0, 3),
      spread: clamp(p.spread ?? 3, 0, 12),
    })),
    eyeMarkName: String(c.eyeMarkName ?? ''),
    blinkPeriodSec: clamp(c.blinkPeriodSec || 3.8, 1.2, 12),
    blinkStyle: (['normal', 'slow', 'double', 'sleepy'] as const).includes(c.blinkStyle) ? c.blinkStyle : 'normal',
  };
}

/** 单一驱动的一圈位姿样本：x = 摇摆正弦，y = 呼吸起伏
 * （0→amp→0），a = 0。阵风包络单独成信号，只喂弹簧部件。 */
export function singleAnimDriverSamples(cfg: SingleAnimConfig): { pose: FollowPose[]; gust: number[] } {
  const n = cfg.frames;
  const pose: FollowPose[] = [];
  const gust: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = (2 * Math.PI * i) / n;
    pose.push({
      x: cfg.swayAmp * Math.sin(p),
      y: cfg.breathAmp * (0.5 - 0.5 * Math.cos(p)),
      a: 0,
    });
    const s = Math.sin(2 * p + 1.3);
    gust.push(cfg.windAmp * (s > 0 ? s * s * s : 0));
  }
  return { pose, gust };
}

function rotateSamples(samples: FollowPose[], shift: number): FollowPose[] {
  const n = samples.length;
  if (n === 0 || shift % n === 0) return samples;
  const s = ((shift % n) + n) % n;
  return samples.map((_, i) => samples[(i - s + n) % n]);
}

/** 一个部件在每帧、每行带上的位移：返回 [frame][band] = {dx, dy}。
 * 行带按掩码行距根（最小行）的距离分，带数 ≤ 6；带越靠梢，
 * 输入样本旋转滞后越多（spread 帧在根→梢间均摊）。 */
function partBandOffsets(
  cfg: SingleAnimConfig,
  part: SingleAnimPartConfig,
  yMin: number,
  yMax: number,
  driver: { pose: FollowPose[]; gust: number[] },
): { dx: number; dy: number }[][] {
  const n = cfg.frames;
  const height = Math.max(1, yMax - yMin + 1);
  const bands = Math.min(6, height);
  const input: FollowPose[] = driver.pose.map((p, i) => ({
    x: p.x + (part.mode === 'spring' ? driver.gust[i] : 0),
    y: p.y,
    a: 0,
  }));
  const out: { dx: number; dy: number }[][] = [];
  for (let f = 0; f < n; f++) out.push([]);
  for (let b = 0; b < bands; b++) {
    const shift = bands <= 1 ? 0 : Math.round((part.spread * b) / (bands - 1));
    const shifted = rotateSamples(input, shift);
    const poses = part.mode === 'spring'
      ? springSteadyPoses(shifted, cfg.fps, part.soft, part.damp)
      : shifted;
    for (let f = 0; f < n; f++) {
      out[f][b] = { dx: poses[f].x * part.amp, dy: poses[f].y * part.amp };
    }
  }
  return out;
}

export interface SingleAnimBakeResult {
  /** frames 张帧图（含第 0 帧）；第 0 帧在无位移时与原图逐格相同 */
  frames: PixelGrid[];
  /** 配置里命名了但解析不到的标记（不存在/空选区） */
  missingMarks: string[];
}

/** 烘焙一圈单图动画。grid = 原图；sprite 只用于按名解析
 * region 标记（marks）。纯函数：同输入同输出。 */
export function bakeSingleImageFrames(
  grid: PixelGrid,
  sprite: Pick<Sprite, 'marks'>,
  rawCfg: SingleAnimConfig,
  blinkSeed = 1,
): SingleAnimBakeResult {
  const cfg = normalizeSingleAnimConfig(rawCfg);
  const h = grid.length;
  const w = h > 0 ? grid[0].length : 0;
  const missingMarks: string[] = [];
  if (!w || !h) return { frames: [], missingMarks };
  const n = cfg.frames;
  const driver = singleAnimDriverSamples(cfg);

  // 位移场：disp[f][i] = 该格在第 f 帧的总位移。掩码格取自身
  // 部件位移（多部件覆盖同一格取叠加）；掩码外的格若距掩码
  // ≤ 全场最大位移 + 1（光晕），取最近掩码格的总位移——否则
  // 逆映射永远采不到被移出掩码轮廓的像素，部件只能在自己
  // 轮廓里缩动、扩不出去。光晕取「最近掩码格的总位移」使
  // 叠加口径内外一致。
  const dispX = new Float32Array(n * w * h);
  const dispY = new Float32Array(n * w * h);
  const covered = new Uint8Array(w * h);
  const coveredIdx: number[] = [];
  for (const part of cfg.parts) {
    if (!part.markName) continue;
    const cells = resolveRegionCells(sprite, part.markName, grid);
    if (!cells) { missingMarks.push(part.markName); continue; }
    let yMin = h, yMax = -1, any = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (cells[y * w + x]) { any = true; if (y < yMin) yMin = y; if (y > yMax) yMax = y; }
      }
    }
    if (!any) { missingMarks.push(part.markName); continue; }
    const bands = partBandOffsets(cfg, part, yMin, yMax, driver);
    const bandCount = bands[0].length;
    const height = Math.max(1, yMax - yMin + 1);
    for (let y = yMin; y <= yMax; y++) {
      const b = Math.min(bandCount - 1, Math.floor(((y - yMin) / height) * bandCount));
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!cells[i]) continue;
        if (!covered[i]) { covered[i] = 1; coveredIdx.push(i); }
        for (let f = 0; f < n; f++) {
          dispX[f * w * h + i] += bands[f][b].dx;
          dispY[f * w * h + i] += bands[f][b].dy;
        }
      }
    }
  }
  // 光晕（逐帧、前向落点）：无掩码格只有落在某掩码格当帧的
  // 落点 disc 内（|格 − (掩码格 + 当帧位移)| ≤ 1.5）时才继承
  // 该格位移——即「材料这一帧会到达这里」才按材料的位移采样；
  // 落点之外的静止材料（如树冠下方的树干）不被拖动。
  if (coveredIdx.length > 0) {
    for (let f = 0; f < n; f++) {
      const base = f * w * h;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (covered[i]) continue;
          let best = -1, bestD = Infinity;
          for (const mi of coveredIdx) {
            const fx = dispX[base + mi], fy = dispY[base + mi];
            if (Math.abs(fx) < 0.01 && Math.abs(fy) < 0.01) continue;
            const lx = (mi % w) + fx, ly = ((mi / w) | 0) + fy;
            const d = Math.hypot(x - lx, y - ly);
            if (d <= 1.5 && d < bestD) { bestD = d; best = mi; }
          }
          if (best >= 0) {
            dispX[base + i] = dispX[base + best];
            dispY[base + i] = dispY[base + best];
          }
        }
      }
    }
  }

  // 眨眼选区（原位合成；眼睛同时挂弹簧部件且位移大时不跟随）
  let eyeCells: Uint8Array | null = null;
  let blinkParams: BlinkParamsLike | null = null;
  if (cfg.eyeMarkName) {
    eyeCells = resolveRegionCells(sprite, cfg.eyeMarkName, grid);
    if (!eyeCells) missingMarks.push(cfg.eyeMarkName);
    else {
      blinkParams = {
        blinkEnabled: true,
        blinkPeriodSec: cfg.blinkPeriodSec,
        blinkCloseSec: 0.24,
        blinkStyle: cfg.blinkStyle,
        blinkGlanceEnabled: false,
        blinkGlanceSec: 2.4,
        blinkMaskSource: 'mark',
        blinkMarkName: cfg.eyeMarkName,
        blinkPick: '#ffffff',
        blinkTolerance: 0.35,
      };
    }
  }

  const frames: PixelGrid[] = [];
  for (let f = 0; f < n; f++) {
    const out: PixelGrid = new Array(h);
    for (let y = 0; y < h; y++) {
      const row: (string | null)[] = new Array(w);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const sx = Math.round(x - dispX[f * w * h + i]);
        const sy = Math.round(y - dispY[f * w * h + i]);
        row[x] = sx >= 0 && sx < w && sy >= 0 && sy < h ? grid[sy][sx] : null;
      }
      out[y] = row;
    }
    if (eyeCells && blinkParams) {
      const rgba = pixelGridToRgba(out);
      const blinked = applyBlinkToRgba(rgba.data, w, h, eyeCells, blinkParams, f / cfg.fps, blinkSeed);
      frames.push(rgbaToPixelGrid(blinked, w, h));
    } else {
      frames.push(out);
    }
  }
  return { frames, missingMarks };
}
