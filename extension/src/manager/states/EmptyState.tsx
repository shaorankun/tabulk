import { send } from '../service';

export function EmptyState({ onCreated }: { onCreated?: (id: string) => void }) {
  return (
    <div className="empty-state">
      <h2>Chưa có session</h2>
      <p>Tạo session mới để bắt đầu lưu tabs của bạn.</p>
      <button
        type="button"
        onClick={() => {
          void send({ type: 'SESSION_CREATE', name: 'Session mới' }).then((res) => {
            if (res.ok && res.data) onCreated?.((res.data as { id: string }).id);
          });
        }}
      >
        + Tạo session
      </button>
    </div>
  );
}