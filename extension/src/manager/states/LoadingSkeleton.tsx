export function LoadingSkeleton() {
  return (
    <div className="loading-skeleton" role="status" aria-label="Đang tải">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="skeleton-row" />
      ))}
    </div>
  );
}