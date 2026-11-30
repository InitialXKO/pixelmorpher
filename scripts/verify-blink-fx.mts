// verify-blink-fx.mts — 眨眼段探针（bun 运行）
// 口径：开合度是时间的纯函数（全闭存在、困倦基线半闭、连眨两跌）；
// 合成只写选区内像素、颜色全从原图推断（肤色=眼下脸颊、睫毛=每列
// 最上暗色、虹膜=最大暗连通域）；推断不出肤色时不发明颜色；眼神
// 平移保虹膜色像素总数；convert 对眨眼实例给出未进包警告。
import {
  createDefaultCharacter,
  createDefaultNode,
  createDefaultCostumePiece,
  pxToSub,
  type Character,
  type DirectionIndex,
  type Sprite,
} from '../src/lib/unified-types';
import { defaultDynamicParams, type DynamicPatternInstance } from '../src/lib/dynamic-patterns';
import { packMaskBits } from '../src/lib/sprite-marks';
import {
  applyBlinkToRgba, blinkGlanceDirAt, blinkMaskCells, blinkOpennessAt,
  firstBlinkParams, type BlinkParamsLike,
} from '../src/lib/blink-fx';
import { pixelGridToRgba } from '../src/lib/host-fx';
import { convertCharacterToRuntimePackage } from '../src/lib/proc-runtime/convert';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; } else { fail++; console.log(`✗ ${name}`); }
}
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---- 合成脸：16×16 肌肤底，眼睛在行 5..8、列 3..9（白眼白 +
// 中央 3×3 深棕虹膜），眼下行 9..15 全是脸颊肤色 ----
const SKIN = '#f0c8a0';
const WHITE = '#ffffff';
const IRIS = '#3c2314';
const W = 16, H = 16;
const grid: (string | null)[][] = Array.from({ length: H }, () => Array(W).fill(SKIN));
for (let y = 5; y <= 8; y++) for (let x = 3; x <= 9; x++) grid[y][x] = WHITE;
for (let y = 6; y <= 7; y++) for (let x = 5; x <= 7; x++) grid[y][x] = IRIS;
const rgba = pixelGridToRgba(grid as never);
const eyeBits: boolean[] = Array(W * H).fill(false);
for (let y = 5; y <= 8; y++) for (let x = 3; x <= 9; x++) eyeBits[y * W + x] = true;

const baseParams: BlinkParamsLike = {
  blinkEnabled: true, blinkPeriodSec: 3.8, blinkCloseSec: 0.24, blinkStyle: 'normal',
  blinkGlanceEnabled: true, blinkGlanceSec: 0.9,
  blinkMaskSource: 'marked', blinkMarkName: '', blinkPick: '#ffffff', blinkTolerance: 0.35,
  blinkMask: { w: W, h: H, bits: packMaskBits(eyeBits) },
};
const mask = blinkMaskCells(baseParams, grid as never)!;
check('选区解析：手标掩码 = 眼睛 28 格', !!mask && mask.reduce((a, b) => a + b, 0) === 28);

// 取色选区：白色容差 0 只选眼白（18 格 = 28 − 虹膜 6 − 边缘？眼白 = 28−6=22 中心虹膜 2×3=6）
const pickMask = blinkMaskCells({ ...baseParams, blinkMaskSource: 'color', blinkTolerance: 0 }, grid as never)!;
check('选区解析：取色白色精确 = 眼白格数', !!pickMask && pickMask.reduce((a, b) => a + b, 0) === 22);

// ---- 开合度曲线 ----
{
  let minO = 1;
  for (let t = 0; t < 3.8; t += 0.01) minO = Math.min(minO, blinkOpennessAt(baseParams, t, 42));
  check(`开合度：一周期内达到全闭（min=${minO.toFixed(3)}）`, minO === 0);
  check('开合度：周期外远处为全睁', blinkOpennessAt(baseParams, 1.9, 42) > 0.99);
  const sleepy: BlinkParamsLike = { ...baseParams, blinkStyle: 'sleepy' };
  let maxSleepy = 0;
  for (let t = 0; t < 12; t += 0.05) maxSleepy = Math.max(maxSleepy, blinkOpennessAt(sleepy, t, 42));
  check(`开合度：困倦基线半闭（max=${maxSleepy.toFixed(2)} ≤ 0.56）`, maxSleepy <= 0.56);
  const dbl: BlinkParamsLike = { ...baseParams, blinkStyle: 'double' };
  let dips = 0, prevBelow = false;
  for (let t = 0; t < 3.8; t += 0.01) {
    const below = blinkOpennessAt(dbl, t, 42) < 0.2;
    if (below && !prevBelow) dips++;
    prevBelow = below;
  }
  check(`开合度：连眨一周期两跌（实测 ${dips}）`, dips === 2);
  check('firstBlinkParams 取第一个启用', firstBlinkParams([
    { ...baseParams, blinkEnabled: false }, baseParams,
  ]) === baseParams);
}

// ---- 合成：全闭帧 ----
{
  // 找到全闭时刻
  let tClosed = -1;
  for (let t = 0; t < 3.8; t += 0.005) {
    if (blinkOpennessAt(baseParams, t, 42) === 0) { tClosed = t; break; }
  }
  check('全闭时刻存在', tClosed >= 0);
  const out = applyBlinkToRgba(rgba.data, W, H, mask, baseParams, tClosed, 42);
  const px = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return [out[i], out[i + 1], out[i + 2], out[i + 3]];
  };
  const skinRgb = [0xf0, 0xc8, 0xa0];
  let allSkinOrLash = true;
  let lashCount = 0;
  for (let y = 5; y <= 8; y++) {
    for (let x = 3; x <= 9; x++) {
      const c = px(x, y);
      const isSkin = c[0] === skinRgb[0] && c[1] === skinRgb[1] && c[2] === skinRgb[2];
      const isLash = c[0] === 0x3c && c[1] === 0x23 && c[2] === 0x14;
      if (isLash) lashCount++;
      if (!isSkin && !isLash) allSkinOrLash = false;
      if (c[3] !== 255) allSkinOrLash = false;
    }
  }
  check('全闭：选区内只剩肤色与睫毛色、alpha 不变', allSkinOrLash);
  check(`全闭：有闭眼睫毛线（${lashCount} 格）`, lashCount >= 7);
  let outsideSame = true;
  for (let i = 0; i < W * H; i++) {
    if (mask[i]) continue;
    for (let k = 0; k < 4; k++) if (out[i * 4 + k] !== rgba.data[i * 4 + k]) outsideSame = false;
  }
  check('全闭：选区外像素逐字节不变', outsideSame);
}

// ---- 合成：睁眼无眼神 = 原图 ----
{
  const noGlance: BlinkParamsLike = { ...baseParams, blinkGlanceEnabled: false };
  const out = applyBlinkToRgba(rgba.data, W, H, mask, noGlance, 1.9, 42);
  check('睁眼且关眼神：逐字节等于原图', out.every((v, i) => v === rgba.data[i]));
}

// ---- 合成：眼神平移 ----
{
  // 扫出一个方向非零且当时全睁的时刻
  let tGlance = -1;
  let dir = { dx: 0, dy: 0 };
  for (let g = 0; g < 60 && tGlance < 0; g++) {
    const t = g * 0.9 + 0.45;
    const d = blinkGlanceDirAt(baseParams, t, 42);
    if ((d.dx !== 0 || d.dy !== 0) && blinkOpennessAt(baseParams, t, 42) > 0.99) { tGlance = t; dir = d; }
  }
  check(`眼神：存在非零方向时刻（t=${tGlance.toFixed(2)} dir=${dir.dx},${dir.dy}）`, tGlance >= 0);
  if (tGlance >= 0) {
    const out = applyBlinkToRgba(rgba.data, W, H, mask, baseParams, tGlance, 42);
    const countIris = (buf: Uint8ClampedArray | Uint8Array) => {
      let n = 0;
      for (let i = 0; i < W * H; i++) {
        if (buf[i * 4] === 0x3c && buf[i * 4 + 1] === 0x23 && buf[i * 4 + 2] === 0x14) n++;
      }
      return n;
    };
    check(`眼神：虹膜色像素总数守恒（${countIris(out)} = ${countIris(rgba.data)}）`,
      countIris(out) === countIris(rgba.data));
    let changed = 0;
    for (let i = 0; i < W * H * 4; i++) if (out[i] !== rgba.data[i]) changed++;
    check('眼神：确有像素被改写', changed > 0);
  }
}

// ---- 合成：眼下无肤色可推断 → 不动 ----
{
  const grid2: (string | null)[][] = Array.from({ length: H }, () => Array(W).fill(null));
  for (let y = 12; y <= 15; y++) for (let x = 3; x <= 9; x++) grid2[y][x] = WHITE;
  for (let y = 13; y <= 14; y++) for (let x = 5; x <= 7; x++) grid2[y][x] = IRIS;
  const rgba2 = pixelGridToRgba(grid2 as never);
  const bits2: boolean[] = Array(W * H).fill(false);
  for (let y = 12; y <= 15; y++) for (let x = 3; x <= 9; x++) bits2[y * W + x] = true;
  const mask2 = blinkMaskCells(
    { ...baseParams, blinkMask: { w: W, h: H, bits: packMaskBits(bits2) } }, grid2 as never)!;
  let tClosed = -1;
  for (let t = 0; t < 3.8; t += 0.005) {
    if (blinkOpennessAt(baseParams, t, 42) === 0) { tClosed = t; break; }
  }
  const out2 = applyBlinkToRgba(rgba2.data, W, H, mask2, baseParams, tClosed, 42);
  check('眼下无肤色：全闭时刻也不发明颜色（原样返回）', out2.every((v, i) => v === rgba2.data[i]));
}

// ---- convert：眨眼未进包警告 ----
{
  const ch = createDefaultCharacter('cb', '眨眼测试');
  const root = ch.nodes[ch.rootNodeId]!;
  const node = createDefaultNode('N', 'N');
  (node as unknown as { parentId: string }).parentId = ch.rootNodeId;
  const piece = createDefaultCostumePiece('slotN');
  const sprite: Sprite = {
    width: W, height: H, data: grid, plug: { x: pxToSub(8), y: pxToSub(4) },
  } as unknown as Sprite;
  piece.sprites[6 as DirectionIndex] = sprite;
  node.slot = piece;
  const inst: DynamicPatternInstance = {
    id: 'blink1', slot: '本体', enabled: true,
    params: {
      ...defaultDynamicParams(), emitEnabled: false,
      blinkEnabled: true, blinkMaskSource: 'marked',
      blinkMask: { w: W, h: H, bits: packMaskBits(eyeBits) },
    },
  };
  node.dynamicPatterns = [inst];
  ch.nodes['N'] = node;
  root.children.push('N');
  ch.costumeSets = [{ id: 'cs', name: '默认', pieces: { slotN: piece } } as unknown as Character['costumeSets'][number]];
  ch.activeCostumeSetId = 'cs';
  const pkg = convertCharacterToRuntimePackage(ch, undefined, { frameRate: 12, totalFrames: 24 });
  check('convert：眨眼未进包警告在列', pkg.warnings.some((x) => x.includes('眨眼段')));
}

console.log(`verify-blink-fx: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
