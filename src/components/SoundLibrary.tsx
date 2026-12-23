'use client';

import { Music2, Trash2, Upload } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select } from '@/components/ui/select';
import type { SoundType } from '@/lib/types';
import { ACCEPTED, useMixStore } from '@/store/useMixStore';

export const TYPE_LABELS: Record<SoundType, string> = {
  riser: 'Riser',
  impact: 'Impact',
  sweep: 'Sweep',
  loop: 'Loop',
  pad: 'Pad',
  shot: 'One-shot',
  horn: 'Horn',
  siren: 'Siren',
  scratch: 'Scratch',
  intro: 'Intro',
};

export function SoundLibrary() {
  const sounds = useMixStore((s) => s.sounds);
  const addSounds = useMixStore((s) => s.addSounds);
  const removeSound = useMixStore((s) => s.removeSound);
  const updateSound = useMixStore((s) => s.updateSound);
  const input = useRef<HTMLInputElement>(null);

  return (
    <Card
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        addSounds(Array.from(e.dataTransfer.files));
      }}
    >
      <CardHeader>
        <div>
          <CardTitle>Sounds ({sounds.length})</CardTitle>
          <p className="text-xs text-muted-foreground">
            Built-in sounds are ready to use. Sounds you add are saved in this browser only.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
          <Upload aria-hidden /> Add sounds
        </Button>
        <input
          ref={input}
          data-testid="sound-input"
          type="file"
          multiple
          hidden
          accept={`audio/*,${ACCEPTED.map((e) => `.${e}`).join(',')}`}
          onChange={(e) => {
            addSounds(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
      </CardHeader>
      {sounds.length > 0 && (
        <CardContent>
          <ul className="grid max-h-72 gap-2 overflow-y-auto md:grid-cols-2" aria-label="Sounds">
            {sounds.map((s) => (
              <li key={s.id} data-testid="sound" data-builtin={s.builtin || undefined} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2 text-xs">
                <Music2 className="size-4 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate" title={s.name}>
                    {s.name}
                  </p>
                  <p className="text-muted-foreground" aria-live="polite">
                    {s.analysis
                      ? [
                          `${s.analysis.durationSec.toFixed(1)} s`,
                          s.analysis.camelot,
                          s.analysis.loop && `${Math.round(s.analysis.loop.bpm)} BPM`,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : 'Listening…'}
                  </p>
                </div>
                {s.analysis && (
                  <Select
                    className="h-8 w-28 text-xs"
                    label={`Type of ${s.name}`}
                    value={s.typeOverride ?? s.analysis.type}
                    onValueChange={(v) => updateSound(s.id, { typeOverride: v as SoundType })}
                    options={Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label }))}
                  />
                )}
                <Button variant="ghost" size="icon" aria-label={`Delete sound ${s.name}`} onClick={() => removeSound(s.id)}>
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        </CardContent>
      )}
    </Card>
  );
}
