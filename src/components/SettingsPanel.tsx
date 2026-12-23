'use client';

import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select } from '@/components/ui/select';
import type { OutputFormat, SectionBars, SoundAmount } from '@/lib/types';
import { useMixStore } from '@/store/useMixStore';

const inputClass =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Number input that commits a clamped value on blur/Enter; empty means "auto". */
function OptionalNumber({ id, value, min, max, placeholder, onCommit }: { id: string; value: number | null; min: number; max: number; placeholder: string; onCommit: (v: number | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    onCommit(draft.trim() === '' || !Number.isFinite(n) ? null : Math.max(min, Math.min(max, n)));
    setDraft(null);
  };
  return (
    <input
      id={id}
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      placeholder={placeholder}
      value={draft ?? value ?? ''}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
      className={inputClass}
    />
  );
}

export function SettingsPanel() {
  const settings = useMixStore((s) => s.settings);
  const update = useMixStore((s) => s.updateSettings);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1">
          <label htmlFor="bpm" className="text-xs font-medium">
            Master BPM
          </label>
          <OptionalNumber id="bpm" value={settings.masterBpm} min={70} max={180} placeholder="Auto" onCommit={(masterBpm) => update({ masterBpm })} />
        </div>
        <div className="space-y-1">
          <label htmlFor="fade" className="text-xs font-medium">
            Crossfade: {settings.crossfadeBeats} beats
          </label>
          <input
            id="fade"
            type="range"
            min={4}
            max={32}
            step={4}
            value={settings.crossfadeBeats}
            onChange={(e) => update({ crossfadeBeats: Number(e.target.value) })}
            className="h-9 w-full accent-violet-500"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="section" className="text-xs font-medium">
            Section length
          </label>
          <Select
            id="section"
            label="Section length"
            value={String(settings.sectionBars)}
            onValueChange={(v) => update({ sectionBars: Number(v) as SectionBars })}
            options={[16, 32, 64].map((n) => ({ value: String(n), label: `${n} bars` }))}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="format" className="text-xs font-medium">
            Output format
          </label>
          <Select
            id="format"
            label="Output format"
            value={settings.format}
            onValueChange={(v) => update({ format: v as OutputFormat })}
            options={[
              { value: 'wav', label: 'WAV (16-bit)' },
              { value: 'mp3', label: 'MP3 (320 kbps)' },
            ]}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="cap" className="text-xs font-medium">
            Max length (minutes)
          </label>
          <OptionalNumber id="cap" value={settings.maxMinutes} min={1} max={180} placeholder="No limit" onCommit={(maxMinutes) => update({ maxMinutes })} />
        </div>
        <div className="space-y-1">
          <label htmlFor="amount" className="text-xs font-medium">
            Added sounds
          </label>
          <Select
            id="amount"
            label="Added sounds"
            value={settings.soundAmount}
            onValueChange={(v) => update({ soundAmount: v as SoundAmount })}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'subtle', label: 'Subtle' },
              { value: 'medium', label: 'Medium' },
              { value: 'busy', label: 'Busy' },
            ]}
          />
        </div>
      </CardContent>
    </Card>
  );
}
