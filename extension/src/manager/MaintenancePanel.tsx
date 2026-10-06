import type { MaintenanceReport } from '../shared/engine/maintenance';
import { useI18n } from '../shared/i18n/I18nProvider';
import { send } from './service';

/** YYYY-MM-DD in UTC, so the rendered date never depends on the machine's locale. */
function isoDate(iso?: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().slice(0, 10);
}

/**
 * The duplicate/stale review body — title and close belong to Modal. Every action is a
 * TAB_DELETE, the same message TabRow already sends one at a time, so the background does
 * not learn a new message type just because the ids arrive here in bulk.
 */
export function MaintenancePanel({
  report,
  onRefresh,
}: {
  report: MaintenanceReport;
  onRefresh: () => void;
}) {
  const { t } = useI18n();

  const removeIds = (ids: string[]) => {
    if (!ids.length) return;
    void Promise.all(ids.map((id) => send({ type: 'TAB_DELETE', id }))).then(onRefresh);
  };

  const duplicateIds = report.duplicates.flatMap((c) => c.duplicates.map((d) => d.id));
  const staleIds = report.staleTabs.map((s) => s.id);

  return (
    <div className="maintenance-panel">
      <section className="maintenance-section">
        <div className="maintenance-section-head">
          <h3 className="maintenance-section-title">{t('maintenance.duplicates')}</h3>
          {duplicateIds.length > 0 && (
            <>
              <span className="maintenance-count">
                {t('maintenance.duplicatesCount', { count: duplicateIds.length })}
              </span>
              <button type="button" onClick={() => removeIds(duplicateIds)}>
                {t('maintenance.removeAll')}
              </button>
            </>
          )}
        </div>
        {report.duplicates.length === 0 ? (
          <p className="maintenance-empty">{t('maintenance.noDuplicates')}</p>
        ) : (
          report.duplicates.map((cluster) => (
            <div key={cluster.normalisedUrl} className="maintenance-cluster">
              <div className="maintenance-cluster-url">{cluster.normalisedUrl}</div>
              <div className="maintenance-tab maintenance-tab--keep">
                <span className="maintenance-tab-title">{cluster.keep.title}</span>
                <span className="maintenance-badge">{t('maintenance.keep')}</span>
              </div>
              {cluster.duplicates.map((d) => (
                <div key={d.id} className="maintenance-tab maintenance-tab--dup">
                  <span className="maintenance-tab-title">{d.title}</span>
                </div>
              ))}
              <button
                type="button"
                onClick={() => removeIds(cluster.duplicates.map((d) => d.id))}
              >
                {t('maintenance.removeDuplicates', { count: cluster.duplicates.length })}
              </button>
            </div>
          ))
        )}
      </section>
      <section className="maintenance-section">
        <div className="maintenance-section-head">
          <h3 className="maintenance-section-title">{t('maintenance.stale')}</h3>
          {staleIds.length > 0 && (
            <>
              <span className="maintenance-count">
                {t('maintenance.staleCount', { count: staleIds.length })}
              </span>
              <button type="button" onClick={() => removeIds(staleIds)}>
                {t('maintenance.archiveAll')}
              </button>
            </>
          )}
        </div>
        {report.staleTabs.length === 0 ? (
          <p className="maintenance-empty">{t('maintenance.noStale')}</p>
        ) : (
          report.staleTabs.map((tab) => {
            const date = isoDate(tab.lastAccessedAt);
            return (
              <div key={tab.id} className="maintenance-tab maintenance-tab--stale">
                <span className="maintenance-tab-title">{tab.title}</span>
                {date && (
                  <span className="maintenance-tab-date">
                    {t('maintenance.lastAccessed', { date })}
                  </span>
                )}
                <button type="button" onClick={() => removeIds([tab.id])}>
                  {t('maintenance.archive')}
                </button>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
