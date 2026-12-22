'use client';

import { AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { Waveform } from '@/components/Waveform';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { formatTime } from '@/lib/utils';
import { type Track, useMixStore } from '@/store/useMixStore';

const STAGES = {
  decoding: 'Decoding…',
  onsets: 'Finding onsets…',
  tempo: 'Tracking tempo…',
  key: 'Detecting key…',
  energy: 'Measuring energy…',
};

function TrackCard({ track, maxRms }: { track: Track; maxRms: number }) {
  const removeTrack = useMixStore((s) => s.removeTrack);
  const retryTrack = useMixStore((s) => s.retryTrack);
  const a = track.analysis;
  const energy = a ? Math.round((a.rms / maxRms) * 100) : 0;

  return (
    <Card className="p-3" data-testid="track-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium" title={track.name}>
            {track.name}
          </h3>
          <p className="text-xs text-muted-foreground">{track.durationSec ? formatTime(track.durationSec) : '—'}</p>
        </div>
        <Button variant="ghost" size="icon" aria-label={`Remove ${track.name}`} onClick={() => removeTrack(track.id)}>
          <Trash2 aria-hidden />
        </Button>
      </div>

      {track.peaks ? (
        <Waveform peaks={track.peaks} label={`Waveform of ${track.name}`} className="my-2 h-12 w-full" />
      ) : (
        <div className="my-2 h-12 rounded bg-muted/40" />
      )}

      {a && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="secondary" data-testid="bpm">
              {Math.round(a.bpm * 10) / 10} BPM
            </Badge>
            {a.bpmEstimated && (
              <Badge variant="warning" title="No clear beat was found, so 120 BPM is assumed">
                estimated
              </Badge>
            )}
            <Badge data-testid="camelot" title={`Key confidence ${Math.round(a.key.confidence * 100)}%`}>
              {a.key.camelot}
            </Badge>
            <span className="text-muted-foreground">{a.key.name}</span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <span>Energy</span>
            <div role="meter" aria-label={`Energy of ${track.name}`} aria-valuenow={energy} aria-valuemin={0} aria-valuemax={100} className="h-1.5 flex-1 overflow-hidden rounded bg-muted">
              <div className="h-full bg-gradient-to-r from-violet-500 to-fuchsia-400" style={{ width: `${energy}%` }} />
            </div>
          </div>
        </>
      )}

      {(track.status === 'analyzing' || track.status === 'queued') && (
        <div aria-live="polite" className="text-xs text-muted-foreground">
          <div role="progressbar" aria-label={`Analyzing ${track.name}`} aria-valuenow={Math.round(track.progress * 100)} aria-valuemin={0} aria-valuemax={100} className="mb-1 h-1.5 overflow-hidden rounded bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${track.progress * 100}%` }} />
          </div>
          {track.stage ? STAGES[track.stage] : 'Waiting…'}
        </div>
      )}

      {track.status === 'error' && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-red-300">
          <AlertTriangle className="size-4" aria-hidden />
          <span className="flex-1">{track.error}</span>
          <Button variant="outline" size="sm" onClick={() => retryTrack(track.id)}>
            <RotateCcw aria-hidden /> Retry
          </Button>
        </div>
      )}
    </Card>
  );
}

export function TrackList() {
  const tracks = useMixStore((s) => s.tracks);
  const maxRms = Math.max(1e-9, ...tracks.map((t) => t.analysis?.rms ?? 0));
  return (
    <section aria-label="Tracks" className="space-y-3">
      <h2 className="text-lg font-semibold">Tracks ({tracks.length})</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tracks.map((t) => (
          <TrackCard key={t.id} track={t} maxRms={maxRms} />
        ))}
      </div>
    </section>
  );
}
