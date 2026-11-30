'use client';

// SingleImageAnimPanel — 单图动画（PixelBreath 范式）：选一张
// 未拆分的精灵，部件 = 它身上的 region 标记，单一驱动（呼吸/
// 摇摆/阵风）+ 弹簧群逐帧烘焙成循环帧序列。产物挂在精灵的
// singleAnim 上：独立精灵即背景元素/无交互 NPC 的帧动画资产；
// 精灵挂在角色节点上时，convert 进包由运行时按时间选帧（局部
// 整图运动、不拆该局部）。
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Play, Square, Wand2 } from 'lucide-react';
import { useProjectStore, useEditorStore } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import SpritePicker from './SpritePicker';
import {
  bakeSingleImageFrames,
  defaultSingleAnimConfig,
  normalizeSingleAnimConfig,
  type SingleAnimConfig,
  type SingleAnimPartConfig,
} from '@/lib/single-image-anim';
import { pixelGridToRgba } from '@/lib/host-fx';
import { hostFxSeedOf } from '@/lib/host-fx';
import type { PixelGrid, Sprite } from '@/lib/unified-types';

function NumRow({ label, value, min, max, step, onChange, title }: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void; title?: string;
}) {
  return (
    <div className="flex items-center gap-1.5" title={title}>
      <span className="text-[10px] text-gray-500 w-14 shrink-0">{label}</span>
      <Slider className="flex-1" value={[value]} min={min} max={max} step={step}
        onValueChange={([v]) => onChange(v)} />
      <span className="text-[10px] text-gray-400 w-8 text-right">{step < 1 ? value.toFixed(1) : Math.round(value)}</span>
    </div>
  );
}

const selectCls = 'h-6 rounded border border-[#2a2a4a] bg-[#12122a] px-1 text-[11px] text-gray-200';

export default function SingleImageAnimPanel() {
  const spritesMap = useProjectStore((s) => s.sprites);
  const addSprite = useProjectStore((s) => s.addSprite);
  const removeSprites = useProjectStore((s) => s.removeSprites);
  const updateSprite = useProjectStore((s) => s.updateSprite);
  const setSpritePixels = useProjectStore((s) => s.setSpritePixels);
  const editorSelectedId = useEditorStore((s) => s.selectedSpriteId);

  // 帧精灵是烘焙产物、不是烘焙目标：不进目标列表（资产库里另有
  // 文件夹归组，见 bake）。
  const frameSpriteIds = useMemo(() => {
    const set = new Set<string>();
    for (const sp of Object.values(spritesMap)) {
      sp?.singleAnim?.frameSpriteIds?.forEach((id) => set.add(id));
    }
    return set;
  }, [spritesMap]);
  const sprites = useMemo(
    () => Object.values(spritesMap).filter((sp): sp is Sprite =>
      !!sp && typeof sp === 'object' && !!sp.data && !(sp.id && frameSpriteIds.has(sp.id))),
    [spritesMap, frameSpriteIds],
  );
  const [targetId, setTargetId] = useState<string | null>(null);
  const sprite = useMemo(() => {
    const wanted = targetId ?? editorSelectedId;
    return sprites.find((sp) => sp.id === wanted) ?? sprites[0] ?? null;
  }, [sprites, targetId, editorSelectedId]);

  const [cfg, setCfg] = useState<SingleAnimConfig>(() => defaultSingleAnimConfig());
  const [status, setStatus] = useState<string>('');
  const [preview, setPreview] = useState<PixelGrid[] | null>(null);
  const [playing, setPlaying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // 未烘焙的参数草稿按精灵保留：切走再切回不丢手调（烘焙后草稿
  // 与已存配置一致，清掉即可）。cfgRef 供切换 effect 读最新值。
  const draftsRef = useRef(new Map<string, SingleAnimConfig>());
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const prevSpriteIdRef = useRef<string | null>(null);

  // 切换目标精灵：先存旧目标草稿，再读新目标草稿（无则其
  // singleAnim 配置，再无则缺省）
  useEffect(() => {
    if (!sprite) return;
    const prevId = prevSpriteIdRef.current;
    if (prevId && prevId !== sprite.id) draftsRef.current.set(prevId, cfgRef.current);
    prevSpriteIdRef.current = sprite.id ?? null;
    const draft = sprite.id ? draftsRef.current.get(sprite.id) : undefined;
    setCfg(draft ?? sprite.singleAnim?.config ?? defaultSingleAnimConfig());
    setPreview(null);
    setPlaying(false);
    setStatus(sprite.singleAnim
      ? `已烘焙 ${sprite.singleAnim.frameSpriteIds.length + 1} 帧（${sprite.singleAnim.config.fps} fps）`
      : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sprite?.id]);

  // 直达画标记：进这张精灵的编辑态并切到标记工具涂画模式，
  // 省掉用户自己找入口（部件行的数据来源就是 region 标记）。
  const goPaintMarks = () => {
    if (!sprite?.id) return;
    const es = useEditorStore.getState();
    es.enterSpriteEditMode(sprite.id);
    es.setTool('mark');
    es.setMarkToolMode('paint');
  };

  const regionMarks = useMemo(
    () => (sprite?.marks ?? []).filter((m) => m.kind === 'region'),
    [sprite],
  );
  // 部件行 = region 标记全集；配置里没有的按缺省弹簧部件呈现
  const partRows: SingleAnimPartConfig[] = regionMarks.map((m) => {
    const found = cfg.parts.find((p) => p.markName === m.name);
    return found ?? { markName: m.name, mode: 'spring', soft: 0.55, damp: -1, amp: 1, spread: 3 };
  });
  const setPart = (markName: string, patch: Partial<SingleAnimPartConfig>) => {
    setCfg((c) => {
      const rows = regionMarks.map((m) => {
        const found = c.parts.find((p) => p.markName === m.name);
        return found ?? { markName: m.name, mode: 'spring' as const, soft: 0.55, damp: -1, amp: 1, spread: 3 };
      });
      return { ...c, parts: rows.map((p) => (p.markName === markName ? { ...p, ...patch } : p)) };
    });
  };

  // 预览播放
  useEffect(() => {
    if (!playing || !preview || preview.length === 0) return;
    let f = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const frame = preview[f % preview.length];
      const { data, w, h } = pixelGridToRgba(frame);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
      f++;
    };
    draw();
    const timer = setInterval(draw, 1000 / Math.max(1, cfg.fps));
    return () => clearInterval(timer);
  }, [playing, preview, cfg.fps]);

  const bake = () => {
    if (!sprite || !sprite.id) return;
    const normalized = normalizeSingleAnimConfig({ ...cfg, parts: partRows });
    const { frames, missingMarks } = bakeSingleImageFrames(
      sprite.data, sprite, normalized, hostFxSeedOf(sprite.id),
    );
    if (frames.length === 0) { setStatus('烘焙失败：精灵为空'); return; }
    const old = sprite.singleAnim?.frameSpriteIds ?? [];
    if (old.length) removeSprites(old, '单图动画重烘焙');
    const baseName = sprite.name || '单图';
    const ids: string[] = [];
    for (let i = 1; i < frames.length; i++) {
      const s = addSprite(`${baseName}·单图帧${i}`, sprite.width, sprite.height, {});
      setSpritePixels(s.id!, frames[i]);
      // 帧精灵归进专属文件夹，资产库里成组收纳、不与普通精灵混排
      updateSprite(s.id!, {
        folder: `${baseName}·单图帧`,
        ...(sprite.plug ? { plug: sprite.plug } : {}),
      });
      ids.push(s.id!);
    }
    updateSprite(sprite.id, { singleAnim: { config: normalized, frameSpriteIds: ids } });
    if (sprite.id) draftsRef.current.delete(sprite.id);
    setPreview(frames);
    setPlaying(true);
    setStatus(
      `已烘焙 ${frames.length} 帧` +
      (missingMarks.length ? `；标记无选区：${missingMarks.join('、')}` : ''),
    );
  };

  if (!sprite) {
    return (
      <div className="h-full flex items-center justify-center p-4 text-center text-xs text-gray-500">
        工程里还没有精灵。先导入或画一张完整的图，再到这里给它配单图动画。
      </div>
    );
  }

  return (
    <ScrollArea className="h-full">
      <div className="p-3 space-y-3">
        <div>
          <div className="text-[11px] text-gray-400 mb-1.5">目标精灵（整图，不拆分）</div>
          <SpritePicker
            sprites={sprites}
            selectedId={sprite.id ?? null}
            onPick={(id) => setTargetId(id)}
            maxHeightClass="max-h-32"
          />
          <div className="text-[10px] text-gray-500 mt-1">
            {sprite.name || '(未命名)'} · {sprite.width}×{sprite.height}
          </div>
        </div>

        <Separator className="bg-[#2a2a4a]" />

        {regionMarks.length === 0 ? (
          <div className="text-[11px] leading-relaxed text-amber-200/80 bg-amber-950/30 border border-amber-900/50 rounded p-2 space-y-2">
            <div>
              这张精灵还没有部件标记。用工具栏的标记工具（涂画/矩形）在这张图上画出
              部件区域（如头发、裙摆、眼睛），每个区域一个 region 标记，这里就会出现
              对应的部件行。没有标记时只有眨眼也无从谈起，烘焙出来将是静图。
            </div>
            <Button size="sm" variant="outline" className="h-6 px-2 text-[10px]" onClick={goPaintMarks}>
              <Pencil className="size-3 mr-1" /> 去画标记
            </Button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-gray-400 flex-1">部件（region 标记）</span>
              <Button size="sm" variant="ghost" className="h-5 px-1.5 text-[9px] text-cyan-300" onClick={goPaintMarks}>
                <Pencil className="size-3 mr-1" /> 再画/改标记
              </Button>
            </div>
            {partRows.map((p) => (
              <div key={p.markName} className="rounded border border-[#2a2a4a] p-2 space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-gray-200 flex-1 truncate">{p.markName}</span>
                  <select
                    className={selectCls}
                    value={p.mode}
                    onChange={(e) => setPart(p.markName, { mode: e.target.value as 'driver' | 'spring' })}
                    title="主体 = 直接跟随驱动（呼吸）；弹簧 = 阻尼弹簧跟随（软部件，带滞后与余震，阵风只过弹簧）"
                  >
                    <option value="driver">主体</option>
                    <option value="spring">弹簧</option>
                  </select>
                </div>
                {p.mode === 'spring' && (
                  <NumRow label="柔软度" value={p.soft} min={0} max={1} step={0.05}
                    onChange={(v) => setPart(p.markName, { soft: v })}
                    title="0 硬（3.2Hz 几乎不滞后）→ 1 软（0.7Hz，明显滞后与余震）" />
                )}
                <NumRow label="幅度" value={p.amp} min={0} max={3} step={0.1}
                  onChange={(v) => setPart(p.markName, { amp: v })} />
                <NumRow label="根梢延迟" value={p.spread} min={0} max={12} step={1}
                  onChange={(v) => setPart(p.markName, { spread: v })}
                  title="根→梢传播延迟（帧）：越靠梢的行带输入越滞后，呈垂挂摆动" />
              </div>
            ))}
          </div>
        )}

        <Separator className="bg-[#2a2a4a]" />

        <div className="space-y-1.5">
          <div className="text-[11px] text-gray-400">单一驱动（全图共用一个驱动源）</div>
          <NumRow label="呼吸" value={cfg.breathAmp} min={0} max={6} step={0.5}
            onChange={(v) => setCfg((c) => ({ ...c, breathAmp: v }))} title="纵向起伏幅度（px）" />
          <NumRow label="摇摆" value={cfg.swayAmp} min={0} max={6} step={0.5}
            onChange={(v) => setCfg((c) => ({ ...c, swayAmp: v }))} title="横向摇摆幅度（px）" />
          <NumRow label="阵风" value={cfg.windAmp} min={0} max={8} step={0.5}
            onChange={(v) => setCfg((c) => ({ ...c, windAmp: v }))} title="阵风包络幅度（px），只过弹簧部件" />
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] text-gray-400">眨眼（可选，像素推断合成）</div>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] text-gray-500 w-14 shrink-0">眼睛标记</span>
            <select
              className={`${selectCls} flex-1`}
              value={cfg.eyeMarkName}
              onChange={(e) => setCfg((c) => ({ ...c, eyeMarkName: e.target.value }))}
            >
              <option value="">不眨眼</option>
              {regionMarks.map((m) => (
                <option key={m.id} value={m.name}>{m.name}</option>
              ))}
            </select>
            <select
              className={selectCls}
              value={cfg.blinkStyle}
              onChange={(e) => setCfg((c) => ({ ...c, blinkStyle: e.target.value as SingleAnimConfig['blinkStyle'] }))}
            >
              <option value="normal">普通</option>
              <option value="slow">慢眨</option>
              <option value="double">连眨</option>
              <option value="sleepy">困倦</option>
            </select>
          </div>
          {cfg.eyeMarkName && (
            <NumRow label="眨眼周期" value={cfg.blinkPeriodSec} min={1.2} max={12} step={0.2}
              onChange={(v) => setCfg((c) => ({ ...c, blinkPeriodSec: v }))} title="秒" />
          )}
        </div>

        <Separator className="bg-[#2a2a4a]" />

        <div className="space-y-1.5">
          <NumRow label="帧数" value={cfg.frames} min={4} max={96} step={2}
            onChange={(v) => setCfg((c) => ({ ...c, frames: Math.round(v) }))} title="一圈循环的帧数（含原图第 0 帧）" />
          <NumRow label="帧率" value={cfg.fps} min={4} max={30} step={1}
            onChange={(v) => setCfg((c) => ({ ...c, fps: v }))} />
        </div>

        <Button className="w-full h-8 text-xs" onClick={bake}>
          <Wand2 className="size-3.5 mr-1.5" /> 烘焙单图动画
        </Button>
        {status && <div className="text-[10px] text-gray-400 leading-relaxed">{status}</div>}

        {preview && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-gray-400 flex-1">预览</span>
              <Button size="sm" variant="outline" className="h-6 px-2 text-[10px]"
                onClick={() => setPlaying((p) => !p)}>
                {playing ? <Square className="size-3 mr-1" /> : <Play className="size-3 mr-1" />}
                {playing ? '停' : '播'}
              </Button>
            </div>
            <div className="flex justify-center rounded border border-[#2a2a4a] bg-[repeating-conic-gradient(#1a1a2e_0%_25%,#14142a_0%_50%)] bg-[length:12px_12px] p-2">
              <canvas
                ref={canvasRef}
                width={sprite.width}
                height={sprite.height}
                style={{
                  width: Math.min(220, sprite.width * Math.max(1, Math.floor(220 / Math.max(1, sprite.width)))),
                  imageRendering: 'pixelated',
                }}
              />
            </div>
          </div>
        )}
      </div>
    </ScrollArea>
  );
}
