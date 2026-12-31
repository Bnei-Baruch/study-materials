import { getKeycloak } from '@/lib/keycloak'

// fetch for requests that change data: the backend accepts them from outside the
// internal network only with the signed-in user's Keycloak token.
export async function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const kc = getKeycloak()
  if (!kc.authenticated) return fetch(url, init)

  // Renew a token that is about to expire. If that fails, send the one we have
  // and let the backend decide.
  await kc.updateToken(30).catch(() => {})

  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${kc.token}`)
  return fetch(url, { ...init, headers })
}
