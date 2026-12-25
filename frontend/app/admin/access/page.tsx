'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import LoginPage from '@/components/LoginPage'
import { useAuth } from '@/contexts/AuthContext'
import { getKeycloak, hasRole } from '@/lib/keycloak'
import { ADMIN_API_SCOPE, KcAdminError, KcGroup, KcUser, createKcAdmin } from '@/lib/keycloakAdmin'

// Groups that give this role are offered first; any other group can be found by search.
const DEFAULT_ROLE = 'study-materials_admin'
// Who may open the page. A convenience check; what a person can actually do is decided by Keycloak.
const ALLOWED_ROLES = ['access-delegate', 'study-materials_admin']
const RECENT_KEY = 'access-recent-groups'
const SCOPE_TRIED_KEY = 'access-scope-tried'

type Found = { user: KcUser; member: boolean }

// A group that gives Keycloak admin roles, or this page's own role, must not be handed out from here.
// This is a guard for mistakes, not a security boundary: the real limit is the permission set in Keycloak.
const isSensitive = (roles: string[]) =>
  roles.some((r) => r.startsWith('realm-management:') || r === 'access-delegate' || r.endsWith(': access-delegate'))

const hasAdminScope = () =>
  String(getKeycloak().tokenParsed?.scope || '').split(' ').includes(ADMIN_API_SCOPE)

const errorText = (err: unknown): string => {
  if (err instanceof KcAdminError) {
    if (err.status === 401) return `קיקלוק לא קיבל את הכניסה. כדאי לבדוק שהסקופ ${ADMIN_API_SCOPE} מוגדר ל-client.`
    if (err.status === 403) return 'לחשבון שלך אין בקיקלוק הרשאה לפעולה הזאת.'
    if (err.status === 404) return 'לא נמצא בקיקלוק.'
    return `קיקלוק החזיר שגיאה ${err.status}.`
  }
  return `הדפדפן לא קיבל תשובה מקיקלוק. אפשר לנסות שוב, ואם זה חוזר, לבדוק ב-client את ${ADMIN_API_SCOPE} ואת Web origins.`
}

const readRecent = (): KcGroup[] => {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

const Shell = ({ children }: { children: React.ReactNode }) => (
  <div dir="rtl" className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-4 sm:p-8 text-gray-800">
    <div className="max-w-xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-blue-900">הוספת אדם לקבוצה</h1>
        <Link href="/admin" className="text-sm text-blue-700 hover:underline">לניהול</Link>
      </div>
      {children}
    </div>
  </div>
)

export default function AccessPage() {
  const { isAuthenticated, isLoading } = useAuth()
  const [scopeMissing, setScopeMissing] = useState(false)
  const ready = isAuthenticated && hasAdminScope()

  // The rest of the site signs in without the admin scope. This page asks for it, once per try,
  // so a missing setting in Keycloak shows a message and not a redirect loop.
  const requestScope = useCallback(() => {
    sessionStorage.setItem(SCOPE_TRIED_KEY, '1')
    getKeycloak().login({ scope: `openid ${ADMIN_API_SCOPE}`, redirectUri: window.location.href.split('#')[0] })
  }, [])

  useEffect(() => {
    if (isLoading) return
    if (ready) {
      sessionStorage.removeItem(SCOPE_TRIED_KEY)
    } else if (sessionStorage.getItem(SCOPE_TRIED_KEY)) {
      setScopeMissing(true)
    } else if (isAuthenticated) {
      requestScope()
    }
  }, [isLoading, isAuthenticated, ready, requestScope])

  if (ready) {
    if (!ALLOWED_ROLES.some(hasRole)) {
      return (
        <Shell>
          <div className="bg-white rounded-lg shadow p-6">
            <p>אין לחשבון שלך הרשאה להשתמש בדף הזה.</p>
            <p className="text-sm text-gray-600 mt-2">צריך את התפקיד <code dir="ltr">access-delegate</code>.</p>
          </div>
        </Shell>
      )
    }
    return <AccessForm />
  }

  if (scopeMissing) {
    return (
      <Shell>
        <div className="bg-white rounded-lg shadow p-6 space-y-3">
          <p>הכניסה הצליחה בלי גישה לניהול קיקלוק, או בוטלה.</p>
          <p>
            בקיקלוק, ב-client של האתר, צריך להוסיף את <code dir="ltr">{ADMIN_API_SCOPE}</code> ב-Client scopes בתור Optional.
          </p>
          <button onClick={requestScope} className="bg-blue-600 hover:bg-blue-700 text-white rounded-lg px-4 py-2">
            לנסות שוב
          </button>
        </div>
      </Shell>
    )
  }

  if (!isLoading && !isAuthenticated) return <LoginPage />
  return <Shell><p>טוען...</p></Shell>
}

function AccessForm() {
  const admin = useMemo(() => {
    const kc = getKeycloak()
    return createKcAdmin({
      baseUrl: kc.authServerUrl as string,
      realm: kc.realm as string,
      getToken: async () => {
        await kc.updateToken(30)
        return kc.token as string
      },
    })
  }, [])

  const [suggested, setSuggested] = useState<KcGroup[]>([])
  const [recent, setRecent] = useState<KcGroup[]>([])
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<KcGroup[] | null>(null)
  const [group, setGroup] = useState<KcGroup | null>(null)
  const [roles, setRoles] = useState<string[] | null>(null)
  const [email, setEmail] = useState('')
  const [found, setFound] = useState<Found[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const pickGroup = useCallback((g: KcGroup) => {
    setGroup(g)
    setRoles(null)
    setFound(null)
    setMessage(null)
    setResults(null)
    setSearch('')
    setCopied(false)
    const url = new URL(window.location.href)
    url.searchParams.set('group', g.id)
    url.searchParams.delete('email')
    window.history.replaceState(null, '', url)
  }, [])

  useEffect(() => {
    setRecent(readRecent())
    const params = new URLSearchParams(window.location.search)
    setEmail(params.get('email') || '')
    const id = params.get('group')
    if (id) admin.getGroup(id).then(pickGroup).catch((e) => setMessage({ ok: false, text: errorText(e) }))
    // Only a shortcut: without permission to read the role, search still works.
    admin.groupsWithRole(DEFAULT_ROLE).then(setSuggested).catch(() => setSuggested([]))
  }, [admin, pickGroup])

  useEffect(() => {
    if (!group) return
    let current = true
    admin.groupRoles(group.id).then((r) => current && setRoles(r)).catch(() => current && setRoles(null))
    return () => { current = false }
  }, [admin, group])

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setMessage(null)
    try {
      await work()
    } catch (e) {
      setMessage({ ok: false, text: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault()
    if (search.trim()) run(async () => setResults(await admin.searchGroups(search.trim())))
  }

  const onFind = (e: React.FormEvent) => {
    e.preventDefault()
    if (!group || !email.trim()) return
    setFound(null)
    run(async () => {
      const users = await admin.findUsersByEmail(email)
      setFound(await Promise.all(users.map(async (user) => ({
        user,
        member: await admin.isDirectMember(user.id, group.id),
      }))))
    })
  }

  const onAdd = (user: KcUser) => {
    if (!group || blocked) return
    run(async () => {
      const added = await admin.addToGroup(user.id, group.id)
      if (!added) {
        setMessage({ ok: false, text: 'קיקלוק קיבל את הבקשה, אבל החברות בקבוצה לא מופיעה. כדאי לבדוק שם.' })
        return
      }
      setFound((list) => list && list.map((f) => (f.user.id === user.id ? { ...f, member: true } : f)))
      const next = [group, ...readRecent().filter((g) => g.id !== group.id)].slice(0, 6)
        .map(({ id, name, path }) => ({ id, name, path }))
      localStorage.setItem(RECENT_KEY, JSON.stringify(next))
      setRecent(next)
      setMessage({ ok: true, text: `החשבון ${user.email || user.username} נוסף לקבוצה ${group.name}. ההרשאה תפעל בכניסה הבאה לאתר.` })
    })
  }

  const blocked = !!roles && isSensitive(roles)
  const quick = [...suggested, ...recent.filter((r) => !suggested.some((s) => s.id === r.id))]
  const input = 'flex-1 min-w-0 border border-gray-300 rounded-lg px-3 py-2 text-base bg-white'
  const button = 'bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg px-4 py-2'
  const chip = 'border border-blue-200 bg-blue-50 hover:bg-blue-100 rounded-lg px-3 py-2 text-sm text-right'

  return (
    <Shell>
      <section className="bg-white rounded-lg shadow p-4 sm:p-6 space-y-3">
        <h2 className="font-semibold">1. קבוצה</h2>
        {group ? (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-medium">{group.name}</div>
                <div dir="ltr" className="text-xs text-gray-500 text-right">{group.path}</div>
              </div>
              <button onClick={() => { setGroup(null); setFound(null); setMessage(null) }} className="text-sm text-blue-700 hover:underline">
                החלפה
              </button>
            </div>
            {roles && (
              <div className="text-sm text-gray-600">
                {roles.length ? <>הקבוצה נותנת: <span dir="ltr">{roles.join(', ')}</span></> : 'לקבוצה עצמה אין תפקידים. ייתכן שהיא יורשת אותם מקבוצה שמעליה.'}
              </div>
            )}
            {blocked && (
              <div role="alert" className="text-sm rounded-lg bg-red-50 text-red-800 p-3">
                הקבוצה הזאת נותנת הרשאות ניהול של קיקלוק, ולכן אי אפשר להוסיף אליה מכאן.
              </div>
            )}
            <button
              onClick={() => navigator.clipboard.writeText(window.location.href).then(() => setCopied(true)).catch(() => {})}
              className="text-sm text-blue-700 hover:underline"
            >
              {copied ? 'הלינק הועתק' : 'העתקת לינק לקבוצה הזאת'}
            </button>
          </div>
        ) : (
          <>
            {quick.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {quick.map((g) => <button key={g.id} onClick={() => pickGroup(g)} className={chip}>{g.name}</button>)}
              </div>
            )}
            <form onSubmit={onSearch} className="flex gap-2">
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="חיפוש קבוצה" aria-label="חיפוש קבוצה" className={input} />
              <button disabled={busy || !search.trim()} className={button}>חיפוש</button>
            </form>
            {results && (results.length ? (
              <div className="flex flex-col gap-2">
                {results.map((g) => (
                  <button key={g.id} onClick={() => pickGroup(g)} className={chip}>
                    {g.name} <span dir="ltr" className="text-xs text-gray-500">{g.path}</span>
                  </button>
                ))}
              </div>
            ) : <p className="text-sm text-gray-600">לא נמצאה קבוצה בשם הזה.</p>)}
          </>
        )}
      </section>

      {group && (
        <section className="bg-white rounded-lg shadow p-4 sm:p-6 space-y-3">
          <h2 className="font-semibold">2. מייל</h2>
          <form onSubmit={onFind} className="flex gap-2">
            <input
              type="email" dir="ltr" autoCapitalize="none" autoCorrect="off" value={email}
              onChange={(e) => { setEmail(e.target.value); setFound(null); setMessage(null) }}
              placeholder="name@example.com" aria-label="מייל" className={input}
            />
            <button disabled={busy || !email.trim()} className={button}>איתור</button>
          </form>
          {found && found.length === 0 && (
            <p className="text-sm">אין בקיקלוק חשבון עם המייל הזה. צריך להתחבר איתו פעם אחת לאחד האתרים, ואז לחפש שוב.</p>
          )}
          {found && found.map(({ user, member }) => (
            <div key={user.id} className="flex items-center justify-between gap-3 border border-gray-200 rounded-lg p-3">
              <div className="min-w-0">
                <div className="font-medium">{[user.firstName, user.lastName].filter(Boolean).join(' ') || user.username}</div>
                <div dir="ltr" className="text-sm text-gray-500 break-all text-right">{user.email}</div>
                {user.enabled === false && <div className="text-sm text-red-700">החשבון מושבת בקיקלוק</div>}
              </div>
              {member
                ? <span className="text-green-700 text-sm shrink-0">בקבוצה</span>
                : <button onClick={() => onAdd(user)} disabled={busy || blocked} className={`${button} shrink-0`}>הוספה</button>}
            </div>
          ))}
        </section>
      )}

      {message && (
        <p role="status" className={`rounded-lg p-4 ${message.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{message.text}</p>
      )}
    </Shell>
  )
}
