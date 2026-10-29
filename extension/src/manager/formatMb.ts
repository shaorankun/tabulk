/** Locale-independent so the dashboard's numbers never flip separator by locale. */
export function formatMb(mb: number): { value: string; unit: 'MB' | 'GB' } {
  const safe = Number.isFinite(mb) && mb > 0 ? mb : 0;
  if (safe < 1000) return { value: String(Math.round(safe)), unit: 'MB' };
  return { value: (safe / 1024).toFixed(1), unit: 'GB' };
}
