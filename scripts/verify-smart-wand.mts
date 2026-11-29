// verify-smart-wand.mts — 智能魔棒（色阶选区）探针（bun 运行）
// 口径（移植 PixelBreath smartwand，逐式对齐、断言取其语义性质）：
// 1 级 = 精确同色（+ 被包围的高光斑点吞入）；高级把同色相的
// 高光→本色→阴影整条色阶一次选下；漫水不越描边（同色两部件被
// 描边隔开时互不串）；选区边缘的暗格按多数决归点击方（本色下
// 的阴影行、贴身描边都按此归属，是原算法的既定行为）；点中描
// 边时沿描边走、不吞两侧色块；暗色三家（藏青/黑/暗红）不互串。
import { smartWandPrepare, smartWandRegion } from '../src/lib/smart-wand';
import type { PixelGrid } from '../src/lib/unified-types';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; } else { fail++; console.log(`✗ ${name}`); }
}

const SKIN = '#f0c8a0';
const HI = '#5db9ff', BASE = '#2ea8ff', SHADE = '#1b5fa8';
const LINE = '#2a2a33', GLINT = '#ffffff';

// 14×12：部件 A（x2..6：y3 高光、y4..6 本色、y7 阴影，描边环
// x1..7/y2..8）、部件 B（x10..12 同色阶 + 描边），底为肤色，
// A 内 (4,5) 一格白色高光斑点
function scene(): PixelGrid {
  const W = 14, H = 12;
  const g: (string | null)[][] = Array.from({ length: H }, () => Array(W).fill(SKIN));
  const paintPart = (x0: number, x1: number) => {
    for (let x = x0; x <= x1; x++) {
      g[3][x] = HI;
      g[4][x] = BASE;
      g[5][x] = BASE;
      g[6][x] = BASE;
      g[7][x] = SHADE;
    }
    for (let x = x0 - 1; x <= x1 + 1; x++) { g[2][x] = LINE; g[8][x] = LINE; }
    for (let y = 2; y <= 8; y++) { g[y][x0 - 1] = LINE; g[y][x1 + 1] = LINE; }
  };
  paintPart(2, 6);
  paintPart(10, 12);
  g[5][4] = GLINT;
  return g as PixelGrid;
}
const g = scene();
const prep = smartWandPrepare(g);
const asSet = (cells: [number, number][]) => new Set(cells.map(([x, y]) => `${x},${y}`));
const has = (s: Set<string>, x: number, y: number) => s.has(`${x},${y}`);

// 1 级：精确同色 + 高光斑点吞入；不串 B、不吞肤色、高光行不成片
{
  const sel = asSet(smartWandRegion(prep, 4, 4, 1));
  check('L1 本色全选', has(sel, 4, 4) && has(sel, 2, 6) && has(sel, 6, 4));
  check('L1 吞入被包围的高光斑点', has(sel, 4, 5));
  check('L1 高光行不成片（(3,3)/(5,3) 不选）', !has(sel, 3, 3) && !has(sel, 5, 3));
  check('L1 不串到 B', !has(sel, 11, 4));
  check('L1 不吞肤色', !has(sel, 0, 0) && !has(sel, 8, 4));
}

// 4 级：整条色阶 + 描边归属，不串 B、不吞肤色
{
  const sel = asSet(smartWandRegion(prep, 4, 4, 4));
  check('L4 高光/本色/阴影/斑点全选',
    has(sel, 3, 3) && has(sel, 5, 3) && has(sel, 4, 4) && has(sel, 4, 7) && has(sel, 4, 5));
  check('L4 描边归点击方（A 上描边 (4,2) 收入）', has(sel, 4, 2));
  check('L4 不串到 B 的色阶', !has(sel, 11, 3) && !has(sel, 11, 4) && !has(sel, 11, 7));
  check('L4 不吞肤色背景', !has(sel, 0, 0) && !has(sel, 8, 4) && !has(sel, 13, 11));
  check('L4 不收 B 的描边', !has(sel, 9, 2) && !has(sel, 13, 4));
}

// 描边屏障：同色两块被整列黑线隔开（背景用远色），5 级也不串
{
  const W = 9, H = 5;
  const g2: (string | null)[][] = Array.from({ length: H }, () => Array(W).fill('#3a3f4a'));
  for (let y = 0; y < H; y++) g2[y][4] = '#101014';
  for (let y = 1; y <= 3; y++) {
    for (let x = 1; x <= 3; x++) g2[y][x] = BASE;
    for (let x = 5; x <= 7; x++) g2[y][x] = BASE;
  }
  const prep2 = smartWandPrepare(g2 as PixelGrid);
  const sel = asSet(smartWandRegion(prep2, 2, 2, 5));
  check('屏障：左块全选', has(sel, 1, 1) && has(sel, 3, 3) && has(sel, 2, 2));
  check('屏障：右块不串', !has(sel, 5, 2) && !has(sel, 7, 3));
}

// 暗色三家：藏青/黑/暗红相邻，3 级点击藏青不串另两家
{
  const W = 11, H = 5;
  const g3: (string | null)[][] = Array.from({ length: H }, () => Array(W).fill(SKIN));
  const blocks: [number, string][] = [[1, '#1b2a6b'], [4, '#101014'], [7, '#571c1c']];
  for (const [x0, c] of blocks) {
    for (let y = 1; y <= 3; y++) for (let x = x0; x <= x0 + 2; x++) g3[y][x] = c;
  }
  const prep3 = smartWandPrepare(g3 as PixelGrid);
  const sel = asSet(smartWandRegion(prep3, 2, 2, 3));
  check('暗色：藏青块全选', has(sel, 1, 1) && has(sel, 3, 3));
  check('暗色：不串黑块', !has(sel, 5, 2));
  check('暗色：不串暗红块', !has(sel, 8, 2));
}

// 点中描边：沿描边走，不吞两侧色块
{
  const sel = asSet(smartWandRegion(prep, 1, 4, 3));
  check('点描边：描边格被选', has(sel, 1, 4));
  check('点描边：不吞 A 的本色', !has(sel, 4, 4));
  check('点描边：不吞肤色', !has(sel, 0, 0));
}

// 透明格：点空返回空
{
  const g4: PixelGrid = [[null, '#ffffff'], ['#ffffff', '#ffffff']] as PixelGrid;
  const prep4 = smartWandPrepare(g4);
  check('点透明格返回空选区', smartWandRegion(prep4, 0, 0, 3).length === 0);
}

console.log(`verify-smart-wand: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
