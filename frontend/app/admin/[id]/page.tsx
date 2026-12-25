'use client'

import { useState, useEffect } from 'react'
import { useParams } from 'next/navigation'
import { getApiUrl } from '@/lib/api'
import { formatEventDate, formatDateForInput } from '@/lib/dateUtils'
import Link from 'next/link'
import EventTypeBadge from '@/components/EventTypeBadge'
import PartForm from '@/components/PartForm'
import { SourceSearch } from '@/components/SourceSearch'
import LineupSelect from '@/components/LineupSelect'
import { 
  Mail, 
  ChevronLeft,
  Plus,
  GripVertical,
  Eye,
  EyeOff,
  Trash2,
  Edit3,
  Check,
  X,
  Calendar,
  Clock,
  Hash,
  Globe,
  Save,
  BookOpen,
  Video,
  FileText,
  Headphones,
  ChevronDown,
  ChevronUp,
  Link as LinkIcon,
  Search,
  ExternalLink,
  Copy,
} from 'lucide-react'
import ProtectedRoute from '@/components/ProtectedRoute'
import { useAuth } from '@/contexts/AuthContext'
import {
  DndContext,
  DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
} from '@dnd-kit/core'
import {
  SortableContext,
  useSortable,
  arrayMove,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

function SortablePartGroup({
  id,
  disabled,
  children,
}: {
  id: string
  disabled?: boolean
  children: (dragHandleProps: React.HTMLAttributes<HTMLElement>) => React.ReactNode
}) {
  const { setNodeRef, transform, transition, listeners, attributes, isDragging } = useSortable({
    id,
    disabled,
  })
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : 1,
        position: isDragging ? 'relative' : undefined,
        zIndex: isDragging ? 50 : undefined,
      }}
    >
      {children({ ...listeners, ...attributes })}
    </div>
  )
}

interface Event {
  id: string
  date: string
  start_time?: string
  end_time?: string
  end_date?: string
  parent_event_id?: string
  hide_from_lessons_tab?: boolean
  type: string
  number: number
  order: number
  titles?: {
    he?: string
    en?: string
    ru?: string
    es?: string
    de?: string
    it?: string
    fr?: string
    uk?: string
  }
  public: boolean
  created_at: string
}

interface Source {
  source_id: string
  source_title: string
  source_url: string
  page_number?: string
  start_point?: string
  end_point?: string
}

interface CustomLink {
  title: string
  url: string
}

interface PendingSync {
  title?: string
  description?: string
  date?: string
  part_number?: number
  order?: number
  lesson_link?: string
  transcript_link?: string
  lineup_for_hosts_link?: string
  program_link?: string
  recorded_lesson_date?: string
  reading_before_sleep_link?: string
  lesson_preparation_link?: string
  sources?: Source[]
  custom_links?: CustomLink[]
}

interface Part {
  id: string
  title: string
  description: string
  part_number: number
  order: number
  language: string
  part_type?: string // part type: 'live_lesson' or 'recorded_lesson'
  sources: Source[]
  excerpts_link?: string
  transcript_link?: string
  transcript_start_point?: string
  transcript_end_point?: string
  lesson_link?: string
  program_link?: string
  reading_before_sleep_link?: string
  lesson_preparation_link?: string
  recorded_lesson_link?: string
  recorded_lesson_date?: string
  lineup_for_hosts_link?: string
  custom_links?: CustomLink[]
  show_updated_badge?: boolean
  pending_sync?: PendingSync
}

// PendingSyncBadge: shown next to a field's read-mode display when bb-lineup
// has a newer value than what's live, because an operator's edit diverged
// from what the sync last wrote. Clicking it accepts lineup's value for just
// that field. Hidden while the part is open in the inline editor to avoid a
// race between an unsaved draft and this server-side accept call.
function PendingSyncBadge({
  part,
  field,
  isEditing,
  onAccept,
}: {
  part: Part
  field: string
  isEditing: boolean
  onAccept: (partId: string, field: string) => void
}) {
  const pendingValue = part.pending_sync?.[field as keyof PendingSync]
  if (pendingValue === undefined || pendingValue === null || isEditing) return null

  const preview = Array.isArray(pendingValue) ? `${pendingValue.length} item(s)` : String(pendingValue)

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onAccept(part.id, field)
      }}
      title={`Lineup has a newer value: "${preview}"`}
      className="ml-2 text-xs font-medium px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 hover:bg-amber-200 transition-colors"
    >
      ⟳ newer lineup value
    </button>
  )
}

export default function AdminEventDetailPage() {
  return (
    <ProtectedRoute>
      <AdminEventDetailPageContent />
    </ProtectedRoute>
  )
}

function AdminEventDetailPageContent() {
  const params = useParams()
  const eventId = params.id as string
  const { user, logout } = useAuth()

  const [event, setEvent] = useState<Event | null>(null)
  const [parts, setParts] = useState<Part[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showPartForm, setShowPartForm] = useState(false)
  const [selectedLanguage, setSelectedLanguage] = useState('ALL')
  const [editingPartId, setEditingPartId] = useState<string | null>(null)
  const [editedPart, setEditedPart] = useState<Part | null>(null)
  const [originalPart, setOriginalPart] = useState<Part | null>(null)
  const [editingEvent, setEditingEvent] = useState(false)
  const [showTitleEdit, setShowTitleEdit] = useState(false)
  const [editedTitles, setEditedTitles] = useState<{ [key: string]: string }>({})
  const [editingOrder, setEditingOrder] = useState(false)
  const [newOrder, setNewOrder] = useState(0)
  const [editingTimes, setEditingTimes] = useState(false)
  const [newStartTime, setNewStartTime] = useState('')
  const [newEndTime, setNewEndTime] = useState('')
  const [editEventDate, setEditEventDate] = useState('')
  const [editEventStartTime, setEditEventStartTime] = useState('')
  const [editEventEndTime, setEditEventEndTime] = useState('')
  const [editEventEndDate, setEditEventEndDate] = useState('')
  const [editParentEventId, setEditParentEventId] = useState('')
  const [editHideFromLessonsTab, setEditHideFromLessonsTab] = useState(false)
  const [editEventTitles, setEditEventTitles] = useState<{ [key: string]: string }>({})
  const [editEventType, setEditEventType] = useState('')
  const [availableEventTypes, setAvailableEventTypes] = useState<Array<{ id: string; name: string; titles: { [key: string]: string } }>>([])
  const [conventionEvents, setConventionEvents] = useState<Event[]>([])
  const [childSessions, setChildSessions] = useState<Event[]>([])
  const CONVENTION_TYPES = ['convention', 'holiday', 'special_event']
  const [emailSentAt, setEmailSentAt] = useState<string | null>(null)
  const [templates, setTemplates] = useState<Array<{ id: string; translations: { [key: string]: string }; visible: boolean }>>([])
  const [editingPartOrder, setEditingPartOrder] = useState<number | null>(null)
  const [editedParts, setEditedParts] = useState<{ [key: string]: Part }>({})
  const [originalParts, setOriginalParts] = useState<{ [key: string]: Part }>({})
  const [scrollToLangCode, setScrollToLangCode] = useState<string | null>(null)
  const [expandedPartOrders, setExpandedPartOrders] = useState<Set<number>>(new Set())
  const orderedLanguageCodes = ['he', 'en', 'ru', 'es', 'uk', 'de', 'it', 'fr', 'tr', 'pt-BR', 'bg', 'ka', 'hr', 'ro']

  // Initialize expanded parts when parts load
  useEffect(() => {
    if (parts.length > 0) {
      // Start with all parts collapsed (empty Set)
      setExpandedPartOrders(new Set())
    }
  }, [parts.length])

  useEffect(() => {
    // Scroll to the target language when editing opens
    if (scrollToLangCode && editingPartOrder !== null) {
      console.log('🔄 Scroll effect triggered:', { scrollToLangCode, editingPartOrder })
      // Add a delay to ensure DOM is rendered
      setTimeout(() => {
        const element = document.getElementById(`edit-${scrollToLangCode}`)
        console.log(`📍 Looking for element: edit-${scrollToLangCode}`, element)
        if (element) {
          console.log('✅ Found element, scrolling...')
          element.scrollIntoView({ behavior: 'smooth', block: 'start' })
        } else {
          console.log('❌ Element not found!')
          // Debug: log all elements with id starting with 'edit-'
          const allEditElements = document.querySelectorAll('[id^="edit-"]')
          console.log('Available edit elements:', Array.from(allEditElements).map(el => el.id))
        }
        setScrollToLangCode(null) // Reset after scrolling
      }, 200)
    }
  }, [scrollToLangCode, editingPartOrder])

  const languageNames: { [key: string]: string } = {
    he: '🇮🇱 עברית',
    en: '🇬🇧 English',
    ru: '🇷🇺 Русский',
    uk: '🇺🇦 Українська',
    es: '🇪🇸 Español',
    de: '🇩🇪 Deutsch',
    it: '🇮🇹 Italiano',
    fr: '🇫🇷 Français',
    tr: '🇹🇷 Türkçe',
    'pt-BR': '🇧🇷 Português',
    bg: '🇧🇬 Български',
    ka: '🇬🇪 ქართული',
    hr: '🇭🇷 Hrvatski',
    ro: '🇷🇴 Română',
  }

  const getDisplayNumber = (part: Part) => part.part_number

  const getColorClasses = (part: Part) => {
    const displayNum = getDisplayNumber(part)
    if (displayNum === 0) {
      return {
        bg: 'bg-purple-500',
        text: 'text-purple-700',
        border: 'border-purple-500',
        light: 'bg-purple-50',
      }
    }
    const colors = [
      { bg: 'bg-blue-500', text: 'text-blue-700', border: 'border-blue-500', light: 'bg-blue-50' },
      { bg: 'bg-green-500', text: 'text-green-700', border: 'border-green-500', light: 'bg-green-50' },
      { bg: 'bg-orange-500', text: 'text-orange-700', border: 'border-orange-500', light: 'bg-orange-50' },
    ]
    return colors[displayNum % colors.length]
  }


  useEffect(() => {
    fetchEventAndParts()
  }, [eventId, selectedLanguage])

  useEffect(() => {
    const fetchTemplates = async () => {
      try {
        const res = await fetch(getApiUrl('/templates'))
        if (res.ok) {
          const config = await res.json()
          const visibleTemplates = config.templates.filter((t: any) => t.visible)
          setTemplates(visibleTemplates)
        }
      } catch (err) {
        console.error('Failed to fetch templates:', err)
      }
    }
    fetchTemplates()
  }, [])


const acceptPendingSync = async (partId: string, field: string) => {
    try {
      const res = await fetch(getApiUrl(`/parts/${partId}/accept-pending/${field}`), {
        method: 'POST',
      })
      if (!res.ok) throw new Error(`Failed to accept pending ${field}`)
      await fetchEventAndParts()
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to accept pending value')
    }
  }

const fetchEventAndParts = async () => {
    try {
      // Fetch event
      const eventRes = await fetch(getApiUrl(`/events/${eventId}`))
      if (!eventRes.ok) {
        throw new Error('Event not found')
      }
      const eventData = await eventRes.json()
      setEvent(eventData)

      // Set email status if available
      if (eventData.email_sent_at) {
        setEmailSentAt(eventData.email_sent_at)
      }

      // Fetch event types for type dropdown
      const etRes = await fetch(getApiUrl('/event-types'))
      if (etRes.ok) {
        setAvailableEventTypes(await etRes.json())
      }

      // Fetch convention events for parent dropdown
      const conventionRes = await fetch(getApiUrl(`/events?types=convention,holiday,special_event&limit=200`))
      if (conventionRes.ok) {
        const conventionData = await conventionRes.json()
        setConventionEvents((conventionData.events || []).filter((e: Event) => e.id !== eventId))
      }

      // Fetch child sessions if this is a convention-type event
      if (['convention', 'holiday', 'special_event'].includes(eventData.type) && !eventData.parent_event_id) {
        const sessionsRes = await fetch(getApiUrl(`/events?parent_id=${eventId}&limit=200`))
        if (sessionsRes.ok) {
          const sessionsData = await sessionsRes.json()
          setChildSessions(sessionsData.events || [])
        }
      }

      // Fetch parts for this event with language filter
      // If selectedLanguage is 'ALL', fetch without language filter (get all languages)
      const languageParam = selectedLanguage === 'ALL' ? '' : `?language=${selectedLanguage}`
      const partsRes = await fetch(getApiUrl(`/events/${eventId}/parts${languageParam}`))
      if (partsRes.ok) {
        const partsData = await partsRes.json()
        const fetchedParts = (partsData.parts || []).map((p: Part) => ({ ...p, part_number: p.part_number ?? p.order }))
        setParts(fetchedParts)
        return fetchedParts
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred')
    } finally {
      setLoading(false)
    }
  }

  const startEdit = (part: Part) => {
    setEditingPartId(part.id)
    setEditedPart({...part})
    setOriginalPart({...part})
  }

  const startEditAll = (part: Part, scrollToLang?: string) => {
    // Group by order (unique sort position — the stable group key)
    const partsForGroup = parts.filter(p => p.order === part.order)
    const edited: { [key: string]: Part } = {}
    const original: { [key: string]: Part } = {}

    partsForGroup.forEach(p => {
      edited[p.language] = {...p}
      original[p.language] = {...p}
    })

    setEditingPartOrder(part.order)
    setEditedParts(edited)
    setOriginalParts(original)
    
    // Set scroll target if provided
    if (scrollToLang) {
      console.log('🎯 Setting scroll target to:', scrollToLang)
      setScrollToLangCode(scrollToLang)
    }
  }

  const cancelEdit = () => {
    setEditingPartId(null)
    setEditedPart(null)
    setOriginalPart(null)
  }

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return

    const sortedOrders = Array.from(new Set(parts.map(p => p.order))).sort((a, b) => a - b)
    const activeIndex = sortedOrders.indexOf(Number(active.id))
    const overIndex = sortedOrders.indexOf(Number(over.id))
    if (activeIndex === -1 || overIndex === -1) return

    const newSortedOrders = arrayMove(sortedOrders, activeIndex, overIndex)

    // Build update list: for each position that changed, update all parts in that group
    const updates: Array<{ part: Part; newOrder: number }> = []
    for (let i = 0; i < sortedOrders.length; i++) {
      if (sortedOrders[i] === newSortedOrders[i]) continue
      const groupParts = parts.filter(p => p.order === newSortedOrders[i])
      groupParts.forEach(p => updates.push({ part: p, newOrder: sortedOrders[i] }))
    }

    try {
      await Promise.all(
        updates.map(({ part, newOrder }) =>
          fetch(getApiUrl(`/parts/${part.id}`), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: part.title,
              description: part.description,
              part_number: part.part_number,
              order: newOrder,
              sources: part.sources,
              excerpts_link: part.excerpts_link || '',
              transcript_link: part.transcript_link || '',
              transcript_start_point: part.transcript_start_point || '',
              transcript_end_point: part.transcript_end_point || '',
              lesson_link: part.lesson_link || '',
              program_link: part.program_link || '',
              reading_before_sleep_link: part.reading_before_sleep_link || '',
              lesson_preparation_link: part.lesson_preparation_link || '',
              lineup_for_hosts_link: part.lineup_for_hosts_link || '',
              recorded_lesson_date: part.recorded_lesson_date || '',
              custom_links: part.custom_links || [],
              show_updated_badge: part.show_updated_badge || false,
            }),
          }).then(res => { if (!res.ok) throw new Error('Failed to reorder') })
        )
      )
      await fetchEventAndParts()
    } catch {
      await fetchEventAndParts()
    }
  }

  const togglePartExpanded = (order: number) => {
    const newExpanded = new Set(expandedPartOrders)
    if (newExpanded.has(order)) {
      newExpanded.delete(order)
    } else {
      newExpanded.add(order)
    }
    setExpandedPartOrders(newExpanded)
  }

  const hasChanges = () => {
    if (!editedPart || !originalPart) return false
    return JSON.stringify(editedPart) !== JSON.stringify(originalPart)
  }

  const updateEditedField = (field: keyof Part, value: any) => {
    if (editedPart) {
      setEditedPart({...editedPart, [field]: value})
    }
  }

  // Source management functions for edit mode
  const handleAddSourceInEdit = async (source: { source_id: string; source_title: string }) => {
    if (!editedPart) return

    try {
      // Fetch the source title in the part's language
      const response = await fetch(
        getApiUrl(`/sources/title?id=${source.source_id}&language=${editedPart.language}`)
      )
      const data = await response.json()

      const newSource: Source = {
        source_id: source.source_id,
        source_title: data.title,
        source_url: data.url,
        page_number: '',
      }

      updateEditedField('sources', [...editedPart.sources, newSource])
    } catch (error) {
      console.error('Failed to fetch source title:', error)
      alert('Failed to add source')
    }
  }

  const handleRemoveSourceInEdit = (index: number) => {
    if (!editedPart) return
    const updatedSources = editedPart.sources.filter((_, idx) => idx !== index)
    updateEditedField('sources', updatedSources)
  }

  const handleAddSourceInEdit_All = async (source: { source_id: string; source_title: string }, langCode: string, editedPart: Part) => {
    try {
      // Fetch the source title in the part's language
      const response = await fetch(
        getApiUrl(`/sources/title?id=${source.source_id}&language=${langCode}`)
      )
      const data = await response.json()

      const newSource: Source = {
        source_id: source.source_id,
        source_title: data.title,
        source_url: data.url,
        page_number: '',
      }

      const updated = {...editedPart, sources: [...editedPart.sources, newSource]}
      setEditedParts({...editedParts, [langCode]: updated})
    } catch (error) {
      console.error('Failed to fetch source title:', error)
      alert('Failed to add source')
    }
  }

  const handleUpdateSourceInEdit = (index: number, field: keyof Source, value: string) => {
    if (!editedPart) return
    const updatedSources = [...editedPart.sources]
    updatedSources[index] = { ...updatedSources[index], [field]: value }
    updateEditedField('sources', updatedSources)
  }

  const savePart = async () => {
    if (!editedPart) return

    try {
      // If order changed, update all sibling parts (same old order) to keep order in sync across languages
      if (originalPart) {
        const orderChanged = editedPart.order !== originalPart.order
        const partNumberChanged = editedPart.part_number !== originalPart.part_number

        if (orderChanged) {
          // Swap: move parts at the new position to the vacated old position
          const displaced = parts.filter(p => p.order === editedPart.order && p.order !== originalPart.order)
          for (const p of displaced) {
            const res = await fetch(getApiUrl(`/parts/${p.id}`), {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                title: p.title, description: p.description,
                part_number: p.part_number, order: originalPart.order,
                sources: p.sources, excerpts_link: p.excerpts_link || '',
                transcript_link: p.transcript_link || '', transcript_start_point: p.transcript_start_point || '', transcript_end_point: p.transcript_end_point || '',
                lesson_link: p.lesson_link || '',
                program_link: p.program_link || '', reading_before_sleep_link: p.reading_before_sleep_link || '',
                lesson_preparation_link: p.lesson_preparation_link || '', lineup_for_hosts_link: p.lineup_for_hosts_link || '',
                recorded_lesson_link: p.recorded_lesson_link || '', recorded_lesson_date: p.recorded_lesson_date || '',
                custom_links: p.custom_links || [], show_updated_badge: p.show_updated_badge || false,
              }),
            })
            if (!res.ok) throw new Error(`Failed to swap position for ${p.language} version`)
          }
        }

        if (orderChanged || partNumberChanged) {
          // Propagate position and part_number changes to all sibling language variants
          const siblings = parts.filter(p => p.order === originalPart.order && p.id !== editedPart.id)
          for (const sibling of siblings) {
            const res = await fetch(getApiUrl(`/parts/${sibling.id}`), {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                title: sibling.title, description: sibling.description,
                part_number: editedPart.part_number, order: editedPart.order,
                sources: sibling.sources, excerpts_link: sibling.excerpts_link || '',
                transcript_link: sibling.transcript_link || '', transcript_start_point: sibling.transcript_start_point || '', transcript_end_point: sibling.transcript_end_point || '',
                lesson_link: sibling.lesson_link || '',
                program_link: sibling.program_link || '', reading_before_sleep_link: sibling.reading_before_sleep_link || '',
                lesson_preparation_link: sibling.lesson_preparation_link || '', lineup_for_hosts_link: sibling.lineup_for_hosts_link || '',
                recorded_lesson_link: sibling.recorded_lesson_link || '', recorded_lesson_date: sibling.recorded_lesson_date || '',
                custom_links: sibling.custom_links || [], show_updated_badge: sibling.show_updated_badge || false,
              }),
            })
            if (!res.ok) throw new Error(`Failed to update ${sibling.language} version`)
          }
        }
      }

      const response = await fetch(getApiUrl(`/parts/${editedPart.id}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: editedPart.title,
          description: editedPart.description,
          part_number: editedPart.part_number,
          order: editedPart.order,
          sources: editedPart.sources,
          excerpts_link: editedPart.excerpts_link || '',
          transcript_link: editedPart.transcript_link || '',
          transcript_start_point: editedPart.transcript_start_point || '',
          transcript_end_point: editedPart.transcript_end_point || '',
          lesson_link: editedPart.lesson_link || '',
          program_link: editedPart.program_link || '',
          reading_before_sleep_link: editedPart.reading_before_sleep_link || '',
          lesson_preparation_link: editedPart.lesson_preparation_link || '',
          lineup_for_hosts_link: editedPart.lineup_for_hosts_link || '',
          recorded_lesson_link: editedPart.recorded_lesson_link || '',
          recorded_lesson_date: editedPart.recorded_lesson_date || '',
          custom_links: editedPart.custom_links || [],
          show_updated_badge: editedPart.show_updated_badge || false,
        }),
      })

      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed to update part: ${response.status} ${errorText}`)
      }

      // Refresh parts
      await fetchEventAndParts()
      cancelEdit()
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Failed to save part'
      alert(errorMsg)
      console.error('Save part error:', err)
    }
  }

  const saveAllParts = async () => {
    try {
      const newOrder = Object.values(editedParts)[0]?.order
      const oldOrder = editingPartOrder !== null
        ? Object.values(originalParts)[0]?.order
        : undefined

      // If position (order) changed, swap any parts currently occupying the new position
      if (newOrder !== undefined && oldOrder !== undefined && newOrder !== oldOrder) {
        const displaced = parts.filter(p => p.order === newOrder && !Object.values(editedParts).some(ep => ep.id === p.id))
        for (const p of displaced) {
          const res = await fetch(getApiUrl(`/parts/${p.id}`), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: p.title, description: p.description,
              part_number: p.part_number, order: oldOrder,
              sources: p.sources, excerpts_link: p.excerpts_link || '',
              transcript_link: p.transcript_link || '', transcript_start_point: p.transcript_start_point || '', transcript_end_point: p.transcript_end_point || '',
              lesson_link: p.lesson_link || '',
              program_link: p.program_link || '', reading_before_sleep_link: p.reading_before_sleep_link || '',
              lesson_preparation_link: p.lesson_preparation_link || '', lineup_for_hosts_link: p.lineup_for_hosts_link || '',
              recorded_lesson_link: p.recorded_lesson_link || '', recorded_lesson_date: p.recorded_lesson_date || '',
              custom_links: p.custom_links || [], show_updated_badge: p.show_updated_badge || false,
            }),
          })
          if (!res.ok) throw new Error(`Failed to swap position for ${p.language} version`)
        }
      }

      for (const [_, part] of Object.entries(editedParts)) {
        const response = await fetch(getApiUrl(`/parts/${part.id}`), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: part.title,
            description: part.description,
            part_number: part.part_number,
            order: part.order,
            sources: part.sources,
            excerpts_link: part.excerpts_link || '',
            transcript_link: part.transcript_link || '',
            transcript_start_point: part.transcript_start_point || '',
            transcript_end_point: part.transcript_end_point || '',
            lesson_link: part.lesson_link || '',
            program_link: part.program_link || '',
            reading_before_sleep_link: part.reading_before_sleep_link || '',
            lesson_preparation_link: part.lesson_preparation_link || '',
            lineup_for_hosts_link: part.lineup_for_hosts_link || '',
            recorded_lesson_link: part.recorded_lesson_link || '',
            recorded_lesson_date: part.recorded_lesson_date || '',
            custom_links: part.custom_links || [],
            show_updated_badge: part.show_updated_badge || false,
          }),
        })

        if (!response.ok) {
          const errorText = await response.text()
          throw new Error(`Failed to update ${part.language} version: ${response.status} ${errorText}`)
        }
      }

      setEditingPartOrder(null)
      setEditedParts({})
      setOriginalParts({})
      await fetchEventAndParts()
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Failed to save parts'
      alert(errorMsg)
      console.error('Save all parts error:', err)
    }
  }

  const deletePart = async (partId: string, partTitle: string, partLanguage: string) => {
    const isHebrew = partLanguage === 'he'
    const message = isHebrew 
      ? `Are you sure you want to delete "${partTitle}"?\n\nThis will delete this part in ALL languages.`
      : `Are you sure you want to delete "${partTitle}"?\n\nThis will only delete the ${partLanguage.toUpperCase()} version.`
    
    if (!confirm(message)) {
      return
    }

    try {
      const response = await fetch(getApiUrl(`/parts/${partId}`), {
        method: 'DELETE',
      })

      if (!response.ok) {
        throw new Error('Failed to delete part')
      }

      // Refresh parts
      await fetchEventAndParts()
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to delete part')
    }
  }

  const deleteAllLanguagesOfPart = async (orderVal: number, partTitle: string) => {
    if (!confirm(`Are you sure you want to delete ALL languages of "${partTitle}"?\n\nThis will delete this part in ALL languages.`)) {
      return
    }

    try {
      const toDelete = parts.filter(p => p.order === orderVal)
      for (const part of toDelete) {
        const response = await fetch(getApiUrl(`/parts/${part.id}`), {
          method: 'DELETE',
        })
        if (!response.ok) {
          throw new Error(`Failed to delete ${part.language} version`)
        }
      }

      setEditingPartOrder(null)
      setEditedParts({})
      setOriginalParts({})
      await fetchEventAndParts()
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to delete parts')
    }
  }

  const deleteEvent = async () => {
    if (!event) return
    
    if (!confirm(`Are you sure you want to delete this event?\n\nThis will delete the event and ALL its parts in ALL languages.`)) {
      return
    }

    try {
      const response = await fetch(getApiUrl(`/events/${eventId}`), {
        method: 'DELETE',
      })

      if (!response.ok) {
        throw new Error('Failed to delete event')
      }

      // Redirect to events list
      window.location.href = '/admin'
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to delete event')
    }
  }

  const duplicateEvent = async () => {
    if (!event) return
    
    const newDateStr = prompt('Enter new date for duplicated event (YYYY-MM-DD):', new Date().toISOString().split('T')[0])
    if (!newDateStr) return

    try {
      const response = await fetch(getApiUrl(`/events/${eventId}/duplicate`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          new_date: newDateStr,
        }),
      })

      if (!response.ok) {
        throw new Error('Failed to duplicate event')
      }

      const newEvent = await response.json()
      
      // Redirect to the new event
      window.location.href = `/admin/${newEvent.id}`
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to duplicate event')
    }
  }

  const togglePublic = async () => {
    if (!event) return

    try {
      const response = await fetch(getApiUrl(`/events/${eventId}/toggle-public`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          public: !event.public,
        }),
      })

      if (!response.ok) {
        throw new Error('Failed to toggle public status')
      }

      // Refresh event data
      await fetchEventAndParts()
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to toggle public status')
    }
  }

  const updateEventDetails = async (updates: any) => {
    if (!event) return

    try {
      const response = await fetch(getApiUrl(`/events/${eventId}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(updates),
      })

      if (!response.ok) {
        throw new Error('Failed to update event')
      }

      // Refresh event data
      await fetchEventAndParts()
      setEditingEvent(false)
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to update event')
    }
  }

  // Helper function to get default title for an event type in a specific language
  const getDefaultTitle = (eventType: string, lang: string): string => {
    const defaults: { [type: string]: { [lang: string]: string } } = {
      morning_lesson: {
        he: 'שיעור בוקר',
        en: 'Morning Lesson',
        ru: 'Утренний урок',
        es: 'Lección matutina',
        de: 'Morgenlektion',
        it: 'Lezione mattutina',
        fr: 'Leçon du matin',
        uk: 'Ранковий урок',
      },
      noon_lesson: {
        he: 'שיעור צהריים',
        en: 'Noon Lesson',
        ru: 'Дневной урок',
        es: 'Lección del mediodía',
        de: 'Mittagslektion',
        it: 'Lezione di mezzogiorno',
        fr: 'Leçon de midi',
        uk: 'Денний урок',
      },
      evening_lesson: {
        he: 'שיעור ערב',
        en: 'Evening Lesson',
        ru: 'Вечерний урок',
        es: 'Lección nocturna',
        de: 'Abendlektion',
        it: 'Lezione serale',
        fr: 'Leçon du soir',
        uk: 'Вечірній урок',
      },
      meal: {
        he: 'סעודה',
        en: 'Meal',
        ru: 'Трапеза',
        es: 'Comida',
        de: 'Mahlzeit',
        it: 'Pasto',
        fr: 'Repas',
        uk: 'Трапеза',
      },
      convention: {
        he: 'כנס',
        en: 'Convention',
        ru: 'Конгресс',
        es: 'Congreso',
        de: 'Kongress',
        it: 'Congresso',
        fr: 'Congrès',
        uk: 'Конгрес',
      },
      lecture: {
        he: 'הרצאה',
        en: 'Lecture',
        ru: 'Лекция',
        es: 'Conferencia',
        de: 'Vortrag',
        it: 'Conferenza',
        fr: 'Conférence',
        uk: 'Лекція',
      },
      other: {
        he: 'אחר',
        en: 'Other',
        ru: 'Другое',
        es: 'Otro',
        de: 'Andere',
        it: 'Altro',
        fr: 'Autre',
        uk: 'Інше',
      },
    }

    return defaults[eventType]?.[lang] || defaults['morning_lesson']?.[lang] || 'Event'
  }

  const startTitleEdit = () => {
    if (!event) return
    // Initialize with current titles or empty
    const currentTitles = event.titles || {}
    setEditedTitles(currentTitles)
    setShowTitleEdit(true)
  }

  const saveTitles = async () => {
    if (!event) return

    try {
      const response = await fetch(getApiUrl(`/events/${eventId}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          titles: editedTitles,
        }),
      })

      if (!response.ok) {
        throw new Error('Failed to update event titles')
      }

      // Refresh event data
      await fetchEventAndParts()
      setShowTitleEdit(false)
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to update titles')
    }
  }

  const startOrderEdit = () => {
    if (!event) return
    setNewOrder(event.order)
    setEditingOrder(true)
  }

  const saveOrder = async () => {
    if (!event) return

    try {
      const response = await fetch(getApiUrl(`/events/${eventId}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          order: newOrder,
        }),
      })

      if (!response.ok) {
        throw new Error('Failed to update event order')
      }

      // Refresh event data
      await fetchEventAndParts()
      setEditingOrder(false)
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to update order')
    }
  }

  const startTimesEdit = () => {
    if (!event) return
    setNewStartTime(event.start_time || '')
    setNewEndTime(event.end_time || '')
    setEditingTimes(true)
  }

  const saveTimes = async () => {
    if (!event) return

    try {
      const response = await fetch(getApiUrl(`/events/${eventId}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          start_time: newStartTime || undefined,
          end_time: newEndTime || undefined,
        }),
      })

      if (!response.ok) {
        throw new Error('Failed to update event times')
      }

      // Refresh event data
      await fetchEventAndParts()
      setEditingTimes(false)
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to update times')
    }
  }

  const handlePartCreated = async () => {
    setShowPartForm(false)
    setSelectedLanguage('ALL') // Switch to ALL view to show edit form for all languages
    const fetchedParts = await fetchEventAndParts() // Refresh the parts list and return fetched parts
    
    // Auto-open edit ALL view for the newly created part (highest order)
    if (fetchedParts && fetchedParts.length > 0) {
      const maxOrderPart = fetchedParts.reduce((max: Part, p: Part) => p.order > max.order ? p : max)
      startEditAll(maxOrderPart)
    }
  }

  const formatDate = (dateString: string) => {
    const date = new Date(dateString)
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jerusalem',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(date)
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-8">
        <div className="max-w-6xl mx-auto">
          <div className="text-center py-12">
            <div className="text-gray-600">Loading event...</div>
          </div>
        </div>
      </div>
    )
  }

  if (error || !event) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-8">
        <div className="max-w-6xl mx-auto">
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg">
            {error || 'Event not found'}
          </div>
          <Link href="/admin" className="inline-block mt-4 text-blue-600 hover:text-blue-700">
            ← Back to Events
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Sticky Header */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-50 shadow-sm">
        <div className="max-w-7xl mx-auto px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div>
                <h1 className="font-bold text-blue-900" style={{ fontSize: '16px' }}>
                  Study Materials Admin
                </h1>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-gray-700" style={{ fontSize: '14px' }}>
                {user?.name}
              </span>
              <button
                onClick={logout}
                className="px-4 py-2 text-red-600 hover:bg-red-50 rounded-lg transition"
              >
                Logout
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-6 py-6">
        {/* Back Button */}
        <button className="flex items-center gap-2 text-blue-600 hover:text-blue-800 mb-4 transition-colors" style={{ fontSize: '14px' }}>
          <ChevronLeft className="w-4 h-4" />
          <Link href="/admin" className="flex items-center gap-2">
            ← Back to Events
          </Link>
        </button>

        {/* Event Header Card */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 mb-6">
          <div className="p-6">
            {/* Title Row with Badges */}
            <div className="flex items-start justify-between mb-4">
              <div className="flex-1">
                <div className="flex items-center gap-3 mb-2">
                  <span className="px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-xs font-medium">
                    {event.type.replace('_', ' ').toUpperCase()}
                  </span>
                  <span className="px-3 py-1 bg-gray-100 text-gray-700 rounded-full text-xs font-medium">
                    Event #{event.number}
                  </span>
                </div>
                <h2 className="text-gray-900 mb-1" style={{ fontSize: '18px', fontWeight: '600' }}>
                  {editingEvent ? (
                    <input 
                      type="date" 
                      value={editEventDate}
                      onChange={(e) => setEditEventDate(e.target.value)}
                      className="border-2 border-blue-500 rounded px-2 py-1"
                      autoFocus
                    />
                  ) : (
                    formatDate(event.date)
                  )}
                </h2>
                <div className="flex items-center gap-4 text-gray-500 flex-wrap" style={{ fontSize: '13px' }}>
                  <div className="flex items-center gap-1">
                    <Clock className="w-4 h-4" />
                    <span>{event.start_time && event.end_time ? `${event.start_time} - ${event.end_time}` : 'Not set'}</span>
                  </div>
                  {event.end_date && (
                    <div className="flex items-center gap-1">
                      <Calendar className="w-4 h-4" />
                      <span>Until {event.end_date.split('T')[0]}</span>
                    </div>
                  )}
                  {event.parent_event_id && (
                    <div className="flex items-center gap-1 text-purple-600">
                      <LinkIcon className="w-4 h-4" />
                      <Link href={`/admin/${event.parent_event_id}`} className="underline hover:no-underline">Parent event</Link>
                    </div>
                  )}
                  {event.hide_from_lessons_tab && (
                    <div className="flex items-center gap-1 text-amber-600">
                      <EyeOff className="w-4 h-4" />
                      <span>Hidden from lessons tab</span>
                    </div>
                  )}
                  <div className="flex items-center gap-1">
                    <Hash className="w-4 h-4" />
                    <span>Display Order: {event.order}</span>
                  </div>
                  {emailSentAt && (
                    <div className="flex items-center gap-1">
                      <Mail className="w-4 h-4" />
                      <span>{new Date(emailSentAt).toLocaleDateString()}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Public/Private Toggle */}
              <button
                onClick={togglePublic}
                className={`px-4 py-2 rounded-lg border-2 transition-all flex items-center gap-2 ${
                  event.public
                    ? 'bg-green-50 border-green-500 text-green-700'
                    : 'bg-gray-50 border-gray-300 text-gray-600'
                }`}
                style={{ fontSize: '13px' }}
              >
                {event.public ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                <span>{event.public ? 'Public' : 'Private'}</span>
              </button>
            </div>

            {/* Event Actions Row */}
            <div className="pt-4 border-t border-gray-100 flex items-center justify-end">
              {/* Edit, Duplicate, Delete Buttons */}
              <div className="flex items-center gap-2">
                {editingEvent && (
                  <button
                    onClick={() => {
                      updateEventDetails({
                        date: editEventDate,
                        type: editEventType,
                        start_time: editEventStartTime || undefined,
                        end_time: editEventEndTime || undefined,
                        end_date: editEventEndDate || '',
                        parent_event_id: editParentEventId || '',
                        hide_from_lessons_tab: editHideFromLessonsTab,
                        titles: editEventTitles,
                      })
                    }}
                    className="px-3 py-1.5 rounded-lg border-2 border-green-500 bg-green-50 text-green-700 hover:bg-green-100 transition-all flex items-center gap-2"
                    style={{ fontSize: '12px' }}
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save</span>
                  </button>
                )}
                <button
                  onClick={() => {
                    if (editingEvent && event) {
                      setEditEventDate(event.date)
                      setEditEventStartTime(event.start_time || '')
                      setEditEventEndTime(event.end_time || '')
                      setEditEventEndDate(event.end_date ? formatDateForInput(event.end_date) : '')
                      setEditParentEventId(event.parent_event_id || '')
                      setEditHideFromLessonsTab(event.hide_from_lessons_tab || false)
                      setEditEventTitles(event.titles || {})
                      setEditEventType(event.type || '')
                    } else if (!editingEvent && event) {
                      setEditEventDate(formatDateForInput(event.date))
                      setEditEventStartTime(event.start_time || '')
                      setEditEventEndTime(event.end_time || '')
                      setEditEventEndDate(event.end_date ? formatDateForInput(event.end_date) : '')
                      setEditParentEventId(event.parent_event_id || '')
                      setEditHideFromLessonsTab(event.hide_from_lessons_tab || false)
                      setEditEventTitles(event.titles || {})
                      setEditEventType(event.type || '')
                    }
                    setEditingEvent(!editingEvent)
                  }}
                  className={`px-3 py-1.5 rounded-lg border-2 transition-all flex items-center gap-2 ${
                    editingEvent
                      ? 'border-gray-300 text-gray-600 hover:bg-gray-100'
                      : 'border-blue-300 text-blue-700 hover:bg-blue-50'
                  }`}
                  style={{ fontSize: '12px' }}
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{editingEvent ? 'Cancel' : 'Edit'}</span>
                </button>
                <button
                  onClick={duplicateEvent}
                  className="px-3 py-1.5 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors flex items-center gap-2"
                  style={{ fontSize: '12px' }}
                >
                  <Copy className="w-3.5 h-3.5" />
                  Duplicate
                </button>
                <button
                  onClick={deleteEvent}
                  className="px-3 py-1.5 border border-red-300 text-red-600 rounded-lg hover:bg-red-50 transition-colors flex items-center gap-2"
                  style={{ fontSize: '12px' }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Event
                </button>
              </div>
            </div>

            {/* Language Selector - Horizontal Pills */}
            <div className="pt-4 border-t border-gray-100">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-gray-600 text-xs font-medium mr-2">Select Language:</span>
                <button
                  onClick={() => setSelectedLanguage('ALL')}
                  className={`px-2.5 py-1.5 rounded transition-all text-xs font-medium ${
                    selectedLanguage === 'ALL'
                      ? 'bg-purple-600 text-white shadow-sm'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  ALL
                </button>
                {Object.entries(languageNames).map(([code, name]) => (
                  <button
                    key={code}
                    onClick={() => setSelectedLanguage(code)}
                    className={`px-2.5 py-1.5 rounded transition-all text-xs font-medium ${
                      selectedLanguage === code
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    {name.split(' ')[1]}
                  </button>
                ))}
              </div>
            </div>

            {/* Event Edit Mode */}
            {editingEvent && (
              <div className="pt-4 border-t border-gray-100">
                <h3 className="font-bold text-gray-900 mb-4">Edit Event Details</h3>
                <div className="space-y-4">
                  {/* Date */}
                  <div>
                    <label className="block text-gray-700 font-medium mb-2 text-xs">Event Date *</label>
                    <input
                      type="date"
                      value={editEventDate}
                      onChange={(e) => setEditEventDate(e.target.value)}
                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                    />
                  </div>

                  {/* Time */}
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-gray-700 font-medium mb-2 text-xs">Start Time</label>
                      <input
                        type="time"
                        value={editEventStartTime}
                        onChange={(e) => setEditEventStartTime(e.target.value)}
                        className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-gray-700 font-medium mb-2 text-xs">End Time</label>
                      <input
                        type="time"
                        value={editEventEndTime}
                        onChange={(e) => setEditEventEndTime(e.target.value)}
                        className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                      />
                    </div>
                  </div>

                  {/* Event Type */}
                  <div>
                    <label className="block text-gray-700 font-medium mb-2 text-xs">Event Type</label>
                    <select
                      value={editEventType}
                      onChange={(e) => setEditEventType(e.target.value)}
                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm bg-white"
                    >
                      {availableEventTypes.map((et) => (
                        <option key={et.id} value={et.name}>
                          {et.titles?.en || et.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* End Date — shown for convention types */}
                  {CONVENTION_TYPES.includes(editEventType) && (
                    <div>
                      <label className="block text-gray-700 font-medium mb-2 text-xs">End Date (for multi-day events)</label>
                      <input
                        type="date"
                        value={editEventEndDate}
                        onChange={(e) => setEditEventEndDate(e.target.value)}
                        className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                      />
                      <p className="text-xs text-gray-400 mt-1">Leave empty for single-day events</p>
                    </div>
                  )}

                  {/* Parent Convention */}
                  <div>
                    <label className="block text-gray-700 font-medium mb-2 text-xs">Parent Convention / Event</label>
                    <select
                      value={editParentEventId}
                      onChange={(e) => {
                        setEditParentEventId(e.target.value)
                        if (e.target.value && !editHideFromLessonsTab) {
                          setEditHideFromLessonsTab(true)
                        }
                      }}
                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm bg-white"
                    >
                      <option value="">— None (standalone event) —</option>
                      {conventionEvents.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.titles?.he || c.titles?.en || c.type} · {c.date.split('T')[0]}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-gray-400 mt-1">Setting a parent will auto-hide this event from the lessons tab</p>
                  </div>

                  {/* Hide from Lessons Tab */}
                  <div className="flex items-center gap-3">
                    <input
                      id="hide-from-lessons"
                      type="checkbox"
                      checked={editHideFromLessonsTab}
                      onChange={(e) => setEditHideFromLessonsTab(e.target.checked)}
                      className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    <label htmlFor="hide-from-lessons" className="text-gray-700 font-medium text-xs cursor-pointer">
                      Hide from Daily Lessons tab
                    </label>
                  </div>

                  {/* Titles by Language */}
                  <div>
                    <label className="block text-gray-700 font-medium mb-2 text-xs">Event Titles</label>
                    <div className="space-y-2">
                      {Object.entries(languageNames).map(([code, name]) => (
                        <div key={code}>
                          <label className="block text-gray-600 text-xs mb-1">{name}</label>
                          <input
                            type="text"
                            value={editEventTitles[code] || ''}
                            onChange={(e) => setEditEventTitles({...editEventTitles, [code]: e.target.value})}
                            placeholder={`Title in ${name}`}
                            className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sessions Section — shown for convention-type parent events */}
        {CONVENTION_TYPES.includes(event.type) && !event.parent_event_id && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 mb-6">
            <div className="p-5 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-gray-900" style={{ fontSize: '16px' }}>
                  Sessions ({childSessions.length})
                </h3>
                <p className="text-gray-500 mt-1" style={{ fontSize: '13px' }}>
                  Events linked to this convention as child sessions
                </p>
              </div>
              <Link
                href={`/admin/create?parent_id=${event.id}`}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2 text-sm"
              >
                <Plus className="w-4 h-4" />
                Add Session
              </Link>
            </div>

            {childSessions.length === 0 ? (
              <div className="p-6 text-center text-gray-400 text-sm">
                No sessions yet. Use &quot;Add Session&quot; to create linked events.
              </div>
            ) : (
              <div className="divide-y divide-gray-100">
                {childSessions
                  .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime() || (a.start_time || '').localeCompare(b.start_time || ''))
                  .map((session) => (
                    <div key={session.id} className="p-4 flex items-center gap-4">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 font-medium">
                            {session.type.replace('_', ' ')}
                          </span>
                          <span className="text-gray-900 font-medium text-sm">
                            {session.titles?.he || session.titles?.en || '—'}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 mt-1 text-xs text-gray-500">
                          <span>{session.date.split('T')[0]}</span>
                          {session.start_time && <span>{session.start_time}{session.end_time ? ` – ${session.end_time}` : ''}</span>}
                        </div>
                      </div>
                      {/* Visibility toggle */}
                      <button
                        title={session.hide_from_lessons_tab ? 'Hidden from lessons tab — click to show' : 'Visible in lessons tab — click to hide'}
                        onClick={async () => {
                          await fetch(getApiUrl(`/events/${session.id}`), {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ hide_from_lessons_tab: !session.hide_from_lessons_tab }),
                          })
                          const sessionsRes = await fetch(getApiUrl(`/events?parent_id=${event.id}&limit=200`))
                          if (sessionsRes.ok) {
                            const data = await sessionsRes.json()
                            setChildSessions(data.events || [])
                          }
                        }}
                        className={`p-1.5 rounded-lg border transition-colors ${
                          session.hide_from_lessons_tab
                            ? 'border-gray-200 text-gray-400 hover:border-blue-300 hover:text-blue-600'
                            : 'border-green-200 text-green-600 hover:border-red-300 hover:text-red-600'
                        }`}
                      >
                        {session.hide_from_lessons_tab ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                      <Link
                        href={`/admin/${session.id}`}
                        className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:border-blue-300 hover:text-blue-600 transition-colors"
                      >
                        <Edit3 className="w-4 h-4" />
                      </Link>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}

        {/* Parts Section — hidden for convention/holiday/special_event (use Sessions instead) */}
        {!CONVENTION_TYPES.includes(event.type) && <div className="bg-white rounded-xl shadow-sm border border-gray-200">
          {/* Header */}
          <div className="p-5 border-b border-gray-100 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-gray-900" style={{ fontSize: '16px' }}>
                Lesson Parts ({parts.length})
              </h3>
              <p className="text-gray-500 mt-1" style={{ fontSize: '13px' }}>
                Drag to reorder • Click to expand/collapse
              </p>
            </div>
            {!showPartForm && (
              <button
                onClick={() => setShowPartForm(true)}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2"
                style={{ fontSize: '14px' }}
              >
                <Plus className="w-4 h-4" />
                Add Part
              </button>
            )}
          </div>

          {/* Part Form */}
          {showPartForm && (
            <div className="p-6 bg-blue-50 border-t border-blue-200">
              <h3 className="text-lg font-semibold text-gray-800 mb-4">Create New Part</h3>
              <PartForm
                eventId={eventId}
                eventDate={event.date}
                existingParts={parts}
                onPartCreated={handlePartCreated}
                onCancel={() => setShowPartForm(false)}
              />
            </div>
          )}

          {/* ALL Languages View */}
          {selectedLanguage === 'ALL' ? (
            parts.length === 0 ? (
              <div className="text-center py-12 bg-gray-50">
                <p className="text-gray-500 mb-4">No parts yet for this event</p>
              </div>
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext
                items={Array.from(new Set(parts.map(p => p.order))).sort((a, b) => a - b).map(String)}
                strategy={verticalListSortingStrategy}
              >
              <div className="divide-y divide-gray-100">
                {/* Group parts by order (unique sort position) */}
                {Array.from(new Set(parts.map(p => p.order)))
                  .sort((a, b) => a - b)
                  .map((orderVal) => {
                  const partsForOrder = parts.filter(p => p.order === orderVal)
                  const firstPart = partsForOrder[0]
                  const partNumber = getDisplayNumber(firstPart)
                  const colors = getColorClasses(firstPart)
                  const isEditingThisOrder = editingPartOrder === orderVal

                  return (
                    <SortablePartGroup
                      key={`${orderVal}-group`}
                      id={String(orderVal)}
                      disabled={editingPartOrder !== null}
                    >
                    {(dragHandleProps) => (
                    <div>
                      {/* Header - Always visible */}
                      <div className={`p-4 flex items-center gap-4 transition ${isEditingThisOrder ? 'bg-blue-50 border-b-2 border-blue-500' : 'hover:bg-gray-50 border-b border-gray-100'}`}>
                        {/* Collapse Button */}
                        <button
                          onClick={() => togglePartExpanded(orderVal)}
                          className="text-gray-400 hover:text-gray-600 transition-colors"
                        >
                          {expandedPartOrders.has(orderVal) ? (
                            <ChevronUp className="w-5 h-5" />
                          ) : (
                            <ChevronDown className="w-5 h-5" />
                          )}
                        </button>

                        {/* Drag Handle */}
                        <button
                          {...dragHandleProps}
                          className="text-gray-400 hover:text-gray-600 cursor-grab active:cursor-grabbing touch-none"
                          onClick={e => e.stopPropagation()}
                        >
                          <GripVertical className="w-5 h-5" />
                        </button>

                        {/* Part Number Badge */}
                        <div className={`w-10 h-10 rounded-lg ${colors.bg} text-white flex items-center justify-center flex-shrink-0 shadow-sm font-bold`}>
                          {partNumber}
                        </div>

                        {/* Content - clickable to open edit */}
                        <div className="flex-1 min-w-0 cursor-pointer" onClick={() => !isEditingThisOrder && startEditAll(firstPart)}>
                          <h4 className={`font-bold ${colors.text}`} style={{ fontSize: '15px' }}>
                            {isEditingThisOrder ? 'Editing ALL languages...' : partsForOrder.find(p => p.language === 'he')?.title || firstPart.title}
                          </h4>
                          <p className="text-gray-500 text-xs">
                            {partsForOrder.length} language{partsForOrder.length !== 1 ? 's' : ''} • {firstPart.sources.length} source{firstPart.sources.length !== 1 ? 's' : ''} • {firstPart.custom_links?.length || 0} custom link{(firstPart.custom_links?.length || 0) !== 1 ? 's' : ''}
                          </p>
                        </div>

                        {/* Actions */}
                        {!isEditingThisOrder && (
                          <button
                            onClick={() => deleteAllLanguagesOfPart(orderVal, firstPart.title)}
                            className="p-2 hover:bg-white rounded-lg transition-colors text-red-600"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Preview - All Languages (when not editing) */}
                      {!isEditingThisOrder && expandedPartOrders.has(orderVal) && (
                        <div className="p-6 bg-gray-50 space-y-6 border-b border-gray-100">
                          {orderedLanguageCodes.map((langCode) => {
                            const langPart = partsForOrder.find(p => p.language === langCode)
                            if (!langPart) return null
                            
                            return (
                              <div key={`${orderVal}-${langCode}`} className="p-4 mb-4 border-2 border-gray-300 rounded-lg bg-white">
                                <div className="flex items-start justify-between mb-2">
                                  <h5 className="font-semibold text-gray-900" style={{ fontSize: '14px' }}>
                                    {languageNames[langCode]}
                                  </h5>
                                  <div className="flex gap-2">
                                    <button
                                      onClick={() => {
                                        console.log('🖱️ Edit button clicked for lang:', langCode, 'part:', langPart)
                                        startEditAll(langPart, langCode)
                                      }}
                                      className="p-2 hover:bg-blue-100 rounded-lg transition-colors text-blue-600"
                                      title="Edit all languages"
                                    >
                                      <Edit3 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </div>

                                {/* Title */}
                                <p className="text-gray-700 font-medium mb-2" style={{ fontSize: '13px' }}>
                                  {langPart.title}
                                  <PendingSyncBadge part={langPart} field="title" isEditing={isEditingThisOrder} onAccept={acceptPendingSync} />
                                </p>

                                {/* Description */}
                                {langPart.description && (
                                  <p className="text-gray-600 mb-3" style={{ fontSize: '13px' }}>
                                    {langPart.description}
                                    <PendingSyncBadge part={langPart} field="description" isEditing={isEditingThisOrder} onAccept={acceptPendingSync} />
                                  </p>
                                )}

                                {/* Quick Links */}
                                {partNumber !== 0 && (
                                  <div className="mb-3">
                                    <p className="text-gray-700 font-medium mb-2" style={{ fontSize: '12px' }}>Quick Links:</p>
                                    <div className="flex flex-wrap gap-2">
                                      {langPart.excerpts_link && (
                                        <a
                                          href={langPart.excerpts_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-xs hover:bg-blue-200 transition"
                                        >
                                          <FileText className="w-3 h-3" />
                                          Excerpts
                                        </a>
                                      )}
                                      {langPart.transcript_link && (
                                        <a
                                          href={langPart.transcript_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 px-3 py-1 bg-green-100 text-green-700 rounded-full text-xs hover:bg-green-200 transition"
                                        >
                                          <FileText className="w-3 h-3" />
                                          Transcript
                                        </a>
                                      )}
                                      {langPart.lesson_link && (
                                        <a
                                          href={langPart.lesson_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 px-3 py-1 bg-purple-100 text-purple-700 rounded-full text-xs hover:bg-purple-200 transition"
                                        >
                                          <BookOpen className="w-3 h-3" />
                                          Lesson
                                        </a>
                                      )}
                                      {langPart.program_link && (
                                        <a
                                          href={langPart.program_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 px-3 py-1 bg-orange-100 text-orange-700 rounded-full text-xs hover:bg-orange-200 transition"
                                        >
                                          <BookOpen className="w-3 h-3" />
                                          Program
                                        </a>
                                      )}
                                      {langPart.lineup_for_hosts_link && (
                                        <a
                                          href={langPart.lineup_for_hosts_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 px-3 py-1 bg-purple-100 text-purple-700 rounded-full text-xs hover:bg-purple-200 transition"
                                        >
                                          <LinkIcon className="w-3 h-3" />
                                          Lineup for Hosts
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {/* Preparation Links (order 0) */}
                                {partNumber === 0 && (
                                  <div className="mb-3">
                                    <p className="text-gray-700 font-medium mb-2" style={{ fontSize: '12px' }}>Quick Links:</p>
                                    <div className="flex flex-wrap gap-2">
                                      {langPart.reading_before_sleep_link && (
                                        <a
                                          href={langPart.reading_before_sleep_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 px-3 py-1 bg-indigo-100 text-indigo-700 rounded-full text-xs hover:bg-indigo-200 transition"
                                        >
                                          <FileText className="w-3 h-3" />
                                          Reading Before Sleep
                                        </a>
                                      )}
                                      {langPart.lesson_preparation_link && (
                                        <a
                                          href={langPart.lesson_preparation_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 px-3 py-1 bg-teal-100 text-teal-700 rounded-full text-xs hover:bg-teal-200 transition"
                                        >
                                          <BookOpen className="w-3 h-3" />
                                          Lesson Preparation
                                        </a>
                                      )}
                                      {langPart.lineup_for_hosts_link && (
                                        <a
                                          href={langPart.lineup_for_hosts_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 px-3 py-1 bg-purple-100 text-purple-700 rounded-full text-xs hover:bg-purple-200 transition"
                                        >
                                          <LinkIcon className="w-3 h-3" />
                                          Lineup for Hosts
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {/* Sources */}
                                {langPart.sources && langPart.sources.length > 0 && (
                                  <div className="mb-3">
                                    <p className="text-gray-700 font-medium mb-2" style={{ fontSize: '12px' }}>Sources:</p>
                                    <div className="space-y-1">
                                      {langPart.sources.map((source, idx) => (
                                        <div key={idx} className="flex items-start gap-2 text-xs">
                                          <BookOpen className="w-3 h-3 text-gray-400 flex-shrink-0 mt-0.5" />
                                          <div className="flex-1">
                                            <a
                                              href={source.source_url}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="text-blue-600 hover:text-blue-800 hover:underline"
                                            >
                                              {source.source_title}
                                            </a>
                                            {source.page_number && <span className="text-gray-600"> • p. {source.page_number}</span>}
                                            {source.start_point && <span className="text-gray-600"> • {source.start_point}</span>}
                                            {source.end_point && <span className="text-gray-600"> → {source.end_point}</span>}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {/* Custom Links */}
                                {langPart.custom_links && langPart.custom_links.length > 0 && (
                                  <div>
                                    <p className="text-gray-700 font-medium mb-2" style={{ fontSize: '12px' }}>Custom Links:</p>
                                    <div className="space-y-1">
                                      {langPart.custom_links.map((link, idx) => (
                                        <div key={idx} className="flex items-center gap-2 text-xs">
                                          <LinkIcon className="w-3 h-3 text-gray-400" />
                                          <a
                                            href={link.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-blue-600 hover:text-blue-800 hover:underline"
                                          >
                                            {link.title}
                                          </a>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}

                      {/* Edit View - All Languages (when editing) */}
                      {isEditingThisOrder && (
                        <div className="p-6 bg-gray-50 border-b border-gray-100 space-y-8">
                          {/* Part Number — global field (applies to all languages) */}
                          <div className="p-4 bg-blue-50 border-2 border-blue-200 rounded-lg flex items-center gap-8">
                            <div>
                              <label className="block text-gray-700 font-semibold mb-2 text-sm">Part Number</label>
                              <input
                                type="number"
                                min="0"
                                value={(Object.values(editedParts)[0] ?? firstPart).part_number}
                                onChange={(e) => {
                                  const val = parseInt(e.target.value) || 0
                                  const updated: { [key: string]: Part } = {}
                                  for (const [lang, p] of Object.entries(editedParts)) {
                                    updated[lang] = {...p, part_number: val}
                                  }
                                  setEditedParts(updated)
                                }}
                                className="w-24 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                              />
                              <p className="text-gray-400 text-xs mt-1">0 = Preparation</p>
                            </div>
                          </div>

                          {/* Edit fields for all languages */}
                          {orderedLanguageCodes.map((langCode) => {
                            const langPart = partsForOrder.find(p => p.language === langCode)
                            if (!langPart) return null
                            
                            const editedPart = editedParts[langCode] || langPart
                            const isRTL = langCode === 'he'

                            return (
                              <div id={`edit-${langCode}`} key={`edit-${langCode}`} className="space-y-4 p-4 mb-4 border-2 border-gray-300 rounded-lg bg-white">
                                <h5 className="font-semibold text-gray-900" style={{ fontSize: '14px' }}>
                                  {languageNames[langCode]}
                                </h5>

                                {/* Title */}
                                <div>
                                  <label className="block text-gray-700 font-medium mb-2 text-xs">Title *</label>
                                  <div className="flex gap-2 mb-2 flex-wrap">
                                    {templates.map((template) => (
                                      <button
                                        key={template.id}
                                        type="button"
                                        onClick={() => {
                                          const updated = {...editedPart, title: template.translations[langCode] || template.translations.en}
                                          setEditedParts({...editedParts, [langCode]: updated})
                                        }}
                                        className="px-3 py-1 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100 transition-colors text-xs border border-blue-200"
                                      >
                                        {template.translations[langCode] || template.translations.en}
                                      </button>
                                    ))}
                                  </div>
                                  <input
                                    type="text"
                                    value={editedPart.title}
                                    onChange={(e) => {
                                      const updated = {...editedPart, title: e.target.value}
                                      setEditedParts({...editedParts, [langCode]: updated})
                                    }}
                                    dir={isRTL ? 'rtl' : 'ltr'}
                                    className={`w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm ${isRTL ? 'text-right' : 'text-left'}`}
                                    placeholder="Or type custom title..."
                                  />
                                </div>

                                {/* Description */}
                                <div>
                                  <label className="block text-gray-700 font-medium mb-2 text-xs">Description</label>
                                  <textarea
                                    value={editedPart.description}
                                    onChange={(e) => {
                                      const updated = {...editedPart, description: e.target.value}
                                      setEditedParts({...editedParts, [langCode]: updated})
                                    }}
                                    rows={2}
                                    dir={isRTL ? 'rtl' : 'ltr'}
                                    className={`w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm resize-none ${isRTL ? 'text-right' : 'text-left'}`}
                                    placeholder="Brief description of the lesson part..."
                                  />
                                </div>

                                {/* Updated badge toggle */}
                                <div className="flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    id={`show-updated-badge-${langCode}`}
                                    checked={editedPart.show_updated_badge || false}
                                    onChange={(e) => {
                                      const updated = {...editedPart, show_updated_badge: e.target.checked}
                                      setEditedParts({...editedParts, [langCode]: updated})
                                    }}
                                    className="w-4 h-4 accent-amber-500"
                                  />
                                  <label htmlFor={`show-updated-badge-${langCode}`} className="text-xs text-gray-700 font-medium select-none cursor-pointer">
                                    Show "Updated" badge on public site
                                  </label>
                                </div>

                                {/* Recorded Lesson Date */}
                                {partNumber !== 0 && (
                                  <div>
                                    <label className="block text-gray-700 font-medium mb-2 text-xs">Original Lesson Date</label>
                                    <input
                                      type="date"
                                      value={editedPart.recorded_lesson_date ? new Date(editedPart.recorded_lesson_date).toISOString().split('T')[0] : ''}
                                      onChange={(e) => {
                                        const updated = {...editedPart, recorded_lesson_date: e.target.value ? new Date(e.target.value).toISOString() : ''}
                                        setEditedParts({...editedParts, [langCode]: updated})
                                      }}
                                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                    />
                                    <p className="text-gray-400 text-xs mt-1">Format: M/D/YYYY (e.g., 1/5/2003)</p>
                                  </div>
                                )}

                                {/* Quick Links for lesson parts (order !== 0) */}
                                {partNumber !== 0 && (
                                  <div>
                                    <label className="block text-gray-700 font-medium mb-3 text-xs">Quick Links</label>
                                    <div className="grid grid-cols-2 gap-3">
                                      <div>
                                        <label className="block text-gray-600 text-xs mb-1.5 font-medium">Excerpt Link</label>
                                        <div className="flex items-center gap-2">
                                          <input
                                            type="url"
                                            value={editedPart.excerpts_link || ''}
                                            onChange={(e) => {
                                              const updated = {...editedPart, excerpts_link: e.target.value}
                                              setEditedParts({...editedParts, [langCode]: updated})
                                            }}
                                            className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                            placeholder="https://..."
                                          />
                                          {editedPart.excerpts_link && (
                                            <a
                                              href={editedPart.excerpts_link}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                              title="Open link"
                                            >
                                              <ExternalLink className="w-4 h-4" />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                      <div>
                                        <label className="block text-gray-600 text-xs mb-1.5 font-medium">Transcript Link</label>
                                        <div className="flex items-center gap-2">
                                          <input
                                            type="url"
                                            value={editedPart.transcript_link || ''}
                                            onChange={(e) => {
                                              const updated = {...editedPart, transcript_link: e.target.value}
                                              setEditedParts({...editedParts, [langCode]: updated})
                                            }}
                                            className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                            placeholder="https://..."
                                          />
                                          {editedPart.transcript_link && (
                                            <a
                                              href={editedPart.transcript_link}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                              title="Open link"
                                            >
                                              <ExternalLink className="w-4 h-4" />
                                            </a>
                                          )}
                                        </div>
                                        <div className="grid grid-cols-2 gap-2 mt-2">
                                          <input
                                            type="text"
                                            value={editedPart.transcript_start_point || ''}
                                            onChange={(e) => setEditedParts({...editedParts, [langCode]: {...editedPart, transcript_start_point: e.target.value}})}
                                            className="px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                            placeholder="Start From"
                                          />
                                          <input
                                            type="text"
                                            value={editedPart.transcript_end_point || ''}
                                            onChange={(e) => setEditedParts({...editedParts, [langCode]: {...editedPart, transcript_end_point: e.target.value}})}
                                            className="px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                            placeholder="End Point"
                                          />
                                        </div>
                                      </div>
                                      <div>
                                        <label className="block text-gray-600 text-xs mb-1.5 font-medium">Lesson Link</label>
                                        <div className="flex items-center gap-2">
                                          <input
                                            type="url"
                                            value={editedPart.lesson_link || ''}
                                            onChange={(e) => {
                                              const updated = {...editedPart, lesson_link: e.target.value}
                                              setEditedParts({...editedParts, [langCode]: updated})
                                            }}
                                            className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                            placeholder="https://..."
                                          />
                                          {editedPart.lesson_link && (
                                            <a
                                              href={editedPart.lesson_link}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                              title="Open link"
                                            >
                                              <ExternalLink className="w-4 h-4" />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                      <div>
                                        <label className="block text-gray-600 text-xs mb-1.5 font-medium">Program Link</label>
                                        <div className="flex items-center gap-2">
                                          <input
                                            type="url"
                                            value={editedPart.program_link || ''}
                                            onChange={(e) => {
                                              const updated = {...editedPart, program_link: e.target.value}
                                              setEditedParts({...editedParts, [langCode]: updated})
                                            }}
                                            className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                            placeholder="https://..."
                                          />
                                          {editedPart.program_link && (
                                            <a
                                              href={editedPart.program_link}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                              title="Open link"
                                            >
                                              <ExternalLink className="w-4 h-4" />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                      <div>
                                        <label className="block text-gray-600 text-xs mb-1.5 font-medium">Lineup for the hosts</label>
                                        <div className="flex items-center gap-2">
                                          <LineupSelect
                                            value={editedPart.lineup_for_hosts_link || ''}
                                            onChange={(link) => {
                                              const updated = {...editedPart, lineup_for_hosts_link: link}
                                              setEditedParts({...editedParts, [langCode]: updated})
                                            }}
                                            className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                          />
                                          {editedPart.lineup_for_hosts_link && (
                                            <a
                                              href={editedPart.lineup_for_hosts_link}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                              title="Open link"
                                            >
                                              <ExternalLink className="w-4 h-4" />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Custom Links */}
                                {partNumber !== 0 && (
                                  <div>
                                    <div className="flex items-center justify-between mb-2">
                                      <label className="block text-gray-700 font-medium text-xs">Custom Links (Language-Specific)</label>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const updatedLinks = [...(editedPart.custom_links || []), { title: '', url: '' }]
                                          const updated = {...editedPart, custom_links: updatedLinks}
                                          setEditedParts({...editedParts, [langCode]: updated})
                                        }}
                                        className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-xs hover:bg-blue-200 transition-colors flex items-center gap-1"
                                      >
                                        <Plus className="w-3 h-3" />
                                        Add Link
                                      </button>
                                    </div>
                                    <div className="space-y-2">
                                      {editedPart.custom_links && editedPart.custom_links.length > 0 && (
                                        editedPart.custom_links.map((link, idx) => (
                                          <div key={idx} className="flex items-center gap-2">
                                            <input
                                              type="text"
                                              value={link.title}
                                              onChange={(e) => {
                                                const updatedLinks = [...(editedPart.custom_links || [])]
                                                updatedLinks[idx] = { ...updatedLinks[idx], title: e.target.value }
                                                const updated = {...editedPart, custom_links: updatedLinks}
                                                setEditedParts({...editedParts, [langCode]: updated})
                                              }}
                                              className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                              placeholder="Link title"
                                            />
                                            <input
                                              type="url"
                                              value={link.url}
                                              onChange={(e) => {
                                                const updatedLinks = [...(editedPart.custom_links || [])]
                                                updatedLinks[idx] = { ...updatedLinks[idx], url: e.target.value }
                                                const updated = {...editedPart, custom_links: updatedLinks}
                                                setEditedParts({...editedParts, [langCode]: updated})
                                              }}
                                              className="flex-[2] px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                              placeholder="https://..."
                                            />
                                            {link.url && (
                                              <a
                                                href={link.url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                                title="Open link"
                                              >
                                                <ExternalLink className="w-4 h-4" />
                                              </a>
                                            )}
                                            <button
                                              onClick={() => {
                                                const updatedLinks = editedPart.custom_links?.filter((_, i) => i !== idx) || []
                                                const updated = {...editedPart, custom_links: updatedLinks}
                                                setEditedParts({...editedParts, [langCode]: updated})
                                              }}
                                              className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                            >
                                              <X className="w-4 h-4" />
                                            </button>
                                          </div>
                                        ))
                                      )}
                                    </div>
                                  </div>
                                )}

                                {/* Preparation part special links (order === 0) */}
                                {partNumber === 0 && (
                                  <div>
                                    <label className="block text-gray-700 font-medium mb-3 text-xs">Quick Links</label>
                                    <div className="grid grid-cols-2 gap-3">
                                      <div>
                                        <label className="block text-gray-600 text-xs mb-1.5 font-medium">Reading Before Sleep</label>
                                        <div className="flex items-center gap-2">
                                          <input
                                            type="url"
                                            value={editedPart.reading_before_sleep_link || ''}
                                            onChange={(e) => {
                                              const updated = {...editedPart, reading_before_sleep_link: e.target.value}
                                              setEditedParts({...editedParts, [langCode]: updated})
                                            }}
                                            className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                            placeholder="https://..."
                                          />
                                          {editedPart.reading_before_sleep_link && (
                                            <a
                                              href={editedPart.reading_before_sleep_link}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                              title="Open link"
                                            >
                                              <ExternalLink className="w-4 h-4" />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                      <div>
                                        <label className="block text-gray-600 text-xs mb-1.5 font-medium">Lesson Preparation</label>
                                        <div className="flex items-center gap-2">
                                          <input
                                            type="url"
                                            value={editedPart.lesson_preparation_link || ''}
                                            onChange={(e) => {
                                              const updated = {...editedPart, lesson_preparation_link: e.target.value}
                                              setEditedParts({...editedParts, [langCode]: updated})
                                            }}
                                            className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                            placeholder="https://..."
                                          />
                                          {editedPart.lesson_preparation_link && (
                                            <a
                                              href={editedPart.lesson_preparation_link}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                              title="Open link"
                                            >
                                              <ExternalLink className="w-4 h-4" />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                      <div>
                                        <label className="block text-gray-600 text-xs mb-1.5 font-medium">Lineup for the hosts</label>
                                        <div className="flex items-center gap-2">
                                          <LineupSelect
                                            value={editedPart.lineup_for_hosts_link || ''}
                                            onChange={(link) => {
                                              const updated = {...editedPart, lineup_for_hosts_link: link}
                                              setEditedParts({...editedParts, [langCode]: updated})
                                            }}
                                            className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                          />
                                          {editedPart.lineup_for_hosts_link && (
                                            <a
                                              href={editedPart.lineup_for_hosts_link}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                              title="Open link"
                                            >
                                              <ExternalLink className="w-4 h-4" />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Sources Management */}
                                <div>
                                  <label className="block text-gray-700 font-medium mb-2 text-xs">Sources</label>
                                  
                                  {langCode === 'he' && (
                                    <div className="mb-3">
                                      <SourceSearch onSelect={(source) => {
                                        handleAddSourceInEdit_All(source, langCode, editedPart)
                                      }} />
                                    </div>
                                  )}

                                  {/* Existing sources */}
                                  {editedPart.sources && editedPart.sources.length > 0 && (
                                    <div className="space-y-2 mb-3">
                                      {editedPart.sources.map((source, idx) => (
                                        <div key={idx} className="flex items-start gap-2 p-3 bg-white border border-gray-200 rounded-lg">
                                          <BookOpen className="w-4 h-4 text-gray-400 flex-shrink-0 mt-1" />
                                          <div className="flex-1 min-w-0">
                                            <p className="text-sm text-gray-800 block truncate">
                                              {source.source_title}
                                            </p>
                                            <div className="mt-2 space-y-2">
                                              <input
                                                type="url"
                                                value={source.source_url || ''}
                                                onChange={(e) => {
                                                  const updatedSources = [...editedPart.sources]
                                                  updatedSources[idx] = { ...updatedSources[idx], source_url: e.target.value }
                                                  const updated = {...editedPart, sources: updatedSources}
                                                  setEditedParts({...editedParts, [langCode]: updated})
                                                }}
                                                className="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                                                placeholder="Source link (https://...)"
                                              />
                                              <input
                                                type="text"
                                                value={source.page_number || ''}
                                                onChange={(e) => {
                                                  const updatedSources = [...editedPart.sources]
                                                  updatedSources[idx] = { ...updatedSources[idx], page_number: e.target.value }
                                                  const updated = {...editedPart, sources: updatedSources}
                                                  setEditedParts({...editedParts, [langCode]: updated})
                                                }}
                                                className="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                                                placeholder="Page number (e.g., 42 or 15-17)"
                                              />
                                              <div className="grid grid-cols-2 gap-2">
                                                <input
                                                  type="text"
                                                  value={source.start_point || ''}
                                                  onChange={(e) => {
                                                    const updatedSources = [...editedPart.sources]
                                                    updatedSources[idx] = { ...updatedSources[idx], start_point: e.target.value }
                                                    const updated = {...editedPart, sources: updatedSources}
                                                    setEditedParts({...editedParts, [langCode]: updated})
                                                  }}
                                                  className="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                                                  placeholder="Start From"
                                                />
                                                <input
                                                  type="text"
                                                  value={source.end_point || ''}
                                                  onChange={(e) => {
                                                    const updatedSources = [...editedPart.sources]
                                                    updatedSources[idx] = { ...updatedSources[idx], end_point: e.target.value }
                                                    const updated = {...editedPart, sources: updatedSources}
                                                    setEditedParts({...editedParts, [langCode]: updated})
                                                  }}
                                                  className="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                                                  placeholder="End Point"
                                                />
                                              </div>
                                            </div>
                                          </div>
                                          <a 
                                            href={source.source_url} 
                                            target="_blank" 
                                            rel="noopener noreferrer" 
                                            className="p-1.5 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                            title={source.source_url}
                                          >
                                            <ExternalLink className="w-4 h-4" />
                                          </a>
                                          <button
                                            onClick={() => {
                                              const updatedSources = editedPart.sources.filter((_, i) => i !== idx)
                                              const updated = {...editedPart, sources: updatedSources}
                                              setEditedParts({...editedParts, [langCode]: updated})
                                            }}
                                            className="p-1.5 text-red-600 hover:bg-red-50 rounded transition-colors flex-shrink-0"
                                          >
                                            <X className="w-4 h-4" />
                                          </button>
                                        </div>
                                      ))}
                                    </div>
                                  )}

                                  {/* Empty state */}
                                  {!editedPart.sources || editedPart.sources.length === 0 ? (
                                    <div className="p-4 bg-white border-2 border-dashed border-gray-300 rounded-lg text-center">
                                      <BookOpen className="w-6 h-6 text-gray-400 mx-auto mb-2" />
                                      <p className="text-gray-500 text-xs">
                                        {langCode === 'he' ? 'No sources added yet. Search above to add sources.' : 'No sources added yet.'}
                                      </p>
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            )
                          })}

                          {/* Save/Cancel buttons */}
                          <div className="flex gap-3 pt-6 border-t border-gray-200">
                            <button
                              onClick={saveAllParts}
                              className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition"
                            >
                              Save All Languages
                            </button>
                            <button
                              onClick={() => {
                                setEditingPartOrder(null)
                                setEditedParts({})
                                setOriginalParts({})
                              }}
                              className="px-6 py-2.5 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-lg text-sm font-medium transition"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    )}
                    </SortablePartGroup>
                  )
                })}
              </div>
              </SortableContext>
              </DndContext>
            )
          ) : (
            /* Single Language View */
            parts.length === 0 && !showPartForm ? (
              <div className="text-center py-12 bg-gray-50">
                <p className="text-gray-500 mb-4">No parts yet for this event</p>
                <button
                  onClick={() => setShowPartForm(true)}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2 px-4 rounded-lg transition"
                >
                  Add First Part
                </button>
              </div>
            ) : parts.length > 0 ? (
              <div className="divide-y divide-gray-100">
                {parts.map((part) => {
                  const isEditing = editingPartId === part.id
                  const colors = getColorClasses(part)

                  return (
                    <div key={part.id}>
                      {/* Header - Always visible */}
                      <div className={`p-4 flex items-center gap-4 transition ${isEditing ? 'bg-blue-50 border-b-2 border-blue-500' : 'hover:bg-gray-50 border-b border-gray-100'}`}>
                        {/* Drag Handle */}
                        <button className="text-gray-400 hover:text-gray-600 cursor-grab active:cursor-grabbing">
                          <GripVertical className="w-5 h-5" />
                        </button>

                        {/* Part Number Badge */}
                        <div className={`w-10 h-10 rounded-lg ${colors.bg} text-white flex items-center justify-center flex-shrink-0 shadow-sm font-bold`}>
                          {part.part_number}
                        </div>

                        {/* Content - clickable to open edit */}
                        <div className="flex-1 min-w-0 cursor-pointer" onClick={() => !isEditing && startEdit(part)}>
                          <h4 className={`font-bold ${colors.text}`} style={{ fontSize: '15px' }}>
                            {isEditing ? 'Editing...' : part.title}
                          </h4>
                          <p className="text-gray-500 text-xs">
                            {part.sources.length} source{part.sources.length !== 1 ? 's' : ''} • {part.custom_links?.length || 0} custom link{(part.custom_links?.length || 0) !== 1 ? 's' : ''}
                          </p>
                        </div>

                        {/* Actions - Delete always visible */}
                        {!isEditing && (
                          <button
                            onClick={() => deletePart(part.id, part.title, part.language)}
                            className="p-2 hover:bg-white rounded-lg transition-colors text-red-600"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Preview View - Show all details when not editing */}
                      {!isEditing && (
                        <div className="p-4 mb-4 border-2 border-gray-300 rounded-lg bg-white m-4">
                          {/* Title */}
                          <p className="text-gray-700 font-medium mb-2" style={{ fontSize: '13px' }}>
                            {part.title}
                            <PendingSyncBadge part={part} field="title" isEditing={isEditing} onAccept={acceptPendingSync} />
                          </p>

                          {/* Description */}
                          {part.description && (
                            <p className="text-gray-600 mb-3" style={{ fontSize: '13px' }}>
                              {part.description}
                              <PendingSyncBadge part={part} field="description" isEditing={isEditing} onAccept={acceptPendingSync} />
                            </p>
                          )}

                          {/* Quick Links */}
                          {part.part_number !== 0 && (
                            <div className="mb-3">
                              <p className="text-gray-700 font-medium mb-2" style={{ fontSize: '12px' }}>Quick Links:</p>
                              <div className="flex flex-wrap gap-2">
                                {part.excerpts_link && (
                                  <a
                                    href={part.excerpts_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-xs hover:bg-blue-200 transition"
                                  >
                                    <FileText className="w-3 h-3" />
                                    Excerpts
                                  </a>
                                )}
                                {part.transcript_link && (
                                  <a
                                    href={part.transcript_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-3 py-1 bg-green-100 text-green-700 rounded-full text-xs hover:bg-green-200 transition"
                                  >
                                    <FileText className="w-3 h-3" />
                                    Transcript
                                  </a>
                                )}
                                {part.lesson_link && (
                                  <a
                                    href={part.lesson_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-3 py-1 bg-purple-100 text-purple-700 rounded-full text-xs hover:bg-purple-200 transition"
                                  >
                                    <BookOpen className="w-3 h-3" />
                                    Lesson
                                  </a>
                                )}
                                {part.program_link && (
                                  <a
                                    href={part.program_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-3 py-1 bg-orange-100 text-orange-700 rounded-full text-xs hover:bg-orange-200 transition"
                                  >
                                    <BookOpen className="w-3 h-3" />
                                    Program
                                  </a>
                                )}
                                {part.lineup_for_hosts_link && (
                                  <a
                                    href={part.lineup_for_hosts_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-3 py-1 bg-purple-100 text-purple-700 rounded-full text-xs hover:bg-purple-200 transition"
                                  >
                                    <LinkIcon className="w-3 h-3" />
                                    Lineup for Hosts
                                  </a>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Preparation Links (order 0) */}
                          {part.part_number === 0 && (
                            <div className="mb-3">
                              <p className="text-gray-700 font-medium mb-2" style={{ fontSize: '12px' }}>Quick Links:</p>
                              <div className="flex flex-wrap gap-2">
                                {part.reading_before_sleep_link && (
                                  <a
                                    href={part.reading_before_sleep_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-3 py-1 bg-indigo-100 text-indigo-700 rounded-full text-xs hover:bg-indigo-200 transition"
                                  >
                                    <FileText className="w-3 h-3" />
                                    Reading Before Sleep
                                  </a>
                                )}
                                {part.lesson_preparation_link && (
                                  <a
                                    href={part.lesson_preparation_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-3 py-1 bg-teal-100 text-teal-700 rounded-full text-xs hover:bg-teal-200 transition"
                                  >
                                    <BookOpen className="w-3 h-3" />
                                    Lesson Preparation
                                  </a>
                                )}
                                {part.lineup_for_hosts_link && (
                                  <a
                                    href={part.lineup_for_hosts_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-3 py-1 bg-purple-100 text-purple-700 rounded-full text-xs hover:bg-purple-200 transition"
                                  >
                                    <LinkIcon className="w-3 h-3" />
                                    Lineup for Hosts
                                  </a>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Sources */}
                          {part.sources && part.sources.length > 0 && (
                            <div className="mb-3">
                              <p className="text-gray-700 font-medium mb-2" style={{ fontSize: '12px' }}>Sources:</p>
                              <div className="space-y-1">
                                {part.sources.map((source, idx) => (
                                  <div key={idx} className="flex items-start gap-2 text-xs">
                                    <BookOpen className="w-3 h-3 text-gray-400 flex-shrink-0 mt-0.5" />
                                    <div className="flex-1">
                                      <a
                                        href={source.source_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-blue-600 hover:text-blue-800 hover:underline"
                                      >
                                        {source.source_title}
                                      </a>
                                      {source.page_number && <span className="text-gray-600"> • p. {source.page_number}</span>}
                                      {source.start_point && <span className="text-gray-600"> • {source.start_point}</span>}
                                      {source.end_point && <span className="text-gray-600"> → {source.end_point}</span>}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Custom Links */}
                          {part.custom_links && part.custom_links.length > 0 && (
                            <div>
                              <p className="text-gray-700 font-medium mb-2" style={{ fontSize: '12px' }}>Custom Links:</p>
                              <div className="space-y-1">
                                {part.custom_links.map((link, idx) => (
                                  <div key={idx} className="flex items-center gap-2 text-xs">
                                    <LinkIcon className="w-3 h-3 text-gray-400" />
                                    <a
                                      href={link.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-blue-600 hover:text-blue-800 hover:underline"
                                    >
                                      {link.title}
                                    </a>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Edit View - Only when editing */}
                      {isEditing && (
                        <div className="p-6 bg-gray-50 border-b border-gray-100">
                          <div className="space-y-4">
                            {/* Part Number & Part Type in grid */}
                            <div className="grid grid-cols-2 gap-4">
                              <div>
                                <label className="block text-gray-700 font-medium mb-2 text-xs">Part Number *</label>
                                <input
                                  type="number"
                                  min="0"
                                  value={editedPart ? editedPart.part_number : part.part_number}
                                  onChange={(e) => editedPart && updateEditedField('part_number', parseInt(e.target.value) || 0)}
                                  className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                />
                                <p className="text-gray-400 text-xs mt-1">0 = Preparation</p>
                              </div>
                              <div>
                                <label className="block text-gray-700 font-medium mb-2 text-xs">Part Type</label>
                                <select
                                  className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                >
                                  <option>Live Lesson</option>
                                  <option>Reading Before Sleep</option>
                                  <option>TES Lesson</option>
                                  <option>Zohar Reading</option>
                                </select>
                              </div>
                            </div>

                            {/* Title */}
                            <div>
                              <label className="block text-gray-700 font-medium mb-2 text-xs">Title *</label>
                              <div className="flex gap-2 mb-2 flex-wrap">
                                {templates.map((template) => (
                                  <button
                                    key={template.id}
                                    type="button"
                                    onClick={() => editedPart && updateEditedField('title', template.translations[editedPart.language] || template.translations.en)}
                                    className="px-3 py-1 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100 transition-colors text-xs border border-blue-200"
                                  >
                                    {template.translations[editedPart?.language || selectedLanguage] || template.translations.en}
                                  </button>
                                ))}
                              </div>
                              <input
                                type="text"
                                value={editedPart ? editedPart.title : part.title}
                                onChange={(e) => editedPart && updateEditedField('title', e.target.value)}
                                className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                placeholder="Or type custom title..."
                              />
                            </div>

                            {/* Description */}
                            <div>
                              <label className="block text-gray-700 font-medium mb-2 text-xs">Description</label>
                              <textarea
                                value={editedPart ? editedPart.description : part.description}
                                onChange={(e) => editedPart && updateEditedField('description', e.target.value)}
                                rows={2}
                                className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm resize-none"
                                placeholder="Brief description of the lesson part..."
                              />
                            </div>

                            {/* Recorded Lesson Date */}
                            {(editedPart ? editedPart.part_number : part.part_number) !== 0 && (
                              <div>
                                <label className="block text-gray-700 font-medium mb-2 text-xs">Original Lesson Date</label>
                                <input
                                  type="date"
                                  value={editedPart ? (editedPart.recorded_lesson_date ? new Date(editedPart.recorded_lesson_date).toISOString().split('T')[0] : '') : (part.recorded_lesson_date ? new Date(part.recorded_lesson_date).toISOString().split('T')[0] : '')}
                                  onChange={(e) => editedPart && updateEditedField('recorded_lesson_date', e.target.value ? new Date(e.target.value).toISOString() : '')}
                                  className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                />
                                <p className="text-gray-400 text-xs mt-1">Format: M/D/YYYY (e.g., 1/5/2003)</p>
                              </div>
                            )}

                            {/* Quick Links - 2-column grid */}
                            {(editedPart ? editedPart.part_number : part.part_number) !== 0 && (
                              <div>
                                <label className="block text-gray-700 font-medium mb-3 text-xs">Quick Links</label>
                                <div className="grid grid-cols-2 gap-3">
                                  <div>
                                    <label className="block text-gray-600 text-xs mb-1.5 font-medium">Excerpt Link</label>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="url"
                                        value={editedPart ? editedPart.excerpts_link || '' : part.excerpts_link || ''}
                                        onChange={(e) => editedPart && updateEditedField('excerpts_link', e.target.value)}
                                        className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm disabled:bg-gray-100 disabled:cursor-not-allowed"
                                        placeholder="https://..."
                                        
                                      />
                                      {(editedPart ? editedPart.excerpts_link : part.excerpts_link) && (
                                        <a
                                          href={editedPart ? editedPart.excerpts_link : part.excerpts_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                          title="Open link"
                                        >
                                          <ExternalLink className="w-4 h-4" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                  <div>
                                    <label className="block text-gray-600 text-xs mb-1.5 font-medium">Transcript Link</label>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="url"
                                        value={editedPart ? editedPart.transcript_link || '' : part.transcript_link || ''}
                                        onChange={(e) => editedPart && updateEditedField('transcript_link', e.target.value)}
                                        className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm disabled:bg-gray-100 disabled:cursor-not-allowed"
                                        placeholder="https://..."
                                        
                                      />
                                      {(editedPart ? editedPart.transcript_link : part.transcript_link) && (
                                        <a
                                          href={editedPart ? editedPart.transcript_link : part.transcript_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                          title="Open link"
                                        >
                                          <ExternalLink className="w-4 h-4" />
                                        </a>
                                      )}
                                    </div>
                                    <div className="grid grid-cols-2 gap-2 mt-2">
                                      <input
                                        type="text"
                                        value={editedPart ? editedPart.transcript_start_point || '' : part.transcript_start_point || ''}
                                        onChange={(e) => editedPart && updateEditedField('transcript_start_point', e.target.value)}
                                        className="px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                        placeholder="Start From"
                                      />
                                      <input
                                        type="text"
                                        value={editedPart ? editedPart.transcript_end_point || '' : part.transcript_end_point || ''}
                                        onChange={(e) => editedPart && updateEditedField('transcript_end_point', e.target.value)}
                                        className="px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                        placeholder="End Point"
                                      />
                                    </div>
                                  </div>
                                  <div>
                                    <label className="block text-gray-600 text-xs mb-1.5 font-medium">Lesson Link</label>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="url"
                                        value={editedPart ? editedPart.lesson_link || '' : part.lesson_link || ''}
                                        onChange={(e) => editedPart && updateEditedField('lesson_link', e.target.value)}
                                        className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm disabled:bg-gray-100 disabled:cursor-not-allowed"
                                        placeholder="https://..."
                                        
                                      />
                                      {(editedPart ? editedPart.lesson_link : part.lesson_link) && (
                                        <a
                                          href={editedPart ? editedPart.lesson_link : part.lesson_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                          title="Open link"
                                        >
                                          <ExternalLink className="w-4 h-4" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                  <div>
                                    <label className="block text-gray-600 text-xs mb-1.5 font-medium">Program Link</label>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="url"
                                        value={editedPart ? editedPart.program_link || '' : part.program_link || ''}
                                        onChange={(e) => editedPart && updateEditedField('program_link', e.target.value)}
                                        className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm disabled:bg-gray-100 disabled:cursor-not-allowed"
                                        placeholder="https://..."
                                        
                                      />
                                      {(editedPart ? editedPart.program_link : part.program_link) && (
                                        <a
                                          href={editedPart ? editedPart.program_link : part.program_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                          title="Open link"
                                        >
                                          <ExternalLink className="w-4 h-4" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                  <div>
                                    <label className="block text-gray-600 text-xs mb-1.5 font-medium">Lineup for the hosts</label>
                                    <div className="flex items-center gap-2">
                                      <LineupSelect
                                        value={editedPart ? editedPart.lineup_for_hosts_link || '' : part.lineup_for_hosts_link || ''}
                                        onChange={(link) => editedPart && updateEditedField('lineup_for_hosts_link', link)}
                                        className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm disabled:bg-gray-100 disabled:cursor-not-allowed"
                                      />
                                      {(editedPart ? editedPart.lineup_for_hosts_link : part.lineup_for_hosts_link) && (
                                        <a
                                          href={editedPart ? editedPart.lineup_for_hosts_link : part.lineup_for_hosts_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                          title="Open link"
                                        >
                                          <ExternalLink className="w-4 h-4" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Custom Links */}
                            {(editedPart ? editedPart.part_number : part.part_number) !== 0 && editingPartId === part.id && editedPart && (
                              <div>
                                <div className="flex items-center justify-between mb-2">
                                  <label className="block text-gray-700 font-medium text-xs">Custom Links (Language-Specific)</label>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const updatedLinks = [...(editedPart.custom_links || []), { title: '', url: '' }]
                                      updateEditedField('custom_links', updatedLinks)
                                    }}
                                    className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-xs hover:bg-blue-200 transition-colors flex items-center gap-1"
                                  >
                                    <Plus className="w-3 h-3" />
                                    Add Link
                                  </button>
                                </div>
                                <div className="space-y-2">
                                  {editedPart.custom_links && editedPart.custom_links.length > 0 && (
                                    editedPart.custom_links.map((link, idx) => (
                                      <div key={idx} className="flex items-center gap-2">
                                        <input
                                          type="text"
                                          value={link.title}
                                          onChange={(e) => {
                                            const updatedLinks = [...(editedPart.custom_links || [])]
                                            updatedLinks[idx] = { ...updatedLinks[idx], title: e.target.value }
                                            updateEditedField('custom_links', updatedLinks)
                                          }}
                                          className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                          placeholder="Link title"
                                        />
                                        <input
                                          type="url"
                                          value={link.url}
                                          onChange={(e) => {
                                            const updatedLinks = [...(editedPart.custom_links || [])]
                                            updatedLinks[idx] = { ...updatedLinks[idx], url: e.target.value }
                                            updateEditedField('custom_links', updatedLinks)
                                          }}
                                          className="flex-[2] px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm"
                                          placeholder="https://..."
                                        />
                                        {link.url && (
                                          <a
                                            href={link.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                            title="Open link"
                                          >
                                            <ExternalLink className="w-4 h-4" />
                                          </a>
                                        )}
                                        <button
                                          onClick={() => {
                                            const updatedLinks = editedPart.custom_links?.filter((_, i) => i !== idx) || []
                                            updateEditedField('custom_links', updatedLinks)
                                          }}
                                          className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                        >
                                          <X className="w-4 h-4" />
                                        </button>
                                      </div>
                                    ))
                                  )}
                                </div>
                              </div>
                            )}

                            {/* Preparation part special links */}
                            {(editedPart ? editedPart.part_number : part.part_number) === 0 && (
                              <div>
                                <label className="block text-gray-700 font-medium mb-3 text-xs">Quick Links</label>
                                <div className="grid grid-cols-2 gap-3">
                                  <div>
                                    <label className="block text-gray-600 text-xs mb-1.5 font-medium">Reading Before Sleep</label>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="url"
                                        value={editedPart ? editedPart.reading_before_sleep_link || '' : part.reading_before_sleep_link || ''}
                                        onChange={(e) => editedPart && updateEditedField('reading_before_sleep_link', e.target.value)}
                                        className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm disabled:bg-gray-100 disabled:cursor-not-allowed"
                                        placeholder="https://..."
                                        
                                      />
                                      {(editedPart ? editedPart.reading_before_sleep_link : part.reading_before_sleep_link) && (
                                        <a
                                          href={editedPart ? editedPart.reading_before_sleep_link : part.reading_before_sleep_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                          title="Open link"
                                        >
                                          <ExternalLink className="w-4 h-4" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                  <div>
                                    <label className="block text-gray-600 text-xs mb-1.5 font-medium">Lesson Preparation</label>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="url"
                                        value={editedPart ? editedPart.lesson_preparation_link || '' : part.lesson_preparation_link || ''}
                                        onChange={(e) => editedPart && updateEditedField('lesson_preparation_link', e.target.value)}
                                        className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm disabled:bg-gray-100 disabled:cursor-not-allowed"
                                        placeholder="https://..."
                                        
                                      />
                                      {(editedPart ? editedPart.lesson_preparation_link : part.lesson_preparation_link) && (
                                        <a
                                          href={editedPart ? editedPart.lesson_preparation_link : part.lesson_preparation_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                          title="Open link"
                                        >
                                          <ExternalLink className="w-4 h-4" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                  <div>
                                    <label className="block text-gray-600 text-xs mb-1.5 font-medium">Lineup for the hosts</label>
                                    <div className="flex items-center gap-2">
                                      <LineupSelect
                                        value={editedPart ? editedPart.lineup_for_hosts_link || '' : part.lineup_for_hosts_link || ''}
                                        onChange={(link) => editedPart && updateEditedField('lineup_for_hosts_link', link)}
                                        className="flex-1 px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-blue-500 focus:outline-none text-sm disabled:bg-gray-100 disabled:cursor-not-allowed"
                                      />
                                      {(editedPart ? editedPart.lineup_for_hosts_link : part.lineup_for_hosts_link) && (
                                        <a
                                          href={editedPart ? editedPart.lineup_for_hosts_link : part.lineup_for_hosts_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-2 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                          title="Open link"
                                        >
                                          <ExternalLink className="w-4 h-4" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Sources Management */}
                            <div>
                              <label className="block text-gray-700 font-medium mb-2 text-xs">Sources</label>
                              
                              {(editedPart ? editedPart.language : part.language) === 'he' && editingPartId === part.id && (
                                <div className="mb-3">
                                  <SourceSearch onSelect={handleAddSourceInEdit} />
                                </div>
                              )}

                              {/* Existing sources */}
                              {(editedPart ? editedPart.sources : part.sources) && (editedPart ? editedPart.sources : part.sources).length > 0 && (
                                <div className="space-y-2 mb-3">
                                  {(editedPart ? editedPart.sources : part.sources).map((source, idx) => (
                                    <div key={idx} className="flex items-start gap-2 p-3 bg-white border border-gray-200 rounded-lg">
                                      <BookOpen className="w-4 h-4 text-gray-400 flex-shrink-0 mt-1" />
                                      <div className="flex-1 min-w-0">
                                        <p className="text-sm text-gray-800 block truncate">
                                          {source.source_title}
                                        </p>
                                        <div className="mt-2 space-y-2">
                                          <input
                                            type="url"
                                            value={source.source_url || ''}
                                            onChange={(e) => handleUpdateSourceInEdit(idx, 'source_url', e.target.value)}
                                            className="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                                            placeholder="Source link (https://...)"
                                          />
                                          <input
                                            type="text"
                                            value={source.page_number || ''}
                                            onChange={(e) => handleUpdateSourceInEdit(idx, 'page_number', e.target.value)}
                                            className="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                                            placeholder="Page number (e.g., 42 or 15-17)"
                                          />
                                          <div className="grid grid-cols-2 gap-2">
                                            <input
                                              type="text"
                                              value={source.start_point || ''}
                                              onChange={(e) => handleUpdateSourceInEdit(idx, 'start_point', e.target.value)}
                                              className="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                                              placeholder="Start From"
                                            />
                                            <input
                                              type="text"
                                              value={source.end_point || ''}
                                              onChange={(e) => handleUpdateSourceInEdit(idx, 'end_point', e.target.value)}
                                              className="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                                              placeholder="End Point"
                                            />
                                          </div>
                                        </div>
                                      </div>
                                      <a 
                                        href={source.source_url} 
                                        target="_blank" 
                                        rel="noopener noreferrer" 
                                        className="p-1.5 text-gray-400 hover:text-blue-600 transition-colors flex-shrink-0"
                                        title={source.source_url}
                                      >
                                        <ExternalLink className="w-4 h-4" />
                                      </a>
                                      <button
                                        onClick={() => handleRemoveSourceInEdit(idx)}
                                        className="p-1.5 text-red-600 hover:bg-red-50 rounded transition-colors flex-shrink-0"
                                      >
                                        <X className="w-4 h-4" />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Empty state */}
                              {!(editedPart ? editedPart.sources : part.sources) || (editedPart ? editedPart.sources : part.sources).length === 0 ? (
                                <div className="p-4 bg-white border-2 border-dashed border-gray-300 rounded-lg text-center">
                                  <BookOpen className="w-6 h-6 text-gray-400 mx-auto mb-2" />
                                  <p className="text-gray-500 text-xs">
                                    {(editedPart ? editedPart.language : part.language) === 'he' && editingPartId === part.id ? 'No sources added yet. Search above to add sources.' : 'No sources added yet.'}
                                  </p>
                                </div>
                              ) : null}
                            </div>
                            
                            {/* Action buttons */}
                            <div className="flex gap-3 pt-4 border-t border-gray-200">
                              <button
                                onClick={savePart}
                                disabled={!hasChanges()}
                                className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white rounded-lg text-sm font-medium transition"
                              >
                                Save
                              </button>
                              <button
                                onClick={cancelEdit}
                                className="px-6 py-2.5 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-lg text-sm font-medium transition"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : null
          )}
        </div>}
      </div>
    </div>
  )
}