import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, type ReactNode } from 'react'
import { getBusiness, getNeedsYourOk, listEntityTypeDefs, type ChangeLabels, type EntityTypeDef } from '../../api/client.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { changeActor, changeReason } from '../../changes.js'
import { currencySymbol } from '../../decisions.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import { localized, SourceCell } from '../data/shared.js'

// Shared by the page, the badge in the navigation and Home, so they can
// never show different numbers.
export function useNeedsYourOk(enabled = true) {
  const { tenantId } = useBusinessStore()
  return useQuery({ queryKey: ['pending-changes', tenantId, 'decisions'], queryFn: () => getNeedsYourOk(tenantId), enabled })
}

export function useCurrency(): string {
  const { tenantId } = useBusinessStore()
  const { locale } = useLocale()
  const { data } = useQuery({ queryKey: ['business', tenantId], queryFn: () => getBusiness(tenantId) })
  return data ? currencySymbol(data.currency, locale) : ''
}

// What the catalog calls each entity type and field, in the reader's
// language (item 3.39). Same query key as DataPage: one shared fetch.
export function useTypes() {
  const { locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const { data } = useQuery({ queryKey: ['catalog-entity-types', tenantId], queryFn: () => listEntityTypeDefs(tenantId) })
  const typeOf = (key: string): EntityTypeDef | undefined => data?.find((entityType) => entityType.key === key)
  return { typeOf, typeName: (key: string) => localized(typeOf(key)?.name, locale) || key }
}

// What a page does with a decision; PendingPage keeps the message and the
// undo that follow it.
export interface Decide {
  done: (message: string, undoIds?: string[], failures?: string[]) => void
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className="ok-dialog"
      aria-label={title}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) ref.current?.close()
      }}
    >
      <h2>{title}</h2>
      {children}
    </dialog>
  )
}

// Who, when, from where and why: there when asked for.
export function ChangeAbout({
  proposedBy,
  proposedAt,
  provenanceId,
  reasons,
  labels,
}: {
  proposedBy: string
  proposedAt: string
  provenanceId: string | null | undefined
  reasons?: string[] | null
  labels: ChangeLabels
}) {
  const { t, locale } = useLocale()
  // That it needs confirming is why it is on this page.
  const said = (reasons ?? []).filter((reason) => reason !== 'catalog_risk_tier')
  return (
    <div className="ok-about">
      <div>
        {changeActor(proposedBy, { labels, t })} · {new Date(proposedAt).toLocaleString(locale)}
      </div>
      {provenanceId && (
        <div>
          {t('ok.from')} <SourceCell provenanceId={provenanceId} />
        </div>
      )}
      {said.map((reason) => (
        <div key={reason}>{changeReason(reason, t)}</div>
      ))}
    </div>
  )
}
