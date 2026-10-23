/** The backend refuses a larger body with 413; the manager refuses the file first (IE9). */
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

export function slug(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return cleaned || 'session';
}

export function exportFilename(name: string, at = new Date()): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, '0');
  const d = String(at.getDate()).padStart(2, '0');
  return `${slug(name)}-${y}-${m}-${d}.json`;
}
