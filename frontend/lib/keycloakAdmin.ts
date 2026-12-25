// Small client for the Keycloak Admin REST API.
// Every call runs in the browser with the signed-in person's own token, so it can do only
// what that person may already do in the Keycloak console. No service account, no secret.

// Since Keycloak 26.8.2 the Admin API rejects tokens that don't carry this client scope.
export const ADMIN_API_SCOPE = 'kc-admin-api'

export interface KcGroup {
  id: string
  name: string
  path: string
}

export interface KcUser {
  id: string
  username: string
  email?: string
  firstName?: string
  lastName?: string
  enabled?: boolean
}

export class KcAdminError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'KcAdminError'
    this.status = status
  }
}

export interface KcAdminConfig {
  baseUrl: string // e.g. https://host/auth
  realm: string
  getToken: () => Promise<string>
}

export function createKcAdmin({ baseUrl, realm, getToken }: KcAdminConfig) {
  const root = `${baseUrl.replace(/\/+$/, '')}/admin/realms/${encodeURIComponent(realm)}`

  const request = async (method: 'GET' | 'PUT', path: string, query?: Record<string, string>) => {
    const token = await getToken()
    const qs = query ? `?${new URLSearchParams(query)}` : ''
    const res = await fetch(`${root}${path}${qs}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    })
    if (!res.ok) throw new KcAdminError(res.status, `Keycloak answered ${res.status}`)
    return res.status === 204 ? null : res.json()
  }

  const seg = encodeURIComponent

  const isDirectMember = async (userId: string, groupId: string): Promise<boolean> => {
    const groups: KcGroup[] = await request('GET', `/users/${seg(userId)}/groups`)
    return groups.some((g) => g.id === groupId)
  }

  return {
    groupsWithRole: (role: string): Promise<KcGroup[]> => request('GET', `/roles/${seg(role)}/groups`),

    searchGroups: (search: string): Promise<KcGroup[]> =>
      request('GET', '/groups', { search, max: '30', populateHierarchy: 'false', subGroupsCount: 'false' }),

    getGroup: (id: string): Promise<KcGroup> => request('GET', `/groups/${seg(id)}`),

    // Names of the roles the group itself gives, so the person adding sees what is being granted.
    groupRoles: async (id: string): Promise<string[]> => {
      const m = await request('GET', `/groups/${seg(id)}/role-mappings`)
      const realmRoles = (m.realmMappings || []).map((r: { name: string }) => r.name)
      const clientRoles = Object.values(m.clientMappings || {}).flatMap((c) => {
        const client = c as { client: string; mappings: { name: string }[] }
        return client.mappings.map((r) => `${client.client}: ${r.name}`)
      })
      return [...realmRoles, ...clientRoles]
    },

    findUsersByEmail: (email: string): Promise<KcUser[]> =>
      request('GET', '/users', { email: email.trim().toLowerCase(), exact: 'true' }),

    isDirectMember,

    // Adds the person and reads the membership back. True only when Keycloak shows it.
    addToGroup: async (userId: string, groupId: string): Promise<boolean> => {
      await request('PUT', `/users/${seg(userId)}/groups/${seg(groupId)}`)
      return isDirectMember(userId, groupId)
    },
  }
}

export type KcAdmin = ReturnType<typeof createKcAdmin>
