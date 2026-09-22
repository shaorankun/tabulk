import { useState } from 'react';
import type { UiToSw } from '../shared/protocol';

export function AuthForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function submit(mode: 'AUTH_LOGIN' | 'AUTH_REGISTER') {
    setError('');
    const res = (await chrome.runtime.sendMessage?.({
      type: mode,
      email,
      password,
    } as UiToSw)) as { ok: boolean; error?: string };
    if (!res.ok) setError(res.error ?? 'Lỗi');
  }

  return (
    <form
      className="auth-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit('AUTH_LOGIN');
      }}
    >
      <label>
        Email
        <input
          type="email"
          aria-label="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </label>
      <label>
        Mật khẩu
        <input
          type="password"
          aria-label="Mật khẩu"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </label>
      <div className="auth-actions">
        <button type="submit">Đăng nhập</button>
        <button type="button" onClick={() => void submit('AUTH_REGISTER')}>
          Đăng ký
        </button>
      </div>
      {error && <p className="auth-error">{error}</p>}
    </form>
  );
}