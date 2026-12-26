import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import {
  ApiError,
  fetchMe,
  fetchSetupStatus,
  login as apiLogin,
  logout as apiLogout,
  setup as apiSetup,
} from '../api/client.js'
import type { SessionInfo } from '../../../src/auth/session-service.js'
import type { SetupInput } from '../../../src/setup/schemas.js'

export type LoginErrorKind = 'invalid' | 'rateLimited' | 'generic'

function describeLoginError(error: unknown): LoginErrorKind {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'invalid'
    if (error.status === 429) return 'rateLimited'
  }
  return 'generic'
}

export type SetupErrorKind = 'alreadyDone' | 'invalid' | 'generic'

function describeSetupError(error: unknown): SetupErrorKind {
  if (error instanceof ApiError) {
    if (error.status === 409) return 'alreadyDone'
    if (error.status === 400) return 'invalid'
  }
  return 'generic'
}

interface AuthContextValue {
  session: SessionInfo | undefined
  isLoading: boolean
  login: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
  loginError: LoginErrorKind | null
  isLoggingIn: boolean
  // Item 3.11: after creating a second business, the signed-in session's
  // own membership list has to be re-fetched — there's no cookie change
  // to react to, unlike login/logout.
  refreshSession: () => Promise<void>
  // Item 3.18: "no login in local mode" — a static server property, not a
  // per-session choice, so the shell derives "show setup, not login" from
  // this plus `!session` rather than a second needsSetup field. Undefined
  // while still loading.
  localMode: boolean | undefined
  setup: (input: SetupInput) => Promise<void>
  setupError: SetupErrorKind | null
  isSettingUp: boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

const ME_QUERY_KEY = ['me'] as const

// Item 3.10: "survives a reload" — the session cookie (HttpOnly, set by
// item 3.9) is already there after a reload; this is what re-derives
// "who is signed in and what can they see" from it, via GET /auth/me,
// instead of asking for a password again. A 401 here just means
// "show the login page", not an error to surface.
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()

  const meQuery = useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: fetchMe,
    retry: false,
  })

  const loginMutation = useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) => apiLogin(email, password),
    onSuccess: (session) => queryClient.setQueryData(ME_QUERY_KEY, session),
  })

  // Item 3.18: fetched regardless of session state — unlike the old
  // per-session needsSetup question, `localMode` is also needed while
  // signed in (NavShell hides the sign-out button in local mode).
  const setupStatusQuery = useQuery({
    queryKey: ['setup-status'],
    queryFn: fetchSetupStatus,
    retry: false,
  })

  const setupMutation = useMutation({
    mutationFn: (input: SetupInput) => apiSetup(input),
    // No session to seed the cache with — /setup sets no cookie at all;
    // /auth/me resolves the just-created local owner on its own the
    // moment it's asked again.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
  })

  const logoutMutation = useMutation({
    mutationFn: apiLogout,
    onSuccess: () => {
      queryClient.setQueryData(ME_QUERY_KEY, undefined)
      queryClient.clear()
    },
  })

  const value = useMemo<AuthContextValue>(
    () => ({
      session: meQuery.data,
      isLoading: meQuery.isLoading || setupStatusQuery.isLoading,
      login: async (email, password) => {
        await loginMutation.mutateAsync({ email, password })
      },
      logout: async () => {
        await logoutMutation.mutateAsync()
      },
      loginError: loginMutation.error ? describeLoginError(loginMutation.error) : null,
      isLoggingIn: loginMutation.isPending,
      refreshSession: async () => {
        await meQuery.refetch()
      },
      localMode: setupStatusQuery.data?.localMode,
      setup: async (input) => {
        await setupMutation.mutateAsync(input)
      },
      setupError: setupMutation.error ? describeSetupError(setupMutation.error) : null,
      isSettingUp: setupMutation.isPending,
    }),
    [
      meQuery.data,
      meQuery.isLoading,
      meQuery.refetch,
      loginMutation,
      logoutMutation,
      setupStatusQuery.data,
      setupStatusQuery.isLoading,
      setupMutation,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used within an AuthProvider')
  return value
}
