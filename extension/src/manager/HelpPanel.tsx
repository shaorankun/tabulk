export function HelpPanel() {
  return (
    <div className="help-panel" role="region" aria-label="Hướng dẫn sử dụng">
      <h2>Hướng dẫn nhanh</h2>
      <dl>
        <dt>Sync now</dt>
        <dd>
          Chụp tất cả tab đang mở của window vào session đang bind. Dấu chấm xanh cạnh tab
          nghĩa là tab đang mở; chấm mờ là tab đã đóng nhưng vẫn được lưu.
        </dd>
        <dt>Capture mode: Auto / Manual</dt>
        <dd>
          <b>Auto</b> — tự chụp theo chu kỳ snapshot (đặt trong Cài đặt). <b>Manual</b> —
          chỉ chụp khi bạn bấm Sync now. Để tiết kiệm RAM, nên dùng Manual.
        </dd>
        <dt>Restore style: Native / Flat</dt>
        <dd>
          <b>Native</b> — khi restore, tab được mở gom đúng vào group như lúc lưu.
          <b>Flat</b> — mở trần, không gom group.
        </dd>
        <dt>Grace period 120 giây</dt>
        <dd>
          Tab vừa đóng <em>chưa bị xóa ngay</em>. Trong 120 giây đầu, tab vẫn thuộc về session
          và nút restore còn hoạt động — đề phòng bạn đóng nhầm. Qua 120 giây, tab bị dọn khỏi
          session. Bấm <b>Đóng &amp; giữ</b> để "giữ" một tab vĩnh viễn, không bị dọn.
        </dd>
        <dt>Giữ tab (Keep)</dt>
        <dd>
          Bấm biểu tượng bookmark để giữ tab khi đóng — tab vẫn nằm trong session, không bị
          cleanup dọn đi dù đã đóng lâu.
        </dd>
        <dt>Bind window ↔ session</dt>
        <dd>
          Mỗi cửa sổ Chrome gắn với 1 session. "Sync now" luôn chụp vào session đang bind.
          Đổi bind (biểu tượng nối) để chuyển cửa sổ sang session khác.
        </dd>
      </dl>
    </div>
  );
}