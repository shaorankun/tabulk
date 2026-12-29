import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';

interface LazySectionProps {
  id?: string;
  minHeight: number;
  rootMargin?: string;
  children: ReactNode;
}

function shouldLoadImmediately(id?: string): boolean {
  if (typeof window === 'undefined') return true;
  if (typeof IntersectionObserver === 'undefined') return true;
  return Boolean(id && window.location.hash === `#${id}`);
}

function SectionSkeleton({ minHeight }: { minHeight: number }) {
  return (
    <div className="section-skeleton" style={{ minHeight }} aria-hidden="true">
      <div className="skeleton-label" />
      <div className="skeleton-body">
        <div className="skeleton-heading" />
        <div className="skeleton-frame" />
      </div>
    </div>
  );
}

export function LazySection({
  id,
  minHeight,
  rootMargin = '240px 0px',
  children,
}: LazySectionProps) {
  const [shouldLoad, setShouldLoad] = useState<boolean>(() => shouldLoadImmediately(id));
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (shouldLoad) return;

    const onHashChange = () => {
      if (id && window.location.hash === `#${id}`) {
        setShouldLoad(true);
      }
    };
    window.addEventListener('hashchange', onHashChange);

    const node = ref.current;
    if (!node) {
      return () => window.removeEventListener('hashchange', onHashChange);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin },
    );

    observer.observe(node);
    return () => {
      observer.disconnect();
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [id, rootMargin, shouldLoad]);

  return (
    <div
      id={id}
      ref={ref}
      className="lazy-section"
      style={{ minHeight: shouldLoad ? undefined : minHeight }}
    >
      {shouldLoad ? (
        <Suspense fallback={<SectionSkeleton minHeight={minHeight} />}>
          {children}
        </Suspense>
      ) : (
        <SectionSkeleton minHeight={minHeight} />
      )}
    </div>
  );
}
