// 程序化运行时接线校验（纯逻辑，无 DOM/WebGL）：
// A) 参数化外观 preset 形状（compileTile mask 约定：255 外 / R 档位）
// B) 表演图采样翻译（度→弧度取负、dy 取负、含不支持节点仍可翻译）
// C) 行为图结构翻译（节点 1:1 进包、gait 点名不支持、通道丢弃点名）
// D) 运行时求值器语义（与主系统 eval 对齐：pendulum/var/hold/nodeRef/曲线）
// E) 转换器：参数化 piece 进包、行为图按 slotKey 进包、表演烘焙、warnings 点名
import assert from 'node:assert/strict';
import type { Character, UnifiedNode } from '../src/lib/unified-types';
import type { BlueprintGraph } from '../src/lib/blueprint/ir';
import { SURFACE_PRESETS } from '../src/lib/proc-runtime/surfaces';
import { createDefaultParametricAppearance } from '../src/lib/proc-runtime/surfaces';
import { translatePerformanceGraph, translateBehaviorGraph } from '../src/lib/proc-runtime/graph-translate';
import { dialectOf } from '../src/lib/proc-runtime/dialect';
import { createRuntimeEvaluator } from '../src/lib/proc-runtime/eval-src';
import { convertCharacterToRuntimePackage } from '../src/lib/proc-runtime/convert';
import { createDefaultCostumePiece, frameYAxisWorld, directionTrig } from '../src/lib/unified-types';
import { computeWorldTransforms } from '../src/lib/unified-render';
import { createSurfaceBaker } from '../src/lib/proc-runtime/bake-src';
import { PATTERN_TEMPLATES, instantiatePattern } from '../src/lib/proc-runtime/pattern-templates';
import type { SurfaceGraph } from '../src/lib/unified-types';

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log('✓', name);
}

// ---------- A) preset 形状约定 ----------
{
  const layers = SURFACE_PRESETS['纵向渐变']();
  const first = layers[0];
  check('A1 预设首层是 inside 全覆盖（slot=最暗档 1）', 'mask' in first && first.mask.m === 'inside' && first.slot === 1);
  const hasEdge = layers.some((l) => 'mask' in l && l.mask.m === 'edge');
  check('A2 预设不含 edge 层（甲：描边归 OUTLINE 枚举，层程序只管面内）', !hasEdge);
  const bumpLayers = SURFACE_PRESETS['穹光（bump）']();
  check('A3 穹光预设含 bumpForm 层（连续公式烘焙为档位）', bumpLayers.some((l) => 'bumpForm' in l && l.bumpForm === 'dome'));
  const appearance = createDefaultParametricAppearance();
  check('A4 默认外观带四枚举字段', 'light' in appearance && 'outline' in appearance && 'rim' in appearance && 'glint' in appearance);
}

// ---------- B) 表演图采样翻译 ----------
const spinGraph: BlueprintGraph = {
  version: 1,
  outputId: 'out',
  nodes: [
    { id: 't', type: 'time', inputs: {}, params: {}, ui: { x: 0, y: 0 } },
    {
      id: 'kf', type: 'keyframes',
      inputs: { t: { nodeId: 't', output: 'out' } },
      params: { frames: '[0,1]', values: '[0,60]', interpolation: 'linear' },
      ui: { x: 0, y: 0 },
    },
    { id: 'pm', type: 'pixelate', inputs: {}, params: {}, ui: { x: 0, y: 0 } },
    {
      id: 'out', type: 'transform',
      inputs: { rotation: { nodeId: 'kf', output: 'out' } },
      params: {}, ui: { x: 0, y: 0 },
    },
  ],
};
{
  const res = translatePerformanceGraph(spinGraph, 'torso', 1, 'p_');
  check('B1 含不支持节点（pixelate）时表演图仍可采样翻译', res.ok);
  check('B2 方言报告 pixelate=unsupported、keyframes=direct', res.typeReport.pixelate === 'unsupported' && res.typeReport.keyframes === 'direct');
  const curve = res.nodes.find((n) => n.type === 'curve');
  check('B3 采样产出曲线节点', !!curve && curve.type === 'curve');
  if (curve && curve.type === 'curve') {
    const end = curve.points[curve.points.length - 1];
    check('B4 曲线末值 = -60 度 → -π/3 弧度', Math.abs(end[1] - (-Math.PI / 3)) < 0.02);
  }
  const tr = res.nodes.find((n) => n.type === 'transform');
  check('B5 transform.units=runtime（采样路已换算）', !!tr && tr.type === 'transform' && tr.units === 'runtime');
}

// ---------- C) 行为图结构翻译 ----------
const gaitBehaviorGraph: BlueprintGraph = {
  version: 1,
  outputId: 'out',
  nodes: [
    { id: 'ph', type: 'var', inputs: {}, params: { name: 'phase', default: 0 }, ui: { x: 0, y: 0 } },
    {
      id: 'pend', type: 'pendulum',
      inputs: { t: { nodeId: 'ph', output: 'out' } },
      params: { amplitude: 30, period: 1 },
      ui: { x: 0, y: 0 },
    },
    { id: 'g', type: 'gait', inputs: {}, params: {}, ui: { x: 0, y: 0 } },
    {
      id: 'out', type: 'transform',
      inputs: {
        rotation: { nodeId: 'pend', output: 'outRotation' },
        translateZ: { nodeId: 'pend', output: 'out' },
      },
      params: {}, ui: { x: 0, y: 0 },
    },
  ],
};
{
  check('C1 方言按语境分：pendulum 在行为=direct、在表演=sample', dialectOf('pendulum', 'behavior') === 'direct' && dialectOf('pendulum', 'performance') === 'sample');
  check('C2 方言：gait 行为=unsupported、nodeRef 行为=direct', dialectOf('gait', 'behavior') === 'unsupported' && dialectOf('nodeRef', 'behavior') === 'direct');
  const res = translateBehaviorGraph(gaitBehaviorGraph, 'legL', 'b_', (id) => id);
  check('C3 行为图结构翻译成功（有 transform 输出）', res.ok);
  const pend = res.nodes.find((n) => n.id === 'b_pend');
  check('C4 pendulum 节点 1:1 进包且连边已加前缀', !!pend && pend.type === 'pendulum'
    && (pend as { inputs?: Record<string, { n: string }> }).inputs?.t?.n === 'b_ph');
  check('C5 gait 节点点名不支持', res.warnings.some((w) => w.includes('gait') && w.includes('不支持')));
  check('C6 translateZ 通道点名丢弃', res.warnings.some((w) => w.includes('translateZ')));
  const tr = res.nodes.find((n) => n.type === 'transform');
  check('C7 transform.units=main 且 angleFrom 指 pendulum.outRotation',
    !!tr && tr.type === 'transform' && tr.units === 'main' && tr.angleFrom?.n === 'b_pend' && tr.angleFrom?.o === 'outRotation');
}

// ---------- D) 运行时求值器语义 ----------
{
  const evaluate = createRuntimeEvaluator();
  const res = translateBehaviorGraph(gaitBehaviorGraph, 'legL', 'b_', (id) => id);
  const graph = { context: 'behavior' as const, nodes: res.nodes };
  // phase=0.25 圈、period=1 圈 → pendulum 相位 π/2 → 30°；units=main → angle=-30°=-π/6
  const out1 = evaluate(graph, { tSec: 0, vars: { phase: 0.25 } });
  check('D1 行为图求值：phase 驱动 pendulum，角度换算 -π/6', Math.abs((out1.get('legL')?.angle ?? 0) - (-Math.PI / 6)) < 1e-9);
  const out2 = evaluate(graph, { tSec: 0, vars: { phase: 0.75 } });
  check('D2 phase=0.75 圈 → +π/6（反相）', Math.abs((out2.get('legL')?.angle ?? 0) - (Math.PI / 6)) < 1e-9);

  // hold：trigger 上升沿冻结
  const holdGraph = {
    context: 'behavior' as const,
    nodes: [
      { id: 'v', type: 'var', params: { name: 'x' }, inputs: {} },
      { id: 'trig', type: 'var', params: { name: 'go' }, inputs: {} },
      { id: 'h', type: 'hold', params: {}, inputs: { input: { n: 'v' }, trigger: { n: 'trig' } } },
      { id: 'tr', type: 'transform', part: 'p', units: 'main' as const, dxFrom: { n: 'h' } },
    ],
  };
  const state = new Map();
  const r1 = evaluate(holdGraph, { vars: { x: 5, go: 0 }, nodeState: state });
  const r2 = evaluate(holdGraph, { vars: { x: 9, go: 1 }, nodeState: state });
  const r3 = evaluate(holdGraph, { vars: { x: 99, go: 0 }, nodeState: state });
  check('D3 hold 未触发直通 / 触发冻结 / 触发后保持',
    r1.get('p')?.dx === 5 && r2.get('p')?.dx === 9 && r3.get('p')?.dx === 9);

  // nodeRef：读 nodeOutputs（主系统单位直通，进 transform 才换算）
  const refGraph = {
    context: 'behavior' as const,
    nodes: [
      { id: 'nr', type: 'nodeRef', params: { nodeId: 'head', output: 'rotation' }, inputs: {} },
      { id: 'tr', type: 'transform', part: 'hat', units: 'main' as const, angleFrom: { n: 'nr' } },
    ],
  };
  const nodeOutputs = new Map([['head', { rotation: 20, translateX: 0, translateY: 0, scaleX: 1, scaleY: 1 }]]);
  const r4 = evaluate(refGraph, { nodeOutputs });
  check('D4 nodeRef 读上一遍输出 20° → -π/9', Math.abs((r4.get('hat')?.angle ?? 0) - (-20 * Math.PI / 180)) < 1e-9);

  // 表演曲线图（采样产物）在同一求值器上
  const perfRes = translatePerformanceGraph(spinGraph, 'torso', 1, 'p_');
  const perfOut = evaluate({ context: 'performance', nodes: perfRes.nodes }, { u: 1 });
  check('D5 表演图 u=1 → angle=-π/3（与采样口径一致）', Math.abs((perfOut.get('torso')?.angle ?? 0) - (-Math.PI / 3)) < 0.02);

  // keyframes 边界钳制（主系统语义）
  const kfGraph = {
    context: 'behavior' as const,
    nodes: [
      { id: 'k', type: 'keyframes', params: { frames: '[0,0.5]', values: '[3,7]', interpolation: 'linear' }, inputs: {} },
      { id: 'tr', type: 'transform', part: 'p', units: 'runtime' as const, dxFrom: { n: 'k' } },
    ],
  };
  check('D6 keyframes t=0 取首值 3（time 缺省）',
    evaluate(kfGraph, { tSec: 0 }).get('p')?.dx === 3);
}

// ---------- E) 转换器 ----------
function makeNode(id: string, name: string, slotKey: string | null, parentId?: string): UnifiedNode {
  return {
    id, name, parentId,
    role: 'bone',
    slot: slotKey ? { slotKey } : undefined,
    transform: { x: 0, y: 0, angle: 0, variantIndex: 2, stretch: 1 },
    attachment: { type: 'fixed' },
    sockets: [],
    tracks: {},
    modifiers: [],
    children: [],
    sprite: undefined as never,
  } as unknown as UnifiedNode;
}
{
  const ch = {
    id: 'ch1', name: '测试骑士',
    nodes: {
      torso: makeNode('torso', '躯干', 'torso'),
      hat: makeNode('hat', '帽子', null, 'torso'),
      arm: makeNode('arm', '手臂', null, 'torso'),
    },
    rootNodeId: 'torso',
    rootNodeIds: ['torso'],
    costumeSets: [{
      id: 'set1', name: '默认',
      pieces: {
        torso: { nodeId: 'torso', zIndex: 0, parametric: createDefaultParametricAppearance() },
        arm: { ...createDefaultCostumePiece('arm'), parametric: createDefaultParametricAppearance() },
      },
    }],
    activeCostumeSetId: 'set1',
    variants: { '0': '东', '2': '西' },
    behaviorGraphs: { torso: gaitBehaviorGraph, hat: gaitBehaviorGraph, arm: gaitBehaviorGraph },
    performances: [{
      id: 'perf1', name: '斩击', trigger: 'attack', duration: 1, enabled: true,
      mode: 'override', envelopeIn: 0.1, envelopeOut: 0.2,
      maskNodeIds: ['torso'], graphs: { torso: spinGraph },
    }],
  } as unknown as Character;

  const pkg = convertCharacterToRuntimePackage(ch);
  check('E1 包格式标识', pkg.format === 'procedural-pixel-runtime-1');
  check('E2 参数化部件进包', pkg.parts.some((p) => p.key === 'torso' && p.base.shapeKind === 'rect'));
  const graphs = pkg.behavior.graphs;
  check('E3 行为图按 slotKey 进包', !!graphs.torso && graphs.torso.context === 'behavior');
  check('E4 行为图含结构翻译的 pendulum 节点', graphs.torso.nodes.some((n) => n.type === 'pendulum'));
  check('E5 表演进包且触发键映射 KeyJ', pkg.performances.length === 1 && (pkg.performances[0] as { triggerKey?: string }).triggerKey === 'KeyJ');
  const perfNodes = pkg.performances[0].graph.nodes;
  check('E6 表演图 context=performance 且含曲线', pkg.performances[0].graph.context === 'performance' && perfNodes.some((n) => n.type === 'curve'));
  check('E7 无 slot 节点（帽子）的行为图以 nodeId 为键进包（产品回退口径）', 'hat' in graphs);
  check('E10 无 slot 节点（手臂）的参数化件以 nodeId 为键进包', pkg.parts.some((p) => p.key === 'arm'));
  check('E11 无 slot 节点（手臂）的行为图进包', 'arm' in graphs);
  check('E12 无「有参数化外观但无对应节点」误报', !pkg.warnings.some((w) => w.includes('无对应节点')));
  check('E8 变体：部件带根向空覆盖（编辑器 2 → 运行时编号 4，走统一镜像）', pkg.parts.some((p) => p.key === 'torso' && p.variants && 4 in p.variants));

  const empty = convertCharacterToRuntimePackage({
    id: 'e', name: '空', nodes: {}, rootNodeIds: [], costumeSets: [], variants: {},
  } as unknown as Character);
  check('E9 空角色行为图为空对象（不报错）', Object.keys(empty.behavior.graphs).length === 0);
}

// ---------- F) 表面 DAG 烘焙语义 ----------
{
  const baker = createSurfaceBaker();
  const shape = { kind: 'rect', size: [36, 28] as [number, number], roundness: 0.1 };
  const tiersOf = (data: Uint8Array) => {
    const s = new Set<number>();
    for (let i = 0; i < data.length; i += 4) s.add(data[i]);
    return s;
  };
  const scales = PATTERN_TEMPLATES.find((t) => t.id === 'scales')!;
  const g1 = instantiatePattern(scales);
  const t1 = baker.compileTileDAG(shape, g1);
  const tiers1 = tiersOf(t1.data);
  check('F1 鳞片烘焙多档位（含鳞体 3 与亮边 5）', tiers1.has(3) && tiers1.has(5) && tiers1.has(2));
  const t1b = baker.compileTileDAG(shape, instantiatePattern(scales));
  check('F2 同图重复烘焙逐字节确定', Buffer.from(t1.data).equals(Buffer.from(t1b.data)));
  const g2 = instantiatePattern(scales);
  g2.params!.cw = 16;
  const t2 = baker.compileTileDAG(shape, g2);
  check('F3 模板参数生效（鳞宽 10→16 图案变化）', !Buffer.from(t1.data).equals(Buffer.from(t2.data)));
  const wood = PATTERN_TEMPLATES.find((t) => t.id === 'wood')!;
  const gw = instantiatePattern(wood);
  const tw = baker.compileTileDAG(shape, gw);
  const gw0 = instantiatePattern(wood);
  gw0.params!.warp = 0;
  const tw0 = baker.compileTileDAG(shape, gw0);
  check('F4 warp 坐标扭曲生效（木纹 warp=3 与 warp=0 不同）', !Buffer.from(tw.data).equals(Buffer.from(tw0.data)));
  check('F5 木纹含纹线档 2 与结眼档 1 或纹线', tiersOf(tw.data).has(2));
}

// ---------- G) 模板库全量校验 ----------
{
  const baker = createSurfaceBaker();
  const shape = { kind: 'rect', size: [40, 32] as [number, number], roundness: 0.15 };
  // 含 ref 的组合模板按真实管线先展开再烘（烘焙器不认 ref）
  const { expandSurfaceGraph: expG, subgraphLibraryOf: subG, graphHasRefs: hasRefG } = await import('../src/lib/proc-runtime/graph-expand');
  const LE_G = await import('../src/lib/library-entries');
  const libG = subG(LE_G.surfaceLibEntriesOf(LE_G.allLibraryEntries()));
  check('G1 模板数量 ≥ 22', PATTERN_TEMPLATES.length >= 22);
  for (const t of PATTERN_TEMPLATES) {
    const g0 = instantiatePattern(t);
    const ids = new Set(g0.nodes.map((x) => x.id));
    const refsOk = g0.nodes.every((x) => Object.values(x.inputs ?? {}).every((r) => ids.has(r)))
      && g0.writes.every((x) => ids.has(x.from));
    const paramKeys = new Set(t.params.map((p) => p.key));
    // $phase / $phaseDeg 是求值器注入的保留参数（动态表面 D1），不要求模板定义
    const dollarOk = JSON.stringify(g0.nodes).match(/"\$[a-zA-Z]+"/g)?.every((s) => {
      const k = s.slice(2, -1);
      return paramKeys.has(k) || k === 'phase' || k === 'phaseDeg';
    }) ?? true;
    check(`G2 模板 ${t.name}：引用完整 + $参数有定义`, refsOk && dollarOk);
    const g = hasRefG(g0) ? expG(g0, libG).graph : g0;
    const tile = baker.compileTileDAG(shape, g);
    const tiers = new Set<number>();
    let rangeOk = true;
    for (let i = 0; i < tile.data.length; i += 4) {
      const v = tile.data[i];
      if (!((v >= 0 && v <= 7) || v === 254 || v === 255)) rangeOk = false;
      if (v <= 7) tiers.add(v);
    }
    check(`G3 模板 ${t.name}：烘焙非退化（≥2 内部档位、值域合法）`, rangeOk && tiers.size >= 2);
  }
  // 转换器透传 surfaceGraph
  const appWithGraph = { ...createDefaultParametricAppearance(), surfaceGraph: instantiatePattern(PATTERN_TEMPLATES.find((t) => t.id === 'scales')!) };
  const ch2 = {
    id: 'ch2', name: '图角色',
    nodes: { torso: makeNode('torso', '躯干', 'torso') },
    rootNodeIds: ['torso'],
    costumeSets: [{ id: 's', name: '默认', pieces: { torso: { ...createDefaultCostumePiece('torso'), parametric: appWithGraph } } }],
    activeCostumeSetId: 's', variants: {},
  } as unknown as Character;
  const pkg2 = convertCharacterToRuntimePackage(ch2);
  check('G4 转换器把 surfaceGraph 透传进包', !!(pkg2.parts[0]?.base as { surfaceGraph?: SurfaceGraph }).surfaceGraph);
}

// ---------- H) 十五属性算子语义 ----------
{
  const baker = createSurfaceBaker();
  const shape = { kind: 'rect', size: [36, 28] as [number, number], roundness: 0.1 };
  // mirror 局部对称：镜像折叠后的瓦片左右对称
  const mirrorGraph: SurfaceGraph = {
    version: 1, nodes: [
      { id: 'in', op: 'inside' },
      { id: 'st', op: 'stripes', params: { axis: 'x', f: 5, duty: 0.45 } },
      { id: 'nz', op: 'noise', params: { f: 0.3, seed: 3 } },
      { id: 'mixv', op: 'mul', inputs: { a: 'st', b: 'nz' } },
      { id: 'mir', op: 'mirror', inputs: { in: 'mixv' }, params: { axis: 'x', at: 0 } },
      { id: 'gate', op: 'threshold', inputs: { in: 'mir' }, params: { at: 0.2 } },
    ],
    writes: [{ from: 'in', slot: 2, at: 0.5 }, { from: 'gate', slot: 4, at: 0.5 }],
  };
  const tm = baker.compileTileDAG(shape, mirrorGraph);
  let symmetric = true;
  for (let j = 0; j < tm.h && symmetric; j++) {
    for (let i = 2; i < tm.cx; i++) {
      const a = tm.data[(j * tm.w + i) * 4];
      const b = tm.data[(j * tm.w + (2 * tm.cx - i)) * 4];
      if (a !== b) { symmetric = false; break; }
    }
  }
  check('H1 mirror 局部对称：瓦片左右逐像素对称', symmetric);
  // weave 交锁与 stripes 不同且多档
  const woven = PATTERN_TEMPLATES.find((t) => t.id === 'woven')!;
  const tw = baker.compileTileDAG(shape, instantiatePattern(woven));
  const wTiers = new Set<number>();
  for (let i = 0; i < tw.data.length; i += 4) if (tw.data[i] <= 7) wTiers.add(tw.data[i]);
  check('H2 weave 编织模板多档位（交锁生效）', wTiers.has(3) && wTiers.has(4));
  // glint 通道：水面模板产生 0/255 并存的 G 通道
  const water = PATTERN_TEMPLATES.find((t) => t.id === 'water')!;
  const twt = baker.compileTileDAG(shape, instantiatePattern(water));
  let g0 = false, g255 = false;
  for (let i = 0; i < twt.data.length; i += 4) {
    if (twt.data[i + 1] === 0) g0 = true;
    if (twt.data[i + 1] === 255) g255 = true;
  }
  check('H3 水面 DAG glint 通道写出生效（G 有 0 有 255）', g0 && g255);
  // 藤蔓模板：茎叶档 + 亮边
  const vine = PATTERN_TEMPLATES.find((t) => t.id === 'vine')!;
  const tv = baker.compileTileDAG({ kind: 'rect', size: [28, 40], roundness: 0.1 }, instantiatePattern(vine));
  const vTiers = new Set<number>();
  for (let i = 0; i < tv.data.length; i += 4) if (tv.data[i] <= 7) vTiers.add(tv.data[i]);
  check('H4 藤蔓路径发生器烘焙出茎叶档 3', vTiers.has(3));
  // AB 交替：repeat 双程序奇偶行不同
  const abGraph: SurfaceGraph = {
    version: 1, nodes: [
      { id: 'in', op: 'inside' },
      { id: 'csA', op: 'cellShape', params: { kind: 'rect', gap: 0.5 } },
      { id: 'csB', op: 'cellShape', params: { kind: 'circle', gap: 0.5 } },
      { id: 'rep', op: 'repeat', inputs: { in: 'csA', b: 'csB' }, params: { cw: 10, ch: 8, seed: 1 } },
    ],
    writes: [{ from: 'in', slot: 1, at: 0.5 }, { from: 'rep', slot: 3, at: 0 }],
  };
  const aGraph: SurfaceGraph = {
    ...abGraph,
    nodes: abGraph.nodes.map((x) => x.id === 'rep' ? { ...x, inputs: { in: 'csA' } } : x),
  };
  const tab = baker.compileTileDAG(shape, abGraph);
  const ta = baker.compileTileDAG(shape, aGraph);
  check('H5 repeat AB 交替与单程序结果不同（B 程序在奇数行生效）', !Buffer.from(tab.data).equals(Buffer.from(ta.data)));
  // repeat 抖动生效
  const jitGraph: SurfaceGraph = {
    ...aGraph,
    nodes: aGraph.nodes.map((x) => x.id === 'rep' ? { ...x, params: { ...x.params, jit: 1.5 } } : x),
  };
  const tj = baker.compileTileDAG(shape, jitGraph);
  check('H6 repeat 单元抖动（粗糙度）改变图案', !Buffer.from(tj.data).equals(Buffer.from(ta.data)));
}

// ---------- H7) 编辑器规格表与求值器对齐 ----------
{
  const { SURFACE_OP_SPECS } = await import('../src/lib/proc-runtime/surface-ops');
  const { BAKE_SRC } = await import('../src/lib/proc-runtime/bake-src');
  const missing = SURFACE_OP_SPECS.filter((s) => !BAKE_SRC.includes(`case '${s.op}'`)).map((s) => s.op);
  check(`H7 规格表算子在求值器中全部存在（缺失：${missing.join(',') || '无'}）`, missing.length === 0);
  check('H7b 规格表算子数 ≥ 40', SURFACE_OP_SPECS.length >= 40);
}

// ---------- H8) v2 画布自动布局 ----------
{
  const { computeSurfaceLayout, surfaceScopeParentMap, SURFACE_NODE_W, SURFACE_NODE_H } = await import('../src/lib/proc-runtime/surface-ops');
  const g = instantiatePattern(PATTERN_TEMPLATES.find((t) => t.id === 'mech')!);
  const l1 = computeSurfaceLayout(g);
  const l2 = computeSurfaceLayout(g);
  check('H8a 布局确定性（两次结果一致）', JSON.stringify(l1) === JSON.stringify(l2));
  check('H8b 每个节点都有坐标', g.nodes.every((x) => !!l1.pos[x.id]));
  const parents = surfaceScopeParentMap(g);
  let contained = true;
  for (const [child, p] of parents) {
    const f = l1.frames[p];
    const cp = l1.pos[child];
    if (!f || !cp) { contained = false; break; }
    if (cp.x < f.x || cp.y < f.y || cp.x + SURFACE_NODE_W > f.x + f.w + 1 || cp.y + SURFACE_NODE_H > f.y + f.h + 1) { contained = false; break; }
  }
  check('H8c 作用域子图落在框内', contained && parents.size > 0);
}

// ---------- I) 注入作用域同名冲突守卫 ----------
{
  const { BAKE_SRC } = await import('../src/lib/proc-runtime/bake-src');
  const { readFileSync } = await import('node:fs');
  const tpl = readFileSync(new URL('../src/lib/proc-runtime/runtime-template.ts', import.meta.url), 'utf8');
  const fnNames = (s: string) => new Set([...s.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]));
  const bakeNames = fnNames(BAKE_SRC);
  const tplNames = fnNames(tpl);
  const overlap = [...bakeNames].filter((x) => tplNames.has(x));
  check(`I1 BAKE_SRC 与模板顶层函数无同名（冲突：${overlap.join(',') || '无'}）`, overlap.length === 0);
  const baker = createSurfaceBaker();
  const tri = baker.compileTileDAG(
    { kind: 'poly', size: [30, 26], points: [[-12, 10], [12, 10], [0, -11]], pivot: [0, 0] },
    instantiatePattern(PATTERN_TEMPLATES.find((t) => t.id === 'scales')!),
  );
  let inner = 0;
  for (let i = 0; i < tri.data.length; i += 4) if (tri.data[i] <= 7) inner++;
  check('I2 poly 形状 DAG 烘焙非退化（改名后 sdSegmentB/pointInPolygonB 正常）', inner > 80);
}

// ---------- J) 主画布参数化适配 ----------
{
  const { buildParametricSprite, PARAMETRIC_MIRROR_DIRECTIONS } = await import('../src/lib/proc-runtime/main-canvas');
  const { SURFACE_PRESETS, createDefaultParametricAppearance } = await import('../src/lib/proc-runtime/surfaces');
  const { PALETTES } = await import('../src/lib/proc-runtime/palettes');
  const { pxToSub } = await import('../src/lib/unified-types');
  const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
  const appJ = {
    ...createDefaultParametricAppearance(),
    palette: 'shirt',
    shape: { kind: 'rect' as const, size: [20, 14] as [number, number], roundness: 0 },
    surface: SURFACE_PRESETS['纵向渐变'](),
    surfaceName: '纵向渐变',
  };
  const spr = buildParametricSprite(appJ, 'torso');
  check('J1 层程序外观烘焙出 Sprite（尺寸 = 形状 + 4 边距）', !!spr && spr.width === 24 && spr.height === 18);
  check('J2 centerOffset=0 时 plug 在瓦片中心', !!spr && spr.plug?.x === pxToSub(12) && spr.plug?.y === pxToSub(9));
  const sprOff = buildParametricSprite({ ...appJ, centerOffset: [3, 0] }, 'torso');
  check('J3 centerOffset +3 → plug 左移 3px', !!sprOff && sprOff.plug?.x === pxToSub(9));
  const outlineHex = hex(PALETTES.shirt[0]);
  const colCenter = (g: NonNullable<typeof spr>) => {
    const col = g.data.map((r) => r[Math.floor(g.width / 2)]);
    const filled = col.filter((c) => c !== null);
    // 剥掉两端描边色（预设自带 outlineDark + OUTLINE 外环），取内侧渐变两端
    let a = 0, b = filled.length - 1;
    while (a < filled.length && filled[a] === outlineHex) a++;
    while (b >= 0 && filled[b] === outlineHex) b--;
    return { top: filled[a], bottom: filled[b] };
  };
  const cc = spr ? colCenter(spr) : { top: null, bottom: null };
  check('J4 渐变朝向：剥描边后产品空间顶 = 暗档 pal[1]、底 = 亮档 pal[3]（烘焙空间翻回）',
    cc.top === hex(PALETTES.shirt[1]) && cc.bottom === hex(PALETTES.shirt[3]));
  const spr2 = buildParametricSprite(appJ, 'torso');
  check('J5 缓存命中同一对象', spr === spr2);
  const appDag = { ...appJ, surfaceGraph: instantiatePattern(PATTERN_TEMPLATES.find((t) => t.id === 'scales')!) };
  const sprDag = buildParametricSprite(appDag, 'torso');
  const colors = new Set<string>();
  sprDag?.data.forEach((r) => r.forEach((c) => { if (c) colors.add(c); }));
  check('J6 DAG 外观烘焙出多色 Sprite（鳞片）', !!sprDag && colors.size >= 3);
  check('J7 镜像方向集 = 西半向 3/4/5', PARAMETRIC_MIRROR_DIRECTIONS.has(4) && PARAMETRIC_MIRROR_DIRECTIONS.has(3)
    && PARAMETRIC_MIRROR_DIRECTIONS.has(5) && !PARAMETRIC_MIRROR_DIRECTIONS.has(0) && !PARAMETRIC_MIRROR_DIRECTIONS.has(6));
}

// ---------- K) 甲：预设不焊暗边，描边归 OUTLINE 枚举 ----------
{
  const { SURFACE_PRESETS, SURFACE_PRESET_NAMES, createDefaultParametricAppearance } = await import('../src/lib/proc-runtime/surfaces');
  const { buildParametricSprite } = await import('../src/lib/proc-runtime/main-canvas');
  const { PALETTES } = await import('../src/lib/proc-runtime/palettes');
  const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
  const welded = SURFACE_PRESET_NAMES.filter((name) =>
    SURFACE_PRESETS[name]().some((l) => 'mask' in l && l.mask.m === 'edge' && l.slot === 0));
  check(`K1 全部层预设无焊死边缘压暗层（命中：${welded.join(',') || '无'}）`, welded.length === 0);
  const base = {
    ...createDefaultParametricAppearance(),
    palette: 'shirt',
    shape: { kind: 'rect' as const, size: [20, 14] as [number, number], roundness: 0 },
  };
  const countPal0 = (spr: { data: (string | null)[][] } | null) =>
    spr ? spr.data.flat().filter((c) => c === hex(PALETTES.shirt[0])).length : -1;
  const sprNone = buildParametricSprite({ ...base, outline: 0 }, 'k-none');
  const sprOuter = buildParametricSprite({ ...base, outline: 1 }, 'k-outer');
  check('K2 outline=NONE 时全图无 pal[0] 像素（真无框）', countPal0(sprNone) === 0);
  check('K3 outline=OUTER 时外环出现 pal[0] 像素（枚举管辖描边）', countPal0(sprOuter) > 10);
}

// ---------- L) 运行时跟进：三档合成/外延进包 + 动态双挂载进包 + DYNAMIC_SRC 对齐 ----------
{
  const { buildRuntimeHtml } = await import('../src/lib/proc-runtime/runtime-template');
  const { createDynamicRuntime, DYNAMIC_SRC } = await import('../src/lib/proc-runtime/dynamic-src');
  const { BAKE_SRC } = await import('../src/lib/proc-runtime/bake-src');
  const { RUNTIME_EVAL_SRC } = await import('../src/lib/proc-runtime/eval-src');
  const { createDynamicInstance, defaultDynamicParams, dynamicDeformAt, findDynamicTemplate } = await import('../src/lib/dynamic-patterns');
  const { pxToSub } = await import('../src/lib/unified-types');

  const grid5: (string | null)[][] = Array.from({ length: 5 }, () => Array(5).fill('#3366aa'));
  const sprite5 = { width: 5, height: 5, data: grid5, plug: { x: pxToSub(1), y: pxToSub(2) } };
  const heatParams = { ...defaultDynamicParams(), ...(findDynamicTemplate('挤压冒热气')?.params ?? {}), rate: 12 };
  const torsoPiece = createDefaultCostumePiece('torso');
  torsoPiece.parametric = {
    ...createDefaultParametricAppearance(),
    composite: 'overlay', haloWidth: 2,
  } as never;
  (torsoPiece.sprites as Record<number, unknown>)[2] = sprite5;
  const torsoPiece2 = createDefaultCostumePiece('torso');
  torsoPiece2.parametric = torsoPiece.parametric;
  torsoPiece2.dynamicPatterns = [createDynamicInstance('覆盖', { ...heatParams, rate: 99 }, '身体')];
  const helmPiece = createDefaultCostumePiece('helm');
  helmPiece.parametric = { ...createDefaultParametricAppearance(), composite: 'silhouette' } as never;

  const ch = {
    id: 'chL', name: '运行时跟进',
    nodes: {
      torso: { ...makeNode('torso', '躯干', 'torso'), dynamicPatterns: [createDynamicInstance('热气', heatParams, '身体')] },
      helm: makeNode('helm', '头盔', 'helm', 'torso'),
      cape: { ...makeNode('cape', '披风', null, 'torso'), dynamicPatterns: [createDynamicInstance('x', heatParams, '氛围')] },
    },
    rootNodeId: 'torso',
    rootNodeIds: ['torso'],
    costumeSets: [
      { id: 'set1', name: '默认', pieces: { torso: torsoPiece, helm: helmPiece } },
      { id: 'set2', name: '替换', pieces: { torso: torsoPiece2 } },
    ],
    activeCostumeSetId: 'set1',
    variants: {},
  } as unknown as Character;

  const pkg = convertCharacterToRuntimePackage(ch);
  const torso = pkg.parts.find((p) => p.key === 'torso');
  check('L1 composite 进包', torso?.base.composite === 'overlay');
  check('L2 haloWidth 进包', torso?.base.haloWidth === 2);
  check('L3 底图精灵进包（东向 5×5，plug 还原为 px）',
    torso?.base.baseSprite?.w === 5 && torso?.base.baseSprite?.h === 5
    && torso?.base.baseSprite?.plug[0] === 1 && torso?.base.baseSprite?.plug[1] === 2);
  check('L4 节点动态进包（默认集解析）', torso?.dynamic?.length === 1 && torso?.dynamic?.[0]?.params.rate === 12);
  const dyn2 = (pkg.costumes['set2'] as { __dynamic?: Record<string, { params: { rate: number } }[]> }).__dynamic;
  check('L5 换装集 __dynamic 同位覆盖', dyn2?.['torso']?.[0]?.params.rate === 99);
  check('L6 defaultCostume = 生效集', pkg.defaultCostume === 'set1');
  check('L7 孤儿动态点名 warning（无参数化外观的披风）',
    pkg.warnings.some((w) => w.includes('动态效果') && w.includes('cape')));
  check('L8 silhouette 无底图点名 warning', pkg.warnings.some((w) => w.includes('helm') && w.includes('独立生成')));

  const dyn = createDynamicRuntime() as unknown as {
    dynDeformAt: (p: never, t: number) => { sx: number; sy: number; amount: number };
    dynContour: (t: never) => unknown[];
    dynSimulate: (i: never, t: never, f: number, fr: number, l: string, s: string) => { alpha: number }[];
  };
  const dTs = dynamicDeformAt(heatParams, 0.31);
  const dRt = dyn.dynDeformAt(heatParams as never, 0.31);
  check('L9 形变脉冲与产品侧一致', Math.abs(dTs.sx - dRt.sx) < 1e-9 && Math.abs(dTs.sy - dRt.sy) < 1e-9 && Math.abs(dTs.amount - dRt.amount) < 1e-9);
  const tileData = new Uint8Array(5 * 5 * 4);
  for (let q = 0; q < 25; q++) tileData[q * 4] = 2;
  const tile5 = { w: 5, h: 5, cx: 2, cy: 2, data: tileData };
  check('L10 运行时轮廓 5×5 = 16 点', dyn.dynContour(tile5 as never).length === 16);
  const tileData20 = new Uint8Array(20 * 20 * 4);
  for (let q = 0; q < 400; q++) tileData20[q * 4] = 2;
  const tile20 = { w: 20, h: 20, cx: 10, cy: 10, data: tileData20 };
  const instRt = { slot: '身体', params: heatParams };
  const s1 = dyn.dynSimulate(instRt as never, tile20 as never, 30, 60, 'back', 'torso');
  const s2 = dyn.dynSimulate(instRt as never, tile20 as never, 30, 60, 'back', 'torso');
  check('L11 运行时模拟确定性且有粒子', s1.length > 0 && JSON.stringify(s1) === JSON.stringify(s2));
  check('L12 运行时粒子 alpha 不超上限', s1.every((p) => p.alpha >= 0 && p.alpha <= heatParams.alpha + 1e-9));

  const fnNames = (s: string) => new Set([...s.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]));
  const { readFileSync } = await import('node:fs');
  const tplText = readFileSync(new URL('../src/lib/proc-runtime/runtime-template.ts', import.meta.url), 'utf8');
  const dynNames = fnNames(DYNAMIC_SRC);
  const collisions = [...dynNames].filter((x) => fnNames(tplText).has(x) || fnNames(BAKE_SRC).has(x) || fnNames(RUNTIME_EVAL_SRC).has(x));
  check(`L13 DYNAMIC_SRC 与模板/BAKE/EVAL 无同名冲突（${collisions.join(',') || '无'}）`, collisions.length === 0);
  const html = buildRuntimeHtml(pkg);
  check('L14 导出 HTML 含动态模拟与底图采样接线',
    html.includes('dynSimulate(') && html.includes('uBase') && html.includes('bakeResolvedTile') && html.includes('__dynamic'));

  // 帧率进包 + 实例 id 保留（种子对齐）：粒子帧量化基数与编辑器同口径
  check('L15 包带工程帧率（convert 入参直达包字段）',
    convertCharacterToRuntimePackage(ch, undefined, { frameRate: 8 }).frameRate === 8 && pkg.frameRate === 12);
  check('L16 运行时动态实例保留 id（createDynamicInstance 的 dyn_ 前缀）',
    typeof torso?.dynamic?.[0]?.id === 'string' && (torso?.dynamic?.[0]?.id ?? '').startsWith('dyn_'));
  check('L17 模板粒子帧量化用包帧率（不再写死 60）',
    html.includes('EMBEDDED.frameRate') && !html.includes('elapsed * 60'));
  // 两套模拟逐值对齐：同一实心网格（产品吃精灵、运行时吃等价瓦片）、
  // 同参数、同帧、同帧率、同种子（部件键 + 实例 id）→ 粒子逐项相等
  {
    const { simulateDynamicParticles } = await import('../src/lib/dynamic-pattern-sim');
    const grid20: (string | null)[][] = Array.from({ length: 20 }, () => Array(20).fill('#3366aa'));
    const sprite20 = { width: 20, height: 20, data: grid20, plug: { x: pxToSub(10), y: pxToSub(10) } };
    const instEq = { id: 'dyn_eq_1', slot: '身体', enabled: true, params: heatParams };
    // 帧 30 恰逢形变脉冲谷底（两边同为零粒子），故多帧断言 + 至少一帧非空作见证
    let eqAll = true, eqWitness = 0;
    for (const f of [30, 60, 90, 120, 200, 300]) {
      const prod = simulateDynamicParticles(
        { instance: instEq, origin: 'node' } as never, sprite20 as never, f, 8, false, 'back', 'torso');
      const rt = dyn.dynSimulate(
        { id: 'dyn_eq_1', slot: '身体', params: heatParams } as never, tile20 as never, f, 8, 'back', 'torso');
      if (JSON.stringify(prod) !== JSON.stringify(rt)) eqAll = false;
      if (prod.length > 0) eqWitness++;
    }
    check('L18 运行时模拟与产品模拟逐值一致（同网格/参数/帧/帧率/种子）',
      eqAll && eqWitness >= 3);
  }
}

// ---------- M) 精灵部件进包 ----------
{
  const { buildRuntimeHtml } = await import('../src/lib/proc-runtime/runtime-template');
  const { createDynamicInstance, defaultDynamicParams } = await import('../src/lib/dynamic-patterns');
  const { pxToSub } = await import('../src/lib/unified-types');
  const grid5: (string | null)[][] = Array.from({ length: 5 }, () => Array(5).fill('#aa5533'));
  const sprite5 = { width: 5, height: 5, data: grid5, plug: { x: pxToSub(2), y: pxToSub(4) } };
  const dynParams = { ...defaultDynamicParams(), rate: 12 };

  const skirt1 = createDefaultCostumePiece('skirt');
  (skirt1.sprites as Record<number, unknown>)[2] = sprite5;
  const skirt2 = createDefaultCostumePiece('skirt');
  (skirt2.sprites as Record<number, unknown>)[2] = sprite5;
  skirt2.dynamicPatterns = [createDynamicInstance('覆盖', { ...dynParams, rate: 77 }, '氛围')];
  const torsoP1 = createDefaultCostumePiece('torso');
  torsoP1.parametric = createDefaultParametricAppearance();
  const torsoP2 = createDefaultCostumePiece('torso');
  (torsoP2.sprites as Record<number, unknown>)[2] = sprite5;

  const ch = {
    id: 'chM', name: '精灵部件',
    nodes: {
      torso: makeNode('torso', '躯干', 'torso'),
      skirt: { ...makeNode('skirt', '裙子', 'skirt', 'torso'), dynamicPatterns: [createDynamicInstance('氛围实例', dynParams, '氛围')] },
    },
    rootNodeIds: ['torso'],
    costumeSets: [
      { id: 'set1', name: '默认', pieces: { torso: torsoP1, skirt: skirt1 } },
      { id: 'set2', name: '替换', pieces: { torso: torsoP2, skirt: skirt2 } },
    ],
    activeCostumeSetId: 'set1',
    variants: {},
  } as unknown as Character;

  const pkg = convertCharacterToRuntimePackage(ch);
  const skirt = pkg.parts.find((p) => p.key === 'skirt');
  check('M1 精灵部件进包（spriteKind + 东向网格）', skirt?.spriteKind === true && skirt?.sprite?.w === 5 && skirt?.sprite?.h === 5);
  check('M2 精灵部件动态进包且无孤儿 warning', skirt?.dynamic?.length === 1
    && !pkg.warnings.some((w) => w.includes('动态效果') && w.includes('skirt')));
  const sp2 = (pkg.costumes['set2'] as { __sprite?: Record<string, { w: number }> }).__sprite;
  const sp1 = (pkg.costumes['set1'] as { __sprite?: Record<string, { w: number }> }).__sprite;
  check('M3 参数化槽位在无参数化的服装集回落精灵', sp2?.['torso']?.w === 5 && sp1?.['torso'] === undefined);
  const dyn2 = (pkg.costumes['set2'] as { __dynamic?: Record<string, { params: { rate: number } }[]> }).__dynamic;
  check('M4 精灵部件逐集动态覆盖进 __dynamic', dyn2?.['skirt']?.[0]?.params.rate === 77);
  const html = buildRuntimeHtml(pkg);
  check('M5 导出 HTML 含直贴图瓦片路径', html.includes('spriteTileOf') && html.includes('vMisc.w > 2.5'));
}

// ---------- N) 跟随开关进包 ----------
{
  const { buildRuntimeHtml } = await import('../src/lib/proc-runtime/runtime-template');
  const followGraph = (followMode?: 'prev' | 'same'): any => ({
    version: 1, outputId: 'out', ...(followMode ? { followMode } : {}),
    nodes: [
      { id: 't', type: 'time', inputs: {}, params: {} },
      { id: 'out', type: 'transform', inputs: {}, params: {} },
    ],
  });
  const mkCh = (followMode?: 'prev' | 'same'): any => ({
    id: 'chN', name: '跟随开关',
    nodes: { torso: makeNode('torso', '躯干', 'torso') },
    rootNodeIds: ['torso'],
    costumeSets: [{ id: 'set1', name: '默认', pieces: { torso: { nodeId: 'torso', zIndex: 0, parametric: createDefaultParametricAppearance() } } }],
    activeCostumeSetId: 'set1',
    variants: {},
    behaviorGraphs: { torso: followGraph(followMode) },
  });
  const pkgSame = convertCharacterToRuntimePackage(mkCh('same') as Character);
  check('N1 followMode=same 进包为 follow: same', (pkgSame.behavior.graphs['torso'] as { follow?: string }).follow === 'same');
  const pkgDef = convertCharacterToRuntimePackage(mkCh(undefined) as Character);
  check('N2 缺省不写 follow（运行时按 prev 解释）', (pkgDef.behavior.graphs['torso'] as { follow?: string }).follow === undefined);
  const html = buildRuntimeHtml(pkgSame);
  check('N3 模板含跟随 A/B 两遍求值', html.includes('runBehaviorPass') && html.includes("follow || 'prev'"));
}

// ---------- O) 精灵引用指向工程级全局表（整件不显示事故回归） ----------
// 事故：装配角色的服装件精灵全是 SpriteRef、指向工程级 sprites 表，
// 角色自带表为空；转换器只查角色表 → 引用全部落空 → 精灵部件整件不进包。
{
  const { pxToSub } = await import('../src/lib/unified-types');
  const grid5: (string | null)[][] = Array.from({ length: 5 }, () => Array(5).fill('#3366aa'));
  const extSprite = { width: 5, height: 5, data: grid5, plug: { x: pxToSub(2), y: pxToSub(4) } };
  const cloakPiece = createDefaultCostumePiece('cloak');
  // 只存方向 0（装配服装常态）且为引用形式
  (cloakPiece.sprites as Record<number, unknown>)[0] = { spriteId: 'ext1' };
  const ch = {
    id: 'chO', name: '全局表引用',
    nodes: { cloak: makeNode('cloak', '披风', 'cloak') },
    rootNodeIds: ['cloak'],
    sprites: {},
    costumeSets: [{ id: 'set1', name: '默认', pieces: { cloak: cloakPiece } }],
    activeCostumeSetId: 'set1',
    variants: {},
  } as unknown as Character;

  const pkgNoTable = convertCharacterToRuntimePackage(ch);
  check('O1 不传全局表时引用落空（复现事故）', !pkgNoTable.parts.some((p) => p.key === 'cloak'));
  const pkg = convertCharacterToRuntimePackage(ch, { ext1: extSprite } as never);
  const cloak = pkg.parts.find((p) => p.key === 'cloak');
  check('O2 传全局表后精灵部件进包（且方向 0 代表图回落生效）', cloak?.spriteKind === true && cloak?.sprite?.w === 5);
  const sp = (pkg.costumes['set1'] as { __sprite?: Record<string, { w: number }> }).__sprite;
  check('O3 逐集 __sprite 同步带上', sp?.['cloak']?.w === 5);
}

// ---------- SA) 单图动画进包（角色局部整图运动） ----------
{
  const { buildRuntimeHtml } = await import('../src/lib/proc-runtime/runtime-template');
  const { pxToSub } = await import('../src/lib/unified-types');
  const grid5: (string | null)[][] = Array.from({ length: 5 }, () => Array(5).fill('#4477cc'));
  const frame1 = { width: 5, height: 5, data: grid5.map((r) => [...r]), plug: { x: pxToSub(2), y: pxToSub(4) } };
  const frame2 = { width: 5, height: 5, data: grid5.map((r) => [...r]), plug: { x: pxToSub(2), y: pxToSub(4) } };
  const baseSprite = {
    width: 5, height: 5, data: grid5, plug: { x: pxToSub(2), y: pxToSub(4) },
    singleAnim: {
      config: { frames: 3, fps: 10, breathAmp: 1, swayAmp: 1, windAmp: 0, parts: [], eyeMarkName: '', blinkPeriodSec: 3.8, blinkStyle: 'normal' },
      frameSpriteIds: ['saf1', 'saf2'],
    },
  };
  const capePiece = createDefaultCostumePiece('cape');
  (capePiece.sprites as Record<number, unknown>)[2] = baseSprite;
  const ch = {
    id: 'chSA', name: '单图局部',
    nodes: { cape: makeNode('cape', '斗篷', 'cape') },
    rootNodeIds: ['cape'],
    sprites: { saf1: frame1, saf2: frame2 },
    costumeSets: [{ id: 'set1', name: '默认', pieces: { cape: capePiece } }],
    activeCostumeSetId: 'set1',
    variants: {},
  } as unknown as Character;
  const pkg = convertCharacterToRuntimePackage(ch);
  const cape = pkg.parts.find((p) => p.key === 'cape');
  check('SA1 单图动画进包（fps + 其余帧）', cape?.singleAnim?.fps === 10 && cape?.singleAnim?.frames.length === 2 && cape?.singleAnim?.frames[0]?.w === 5);
  const html = buildRuntimeHtml(pkg);
  check('SA2 模板含单图动画选帧路径', html.includes('sanimFrames') && html.includes('part.singleAnim'));
  // 帧精灵缺失 → 整段不进包（不带残缺帧序列）
  const chBroken = { ...ch, sprites: { saf1: frame1 } } as unknown as Character;
  const pkgBroken = convertCharacterToRuntimePackage(chBroken);
  check('SA3 帧缺失时 singleAnim 不进包', pkgBroken.parts.find((p) => p.key === 'cape')?.singleAnim === undefined);
}

// ---------- P) 节点蓝图进包：变换通道按行为口径（单独/与行为图求和/像素图跳过/修改器生成图） ----------
{
  const pendulumGraph: BlueprintGraph = {
    version: 1, outputId: 'out',
    nodes: [
      { id: 't', type: 'time', inputs: {}, params: {}, ui: { x: 0, y: 0 } },
      { id: 'pm', type: 'pendulum', inputs: { t: { nodeId: 't', output: 'out' } }, params: { amplitude: 30, period: 0.267 }, ui: { x: 0, y: 0 } },
      { id: 'out', type: 'transform', inputs: { rotation: { nodeId: 'pm', output: 'out' } }, params: {}, ui: { x: 0, y: 0 } },
    ],
  };
  const constGraph: BlueprintGraph = {
    version: 1, outputId: 'out',
    nodes: [
      { id: 'c', type: 'const', inputs: {}, params: { value: 10 }, ui: { x: 0, y: 0 } },
      { id: 'out', type: 'transform', inputs: { rotation: { nodeId: 'c', output: 'out' } }, params: {}, ui: { x: 0, y: 0 } },
    ],
  };
  const pixelGraph: BlueprintGraph = {
    version: 1, outputId: 'tx',
    nodes: [
      { id: 'tx', type: 'texture_scroll', inputs: {}, params: {}, ui: { x: 0, y: 0 } },
    ],
  };
  const piece = (slot: string) => ({ ...createDefaultCostumePiece(slot), parametric: createDefaultParametricAppearance() });
  const ch = {
    id: 'chP', name: '节点蓝图进包',
    nodes: {
      arm: { ...makeNode('arm', '手臂', 'arm'), blueprint: pendulumGraph },
      leg: { ...makeNode('leg', '腿', 'leg'), blueprint: pendulumGraph },
      cape: { ...makeNode('cape', '披风', 'cape'), blueprint: pixelGraph },
      hat: { ...makeNode('hat', '帽子', 'hat'), modifiers: [{ id: 'm1', type: 'pendulum', enabled: true, params: { amplitude: 20, period: 0.267 } }] },
    },
    rootNodeIds: ['arm', 'leg', 'cape', 'hat'],
    sprites: {},
    costumeSets: [{ id: 'set1', name: '默认', pieces: { arm: piece('arm'), leg: piece('leg'), cape: piece('cape'), hat: piece('hat') } }],
    activeCostumeSetId: 'set1',
    variants: {},
    behaviorGraphs: { leg: constGraph },
  } as unknown as Character;

  const pkg = convertCharacterToRuntimePackage(ch);
  const evaluate = createRuntimeEvaluator();
  const ctx4 = { tSec: 0.267 / 4, vars: { t: 0.267 / 4, phase: 0, moveX: 0, speed01: 0, grounded: 1 } };
  check('P1 只有节点蓝图的节点也进包', !!pkg.behavior.graphs['arm']);
  const armOut = evaluate(pkg.behavior.graphs['arm'] as never, ctx4 as never);
  check('P2 节点蓝图摆锤在运行时求值（t=周期/4 → -30°）', Math.abs((armOut.get('arm')?.angle ?? 0) - (-30 * Math.PI / 180)) < 0.01);
  check('P3 行为图+节点蓝图合并含求和节点', (pkg.behavior.graphs['leg']?.nodes ?? []).some((n) => n.type === 'add'));
  const legOut = evaluate(pkg.behavior.graphs['leg'] as never, ctx4 as never);
  check('P4 合并后求和生效（10° + 摆锤 30° = -40°）', Math.abs((legOut.get('leg')?.angle ?? 0) - (-40 * Math.PI / 180)) < 0.01);
  check('P5 像素类节点蓝图不进包且 warning 点名', !pkg.behavior.graphs['cape'] && pkg.warnings.some((w) => w.includes('节点蓝图「披风」') && w.includes('无 transform 输出')));
  check('P6 修改器生成图（无 blueprint 字段）也进包', !!pkg.behavior.graphs['hat']);
  const hatOut = evaluate(pkg.behavior.graphs['hat'] as never, ctx4 as never);
  check('P7 修改器摆锤幅值 20 生效（t=周期/4 → -20°）', Math.abs((hatOut.get('hat')?.angle ?? 0) - (-20 * Math.PI / 180)) < 0.01);
}

// ---------- Q) 发光段：选区（取色/标记）+ 权重场 + 进包 + 模板着色 ----------
{
  const { glowMaskCells, glowField, glowPulseAt, encodeGlowMask, packBytesBase64, defaultDynamicParams } = await import('../src/lib/dynamic-patterns');
  const { createDynamicInstance } = await import('../src/lib/dynamic-patterns');
  const grid = [
    ['#111111', '#2ea8ff', '#111111', null],
    ['#111111', '#2ea8ff', '#111111', '#111111'],
    [null, '#111111', '#111111', '#111111'],
  ] as never;
  const colorParams = { ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color' as const, glowPick: '#2EA8FF', glowHalo: 1 };
  const cells = glowMaskCells(colorParams, grid);
  check('Q1 取色选区精确命中同色像素（不分大小写、透明不选）', !!cells && cells[1] === 1 && cells[5] === 1 && cells[0] === 0 && cells[3] === 0);
  const field = glowField(colorParams, grid);
  const atF = (f: { field: Float32Array; w: number; padX: number; padY: number }, x: number, y: number) =>
    f.field[(y + f.padY) * f.w + (x + f.padX)];
  check('Q2 权重场：选区内 1、柔光圈一层衰减到 0.5', !!field && atF(field, 1, 0) === 1 && Math.abs(atF(field, 0, 0) - 0.5) < 1e-6 && atF(field, 3, 0) === 0);
  check('Q2b 场带外扩边距（圈宽 1 → pad 1、尺寸 6×5）', !!field && field.padX === 1 && field.padY === 1 && field.w === 6 && field.h === 5);
  check('Q3 呼吸脉冲：相位 0 时 t=0 为 0.5、glowHz=1 时 t=0.25s 达峰值', glowPulseAt({ ...colorParams, glowHz: 1 }, 0) === 0.5 && Math.abs(glowPulseAt({ ...colorParams, glowHz: 1 }, 0.25) - 1) < 1e-9);
  const maskData = encodeGlowMask([[true, false], [false, true]]);
  const markedParams = { ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'marked' as const, glowMask: maskData, glowHalo: 0 };
  const mcells = glowMaskCells(markedParams, [['#000000', '#000000'], ['#000000', '#000000']] as never);
  check('Q4 手动标记掩码打包往返一致', !!mcells && mcells[0] === 1 && mcells[1] === 0 && mcells[3] === 1);
  check('Q5 字节 base64 编码形状', packBytesBase64(new Uint8Array([0, 127, 255, 64])) === 'AH//QA');

  // 进包：精灵部件挂发光实例（节点挂载），场与逐集 __glow 都在
  const spr = {
    id: 'gspr', width: 4, height: 3,
    plug: { x: 0 as never, y: 0 as never },
    data: grid,
    directions: { 2: { spriteId: 'gspr', mirror: false } },
  } as never;
  const glowInst = createDynamicInstance('辉光呼吸', {
    ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color', glowPick: '#2ea8ff', glowHalo: 1, glowHz: 0.7, emitEnabled: false,
  }, '辉光');
  const ch = {
    id: 'chQ', name: '发光测试',
    nodes: { gem: { ...makeNode('gem', '宝石', 'gem'), dynamicPatterns: [glowInst] } },
    rootNodeIds: ['gem'],
    sprites: { gspr: spr },
    costumeSets: [{ id: 'set1', name: '默认', pieces: { gem: { ...createDefaultCostumePiece('gem'), sprites: { 2: { spriteId: 'gspr', mirror: false } } } } }],
    activeCostumeSetId: 'set1',
    variants: {},
  } as unknown as Character;
  const pkg = convertCharacterToRuntimePackage(ch);
  const gem = pkg.parts.find((p) => p.key === 'gem');
  check('Q6 精灵部件发光场进包（space=sprite，含外扩边距）', !!gem?.glow && gem.glow.space === 'sprite' && gem.glow.w === 6 && gem.glow.h === 5 && gem.glow.padX === 1 && gem.glow.padY === 1);
  check('Q7 逐集 __glow 同步带上', !!(pkg.costumes['set1'] as { __glow?: Record<string, unknown> }).__glow?.['gem']);
  const emptyInst = createDynamicInstance('辉光呼吸', {
    ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color', glowPick: '#ffffff', emitEnabled: false,
  }, '辉光');
  const ch2 = {
    ...ch, id: 'chQ2',
    nodes: { gem: { ...makeNode('gem', '宝石', 'gem'), dynamicPatterns: [emptyInst] } },
  } as unknown as Character;
  const pkg2 = convertCharacterToRuntimePackage(ch2);
  check('Q8 选区为空时不进包且 warning 点名', !pkg2.parts.find((p) => p.key === 'gem')?.glow
    && pkg2.warnings.some((x) => x.includes('发光段') && x.includes('选区为空')));
  const tolGrid = [['#2ea8ff', '#2fa0f0', '#ff0000', null]] as never;
  const tolCells = glowMaskCells({ ...colorParams, glowTolerance: 0.05 }, tolGrid);
  check('Q10 容差 0.05 选住近色（距离约 0.039）、不选远色', !!tolCells && tolCells[0] === 1 && tolCells[1] === 1 && tolCells[2] === 0 && tolCells[3] === 0);
  const exactCells = glowMaskCells({ ...colorParams, glowTolerance: 0 }, tolGrid);
  check('Q11 容差 0 仍是精确同色', !!exactCells && exactCells[0] === 1 && exactCells[1] === 0);
  const { buildRuntimeHtml } = await import('../src/lib/proc-runtime/runtime-template');
  const html = buildRuntimeHtml(pkg);
  check('Q9 模板含发光着色接线（uGlow/applyGlow/侧车取数）', html.includes('uGlow') && html.includes('applyGlow') && html.includes('uGlowSide') && html.includes('packGlowSidecar'));
  check('Q12 模板侧车含第三组发光（纹素 2 写第三组）', html.includes('buf[o + gi * 4 + 2]') && html.includes('ivec2(2, vInstId)'));

  // 多实例进包：4 个发光实例 → 前 2 独立通道、第 3 个起合并进 B 通道
  const grid4 = [['#ff0000', '#00ff00'], ['#0000ff', '#ffff00']] as never;
  const spr4 = {
    id: 'gspr4', width: 2, height: 2, plug: { x: 0 as never, y: 0 as never }, data: grid4,
    directions: { 2: { spriteId: 'gspr4', mirror: false } },
  } as never;
  const mkGlow = (pick: string, slot: string) => createDynamicInstance('辉光呼吸', {
    ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color', glowPick: pick, glowHalo: 0, emitEnabled: false,
  }, slot);
  const ch4 = {
    id: 'chQ4', name: '多发光',
    nodes: {
      gem: {
        ...makeNode('gem', '宝石', 'gem'),
        dynamicPatterns: [mkGlow('#ff0000', '辉光一'), mkGlow('#00ff00', '辉光二'), mkGlow('#0000ff', '辉光三'), mkGlow('#ffff00', '辉光四')],
      },
    },
    rootNodeIds: ['gem'],
    sprites: { gspr4: spr4 },
    costumeSets: [{ id: 'set1', name: '默认', pieces: { gem: { ...createDefaultCostumePiece('gem'), sprites: { 2: { spriteId: 'gspr4', mirror: false } } } } }],
    activeCostumeSetId: 'set1',
    variants: {},
  } as unknown as Character;
  const pkg4 = convertCharacterToRuntimePackage(ch4);
  const glow4 = pkg4.parts.find((p) => p.key === 'gem')?.glow;
  const bytes4 = glow4 ? Buffer.from(glow4.data, 'base64') : null;
  check('Q13 四实例进包：第 1/2 独立、第 3 起合并进第三通道', !!bytes4
    && bytes4[0 * 3 + 0] === 255 && bytes4[1 * 3 + 1] === 255
    && bytes4[2 * 3 + 2] === 255 && bytes4[3 * 3 + 2] === 255
    && bytes4[0 * 3 + 1] === 0 && bytes4[0 * 3 + 2] === 0);
  check('Q14 超 3 个时点名按所选组并入（不是丢弃）', pkg4.warnings.some((x) => x.includes('按各自所选的发光组并入')));
  // 第 4 个改选第 1 组 → 它的选区（黄）并入 R 通道，不再进 B 通道
  const mkGlowF = (pick: string, slot: string, follow?: number) => createDynamicInstance('辉光呼吸', {
    ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color', glowPick: pick, glowHalo: 0, emitEnabled: false,
    ...(follow !== undefined ? { glowFollowGroup: follow } : {}),
  }, slot);
  const ch5 = {
    ...ch4, id: 'chQ5',
    nodes: {
      gem: {
        ...makeNode('gem', '宝石', 'gem'),
        dynamicPatterns: [mkGlowF('#ff0000', '辉光一'), mkGlowF('#00ff00', '辉光二'), mkGlowF('#0000ff', '辉光三'), mkGlowF('#ffff00', '辉光四', 0)],
      },
    },
  } as unknown as Character;
  const pkg5 = convertCharacterToRuntimePackage(ch5);
  const glow5 = pkg5.parts.find((p) => p.key === 'gem')?.glow;
  const bytes5 = glow5 ? Buffer.from(glow5.data, 'base64') : null;
  check('Q15 第 4 个选第 1 组：黄选区并入 R 通道、B 通道只剩蓝', !!bytes5
    && bytes5[3 * 3 + 0] === 255 && bytes5[3 * 3 + 2] === 0 && bytes5[2 * 3 + 2] === 255);

  // 辉光形状：单像素选区 + 圈宽 2，各形状的印章衰减几何
  const grid9 = Array.from({ length: 9 }, (_, y) =>
    Array.from({ length: 9 }, (_, x) => (x === 4 && y === 4 ? '#2ea8ff' : '#111111'))) as never;
  const shapeField = (shape: string, over: Record<string, unknown> = {}) => glowField({
    ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color', glowPick: '#2ea8ff',
    glowHalo: 2, glowShape: shape, ...over,
  } as never, grid9);
  const at = (f: { field: Float32Array; w: number; padX: number; padY: number } | null, x: number, y: number) =>
    f ? f.field[(y + f.padY) * f.w + (x + f.padX)] : -1;
  const nearV = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const fSq = shapeField('square');
  check('Q16 方形（缺省）：对角与正交同圈同值', nearV(at(fSq, 6, 4), 1 / 3) && nearV(at(fSq, 6, 6), 1 / 3));
  const fCi = shapeField('circle');
  check('Q17 圆形：欧氏距离衰减、对角 2.83 超出圈宽归零', nearV(at(fCi, 6, 4), 1 / 3) && at(fCi, 6, 6) === 0 && nearV(at(fCi, 5, 5), 1 - Math.SQRT2 / 3));
  const fSt = shapeField('star');
  check('Q18 十字星形：轴向伸长（0.444）、对角收短归零', nearV(at(fSt, 6, 4), 1 - (2 / 1.2) / 3) && at(fSt, 5, 5) === 0);
  const fFl = shapeField('flame');
  check('Q19 焰形：向上伸长（3 格外仍有 0.444）、向下压短、向上收尖', nearV(at(fFl, 4, 1), 1 - (3 / 1.8) / 3) && at(fFl, 4, 6) === 0 && at(fFl, 6, 2) === 0);
  const kernel = encodeGlowMask([[false, false, false], [true, true, true], [false, false, false]]);
  const fCu = shapeField('custom', { glowHalo: 0, glowShapeKernel: kernel });
  check('Q20 自定义印章：只沿所画轮廓盖（横向有、纵向无），圈宽为 0 也生效', at(fCu, 3, 4) === 1 && at(fCu, 5, 4) === 1 && at(fCu, 4, 3) === 0 && at(fCu, 4, 5) === 0);
  const fStar2 = shapeField('star', { glowStarReach: 2 });
  const fFlame3 = shapeField('flame', { glowFlameReach: 3 });
  check('Q21 伸长可调：星形伸长 2 时轴向 2 格 = 2/3、焰形伸长 3 时上方 4 格 = 5/9',
    nearV(at(fStar2, 6, 4), 2 / 3) && nearV(at(fFlame3, 4, 0), 5 / 9));
  const fFlameS = shapeField('flame', { glowAngleDeg: 90 });
  check('Q22 精灵基准方向：焰形主方向指南时焰尖朝下', nearV(at(fFlameS, 4, 7), 1 - (3 / 1.8) / 3) && at(fFlameS, 4, 1) === 0);
  const fFlameW = glowField({
    ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color', glowPick: '#2ea8ff',
    glowHalo: 2, glowShape: 'flame', glowAngleDeg: 270, glowAngleSpace: 'world',
  } as never, grid9, 90);
  check('Q23 世界基准方向：精灵转 90° 时焰尖仍朝西（世界向不变）',
    nearV(at(fFlameW, 1, 4), 1 - (3 / 1.8) / 3) && at(fFlameW, 7, 4) === 0 && at(fFlameW, 4, 1) === 0);
  const cornerGrid = [['#ff0000', null, null, null], [null, null, null, null], [null, null, null, null], [null, null, null, null]] as never;
  const fCorner = glowField({
    ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color', glowPick: '#ff0000', glowHalo: 2, glowShape: 'square',
  } as never, cornerGrid);
  check('Q24 辉光溢出包围盒：角上选区的场扩到网格外（左上角外 2 格 = 1/3）',
    !!fCorner && fCorner.padX === 2 && Math.abs(fCorner.field[0] - 1 / 3) < 1e-6);
  check('Q25 模板含方向基准接线（侧车纹素 5/fetchGlow）', html.includes('ivec2(5, vInstId)') && html.includes('fetchGlow') && html.includes('vGlowSpace'));

  // 轨道采样烘焙：增量曲线合成一条「轨道」表演（add 模式，T 键）
  const mkTrackChar = (nodeOver: Record<string, unknown>) => ({
    id: 'chT', name: '轨道测试',
    nodes: { arm: { ...makeNode('arm', '手臂', 'arm'), ...nodeOver } },
    rootNodeId: 'arm',
    rootNodeIds: ['arm'],
    sprites: { gspr: spr },
    costumeSets: [{ id: 'set1', name: '默认', pieces: { arm: { ...createDefaultCostumePiece('arm'), sprites: { 2: { spriteId: 'gspr', mirror: false } } } } }],
    activeCostumeSetId: 'set1',
    variants: {},
  }) as unknown as Character;
  const pkgT = convertCharacterToRuntimePackage(mkTrackChar({
    tracks: {
      angle: { interpolation: 'linear', keyframes: [{ frame: 0, value: 10 }, { frame: 12, value: 100 }] },
      x: { interpolation: 'linear', keyframes: [{ frame: 0, value: 0 }, { frame: 12, value: 192 }] },
      tilt: { interpolation: 'step', keyframes: [{ frame: 0, value: 5 }] },
    },
  }));
  const perfT = pkgT.performances.find((p) => (p as { id?: string }).id === 'tracks') as unknown as {
    mode: string; triggerKey: string; duration: number; mask: string[];
    graph: { nodes: Array<{ type: string; points?: [number, number][] }> };
  } | undefined;
  const curvesT = (perfT?.graph.nodes ?? []).filter((n) => n.type === 'curve');
  const trT = (perfT?.graph.nodes ?? []).find((n) => n.type === 'transform') as unknown as
    { foreFrom?: { n: string } } | undefined;
  const foreCurveT = curvesT.find((c) => (c as { id?: string }).id === trT?.foreFrom?.n);
  check('Q26 轨道进包：合成「轨道」表演（add/KeyT/时长=帧数÷12/掩码=轨道节点）',
    !!perfT && perfT.mode === 'add' && perfT.triggerKey === 'KeyT' && Math.abs(perfT.duration - 1) < 1e-9
    && perfT.mask.join() === 'arm' && curvesT.length === 3 && !!foreCurveT);
  const angCurve = curvesT.find((c) => Math.abs((c.points?.[1]?.[1] ?? 0) + Math.PI / 2) < 0.01);
  const dxCurve = curvesT.find((c) => Math.abs((c.points?.[1]?.[1] ?? 0) + 12) < 1e-9);
  check('Q27 轨道曲线是相对第 0 帧的世界增量（角度 10→100 的增量 90°→-π/2、x 经北向投影 192 Sub→-12px）',
    !!angCurve && Math.abs(angCurve.points?.[0]?.[1] ?? 0) < 1e-9 && !!dxCurve);
  check('Q28 tilt 轨道不再点名缺失（位姿经世界采样、缩短经 fore 通道进包）',
    !pkgT.warnings.some((w) => w.includes('tilt') && w.includes('未进包')));
  {
    // fore 因子对拍：用编辑器同源函数（generateRenderPlan 同式）对同
    // 角色第 0 帧世界变换重算，应与烘焙曲线首点一致（简化容差内）
    const chF = mkTrackChar({
      tracks: { tilt: { interpolation: 'step', keyframes: [{ frame: 0, value: 5 }] } },
    });
    const wfF = computeWorldTransforms(chF as never, 0, 512, 512, 12);
    const wF = wfF.get('arm');
    const dirFF = (chF.rootNodeId ? wfF.get(chF.rootNodeId)?.variantIndex : undefined) ?? 2;
    const ywF = frameYAxisWorld(wF!.worldFrame, (wF!.variantIndex ?? dirFF) as never);
    const trigFF = directionTrig(dirFF as never);
    const expectF = Math.min(1, Math.hypot(ywF.x * trigFF.cos + ywF.z * trigFF.sin, ywF.y));
    check('Q28b fore 烘焙因子与编辑器同式重算一致（tilt=5°）',
      !!foreCurveT && Math.abs((foreCurveT.points?.[0]?.[1] ?? 1) - expectF) < 0.01 && expectF < 0.999);
  }
  const pkgT2 = convertCharacterToRuntimePackage(mkTrackChar({
    tracks: { angle: { interpolation: 'linear', keyframes: [{ frame: 0, value: 0 }, { frame: 6, value: 0 }] } },
  }));
  check('Q29 与静态姿态无差异的轨道不进包且被点名',
    !pkgT2.performances.some((p) => (p as { id?: string }).id === 'tracks')
    && pkgT2.warnings.some((w) => w.includes('无姿态贡献')));
  const pkgT3 = convertCharacterToRuntimePackage(mkTrackChar({
    tracks: {
      angle: { interpolation: 'linear', keyframes: [{ frame: 0, value: 0 }, { frame: 6, value: 30 }] },
      stretch: { interpolation: 'linear', keyframes: [{ frame: 0, value: 1 }, { frame: 6, value: 1 }] },
      scaleX: { interpolation: 'linear', keyframes: [{ frame: 0, value: 1 }] },
    },
  }));
  check('Q30 不支持通道的关键帧恒等于静态值时不点名（空转不算损失）',
    pkgT3.performances.some((p) => (p as { id?: string }).id === 'tracks')
    && !pkgT3.warnings.some((w) => w.includes('stretch') || w.includes('scaleX')));
  // 父轨道带动子孙：子节点无本地轨道，世界增量曲线也必须进包
  const chPC = {
    id: 'chPC', name: '父子轨道',
    nodes: {
      arm: { ...makeNode('arm', '手臂', 'arm'), children: ['hand'], tracks: {
        angle: { interpolation: 'linear', keyframes: [{ frame: 0, value: 0 }, { frame: 12, value: 90 }] },
      } },
      hand: { ...makeNode('hand', '手', 'hand', 'arm'), transform: { x: 160, y: 0, angle: 0, variantIndex: 2, stretch: 1 } },
    },
    rootNodeId: 'arm',
    rootNodeIds: ['arm'],
    sprites: { gspr: spr },
    costumeSets: [{ id: 'set1', name: '默认', pieces: {
      arm: { ...createDefaultCostumePiece('arm'), sprites: { 2: { spriteId: 'gspr', mirror: false } } },
      hand: { ...createDefaultCostumePiece('hand'), sprites: { 2: { spriteId: 'gspr', mirror: false } } },
    } }],
    activeCostumeSetId: 'set1',
    variants: {},
  } as unknown as Character;
  const pkgPC = convertCharacterToRuntimePackage(chPC);
  const perfPC = pkgPC.performances.find((p) => (p as { id?: string }).id === 'tracks') as unknown as {
    mask: string[]; graph: { nodes: Array<{ type: string; part?: string; points?: [number, number][] }> };
  } | undefined;
  const handTr = perfPC?.graph.nodes.find((n) => n.type === 'transform' && n.part === 'hand') as unknown as
    { angleFrom?: { n: string }; dxFrom?: { n: string }; dyFrom?: { n: string } } | undefined;
  const curveById = new Map((perfPC?.graph.nodes ?? []).filter((n) => n.type === 'curve').map((n) => [(n as { id: string }).id, n.points]));
  const endV = (ref?: { n: string }) => { const pts = ref ? curveById.get(ref.n) : undefined; return pts ? pts[pts.length - 1][1] : NaN; };
  // 部件摆放走视平面投影：东向（dir 0）时横坐标取世界 Z、不是世界 X
  const pkgEast = convertCharacterToRuntimePackage(mkTrackChar({
    transform: { x: 160, y: 32, angle: 0, variantIndex: 0, stretch: 1 },
  }));
  const armEast = pkgEast.parts.find((p) => p.key === 'arm');
  check('Q32 部件 pivot 经 projectToView 投影（东向：横轴=世界 Z=0、纵轴=世界 Y）',
    !!armEast && Math.abs(armEast.base.pivot[0]) < 1e-9 && Math.abs(armEast.base.pivot[1] + 2) < 1e-9);
  // 代表精灵取显示方向（根节点朝向 0=东），不是写死的 2（北）：同槽位
  // 同时有 0 向大图与 2 向小图时必须取 0 向（尺寸/plug 都是那张的）
  const sprBig = { id: 'sprBig', width: 10, height: 8, plug: { x: 64, y: 32 },
    data: Array.from({ length: 8 }, () => Array(10).fill('#112233')) } as never;
  const sprSmall = { id: 'sprSmall', width: 4, height: 3, plug: { x: 16, y: 16 },
    data: Array.from({ length: 3 }, () => Array(4).fill('#445566')) } as never;
  const chHome = {
    id: 'chHome', name: '显示方向',
    nodes: { arm: { ...makeNode('arm', '手臂', 'arm'), transform: { x: 0, y: 0, angle: 0, variantIndex: 0, stretch: 1 } } },
    rootNodeId: 'arm',
    sprites: { sprBig, sprSmall },
    costumeSets: [{ id: 'set1', name: '默认', pieces: {
      arm: { ...createDefaultCostumePiece('arm'), sprites: {
        0: { spriteId: 'sprBig', mirror: false },
        2: { spriteId: 'sprSmall', mirror: false },
      } },
    } }],
    activeCostumeSetId: 'set1',
    variants: {},
  } as unknown as Character;
  const pkgHome = convertCharacterToRuntimePackage(chHome);
  const armHome = pkgHome.parts.find((p) => p.key === 'arm');
  check('Q33 代表精灵取显示方向的图（0 向 10x8/plug(4,2)，不是 2 向小图）且变体键=显示方向的运行时编号（0→2）',
    !!armHome?.sprite && armHome.sprite.w === 10 && armHome.sprite.h === 8
    && armHome.sprite.plug[0] === 4 && armHome.sprite.plug[1] === 2
    && Object.keys(armHome.variants).join() === '2');
  check('Q31 父轨道带动子节点：子节点（无本地轨道）也进掩码且带世界增量曲线',
    !!perfPC && perfPC.mask.includes('hand') && !!handTr
    && Math.abs(endV(handTr.angleFrom) + Math.PI / 2) < 0.01
    && Math.abs(endV(handTr.dxFrom) - 10) < 0.3
    && Math.abs(endV(handTr.dyFrom) - 10) < 0.3);
}

// ---------- R) 时间单位统一（丙）：图内时间一律秒、相位圈数，包内图不带 fps ----------
{
  const pendulumGraph: BlueprintGraph = {
    version: 1, outputId: 'out',
    nodes: [
      { id: 't', type: 'time', inputs: {}, params: {}, ui: { x: 0, y: 0 } },
      { id: 'pm', type: 'pendulum', inputs: { t: { nodeId: 't', output: 'out' } }, params: { amplitude: 30, period: 2 }, ui: { x: 0, y: 0 } },
      { id: 'out', type: 'transform', inputs: { rotation: { nodeId: 'pm', output: 'out' } }, params: {}, ui: { x: 0, y: 0 } },
    ],
  };
  const piece = (slot: string) => ({ ...createDefaultCostumePiece(slot), parametric: createDefaultParametricAppearance() });
  const ch = {
    id: 'chR', name: '时间单位',
    nodes: { arm: { ...makeNode('arm', '手臂', 'arm'), blueprint: pendulumGraph } },
    rootNodeIds: ['arm'],
    sprites: {},
    costumeSets: [{ id: 'set1', name: '默认', pieces: { arm: piece('arm') } }],
    activeCostumeSetId: 'set1',
    variants: {},
  } as unknown as Character;
  const pkg = convertCharacterToRuntimePackage(ch, undefined, { frameRate: 8 });
  const g = pkg.behavior.graphs['arm'] as { fps?: number; nodes: Array<{ type: string; params?: { period?: number } }> } | undefined;
  check('Q34 包内图不带 fps 字段且周期以秒原样进包（period=2）', g !== undefined && g.fps === undefined
    && g.nodes.find((n) => n.type === 'pendulum')?.params?.period === 2);
  const evaluate = createRuntimeEvaluator();
  const vars = { t: 0, phase: 0, moveX: 0, speed01: 0, grounded: 1 };
  // 模板口径：tSec = 秒。周期 2 秒的摆锤在 0.5 秒处满幅（与主画布工程帧率 8 的第 4 帧一致）
  const outHalf = evaluate(pkg.behavior.graphs['arm'] as never, { tSec: 0.5, vars } as never);
  check('Q35 tSec=0.5 处摆锤满幅（与主画布工程帧率第 4 帧一致）',
    Math.abs((outHalf.get('arm')?.angle ?? 0) - (-30 * Math.PI / 180)) < 0.01);
  // 产品对照：同一蓝图在主系统以 frame=4/frameRate=8 求值（t=0.5 秒）也是 30°
  const { evaluateBlueprint } = await import('../src/lib/blueprint/eval');
  const prod = evaluateBlueprint(pendulumGraph as never, { frame: 4, frameRate: 8, vars: {} } as never);
  check('Q36 产品口径对照成立（frame=4/帧率 8 → t=0.5 秒 → rotation 30°）', Math.abs(prod.rotation - 30) < 0.01);
}

// ---------- S) 发光片元重算：解析形状存掩码+印章参数，片元与主画布逐格一致 ----------
{
  const { glowField, defaultDynamicParams, createDynamicInstance, encodeGlowMask, resolveDynamicPatterns } = await import('../src/lib/dynamic-patterns');
  const { buildRuntimeHtml } = await import('../src/lib/proc-runtime/runtime-template');
  // 片元算法镜像（与 runtime-template 的 glowStampW/glowChannelF 逐式对应）
  const stampW = (st: { shape: number; halo: number; reach: number }, cosP: number, sinP: number, dx: number, dy: number): number => {
    const halo = st.halo, reach = st.reach;
    if (halo <= 0) return dx === 0 && dy === 0 ? 1 : 0;
    if (st.shape === 0) { const r = Math.max(Math.abs(dx), Math.abs(dy)); return r <= halo ? 1 - r / (halo + 1) : 0; }
    if (st.shape === 1) { const d = Math.hypot(dx, dy); return d <= halo ? 1 - d / (halo + 1) : 0; }
    const lx = dx * cosP + dy * sinP, ly = -dx * sinP + dy * cosP;
    if (st.shape === 2) {
      const d = Math.hypot(lx, ly);
      if (d <= 0) return 1;
      const axis = Math.abs(Math.cos(2 * Math.atan2(ly, lx)));
      const f = 0.45 + (reach - 0.45) * Math.pow(axis, 1.5);
      const dEff = d / f;
      return dEff <= halo ? 1 - dEff / (halo + 1) : 0;
    }
    const dxs = ly < 0 ? lx * (1 + (-ly) * 0.3) : lx;
    const dys = ly < 0 ? ly / reach : ly * 1.7;
    const d = Math.hypot(dxs, dys);
    return d <= halo ? 1 - d / (halo + 1) : 0;
  };
  const channelF = (st: { shape: number; halo: number; angleDeg: number; reach: number }, world: boolean,
    maskAt: (x: number, y: number) => boolean, vRot: number, gx: number, gy: number): number => {
    const mainDeg = st.angleDeg - (world ? -vRot * 180 / Math.PI : 0);
    const phiDeg = st.shape === 2 ? mainDeg : mainDeg - 270;
    const phi = phiDeg * Math.PI / 180, cosP = Math.cos(phi), sinP = Math.sin(phi);
    const R = st.shape > 1 ? Math.ceil(st.halo * st.reach) + 1 : st.halo;
    let f = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const w = stampW(st, cosP, sinP, dx, dy);
      if (w > 0 && maskAt(gx - dx, gy - dy)) f = Math.max(f, w);
    }
    return f;
  };
  const gridS = Array.from({ length: 9 }, (_, y) =>
    Array.from({ length: 9 }, (_, x) => ((x === 4 && y === 4) || (x === 6 && y === 2) ? '#2ea8ff' : '#111111'))) as never;
  const sprS = {
    id: 'gsprS', width: 9, height: 9, plug: { x: 0 as never, y: 0 as never }, data: gridS,
    directions: { 2: { spriteId: 'gsprS', mirror: false } },
  } as never;
  const mkCharS = (insts: unknown[]) => ({
    id: 'chS', name: '片元重算',
    nodes: { gem: { ...makeNode('gem', '宝石', 'gem'), dynamicPatterns: insts } },
    rootNodeIds: ['gem'],
    sprites: { gsprS: sprS },
    costumeSets: [{ id: 'set1', name: '默认', pieces: { gem: { ...createDefaultCostumePiece('gem'), sprites: { 2: { spriteId: 'gsprS', mirror: false } } } } }],
    activeCostumeSetId: 'set1',
    variants: {},
  }) as unknown as Character;
  const mkInstS = (over: Record<string, unknown>) => createDynamicInstance('辉光呼吸', {
    ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color', glowPick: '#2ea8ff', emitEnabled: false, ...over,
  } as never, '辉光');
  const shapeCode: Record<string, number> = { square: 0, circle: 1, star: 2, flame: 3 };
  // 注：glowAngleSpace 缺省已按用户裁定（2026-11-01）由 sprite 翻为 world，
  // 「精灵基准」两例原先靠缺省取 sprite，现显式钉 'sprite' 以保住精灵基准覆盖。
  const cases: [string, Record<string, unknown>][] = [
    ['方形/精灵基准', { glowShape: 'square', glowHalo: 2, glowAngleSpace: 'sprite' }],
    ['圆形/世界基准', { glowShape: 'circle', glowHalo: 2, glowAngleDeg: 100, glowAngleSpace: 'world' }],
    ['星形/世界基准', { glowShape: 'star', glowHalo: 2, glowStarReach: 2, glowAngleDeg: 45, glowAngleSpace: 'world' }],
    ['焰形/世界基准', { glowShape: 'flame', glowHalo: 3, glowFlameReach: 2.5, glowAngleDeg: 200, glowAngleSpace: 'world' }],
    ['星形/圈宽0/世界基准', { glowShape: 'star', glowHalo: 0, glowAngleSpace: 'world' }],
    ['焰形/精灵基准', { glowShape: 'flame', glowHalo: 1, glowAngleDeg: 90, glowAngleSpace: 'sprite' }],
  ];
  let sBad = 0;
  for (const [label, over] of cases) {
    const chS = mkCharS([mkInstS(over)]);
    const pkgS = convertCharacterToRuntimePackage(chS);
    const partS = pkgS.parts.find((x) => x.key === 'gem');
    const entry = partS?.glow;
    const st = entry?.stamps?.[0];
    // 真值参数取编辑器侧解析结果（包内 params 已删发光形状键，见死字段清理）
    const resolved = resolveDynamicPatterns((chS as never as { nodes: { gem: { dynamicPatterns: never } } }).nodes.gem.dynamicPatterns, undefined)[0]!.instance.params as never as Record<string, unknown>;
    if (!entry || !st || st.shape !== shapeCode[over.glowShape as string]) { sBad++; console.log('  S 形状代码不符:', label, JSON.stringify(st)); continue; }
    const bytes = Buffer.from(entry.data, 'base64');
    const maskAt = (x: number, y: number) => {
      const bx = x + entry.padX, by = y + entry.padY;
      return bx >= 0 && by >= 0 && bx < entry.w && by < entry.h && bytes[(by * entry.w + bx) * 3] > 127;
    };
    const world = (resolved.glowAngleSpace as string) === 'world';
    for (const theta of [0, 40, -75, 160]) {
      const truth = glowField(resolved as never, gridS as never, theta);
      if (!truth) { sBad++; continue; }
      const vRot = -theta * Math.PI / 180;
      for (let gy = -6; gy < 15; gy++) for (let gx = -6; gx < 15; gx++) {
        const mine = channelF(st, world, maskAt, vRot, gx, gy);
        const tx = gx + truth.padX, ty = gy + truth.padY;
        const t = tx >= 0 && ty >= 0 && tx < truth.w && ty < truth.h ? truth.field[ty * truth.w + tx] : 0;
        if (Math.abs(mine - t) > 1e-6) sBad++;
      }
    }
  }
  check('S1 解析形状×基准×多角度：片元重算与主画布 glowField 逐格一致', sBad === 0);
  // 掩码语义：选中格 255、印章边缘格（场权重在 0..1 之间）存 0（不是烘焙场）
  {
    const pkgS = convertCharacterToRuntimePackage(mkCharS([mkInstS({ glowShape: 'star', glowHalo: 2, glowStarReach: 2 })]));
    const entry = pkgS.parts.find((x) => x.key === 'gem')?.glow;
    const bytes = entry ? Buffer.from(entry.data, 'base64') : null;
    const atB = (x: number, y: number) => (entry && bytes ? bytes[((y + entry.padY) * entry.w + (x + entry.padX)) * 3] : -1);
    check('S2 解析形状通道存选区掩码（选中=255、边缘=0）', atB(4, 4) === 255 && atB(5, 4) === 0 && atB(3, 3) === 0);
  }
  // 自绘印章 → 烘焙场通道：字节与 glowField 权重逐格相等
  {
    const kernel = encodeGlowMask([[false, true, false], [true, true, true], [false, true, false]]);
    const inst = mkInstS({ glowShape: 'custom', glowShapeKernel: kernel, glowHalo: 0 });
    const pkgS = convertCharacterToRuntimePackage(mkCharS([inst]));
    const partS = pkgS.parts.find((x) => x.key === 'gem');
    const entry = partS?.glow;
    const resolved = (inst as { params: never }).params; // 真值取编辑器侧实例参数（包内已删发光形状键）
    const truth = glowField(resolved, gridS as never, 0);
    const bytes = entry ? Buffer.from(entry.data, 'base64') : null;
    let ok = !!entry && entry.stamps?.[0]?.shape === 4 && !!truth && !!bytes;
    if (ok && entry && truth && bytes) {
      for (let gy = 0; gy < 9 && ok; gy++) for (let gx = 0; gx < 9; gx++) {
        const expect = Math.round(Math.max(0, Math.min(1, truth.field[(gy + truth.padY) * truth.w + (gx + truth.padX)])) * 255);
        if (bytes[((gy + entry.padY) * entry.w + (gx + entry.padX)) * 3] !== expect) { ok = false; break; }
      }
    }
    check('S3 自绘印章通道存烘焙场（形状代码 4、字节与权重场逐格相等）', ok);
  }
  // 同通道并入：参数一致 → 掩码并集+重算；参数不一致 → 烘焙场
  {
    const mkF = (pick: string, over: Record<string, unknown>, slot: string) => createDynamicInstance('辉光呼吸', {
      ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color', glowPick: pick, emitEnabled: false, glowFollowGroup: 0, ...over,
    } as never, slot);
    const gridM = [['#ff0000', '#00ff00'], ['#0000ff', '#ffff00']] as never;
    const sprM = { id: 'gsprM', width: 2, height: 2, plug: { x: 0 as never, y: 0 as never }, data: gridM, directions: { 2: { spriteId: 'gsprM', mirror: false } } } as never;
    const mkCharM = (insts: unknown[]) => ({
      id: 'chSM', name: '并入', nodes: { gem: { ...makeNode('gem', '宝石', 'gem'), dynamicPatterns: insts } },
      rootNodeIds: ['gem'], sprites: { gsprM: sprM },
      costumeSets: [{ id: 'set1', name: '默认', pieces: { gem: { ...createDefaultCostumePiece('gem'), sprites: { 2: { spriteId: 'gsprM', mirror: false } } } } }],
      activeCostumeSetId: 'set1', variants: {},
    }) as unknown as Character;
    const homo = convertCharacterToRuntimePackage(mkCharM([
      mkF('#ff0000', { glowShape: 'square', glowHalo: 1 }, '辉光一'), mkF('#00ff00', { glowShape: 'square', glowHalo: 1 }, '辉光二'),
      mkF('#0000ff', { glowShape: 'square', glowHalo: 1 }, '辉光三'), mkF('#ffff00', { glowShape: 'square', glowHalo: 1 }, '辉光四'),
    ]));
    const homoEntry = homo.parts.find((x) => x.key === 'gem')?.glow;
    check('S4 同通道并入且参数一致 → 掩码并集（形状代码 0、两选区都在 R 通道）',
      homoEntry?.stamps?.[0]?.shape === 0 && !!homoEntry
      && Buffer.from(homoEntry.data, 'base64')[((0 + homoEntry.padY) * homoEntry.w + (0 + homoEntry.padX)) * 3] === 255
      && Buffer.from(homoEntry.data, 'base64')[((1 + homoEntry.padY) * homoEntry.w + (1 + homoEntry.padX)) * 3] === 255);
    const hetero = convertCharacterToRuntimePackage(mkCharM([
      mkF('#ff0000', { glowShape: 'square', glowHalo: 1 }, '辉光一'), mkF('#00ff00', { glowShape: 'square', glowHalo: 1 }, '辉光二'),
      mkF('#0000ff', { glowShape: 'square', glowHalo: 1 }, '辉光三'), mkF('#ffff00', { glowShape: 'circle', glowHalo: 1 }, '辉光四'),
    ]));
    check('S5 同通道并入但参数不一致 → 烘焙场（形状代码 4）',
      hetero.parts.find((x) => x.key === 'gem')?.glow?.stamps?.[0]?.shape === 4);
  }
  const htmlS = buildRuntimeHtml(convertCharacterToRuntimePackage(mkCharS([mkInstS({ glowShape: 'star', glowHalo: 1 })])));
  check('S6 模板含印章重算接线且旧旋转采样已除', htmlS.includes('glowChannelF') && htmlS.includes('glowStampW') && htmlS.includes('ivec2(6, vInstId)') && !htmlS.includes('vec2 ow'));
}


// ---------- T) 片段段表演 + 运行时状态机 ----------
{
  const { buildRuntimeHtml } = await import('../src/lib/proc-runtime/runtime-template');
  const gridT = [
    ['#2ea8ff', '#2ea8ff', '#2ea8ff', '#2ea8ff'],
    ['#2ea8ff', '#2ea8ff', '#2ea8ff', '#2ea8ff'],
    ['#2ea8ff', '#2ea8ff', '#2ea8ff', '#2ea8ff'],
  ] as never;
  const sprT = {
    id: 'gsprT', width: 4, height: 3,
    plug: { x: 0 as never, y: 0 as never },
    data: gridT,
    directions: { 2: { spriteId: 'gsprT', mirror: false } },
  } as never;
  const mkSegChar = (nodeOver: Record<string, unknown>) => ({
    id: 'chT', name: '段表演测试',
    nodes: { arm: { ...makeNode('arm', '手臂', 'arm'), ...nodeOver } },
    rootNodeId: 'arm',
    rootNodeIds: ['arm'],
    sprites: { gsprT: sprT },
    costumeSets: [{ id: 'set1', name: '默认', pieces: { arm: { ...createDefaultCostumePiece('arm'), sprites: { 2: { spriteId: 'gsprT', mirror: false } } } } }],
    activeCostumeSetId: 'set1',
    variants: {},
  }) as unknown as Character;
  const triTracks = {
    angle: { interpolation: 'linear', keyframes: [{ frame: 0, value: 0 }, { frame: 6, value: 60 }, { frame: 12, value: 0 }] },
  };
  const clipOf = (over: Record<string, unknown>) => ({
    id: 'clipA', name: '挥手', puppetCharacterId: 'chT', startFrame: 3, endFrame: 8, loop: true,
    stateKeyframes: [], ...over,
  }) as never;
  const pkgSeg = convertCharacterToRuntimePackage(
    mkSegChar({ tracks: triTracks }), undefined,
    { frameRate: 12, totalFrames: 24, clips: [clipOf({})] },
  );
  const seg = pkgSeg.performances.find((p) => (p as { id?: string }).id === 'clip_clipA') as unknown as {
    duration: number; loop?: boolean; trigger?: string; mask: string[];
    graph: { nodes: Array<{ type: string; points?: [number, number][] }> };
  } | undefined;
  check('T1 片段窗烘成段表演（trigger=clip/时长=窗长÷帧率/loop 随片段）',
    !!seg && seg.trigger === 'clip' && Math.abs(seg.duration - 0.5) < 1e-9 && seg.loop === true && seg.mask.join() === 'arm');
  const segCurves = (seg?.graph.nodes ?? []).filter((n) => n.type === 'curve');
  const peak = segCurves.flatMap((c) => c.points ?? []).find(([x, y]) => Math.abs(x - 0.5) < 0.01 && Math.abs(y + Math.PI / 6) < 0.02);
  check('T2 段曲线是窗内相对增量（窗首帧为零点、窗中点=第 6 帧相对第 3 帧的 +30°）',
    segCurves.length > 0 && Math.abs(segCurves[0].points?.[0]?.[1] ?? 9) < 1e-9 && !!peak);
  const pkgFlat = convertCharacterToRuntimePackage(
    mkSegChar({ tracks: triTracks }), undefined,
    { frameRate: 12, totalFrames: 24, clips: [clipOf({ id: 'clipB', name: '静止段', startFrame: 14, endFrame: 20, loop: false })] },
  );
  check('T3 窗内无姿态变化的片段不生成段表演且点名',
    !pkgFlat.performances.some((p) => (p as { id?: string }).id === 'clip_clipB')
    && pkgFlat.warnings.some((w) => w.includes('静止段') && w.includes('未生成段表演')));
  const pkgForeign = convertCharacterToRuntimePackage(
    mkSegChar({ tracks: triTracks }), undefined,
    { frameRate: 12, totalFrames: 24, clips: [clipOf({ puppetCharacterId: 'someone-else' })] },
  );
  check('T4 归属他人的片段不进本角色包', !pkgForeign.performances.some((p) => (p as { id?: string }).id === 'clip_clipA'));

  const sm = pkgSeg.stateMachine;
  check('T5 默认状态机进包（initial=idle、三常驻态、每表演一个表演状态）',
    !!sm && sm.initial === 'idle'
    && ['idle', 'move', 'air'].every((id) => sm.states.some((s) => s.id === id && !s.performanceId))
    && sm.states.some((s) => s.performanceId === 'clip_clipA')
    && sm.states.some((s) => s.performanceId === 'tracks'));
  check('T6 默认机转移表（腾空由 grounded=0 从任意态进入、idle 与 move 由 speed01 互转）',
    !!sm && sm.transitions.some((t) => t.from === '*' && t.to === 'air' && t.when.some((c) => c.var === 'grounded' && c.op === 'eq' && c.value === 0))
    && sm.transitions.some((t) => t.from === 'idle' && t.to === 'move')
    && sm.transitions.some((t) => t.from === 'move' && t.to === 'idle'));

  const customChar = {
    ...mkSegChar({ tracks: triTracks }),
    stateMachine: {
      version: 1, initial: 'move',
      states: [{ id: 'move' }, { id: 'perf:ghost', performanceId: 'no-such-perf' }],
      transitions: [],
    },
  } as unknown as Character;
  const pkgCustom = convertCharacterToRuntimePackage(customChar, undefined, { frameRate: 12, totalFrames: 24 });
  check('T7 作者状态机直通；悬空表演引用降为常驻并点名',
    pkgCustom.stateMachine?.initial === 'move'
    && pkgCustom.stateMachine?.states.find((s) => s.id === 'perf:ghost')?.performanceId === undefined
    && pkgCustom.warnings.some((w) => w.includes('不在包内')));

  const pkgZ = convertCharacterToRuntimePackage(mkSegChar({
    tracks: {
      angle: { interpolation: 'linear', keyframes: [{ frame: 0, value: 0 }, { frame: 6, value: 30 }] },
      zIndex: { interpolation: 'step', keyframes: [{ frame: 2, value: 5 }] },
    },
  }));
  check('T8 zIndex 轨偏离静态值被点名为未进包', pkgZ.warnings.some((w) => w.includes('zIndex') && w.includes('未进包')));

  const htmlT = buildRuntimeHtml(pkgSeg);
  check('T9 模板含状态机与宿主接口（procRuntime/smUpdate/enterPerformance）',
    htmlT.includes('window.procRuntime') && htmlT.includes('smUpdate') && htmlT.includes('enterPerformance'));
  check('T10 模板含事件出口与循环回绕（perfend/perfstart/loop）',
    htmlT.includes("'perfend'") && htmlT.includes("'perfstart'") && htmlT.includes('act.perf.loop'));
  check('T11 包内嵌状态机数据（stateMachine 序列化进页面）', htmlT.includes('"stateMachine"'));
  check('T12 状态机回落与停表演接线（smPickResident 按信号重推、stopPerf/stopAll/procRuntime.stop、触发键缺失时按钮不带空括号）',
    htmlT.includes('function smPickResident') && htmlT.includes('function stopPerf') && htmlT.includes('function stopAllPerfs')
    && htmlT.includes('stop: function') && htmlT.includes('停表演')
    && htmlT.includes('perf.triggerKey ?') && !htmlT.includes("perf.triggerKey || ''"));
  // T13 语法门：模板是 TS 字面量里的 JS，tsc 不解析它；标记探针也拦不住断裂。
  // 故直接对生成的页面抽脚本做解析（只解析不执行，EMBEDDED 等运行时名字不影响解析）。
  let scriptParseError: string | null = null;
  try {
    const s = htmlT.indexOf('<script>') + '<script>'.length;
    const e = htmlT.indexOf('</script>');
    new Function(htmlT.slice(s, e));
  } catch (err) { scriptParseError = err instanceof Error ? err.message : String(err); }
  check('T13 生成页面内嵌脚本可解析（模板字面量语法门，防游离括号类断裂）', scriptParseError === null, scriptParseError ?? '');
  // T14 属性预算门：WebGL 只保证 16 个顶点属性；顶点着色器声明数与最大 location 必须守住 0-15。
  const vsStart = htmlT.indexOf('layout(location=0) in vec2 aCorner');
  const vsEnd = htmlT.indexOf('void main(){', vsStart);
  const vsLocs = [...htmlT.slice(vsStart, vsEnd).matchAll(/layout\(location=(\d+)\)/g)].map((m) => +m[1]);
  check('T14 顶点着色器属性数=7 且最大 location=6（发光侧车后远离 16 上限，防回涨）',
    vsLocs.length === 7 && Math.max(...vsLocs) === 6, `locs=${vsLocs.join(',')}`);
  // T15 setVar 通用变量行为门：从模板源码抽 setVar 真身与每帧 hostVars 构造，在桩环境真执行。
  // 静态标记证明不了三件事：通用变量真进表、保留名真拒收、并入时计算值真覆盖。
  {
    const { readFileSync } = await import('node:fs');
    const tplSrc = readFileSync(new URL('../src/lib/proc-runtime/runtime-template.ts', import.meta.url), 'utf8');
    const extractBalanced = (src: string, marker: string): string => {
      const start = src.indexOf(marker);
      if (start < 0) return '';
      let depth = 0; let inStr: string | null = null;
      for (let j = src.indexOf('{', start); j < src.length; j++) {
        const ch = src[j];
        if (inStr) { if (ch === '\\') j++; else if (ch === inStr) inStr = null; continue; }
        if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) return src.slice(start, j + 1); }
      }
      return '';
    };
    const setVarText = extractBalanced(tplSrc, 'setVar: function (name, value)').replace(/^setVar:\s*/, '');
    let sv: any = null; let svErr = '';
    try {
      sv = new Function(`
        let hostMoveX = null; let autoWalk = false; const hostCustomVars = {};
        const setVar = ${setVarText};
        const out = {};
        out.generic = setVar('rage', 1) === true && hostCustomVars.rage === 1;
        out.coerce = setVar('rage', '2.5') === true && hostCustomVars.rage === 2.5;
        out.reserved = setVar('grounded', 0) === false && !('grounded' in hostCustomVars)
          && setVar('phase', 1) === false && setVar('t', 1) === false && setVar('speed01', 1) === false
          && setVar('wall', 1) === false && setVar('ledge', 1) === false;
        out.nan = setVar('rage', 'abc') === false && hostCustomVars.rage === 2.5;
        out.del = setVar('rage', null) === true && !('rage' in hostCustomVars);
        out.moveX = setVar('moveX', 0.5) === true && hostMoveX === 0.5;
        out.autoWalk = setVar('autoWalk', 1) === true && autoWalk === true;
        return out;
      `)();
    } catch (err) { svErr = err instanceof Error ? err.message : String(err); }
    check('T15a setVar 行为：通用变量进表/字符串转数/保留名拒收/NaN 拒收/null 删除/moveX 与 autoWalk 旧通道不变',
      !!sv && Object.values(sv).every(Boolean), svErr || JSON.stringify(sv));
    const hvStart = tplSrc.indexOf('const hostVars = Object.assign({}, hostCustomVars,');
    const hvStmt = hvStart >= 0 ? tplSrc.slice(hvStart, tplSrc.indexOf('});', hvStart) + 3) : '';
    let hv: any = null; let hvErr = '';
    try {
      hv = new Function(`
        const hostCustomVars = { rage: 5, grounded: 0 };
        const behaviorT = 1.2, phaseAcc = 0.5, ix = 0;
        const inp = { iy: 0 };
        const char = { onGround: true, wallDir: 0, ledge: null };
        ${hvStmt}
        return hostVars;
      `)();
    } catch (err) { hvErr = err instanceof Error ? err.message : String(err); }
    check('T15b hostVars 并入：通用变量可读、逐帧计算值覆盖同名（预置 grounded=0 仍以本帧 1 为准）',
      !!hv && hv.rage === 5 && hv.grounded === 1 && hv.t === 1.2 && hv.moveX === 0 && hv.speed01 === 0 && hv.wall === 0 && hv.ledge === 0,
      hvErr || JSON.stringify(hv));
    check('T15c 生成页面含通用变量表接线', htmlT.includes('hostCustomVars[name] = num') && htmlT.includes('Object.assign({}, hostCustomVars,'));
  }
}

// ---------- N) 子图实例化（方向甲）：展开/进包/打包全链 ----------
{
  const { expandSurfaceGraph, subgraphLibraryOf, graphHasRefs } = await import('../src/lib/proc-runtime/graph-expand');
  const { PATTERN_TEMPLATES, instantiatePattern } = await import('../src/lib/proc-runtime/pattern-templates');
  const { analyzePackSelection, rewriteWithSubgraphRefs } = await import('../src/lib/proc-runtime/graph-pack');
  const { createSurfaceBaker } = await import('../src/lib/proc-runtime/bake-src');
  const bakerN = createSurfaceBaker();
  const shapeN = { kind: 'rect', size: [24, 24] as [number, number], roundness: 0 };
  const bakeHex = (g: unknown) => Buffer.from(bakerN.compileTileDAG(shapeN as never, g as never, 0).data).toString('hex');
  const scalesTpl = PATTERN_TEMPLATES.find((t) => t.id === 'scales')!;
  const libN = subgraphLibraryOf(PATTERN_TEMPLATES);
  const scalesApplied = instantiatePattern(scalesTpl);
  const scalesHex = bakeHex(scalesApplied);

  const hostN = {
    version: 1 as const,
    nodes: [
      { id: 'in', op: 'inside' },
      { id: 'r1', op: 'ref', params: { ref: 'scales', out: 'main' } },
      { id: 'r2', op: 'ref', params: { ref: 'scales', out: 'shadow' } },
      { id: 'r3', op: 'ref', params: { ref: 'scales', out: 'edge' } },
    ],
    writes: [
      { from: 'in', slot: 2, at: 0.5 },
      { from: 'r1', slot: 3, at: 0 },
      { from: 'r2', slot: 2, at: 0.35 },
      { from: 'r3', slot: 5, at: 0.45 },
    ],
    params: {},
  };
  const expN = expandSurfaceGraph(hostN as never, libN);
  check('N1 三引用同实例展开烘焙 == 鳞片原图（逐字节）', bakeHex(expN.graph) === scalesHex && expN.warnings.length === 0);
  check(`N2 按实例去重不退化成树（展开 ${expN.graph.nodes.length} 节点 == 宿主 1 + 鳞片 ${scalesTpl.graph.nodes.length}）`,
    expN.graph.nodes.length === 1 + scalesTpl.graph.nodes.length);
  check('N3 无 ref 图展开恒等', (() => {
    const e = expandSurfaceGraph(scalesApplied as never, libN);
    return bakeHex(e.graph) === scalesHex && e.graph.nodes.length === scalesApplied.nodes.length;
  })());
  check('N4 参数覆盖逐字节等值（cw=14）', (() => {
    const h = structuredClone(hostN);
    for (const nd of h.nodes) if (nd.op === 'ref') nd.params = { ...nd.params, cw: 14 };
    const truth = { ...scalesApplied, params: { ...scalesApplied.params, cw: 14 } };
    return bakeHex(expandSurfaceGraph(h as never, libN).graph) === bakeHex(truth);
  })());
  check('N5 环/未解析点名 + 零场', (() => {
    const bad = {
      version: 1 as const,
      nodes: [
        { id: 'x', op: 'ref', params: { ref: 'nope' } },
        { id: 'y', op: 'ref', params: { ref: 'scales', out: 'main', cw: '$cw' } },
      ],
      writes: [{ from: 'x', slot: 2 }, { from: 'y', slot: 3, at: 0 }],
      params: {},
    };
    const e = expandSurfaceGraph(bad as never, libN);
    return e.warnings.some((w) => w.includes('未解析')) && bakeHex(e.graph).length > 0;
  })());

  // convert 进包：ref 图展开后落包（包内无 ref），烘焙与原图一致
  const appRef = { ...createDefaultParametricAppearance(), surfaceGraph: structuredClone(hostN) };
  const chN = {
    id: 'chN', name: '子图进包',
    nodes: { torso: makeNode('torso', '躯干', 'torso') },
    rootNodeId: 'torso', rootNodeIds: ['torso'],
    costumeSets: [{ id: 'set1', name: '默认', pieces: { torso: { ...createDefaultCostumePiece('torso'), parametric: appRef } } }],
    activeCostumeSetId: 'set1', variants: {},
  } as unknown as Character;
  const pkgN = convertCharacterToRuntimePackage(chN, undefined, { frameRate: 8 });
  const pkgGraph = pkgN.parts.find((p) => p.key === 'torso')?.base.surfaceGraph;
  check('N6 进包图已展开（无 ref 算子残留）',
    !!pkgGraph && !graphHasRefs(pkgGraph as never) && pkgGraph.nodes.every((n) => n.op !== 'ref'));
  check('N7 进包图烘焙 == 鳞片原图', !!pkgGraph && bakeHex(pkgGraph) === scalesHex);
  const appBad = { ...createDefaultParametricAppearance(), surfaceGraph: {
    version: 1 as const,
    nodes: [{ id: 'x', op: 'ref', params: { ref: 'ghost-tpl' } }],
    writes: [{ from: 'x', slot: 2 }],
    params: {},
  } };
  const chN2 = {
    ...chN,
    costumeSets: [{ id: 'set1', name: '默认', pieces: { torso: { ...createDefaultCostumePiece('torso'), parametric: appBad } } }],
  } as unknown as Character;
  const pkgN2 = convertCharacterToRuntimePackage(chN2, undefined, { frameRate: 8 });
  check('N8 未解析引用进包点名警告', pkgN2.warnings.some((w) => w.includes('未解析') && w.includes('ghost-tpl')));

  // 主画布烘焙 parity：ref 外观与平图外观产物逐像素一致
  {
    const { buildParametricSprite } = await import('../src/lib/proc-runtime/main-canvas');
    const sprRef = buildParametricSprite(appRef as never, 'nkey');
    const sprFlat = buildParametricSprite({ ...createDefaultParametricAppearance(), surfaceGraph: scalesApplied } as never, 'nkey');
    check('N9 主画布 ref 外观烘焙 == 平图外观', !!sprRef && !!sprFlat
      && JSON.stringify(sprRef.data) === JSON.stringify(sprFlat.data));
  }

  // 打包：选区校验 + 重写往返烘焙等值
  {
    const selAll = new Set(scalesApplied.nodes.map((n) => n.id).filter((id) => id !== 'in'));
    const ana = analyzePackSelection(scalesApplied as never, selAll, scalesTpl.params);
    check('N10 打包分析通过（边界=写出消费节点、暴露参数齐）',
      ana.ok && ana.boundary.length === 3 && ana.exposedKeys.join(',') === 'cw,ch,gap,shadow');
    const libPack = subgraphLibraryOf([...PATTERN_TEMPLATES, {
      id: 'user-pack-test', params: ana.subgraph!.paramDefs,
      graph: ana.subgraph!.graph, outputs: ana.subgraph!.outputs,
    }]);
    const rewritten = rewriteWithSubgraphRefs(scalesApplied as never, selAll, 'user-pack-test', ana.boundary, ana.exposedKeys);
    check('N11 打包往返：重写图展开烘焙 == 原图逐字节',
      bakeHex(expandSurfaceGraph(rewritten, libPack).graph) === scalesHex);
    const anaBad = analyzePackSelection(scalesApplied as never, new Set(['rep']), scalesTpl.params);
    check('N12 带外部输入边的选区被拒（子图无字段输入口）', !anaBad.ok && (anaBad.reason ?? '').includes('输入边'));
  }
}

// ---------- P) 追随段：增量曲线烘焙进包 + 模板采样应用 ----------
{
  const { createDynamicInstance, defaultDynamicParams } = await import('../src/lib/dynamic-patterns');
  const { readFileSync } = await import('node:fs');
  const followParams = (over: Record<string, unknown>) => ({
    ...defaultDynamicParams(), emitEnabled: false,
    followEnabled: true, followSource: 'arm', followDelaySec: 0.3, followAmount: 1, followRotate: true,
    ...over,
  }) as never;
  const paraPiece = (slot: string, dyn?: unknown[]) => {
    const p = createDefaultCostumePiece(slot);
    p.parametric = { ...createDefaultParametricAppearance() } as never;
    if (dyn) (p as { dynamicPatterns?: unknown[] }).dynamicPatterns = dyn as never;
    return p;
  };
  const mkChar = (capeNodeDyn: unknown[] | undefined, capePieceDyn: unknown[] | undefined, src: string) => ({
    id: 'chP', name: '追随',
    nodes: {
      torso: {
        ...makeNode('torso', '躯干', 'torso'),
        children: ['arm', 'cape'],
        transform: { x: 0, y: 0, angle: 0, variantIndex: 6, stretch: 1 },
      },
      arm: {
        ...makeNode('arm', '手臂', 'arm', 'torso'),
        tracks: { x: { interpolation: 'linear', keyframes: [{ frame: 0, value: 0 }, { frame: 12, value: 192 }] } },
      },
      cape: { ...makeNode('cape', '披风', 'cape', 'torso'), dynamicPatterns: capeNodeDyn },
    },
    rootNodeId: 'torso',
    rootNodeIds: ['torso'],
    costumeSets: [
      { id: 'set1', name: '默认', pieces: { torso: paraPiece('torso'), arm: paraPiece('arm'), cape: paraPiece('cape', capePieceDyn) } },
      { id: 'set2', name: '替换', pieces: { torso: paraPiece('torso'), arm: paraPiece('arm'), cape: paraPiece('cape', capePieceDyn) } },
    ],
    activeCostumeSetId: 'set1',
    variants: {},
  }) as unknown as Character;
  const samplePts = (pts: [number, number][] | undefined, u: number): number => {
    if (!pts || pts.length === 0) return 0;
    if (u <= pts[0]![0]) return pts[0]![1];
    for (let i = 1; i < pts.length; i++) {
      if (u <= pts[i]![0]) {
        const [x0, y0] = pts[i - 1]!, [x1, y1] = pts[i]!;
        return x1 > x0 ? y0 + ((y1 - y0) * (u - x0)) / (x1 - x0) : y1;
      }
    }
    return pts[pts.length - 1]![1];
  };

  const instNode = createDynamicInstance('追随', followParams({}), '身体');
  const pkg = convertCharacterToRuntimePackage(
    mkChar([instNode], undefined, 'arm'), undefined, { frameRate: 10, totalFrames: 12 });
  const capeDyn = pkg.parts.find((p) => p.key === 'cape')?.dynamic?.[0];
  const fc = capeDyn?.followCurve;
  // 锚定版（甲）：只烘 da（摆角）+ ds（沿轴缩放），不再有 dx/dy。
  // 臂长 L 由披风参数化件几何换算（size 高/2 + pivot y），从包内读。
  const capeBase = pkg.parts.find((p) => p.key === 'cape')?.base;
  const L = (capeBase?.size[1] ?? 0) / 2 + (capeBase?.pivot[1] ?? 0);
  check('P1 追随锚定曲线进包（da/ds 有、dx/dy 无）', !!fc?.da && !!fc?.ds && !fc?.dx && !fc?.dy);
  check('P1 u=0 摆角为 0、缩放为 1', Math.abs(samplePts(fc?.da, 0)) < 0.03 && Math.abs(samplePts(fc?.ds, 0) - 1) < 0.02);
  check('P1 u=1/6（第 2 帧，滞后未满）摆角 = atan2(−2, L)',
    Math.abs(samplePts(fc?.da, 1 / 6) - Math.atan2(-2, L)) < 0.03);
  check('P1 u=0.5（第 6 帧）摆角 = atan2(−3, L)、缩放 = hypot(L, 3)/L',
    Math.abs(samplePts(fc?.da, 0.5) - Math.atan2(-3, L)) < 0.03
    && Math.abs(samplePts(fc?.ds, 0.5) - Math.hypot(L, 3) / L) < 0.02);
  check('P1 u=1（末帧）摆角仍 = atan2(−3, L)（匀速下滞后恒定）',
    Math.abs(samplePts(fc?.da, 1) - Math.atan2(-3, L)) < 0.03);
  const set2Dyn = (pkg.costumes['set2'] as { __dynamic?: Record<string, { followCurve?: unknown }[]> })?.__dynamic?.['cape']?.[0];
  check('P2 服装集 __dynamic 的同实例也挂曲线', !!set2Dyn?.followCurve);

  const pkgBad = convertCharacterToRuntimePackage(
    mkChar([createDynamicInstance('追随', followParams({ followSource: 'nope' }), '身体')], undefined, 'nope'),
    undefined, { frameRate: 10, totalFrames: 12 });
  check('P3 坏源部件点名警告', pkgBad.warnings.some((w) => w.includes('追随') && w.includes('nope')));
  check('P3 坏源不挂曲线', !pkgBad.parts.find((p) => p.key === 'cape')?.dynamic?.[0]?.followCurve);
  const pkgEmpty = convertCharacterToRuntimePackage(
    mkChar([createDynamicInstance('追随', followParams({ followSource: '' }), '身体')], undefined, ''),
    undefined, { frameRate: 10, totalFrames: 12 });
  check('P3 未选源点名警告', pkgEmpty.warnings.some((w) => w.includes('追随') && w.includes('未选源')));
  const pkgStill = convertCharacterToRuntimePackage(
    mkChar([createDynamicInstance('追随', followParams({ followSource: 'torso' }), '身体')], undefined, 'torso'),
    undefined, { frameRate: 10, totalFrames: 12 });
  check('P4 源静止时无曲线、无警告（不是错误）',
    !pkgStill.parts.find((p) => p.key === 'cape')?.dynamic?.[0]?.followCurve
    && !pkgStill.warnings.some((w) => w.includes('追随')));

  const tplText = readFileSync(new URL('../src/lib/proc-runtime/runtime-template.ts', import.meta.url), 'utf8');
  check('P5 模板含追随采样与应用接线', tplText.includes('followSampleAt') && tplText.includes('inst.followCurve'));
  const m = tplText.match(/function followSampleAt\(points, u\) \{[\s\S]*?\n\}/);
  check('P5 followSampleAt 可提取', !!m);
  if (m && fc?.da) {
    const sampler = new Function(`${m[0]}\nreturn followSampleAt;`)() as (p: [number, number][], u: number) => number;
    const capeBase2 = pkg.parts.find((p) => p.key === 'cape')?.base;
    const L2 = (capeBase2?.size[1] ?? 0) / 2 + (capeBase2?.pivot[1] ?? 0);
    check('P5 模板采样器采锚定摆角曲线 u=0.5 得 atan2(−3, L)',
      Math.abs(sampler(fc.da, 0.5) - Math.atan2(-3, L2)) < 0.05);
    check('P5 模板采样器两端钳制', sampler(fc.da, -1) === sampler(fc.da, 0) && sampler(fc.da, 2) === sampler(fc.da, 1));
  }
}

// ============ Q 组：模式库 DAG 分层（条目版本 + 动态图化展开） ============
{
  const LE = await import('../src/lib/library-entries');
  const DE = await import('../src/lib/dynamic-expand');
  const { findDynamicTemplate: fdt } = await import('../src/lib/dynamic-patterns');
  const paramsEq = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    Object.keys(b).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

  // Q1 样板等值：组合展开 == 原「挤压冒热气」扁平模板（逐键）
  const exQ = DE.expandDynamicEntry(LE.BUILTIN_INDEX, 'dyn-squeeze-steam', 1);
  check('Q1 样板展开无误', !!exQ.params && exQ.errors.length === 0);
  check('Q1 样板展开逐键等值原模板（含调制边折出的 linkToDeform）',
    !!exQ.params && paramsEq(exQ.params as never, fdt('挤压冒热气')!.params as never));
  // Q2 其余内置叶子展开等值各自模板
  let leavesOk = true;
  for (const [id, name] of [['dyn-breath', '呼吸起伏'], ['dyn-fire-ring', '火焰环绕'], ['dyn-lag', '垂饰滞后'], ['dyn-glow-breath', '辉光呼吸']] as const) {
    const r = DE.expandDynamicEntry(LE.BUILTIN_INDEX, id, 1);
    if (!r.params || !paramsEq(r.params as never, fdt(name)!.params as never)) leavesOk = false;
  }
  check('Q2 内置叶子展开等值模板（呼吸/火焰环/垂饰滞后/辉光呼吸）', leavesOk);
  // Q3 草稿/发布：已发布版本不可变
  const eBase: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-x', kind: 'dynamic', name: 'x', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'leaf', segments: { rate: 5 }, expose: ['rate'] } },
  };
  const v1Snapshot = JSON.stringify(eBase.versions[1]);
  const drafted = LE.withDraft(eBase, { kind: 'leaf', segments: { rate: 9 }, expose: ['rate'] });
  const published = LE.publishDraft(drafted)!;
  check('Q3 发布后 latest=2 且 v1 内容不变、草稿清空',
    published.latest === 2 && JSON.stringify(published.versions[1]) === v1Snapshot
    && (published.versions[2] as { segments: { rate: number } }).segments.rate === 9
    && published.draft === undefined && LE.publishDraft(eBase) === undefined);
  check('Q3 钉 v1 展开仍得 rate 5、钉 v2 得 9',
    DE.expandDynamicEntry(LE.libraryIndexOf([published]), 'u-x', 1).params?.rate === 5
    && DE.expandDynamicEntry(LE.libraryIndexOf([published]), 'u-x', 2).params?.rate === 9);
  // Q4 段冲突拒绝 + followParams 裁决豁免
  const leafA: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-a', kind: 'dynamic', name: 'a', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'leaf', segments: { rate: 5, color: '#111111' }, expose: ['rate', 'color'] } },
  };
  const leafB: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-b', kind: 'dynamic', name: 'b', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'leaf', segments: { rate: 7, life: 2 }, expose: ['rate', 'life'] } },
  };
  const parentConflict: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-p', kind: 'dynamic', name: 'p', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'parent', children: [{ entry: 'u-a', version: 1 }, { entry: 'u-b', version: 1 }], coordination: [] } },
  };
  const idxC = LE.libraryIndexOf([leafA, leafB, parentConflict]);
  const exC = DE.expandDynamicEntry(idxC, 'u-p', 1);
  check('Q4 两子模式同写 rate → 段冲突点名拒绝', !exC.params && exC.errors.some((e) => e.includes('段冲突') && e.includes('rate')));
  const parentAdj: import('../src/lib/library-entries').LibraryEntry = {
    ...parentConflict, id: 'u-p2',
    versions: { 1: { kind: 'parent', children: [{ entry: 'u-a', version: 1 }, { entry: 'u-b', version: 1 }], coordination: [{ type: 'followParams', leader: 0, follower: 1, keys: ['rate'] }] } },
  };
  const exAdj = DE.expandDynamicEntry(LE.libraryIndexOf([leafA, leafB, parentAdj]), 'u-p2', 1);
  check('Q4 followParams 裁决后免冲突且取 leader 值（rate 5、life 2 并存）',
    exAdj.params?.rate === 5 && exAdj.params?.life === 2);
  // Q5 环检（跨版本同 id 亦算环）+ 去重
  const cycA: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-ca', kind: 'dynamic', name: 'ca', cluster: '我的', latest: 2,
    versions: {
      1: { kind: 'leaf', segments: { rate: 1 }, expose: ['rate'] },
      2: { kind: 'parent', children: [{ entry: 'u-cb', version: 1 }], coordination: [] },
    },
  };
  const cycB: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-cb', kind: 'dynamic', name: 'cb', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'parent', children: [{ entry: 'u-ca', version: 1 }], coordination: [] } },
  };
  const exCyc = DE.expandDynamicEntry(LE.libraryIndexOf([cycA, cycB]), 'u-ca', 2);
  check('Q5 A@2→B→A@1 按 id 判环拒绝', !exCyc.params && exCyc.errors.some((e) => e.includes('成环')));
  const dupParent: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-dp', kind: 'dynamic', name: 'dp', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'parent', children: [{ entry: 'u-a', version: 1 }, { entry: 'u-a', version: 1 }], coordination: [] } },
  };
  const exDup = DE.expandDynamicEntry(LE.libraryIndexOf([leafA, dupParent]), 'u-dp', 1);
  check('Q5 同实例两引用去重展开（不自冲突）', exDup.params?.rate === 5 && exDup.errors.length === 0);
  // Q6 phase 折叠（跨段相位对齐到基准）
  const phA: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-pa', kind: 'dynamic', name: 'pa', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'leaf', segments: { deformEnabled: true, deformPhase: 0.2 }, expose: ['deformPhase'] } },
  };
  const phB: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-pb', kind: 'dynamic', name: 'pb', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'leaf', segments: { glowEnabled: true, glowPhase: 0 }, expose: ['glowPhase'] } },
  };
  const phParent: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-pp', kind: 'dynamic', name: 'pp', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'parent', children: [{ entry: 'u-pa', version: 1 }, { entry: 'u-pb', version: 1 }], coordination: [{ type: 'phase', baseChild: 0, offsets: { 1: 0.3 } }] } },
  };
  const exPh = DE.expandDynamicEntry(LE.libraryIndexOf([phA, phB, phParent]), 'u-pp', 1);
  check('Q6 相位边：发光相位对齐到形变基准 0.2 + 偏移 0.3 = 0.5', Math.abs((exPh.params?.glowPhase ?? -1) - 0.5) < 1e-9);
  // Q7 调制不支持通道点名 + 参数口拦截
  const modBad: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-mb', kind: 'dynamic', name: 'mb', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'parent', children: [{ entry: 'u-pa', version: 1 }, { entry: 'u-pb', version: 1 }], coordination: [{ type: 'modulate', fromChild: 1, from: 'glowPulse', toChild: 0, toKey: 'rate', depth: 0.5 }] } },
  };
  const exMb = DE.expandDynamicEntry(LE.libraryIndexOf([phA, phB, modBad]), 'u-mb', 1);
  check('Q7 发光脉冲调制 v1 无通道 → 点名拒绝', !exMb.params && exMb.errors.some((e) => e.includes('无对应通道')));
  const exposeBad: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-eb', kind: 'dynamic', name: 'eb', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'parent', children: [{ entry: 'u-a', version: 1, overrides: { life: 3 } }], coordination: [] } },
  };
  const exEb = DE.expandDynamicEntry(LE.libraryIndexOf([leafA, exposeBad]), 'u-eb', 1);
  check('Q7 覆盖参数口外的键（life 不在 u-a 口内）→ 点名拒绝', !exEb.params && exEb.errors.some((e) => e.includes('参数口')));
  // Q8 表面 ref 钉版本：@1/@2/无@ 各取其版
  const surfEntry: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-surf', kind: 'surface', name: 's', cluster: '我的', latest: 2,
    versions: {
      1: { params: [], graph: { version: 1, nodes: [{ id: 'c', op: 'const', params: { v: 1 } }], writes: [{ from: 'c', slot: 3, at: 0.25 }], params: {} } as never },
      2: { params: [], graph: { version: 1, nodes: [{ id: 'c', op: 'const', params: { v: 2 } }], writes: [{ from: 'c', slot: 3, at: 0.25 }], params: {} } as never },
    },
  };
  const { expandSurfaceGraph: expS, subgraphLibraryOf: subLibOf } = await import('../src/lib/proc-runtime/graph-expand');
  const libS = subLibOf(LE.surfaceLibEntriesOf([surfEntry]));
  const hostOf = (ref: string) => ({
    version: 1 as const,
    nodes: [{ id: 'r', op: 'ref', params: { ref } }],
    writes: [{ from: 'r', slot: 3 }],
    params: {},
  });
  const vOf = (ref: string) => {
    const r = expS(hostOf(ref) as never, libS);
    return (r.graph.nodes.find((n) => n.op === 'const')?.params as { v?: number } | undefined)?.v;
  };
  check('Q8 ref 钉 u-surf@1 得 v1、@2 得 v2、无@ 得最新版 v2',
    vOf('u-surf@1') === 1 && vOf('u-surf@2') === 2 && vOf('u-surf') === 2);
  // Q9 反向索引与版本回收
  const bEntry: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-rb', kind: 'dynamic', name: 'rb', cluster: '我的', latest: 3,
    versions: {
      1: { kind: 'leaf', segments: { rate: 1 }, expose: ['rate'] },
      2: { kind: 'leaf', segments: { rate: 2 }, expose: ['rate'] },
      3: { kind: 'leaf', segments: { rate: 3 }, expose: ['rate'] },
    },
  };
  const aRef: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-ra', kind: 'dynamic', name: 'ra', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'parent', children: [{ entry: 'u-rb', version: 1 }], coordination: [] } },
  };
  const rIdx = LE.reverseIndex([aRef, bEntry]);
  check('Q9 被钉版本与最新版不可删、中间游离版本可删',
    LE.versionPinned(rIdx, bEntry, 1) && LE.versionPinned(rIdx, bEntry, 3)
    && !LE.versionPinned(rIdx, bEntry, 2)
    && LE.deleteVersion(bEntry, 1, rIdx) === undefined
    && LE.deleteVersion(bEntry, 2, rIdx)?.versions[2] === undefined);
  check('Q9 条目删除拦截：u-rb 被 u-ra 钉住', LE.entryDeleteBlockers(bEntry, rIdx).includes('u-ra')
    && LE.entryDeleteBlockers(aRef, rIdx).length === 0);
  // Q10 convert 权威重展开：快照错也要按钉版本展开；悬空引用点名回退
  const mkCharQ = (inst: unknown) => ({
    id: 'chQ', name: 'Q骑士',
    nodes: {
      torso: { ...makeNode('torso', '躯干', 'torso'), dynamicPatterns: [inst] },
    },
    rootNodeId: 'torso', rootNodeIds: ['torso'],
    costumeSets: [{
      id: 'set1', name: '默认',
      pieces: { torso: { nodeId: 'torso', zIndex: 0, parametric: createDefaultParametricAppearance() } },
    }],
    activeCostumeSetId: 'set1', variants: {},
  } as unknown as Character);
  const pkgQ = convertCharacterToRuntimePackage(mkCharQ({
    id: 'dq1', slot: 'main', enabled: true,
    params: { ...fdt('呼吸起伏')!.params, rate: 999 },
    patternRef: { id: 'dyn-breath', version: 1 },
    overrides: { rate: 33 },
  }), undefined, { frameRate: 8, totalFrames: 8, libraryEntries: LE.BUILTIN_ENTRIES });
  const dynQ = (pkgQ.parts as unknown as { dynamic?: { params: { rate: number } }[] }[]).flatMap((p) => p.dynamic ?? []);
  check('Q10 convert 按钉版本+覆盖权威展开（rate 33，非快照 999）', dynQ.some((d) => d.params.rate === 33));
  const pkgQ2 = convertCharacterToRuntimePackage(mkCharQ({
    id: 'dq2', slot: 'main', enabled: true,
    params: { ...fdt('呼吸起伏')!.params, rate: 44 },
    patternRef: { id: 'dyn-ghost', version: 1 },
  }), undefined, { frameRate: 8, totalFrames: 8, libraryEntries: LE.BUILTIN_ENTRIES });
  const dynQ2 = (pkgQ2.parts as unknown as { dynamic?: { params: { rate: number } }[] }[]).flatMap((p) => p.dynamic ?? []);
  check('Q10 悬空引用点名警告且沿用快照（rate 44）',
    pkgQ2.warnings.some((w) => w.includes('展开失败') && w.includes('dyn-ghost'))
    && dynQ2.some((d) => d.params.rate === 44));
}

// ============ R 组：条目治理纯函数（管理面板地基） ============
{
  const LE = await import('../src/lib/library-entries');
  const { defaultDynamicParams: ddp } = await import('../src/lib/dynamic-patterns');
  const eA: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-a', kind: 'dynamic', name: '原', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'leaf', segments: { rate: 1 }, expose: ['rate'] } },
  };
  const legacyDup = { ...eA, name: '旧副本' };
  const eB: import('../src/lib/library-entries').LibraryEntry = {
    id: 'u-b', kind: 'dynamic', name: '新', cluster: '我的', latest: 1,
    versions: { 1: { kind: 'leaf', segments: {}, expose: [] } },
  };
  const merged = LE.mergeLegacyEntries([eA], [legacyDup, eB]);
  check('R1 legacy 增量并入按 id 去重且不覆盖已有条目',
    merged.length === 2 && merged[0]!.name === '原' && merged[1]!.id === 'u-b');
  const dynLegacy = LE.legacyDynToEntries([{
    name: '旧动态', params: { ...ddp(), rate: 5 },
  }]);
  check('R2 旧动态模板转叶子条目（仅差量键、id 按名）',
    dynLegacy[0]!.id === 'user-dyn-旧动态'
    && JSON.stringify((dynLegacy[0]!.versions[1] as { segments: object }).segments) === '{"rate":5}');
  const surfLegacy = LE.legacySurfaceToEntries([{
    id: 'user-zz', name: '旧表面', cluster: '我的',
    params: [], graph: { version: 1, nodes: [], writes: [], params: {} } as never,
  }]);
  check('R3 旧表面模板转条目 v1', surfLegacy[0]!.kind === 'surface' && surfLegacy[0]!.latest === 1);
  const refs = LE.refsOfDef({
    params: [], graph: {
      version: 1,
      nodes: [
        { id: 'a', op: 'ref', params: { ref: 'x@2' } },
        { id: 'b', op: 'ref', params: { ref: 'y' } },
        { id: 'c', op: 'const', params: { v: 1 } },
      ],
      writes: [], params: {},
    } as never,
  });
  check('R4 表面 def 引用扫描（钉版与浮动都收）',
    refs.length === 2 && refs[0]!.id === 'x' && refs[0]!.version === 2
    && refs[1]!.id === 'y' && refs[1]!.version === undefined);
}

// ============ T 组：模式库缩略图（烘焙图 + 动态定格图） ============
{
  const TH = await import('../src/lib/library-thumbs');
  const LE = await import('../src/lib/library-entries');
  const { findDynamicTemplate: fdt } = await import('../src/lib/dynamic-patterns');
  const alphaCount = (img: { data: Uint8ClampedArray }) => {
    let n = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i]! > 0) n++;
    return n;
  };
  const scalesEntry = LE.BUILTIN_ENTRIES.find((e) => e.id === 'scales')!;
  const surfDef = scalesEntry.versions[1] as import('../src/lib/library-entries').SurfaceEntryDef;
  const s1 = TH.surfaceThumbRGBA(surfDef)!;
  const s2 = TH.surfaceThumbRGBA(surfDef)!;
  check('T1 表面缩略图非空且确定性（两烘逐字节同）',
    !!s1 && alphaCount(s1) > 400 && Buffer.from(s1.data).equals(Buffer.from(s2.data)));
  const poster1 = TH.dynamicPosterRGBA(fdt('挤压冒热气')!.params);
  const poster2 = TH.dynamicPosterRGBA(fdt('挤压冒热气')!.params);
  check('T2 动态定格图非空且确定性（挤压冒热气：精灵+粒子）',
    alphaCount(poster1) > 900 && Buffer.from(poster1.data).equals(Buffer.from(poster2.data)));
  const glowPoster = TH.dynamicPosterRGBA(fdt('辉光呼吸')!.params);
  const plainPoster = TH.dynamicPosterRGBA(fdt('呼吸起伏')!.params);
  check('T3 定格图覆盖：辉光呼吸 > 呼吸起伏（注：此式较弱，强口径见 U4 关发光对照）',
    alphaCount(glowPoster) > alphaCount(plainPoster));
  const spr = TH.sampleSpriteGrid();
  check('T4 示例精灵 20×20 且有实体像素',
    spr.length === 20 && spr.flat().filter(Boolean).length > 150);
}

// ============ U 组：模式库扩充（子模式组合父模式） ============
{
  const LE = await import('../src/lib/library-entries');
  const DE = await import('../src/lib/dynamic-expand');
  const TH = await import('../src/lib/library-thumbs');
  const { glowField } = await import('../src/lib/dynamic-patterns');
  // U1 全库动态条目展开无误（冲突/环/悬空全指出来）
  const failures: string[] = [];
  let dynCount = 0;
  for (const e of LE.BUILTIN_ENTRIES) {
    if (e.kind !== 'dynamic') continue;
    dynCount++;
    const r = DE.expandDynamicEntry(LE.BUILTIN_INDEX, e.id, e.latest);
    if (!r.params) failures.push(`${e.id}: ${r.errors.join('；')}`);
  }
  check(`U1 全库 ${dynCount} 个动态条目展开成功`, failures.length === 0);
  if (failures.length > 0) console.log('   展开失败明细:', failures.join(' | '));
  const ex = (id: string) => DE.expandDynamicEntry(LE.BUILTIN_INDEX, id, 1).params!;
  // U2 配合边折叠到位
  check('U2 燃烧：调制边折出 linkToDeform 0.5 且焰形+火星色都在',
    ex('dyn-burning').linkToDeform === 0.5
    && ex('dyn-burning').glowShape === 'flame'
    && ex('dyn-burning').color === '#ffb347');
  check('U2 熔岩沸腾（父套父）：脉冲形变+灰烬+余烬辉光齐备',
    ex('dyn-magma').deformHz === 3
    && ex('dyn-magma').color === '#9a9a9a'
    && ex('dyn-magma').glowColor === '#ff7a33'
    && ex('dyn-magma').linkToDeform === 0.5);
  check('U2 星尘环绕：相位边把星芒相位对齐到胀缩基准 +0.25',
    Math.abs(ex('dyn-stardust').glowPhase - 0.25) < 1e-9
    && ex('dyn-stardust').linkToDeform === 0.6);
  check('U2 暴雨：雨色跟寒色调（followParams 裁决）',
    ex('dyn-rainstorm').color === '#a8d8ff' && ex('dyn-rainstorm').glowColor === '#9fd8ff');
  check('U2 染烟：烟色跟暖色调', ex('dyn-dyed-smoke').color === '#ffb37a');
  // U3 发光叶子在示例精灵上真出场（取色靶区命中）
  const glowLeaves = ['dyn-glow-flame', 'dyn-glow-ember', 'dyn-glow-frost', 'dyn-glow-star', 'dyn-glow-toxic', 'dyn-glow-breath'];
  const missed = glowLeaves.filter((id) => !glowField(ex(id), TH.sampleSpriteGrid()));
  check('U3 全部发光叶子的取色在示例精灵上命中（定格图真发光）', missed.length === 0);
  if (missed.length > 0) console.log('   未命中:', missed.join(','));
  // U4 定格图发光真验证：关发光后覆盖严格变小（强于旧 T3 口径）
  const onPoster = TH.dynamicPosterRGBA(ex('dyn-glow-ember'));
  const offPoster = TH.dynamicPosterRGBA({ ...ex('dyn-glow-ember'), glowEnabled: false });
  const cov = (img: { data: Uint8ClampedArray }) => {
    let n = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i]! > 0) n++;
    return n;
  };
  check('U4 余烬辉光定格图覆盖 > 同参数关发光版', cov(onPoster) > cov(offPoster));
  // U5 父模式数量与清单
  const parentIds = LE.BUILTIN_ENTRIES.filter((e) => {
    const d = e.versions[e.latest];
    return e.kind === 'dynamic' && 'kind' in d && d.kind === 'parent';
  }).map((e) => e.id);
  check('U5 内置父模式 ≥10 个（含样板与嵌套）', parentIds.length >= 10);
}

// ============ V 组：静态库扩充（构件子图 + 组合父模板） ============
{
  const { PATTERN_TEMPLATES: PT, instantiatePattern: instP } = await import('../src/lib/proc-runtime/pattern-templates');
  const { expandSurfaceGraph: expS, subgraphLibraryOf: subOf, graphHasRefs: hasRefs } = await import('../src/lib/proc-runtime/graph-expand');
  const { createSurfaceBaker: csb } = await import('../src/lib/proc-runtime/bake-src');
  const LE = await import('../src/lib/library-entries');
  const bakerV = csb();
  const shapeV = { kind: 'rect', size: [36, 36] as [number, number], roundness: 0.1 };
  const libV = subOf(LE.surfaceLibEntriesOf(LE.allLibraryEntries()));
  const bakeOf = (tplId: string) => {
    const t = PT.find((x) => x.id === tplId)!;
    let g = instP(t);
    if (hasRefs(g)) g = expS(g, libV).graph;
    return Buffer.from(bakerV.compileTileDAG(shapeV as never, g as never, 0).data);
  };
  const nonBlank = (b: Buffer) => {
    const s = new Set<number>();
    for (let i = 0; i < b.length; i += 4) s.add(b[i]!);
    return s.size > 3;
  };
  // V1 全部表面模板（含新构件/父模板）烘焙非空且确定
  const badBake: string[] = [];
  for (const t of PT) {
    const b1 = bakeOf(t.id);
    const b2 = bakeOf(t.id);
    if (!nonBlank(b1) || !b1.equals(b2)) badBake.push(t.id);
  }
  check(`V1 全 ${PT.length} 个表面模板烘焙非空+确定`, badBake.length === 0);
  if (badBake.length > 0) console.log('   烘焙异常:', badBake.join(','));
  // V2 都市迷彩：同一构件两实例（不同种子）展开后两份 blob 节点
  const camo = PT.find((x) => x.id === 'camo-urban')!;
  const camoExp = expS(instP(camo), libV);
  const blobNodes = camoExp.graph.nodes.filter((nd) => nd.op === 'blob');
  check('V2 同构件双实例展开（种子不同→两份节点，不合并）',
    blobNodes.length === 2 && camoExp.warnings.length === 0);
  // V3 组合 ≠ 任一构件单独（装甲板 ≠ 铆钉阵/斑团）
  check('V3 装甲钢板烘焙区别于其构件',
    !bakeOf('armor').equals(bakeOf('part-rivets')) && !bakeOf('armor').equals(bakeOf('part-blob')));
  // V4 菱格的 rotate 生效：与未旋转的同构图烘焙不同
  const dia = PT.find((x) => x.id === 'part-diamond')!;
  const diaFlat = JSON.parse(JSON.stringify(instP(dia))) as typeof dia.graph;
  diaFlat.nodes = diaFlat.nodes.filter((nd) => nd.id !== 'rot');
  diaFlat.writes = diaFlat.writes.map((wr) => (wr.from === 'rot' ? { ...wr, from: 'rep' } : wr));
  const diaNoRot = Buffer.from(bakerV.compileTileDAG(shapeV as never, diaFlat as never, 0).data);
  check('V4 菱格旋转生效（与未旋转版烘焙不同）', !bakeOf('part-diamond').equals(diaNoRot));
  // V5 缩略图路径：组合模板经 surfaceThumbRGBA（内部展开）非空
  const TH = await import('../src/lib/library-thumbs');
  const armorEntry = LE.BUILTIN_ENTRIES.find((e) => e.id === 'armor')!;
  const thumb = TH.surfaceThumbRGBA(armorEntry.versions[1] as import('../src/lib/library-entries').SurfaceEntryDef);
  let thumbAlpha = 0;
  if (thumb) for (let i = 3; i < thumb.data.length; i += 4) if (thumb.data[i]! > 0) thumbAlpha++;
  check('V5 装甲钢板缩略图（ref 展开后烘焙）非空', !!thumb && thumbAlpha > 300);
}
// ---------- X) 裁剪面（main 侧，合并时由 U 改名避撞）：convert 透传 + 模板平面合成 ----------
{
  const appU = createDefaultParametricAppearance();
  const handU = makeNode('handU', '持剑手', 'hand');
  const bladeU = makeNode('bladeU', '光束', 'blade', 'handU');
  (bladeU as unknown as { clipPlane?: unknown }).clipPlane = { anchor: 'handU', angleDeg: 90, offset: 3 };
  const chU = {
    id: 'chU', name: '裁剪面',
    nodes: { handU, bladeU },
    rootNodeId: 'handU', rootNodeIds: ['handU'],
    costumeSets: [{
      id: 'set1', name: '默认',
      pieces: {
        hand: { ...createDefaultCostumePiece('hand'), parametric: appU },
        blade: { ...createDefaultCostumePiece('blade'), parametric: appU },
      },
    }],
    activeCostumeSetId: 'set1', variants: {},
  } as unknown as Character;
  const pkgU = convertCharacterToRuntimePackage(chU, undefined, { frameRate: 8 });
  const bladePart = pkgU.parts.find((p) => p.key === 'blade');
  check('X1 裁剪面进包（锚点/角度/偏移直译为平面系数）',
    !!bladePart?.clip && bladePart.clip.by === 'hand'
      && Math.abs(bladePart.clip.a) < 1e-9 && Math.abs(bladePart.clip.b - 1) < 1e-9
      && Math.abs(bladePart.clip.c + 3) < 1e-9,
    JSON.stringify(bladePart?.clip));
  const bladeBad = makeNode('bladeBad', '光束坏锚', 'blade', 'handU');
  (bladeBad as unknown as { clipPlane?: unknown }).clipPlane = { anchor: 'noSlotNode', angleDeg: 0, offset: 0 };
  const noSlot = makeNode('noSlotNode', '无槽节点', null);
  const chU2 = {
    ...chU,
    nodes: { handU, bladeBad, noSlotNode: noSlot },
  } as unknown as Character;
  const pkgU2 = convertCharacterToRuntimePackage(chU2, undefined, { frameRate: 8 });
  check('X2 锚点不是部件槽位 → 点名警告且不带裁剪',
    pkgU2.warnings.some((w) => w.includes('裁剪面'))
      && !pkgU2.parts.find((p) => p.key === 'blade')?.clip,
    pkgU2.warnings.filter((w) => w.includes('裁剪')).join('；'));

  // 模板平面合成纯函数：性质检验——随机位姿/平面/采样点下，
  // 「按锚点空间定义判保留」与「按合成平面判保留」必须一致
  {
    const { readFileSync } = await import('node:fs');
    const tplSrc = readFileSync(new URL('../src/lib/proc-runtime/runtime-template.ts', import.meta.url), 'utf8');
    const start = tplSrc.indexOf('function clipPlaneForPart');
    check('X3 模板含裁剪面合成函数', start >= 0);
    if (start >= 0) {
      let depth = 0, end = start;
      for (let i = tplSrc.indexOf('{', start); i < tplSrc.length; i++) {
        if (tplSrc[i] === '{') depth++;
        else if (tplSrc[i] === '}' && --depth === 0) { end = i + 1; break; }
      }
      const fn = new Function(`${tplSrc.slice(start, end)}\nreturn clipPlaneForPart;`)() as
        (clip: { a: number; b: number; c: number }, s: { pos: number[]; rot: number }, a2: { pos: number[]; rot: number }, mir: boolean) => number[];
      const M = (rot: number, x: number, y: number) => {
        const c = Math.cos(rot), s = Math.sin(rot);
        return [c * x + s * y, s * x - c * y];
      };
      let seed = 42;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      let consistent = true;
      for (let trial = 0; trial < 300 && consistent; trial++) {
        const selfEl = { pos: [rnd() * 40 - 20, rnd() * 40 - 20], rot: rnd() * Math.PI * 2 };
        const anchEl = { pos: [rnd() * 40 - 20, rnd() * 40 - 20], rot: rnd() * Math.PI * 2 };
        const th = rnd() * Math.PI * 2;
        const clip = { a: Math.cos(th), b: Math.sin(th), c: rnd() * 10 - 5 };
        const mir = trial % 3 === 0;
        const comp = fn(clip, selfEl, anchEl, mir);
        for (let s2 = 0; s2 < 8; s2++) {
          const w: [number, number] = [rnd() * 60 - 30, rnd() * 60 - 30];
          // 锚点空间判定：世界点 → 锚点图空间（镜像时 x 取反）
          const ao = M(anchEl.rot, w[0] - anchEl.pos[0], w[1] - anchEl.pos[1]);
          const lhs = (mir ? -clip.a : clip.a) * ao[0] + clip.b * ao[1] + clip.c >= 0;
          const so = M(selfEl.rot, w[0] - selfEl.pos[0], w[1] - selfEl.pos[1]);
          const rhs = comp[0] * so[0] + comp[1] * so[1] + comp[2] >= 0;
          if (lhs !== rhs) { consistent = false; break; }
        }
      }
      check('X4 平面合成与锚点空间定义逐点一致（300 组随机位姿×8 点，含镜像）', consistent);
    }
    check('X5 实例布局 24 float（发光侧车）+ 片元裁剪 discard + vClip 通道',
      tplSrc.includes('const INSTANCE_FLOATS = 24')
        && tplSrc.includes('vClip.x * gfv.x + vClip.y * gfv.y + vClip.z < 0.0) discard')
        && tplSrc.includes('buf[o + 7] = el.clip ? el.clip[2] : 1')
        && tplSrc.includes('buf[o + 22] = el.clip ? el.clip[0] : 0'));
  }
}

// ---------- W) 刀光：生成器双实现对拍 + 进包 ----------
{
  const { generateSlashFrame, SLASH_PRESETS, defaultSlashSpec } = await import('../src/lib/slash-fan');
  const { readFileSync } = await import('node:fs');
  const tplSrc = readFileSync(new URL('../src/lib/proc-runtime/runtime-template.ts', import.meta.url), 'utf8');
  const grabFn = (src: string, marker: string): string => {
    const start = src.indexOf(marker);
    assert.ok(start >= 0, `模板缺 ${marker}`);
    let depth = 0;
    for (let i = src.indexOf('{', start); i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
    }
    throw new Error('花括号不配平');
  };
  const palLine = tplSrc.slice(tplSrc.indexOf('const SLASH_PALETTE_RT'), tplSrc.indexOf(';', tplSrc.indexOf('const SLASH_PALETTE_RT')) + 1);
  const rtGen = new Function(
    `${palLine}\n${grabFn(tplSrc, 'function slashHexRgb')}\n${grabFn(tplSrc, 'function slashSmooth01')}\n${grabFn(tplSrc, 'function slashFrameLayout')}\n${grabFn(tplSrc, 'function slashFanFrame')}\nreturn slashFanFrame;`,
  )() as (spec: never, p: number, mir: boolean) => { w: number; h: number; plugX: number; plugY: number; data: Uint8Array };
  const specs: Record<string, unknown>[] = [
    { ...defaultSlashSpec('a') },
    ...SLASH_PRESETS.map((pr) => ({ ...defaultSlashSpec('a'), ...pr.params })),
    { ...defaultSlashSpec('a'), w: 48, h: 80, cx: 20, cy: 60, colors: ['#ffffff', '#ffee00', '#ff0000'] },
    { ...defaultSlashSpec('a'), cx: 4, cy: 60, rx: 40, ry: 34, rotDeg: 45 },
    { ...defaultSlashSpec('a'), cx: 2, cy: 2 },
    // 中心偏移（新语义）+ 逆时针扫向：双实现同样逐字节对拍
    { ...defaultSlashSpec('a'), cx: -14, cy: 22, dir: -1 },
    { ...defaultSlashSpec('a'), cx: 18, cy: -9, dir: -1, sweepDeg: 250, rotDeg: 30, a0Deg: 40 },
    { ...defaultSlashSpec('a'), cx: -30, cy: -18, dir: -1, rx: 44, ry: 30, sweepDeg: 320 },
  ];
  let parity = true;
  let midNonEmpty = 0;
  for (const spec of specs) {
    for (const p of [0, 0.2, 0.45, 0.58, 0.8, 1]) {
      for (const mir of [false, true]) {
        const a = generateSlashFrame(spec as never, p, mir);
        const b = rtGen(spec as never, p, mir);
        if (a.w !== b.w || a.h !== b.h || a.plugX !== b.plugX || a.plugY !== b.plugY || a.rgba.length !== b.data.length) { parity = false; break; }
        for (let i = 0; i < a.rgba.length; i++) if (a.rgba[i] !== b.data[i]) { parity = false; break; }
        if (!parity) break;
        if (p === 0.45 && !mir) for (let i = 3; i < a.rgba.length; i += 4) if (a.rgba[i]! > 0) midNonEmpty++;
      }
      if (!parity) break;
    }
    if (!parity) break;
  }
  check('W1 刀光生成器双实现逐字节一致（默认+四预设+自定义色/尺寸+越界几何+中心偏移/逆时针 × 6 进度 × 镜像，含有效帧布局 plug）', parity);
  check('W2 中间进度帧非空（扇形真生成）', midNonEmpty > 200, String(midNonEmpty));
  const endFrame = generateSlashFrame(defaultSlashSpec('a'), 1, false);
  check('W3 进度 1 时扇形已收完（全透明）', endFrame.rgba.every((v) => v === 0));
  check('W4 模板特效通道 + 刀光瓦片/定格接线在位',
    tplSrc.includes('vMisc.w > 3.5') && tplSrc.includes('slashTiles')
      && tplSrc.includes('act.slashSpawn') && tplSrc.includes('composite: 4'));

  // 进包：无轨道角色 + 纯刀光片段（采样块跳过时仍生成段表演）
  const appW = createDefaultParametricAppearance();
  const handW = makeNode('handW', '持剑手', 'hand');
  const slashSpec = { ...defaultSlashSpec('handW'), frameCount: 8 };
  const chW = {
    id: 'chW', name: '刀光',
    nodes: { handW },
    rootNodeId: 'handW', rootNodeIds: ['handW'],
    costumeSets: [{
      id: 'set1', name: '默认',
      pieces: { hand: { ...createDefaultCostumePiece('hand'), parametric: appW } },
    }],
    activeCostumeSetId: 'set1', variants: {},
    performances: [{
      id: 'perfSlash', name: '拔刀斩', trigger: 'attack', duration: 0.8, enabled: true,
      mode: 'add', envelopeIn: 0, envelopeOut: 0, maskNodeIds: [], graphs: {},
      slashEffect: slashSpec,
    }],
  } as unknown as Character;
  const clipW = {
    id: 'clipW', name: '挥砍', puppetCharacterId: 'chW', startFrame: 2, endFrame: 9, loop: false,
    slashEffect: slashSpec,
  } as never;
  const pkgW = convertCharacterToRuntimePackage(chW, undefined, { frameRate: 12, clips: [clipW] });
  const segW = pkgW.performances.find((p) => (p as { id?: string }).id === 'clip_clipW') as unknown as { slash?: { anchor: string; frameCount: number } };
  check('W5 纯刀光片段（无轨道）仍生成段表演且刀光进包',
    !!segW?.slash && segW.slash.anchor === 'hand' && segW.slash.frameCount === 8,
    JSON.stringify(segW?.slash ?? null));
  const perfW = pkgW.performances.find((p) => (p as { id?: string }).id === 'perfSlash') as unknown as { slash?: { anchor: string } };
  check('W6 作者表演刀光进包', perfW?.slash?.anchor === 'hand');
  const clipBad = {
    id: 'clipBad', name: '坏锚', puppetCharacterId: 'chW', startFrame: 0, endFrame: 5, loop: false,
    slashEffect: { ...slashSpec, anchorNodeId: 'ghost-node' },
  } as never;
  const pkgW2 = convertCharacterToRuntimePackage(chW, undefined, { frameRate: 12, clips: [clipBad] });
  check('W7 坏锚点点名警告且不带刀光',
    pkgW2.warnings.some((w) => w.includes('刀光'))
      && !(pkgW2.performances.find((p) => (p as { id?: string }).id === 'clip_clipBad') as unknown as { slash?: unknown })?.slash,
    pkgW2.warnings.filter((w) => w.includes('刀光')).join('；'));
  // 扫向进包：dir=-1 透传；缺省（顺时针）不落 dir 字段（旧包形态不变）
  const chWDir = {
    ...chW,
    performances: [{
      id: 'perfDir', name: '逆斩', trigger: 'attack2', duration: 0.8, enabled: true,
      mode: 'add', envelopeIn: 0, envelopeOut: 0, maskNodeIds: [], graphs: {},
      slashEffect: { ...slashSpec, dir: -1 },
    }],
  } as unknown as Character;
  const pkgDir = convertCharacterToRuntimePackage(chWDir, undefined, { frameRate: 12 });
  const perfDir = pkgDir.performances.find((p) => (p as { id?: string }).id === 'perfDir') as unknown as { slash?: { dir?: number } };
  const perfCw = pkgW.performances.find((p) => (p as { id?: string }).id === 'perfSlash') as unknown as { slash?: Record<string, unknown> };
  check('W8 扫向进包：dir=-1 透传、缺省不带 dir 字段',
    perfDir?.slash?.dir === -1 && !!perfCw?.slash && !('dir' in perfCw.slash),
    JSON.stringify({ dirSlash: perfDir?.slash ?? null }));
}

// ============ Y 组：面板动态预览全库不崩（示例角色走工厂构造） ============
// 上线实测：EntryLivePreview 手写角色字面量缺 tracks/transform，
// convert 的 FK 求值读 node.tracks.x 当场崩（全部动态条目中招，
// 因这条路径此前无探针跑过）。构建器已收入 library-thumbs 与面板共用。
{
  const LE = await import('../src/lib/library-entries');
  const DE = await import('../src/lib/dynamic-expand');
  const TH = await import('../src/lib/library-thumbs');
  const RT = await import('../src/lib/proc-runtime/runtime-template');
  const { defaultDynamicParams } = await import('../src/lib/dynamic-patterns');
  const dynEntries = LE.BUILTIN_ENTRIES.filter((e) => e.kind === 'dynamic');
  const bad: string[] = [];
  let okCount = 0;
  for (const entry of dynEntries) {
    try {
      const ex = DE.expandDynamicEntry(LE.BUILTIN_INDEX, entry.id, entry.latest);
      const inst = {
        id: 'preview', slot: 'main', enabled: true,
        params: ex.params ?? defaultDynamicParams(),
        patternRef: { id: entry.id, version: entry.latest },
      };
      const ch = TH.samplePreviewCharacter(inst as never);
      const pkg = convertCharacterToRuntimePackage(ch as never, undefined, {
        frameRate: 12, totalFrames: 48, libraryEntries: LE.BUILTIN_ENTRIES });
      if (RT.buildRuntimeHtml(pkg).length > 1000) okCount++;
      else bad.push(`${entry.id}:html 过短`);
    } catch (err) {
      bad.push(`${entry.id}:${(err as Error).message}`);
    }
  }
  check('Y1 全部动态条目面板预览（convert+整包）不抛错', bad.length === 0 && okCount === dynEntries.length, bad.join('；'));
  const posterBad: string[] = [];
  for (const entry of dynEntries) {
    try {
      const ex = DE.expandDynamicEntry(LE.BUILTIN_INDEX, entry.id, entry.latest);
      if (ex.params) TH.dynamicPosterRGBA(ex.params);
    } catch (err) {
      posterBad.push(`${entry.id}:${(err as Error).message}`);
    }
  }
  check('Y2 全部动态条目定格图不抛错', posterBad.length === 0, posterBad.join('；'));
  // 表面缩略图必须是着色后的真实观感，不是档位索引图原样显示
  // （索引图签名：G 通道恒 255、B 恒 0 的一片绿——上线实测踩过；
  // 当时 V5 只验非空、T 组只验确定性，都没看颜色）
  const surfEntries = LE.BUILTIN_ENTRIES.filter((e) => e.kind === 'surface');
  const surfBad: string[] = [];
  const meanColors = new Set<string>();
  for (const entry of surfEntries) {
    const found = LE.defOf(LE.BUILTIN_INDEX, entry.id);
    if (!found || 'kind' in found.def) { surfBad.push(`${entry.id}:无 def`); continue; }
    const img = TH.surfaceThumbRGBA(found.def as never);
    if (!img) { surfBad.push(`${entry.id}:烘焙失败`); continue; }
    let r = 0, g = 0, b = 0, n = 0;
    const colors = new Set<string>();
    for (let i = 0; i < img.data.length; i += 4) {
      if (img.data[i + 3]! > 0) {
        r += img.data[i]!; g += img.data[i + 1]!; b += img.data[i + 2]!; n++;
        colors.add(`${img.data[i]},${img.data[i + 1]},${img.data[i + 2]}`);
      }
    }
    if (n === 0) { surfBad.push(`${entry.id}:全透明`); continue; }
    const mg = Math.round(g / n);
    if (mg > 250) surfBad.push(`${entry.id}:疑似索引图未着色（平均 G=${mg}）`);
    if (colors.size < 3) surfBad.push(`${entry.id}:不同色仅 ${colors.size}`);
    meanColors.add(`${Math.round(r / n)},${mg},${Math.round(b / n)}`);
  }
  check('Y3 全部表面条目缩略图已着色（非索引图）且各有图案',
    surfBad.length === 0 && meanColors.size >= 15,
    `${surfBad.join('；')} 平均色种类 ${meanColors.size}`);
}

// ---------- Q) D1 动态表面：相位注入 / 流动无缝 / 溶解单调 / 全链透传 ----------
{
  const { createSurfaceBaker: csbQ } = await import('../src/lib/proc-runtime/bake-src');
  const { surfacePhaseAt, surfaceAnimationOf, normalizeSurfaceAnimation } = await import('../src/lib/proc-runtime/surface-animation');
  const { PATTERN_TEMPLATES: PTQ, instantiatePattern: ipQ } = await import('../src/lib/proc-runtime/pattern-templates');
  const bakerQ = csbQ();
  const shapeQ = { kind: 'rect', size: [28, 28] as [number, number], roundness: 0 };
  const hexQ = (g: unknown, phase: number) =>
    Buffer.from(bakerQ.compileTileDAG(shapeQ as never, g as never, 0, phase).data).toString('hex');

  // Q1 相位量化口径（步进 + 周期闭合 + 负时间回绕）
  const animQ = { cycleSec: 2, frames: 8 };
  check('Q1 surfacePhaseAt 步进量化与周期闭合',
    surfacePhaseAt(animQ, 0) === 0 && surfacePhaseAt(animQ, 0.26) === 0.125
    && surfacePhaseAt(animQ, 2) === 0 && surfacePhaseAt(animQ, -0.26) === 0.75
    && surfacePhaseAt(undefined, 3) === 0);
  check('Q1b 动画规格规范化（钳制/非法回落）',
    normalizeSurfaceAnimation({ cycleSec: 999, frames: 999 })?.frames === 60
    && normalizeSurfaceAnimation({ cycleSec: -1, frames: 8 }) === undefined
    && surfaceAnimationOf({ animation: animQ } as never)?.frames === 8);

  // Q2 静态图对相位免疫（无相位消费者的图传任何相位结果不变）
  const scalesQ = ipQ(PTQ.find((t) => t.id === 'scales')!);
  check('Q2 静态图传相位结果不变', hexQ(scalesQ, 0) === hexQ(scalesQ, 0.5));

  // Q3 流动无缝：scroll(条纹, dy=周期) 与 条纹 ph=$phase 逐像素等值
  const scrollG = {
    version: 1 as const,
    nodes: [
      { id: 'in', op: 'inside' },
      { id: 'st', op: 'stripes', params: { axis: 'y', f: 5, duty: 0.4 } },
      { id: 'sc', op: 'scroll', inputs: { in: 'st' }, params: { dx: 0, dy: -5 } },
    ],
    writes: [{ from: 'in', slot: 2, at: 0.5 }, { from: 'sc', slot: 4, at: 0.5 }],
    params: {},
  };
  const phG = {
    version: 1 as const,
    nodes: [
      { id: 'in', op: 'inside' },
      { id: 'st', op: 'stripes', params: { axis: 'y', f: 5, duty: 0.4, ph: '$phase' } },
    ],
    writes: [{ from: 'in', slot: 2, at: 0.5 }, { from: 'st', slot: 4, at: 0.5 }],
    params: {},
  };
  check('Q3 scroll 与 $phase 条纹在 0/0.3/0.7 三相位逐像素等值',
    [0, 0.3, 0.7].every((p) => hexQ(scrollG, p) === hexQ(phG, p)));
  check('Q3b 流动图相位 0 ≠ 相位 0.5（确实在动）', hexQ(scrollG, 0) !== hexQ(scrollG, 0.5));

  // Q4 phase 场源：阈值 0.5 写出随相位翻转
  const phaseG = {
    version: 1 as const,
    nodes: [
      { id: 'in', op: 'inside' },
      { id: 'ph', op: 'phase' },
    ],
    writes: [{ from: 'in', slot: 2, at: 0.5 }, { from: 'ph', slot: 5, at: 0.5 }],
    params: {},
  };
  const slotCountQ = (g: unknown, phase: number, slot: number) => {
    const t = bakerQ.compileTileDAG(shapeQ as never, g as never, 0, phase);
    let n = 0;
    for (let i = 0; i < t.w * t.h; i++) if (t.data[i * 4] === slot) n++;
    return n;
  };
  check('Q4 phase 场源驱动写出（0.25 无命中、0.75 全命中）',
    slotCountQ(phaseG, 0.25, 5) === 0 && slotCountQ(phaseG, 0.75, 5) > 600);

  // Q5 溶解模板：主体像素随相位单调减少
  const dissolveQ = ipQ(PTQ.find((t) => t.id === 'dissolve-tex')!);
  const bodyCounts = [0, 0.25, 0.5, 0.75].map((p) => slotCountQ(dissolveQ, p, 3));
  check(`Q5 溶解主体随相位单调减少（${bodyCounts.join('→')}）`,
    bodyCounts.every((v, i) => i === 0 || v <= bodyCounts[i - 1]!) && bodyCounts[0]! > bodyCounts[3]!);

  // Q6 内置动态模板：规格齐 + 相位 0 ≠ 半圈（法阵转 180° 图案应变）
  const animTpls = ['flow-water', 'flame-tex', 'aurora-tex', 'swirl-rune', 'dissolve-tex'];
  check('Q6 五个动态表面模板带合法 animation 规格',
    animTpls.every((id) => !!surfaceAnimationOf(PTQ.find((t) => t.id === id)?.graph)));
  // 法阵 seg=10 时转 180° 恰为扇区整数倍（对称回位），故验四分之一圈
  check('Q6b 流动水面半圈 / 旋转法阵四分之一圈 ≠ 起点',
    hexQ(ipQ(PTQ.find((t) => t.id === 'flow-water')!), 0) !== hexQ(ipQ(PTQ.find((t) => t.id === 'flow-water')!), 0.5)
    && hexQ(ipQ(PTQ.find((t) => t.id === 'swirl-rune')!), 0) !== hexQ(ipQ(PTQ.find((t) => t.id === 'swirl-rune')!), 0.25));

  // Q7 展开保留根图动画规格
  const { expandSurfaceGraph: expQ, subgraphLibraryOf: libOfQ } = await import('../src/lib/proc-runtime/graph-expand');
  const hostQ = {
    version: 1 as const,
    nodes: [
      { id: 'in', op: 'inside' },
      { id: 'r1', op: 'ref', params: { ref: 'scales' } },
    ],
    writes: [{ from: 'r1', slot: 3, at: 0 }],
    params: {},
    animation: { cycleSec: 3, frames: 10 },
  };
  check('Q7 子图展开保留根图 animation',
    expQ(hostQ as never, libOfQ(PTQ)).graph.animation?.frames === 10);

  // Q8 进包透传 + 整包运行时含多相位瓦片机制
  const appQ = { ...createDefaultParametricAppearance(), surfaceGraph: ipQ(PTQ.find((t) => t.id === 'flow-water')!) };
  const chQ = {
    id: 'chQ', name: '动态表面进包',
    nodes: { torso: makeNode('torso', '躯干', 'torso') },
    rootNodeId: 'torso', rootNodeIds: ['torso'],
    costumeSets: [{ id: 'set1', name: '默认', pieces: { torso: { ...createDefaultCostumePiece('torso'), parametric: appQ } } }],
    activeCostumeSetId: 'set1', variants: {},
  } as unknown as Character;
  const pkgQ = convertCharacterToRuntimePackage(chQ, undefined, { frameRate: 12 });
  const pkgGraphQ = pkgQ.parts.find((p) => p.key === 'torso')?.base.surfaceGraph as { animation?: { frames: number } } | undefined;
  check('Q8a 进包图保留 animation', pkgGraphQ?.animation?.frames === 12);
  const { buildRuntimeHtml: brhQ } = await import('../src/lib/proc-runtime/runtime-template');
  const htmlQ = brhQ(pkgQ);
  check('Q8b 整包运行时含多相位瓦片与选步逻辑',
    htmlQ.includes('surfaceAnimOfRt') && htmlQ.includes('#anim') && htmlQ.includes('surfaceStepAtRt')
    && htmlQ.includes('animFrames'));
  check('Q8c 包内图烘焙随相位变化（同源求值器）',
    !!pkgGraphQ && hexQ(pkgGraphQ, 0) !== hexQ(pkgGraphQ, 0.5));
}

// ---------- Z) D2 置换形变段：孪生对齐 / 周期闭合 / 展开与进包 ----------
{
  const DP = await import('../src/lib/dynamic-patterns');
  const { createDynamicRuntime: cdrZ } = await import('../src/lib/proc-runtime/dynamic-src');
  const rtZ = cdrZ();
  const baseZ = {
    ...DP.defaultDynamicParams(),
    displaceEnabled: true, displaceAmp: 3, displaceFreq: 0.14,
    displaceDeg: 270, displaceSpeed: 0.35, displacePhase: 0,
  } as never;

  // Z1 孪生逐值对齐（TS 版 vs DYNAMIC_SRC 版，含噪声函数）
  let twinOk = true;
  for (const ph of [0, 0.37, 0.83]) {
    const a = DP.displaceSrcMap(baseZ as never, 24, 20, ph);
    const b = rtZ.dynDisplaceSrcMap(baseZ, 24, 20, ph);
    if (a.length !== b.length || ![...a].every((v, i) => v === b[i])) twinOk = false;
  }
  check('Z1 置换源图 TS/运行时孪生逐值一致（三相位）', twinOk);
  check('Z1b 值噪声孪生逐值一致',
    [0.3, 2.7, 9.13].every((u) => DP.displaceNoiseU(u, 1.7, 8, 7717) === rtZ.dynNoiseU(u, 1.7, 8, 7717)));

  // Z2 关闭/零幅度 = 恒等映射
  const idZ = DP.displaceSrcMap({ ...baseZ, displaceEnabled: false } as never, 8, 6, 0.4);
  check('Z2 置换关闭时源图恒等', [...idZ].every((v, i) => v === i));

  // Z3 周期闭合（相位 1 ≡ 0）+ 半相位确实不同 + 位移有界（源索引合法）
  const m0 = DP.displaceSrcMap(baseZ as never, 24, 20, 0);
  const m1 = DP.displaceSrcMap(baseZ as never, 24, 20, 1);
  const mH = DP.displaceSrcMap(baseZ as never, 24, 20, 0.5);
  check('Z3 相位 1 ≡ 相位 0 逐值恒等', [...m0].every((v, i) => v === m1[i]));
  check('Z3b 半相位与起点不同（场在动）', [...m0].some((v, i) => v !== mH[i]));
  check('Z3c 源索引合法（-1 或图内）', [...m0].every((v) => v === -1 || (v >= 0 && v < 24 * 20)));

  // Z4 像素格置换：5×5 色块经置换后仍有像（后向采样对单像素不
  // 保证存活——采样点可跳过孤点，故用块验）、尺寸不变、像被挪动
  const gridZ: (string | null)[][] = Array.from({ length: 16 }, () => Array(16).fill(null));
  for (let y = 6; y <= 10; y++) for (let x = 6; x <= 10; x++) gridZ[y]![x] = '#ffffff';
  const warpedZ = DP.displacePixelGrid(gridZ, { ...baseZ, displaceFreq: 0.3, displaceAmp: 4 } as never, 0.37);
  let filledZ = 0;
  const filledAt: string[] = [];
  warpedZ.forEach((row, y) => row.forEach((c, x) => { if (c) { filledZ++; filledAt.push(`${x},${y}`); } }));
  const movedZ = filledAt.some((p) => {
    const [x, y] = p.split(',').map(Number);
    return x! < 6 || x! > 10 || y! < 6 || y! > 10;
  });
  check('Z4 置换后块仍有像、尺寸不变、且有像素被挪出原块',
    filledZ >= 4 && warpedZ.length === 16 && warpedZ[0]!.length === 16 && movedZ);

  // Z5 归一化钳制
  const normZ = DP.normalizeDynamicParams({
    ...DP.defaultDynamicParams(), displaceAmp: 99, displaceDeg: -90, displaceSpeed: -3,
  });
  check('Z5 置换参数归一化（幅度钳 8、角度回绕 270、流速钳 0）',
    normZ.displaceAmp === 8 && normZ.displaceDeg === 270 && normZ.displaceSpeed === 0);

  // Z6 条目展开：置换叶子与置换火焰父模式
  const LEZ = await import('../src/lib/library-entries');
  const DEZ = await import('../src/lib/dynamic-expand');
  const exHeat = DEZ.expandDynamicEntry(LEZ.BUILTIN_INDEX, 'dyn-disp-heat', 1);
  const exFlame = DEZ.expandDynamicEntry(LEZ.BUILTIN_INDEX, 'dyn-flame-disp', 1);
  check('Z6 置换叶子展开带置换键、无发射',
    !!exHeat.params && exHeat.errors.length === 0
    && exHeat.params.displaceEnabled && exHeat.params.displaceAmp === 3
    && !exHeat.params.emitEnabled);
  check('Z6b 置换火焰父模式展开（置换 + 粒子环绕共存）',
    !!exFlame.params && exFlame.errors.length === 0
    && exFlame.params.displaceEnabled && exFlame.params.emitEnabled);

  // Z7 进包透传 + 整包含置换接线
  const instZ = DP.createDynamicInstance('热浪', baseZ as never, '身体');
  const chZ = {
    id: 'chZ', name: '置换进包',
    nodes: { torso: { ...makeNode('torso', '躯干', 'torso'), dynamicPatterns: [instZ] } },
    rootNodeId: 'torso', rootNodeIds: ['torso'],
    costumeSets: [{
      id: 'set1', name: '默认',
      pieces: { torso: { ...createDefaultCostumePiece('torso'), parametric: createDefaultParametricAppearance() } },
    }],
    activeCostumeSetId: 'set1', variants: {},
  } as unknown as Character;
  const pkgZ = convertCharacterToRuntimePackage(chZ, undefined, { frameRate: 12 });
  const dynZ = pkgZ.parts.find((p) => p.key === 'torso')?.dynamic?.[0];
  check('Z7 置换参数进包不丢', !!dynZ && (dynZ.params as { displaceEnabled?: boolean }).displaceEnabled === true
    && (dynZ.params as { displaceAmp?: number }).displaceAmp === 3);
  const { buildRuntimeHtml: brhZ } = await import('../src/lib/proc-runtime/runtime-template');
  const htmlZ = brhZ(pkgZ);
  check('Z7b 整包运行时含置换变体接线',
    htmlZ.includes('dynDisplaceSrcMap') && htmlZ.includes('displaceOfRt')
    && htmlZ.includes('displaceTileRt') && htmlZ.includes('entry.disp'));
}

// ---------- AB) D3 自转段：孪生对齐 / 展开 / 进包与两端接线 ----------
{
  const DP3 = await import('../src/lib/dynamic-patterns');
  const { createDynamicRuntime: cdr3 } = await import('../src/lib/proc-runtime/dynamic-src');
  const rt3 = cdr3();
  const spinP = {
    ...DP3.defaultDynamicParams(), spinEnabled: true, spinSpeedDeg: 45, spinPhaseDeg: 30,
  } as never;

  // SP1 孪生对齐（TS 度 vs 运行时弧度）+ 关闭为 0
  check('SP1 自转孪生逐值一致（t=0/0.7/2.3）',
    [0, 0.7, 2.3].every((t) => Math.abs(
      DP3.spinAngleDegAt(spinP as never, t) * Math.PI / 180 - rt3.dynSpinRadAt(spinP, t)) < 1e-12));
  check('SP1b 自转关闭恒 0、负速反向',
    DP3.spinAngleDegAt({ ...spinP, spinEnabled: false } as never, 5) === 0
    && rt3.dynSpinRadAt({ ...spinP, spinEnabled: false } as never, 5) === 0
    && DP3.spinAngleDegAt({ ...spinP, spinSpeedDeg: -45, spinPhaseDeg: 0 } as never, 2) === -90);

  // SP2 归一化钳制
  const n3 = DP3.normalizeDynamicParams({
    ...DP3.defaultDynamicParams(), spinSpeedDeg: 999, spinPhaseDeg: -90,
  });
  check('SP2 自转归一化（速度钳 360、相位回绕 270）',
    n3.spinSpeedDeg === 360 && n3.spinPhaseDeg === 270);

  // SP3 条目展开：叶子 + 两父模式（护盾覆盖调慢速度）
  const LE3 = await import('../src/lib/library-entries');
  const DE3 = await import('../src/lib/dynamic-expand');
  const exRune = DE3.expandDynamicEntry(LE3.BUILTIN_INDEX, 'dyn-spin-rune', 1);
  const exPortal = DE3.expandDynamicEntry(LE3.BUILTIN_INDEX, 'dyn-portal', 1);
  const exAegis = DE3.expandDynamicEntry(LE3.BUILTIN_INDEX, 'dyn-spin-aegis', 1);
  check('SP3 法阵自转叶子展开', !!exRune.params && exRune.errors.length === 0
    && exRune.params.spinEnabled && exRune.params.spinSpeedDeg === 30);
  check('SP3b 旋转法阵 = 自转 + 星芒辉光', !!exPortal.params && exPortal.errors.length === 0
    && exPortal.params.spinEnabled && exPortal.params.glowEnabled
    && exPortal.params.glowShape === 'star');
  check('SP3c 旋转护盾覆盖调慢（18 度/秒）+ 寒霜辉光', !!exAegis.params && exAegis.errors.length === 0
    && exAegis.params.spinSpeedDeg === 18 && exAegis.params.glowShape === 'circle');

  // SP4 进包 + 两端接线（运行时帧循环 / 编辑器渲染计划）
  const inst3 = DP3.createDynamicInstance('法阵', spinP as never, '身体');
  const ch3 = {
    id: 'ch3', name: '自转进包',
    nodes: { torso: { ...makeNode('torso', '躯干', 'torso'), dynamicPatterns: [inst3] } },
    rootNodeId: 'torso', rootNodeIds: ['torso'],
    costumeSets: [{
      id: 'set1', name: '默认',
      pieces: { torso: { ...createDefaultCostumePiece('torso'), parametric: createDefaultParametricAppearance() } },
    }],
    activeCostumeSetId: 'set1', variants: {},
  } as unknown as Character;
  const pkg3 = convertCharacterToRuntimePackage(ch3, undefined, { frameRate: 12 });
  const dyn3 = pkg3.parts.find((p) => p.key === 'torso')?.dynamic?.[0];
  check('SP4 自转参数进包不丢', !!dyn3
    && (dyn3.params as { spinEnabled?: boolean }).spinEnabled === true
    && (dyn3.params as { spinSpeedDeg?: number }).spinSpeedDeg === 45);
  const { buildRuntimeHtml: brh3 } = await import('../src/lib/proc-runtime/runtime-template');
  check('SP4b 整包运行时含自转接线', brh3(pkg3).includes('dynSpinRadAt') && brh3(pkg3).includes('rotA'));
  const { readFileSync: rfs3 } = await import('node:fs');
  const urText = rfs3(new URL('../src/lib/unified-render.ts', import.meta.url), 'utf8');
  check('SP4c 编辑器渲染计划含自转接线（spinAngleDegAt 叠进 instruction.angle）',
    urText.includes('spinAngleDegAt') && urText.includes('spinDeg'));
}

// ---------- AC) D5 残影段：归一化 / 展开 / 进包与两端接线 ----------
{
  const DP5 = await import('../src/lib/dynamic-patterns');
  // TR1 归一化钳制
  const n5 = DP5.normalizeDynamicParams({
    ...DP5.defaultDynamicParams(), trailCount: 99, trailIntervalSec: 9, trailOpacity: 0,
  });
  check('TR1 残影归一化（个数钳 6、间隔钳 0.3、不透明度钳 0.05）',
    n5.trailCount === 6 && n5.trailIntervalSec === 0.3 && n5.trailOpacity === 0.05);

  // TR2 条目展开
  const LE5 = await import('../src/lib/library-entries');
  const DE5 = await import('../src/lib/dynamic-expand');
  const exT = DE5.expandDynamicEntry(LE5.BUILTIN_INDEX, 'dyn-trail', 1);
  const exTL = DE5.expandDynamicEntry(LE5.BUILTIN_INDEX, 'dyn-trail-long', 1);
  const exDash = DE5.expandDynamicEntry(LE5.BUILTIN_INDEX, 'dyn-dash-trail', 1);
  check('TR2 残影叶子展开', !!exT.params && exT.errors.length === 0
    && exT.params.trailEnabled && exT.params.trailCount === 3 && !exT.params.emitEnabled);
  check('TR2b 长残影展开（5 个）', !!exTL.params && exTL.params.trailCount === 5);
  check('TR2c 冲刺残影 = 残影 + 胀缩形变共存', !!exDash.params && exDash.errors.length === 0
    && exDash.params.trailEnabled && exDash.params.deformEnabled);

  // TR3 进包 + 两端接线（字符串级：编辑器计划/绘制 + 运行时快照环）
  const inst5 = DP5.createDynamicInstance('残影', exT.params!, '身体');
  const ch5 = {
    id: 'ch5', name: '残影进包',
    nodes: { torso: { ...makeNode('torso', '躯干', 'torso'), dynamicPatterns: [inst5] } },
    rootNodeId: 'torso', rootNodeIds: ['torso'],
    costumeSets: [{
      id: 'set1', name: '默认',
      pieces: { torso: { ...createDefaultCostumePiece('torso'), parametric: createDefaultParametricAppearance() } },
    }],
    activeCostumeSetId: 'set1', variants: {},
  } as unknown as Character;
  const pkg5 = convertCharacterToRuntimePackage(ch5, undefined, { frameRate: 12 });
  const dyn5 = pkg5.parts.find((p) => p.key === 'torso')?.dynamic?.[0];
  check('TR3 残影参数进包不丢', !!dyn5
    && (dyn5.params as { trailEnabled?: boolean }).trailEnabled === true
    && (dyn5.params as { trailCount?: number }).trailCount === 3);
  const { buildRuntimeHtml: brh5 } = await import('../src/lib/proc-runtime/runtime-template');
  const html5 = brh5(pkg5);
  check('TR3b 整包运行时含快照环接线（trailState + 清环 + ghost 排活 el 前）',
    html5.includes('trailState') && html5.includes('rings.clear()')
    && html5.includes('trailEnabled') && html5.includes('ghost: true'));
  const { readFileSync: rfs5 } = await import('node:fs');
  const ur5 = rfs5(new URL('../src/lib/unified-render.ts', import.meta.url), 'utf8');
  check('TR3c 编辑器两端在位（计划算 trailGhosts + 绘制消费）',
    ur5.includes('trailGhosts') && ur5.includes('followPoseAt(nodeId, frame - k'));
}

// ---------- AD) D4 一期弧线段：生成器孪生 / 确定性 / 条目 / 接线 ----------
{
  const DP6 = await import('../src/lib/dynamic-patterns');
  const DS6 = await import('../src/lib/proc-runtime/dynamic-src');
  const RT6 = DS6.createDynamicRuntime();
  const arcParams = DP6.normalizeDynamicParams({
    ...DP6.defaultDynamicParams(),
    arcEnabled: true, arcLengthPx: 30, arcDirDeg: 40, arcDisplace: 0.4,
    arcBranches: 2, arcWidthPx: 1.3, arcFlicker: 10, arcSeed: 11,
  });
  // AD1 孪生逐点一致（多个时刻）
  let twinOk = true;
  for (const tt of [0, 0.13, 0.57, 1.9]) {
    const a = DP6.arcPointsAt(arcParams, tt);
    const b = RT6.dynArcPoints(arcParams as never, tt);
    if (Math.abs(a.alpha - b.alpha) > 1e-9 || a.main.length !== b.main.length
      || a.branches.length !== b.branches.length) { twinOk = false; break; }
    for (let i = 0; i < a.main.length; i++) {
      if (Math.abs(a.main[i].x - b.main[i][0]) > 1e-9 || Math.abs(a.main[i].y - b.main[i][1]) > 1e-9
        || Math.abs(a.main[i].w - b.main[i][2]) > 1e-9) { twinOk = false; break; }
    }
    for (let j = 0; j < a.branches.length && twinOk; j++) {
      for (let i = 0; i < a.branches[j].length; i++) {
        if (Math.abs(a.branches[j][i].x - b.branches[j][i][0]) > 1e-9
          || Math.abs(a.branches[j][i].y - b.branches[j][i][1]) > 1e-9) { twinOk = false; break; }
      }
    }
    if (!twinOk) break;
  }
  check('AD1 弧线生成器两端逐点一致（4 时刻）', twinOk);
  // AD2 确定性 + 步进量化（同一步内形状不变、跨步变）
  const s1 = DP6.arcPointsAt(arcParams, 0.21);
  const s2 = DP6.arcPointsAt(arcParams, 0.24);
  const s3 = DP6.arcPointsAt(arcParams, 0.31);
  check('AD2 同步进内形状恒定、跨步进变化',
    JSON.stringify(s1.main) === JSON.stringify(s2.main)
    && JSON.stringify(s1.main) !== JSON.stringify(s3.main));
  // AD3 结构：主弧 17 点、分叉数与根/尖宽度衰减
  check('AD3 主弧 17 点 + 2 分叉（各 9 点）+ 宽度收细',
    s1.main.length === 17 && s1.branches.length === 2
    && s1.branches.every((br) => br.length === 9)
    && s1.main[0].w > s1.main[16].w && s1.main[0].x === 0 && s1.main[0].y === 0);
  // AD4 disp=0 时主弧为直线（点落在起点→终点线段上）
  const straight = DP6.arcPointsAt({ ...arcParams, arcDisplace: 0, arcBranches: 0 }, 0.3);
  const dirR = (40 * Math.PI) / 180;
  const crossOk = straight.main.every((q) => Math.abs(q.x * Math.sin(dirR) - q.y * Math.cos(dirR)) < 1e-9);
  check('AD4 曲折幅度 0 → 主弧严格直线', crossOk && straight.branches.length === 0);
  // AD5 条目展开
  const LE6 = await import('../src/lib/library-entries');
  const DE6 = await import('../src/lib/dynamic-expand');
  const exArc = DE6.expandDynamicEntry(LE6.BUILTIN_INDEX, 'dyn-arc-bolt', 1);
  const exStorm = DE6.expandDynamicEntry(LE6.BUILTIN_INDEX, 'dyn-arc-storm', 1);
  check('AD5 电弧叶子展开', !!exArc.params && exArc.params.arcEnabled
    && exArc.params.arcLengthPx === 26 && !exArc.params.emitEnabled);
  check('AD5b 雷暴电弧折叠：弧线参数 + 火星发射开关（跟随边裁决）共存',
    exStorm.errors.length === 0 && !!exStorm.params
    && exStorm.params.arcEnabled && exStorm.params.arcLengthPx === 44
    && exStorm.params.emitEnabled);
  // AD6 进包 + 整包接线
  const inst6 = DP6.createDynamicInstance('电弧', exArc.params!, '身体');
  const ch6 = {
    id: 'ch6', name: '弧线进包',
    nodes: { torso: { ...makeNode('torso', '躯干', 'torso'), dynamicPatterns: [inst6] } },
    rootNodeId: 'torso', rootNodeIds: ['torso'],
    costumeSets: [{
      id: 'set1', name: '默认',
      pieces: { torso: { ...createDefaultCostumePiece('torso'), parametric: createDefaultParametricAppearance() } },
    }],
    activeCostumeSetId: 'set1', variants: {},
  } as unknown as Character;
  const pkg6 = convertCharacterToRuntimePackage(ch6, undefined, { frameRate: 12 });
  const dyn6 = pkg6.parts.find((p) => p.key === 'torso')?.dynamic?.[0];
  const { buildRuntimeHtml: brh6 } = await import('../src/lib/proc-runtime/runtime-template');
  const html6 = brh6(pkg6);
  check('AD6 弧线参数进包 + 整包含 dynArcPoints 与 plugC 接线',
    !!dyn6 && (dyn6.params as { arcEnabled?: boolean }).arcEnabled === true
    && html6.includes('dynArcPoints') && html6.includes('plugC'));
  const { readFileSync: rfs6 } = await import('node:fs');
  const ur6 = rfs6(new URL('../src/lib/unified-render.ts', import.meta.url), 'utf8');
  check('AD6b 编辑器绘制在位（drawDynamicArcs 分层调用：身后 1 + 身前双路 2）',
    ur6.includes('drawDynamicArcs')
    && (ur6.match(/drawDynamicArcs\(ctx, instruction, 'back'\)/g) ?? []).length === 1
    && (ur6.match(/drawDynamicArcs\(ctx, instruction, 'front'\)/g) ?? []).length === 2);
}

// ---------- AE) D6 一期链摆烘焙：求解器物理 / 烘焙折算 / 指纹 ----------
{
  const SIM = await import('../src/lib/sim/verlet-chain');
  const P = SIM.defaultChainBakeParams();
  // AE1 求解器：静止钉点 + 重力 → 链垂下、段长守恒、尖端落正下方
  const pins = Array.from({ length: 40 }, () => ({ x: 0, y: 0 }));
  const lens = Array.from({ length: 40 }, () => [10, 10]);
  const solved = SIM.solveVerletChain(pins, lens, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], P, 12);
  const tip = solved[39][2];
  const seg1 = Math.hypot(solved[39][1].x, solved[39][1].y);
  const seg2 = Math.hypot(solved[39][2].x - solved[39][1].x, solved[39][2].y - solved[39][1].y);
  check('AE1 静止链在重力下垂直到正下方（尖端 ~(0,20)、段长守恒）',
    Math.abs(tip.x) < 0.5 && Math.abs(tip.y - 20) < 0.5
    && Math.abs(seg1 - 10) < 0.1 && Math.abs(seg2 - 10) < 0.1);
  // AE2 第 0 帧 = 初始姿态（烘焙起点连续）
  check('AE2 求解第 0 帧保持初始姿态',
    solved[0][1].x === 10 && solved[0][2].x === 20 && solved[0][2].y === 0);
  // AE3 确定性：同输入同输出
  const solved2 = SIM.solveVerletChain(pins, lens, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], P, 12);
  check('AE3 求解确定性（逐值一致）', JSON.stringify(solved) === JSON.stringify(solved2));

  // AE4 全链烘焙：水平链在静止角色上烘焙 → 根角趋于 90°（垂下）、
  // 子节点本地角 ~0（直链延续）、第 0 帧为基准角（连续）
  const mkChainNode = (id: string, x: number, parentId: string | undefined, children: string[]) => {
    const n = makeNode(id, id, null, parentId);
    n.transform = { ...n.transform, x };
    n.children = children;
    return n;
  };
  const chSim = {
    id: 'chsim', name: '链摆',
    nodes: {
      croot: mkChainNode('croot', 100, undefined, ['c1']),
      c1: mkChainNode('c1', 10, 'croot', ['c2']),
      c2: mkChainNode('c2', 10, 'c1', []),
    },
    rootNodeId: 'croot', rootNodeIds: ['croot'],
    costumeSets: [], variants: {},
  } as unknown as Character;
  // croot 的 x=100 需放在 root 位置：root 节点 transform.x 即其位置
  const collected = SIM.collectChain(chSim, 'croot');
  check('AE4a collectChain 沿子节点成链', collected.nodeIds.join(',') === 'croot,c1,c2' && !collected.truncated);
  const bake = SIM.bakeChainSwing(chSim, collected.nodeIds, P, 0, 23, 12);
  const rootKfs = bake.angleTracks['croot'].keyframes;
  const lastRoot = rootKfs[rootKfs.length - 1];
  const c1Vals = bake.angleTracks['c1'].keyframes.map((k) => k.value);
  check('AE4 烘焙：根角末帧趋于 90°（垂下）、子节点本地角 ~0、第 0 帧连续',
    Math.abs(lastRoot.value - 90) < 3
    && c1Vals.every((v) => Math.abs(v) < 3)
    && rootKfs[0].frame === 0 && rootKfs[0].value === 0
    && rootKfs.length === 24);
  // AE5 指纹：烘焙后即新鲜；驱动变化（根节点移位）后过期
  const chBaked = {
    ...chSim,
    nodes: Object.fromEntries(Object.entries(chSim.nodes).map(([id, n]) => [
      id, { ...n, tracks: { ...n.tracks, angle: bake.angleTracks[id] } },
    ])),
    chainBakes: { croot: bake.record },
  } as unknown as Character;
  check('AE5a 烘焙后指纹新鲜', SIM.isChainBakeFresh(chBaked, bake.record, 12));
  const chMoved = {
    ...chBaked,
    nodes: {
      ...chBaked.nodes,
      croot: { ...chBaked.nodes.croot, transform: { ...chBaked.nodes.croot.transform, x: 130 } },
    },
  } as unknown as Character;
  check('AE5b 驱动变化后指纹过期（点名不静默）', !SIM.isChainBakeFresh(chMoved, bake.record, 12));
  // AE6 参数进指纹：改重力 → 指纹变
  const bake2 = SIM.bakeChainSwing(chSim, collected.nodeIds, { ...P, gravity: 400 }, 0, 23, 12);
  check('AE6 参数变化指纹必变', bake2.record.fingerprint !== bake.record.fingerprint);
}

// ---------- AF) 批次 1（Pixel Composer 映射 A/B/C 组） ----------
{
  const LE7 = await import('../src/lib/library-entries');
  const DE7 = await import('../src/lib/dynamic-expand');
  const ex7 = (id: string) => DE7.expandDynamicEntry(LE7.BUILTIN_INDEX, id, 1);
  // AF1 A 组叶子展开与关键参数
  const ff = ex7('dyn-fireflies');
  check('AF1 萤火虫 = 低速长命发射 + 慢脉冲辉光同叶', !!ff.params && ff.errors.length === 0
    && ff.params.emitEnabled && ff.params.glowEnabled && ff.params.life === 4 && ff.params.glowHz === 0.5);
  const splash = ex7('dyn-splash');
  check('AF1b 水花飞溅（近似）：上抛 + 负浮力 + 短命', !!splash.params
    && splash.params.directionDeg === 270 && splash.params.buoy === -30 && splash.params.life === 0.55);
  const beam = ex7('dyn-glow-beam');
  check('AF1c 光束辉光 = 星形满伸长（2.5 为系统上限）', !!beam.params && beam.params.glowShape === 'star'
    && beam.params.glowStarReach === 2.5);
  // AF2 B 组父模式展开
  const aura = ex7('dyn-aura');
  check('AF2 灵气光环 = 辉光 + 发射 + 胀缩调制联动', !!aura.params && aura.errors.length === 0
    && aura.params.glowEnabled && aura.params.emitEnabled && aura.params.linkToDeform === 0.5);
  const lvl = ex7('dyn-levelup');
  check('AF2b 升级光效：火星覆盖（金色/高率）+ 星芒辉光共存', !!lvl.params && lvl.errors.length === 0
    && lvl.params.color === '#ffe066' && lvl.params.rate === 26 && lvl.params.glowEnabled);
  const thunder = ex7('dyn-thunderstorm');
  check('AF2c 雷暴 = 雨 + 频闪辉光（7Hz）+ 寒霜着色', !!thunder.params && thunder.errors.length === 0
    && thunder.params.glowHz === 7 && thunder.params.emitEnabled);
  const fountain = ex7('dyn-fountain');
  const waterfall = ex7('dyn-waterfall');
  check('AF2d 喷泉/瀑布展开（覆盖生效）', !!fountain.params && fountain.errors.length === 0
    && fountain.params.rate === 36 && fountain.params.speed === 9
    && !!waterfall.params && waterfall.params.rate === 55 && waterfall.params.speed === 20);
  // AF3 C 组表面模板：存在 + 烘焙行为
  const baker7 = createSurfaceBaker();
  const shape7 = { kind: 'rect', size: [40, 32] as [number, number], roundness: 0.15 };
  const { expandSurfaceGraph: expG7, subgraphLibraryOf: subG7 } = await import('../src/lib/proc-runtime/graph-expand');
  const lib7 = subG7(LE7.surfaceLibEntriesOf(LE7.allLibraryEntries()));
  const bake7 = (id: string) => {
    const t = PATTERN_TEMPLATES.find((x) => x.id === id)!;
    const g = expG7(instantiatePattern(t), lib7).graph;
    return baker7.compileTileDAG(shape7, g);
  };
  const tiers7 = (data: Uint8Array) => {
    const s = new Set<number>();
    for (let i = 0; i < data.length; i += 4) s.add(data[i]);
    return s;
  };
  const woodT = bake7('wood');
  const floorT = bake7('wood-floor');
  check('AF3 木地板 ≠ 木纹（分格线生效）', !Buffer.from(woodT.data).equals(Buffer.from(floorT.data))
    && tiers7(floorT.data).has(0));
  const starT = bake7('starfield');
  let starBright = 0;
  for (let i = 0; i < starT.data.length; i += 4) if (starT.data[i] >= 3) starBright++;
  const starTotal = starT.data.length / 4;
  check('AF3b 星空：亮星稀疏（>0 且 <30%）且有两层亮度', starBright > 0 && starBright / starTotal < 0.3
    && tiers7(starT.data).has(3) && tiers7(starT.data).has(4));
  const dotT = bake7('dot-matrix');
  check('AF3c 点阵：圆点档 3 出现且非均匀', tiers7(dotT.data).has(3) && tiers7(dotT.data).size >= 3);
  const cauT = bake7('caustics');
  check('AF3d 焦散纹（近似）：网状亮纹档出现且非均匀', tiers7(cauT.data).has(3) && tiers7(cauT.data).size >= 3);
}

// ---------- AG) 既有问题修复回归门：写出可达性审计 ----------
// 每条非底涂、非 bump 的写出单独烘焙必须至少画出 1 个像素
// （含 glint 通道）——防「阈值高于场峰值 / 二值场套 levelBand
// 恒零 / 极坐标单元局部系错位」这类静默失效再次混入。
{
  const baker8 = createSurfaceBaker();
  const shape8 = { kind: 'rect', size: [40, 32] as [number, number], roundness: 0.15 };
  const { expandSurfaceGraph: expG8, subgraphLibraryOf: subG8, graphHasRefs: hasRef8 } = await import('../src/lib/proc-runtime/graph-expand');
  const LE8 = await import('../src/lib/library-entries');
  const lib8 = subG8(LE8.surfaceLibEntriesOf(LE8.allLibraryEntries()));
  const dead: string[] = [];
  for (const t of PATTERN_TEMPLATES) {
    t.graph.writes.forEach((w, i) => {
      if (w.from === 'in' || w.bump) return;
      let g0 = instantiatePattern(t);
      g0 = { ...g0, writes: [g0.writes[i]] };
      const g = hasRef8(g0) ? expG8(g0, lib8).graph : g0;
      const data = baker8.compileTileDAG(shape8, g).data;
      let painted = 0;
      for (let p = 0; p < data.length; p += 4) {
        if (w.ch === 'glint' ? data[p + 1] === 255 : data[p] === w.slot) painted++;
      }
      if (painted === 0) dead.push(`${t.id}#${i}:${w.from}`);
    });
  }
  check('AG1 全模板无永不触发的写出（阈值/二值带/极坐标三类病已清）', dead.length === 0);
  if (dead.length > 0) console.log('  死写出：', dead.join(' '));
  // AG2 极坐标局部系：放射齿纹的齿写出应大面积出现（旧实现只剩中心点）
  const gearT = PATTERN_TEMPLATES.find((t) => t.id === 'gear')!;
  const gearTile = baker8.compileTileDAG(shape8, expG8(instantiatePattern(gearT), lib8).graph);
  let gearTeeth = 0;
  for (let p = 0; p < gearTile.data.length; p += 4) if (gearTile.data[p] === 3) gearTeeth++;
  check('AG2 放射齿纹齿面回归（极坐标居中修复）', gearTeeth > 200);
}

// ---------- AH) 半调 + 人字纹（批次 1 C 组补完） ----------
{
  const baker9 = createSurfaceBaker();
  const shape9 = { kind: 'rect', size: [48, 36] as [number, number], roundness: 0.1 };
  const { expandSurfaceGraph: expG9, subgraphLibraryOf: subG9 } = await import('../src/lib/proc-runtime/graph-expand');
  const LE9 = await import('../src/lib/library-entries');
  const lib9 = subG9(LE9.surfaceLibEntriesOf(LE9.allLibraryEntries()));
  const bake9 = (t: (typeof PATTERN_TEMPLATES)[number]) =>
    baker9.compileTileDAG(shape9, expG9(instantiatePattern(t), lib9).graph);
  // AH1 半调：点覆盖随归一深度变化（边缘行无点、中心行密）
  const ht = bake9(PATTERN_TEMPLATES.find((t) => t.id === 'halftone')!);
  const rowDots = (tile: { w: number; h: number; data: Uint8Array }, r: number) => {
    let n = 0;
    for (let i = 0; i < tile.w; i++) if (tile.data[(r * tile.w + i) * 4] >= 3 && tile.data[(r * tile.w + i) * 4] <= 4) n++;
    return n;
  };
  const htEdge = rowDots(ht, 2);
  const htMid = rowDots(ht, Math.floor(ht.h / 2));
  check('AH1 点阵半调：点径/覆盖随明暗场变化（边缘 < 中心）', htMid > htEdge + 6);
  // AH2 人字纹：奇偶旋转开/关图案不同（prot 真生效）
  const hbT = PATTERN_TEMPLATES.find((t) => t.id === 'herringbone')!;
  const hbOn = bake9(hbT);
  const hbOffGraph = instantiatePattern(hbT);
  for (const n of hbOffGraph.nodes) if (n.op === 'repeat') n.params = { ...n.params, prot: 0 };
  const hbOff = baker9.compileTileDAG(shape9, expG9(hbOffGraph, lib9).graph);
  check('AH2 人字纹：奇偶旋转改变图案（prot 生效）',
    !Buffer.from(hbOn.data).equals(Buffer.from(hbOff.data)));
}

// ---------- AI) D4 二期：藤蔓 / 星座 / 生长 / 双锚点 ----------
{
  const DP9 = await import('../src/lib/dynamic-patterns');
  const { createDynamicRuntime: mkRt9 } = await import('../src/lib/proc-runtime/dynamic-src');
  const rt9 = mkRt9();
  const base9 = DP9.normalizeDynamicParams({ ...DP9.defaultDynamicParams(), arcEnabled: true });
  const eq9 = (a: { x: number; y: number; w: number }[], b: [number, number, number][]) =>
    a.length === b.length && a.every((q, i) => Math.abs(q.x - b[i][0]) < 1e-9 && Math.abs(q.y - b[i][1]) < 1e-9 && Math.abs(q.w - b[i][2]) < 1e-9);
  const shapeEq9 = (p: never, t: number, ex?: number, ey?: number, has?: boolean) => {
    const a = DP9.arcPointsAt(p as never, t, has ? { x: ex!, y: ey! } : undefined);
    const b = rt9.dynArcPoints(p, t, ex, ey, has);
    return eq9(a.main, b.main) && a.branches.length === b.branches.length
      && a.branches.every((br, i) => eq9(br, b.branches[i]))
      && eq9(a.dots, b.dots) && Math.abs(a.alpha - b.alpha) < 1e-9;
  };
  // AI1 三模式两端逐点一致
  const vine9 = { ...base9, arcMode: 'vine', arcLengthPx: 42, arcDirDeg: 270, arcGrowHz: 0.3, arcDetail: 6 } as never;
  const stars9 = { ...base9, arcMode: 'stars', arcLengthPx: 34, arcDetail: 7, arcFlicker: 6 } as never;
  check('AI1 藤蔓/星座两端逐点一致（多时刻）',
    shapeEq9(vine9, 0.7) && shapeEq9(vine9, 2.9) && shapeEq9(stars9, 0.4) && shapeEq9(stars9, 1.3));
  // AI2 藤蔓结构：主链节数 = 长/步长，叶点数 = 细节数（满生长）
  const vFull = DP9.arcPointsAt({ ...(vine9 as object), arcGrowHz: 0 } as never, 0);
  check('AI2 藤蔓满生长：主链 8 点 + 叶点 6', vFull.main.length === 8 && vFull.dots.length === 6);
  // AI3 星座结构：连线串全点、星点齐
  const sFull = DP9.arcPointsAt(stars9 as never, 0);
  check('AI3 星座：主线 7 点串全星 + 星点 7', sFull.main.length === 7 && sFull.dots.length === 7);
  // AI4 生长：周期起点主线收为一点、中段变长、满段与无生长等长
  const grow9 = { ...base9, arcGrowHz: 0.5, arcLengthPx: 40, arcFlicker: 0 } as never;
  const lineLen = (pts: { x: number; y: number }[]) => pts.reduce((acc, q, i) => (i === 0 ? 0 : acc + Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y)), 0);
  const g0 = DP9.arcPointsAt(grow9, 0);
  const gMid = DP9.arcPointsAt(grow9, 0.6);
  const gFull = DP9.arcPointsAt(grow9, 1.6);
  const gRef = DP9.arcPointsAt({ ...(grow9 as object), arcGrowHz: 0 } as never, 0);
  check('AI4 生长：起步一点、中段半长、满段等长（两端同）',
    g0.main.length === 1 && lineLen(gMid.main) > 5 && lineLen(gMid.main) < lineLen(gRef.main) - 3
    && Math.abs(lineLen(gFull.main) - lineLen(gRef.main)) < 1e-6 && shapeEq9(grow9, 0.6));
  // AI5 双锚点：终点覆盖（无曲折时主弧终点 = 给定终点，两端同）
  const anch9 = { ...base9, arcDisplace: 0 } as never;
  const aShape = DP9.arcPointsAt(anch9, 0, { x: 30, y: 12 });
  const aLast = aShape.main[aShape.main.length - 1];
  check('AI5 双锚点：主弧终点落在目标点（两端逐点同）',
    Math.abs(aLast.x - 30) < 1e-9 && Math.abs(aLast.y - 12) < 1e-9 && shapeEq9(anch9, 0, 30, 12, true));
  // AI6 条目展开 + 整包接线
  const LE10 = await import('../src/lib/library-entries');
  const DE10 = await import('../src/lib/dynamic-expand');
  const vineE = DE10.expandDynamicEntry(LE10.BUILTIN_INDEX, 'dyn-vine', 1);
  const wreathE = DE10.expandDynamicEntry(LE10.BUILTIN_INDEX, 'dyn-vine-wreath', 1);
  check('AI6 藤蔓/藤蔓花环展开（模式与生长参数透传）', !!vineE.params && vineE.params.arcMode === 'vine'
    && vineE.params.arcGrowHz === 0.3 && !!wreathE.params && wreathE.errors.length === 0 && wreathE.params.glowEnabled);
  const { readFileSync: rfs10 } = await import('node:fs');
  const RT10 = rfs10(new URL('../src/lib/proc-runtime/runtime-template.ts', import.meta.url), 'utf8');
  const UR10 = rfs10(new URL('../src/lib/unified-render.ts', import.meta.url), 'utf8');
  check('AI6b 运行时双锚查表 + 编辑器计划期终点接线在位',
    RT10.includes('partAnchorsByKey') && RT10.includes('hasEnd')
    && UR10.includes('arcEnds') && UR10.includes('followSlotToNode.get(p.arcTarget)'));
}

// ---------- AJ) D6 二期布料：网格生成 / 求解 / 烘焙折算 / 指纹 ----------
{
  const CL = await import('../src/lib/sim/cloth-bake');
  const VC = await import('../src/lib/sim/verlet-chain');
  const P = VC.defaultChainBakeParams();
  // AJ1 网格生成与找回
  const gen = CL.generateClothGrid('waist', 3, 3, 8, 8);
  check('AJ1 网格生成：9 节点、列根挂 root、列内成链',
    Object.keys(gen.nodes).length === 9
    && gen.gridIds.length === 3 && gen.gridIds[0].length === 3
    && gen.nodes['waist_cloth_0_0'].parentId === 'waist'
    && gen.nodes['waist_cloth_0_1'].parentId === 'waist_cloth_0_0');
  const mkN = (id: string, x: number, y: number, parentId: string | undefined, children: string[]) => {
    const n = makeNode(id, id, null, parentId);
    n.transform = { ...n.transform, x, y };
    n.children = children;
    return n;
  };
  const waist = mkN('waist', 100, 20, undefined, gen.gridIds.map((c) => c[0]));
  // 根节点带摆动轨道（驱动）：±35° 摇摆，布料应滞后产生增量
  waist.tracks = {
    angle: { keyframes: [{ frame: 0, value: 0 }, { frame: 6, value: 35 }, { frame: 12, value: -35 }, { frame: 18, value: 0 }], interpolation: 'linear' },
  } as never;
  const chCloth = {
    id: 'chcloth', name: '布料',
    nodes: { waist, ...gen.nodes },
    rootNodeId: 'waist', rootNodeIds: ['waist'], costumeSets: [], variants: {},
  } as unknown as Character;
  const detected = CL.detectClothGrid(chCloth, 'waist');
  check('AJ1b 网格找回与生成一致', JSON.stringify(detected) === JSON.stringify(gen.gridIds));
  // AJ2 求解器：静止钉点下布料保持垂悬（参考即垂悬）、横向间距守恒
  const refGrid = [0, 1, 2].map((c) => [0, 1, 2].map((r) => ({ x: c * 8, y: r * 8 })));
  const pinsAJ = Array.from({ length: 20 }, () => [0, 1, 2].map((c) => ({ x: c * 8, y: 0 })));
  const refAJ = Array.from({ length: 20 }, () => refGrid);
  const solvedAJ = CL.solveVerletCloth(pinsAJ, refAJ, P, 12);
  const lastAJ = solvedAJ[19];
  check('AJ2 静止布料垂悬稳定：底行 y≈16、横向距≈8',
    Math.abs(lastAJ[0][2].y - 16) < 1.5 && Math.abs(lastAJ[2][2].y - 16) < 1.5
    && Math.abs((lastAJ[1][2].x - lastAJ[0][2].x) - 8) < 1.2);
  // AJ3 烘焙：驱动摇摆下产生非平凡增量 + 指纹新鲜/过期
  const bakeC = CL.bakeClothSwing(chCloth, gen.gridIds, P, 0, 23, 12);
  let maxDev = 0;
  for (const [id, tr] of Object.entries(bakeC.angleTracks)) {
    for (const kf of tr.keyframes) maxDev = Math.max(maxDev, Math.abs(kf.value - 0));
  }
  check('AJ3 布料烘焙：摇摆驱动下网格节点角度有实质增量', maxDev > 3);
  const chBakedC = {
    ...chCloth,
    nodes: Object.fromEntries(Object.entries(chCloth.nodes).map(([id, n]) => [
      id, bakeC.angleTracks[id] ? { ...n, tracks: { ...n.tracks, angle: bakeC.angleTracks[id] } } : n,
    ])),
    clothBakes: { waist: bakeC.record },
  } as unknown as Character;
  check('AJ3b 烘焙后指纹新鲜', CL.isClothBakeFresh(chBakedC, bakeC.record, 12));
  const chMovedC = {
    ...chBakedC,
    nodes: { ...chBakedC.nodes, waist: { ...chBakedC.nodes.waist, transform: { ...chBakedC.nodes.waist.transform, x: 140 } } },
  } as unknown as Character;
  check('AJ3c 驱动变化后布料指纹过期', !CL.isClothBakeFresh(chMovedC, bakeC.record, 12));
}

// ---------- AK) D6 三期评估实证：烟雾走动态表面（无缝循环） ----------
{
  const bakerA = createSurfaceBaker();
  const shapeA = { kind: 'rect', size: [40, 32] as [number, number], roundness: 0.15 };
  const { expandSurfaceGraph: expGA, subgraphLibraryOf: subGA, graphHasRefs: hasRefA } = await import('../src/lib/proc-runtime/graph-expand');
  const LEA = await import('../src/lib/library-entries');
  const libA = subGA(LEA.surfaceLibEntriesOf(LEA.allLibraryEntries()));
  const smokeT = PATTERN_TEMPLATES.find((t) => t.id === 'smoke-tex')!;
  const sg0 = instantiatePattern(smokeT);
  const sg = hasRefA(sg0) ? expGA(sg0, libA).graph : sg0;
  const bakePh = (ph: number) => bakerA.compileTileDAG(shapeA, sg, 0, ph).data;
  const diffPx = (a: Uint8Array, b: Uint8Array) => {
    let n = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) n++;
    return n;
  };
  const s0 = bakePh(0), s50 = bakePh(0.5), s97 = bakePh(0.97);
  const tiersA = new Set<number>();
  for (let i = 0; i < s50.length; i += 4) if (s50[i] < 200) tiersA.add(s50[i]);
  check('AK1 上升烟雾：中相位四档烟色俱全', tiersA.size >= 4);
  check('AK2 烟雾循环连续：近周期尾与周期头的差远小于半周期差',
    diffPx(s97, s0) < diffPx(s0, s50) / 3 && diffPx(s0, s50) > 200);
  check('AK3 烟雾带动画元数据（4 秒 / 16 步）',
    smokeT.graph.animation?.cycleSec === 4 && smokeT.graph.animation?.frames === 16);
}

// ---------- AL) D6 毛发：发束生成 / 整束烘焙 / 聚合新鲜度 ----------
{
  const HB = await import('../src/lib/sim/strand-bake');
  const VC2 = await import('../src/lib/sim/verlet-chain');
  const P2 = VC2.defaultChainBakeParams();
  // AL1 生成：5 丝 × 4 节；中丝直下、外丝外倾、发根对称均布
  const genH = HB.generateHairStrands('scalp', 5, 4);
  const rootX = (c: number) => genH.nodes[`scalp_hair_${c}_0`].transform.x;
  const segDx = (c: number) => genH.nodes[`scalp_hair_${c}_1`].transform.x;
  check('AL1 发束生成：20 节点、根位对称、中丝直下外丝外倾',
    Object.keys(genH.nodes).length === 20
    && rootX(0) === -10 && rootX(4) === 10 && rootX(2) === 0
    && Math.abs(segDx(2)) < 0.01 && segDx(0) < -2 && segDx(4) > 2);
  // AL2 找回 + 整束烘焙（根带摇摆驱动）
  const mkN2 = (id: string, x: number, y: number, parentId: string | undefined, children: string[]) => {
    const n = makeNode(id, id, null, parentId);
    n.transform = { ...n.transform, x, y };
    n.children = children;
    return n;
  };
  const scalp = mkN2('scalp', 100, 20, undefined, genH.strandIds.map((s) => s[0]));
  scalp.tracks = {
    angle: { keyframes: [{ frame: 0, value: 0 }, { frame: 6, value: 30 }, { frame: 12, value: -30 }, { frame: 18, value: 0 }], interpolation: 'linear' },
  } as never;
  const chHair = {
    id: 'chhair', name: '毛发',
    nodes: { scalp, ...genH.nodes },
    rootNodeId: 'scalp', rootNodeIds: ['scalp'], costumeSets: [], variants: {},
  } as unknown as Character;
  const detH = HB.detectHairStrands(chHair, 'scalp');
  check('AL2 发束找回：5 根 × 4 节', !!detH && detH.length === 5 && detH[0].length === 4);
  const bakeH = HB.bakeHairSwing(chHair, detH!, P2, 0, 23, 12);
  let maxDevH = 0;
  for (const tr of Object.values(bakeH.angleTracks)) {
    for (const kf of tr.keyframes) maxDevH = Math.max(maxDevH, Math.abs(kf.value));
  }
  check('AL2b 整束烘焙：5 根各有档案、角度增量非平凡',
    Object.keys(bakeH.records).length === 5 && maxDevH > 2);
  const chHairBaked = {
    ...chHair,
    nodes: Object.fromEntries(Object.entries(chHair.nodes).map(([id, n]) => [
      id, bakeH.angleTracks[id] ? { ...n, tracks: { ...n.tracks, angle: bakeH.angleTracks[id] } } : n,
    ])),
    chainBakes: bakeH.records,
  } as unknown as Character;
  check('AL3 烘焙后整束新鲜；驱动移位后出现过期发丝',
    HB.hairStaleStrands(chHairBaked, detH!, 12).length === 0
    && HB.hairStaleStrands({
      ...chHairBaked,
      nodes: { ...chHairBaked.nodes, scalp: { ...chHairBaked.nodes.scalp, transform: { ...chHairBaked.nodes.scalp.transform, x: 150 } } },
    } as unknown as Character, detH!, 12).length >= 1);
}

// ---- 透视缩短求值（缺口 7）：foreFrom 进位姿记录、钳制 0..1 ----
{
  const ev = createRuntimeEvaluator();
  const g = { nodes: [
    { id: 't', type: 'time' },
    { id: 'c', type: 'curve', points: [[0, 0.42], [1, 0.42]] },
    { id: 'tr', type: 'transform', part: 'arm', units: 'runtime', foreFrom: { n: 'c' } },
  ] };
  const out = ev(g, { t: 0.5 });
  check('缺口7·求值器 fore 通道输出绝对因子', Math.abs((out.get('arm')?.fore ?? -1) - 0.42) < 1e-9);
  const { buildRuntimeHtml } = await import('../src/lib/proc-runtime/runtime-template');
  const sprF = { id: 'gsprF', name: 'g', width: 4, height: 4, plug: { x: 32, y: 32 }, pixels: Array.from({ length: 4 }, () => Array(4).fill('#c83232')), direction: 2 } as never;
  const chFore = {
    id: 'chFore', name: '缩短测试',
    nodes: { arm: makeNode('arm', '手臂', 'arm') },
    rootNodeId: 'arm', rootNodeIds: ['arm'],
    sprites: { gsprF: sprF },
    costumeSets: [{ id: 'set1', name: '默认', pieces: { arm: { ...createDefaultCostumePiece('arm'), sprites: { 2: { spriteId: 'gsprF', mirror: false } } } } }],
    activeCostumeSetId: 'set1', variants: {},
  } as unknown as Character;
  const html = buildRuntimeHtml(convertCharacterToRuntimePackage(chFore));
  check('缺口7·模板含透视缩短开关与 dsy 落点', html.includes('foreOn') && html.includes('透视缩短') && html.includes('an.fore'));
}

// ---- 网格蒙皮对拍（缺口 4）：运行时 RGBA 孪生 vs 编辑器 applyMeshSkin ----
{
  const { applyMeshSkin } = await import('../src/lib/skin/mesh-skin');
  const baker = createSurfaceBaker();
  const W = 12, H = 12;
  const grid: (string | null)[][] = [];
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const row: (string | null)[] = [];
    for (let x = 0; x < W; x++) {
      const hex = x < 6 ? '#c83232' : '#282828';
      row.push(hex);
      const o = (y * W + x) * 4;
      data[o] = parseInt(hex.slice(1, 3), 16); data[o + 1] = parseInt(hex.slice(3, 5), 16); data[o + 2] = parseInt(hex.slice(5, 7), 16); data[o + 3] = 255;
    }
    grid.push(row);
  }
  const ed = applyMeshSkin(grid, 6, 6, 40, 5, 'smoothstep') as (string | null)[][];
  const rt = baker.skinWarpTile(data, W, H, 6, 6, 40 * Math.PI / 180, 5, 'smoothstep');
  check('缺口4·运行时蒙皮变形与编辑器 applyMeshSkin 逐像素一致（红/灰竖界弯曲）',
    !!rt && ed.every((row, y) => row.every((c, x) => {
      const o = (y * W + x) * 4;
      if (c === null) return rt[o + 3] === 0;
      const r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16);
      return Math.abs(rt[o] - r) <= 1 && Math.abs(rt[o + 1] - g) <= 1 && Math.abs(rt[o + 2] - b) <= 1;
    })));
  check('缺口4·零角度返回 null（不做无谓回传）', baker.skinWarpTile(data, W, H, 6, 6, 0, 5, 'smoothstep') === null);
}

// ---- 包数据面锁定（2026-10-26 用户纠正）：播放器不读的字段仍是
// 用户端可消费的数据面——params 原始键、drawLayer、context 标记整份
// 进包；删的只是播放器内部死代码（dynFollowDelta 等，不在此断言） ----
{
  const { createDynamicInstance, defaultDynamicParams } = await import('../src/lib/dynamic-patterns');
  const gridD = Array.from({ length: 9 }, (_, y) => Array.from({ length: 9 }, (_, x) => (x === 4 && y === 4 ? '#2ea8ff' : '#111111')));
  const sprD = {
    id: 'gsprD', width: 9, height: 9, plug: { x: 0 as never, y: 0 as never }, data: gridD,
    directions: { 2: { spriteId: 'gsprD', mirror: false } },
  } as never;
  const instD = createDynamicInstance('辉光呼吸', {
    ...defaultDynamicParams(), glowEnabled: true, glowMaskSource: 'color', glowPick: '#2ea8ff',
    glowShape: 'star', glowHalo: 2, followEnabled: true, followSource: '', followDelaySec: 0.3,
  } as never, '辉光');
  const chD = {
    id: 'chD', name: '死字段测试',
    nodes: { gem: { ...makeNode('gem', '宝石', 'gem'), drawLayer: 'main', dynamicPatterns: [instD] } },
    rootNodeId: 'gem', rootNodeIds: ['gem'],
    sprites: { gsprD: sprD },
    costumeSets: [{ id: 'set1', name: '默认', pieces: { gem: { ...createDefaultCostumePiece('gem'), sprites: { 2: { spriteId: 'gsprD', mirror: false } } } } }],
    activeCostumeSetId: 'set1', variants: {},
  } as unknown as Character;
  const pkgD = convertCharacterToRuntimePackage(chD);
  const partD = pkgD.parts.find((x) => x.key === 'gem');
  const paramsD = (partD?.dynamic?.[0]?.params ?? {}) as unknown as Record<string, unknown>;
  check('数据面·包内实例 params 原始键完整（追随/发光形状键在包）',
    paramsD.followEnabled === true && paramsD.followDelaySec === 0.3 && paramsD.glowShape === 'star'
    && paramsD.glowHalo === 2 && paramsD.glowPick === '#2ea8ff' && paramsD.glowEnabled === true);
  check('数据面·发光印章仍按原参数烘焙（星形代码 2）', partD?.glow?.stamps?.[0]?.shape === 2);
  check('数据面·部件带 drawLayer（节点遮挡层名原样进包）',
    !!partD && partD.drawLayer === 'main');
}


// ---------- S) 场景透传 + 玩法补缺接线（Asemulator 缺口补上） ----------
{
  const { buildRuntimeHtml } = await import('../src/lib/proc-runtime/runtime-template');
  const emptyChar = { id: 'e2', name: '空2', nodes: {}, rootNodeIds: [], costumeSets: [], variants: {} } as unknown as Character;
  const pkgS = convertCharacterToRuntimePackage(emptyChar, {}, {
    projectData: { scene: { solids: [
      { x: -40, y: 0, w: 30, h: 14 },
      { x: 1.5, y: 2.5, w: 1, h: 9 },
      { x: NaN, y: 0, w: 5, h: 5 },
    ] } },
  });
  check('S1 pkg.scene 透传合法实体（逐值对拍）',
    !!pkgS.scene && pkgS.scene.solids.length === 1
    && pkgS.scene.solids[0].x === -40 && pkgS.scene.solids[0].y === 0
    && pkgS.scene.solids[0].w === 30 && pkgS.scene.solids[0].h === 14);
  check('S2 非法实体点名丢弃（宽<2 与 NaN 各一条）',
    pkgS.warnings.filter((w) => w.includes('场景实体被丢弃')).length === 2);
  const pkgS0 = convertCharacterToRuntimePackage(emptyChar, {});
  check('S3 无 scene 时包不带 scene 字段（播放器回落默认关卡）', pkgS0.scene === undefined);
  const htmlS = buildRuntimeHtml(pkgS);
  check('S4 生成页含碰撞/俯视/场景/手感/重绑/录制接线',
    htmlS.includes('updateCharacterSide') && htmlS.includes('updateCharacterTop')
    && htmlS.includes('const KEYMAP') && htmlS.includes('const PHYS')
    && htmlS.includes('drawBackground') && htmlS.includes('gifLzw')
    && htmlS.includes('wall: (!char.onGround') && htmlS.includes('startReplay')
    && htmlS.includes('EMBEDDED.scene'));
}

// ---------- AM) 精灵堆叠进包 ----------
// 摞全量进包（层图 + 几何）；纯堆叠件（无方向平面图）也进包，其
// 显示图是 convert 按编辑器同一公式（computeStackOps）在第 0 帧
// 世界帧合成的静止帧图；带方向图的摞件显示图同样走堆叠合成
//（编辑器口径：有摞时方向图只作回落）。
{
  const { computeStackOps } = await import('../src/lib/stack-render');
  const { computeWorldTransforms } = await import('../src/lib/unified-render');
  const { pxToSub } = await import('../src/lib/unified-types');
  // 层图：6×4 纯红/纯绿两层（SpriteRef 进全局表，与产品同路）
  const mkLayer = (color: string) => ({
    width: 6, height: 4,
    data: Array.from({ length: 4 }, () => Array(6).fill(color)),
    plug: { x: pxToSub(3), y: pxToSub(2) },
  });
  const layerRed = { ...mkLayer('#cc2222'), id: 'lay_red' };
  const layerGrn = { ...mkLayer('#22cc22'), id: 'lay_grn' };
  const stackGeo = {
    layerSpriteIds: ['lay_red', 'lay_grn'],
    layerThickness: 4,
    origin: { x: 0, y: 0, z: 0 },
    axis: { x: 0, y: 1, z: 0 },
    uAxis: { x: 1, y: 0, z: 0 },
    vAxis: { x: 0, y: 0, z: 1 },
  };
  const armPiece = createDefaultCostumePiece('arm');
  armPiece.stack = stackGeo as never;
  const legPiece = createDefaultCostumePiece('leg');
  legPiece.stack = stackGeo as never;
  // leg 另带一张方向图：显示图仍须走堆叠合成（尺寸 ≠ 方向图的 9×9）
  (legPiece.sprites as Record<number, unknown>)[2] = {
    width: 9, height: 9,
    data: Array.from({ length: 9 }, () => Array(9).fill('#3333cc')),
    plug: { x: pxToSub(4), y: pxToSub(4) },
  };
  const ch = {
    id: 'chAM', name: '堆叠进包',
    nodes: { arm: makeNode('arm', '臂', 'arm'), leg: makeNode('leg', '腿', 'leg', 'arm') },
    rootNodeId: 'arm',
    rootNodeIds: ['arm'],
    costumeSets: [{ id: 'set1', name: '默认', pieces: { arm: armPiece, leg: legPiece } }],
    activeCostumeSetId: 'set1',
    variants: {},
  } as unknown as Character;
  (ch.nodes.arm as { children: string[] }).children = ['leg'];
  const table = { lay_red: layerRed, lay_grn: layerGrn } as never;
  const pkg = convertCharacterToRuntimePackage(ch, table);
  const arm = pkg.parts.find((p) => p.key === 'arm');
  check('AM1 纯堆叠件进包（spriteKind + 有显示图）', arm?.spriteKind === true && !!arm?.sprite);
  check('AM2 摞全量进包（2 层图 + 几何逐值）',
    arm?.stack?.layers.length === 2
    && arm?.stack?.layerThickness === 4
    && arm?.stack?.axis[1] === 1 && arm?.stack?.layers[0]?.data[0]?.[0] === '#cc2222'
    && arm?.stack?.layers[1]?.plug[0] === 3);
  // 显示图与编辑器公式对拍：同 stack、同第 0 帧世界帧 → 同尺寸/枢轴
  const worlds = computeWorldTransforms(ch, 0, 512, 512, 12);
  const wArm = worlds.get('arm');
  const expect = computeStackOps(stackGeo as never, [layerRed, layerGrn] as never, wArm!.worldFrame, wArm!.worldAngle);
  check('AM3 显示图尺寸/枢轴与 computeStackOps 一致（同公式）',
    arm?.sprite?.w === expect.width && arm?.sprite?.h === expect.height
    && Math.abs((arm?.sprite?.plug[0] ?? -1) - expect.pivotX) < 0.51
    && Math.abs((arm?.sprite?.plug[1] ?? -1) - expect.pivotY) < 0.51);
  check('AM4 显示图含两层颜色（合成而非单层直取）',
    JSON.stringify(arm?.sprite?.data).includes('#cc2222')
    && JSON.stringify(arm?.sprite?.data).includes('#22cc22'));
  const leg = pkg.parts.find((p) => p.key === 'leg');
  check('AM5 带方向图的摞件：显示图走堆叠合成（≠方向图 9×9）且摞进包',
    !!leg?.stack && leg?.sprite?.w !== 9 && (leg?.sprite?.w ?? 0) > 0);
  check('AM6 堆叠降级有 warning 点名（静止帧合成口径）',
    pkg.warnings.some((w) => w.includes('精灵堆叠') && w.includes('arm')));
  const sp1 = (pkg.costumes['set1'] as { __sprite?: Record<string, { w: number }>; __stack?: unknown }).__sprite;
  check('AM7 集内 __sprite 也是堆叠合成图（与 part.sprite 同尺寸）',
    sp1?.['arm']?.w === arm?.sprite?.w);
  check('AM8 同摞不重复进 __stack（默认集同口径）',
    (pkg.costumes['set1'] as { __stack?: unknown }).__stack === undefined);
}

console.log(`\n程序化运行时接线校验全过（${passed} 项）`);
