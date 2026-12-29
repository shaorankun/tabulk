import { useState } from 'react';
import type { UiToSw } from '../shared/protocol';
import { errorMessage } from '../shared/i18n/errors';
import { useI18n } from '../shared/i18n/I18nProvider';

export function AuthForm() {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function submit(mode: 'AUTH_LOGIN' | 'AUTH_REGISTER') {
    setError('');
    try {
      const res = (await chrome.runtime.sendMessage?.({
        type: mode,
        email,
        password,
      } as UiToSw)) as { ok: boolean; error?: string } | undefined;
      if (!res?.ok) {
        setError(res?.error ? errorMessage(res.error, t) : t('auth.genericError'));
      }
    } catch {
      setError(errorMessage('background-unavailable', t));
    }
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
        {t('auth.email')}
        <input
          type="email"
          aria-label={t('auth.email')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </label>
      <label>
        {t('auth.password')}
        <input
          type="password"
          aria-label={t('auth.password')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </label>
      <div className="auth-actions">
        <button type="submit" className="primary">{t('auth.login')}</button>
        <button type="button" onClick={() => void submit('AUTH_REGISTER')}>
          {t('auth.register')}
        </button>
      </div>
      {error && <p className="auth-error">{error}</p>}
    </form>
  );
}