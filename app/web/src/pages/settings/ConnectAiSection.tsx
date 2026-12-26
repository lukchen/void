import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { createToken, listTokens, revokeToken } from '../../api/client.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'

function formatDate(value: string | null): string {
  if (!value) return ''
  return new Date(value).toLocaleString()
}

// Item 3.11's "Connect your AI" page: token lifecycle from 3.9
// (create/revoke), "when each AI last connected" (the new
// apiTokens.lastUsedAt column), and the same mcpServers config snippet
// from the README (item 3.17) — a template, not a value this page can
// know: the absolute path to this machine's void/app checkout is the
// user's to fill in, same as the README already says.
export function ConnectAiSection() {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const tokensQuery = useQuery({ queryKey: ['tokens', tenantId], queryFn: () => listTokens(tenantId) })
  const tokens = tokensQuery.data ?? []

  const [name, setName] = useState('')
  const [justCreated, setJustCreated] = useState<{ id: string; token: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const createMutation = useMutation({
    mutationFn: () => createToken(tenantId, name || undefined),
    onSuccess: async (created) => {
      setJustCreated(created)
      setName('')
      await queryClient.invalidateQueries({ queryKey: ['tokens', tenantId] })
    },
  })

  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeToken(tenantId, id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['tokens', tenantId] })
    },
  })

  const onCreate = (e: FormEvent) => {
    e.preventDefault()
    createMutation.mutate()
  }

  const configSnippet = justCreated
    ? JSON.stringify(
        {
          mcpServers: {
            void: {
              command: 'npx',
              args: ['tsx', '/absolute/path/to/void/app/src/mcp/stdio.ts'],
              env: { VOID_API_TOKEN: justCreated.token },
            },
          },
        },
        null,
        2,
      )
    : ''

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(configSnippet)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard permission can be denied by the browser; the snippet
      // is still right there to select and copy by hand.
    }
  }

  return (
    <section className="settings-section">
      <h2>{t('settings.ai.title')}</h2>
      <table className="settings-table">
        <thead>
          <tr>
            <th>{t('settings.ai.name')}</th>
            <th>{t('settings.ai.created')}</th>
            <th>{t('settings.ai.lastUsed')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {tokens.map((token) => (
            <tr key={token.id}>
              <td>{token.name ?? ''}</td>
              <td>{formatDate(token.createdAt)}</td>
              <td>{token.revokedAt ? t('settings.ai.revoked') : token.lastUsedAt ? formatDate(token.lastUsedAt) : t('settings.ai.never')}</td>
              <td>
                {!token.revokedAt && (
                  <button type="button" onClick={() => revokeMutation.mutate(token.id)}>
                    {t('settings.ai.revoke')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <form className="settings-form" onSubmit={onCreate}>
        <label>
          {t('settings.ai.tokenName')}
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" disabled={createMutation.isPending}>
          {t('settings.ai.create')}
        </button>
      </form>

      {justCreated && (
        <div className="settings-token-reveal">
          <p>{t('settings.ai.newTokenShown')}</p>
          <code>{justCreated.token}</code>
          <p>{t('settings.ai.configHint')}</p>
          <pre>{configSnippet}</pre>
          <button type="button" onClick={onCopy}>
            {copied ? t('settings.ai.copied') : t('settings.ai.copy')}
          </button>
        </div>
      )}
    </section>
  )
}
