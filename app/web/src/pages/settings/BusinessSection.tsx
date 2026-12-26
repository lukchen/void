import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { createBusiness, getBusiness, updateBusiness, type BusinessDetails } from '../../api/client.js'
import { useAuth } from '../../auth/AuthContext.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'

// The actual form, `key`ed by tenantId in the parent below — switching
// business is a prop change, not a remount by default, so without that
// key this component's local state (seeded once from `details`) would
// keep showing the previous business's values after a switch.
function BusinessEditForm({ tenantId, details }: { tenantId: string; details: BusinessDetails }) {
  const { t } = useLocale()
  const { refreshSession } = useAuth()
  const queryClient = useQueryClient()

  const [name, setName] = useState(details.name)
  const [currency, setCurrency] = useState(details.currency)
  const [timezone, setTimezone] = useState(details.timezone)
  const [defaultLanguage, setDefaultLanguage] = useState(details.defaultLanguage)
  const [saved, setSaved] = useState(false)

  const updateMutation = useMutation({
    mutationFn: () => updateBusiness(tenantId, { name, currency, timezone, defaultLanguage }),
    onSuccess: async () => {
      setSaved(true)
      await Promise.all([refreshSession(), queryClient.invalidateQueries({ queryKey: ['business', tenantId] })])
    },
  })

  const onSave = (e: FormEvent) => {
    e.preventDefault()
    setSaved(false)
    updateMutation.mutate()
  }

  return (
    <form className="settings-form" onSubmit={onSave}>
      <label>
        {t('settings.business.name')}
        <input required value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        {t('settings.business.currency')}
        <input required value={currency} onChange={(e) => setCurrency(e.target.value)} />
      </label>
      <label>
        {t('settings.business.timezone')}
        <input required value={timezone} onChange={(e) => setTimezone(e.target.value)} />
      </label>
      <label>
        {t('settings.business.language')}
        <input required value={defaultLanguage} onChange={(e) => setDefaultLanguage(e.target.value)} />
      </label>
      <div className="settings-form-actions">
        <button type="submit" disabled={updateMutation.isPending}>
          {t('common.save')}
        </button>
        {saved && <span className="settings-saved">{t('common.saved')}</span>}
      </div>
    </form>
  )
}

// Item 3.11: "create and edit a business: name, currency, timezone,
// default language". Editing always targets the business currently
// selected in the header switcher — there's no separate :id to type in.
export function BusinessSection() {
  const { t } = useLocale()
  const { tenantId, setBusiness } = useBusinessStore()
  const { refreshSession } = useAuth()
  const queryClient = useQueryClient()

  const detailsQuery = useQuery({ queryKey: ['business', tenantId], queryFn: () => getBusiness(tenantId) })

  const [showCreate, setShowCreate] = useState(false)
  const [newBusinessName, setNewBusinessName] = useState('')
  const [newTimezone, setNewTimezone] = useState('')
  const [newStoreName, setNewStoreName] = useState('')

  const createMutation = useMutation({
    mutationFn: () => createBusiness({ businessName: newBusinessName, timezone: newTimezone, storeName: newStoreName }),
    onSuccess: async (result) => {
      await refreshSession()
      await queryClient.invalidateQueries({ queryKey: ['stores'] })
      setBusiness(result.businessId)
      setShowCreate(false)
      setNewBusinessName('')
      setNewTimezone('')
      setNewStoreName('')
    },
  })

  const onCreate = (e: FormEvent) => {
    e.preventDefault()
    createMutation.mutate()
  }

  return (
    <section className="settings-section">
      <h2>{t('settings.business.title')}</h2>
      {detailsQuery.data && <BusinessEditForm key={tenantId} tenantId={tenantId} details={detailsQuery.data} />}

      {!showCreate && (
        <button type="button" onClick={() => setShowCreate(true)}>
          {t('settings.business.createNew')}
        </button>
      )}
      {showCreate && (
        <form className="settings-form" onSubmit={onCreate}>
          <label>
            {t('settings.business.newBusinessName')}
            <input required value={newBusinessName} onChange={(e) => setNewBusinessName(e.target.value)} />
          </label>
          <label>
            {t('settings.business.timezone')}
            <input required value={newTimezone} onChange={(e) => setNewTimezone(e.target.value)} placeholder="America/New_York" />
          </label>
          <label>
            {t('settings.business.newStoreName')}
            <input required value={newStoreName} onChange={(e) => setNewStoreName(e.target.value)} />
          </label>
          <div className="settings-form-actions">
            <button type="submit" disabled={createMutation.isPending}>
              {t('settings.business.create')}
            </button>
            <button type="button" onClick={() => setShowCreate(false)}>
              {t('common.cancel')}
            </button>
          </div>
          {createMutation.isError && <p className="settings-error">{t('common.error.generic')}</p>}
        </form>
      )}
    </section>
  )
}
