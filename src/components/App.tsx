'use client';

import { useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { Dropzone } from '@/components/Dropzone';
import { RenderPanel } from '@/components/RenderPanel';
import { SettingsPanel } from '@/components/SettingsPanel';
import { SoundLibrary } from '@/components/SoundLibrary';
import { Timeline } from '@/components/Timeline';
import { TrackList } from '@/components/TrackList';
import { audioSupport } from '@/lib/audio/context';
import { useMixStore } from '@/store/useMixStore';

export function App() {
  const hasTracks = useMixStore((s) => s.tracks.length > 0);
  const hasPlan = useMixStore((s) => s.plan !== null);
  const init = useMixStore((s) => s.init);
  const [unsupported, setUnsupported] = useState<string | null>(null);

  useEffect(() => {
    const support = audioSupport();
    if (support.ok) init();
    else setUnsupported(support.reason ?? 'Unsupported browser.');
  }, [init]);

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-10">
      <header className="text-center">
        <h1 className="bg-gradient-to-r from-violet-400 to-fuchsia-300 bg-clip-text text-4xl font-bold tracking-tight text-transparent sm:text-5xl">Mondo Mix AI</h1>
        <p className="mt-2 text-muted-foreground">Drop in your songs, get back one beat-matched, key-aware DJ mix. Nothing leaves your device.</p>
      </header>
      {unsupported ? (
        <p role="alert" className="rounded-lg border border-red-500/50 bg-red-500/10 p-4 text-center">
          {unsupported} Please use a current version of Chrome, Edge, Firefox or Safari.
        </p>
      ) : (
        <Dropzone compact={hasTracks} />
      )}
      {hasTracks && <TrackList />}
      {!unsupported && <SoundLibrary />}
      {hasTracks && <SettingsPanel />}
      {hasPlan && <Timeline />}
      {hasPlan && <RenderPanel />}
      <Toaster theme="dark" richColors closeButton position="bottom-right" />
    </main>
  );
}
