import { useEffect, useState } from 'react';
import type { UiToSw } from '../shared/protocol';
import { errorMessage } from '../shared/i18n/errors';
import { useI18n } from '../shared/i18n/I18nProvider';

export function AuthForm({ onUseLocal }: { onUseLocal?: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [waking, setWaking] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!pending) {
      setWaking(false);
      setElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    let tick: ReturnType<typeof setInterval> | undefined;
    const delay = setTimeout(() => {
      setWaking(true);
      setElapsedSec(Math.max(1, Math.floor((Date.now() - startedAt) / 1000)));
      tick = setInterval(() => {
        setElapsedSec(Math.max(1, Math.floor((Date.now() - startedAt) / 1000)));
      }, 1000);
    }, 2500);
    return () => {
      clearTimeout(delay);
      if (tick) clearInterval(tick);
    };
  }, [pending]);

  async function submit(mode: 'AUTH_LOGIN' | 'AUTH_REGISTER') {
    setError('');
    setPending(true);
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
    } finally {
      setPending(false);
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
        <button type="submit" className="primary" disabled={pending}>
          {t('auth.login')}
        </button>
        <button type="button" disabled={pending} onClick={() => void submit('AUTH_REGISTER')}>
          {t('auth.register')}
        </button>
      </div>
      {waking && (
        <p className="auth-waking" role="status">
          {t('auth.wakingNotice', { seconds: elapsedSec })}
        </p>
      )}
      {error && <p className="auth-error">{error}</p>}
      {onUseLocal && (
        <div className="auth-local-box">
          <button type="button" onClick={onUseLocal}>
            {t('auth.useLocal')}
          </button>
          <p className="auth-local-hint">{t('auth.localHint')}</p>
        </div>
      )}
    </form>
  );
}