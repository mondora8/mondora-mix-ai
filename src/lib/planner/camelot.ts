export function parseCamelot(code: string): { n: number; letter: 'A' | 'B' } {
  return { n: parseInt(code, 10), letter: code.endsWith('A') ? 'A' : 'B' };
}

export function camelotDistance(a: string, b: string): number {
  const x = parseCamelot(a);
  const y = parseCamelot(b);
  const d = Math.abs(x.n - y.n);
  return Math.min(d, 12 - d) + (x.letter === y.letter ? 0 : 1);
}

/** Same number (either letter), or neighbouring number with the same letter. */
export function isCompatible(a: string, b: string): boolean {
  const x = parseCamelot(a);
  const y = parseCamelot(b);
  const d = Math.min(Math.abs(x.n - y.n), 12 - Math.abs(x.n - y.n));
  return d === 0 || (d === 1 && x.letter === y.letter);
}
