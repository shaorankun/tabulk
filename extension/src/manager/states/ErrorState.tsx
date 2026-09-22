export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="error-state" role="alert">
      <p>Lỗi: {message}</p>
      <button type="button" onClick={onRetry}>
        Thử lại
      </button>
    </div>
  );
}