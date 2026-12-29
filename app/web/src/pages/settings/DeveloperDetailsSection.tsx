import { useQuery } from '@tanstack/react-query'
import { getDataSummary, getSlowRequests, getSystemStatus, listEntityTypeDefs } from '../../api/client.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import { localized } from '../data/shared.js'

function formatTimestamp(value: string | null): string {
  return value ? new Date(value).toLocaleString() : ''
}

// Item 3.43 moved these off Home: counts per entity type and the
// database/job-queue/live-connection status are not what an owner
// decides anything from day to day — the 3.41 mockup itself calls them
// "很少用到的" (rarely needed) and puts them here, collapsed, instead.
export function DeveloperDetailsSection() {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const summaryQuery = useQuery({ queryKey: ['overview', 'data-summary', tenantId], queryFn: () => getDataSummary(tenantId) })
  const typesQuery = useQuery({ queryKey: ['catalog-entity-types', tenantId], queryFn: () => listEntityTypeDefs(tenantId) })
  const statusQuery = useQuery({ queryKey: ['overview', 'system-status', tenantId], queryFn: () => getSystemStatus(tenantId), refetchInterval: 30_000 })
  // Item 3.52: process-wide, not tenant data — see api/client.ts.
  const slowRequestsQuery = useQuery({ queryKey: ['overview', 'slow-requests', tenantId], queryFn: () => getSlowRequests(tenantId), refetchInterval: 30_000 })

  const labelFor = (key: string) => {
    const match = typesQuery.data?.find((entityType) => entityType.key === key)
    return match ? localized(match.name, locale) : key
  }
  const label = (ok: boolean) => (ok ? t('overview.status.ok') : t('overview.status.down'))

  return (
    <details className="settings-section">
      <summary>{t('settings.details.title')}</summary>
      {statusQuery.data && (
        <section>
          <h3>{t('overview.status.title')}</h3>
          <ul className="overview-status-list">
            <li>
              {t('overview.status.database')}: {label(statusQuery.data.database)}
            </li>
            <li>
              {t('overview.status.jobWorker')}: {label(statusQuery.data.jobWorker)}
            </li>
            <li>
              {t('overview.status.liveConnection')}: {label(statusQuery.data.liveConnection)}
            </li>
            <li>
              {t('overview.status.lastFileReceived')}: {statusQuery.data.lastFileReceivedAt ? formatTimestamp(statusQuery.data.lastFileReceivedAt) : t('overview.summary.never')}
            </li>
          </ul>
        </section>
      )}
      {summaryQuery.data && (
        <section>
          <h3>{t('overview.summary.title')}</h3>
          <table className="settings-table">
            <thead>
              <tr>
                <th></th>
                <th>{t('overview.summary.count')}</th>
                <th>{t('overview.summary.lastUpdated')}</th>
              </tr>
            </thead>
            <tbody>
              {summaryQuery.data.map((row) => (
                <tr key={row.entityTypeKey}>
                  <td>{labelFor(row.entityTypeKey)}</td>
                  <td>{row.count}</td>
                  <td>{row.lastUpdated ? formatTimestamp(row.lastUpdated) : t('overview.summary.never')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <section>
        <h3>{t('settings.details.slowRequests.title')}</h3>
        {slowRequestsQuery.data && slowRequestsQuery.data.length > 0 ? (
          <table className="settings-table">
            <thead>
              <tr>
                <th>{t('settings.details.slowRequests.path')}</th>
                <th>{t('settings.details.slowRequests.time')}</th>
                <th>{t('settings.details.slowRequests.queries')}</th>
                <th>{t('settings.details.slowRequests.at')}</th>
              </tr>
            </thead>
            <tbody>
              {slowRequestsQuery.data.map((row, i) => (
                <tr key={i}>
                  <td>
                    {row.method} {row.path}
                  </td>
                  <td>{row.ms} ms</td>
                  <td>{row.queryCount}</td>
                  <td>{formatTimestamp(row.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>{t('settings.details.slowRequests.empty')}</p>
        )}
      </section>
    </details>
  )
}
