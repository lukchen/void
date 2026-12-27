import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import {
  chooseBusinessForLocalAi,
  connectClaudeDesktop,
  createToken,
  disconnectClaudeDesktop,
  getLocalAiStatus,
  listTokens,
  revokeToken,
} from '../../api/client.js'
import { useAuth } from '../../auth/AuthContext.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'

function formatDate(value: string | null): string {
  if (!value) return ''
  return new Date(value).toLocaleString()
}

// Item 3.19: "A 'Connect Claude Desktop' button... replaces copying
// JSON" — local mode's own primary flow, no token involved at all
// ("No accounts, passwords or tokens in local mode"). Outside local mode
// a token still has to go in the config by hand, so that flow (3.11/3.17)
// stays, just moved under "Advanced" ("stay out of sight until local
// mode is off").
function LocalAiConnect() {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const statusQuery = useQuery({
    queryKey: ['local-ai-status', tenantId],
    queryFn: () => getLocalAiStatus(tenantId),
    // The AI calls in on its own time, after a restart this page has no
    // other way to observe — poll gently rather than require a manual
    // refresh to see "connected" appear.
    refetchInterval: 5000,
  })

  const connectMutation = useMutation({
    mutationFn: () => connectClaudeDesktop(tenantId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['local-ai-status', tenantId] }),
  })
  const disconnectMutation = useMutation({
    mutationFn: () => disconnectClaudeDesktop(tenantId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['local-ai-status', tenantId] }),
  })

  const chooseMutation = useMutation({
    mutationFn: () => chooseBusinessForLocalAi(tenantId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['local-ai-status'] }),
  })

  const aiBusiness = statusQuery.data?.aiBusiness
  // Undefined while loading; null when several businesses exist and none
  // has been picked — either way this one isn't the AI's.
  const usesAnotherBusiness = aiBusiness !== undefined && aiBusiness?.id !== tenantId
  const connected = (statusQuery.data?.connected ?? false) && !usesAnotherBusiness

  return (
    <section className="settings-section">
      <h2>{t('settings.ai.title')}</h2>
      <p>{connected ? t('settings.localAi.connected') : t('settings.localAi.notConnected')}</p>

      {usesAnotherBusiness && (
        <p>
          {aiBusiness ? `${t('settings.localAi.usesOther')} ${aiBusiness.name}` : t('settings.localAi.noneChosen')}{' '}
          <button type="button" onClick={() => chooseMutation.mutate()} disabled={chooseMutation.isPending}>
            {t('settings.localAi.useThis')}
          </button>
        </p>
      )}

      {!connected && (
        <button type="button" onClick={() => connectMutation.mutate()} disabled={connectMutation.isPending}>
          {t('settings.localAi.connectButton')}
        </button>
      )}
      {connected && (
        <button type="button" onClick={() => disconnectMutation.mutate()} disabled={disconnectMutation.isPending}>
          {t('settings.localAi.disconnectButton')}
        </button>
      )}

      {connectMutation.isSuccess && !connected && <p>{t('settings.localAi.afterConnect')}</p>}
      {connectMutation.isError && <p role="alert">{t('settings.localAi.error')}</p>}
    </section>
  )
}

function TokenSection() {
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
    <details className="settings-section">
      <summary>{t('settings.ai.advanced')}</summary>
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
    </details>
  )
}

export function ConnectAiSection() {
  const { localMode } = useAuth()
  return localMode ? <LocalAiConnect /> : <TokenSection />
}
