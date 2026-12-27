import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { getStartup, saveStartup, stopVoid, type StartupChoice } from '../api/client.js'
import { useAuth } from '../auth/AuthContext.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { useLocale } from '../i18n/LocaleContext.js'

function useStartup() {
  const { localMode } = useAuth()
  const { tenantId, role } = useBusinessStore()
  const queryClient = useQueryClient()
  const status = useQuery({
    queryKey: ['startup'],
    queryFn: () => getStartup(tenantId),
    enabled: localMode === true && role === 'owner',
  }).data
  const save = useMutation({
    mutationFn: (choice: StartupChoice) => saveStartup(tenantId, choice),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['startup'] }),
  })
  return { status, save, tenantId }
}

// Both boxes start ticked in the offer (it recommends them) and as they
// really are in Settings. Nothing changes until the button is pressed.
function StartupForm({ initial, submitLabel, onDismiss, save }: {
  initial: StartupChoice
  submitLabel: string
  onDismiss?: () => void
  save: ReturnType<typeof useStartup>['save']
}) {
  const { t } = useLocale()
  const [choice, setChoice] = useState(initial)
  return (
    <>
      <div className="startup-choices">
        <label>
          <input type="checkbox" checked={choice.desktopShortcut} onChange={(e) => setChoice({ ...choice, desktopShortcut: e.target.checked })} />
          {t('startup.desktop')}
        </label>
        <label>
          <input type="checkbox" checked={choice.startWithWindows} onChange={(e) => setChoice({ ...choice, startWithWindows: e.target.checked })} />
          {t('startup.withWindows')}
        </label>
      </div>
      <div className="settings-form-actions">
        <button type="button" onClick={() => save.mutate(choice)} disabled={save.isPending}>
          {submitLabel}
        </button>
        {onDismiss && (
          <button type="button" className="startup-dismiss" onClick={onDismiss} disabled={save.isPending}>
            {t('startup.notNow')}
          </button>
        )}
        {save.isSuccess && <span className="settings-saved">{t('startup.saved')}</span>}
        {save.isError && <span className="settings-error">{t('startup.error')}</span>}
      </div>
    </>
  )
}

// Item 3.46: "first start offers a desktop shortcut and 'start with
// Windows'". Shown until answered either way, then never again.
export function StartupOffer() {
  const { t } = useLocale()
  const { status, save } = useStartup()
  if (!status?.available || status.answered) return null
  return (
    <section className="settings-section startup-offer">
      <h2>{t('startup.offer.title')}</h2>
      <p>{t('startup.offer.body')}</p>
      <StartupForm
        initial={{ desktopShortcut: true, startWithWindows: true }}
        submitLabel={t('startup.offer.accept')}
        onDismiss={() => save.mutate({ desktopShortcut: status.desktopShortcut, startWithWindows: status.startWithWindows })}
        save={save}
      />
    </section>
  )
}

function StopButton({ tenantId }: { tenantId: string }) {
  const { t } = useLocale()
  const stop = useMutation({ mutationFn: () => stopVoid(tenantId) })
  if (stop.isSuccess) {
    return (
      <div className="startup-stopped" role="status">
        <h1>{t('startup.stopped.title')}</h1>
        <p>{t('startup.stopped.body')}</p>
      </div>
    )
  }
  return (
    <>
      <p>{t('startup.stop.body')}</p>
      <button type="button" onClick={() => stop.mutate()} disabled={stop.isPending}>
        {t('startup.stop.button')}
      </button>
      {stop.isError && <p role="alert">{t('startup.error')}</p>}
    </>
  )
}

export function StartupSection() {
  const { t } = useLocale()
  const { status, save, tenantId } = useStartup()
  if (!status || (!status.available && !status.canStop)) return null
  return (
    <section className="settings-section">
      <h2>{t('startup.title')}</h2>
      {status.available && (
        <StartupForm key={`${status.desktopShortcut}-${status.startWithWindows}`} initial={{ desktopShortcut: status.desktopShortcut, startWithWindows: status.startWithWindows }} submitLabel={t('startup.save')} save={save} />
      )}
      {status.canStop && <StopButton tenantId={tenantId} />}
    </section>
  )
}
