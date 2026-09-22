export function EmptyState() {
  return (
    <div className="empty-state">
      <h2>Chưa có session</h2>
      <p>Tạo session mới để bắt đầu lưu tabs của bạn.</p>
      <button type="button" onClick={() => void chrome.runtime.sendMessage?.({ type: 'SESSION_CREATE', name: 'Session mới' } as any)}>
        + Tạo session
      </button>
    </div>
  );
}