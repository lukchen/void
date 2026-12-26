import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { createStore, listStores, updateStore, type StoreRow } from '../../api/client.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'

function StoreEditRow({ store, onDone }: { store: StoreRow; onDone: () => void }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const [name, setName] = useState(store.name)
  const [timezone, setTimezone] = useState(store.timezone)
  const [address, setAddress] = useState(store.address ?? '')

  const mutation = useMutation({
    mutationFn: () => updateStore(tenantId, store.id, { name, timezone, address }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['stores', tenantId] })
      onDone()
    },
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    mutation.mutate()
  }

  return (
    <tr>
      <td>
        <form id={`edit-store-${store.id}`} onSubmit={onSubmit} className="settings-inline-form">
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </form>
      </td>
      <td>
        <input value={address} onChange={(e) => setAddress(e.target.value)} form={`edit-store-${store.id}`} />
      </td>
      <td>
        <input value={timezone} onChange={(e) => setTimezone(e.target.value)} form={`edit-store-${store.id}`} />
      </td>
      <td>{store.active ? t('settings.stores.active') : t('settings.stores.inactive')}</td>
      <td>
        <button type="submit" form={`edit-store-${store.id}`} disabled={mutation.isPending}>
          {t('common.save')}
        </button>
        <button type="button" onClick={onDone}>
          {t('common.cancel')}
        </button>
      </td>
    </tr>
  )
}

export function StoresSection() {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const storesQuery = useQuery({ queryKey: ['stores', tenantId], queryFn: () => listStores(tenantId) })
  const stores = storesQuery.data ?? []

  const [editingId, setEditingId] = useState<string | null>(null)

  const [showAdd, setShowAdd] = useState(false)
  const [newName, setNewName] = useState('')
  const [newTimezone, setNewTimezone] = useState('')
  const [newAddress, setNewAddress] = useState('')

  const createMutation = useMutation({
    mutationFn: () => createStore(tenantId, { name: newName, timezone: newTimezone, address: newAddress || undefined }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['stores', tenantId] })
      setShowAdd(false)
      setNewName('')
      setNewTimezone('')
      setNewAddress('')
    },
  })

  const toggleActiveMutation = useMutation({
    mutationFn: (s: StoreRow) => updateStore(tenantId, s.id, { active: !s.active }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['stores', tenantId] })
    },
  })

  const onAdd = (e: FormEvent) => {
    e.preventDefault()
    createMutation.mutate()
  }

  return (
    <section className="settings-section">
      <h2>{t('settings.stores.title')}</h2>
      <table className="settings-table">
        <thead>
          <tr>
            <th>{t('settings.stores.name')}</th>
            <th>{t('settings.stores.address')}</th>
            <th>{t('settings.stores.timezone')}</th>
            <th>{t('settings.stores.active')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {stores.map((store) =>
            editingId === store.id ? (
              <StoreEditRow key={store.id} store={store} onDone={() => setEditingId(null)} />
            ) : (
              <tr key={store.id}>
                <td>{store.name}</td>
                <td>{store.address ?? ''}</td>
                <td>{store.timezone}</td>
                <td>{store.active ? t('settings.stores.active') : t('settings.stores.inactive')}</td>
                <td>
                  <button type="button" onClick={() => setEditingId(store.id)}>
                    {t('common.edit')}
                  </button>
                  <button type="button" onClick={() => toggleActiveMutation.mutate(store)}>
                    {store.active ? t('settings.stores.deactivate') : t('settings.stores.activate')}
                  </button>
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>

      {!showAdd && (
        <button type="button" onClick={() => setShowAdd(true)}>
          {t('settings.stores.addNew')}
        </button>
      )}
      {showAdd && (
        <form className="settings-form" onSubmit={onAdd}>
          <label>
            {t('settings.stores.name')}
            <input required value={newName} onChange={(e) => setNewName(e.target.value)} />
          </label>
          <label>
            {t('settings.stores.address')}
            <input value={newAddress} onChange={(e) => setNewAddress(e.target.value)} />
          </label>
          <label>
            {t('settings.stores.timezone')}
            <input required value={newTimezone} onChange={(e) => setNewTimezone(e.target.value)} placeholder="America/New_York" />
          </label>
          <div className="settings-form-actions">
            <button type="submit" disabled={createMutation.isPending}>
              {t('common.add')}
            </button>
            <button type="button" onClick={() => setShowAdd(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
