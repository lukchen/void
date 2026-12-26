import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { addMember, ApiError, listMembers, removeMember, updateMemberRole, type MemberRow } from '../../api/client.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'

// Item 3.11: "add and remove members and set their role; the last owner
// cannot be removed" — the guard itself lives server-side
// (business/service.ts), this just surfaces its 400 as a translated
// message rather than a raw error string (rule 11: no untranslatable
// user-visible text).
export function MembersSection() {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const membersQuery = useQuery({ queryKey: ['members', tenantId], queryFn: () => listMembers(tenantId) })
  const members = membersQuery.data ?? []

  const [actionError, setActionError] = useState<string | null>(null)

  const [showAdd, setShowAdd] = useState(false)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'owner' | 'staff'>('staff')
  const [password, setPassword] = useState('')

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['members', tenantId] })

  const addMutation = useMutation({
    mutationFn: () => addMember(tenantId, { email, role, password: password || undefined }),
    onSuccess: async () => {
      await invalidate()
      setShowAdd(false)
      setEmail('')
      setPassword('')
      setRole('staff')
      setActionError(null)
    },
    onError: () => setActionError(t('settings.members.actionError')),
  })

  const roleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: 'owner' | 'staff' }) => updateMemberRole(tenantId, userId, role),
    onSuccess: invalidate,
    onError: (error) => setActionError(error instanceof ApiError && error.status === 400 ? t('settings.members.lastOwnerError') : t('settings.members.actionError')),
  })

  const removeMutation = useMutation({
    mutationFn: (userId: string) => removeMember(tenantId, userId),
    onSuccess: invalidate,
    onError: (error) => setActionError(error instanceof ApiError && error.status === 400 ? t('settings.members.lastOwnerError') : t('settings.members.actionError')),
  })

  const onAdd = (e: FormEvent) => {
    e.preventDefault()
    setActionError(null)
    addMutation.mutate()
  }

  return (
    <section className="settings-section">
      <h2>{t('settings.members.title')}</h2>
      {actionError && <p className="settings-error">{actionError}</p>}
      <table className="settings-table">
        <thead>
          <tr>
            <th>{t('settings.members.email')}</th>
            <th>{t('settings.members.name')}</th>
            <th>{t('settings.members.role')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {members.map((member: MemberRow) => (
            <tr key={member.userId}>
              <td>{member.email}</td>
              <td>{member.name ?? ''}</td>
              <td>
                <select
                  value={member.role}
                  onChange={(e) => {
                    setActionError(null)
                    roleMutation.mutate({ userId: member.userId, role: e.target.value as 'owner' | 'staff' })
                  }}
                >
                  <option value="owner">{t('settings.members.roleOwner')}</option>
                  <option value="staff">{t('settings.members.roleStaff')}</option>
                </select>
              </td>
              <td>
                <button
                  type="button"
                  onClick={() => {
                    setActionError(null)
                    removeMutation.mutate(member.userId)
                  }}
                >
                  {t('common.remove')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {!showAdd && (
        <button type="button" onClick={() => setShowAdd(true)}>
          {t('settings.members.addNew')}
        </button>
      )}
      {showAdd && (
        <form className="settings-form" onSubmit={onAdd}>
          <label>
            {t('settings.members.email')}
            <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label>
            {t('settings.members.role')}
            <select value={role} onChange={(e) => setRole(e.target.value as 'owner' | 'staff')}>
              <option value="owner">{t('settings.members.roleOwner')}</option>
              <option value="staff">{t('settings.members.roleStaff')}</option>
            </select>
          </label>
          <label>
            {t('settings.members.password')}
            <input value={password} onChange={(e) => setPassword(e.target.value)} />
            <small>{t('settings.members.passwordHint')}</small>
          </label>
          <div className="settings-form-actions">
            <button type="submit" disabled={addMutation.isPending}>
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
