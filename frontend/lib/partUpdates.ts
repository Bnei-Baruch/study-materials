import { getApiUrl } from '@/lib/api'
import { authFetch } from '@/lib/authFetch'

// Fields that PUT /api/parts/{id} overwrites. The request replaces all of them,
// so every request has to carry the full set.
const EDITABLE_FIELDS = [
  'title', 'description', 'part_number', 'order', 'sources', 'excerpts_link',
  'transcript_link', 'transcript_start_point', 'transcript_end_point',
  'lesson_link', 'program_link', 'reading_before_sleep_link',
  'lesson_preparation_link', 'lineup_for_hosts_link', 'recorded_lesson_date',
  'custom_links', 'show_updated_badge',
]

// Reads an event's parts in all languages. The live site caches this GET for
// about 30 seconds and a save does not clear it, so a unique query parameter is
// added to get what is in the database now.
export async function fetchFreshParts(eventId: string): Promise<any[]> {
  const res = await fetch(getApiUrl(`/events/${eventId}/parts?_=${Date.now()}`), { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load parts: ${res.status}`)
  const data = await res.json()
  return (data.parts || []).map((p: any) => ({ ...p, part_number: p.part_number ?? p.order }))
}

// A missing value, '', [] and false all mean "empty".
const comparable = (value: unknown) =>
  value == null || value === '' || value === false || (Array.isArray(value) && value.length === 0)
    ? ''
    : JSON.stringify(value)

// The editable fields the user changed since the editor was opened.
export function changedFields(original: any, edited: any): Record<string, any> {
  const changes: Record<string, any> = {}
  for (const field of EDITABLE_FIELDS) {
    if (comparable(original[field]) !== comparable(edited[field])) changes[field] = edited[field]
  }
  return changes
}

// Writes the changes on top of the current version of the part, so fields that
// someone else saved in the meantime are kept. `current` must come from
// fetchFreshParts.
export async function updatePart(current: any[], partId: string, changes: Record<string, any>): Promise<void> {
  const part = current.find(p => p.id === partId)
  if (!part) throw new Error('This part no longer exists. Reload the page.')

  const merged = { ...part, ...changes }
  const body: Record<string, any> = {}
  for (const field of EDITABLE_FIELDS) body[field] = merged[field]

  const res = await authFetch(getApiUrl(`/parts/${partId}`), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    throw new Error(`Failed to update ${part.language} version: ${res.status} ${await res.text()}`)
  }
}
