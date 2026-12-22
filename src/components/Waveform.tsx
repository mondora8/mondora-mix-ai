'use client';

import { useEffect, useRef } from 'react';

/** Peak bars on a canvas; the part before `progress` is highlighted. */
export function Waveform({ peaks, progress = 1, className, label }: { peaks: number[]; progress?: number; className?: string; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = canvas.clientWidth * ratio;
      const height = canvas.clientHeight * ratio;
      const g = canvas.getContext('2d');
      if (!g || !width || !height) return;
      canvas.width = width;
      canvas.height = height;
      const max = Math.max(1e-6, ...peaks);
      const step = Math.max(1, Math.round(3 * ratio));
      for (let x = 0; x < width; x += step) {
        const a = Math.floor((x / width) * peaks.length);
        const b = Math.max(a + 1, Math.floor(((x + step) / width) * peaks.length));
        let v = 0;
        for (let i = a; i < b && i < peaks.length; i++) v = Math.max(v, peaks[i]);
        const h = Math.max(1, (v / max) * height);
        g.fillStyle = x / width < progress ? '#a78bfa' : '#52525b';
        g.fillRect(x, (height - h) / 2, Math.max(1, step - ratio), h);
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [peaks, progress]);

  return <canvas ref={ref} role="img" aria-label={label} className={className} />;
}
