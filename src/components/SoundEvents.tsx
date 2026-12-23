'use client';

import { ChevronLeft, ChevronRight, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { TYPE_LABELS } from '@/components/SoundLibrary';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import type { SoundEvent } from '@/lib/types';
import { cn, formatTime } from '@/lib/utils';
import { useMixStore } from '@/store/useMixStore';

function useNudge() {
  const set = useMixStore((s) => s.setSoundEvent);
  const overrides = useMixStore((s) => s.soundOverrides);
  return (id: string, bars: number) => set(id, { offsetBars: (overrides[id]?.offsetBars ?? 0) + bars });
}

/** A marker under the song blocks; drag it, or use the arrow keys, to move it by whole bars. */
function Marker({ event, px, row, barSec }: { event: SoundEvent; px: number; row: number; barSec: number }) {
  const nudge = useNudge();
  const [drag, setDrag] = useState<{ from: number; dx: number } | null>(null);
  return (
    <button
      type="button"
      data-testid="sound-marker"
      aria-label={`${TYPE_LABELS[event.type]} ${event.name} at ${formatTime(event.startSec)}. Arrow keys move it by one bar.`}
      title={`${event.name}: ${event.reason}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ from: e.clientX, dx: 0 });
      }}
      onPointerMove={(e) => drag && setDrag({ ...drag, dx: e.clientX - drag.from })}
      onPointerUp={() => {
        const bars = drag ? Math.round(drag.dx / px / barSec) : 0;
        setDrag(null);
        if (bars) nudge(event.id, bars);
      }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        nudge(event.id, e.key === 'ArrowLeft' ? -1 : 1);
      }}
      style={{ left: event.startSec * px + (drag?.dx ?? 0), width: Math.max(10, event.durationSec * px), top: row * 20 }}
      className={cn(
        'absolute h-4 cursor-grab touch-none overflow-hidden truncate rounded border border-amber-300/60 bg-amber-400/30 px-1 text-left text-[10px] leading-3',
        event.muted && 'opacity-30',
      )}
    >
      {TYPE_LABELS[event.type]}
    </button>
  );
}

export function SoundLane({ px }: { px: number }) {
  const plan = useMixStore((s) => s.plan);
  if (!plan?.sounds.length) return null;
  // Stack markers that would overlap on screen.
  const ends: number[] = [];
  const placed = plan.sounds.map((event) => {
    let row = ends.findIndex((end) => end <= event.startSec * px);
    if (row < 0) row = ends.length;
    ends[row] = event.startSec * px + Math.max(10, event.durationSec * px) + 2;
    return { event, row };
  });
  return (
    <div className="relative mt-1" style={{ height: ends.length * 20 }} role="group" aria-label="Added sounds on the timeline">
      {placed.map(({ event, row }) => (
        <Marker key={event.id} event={event} row={row} px={px} barSec={240 / plan.masterBpm} />
      ))}
    </div>
  );
}

export function SoundEvents() {
  const plan = useMixStore((s) => s.plan);
  const sounds = useMixStore((s) => s.sounds);
  const amount = useMixStore((s) => s.settings.soundAmount);
  const set = useMixStore((s) => s.setSoundEvent);
  const nudge = useNudge();
  if (!plan || !sounds.length || amount === 'off') return null;
  if (!plan.sounds.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {plan.mode === 'single'
          ? 'Sounds are added when there are at least two songs.'
          : 'None of your sounds fit this mix. Try another amount, or change a sound’s type.'}
      </p>
    );
  }
  return (
    <ul className="space-y-1" aria-label="Added sounds">
      {plan.sounds.map((e) => (
        <li key={e.id} data-testid="sound-event" className={cn('flex flex-wrap items-center gap-2 rounded-md border border-border p-2 text-xs', e.muted && 'opacity-50')}>
          <span className="w-12 tabular-nums">{formatTime(e.startSec)}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate">
              {TYPE_LABELS[e.type]} · {e.reason}
            </p>
          </div>
          <Select
            className="h-8 w-40 text-xs"
            label={`Sound used at ${formatTime(e.startSec)}`}
            value={e.soundId}
            onValueChange={(soundId) => set(e.id, { soundId })}
            options={sounds.filter((s) => s.analysis).map((s) => ({ value: s.id, label: s.name }))}
          />
          <label className="flex items-center gap-1">
            <span className="w-10 text-right tabular-nums">{e.gainDb > 0 ? `+${e.gainDb}` : e.gainDb} dB</span>
            <input type="range" min={-18} max={6} step={1} value={e.gainDb} aria-label={`Volume of ${e.name}`} onChange={(x) => set(e.id, { gainDb: Number(x.target.value) })} className="w-20 accent-violet-500" />
          </label>
          <Button variant="ghost" size="icon" aria-label={`Move ${e.name} one bar earlier`} onClick={() => nudge(e.id, -1)}>
            <ChevronLeft aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" aria-label={`Move ${e.name} one bar later`} onClick={() => nudge(e.id, 1)}>
            <ChevronRight aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" aria-pressed={e.muted} aria-label={`${e.muted ? 'Unmute' : 'Mute'} ${e.name} at ${formatTime(e.startSec)}`} onClick={() => set(e.id, { muted: !e.muted })}>
            {e.muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
          </Button>
        </li>
      ))}
    </ul>
  );
}
