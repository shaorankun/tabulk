export function LoggedOut() {
  return (
    <div className="logged-out">
      <h1>Tabulk</h1>
      <p>Chưa kết nối tài khoản.</p>
      <a href="./popup.html" target="_blank" rel="noreferrer">
        Đăng nhập
      </a>
    </div>
  );
}