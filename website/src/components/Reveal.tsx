import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

interface RevealProps {
  children: ReactNode;
  delayMs?: number;
  className?: string;
  as?: 'div' | 'section' | 'article';
  style?: CSSProperties;
}

function shouldShowImmediately(): boolean {
  if (typeof window === 'undefined') return true;
  if (typeof IntersectionObserver === 'undefined') return true;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function Reveal({
  children,
  delayMs = 0,
  className = '',
  as = 'div',
  style,
}: RevealProps) {
  const [visible, setVisible] = useState<boolean>(shouldShowImmediately);
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (visible) return;
    const node = ref.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px -36px 0px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  const mergedStyle: CSSProperties =
    delayMs > 0
      ? ({ ...style, '--reveal-delay': `${delayMs}ms` } as CSSProperties)
      : (style ?? {});
  const classes = `reveal${visible ? ' is-visible' : ''}${className ? ` ${className}` : ''}`;

  if (as === 'section') {
    return (
      <section ref={ref} className={classes} style={mergedStyle}>
        {children}
      </section>
    );
  }
  if (as === 'article') {
    return (
      <article ref={ref} className={classes} style={mergedStyle}>
        {children}
      </article>
    );
  }
  return (
    <div ref={ref as React.RefObject<HTMLDivElement>} className={classes} style={mergedStyle}>
      {children}
    </div>
  );
}
