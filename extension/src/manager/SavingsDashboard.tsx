import { useCallback, useEffect, useRef, useState } from 'react';
import type { SavingsSummary } from '../shared/types';
import { useI18n } from '../shared/i18n/I18nProvider';
import { send } from './service';
import { SavingsChart } from './SavingsChart';
import { formatMb } from './formatMb';
import { LoadingSkeleton } from './states/LoadingSkeleton';
import { ErrorState } from './states/ErrorState';

const RANGES = [7, 30, 90] as const;

function Total({ mb }: { mb: number }) {
  const { value, unit } = formatMb(mb);
  return (
    <span className="savings-figure">
      {value} <span className="savings-unit">{unit}</span>
    </span>
  );
}

export function SavingsDashboard({ onLeave }: { onLeave?: () => void }) {
  const { t } = useI18n();
  const [data, setData] = useState<SavingsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [days, setDays] = useState<number>(30);
  const requestKey = useRef(0);

  const load = useCallback(
    async (range: number) => {
      const key = ++requestKey.current;
      setLoading(true);
      setError('');
      try {
        await send({ type: 'FLUSH_SAVINGS' });
        const res = await send({
          type: 'GET_SAVINGS',
          days: range,
          tzOffsetMinutes: -new Date().getTimezoneOffset(),
        });
        if (key !== requestKey.current) return;
        if (!res.ok) {
          setError(res.error);
          return;
        }
        if (!res.data) {
          setError('savings-load-failed');
          return;
        }
        setData(res.data as SavingsSummary);
      } catch {
        if (key === requestKey.current) setError('savings-load-failed');
      } finally {
        if (key === requestKey.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(days);
  }, [days, load]);

  const empty = !!data && data.totalMb === 0 && data.firstEventAt === null;

  return (
    <section className="savings-view" aria-label={t('savings.title')}>
      <p className="savings-eyebrow">{t('savings.estimate')}</p>
      <div className="savings-hero">
        <div>
          <p className="savings-total">
            <Total mb={data?.totalMb ?? 0} />
          </p>
          <p className="savings-total-label">{t('savings.totalLabel')}</p>
          {data?.firstEventAt ? (
            <p className="savings-since">
              {t('savings.since', { date: data.firstEventAt.slice(0, 10) })}
            </p>
          ) : null}
        </div>
        <div className="savings-today">
          <span>{t('savings.today')}</span>
          <b>
            +<Total mb={data?.todayMb ?? 0} />
          </b>
        </div>
      </div>

      <div className="savings-ranges" role="group" aria-label={t('savings.title')}>
        {RANGES.map((range) => (
          <button
            key={range}
            type="button"
            className="savings-range"
            aria-pressed={days === range}
            onClick={() => setDays(range)}
          >
            {t(range === 7 ? 'savings.range7' : range === 30 ? 'savings.range30' : 'savings.range90')}
          </button>
        ))}
      </div>

      {loading && !data ? <LoadingSkeleton /> : null}
      {error ? <ErrorState code={error} onRetry={() => void load(days)} /> : null}
      {!error && empty ? (
        <div className="savings-empty">
          <h2>{t('savings.emptyTitle')}</h2>
          <p>{t('savings.emptyBody')}</p>
          {onLeave ? (
            <button type="button" className="primary" onClick={onLeave}>
              {t('savings.emptyAction')}
            </button>
          ) : null}
        </div>
      ) : null}
      {!error && data && !empty ? (
        <>
          <SavingsChart
            daily={data.daily}
            label={(row) => t('savings.barLabel', { date: row.date, mb: Math.round(row.savedMb) })}
          />
          <div className="savings-legend">
            <span>
              <i className="savings-key savings-key-closed" /> {t('savings.legendClosed')}
            </span>
            <span>
              <i className="savings-key savings-key-suspended" /> {t('savings.legendSuspended')}
            </span>
          </div>
          <div className="savings-cards">
            <section className="savings-card">
              <h2>{t('savings.topDomains')}</h2>
              {data.topDomains.length === 0 ? <p>{t('savings.emptyBody')}</p> : null}
              <ul className="savings-domains">
                {data.topDomains.map((d) => {
                  const { value, unit } = formatMb(d.savedMb);
                  const width = Math.max(
                    4,
                    Math.round((d.savedMb / (data.topDomains[0]?.savedMb || 1)) * 100),
                  );
                  return (
                    <li key={d.domain} className="savings-domain">
                      <span className="savings-domain-name">{d.domain}</span>
                      <span className="savings-domain-bar-wrap">
                        <span className="savings-domain-bar" style={{ width: `${width}%` }} />
                      </span>
                      <span className="savings-domain-value">
                        {value} {unit}
                      </span>
                      <span className="savings-domain-tabs">
                        {t('savings.tabsCount', { count: d.tabs })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
            <section className="savings-card savings-method">
              <h2>{t('savings.methodTitle')}</h2>
              <p>{t('savings.methodBody')}</p>
            </section>
          </div>
        </>
      ) : null}
    </section>
  );
}
