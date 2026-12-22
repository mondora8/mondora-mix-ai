'use client';

import { UploadCloud } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { ACCEPTED, MAX_TRACKS, useMixStore } from '@/store/useMixStore';

export function Dropzone({ compact }: { compact: boolean }) {
  const addFiles = useMixStore((s) => s.addFiles);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  // A file dropped beside the zone must not navigate away and lose the session.
  useEffect(() => {
    const block = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
    };
  }, []);

  return (
    <div>
      <button
        type="button"
        aria-label="Add audio files: drop them here or press Enter to browse"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          addFiles(Array.from(e.dataTransfer.files));
        }}
        className={cn(
          'flex w-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-border bg-card/50 px-6 text-center transition-colors hover:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          compact ? 'py-5' : 'py-16',
          over && 'border-primary bg-primary/10',
        )}
      >
        <UploadCloud className={cn('text-primary', compact ? 'size-6' : 'size-12')} aria-hidden />
        <span className={compact ? 'text-sm font-medium' : 'text-lg font-semibold'}>Drop songs here, or click to browse</span>
        <span className="text-xs text-muted-foreground">
          {ACCEPTED.join(', ').toUpperCase()} · up to {MAX_TRACKS} tracks · 200 MB each · at least 30 s
        </span>
      </button>
      <input
        ref={input}
        data-testid="file-input"
        type="file"
        multiple
        hidden
        accept={`audio/*,${ACCEPTED.map((e) => `.${e}`).join(',')}`}
        onChange={(e) => {
          addFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
    </div>
  );
}
