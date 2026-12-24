export function LogoMark({ size = 20 }: { size?: number }) {
  return (
    <svg
      className="logo-mark"
      width={size}
      height={size}
      viewBox="0 0 24 24"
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
