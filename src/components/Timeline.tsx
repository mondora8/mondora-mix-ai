'use client';

import { DndContext, type DragEndEvent, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlertTriangle, Braces, GripVertical, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { SoundEvents, SoundLane } from '@/components/SoundEvents';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import type { PlanTrack } from '@/lib/types';
import { cn, formatTime } from '@/lib/utils';
import { useMixStore } from '@/store/useMixStore';

const COLORS = ['bg-violet-600/50', 'bg-sky-600/50', 'bg-emerald-600/50', 'bg-rose-600/50', 'bg-amber-600/50'];
const BEATS = [4, 8, 12, 16, 20, 24, 28, 32];

function Block({ track, width, overlap, index, color }: { track: PlanTrack; width: number; overlap: number; index: number; color: string }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: track.trackId });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      data-testid="timeline-block"
      aria-label={`Position ${index + 1}: ${track.name}, ${formatTime(track.durationSec)}. Press space, then arrow keys, to reorder.`}
      style={{ width, marginLeft: -overlap, marginTop: index % 2 ? 44 : 0, transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'h-16 shrink-0 cursor-grab touch-none select-none overflow-hidden rounded-md border border-white/20 px-2 py-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:!transition-none',
        color,
        isDragging && 'z-10 cursor-grabbing opacity-80',
      )}
    >
      <div className="flex items-center gap-1 font-medium">
        <GripVertical className="size-3 shrink-0" aria-hidden />
        <span className="truncate">{track.name}</span>
      </div>
      <div className="truncate text-white/80">
        {track.camelot} · {Math.round(track.bpm)} BPM · {formatTime(track.durationSec)}
        {track.stretch === 'wsola' && ' · stretched'}
      </div>
    </div>
  );
}

function PlanEditor({ open, onClose }: { open: boolean; onClose: () => void }) {
  const plan = useMixStore((s) => s.plan);
  const apply = useMixStore((s) => s.applyPlanEdit);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setDraft(null);
    setError(null);
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()} title="Mix plan (JSON)" description="Edit the track order, masterBpm, or a transition's beats and bassSwap, then apply. Other values are recalculated.">
      <textarea
        aria-label="Mix plan JSON"
        spellCheck={false}
        value={draft ?? JSON.stringify(plan, null, 2)}
        onChange={(e) => setDraft(e.target.value)}
        className="h-80 w-full rounded-md border border-input bg-background p-3 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-300">
          {error}
        </p>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button
          onClick={() => {
            const problem = draft === null ? null : apply(draft);
            if (problem) setError(problem);
            else close();
          }}
        >
          Apply
        </Button>
      </div>
    </Dialog>
  );
}

export function Timeline() {
  const plan = useMixStore((s) => s.plan);
  const manual = useMixStore((s) => s.manualOrder !== null);
  const reorder = useMixStore((s) => s.reorder);
  const autoOrder = useMixStore((s) => s.autoOrder);
  const setTransition = useMixStore((s) => s.setTransition);
  const [editing, setEditing] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  if (!plan) return null;

  const ids = plan.tracks.map((t) => t.trackId);
  const shortest = Math.min(...plan.tracks.map((t) => t.durationSec));
  const px = Math.max(1000 / plan.totalDurationSec, 130 / shortest);
  const width = plan.totalDurationSec * px;
  const colorOf = (id: string) => COLORS[Number(id.slice(1)) % COLORS.length];

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    reorder(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Mix plan</CardTitle>
          <p className="text-xs text-muted-foreground" data-testid="plan-summary">
            {plan.mode === 'single' ? 'Single track: trim and normalise' : `${plan.masterBpm} BPM · ${formatTime(plan.totalDurationSec)} · ${manual ? 'manual order' : 'auto order'}`}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={autoOrder} disabled={!manual}>
            <Wand2 aria-hidden /> Auto order
          </Button>
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Braces aria-hidden /> Edit JSON
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {plan.warnings.length > 0 && (
          <ul className="space-y-1" aria-label="Plan warnings">
            {plan.warnings.map((w) => (
              <li key={w} className="flex items-start gap-2 text-sm text-amber-300">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                {w}
              </li>
            ))}
          </ul>
        )}

        <div className="overflow-x-auto pb-2" tabIndex={0} role="group" aria-label="Mix timeline">
          <div className="relative" style={{ width: Math.max(width, 1) }}>
            {plan.transitions.map((t) => (
              <div
                key={`${t.fromId}-${t.toId}`}
                data-testid="crossfade-region"
                title={`${t.beats}-beat crossfade`}
                className="pointer-events-none absolute inset-y-0 border-x border-dashed border-fuchsia-300/70 bg-fuchsia-400/20"
                style={{ left: t.startSec * px, width: t.durationSec * px }}
              />
            ))}
            <DndContext id="timeline" sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={ids} strategy={horizontalListSortingStrategy}>
                <div className="flex items-start" style={{ height: 108 }}>
                  {plan.tracks.map((t, i) => (
                    <Block
                      key={t.trackId}
                      track={t}
                      index={i}
                      width={t.durationSec * px}
                      overlap={i ? plan.transitions[i - 1].durationSec * px : 0}
                      color={colorOf(t.trackId)}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
            <SoundLane px={px} />
          </div>
        </div>

        {plan.transitions.length > 0 && (
          <ul className="grid gap-2 md:grid-cols-2" aria-label="Transitions">
            {plan.transitions.map((t, i) => {
              const from = plan.tracks[i];
              const to = plan.tracks[i + 1];
              return (
                <li key={`${t.fromId}-${t.toId}`} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="truncate">
                      {from.name} → {to.name}
                    </p>
                    <p className="text-muted-foreground">
                      at {formatTime(t.startSec)} · {from.camelot} → {to.camelot}
                    </p>
                  </div>
                  <Badge variant={t.compatible ? 'outline' : 'warning'}>{t.compatible ? 'harmonic' : 'key clash'}</Badge>
                  <label className="flex items-center gap-1">
                    <input type="checkbox" className="accent-violet-500" checked={t.bassSwap} onChange={(e) => setTransition(t.fromId, t.toId, { bassSwap: e.target.checked })} />
                    Bass swap
                  </label>
                  <Select
                    className="h-8 w-28 text-xs"
                    label={`Crossfade length from ${from.name} to ${to.name}`}
                    value={String(t.beats)}
                    onValueChange={(v) => setTransition(t.fromId, t.toId, { beats: Number(v) })}
                    options={BEATS.map((b) => ({ value: String(b), label: `${b} beats` }))}
                  />
                </li>
              );
            })}
          </ul>
        )}
        <SoundEvents />
      </CardContent>
      <PlanEditor open={editing} onClose={() => setEditing(false)} />
    </Card>
  );
}
