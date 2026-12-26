import { useQuery } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { listStores, type StoreRow } from '../api/client.js'
import { useAuth } from '../auth/AuthContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { useRouter } from '../router/Router.js'

interface BusinessStoreContextValue {
  tenantId: string
  businessName: string
  role: 'owner' | 'staff'
  storeId: string
  stores: StoreRow[]
  setBusiness: (tenantId: string) => void
  setStore: (storeId: string) => void
}

const BusinessStoreContext = createContext<BusinessStoreContextValue | null>(null)

export const ALL_STORES = 'all'

// Item 3.10: "the selection lives in the URL" for both business and
// store — this settles the URL onto a valid choice (first membership,
// "all stores") whenever it's missing or names something the signed-in
// user can't see, so a bookmark or a reload always resolves to something
// real rather than a blank page.
export function BusinessStoreProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const { params, setParams } = useRouter()
  const { t } = useLocale()
  if (!session) throw new Error('BusinessStoreProvider requires a signed-in session')

  const { memberships } = session
  const requestedTenantId = params.get('business')
  const activeMembership = memberships.find((m) => m.tenantId === requestedTenantId) ?? memberships[0]

  useEffect(() => {
    if (activeMembership && params.get('business') !== activeMembership.tenantId) {
      setParams((p) => p.set('business', activeMembership.tenantId))
    }
  }, [activeMembership, params, setParams])

  const storesQuery = useQuery({
    queryKey: ['stores', activeMembership?.tenantId],
    queryFn: () => listStores(activeMembership!.tenantId),
    enabled: !!activeMembership,
  })
  const stores = storesQuery.data ?? []

  // While the store list is still loading, the requested id can't be
  // checked against it yet — treating an unknown id as invalid here
  // would fall back to "all" and then (via the effect below) write that
  // fallback straight into the URL before the real list ever arrives,
  // permanently losing a store a reload or shared link actually named.
  const requestedStoreId = params.get('store') ?? ALL_STORES
  const storeId =
    requestedStoreId === ALL_STORES || storesQuery.isLoading || stores.some((s) => s.id === requestedStoreId)
      ? requestedStoreId
      : ALL_STORES

  useEffect(() => {
    if (params.get('store') !== storeId) setParams((p) => p.set('store', storeId))
  }, [storeId, params, setParams])

  const value = useMemo<BusinessStoreContextValue | null>(() => {
    if (!activeMembership) return null
    return {
      tenantId: activeMembership.tenantId,
      businessName: activeMembership.businessName,
      role: activeMembership.role,
      storeId,
      stores,
      setBusiness: (tenantId: string) =>
        setParams((p) => {
          p.set('business', tenantId)
          p.delete('store')
        }),
      setStore: (next: string) => setParams((p) => p.set('store', next)),
    }
  }, [activeMembership, storeId, stores, setParams])

  if (!value) return <p>{t('page.noMembership')}</p>

  return <BusinessStoreContext.Provider value={value}>{children}</BusinessStoreContext.Provider>
}

export function useBusinessStore(): BusinessStoreContextValue {
  const value = useContext(BusinessStoreContext)
  if (!value) throw new Error('useBusinessStore must be used within a BusinessStoreProvider')
  return value
}
