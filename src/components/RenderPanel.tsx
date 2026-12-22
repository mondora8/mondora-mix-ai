'use client';

import { AlertTriangle, Download, Loader2, Sparkles } from 'lucide-react';
import { useRef, useState } from 'react';
import { Waveform } from '@/components/Waveform';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { formatTime } from '@/lib/utils';
import { planSignature, useMixStore } from '@/store/useMixStore';

function Player() {
  const result = useMixStore((s) => s.result)!;
  const audio = useRef<HTMLAudioElement>(null);
  const [time, setTime] = useState(0);
  const seek = (t: number) => {
    if (!audio.current) return;
    audio.current.currentTime = t;
    setTime(t);
  };
  return (
    <div className="space-y-2">
      <div
        className="cursor-pointer"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          seek(((e.clientX - box.left) / box.width) * result.durationSec);
        }}
      >
        <Waveform peaks={result.peaks} progress={time / result.durationSec} label="Waveform of the finished mix" className="h-24 w-full" />
      </div>
      <input
        type="range"
        aria-label="Seek within the mix"
        aria-valuetext={`${formatTime(time)} of ${formatTime(result.durationSec)}`}
        min={0}
        max={result.durationSec}
        step={1}
        value={time}
        onChange={(e) => seek(Number(e.target.value))}
        className="w-full accent-violet-500"
      />
      <audio ref={audio} controls src={result.url} className="w-full" aria-label="Mix preview" onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} />
    </div>
  );
}

export function RenderPanel() {
  const plan = useMixStore((s) => s.plan);
  const stage = useMixStore((s) => s.renderStage);
  const error = useMixStore((s) => s.renderError);
  const result = useMixStore((s) => s.result);
  const format = useMixStore((s) => s.settings.format);
  const busy = useMixStore((s) => s.tracks.some((t) => t.status === 'analyzing' || t.status === 'queued'));
  const render = useMixStore((s) => s.render);
  const download = useMixStore((s) => s.download);
  const [confirmLong, setConfirmLong] = useState(false);

  const stale = result !== null && result.signature !== planSignature(plan);
  const start = () => (plan && plan.totalDurationSec > 3600 ? setConfirmLong(true) : void render());

  return (
    <Card>
      <CardContent className="space-y-4 pt-4">
        <div className="flex flex-col items-center gap-2">
          <Button size="lg" onClick={start} disabled={!plan || busy || stage !== null || !plan.tracks.length}>
            {stage ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Sparkles aria-hidden />}
            {plan?.mode === 'single' ? 'Render track' : 'Render mix'}
          </Button>
          {busy && <p className="text-xs text-muted-foreground">Waiting for analysis to finish…</p>}
          {stage && (
            <div className="w-full max-w-md text-center" aria-live="polite">
              <div role="progressbar" aria-label="Rendering" className="h-2 overflow-hidden rounded bg-muted">
                <div className="indeterminate h-full w-1/3 rounded bg-primary" />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{stage}…</p>
            </div>
          )}
          {error && (
            <p role="alert" className="flex items-center gap-2 text-sm text-red-300">
              <AlertTriangle className="size-4" aria-hidden />
              {error}
            </p>
          )}
        </div>

        {result && (
          <div className="space-y-4 border-t border-border pt-4" data-testid="result">
            {stale && <p className="text-sm text-amber-300">The plan has changed since this render. Render again to hear the changes.</p>}
            <Player key={result.url} />
            <dl className="grid gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">Duration</dt>
                <dd data-testid="result-duration">{formatTime(result.durationSec)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Tracks</dt>
                <dd>{result.trackCount}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Master BPM</dt>
                <dd>{Math.round(result.masterBpm * 10) / 10}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Key journey</dt>
                <dd data-testid="key-journey">{result.keyJourney.join(' → ')}</dd>
              </div>
            </dl>
            <Button onClick={() => void download()} disabled={stage !== null}>
              <Download aria-hidden /> Download {format.toUpperCase()}
            </Button>
          </div>
        )}
      </CardContent>
      <Dialog open={confirmLong} onOpenChange={setConfirmLong} title="This is a long mix" description="More than 60 minutes of audio needs well over 1 GB of memory and may fail on phones or older computers. A duration cap in Settings avoids this.">
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmLong(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              setConfirmLong(false);
              void render();
            }}
          >
            Render anyway
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}
