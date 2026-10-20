import type { MaintenanceReport } from '../shared/engine/maintenance';
import type { SwResponse } from '../shared/protocol';
import { useI18n } from '../shared/i18n/I18nProvider';
import { errorMessage } from '../shared/i18n/errors';
import { showClientUndoToast } from '../shared/clientUndoToast';
import { toast } from '../shared/toast';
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
  sessionId,
  onRefresh,
}: {
  report: MaintenanceReport;
  sessionId: string;
  onRefresh: () => void;
}) {
  const { t } = useI18n();

  const removeIds = (ids: string[]) => {
    if (!ids.length) return;
    // The deletes go one at a time: borrowOperationId (D4) reads the newest log row, so two
    // deletes in flight can each observe the other's row and hand back the same (or a wrong)
    // operationId, making the aggregated Undo restore fewer tabs than it claims. Serialising
    // keeps the newest row the one just performed - the premise D4 was written against.
    void (async () => {
      const responses: SwResponse[] = [];
      for (const id of ids) {
        try {
          responses.push(await send({ type: 'TAB_DELETE', id }));
        } catch (e) {
          // A rejected send (dead SW / lastError) is a failed delete, exactly like { ok: false }.
          responses.push({ ok: false, error: e instanceof Error ? e.message : String(e) });
        }
      }
      const failed = responses.filter((res) => !res.ok);
      const done = responses.length - failed.length;
      const operationIds = responses
        .filter((res): res is { ok: true; data?: { operationId?: string } } => res.ok)
        .map((res) => res.data?.operationId)
        .filter((id): id is string => Boolean(id));
      // Undo every id whose delete succeeded; absent when nothing succeeded, so an all-failed
      // bulk shows the error alone rather than a dead Undo button.
      const undoAction = operationIds.length
        ? {
            label: t('history.undo'),
            onClick: () => {
              for (const id of operationIds) {
                void send({ type: 'OPERATION_UNDO', id })
                  .then((res) => {
                    if (!res.ok) toast(errorMessage(res.error, t), 'error');
                  })
                  .catch((e) => {
                    toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
                  });
              }
            },
          }
        : undefined;
      if (failed.length) {
        toast(t('undo.toast.bulkPartial', { done, total: ids.length }), {
          kind: 'error',
          action: undoAction,
          duration: 5000,
        });
      } else if (done) {
        toast(t('undo.toast.bulkDeleted', { count: done }), {
          action: undoAction,
          duration: 5000,
        });
      }
      onRefresh();
    })();
  };

  // W18: "Archive" moves the tab into the session window's Archived group; it never deletes
  // the row. Rows with no live copy have nothing to move, so the button is disabled for them.
  const archiveUrls = (urls: string[]) => {
    if (!urls.length) return;
    void (async () => {
      try {
        const res = await send({ type: 'ARCHIVE_STALE', sessionId, urls });
        if (!res.ok) toast(errorMessage(res.error, t), 'error');
      } catch (e) {
        toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
      }
      onRefresh();
    })();
  };

  // Live duplicates are closed by exact url (TAB_CLOSE_DUPES); the handler writes
  // sessionTouchedAt and the existing App listener refetches, so onRefresh here is the
  // same belt-and-braces TAB_DELETE already does - not a second refetch chain.
  const closeExtras = (url: string) => {
    void (async () => {
      try {
        const res = await send({ type: 'TAB_CLOSE_DUPES', url, sessionId });
        const closed = (res.ok ? (res.data as { closed?: number } | undefined)?.closed : 0) ?? 0;
        if (closed > 0) {
          showClientUndoToast(t('undo.toast.dupesClosed'), () => send({ type: 'CLIENT_UNDO' }), t);
        }
      } catch (e) {
        toast(errorMessage(e instanceof Error ? e.message : String(e), t), 'error');
      }
      onRefresh();
    })();
  };

  // ?? []: a report written by an older version of the extension has no such field.
  const liveDuplicates = report.liveDuplicates ?? [];
  const liveExtraCount = liveDuplicates.reduce((n, c) => n + c.close.length, 0);

  const duplicateIds = report.duplicates.flatMap((c) => c.duplicates.map((d) => d.id));
  const staleIds = report.staleTabs.map((s) => s.id);
  // Rows already moved into the Archived group are not waiting for anything: counting them
  // would claim work that is already done (W19).
  const staleCount = report.staleTabs.filter((s) => !s.archived).length;
  const archivableUrls = report.staleTabs
    .filter((s) => s.live !== false && s.archivable !== false)
    .map((s) => s.url);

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
        {report.duplicates.length === 0 && liveDuplicates.length === 0 ? (
          <p className="maintenance-empty">{t('maintenance.noDuplicates')}</p>
        ) : (
          <>
            {report.duplicates.map((cluster) => (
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
            ))}
            {liveDuplicates.length > 0 && (
              <div className="maintenance-live">
                <div className="maintenance-section-head">
                  <h4 className="maintenance-section-title">
                    {t('maintenance.liveDuplicates')}
                  </h4>
                  <span className="maintenance-count">
                    {t('maintenance.duplicatesCount', { count: liveExtraCount })}
                  </span>
                </div>
                {liveDuplicates.map((cluster) => (
                  <div key={cluster.url} className="maintenance-cluster">
                    <div className="maintenance-cluster-url">{cluster.url}</div>
                    <div className="maintenance-tab maintenance-tab--keep">
                      <span className="maintenance-tab-title">{cluster.keep.title}</span>
                      <span className="maintenance-badge">{t('maintenance.keep')}</span>
                    </div>
                    {cluster.close.map((c) => (
                      <div key={c.id} className="maintenance-tab maintenance-tab--dup">
                        <span className="maintenance-tab-title">{c.title}</span>
                      </div>
                    ))}
                    <button type="button" onClick={() => closeExtras(cluster.url)}>
                      {t('maintenance.closeDupes')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
      <section className="maintenance-section">
        <div className="maintenance-section-head">
          <h3 className="maintenance-section-title">{t('maintenance.stale')}</h3>
          {staleIds.length > 0 && (
            <>
              {staleCount > 0 && (
                <span className="maintenance-count">
                  {t('maintenance.staleCount', { count: staleCount })}
                </span>
              )}
              <button
                type="button"
                disabled={archivableUrls.length === 0}
                onClick={() => archiveUrls(archivableUrls)}
              >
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
                <button
                  type="button"
                  disabled={tab.live === false || tab.archivable === false}
                  onClick={() => archiveUrls([tab.url])}
                >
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
