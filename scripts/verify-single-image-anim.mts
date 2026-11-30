// verify-single-image-anim.mts — 单图动画烘焙器探针（bun 运行）
// 口径：原图唯一真相（帧色 ⊆ 原图色）、无位移时逐格恒等、
// 不在部件里的区域静止、弹簧部件比驱动部件相位滞后（稳态预解
// 的滞后必须真实出现）、多部件覆盖位移叠加、眨眼只动眼睛选区、
// 缺失标记如实报告、同输入同输出。
import { bakeSingleImageFrames, defaultSingleAnimConfig, type SingleAnimConfig } from '../src/lib/single-image-anim';
import type { PixelGrid, Sprite, SpriteMark } from '../src/lib/unified-types';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; } else { fail++; console.log(`✗ ${name}`); }
}
const eqGrid = (a: PixelGrid, b: PixelGrid) => JSON.stringify(a) === JSON.stringify(b);

const SKY = '#7ec8ff', LEAF = '#3fae4a', TRUNK = '#8a5a2b';
function treeScene(): { grid: PixelGrid; sprite: Pick<Sprite, 'marks'> } {
  const W = 20, H = 16;
  const g: (string | null)[][] = Array.from({ length: H }, () => Array(W).fill(SKY));
  for (let y = 1; y <= 7; y++) for (let x = 4; x <= 11; x++) g[y][x] = LEAF;
  for (let y = 8; y < H; y++) for (let x = 7; x <= 8; x++) g[y][x] = TRUNK;
  const marks: SpriteMark[] = [
    { id: 'm1', name: '树冠', kind: 'region', region: { by: 'color', color: LEAF, tolerance: 0 } },
    { id: 'm2', name: '树干', kind: 'region', region: { by: 'color', color: TRUNK, tolerance: 0 } },
  ];
  return { grid: g as PixelGrid, sprite: { marks } };
}
const { grid, sprite } = treeScene();
const baseCfg = (): SingleAnimConfig => ({
  ...defaultSingleAnimConfig(),
  frames: 24, fps: 12, breathAmp: 0, swayAmp: 3, windAmp: 0,
});

// 零幅度：全帧恒等
{
  const cfg = { ...baseCfg(), swayAmp: 0, parts: [{ markName: '树冠', mode: 'spring' as const, soft: 0.8, damp: -1, amp: 1, spread: 4 }] };
  const { frames, missingMarks } = bakeSingleImageFrames(grid, sprite, cfg);
  check('零幅度帧数 = 配置帧数', frames.length === 24);
  check('零幅度全帧与原图逐格相同', frames.every((f) => eqGrid(f, grid)));
  check('零幅度无缺失标记', missingMarks.length === 0);
}

// 弹簧树冠：调色板封闭、树干静止、树冠摆动、相位滞后于驱动
{
  const springCfg = { ...baseCfg(), parts: [{ markName: '树冠', mode: 'spring' as const, soft: 1, damp: -1, amp: 1, spread: 0 }] };
  const driverCfg = { ...baseCfg(), parts: [{ markName: '树冠', mode: 'driver' as const, soft: 1, damp: -1, amp: 1, spread: 0 }] };
  const spr = bakeSingleImageFrames(grid, sprite, springCfg).frames;
  const drv = bakeSingleImageFrames(grid, sprite, driverCfg).frames;
  const palette = new Set<string>();
  grid.forEach((row) => row.forEach((c) => { if (c) palette.add(c); }));
  check('弹簧帧只用原图调色板', spr.every((f) => f.every((row) => row.every((c) => c === null || palette.has(c)))));
  check('树干格全程静止', spr.every((f) => f[12][7] === TRUNK && f[15][8] === TRUNK));
  check('驱动帧 6：树冠右扩到 (14,4)', drv[6][4][14] === LEAF && grid[4][14] === SKY);
  check('驱动帧 18：树冠左扩到 (1,4)', drv[18][4][1] === LEAF);
  const centroidPeak = (frames: PixelGrid[]) => {
    const cents = frames.map((f) => {
      let sum = 0, cnt = 0;
      f.forEach((row) => row.forEach((c, x) => { if (c === LEAF) { sum += x; cnt++; } }));
      return cnt ? sum / cnt : 0;
    });
    return cents.indexOf(Math.max(...cents));
  };
  check('弹簧树冠重心峰值帧晚于驱动（相位滞后）', centroidPeak(spr) > centroidPeak(drv));
  check('弹簧帧与驱动帧不完全相同（弹簧不是照抄驱动）',
    spr.some((f, i) => !eqGrid(f, drv[i])));
}

// 位移叠加：两个 amp=1 驱动部件 == 一个 amp=2 驱动部件
{
  const one = { ...baseCfg(), parts: [{ markName: '树冠', mode: 'driver' as const, soft: 0, damp: -1, amp: 2, spread: 0 }] };
  const two = {
    ...baseCfg(),
    parts: [
      { markName: '树冠', mode: 'driver' as const, soft: 0, damp: -1, amp: 1, spread: 0 },
      { markName: '树冠', mode: 'driver' as const, soft: 0, damp: -1, amp: 1, spread: 0 },
    ],
  };
  const a = bakeSingleImageFrames(grid, sprite, one).frames;
  const b = bakeSingleImageFrames(grid, sprite, two).frames;
  check('覆盖位移叠加：1+1 部件 == 单个 amp=2 部件', a.every((f, i) => eqGrid(f, b[i])));
}

// 缺失标记如实报告 + 确定性
{
  const cfg = { ...baseCfg(), parts: [{ markName: '不存在', mode: 'spring' as const, soft: 0.5, damp: -1, amp: 1, spread: 0 }] };
  const r1 = bakeSingleImageFrames(grid, sprite, cfg);
  check('缺失标记进 missingMarks', r1.missingMarks.includes('不存在'));
  check('缺失标记时帧仍产出且恒等', r1.frames.length === 24 && r1.frames.every((f) => eqGrid(f, grid)));
  const cfg2 = { ...baseCfg(), parts: [{ markName: '树冠', mode: 'spring' as const, soft: 0.8, damp: -1, amp: 1, spread: 4 }] };
  const b1 = bakeSingleImageFrames(grid, sprite, cfg2).frames;
  const b2 = bakeSingleImageFrames(grid, sprite, cfg2).frames;
  check('同输入同输出（确定性）', b1.every((f, i) => eqGrid(f, b2[i])));
}

// 眨眼：只动眼睛选区
{
  const W = 16, H = 16;
  const SKIN = '#f0c8a0', WHITE = '#ffffff', IRIS = '#3a2415';
  const g: (string | null)[][] = Array.from({ length: H }, () => Array(W).fill(SKIN));
  for (let y = 5; y <= 8; y++) for (let x = 3; x <= 9; x++) g[y][x] = WHITE;
  for (let y = 6; y <= 7; y++) for (let x = 5; x <= 7; x++) g[y][x] = IRIS;
  const marks: SpriteMark[] = [
    { id: 'e1', name: '眼睛', kind: 'region', region: { by: 'rect', x: 3 / 16, y: 5 / 16, w: 7 / 16, h: 4 / 16 } },
  ];
  const cfg: SingleAnimConfig = {
    ...defaultSingleAnimConfig(),
    frames: 24, fps: 12, breathAmp: 0, swayAmp: 0, windAmp: 0,
    parts: [], eyeMarkName: '眼睛', blinkPeriodSec: 1.2,
  };
  const { frames, missingMarks } = bakeSingleImageFrames(g as PixelGrid, { marks }, cfg, 7);
  check('眨眼标记解析成功', missingMarks.length === 0);
  const eyeDiffers = frames.some((f) => !eqGrid(f, g as PixelGrid));
  check('眨眼使至少一帧与原图不同', eyeDiffers);
  check('眨眼不改选区外像素', frames.every((f) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const inEye = x >= 3 && x <= 9 && y >= 5 && y <= 8;
      if (!inEye && f[y][x] !== g[y][x]) return false;
    }
    return true;
  }));
}

console.log(`verify-single-image-anim: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
