/**
 * The Tabulk mark: a group of tab rows, drawn as geometry.
 *
 * It replaces a letter "T" set in a system font, which was unreproducible (the generated PNGs
 * depended on Segoe UI being installed) and turned to four blurred pixels at 16px. Three bars
 * also say what the product does - a stack of tab rows in a group - where a "T" only said
 * "Tabulk". The same geometry is drawn by scripts/gen-icons.ps1 for 16/48/128, so the toolbar tile
 * and this mark are the same drawing; Logo.test.tsx pins both the numbers and the file paths.
 *
 * Ink on the safety-yellow tile is 10.82:1, where the old white-on-orange glyph was 3.58:1.
 */
export function LogoMark({ size = 20 }: { size?: number }) {
  return (
    <svg
      className="logo-mark"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      /* The wordmark sits next to this, so a label here would be announced twice. */
      aria-hidden="true"
      focusable="false"
    >
      <rect width="24" height="24" rx="5" fill="#f0c000" />
      <rect x="5" y="4.5" width="14" height="4.2" rx="2.1" fill="#1c1f1d" />
      <rect x="5" y="9.9" width="11" height="4.2" rx="2.1" fill="#1c1f1d" />
      <rect x="5" y="15.3" width="7" height="4.2" rx="2.1" fill="#1c1f1d" />
    </svg>
  );
}
