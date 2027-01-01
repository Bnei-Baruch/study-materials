package api

import (
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/Bnei-Baruch/study-material-service/storage"
	"go.mongodb.org/mongo-driver/bson"
)

const externalEventsURL = "https://events.kli.one/api/events"

// regularEventsHorizonDays caps how far ahead "regular" (daily lesson/meal) events
// are imported. The external feed pre-expands recurrence out to ~5 years, so without
// a horizon a single sync would create thousands of far-future rows.
const regularEventsHorizonDays = 30

// externalTypeMap maps events.kli.one parent/container types to local event types.
// "regular" is handled separately by resolveRegularType, since it needs per-row
// keyword matching rather than a single fixed mapping.
var externalTypeMap = map[string]string{
	"conference": "convention",
	"holiday":    "holiday",
	"special":    "special_event",
}

// regularTypeKeywords maps a keyword (matched against the English title,
// case-insensitive, first match wins) to a local EventType slug.
var regularTypeKeywords = []struct {
	keyword  string
	typeName string
}{
	{"meal", "meal"},
	{"zohar", "zohar_lesson"},
	{"studying from the sources", "studying_from_the_sources"},
	{"morning lesson", "morning_lesson"},
	{"afternoon lesson", "noon_lesson"},
	{"noon lesson", "noon_lesson"},
	{"evening lesson", "evening_lesson"},
}

type externalEvent struct {
	ID        string            `json:"id"`
	Type      string            `json:"type"`
	Date      string            `json:"date"`
	EndDate   string            `json:"endDate"`
	StartTime string            `json:"startTime"`
	EndTime   string            `json:"endTime"`
	Title     map[string]string `json:"title"`
	ParentID  string            `json:"parentId"`
	Private   bool              `json:"private"`
}

func hasHebrewTitle(ext externalEvent) bool {
	return strings.TrimSpace(ext.Title["he"]) != ""
}

// isNotBroadcast reports whether the Hebrew title marks the row as not
// livestreamed (e.g. "תפילה (לא משודר)"). The English title is too
// inconsistent/sparse in the feed to rely on for this check.
func isNotBroadcast(ext externalEvent) bool {
	he := ext.Title["he"]
	return strings.Contains(he, "לא משודר") || strings.Contains(he, "אין שידור")
}

// normalizePortugueseTitleKey rewrites events.kli.one's "pt" title key to the
// "pt-BR" code this app uses everywhere else (LessonPart.Language, EventType
// seed titles, templates.json) — left as-is, every event synced from the feed
// would carry a Portuguese title no widget/admin page ever looks up, silently
// falling back to Hebrew instead.
func normalizePortugueseTitleKey(title map[string]string) {
	if v, ok := title["pt"]; ok {
		if _, hasPtBR := title["pt-BR"]; !hasPtBR {
			title["pt-BR"] = v
		}
		delete(title, "pt")
	}
}

// normalizeTime zero-pads an "H:MM"/"HH:MM" time string to "HH:MM". The feed is
// inconsistent about padding (e.g. "2:40" vs "02:40"), which breaks any plain
// string comparison/sort downstream.
func normalizeTime(t string) string {
	h, m, ok := strings.Cut(t, ":")
	if !ok || len(h) == 0 || len(h) > 2 {
		return t
	}
	if len(h) == 1 {
		h = "0" + h
	}
	return h + ":" + m
}

// slotKey identifies a specific lesson/meal slot by date+type+start_time, used to
// detect a pre-existing, manually-created event that represents the same
// real-world slot as an incoming external row (so sync adopts it instead of
// creating a visual duplicate).
func slotKey(date time.Time, eventType, startTime string) string {
	return date.Format("2006-01-02") + "|" + eventType + "|" + startTime
}

// resolveRegularType maps a "regular" external event's English title to a local
// EventType slug, verifying the type actually exists in the DB and falling back
// to "other" otherwise (types are admin-managed and can be renamed/removed).
func resolveRegularType(a *App, titleEn string) string {
	t := strings.ToLower(titleEn)
	for _, m := range regularTypeKeywords {
		if strings.Contains(t, m.keyword) {
			if _, err := a.eventTypeStore.GetEventTypeByName(m.typeName); err == nil {
				return m.typeName
			}
			break
		}
	}
	return "other"
}

// replacementKey identifies an event by date+type+Hebrew title. It is how a row
// that was deleted from the calendar and created again (new ID, often a new
// time) is recognised as the event we already have.
func replacementKey(date time.Time, eventType, titleHe string) string {
	return date.Format("2006-01-02") + "|" + eventType + "|" + strings.TrimSpace(titleHe)
}

// SyncExternalEvents fetches events from events.kli.one and upserts them locally.
//
//   - conference/holiday/special rows become local "container" events (convention,
//     holiday, special_event), unchanged from before.
//   - regular rows (daily lessons, meals, ...) become local events too, within a
//     rolling horizon, linked to their parent container via ParentEventID when the
//     feed provides parentId. The dates of an upcoming convention, and of the
//     convention week around it, are imported ahead of that horizon (see
//     findConventionWindows); rows of the week with no parent of their own are
//     linked to the week event. "Break" rows and rows with no Hebrew title are
//     skipped entirely. "Lesson Preparation" rows are not imported as their own
//     event; instead they widen the StartTime of the lesson they immediately
//     precede (same day, prep's endTime == lesson's startTime).
//   - A new regular row takes over the local event of the same date, type and
//     Hebrew title whose ExternalID is gone from the feed, if there is exactly
//     one, so its parts and Public flag stay with it.
//   - Events previously synced but no longer present upstream are soft-unpublished
//     (Public=false) rather than deleted, so admin edits/content are never lost.
//
// On update, only date/endDate/titles/start_time/end_time/parent_event_id are
// overwritten — other admin-set fields (public, hide_from_lessons_tab, etc.) are
// never touched. The one exception is a session that an earlier sync stored as a
// convention of its own: it gets a regular type and joins its convention.
func (a *App) SyncExternalEvents() {
	log.Println("[sync] Fetching external events from", externalEventsURL)

	resp, err := http.Get(externalEventsURL)
	if err != nil {
		log.Printf("[sync] HTTP error: %v", err)
		return
	}
	defer resp.Body.Close()

	var extEvents []externalEvent
	if err := json.NewDecoder(resp.Body).Decode(&extEvents); err != nil {
		log.Printf("[sync] JSON decode error: %v", err)
		return
	}
	a.applyExternalEvents(extEvents, time.Now().UTC().Truncate(24*time.Hour))
}

// applyExternalEvents upserts the rows of the feed, as of the given day.
func (a *App) applyExternalEvents(extEvents []externalEvent, today time.Time) {
	for i := range extEvents {
		extEvents[i].StartTime = normalizeTime(extEvents[i].StartTime)
		extEvents[i].EndTime = normalizeTime(extEvents[i].EndTime)
		normalizePortugueseTitleKey(extEvents[i].Title)
	}

	windows := findConventionWindows(extEvents, today)
	regularHorizon := today.AddDate(0, 0, regularEventsHorizonDays)

	// Load every local event (no cap: this grows past 1000 over time as regular
	// events accumulate). Used both to match previously-synced rows by
	// ExternalID and to detect pre-existing manually-created events occupying
	// the same date+type+start_time slot as an incoming row.
	allEvents, _, err := a.eventStore.ListEventsFiltered(bson.M{}, 0, 0, false)
	if err != nil {
		log.Printf("[sync] DB query error: %v", err)
		return
	}
	existingByExtID := make(map[string]*storage.Event, len(allEvents))
	existingBySlot := make(map[string]*storage.Event, len(allEvents))
	var existing []storage.Event
	for i := range allEvents {
		if allEvents[i].ExternalID != "" {
			existingByExtID[allEvents[i].ExternalID] = &allEvents[i]
			existing = append(existing, allEvents[i])
		} else {
			existingBySlot[slotKey(allEvents[i].Date, allEvents[i].Type, allEvents[i].StartTime)] = &allEvents[i]
		}
	}

	// Group regular external events by date, to pair "Lesson Preparation" rows
	// with the lesson they immediately precede.
	regularByDate := make(map[string][]*externalEvent)
	for i := range extEvents {
		if extEvents[i].Type == "regular" {
			regularByDate[extEvents[i].Date] = append(regularByDate[extEvents[i].Date], &extEvents[i])
		}
	}
	prepStartByTargetExtID := make(map[string]string)
	for _, ext := range extEvents {
		if ext.Type != "regular" || !hasHebrewTitle(ext) {
			continue
		}
		if !strings.Contains(strings.ToLower(ext.Title["en"]), "preparation") {
			continue
		}
		for _, cand := range regularByDate[ext.Date] {
			if cand.ID != ext.ID && cand.StartTime == ext.EndTime {
				prepStartByTargetExtID[cand.ID] = ext.StartTime
				break
			}
		}
	}

	fetchedExtIDs := make(map[string]struct{}, len(extEvents))
	for _, ext := range extEvents {
		fetchedExtIDs[ext.ID] = struct{}{}
	}

	// Local events whose row is gone from the feed, which a new row may replace.
	goneByKey := make(map[string][]*storage.Event)
	for i := range allEvents {
		local := &allEvents[i]
		if local.ExternalID == "" || strings.TrimSpace(local.Titles["he"]) == "" {
			continue
		}
		if _, stillPresent := fetchedExtIDs[local.ExternalID]; !stillPresent {
			key := replacementKey(local.Date, local.Type, local.Titles["he"])
			goneByKey[key] = append(goneByKey[key], local)
		}
	}
	adopted := make(map[string]bool) // local IDs taken over by a new row

	created, updated, orphaned := 0, 0, 0

	// Phase 1: conference/holiday/special container events.
	extIDToLocalID := make(map[string]string, len(extEvents))
	specials := make(map[string]*storage.Event) // special events by external ID
	for _, ext := range extEvents {
		localType, ok := externalTypeMap[ext.Type]
		if !ok {
			continue
		}
		if ext.Private || !hasHebrewTitle(ext) {
			continue
		}
		if isNotBroadcast(ext) {
			continue
		}

		startDate, err := time.Parse("2006-01-02", ext.Date)
		if err != nil {
			continue
		}

		endDate := startDate
		var endDatePtr *time.Time
		if ext.EndDate != "" {
			if ed, err := time.Parse("2006-01-02", ext.EndDate); err == nil {
				endDate = ed
				endDatePtr = &ed
			}
		}

		if endDate.Before(today) {
			continue
		}

		titles := ext.Title
		if titles == nil {
			titles = map[string]string{}
		}

		if local, exists := existingByExtID[ext.ID]; exists {
			changed := false

			if !local.Date.Equal(startDate) {
				local.Date = startDate
				changed = true
			}
			if !equalTimePtrs(local.EndDate, endDatePtr) {
				local.EndDate = endDatePtr
				changed = true
			}
			if local.Titles == nil {
				local.Titles = make(map[string]string)
			}
			for k, v := range titles {
				if local.Titles[k] != v {
					local.Titles[k] = v
					changed = true
				}
			}

			if changed {
				if err := a.eventStore.SaveEvent(local); err != nil {
					log.Printf("[sync] Update %s error: %v", ext.ID, err)
				} else {
					updated++
				}
			}
			extIDToLocalID[ext.ID] = local.ID
			if ext.Type == "special" {
				specials[ext.ID] = local
			}
		} else {
			event := &storage.Event{
				ExternalID:         ext.ID,
				Date:               startDate,
				EndDate:            endDatePtr,
				StartTime:          ext.StartTime,
				EndTime:            ext.EndTime,
				Type:               localType,
				Number:             1,
				Titles:             titles,
				Public:             false, // operator reviews and publishes manually
				HideFromLessonsTab: true,
			}
			if err := a.eventStore.SaveEvent(event); err != nil {
				log.Printf("[sync] Create %s error: %v", ext.ID, err)
				continue
			}
			created++
			extIDToLocalID[ext.ID] = event.ID
			if ext.Type == "special" {
				specials[ext.ID] = event
			}
		}
	}

	// Link the special events of a convention week (a culture evening, a trip) to
	// the week. A parent that an admin picked is kept.
	for extID, local := range specials {
		week := windows.weekFor(local.Date)
		if week == "" || week == extID || local.ParentEventID != "" || extIDToLocalID[week] == "" {
			continue
		}
		local.ParentEventID = extIDToLocalID[week]
		if err := a.eventStore.SaveEvent(local); err != nil {
			log.Printf("[sync] Link %s error: %v", extID, err)
			continue
		}
		updated++
	}

	// Phase 2: regular events (daily lessons, meals, ...), within the rolling
	// horizon or the dates of an upcoming convention.
	for _, ext := range extEvents {
		if ext.Type != "regular" {
			continue
		}
		if ext.Private || !hasHebrewTitle(ext) {
			continue
		}
		if isNotBroadcast(ext) {
			continue
		}

		// Convention sessions were once "conference" rows in the feed, so an earlier
		// sync stored them as conventions of their own.
		storedAsConvention := false
		if local, exists := existingByExtID[ext.ID]; exists {
			storedAsConvention = ext.ParentID != "" && local.Type == "convention"
		} else if isSessionDetail(ext, regularByDate[ext.Date]) {
			continue // belongs to the session around it
		}

		titleEn := strings.ToLower(ext.Title["en"])
		if strings.Contains(titleEn, "break") && !storedAsConvention {
			continue
		}
		if strings.Contains(titleEn, "preparation") {
			continue // folded into its paired lesson's StartTime, not its own event
		}
		if ext.StartTime == "" && ext.EndTime == "" {
			continue // no time-of-day at all — not a schedulable lesson slot
		}

		startDate, err := time.Parse("2006-01-02", ext.Date)
		if err != nil {
			continue
		}
		if startDate.Before(today) || (startDate.After(regularHorizon) && !windows.contains(startDate)) {
			continue
		}

		var endDatePtr *time.Time
		if ext.EndDate != "" {
			if ed, err := time.Parse("2006-01-02", ext.EndDate); err == nil {
				endDatePtr = &ed
			}
		}

		titles := ext.Title
		if titles == nil {
			titles = map[string]string{}
		}

		startTime := ext.StartTime
		if prepStart, ok := prepStartByTargetExtID[ext.ID]; ok {
			startTime = prepStart
		}

		var parentEventID string
		if ext.ParentID != "" {
			parentEventID = extIDToLocalID[ext.ParentID]
		} else if week := windows.weekFor(startDate); week != "" {
			parentEventID = extIDToLocalID[week]
		}

		if local, exists := existingByExtID[ext.ID]; exists {
			changed := false

			if !local.Date.Equal(startDate) {
				local.Date = startDate
				changed = true
			}
			if !equalTimePtrs(local.EndDate, endDatePtr) {
				local.EndDate = endDatePtr
				changed = true
			}
			if local.StartTime != startTime {
				local.StartTime = startTime
				changed = true
			}
			if local.EndTime != ext.EndTime {
				local.EndTime = ext.EndTime
				changed = true
			}
			if local.ParentEventID != parentEventID {
				local.ParentEventID = parentEventID
				changed = true
			}
			if storedAsConvention && parentEventID != "" {
				local.Type = resolveRegularType(a, ext.Title["en"])
				local.HideFromLessonsTab = false
				changed = true
			}
			if local.Titles == nil {
				local.Titles = make(map[string]string)
			}
			for k, v := range titles {
				if local.Titles[k] != v {
					local.Titles[k] = v
					changed = true
				}
			}

			if changed {
				if err := a.eventStore.SaveEvent(local); err != nil {
					log.Printf("[sync] Update %s error: %v", ext.ID, err)
				} else {
					updated++
				}
			}
			extIDToLocalID[ext.ID] = local.ID
		} else {
			localType := resolveRegularType(a, ext.Title["en"])

			// A manually-created event may already occupy this exact
			// date+type+start_time slot (e.g. an admin pre-created "Meal" for a
			// day before this sync existed). Adopt it instead of creating a
			// visual duplicate: attach the ExternalID and sync its fields going
			// forward, same as any other previously-synced event.
			if match, ok := existingBySlot[slotKey(startDate, localType, startTime)]; ok {
				match.ExternalID = ext.ID
				match.Date = startDate
				match.EndDate = endDatePtr
				match.StartTime = startTime
				match.EndTime = ext.EndTime
				match.ParentEventID = parentEventID
				if match.Titles == nil {
					match.Titles = make(map[string]string)
				}
				for k, v := range titles {
					match.Titles[k] = v
				}
				if err := a.eventStore.SaveEvent(match); err != nil {
					log.Printf("[sync] Adopt %s error: %v", ext.ID, err)
					continue
				}
				updated++
				extIDToLocalID[ext.ID] = match.ID
				delete(existingBySlot, slotKey(startDate, localType, startTime))
				continue
			}

			// The row may be an event we already have, deleted from the calendar
			// and created again. With more than one candidate there is no telling
			// which, so a new event is created.
			key := replacementKey(startDate, localType, titles["he"])
			if gone := goneByKey[key]; len(gone) == 1 {
				match := gone[0]
				oldExtID := match.ExternalID
				match.ExternalID = ext.ID
				match.EndDate = endDatePtr
				match.StartTime = startTime
				match.EndTime = ext.EndTime
				match.ParentEventID = parentEventID
				for k, v := range titles {
					match.Titles[k] = v
				}
				// Marked even if the save fails: phase 3 must not unpublish an
				// event that is still in the calendar under its new ID.
				adopted[match.ID] = true
				delete(goneByKey, key)
				if err := a.eventStore.SaveEvent(match); err != nil {
					log.Printf("[sync] Replace %s with %s error: %v", oldExtID, ext.ID, err)
					continue
				}
				log.Printf("[sync] %s replaces %s on event %s", ext.ID, oldExtID, match.ID)
				updated++
				extIDToLocalID[ext.ID] = match.ID
				continue
			}

			event := &storage.Event{
				ExternalID:         ext.ID,
				Date:               startDate,
				EndDate:            endDatePtr,
				StartTime:          startTime,
				EndTime:            ext.EndTime,
				Type:               localType,
				Number:             1,
				Titles:             titles,
				Public:             false, // operator reviews and publishes manually
				ParentEventID:      parentEventID,
				HideFromLessonsTab: false,
			}
			if err := a.eventStore.SaveEvent(event); err != nil {
				log.Printf("[sync] Create %s error: %v", ext.ID, err)
				continue
			}
			created++
			extIDToLocalID[ext.ID] = event.ID
		}
	}

	// Phase 3: soft-unpublish events that no longer appear upstream at all.
	for i := range existing {
		local := &existing[i]
		// existing holds copies from before this run, so an adopted event still
		// shows its old ID here; saving it would undo the takeover.
		if local.ExternalID == "" || adopted[local.ID] {
			continue
		}
		if _, stillPresent := fetchedExtIDs[local.ExternalID]; stillPresent {
			continue
		}
		if !local.Public {
			continue
		}
		local.Public = false
		if err := a.eventStore.SaveEvent(local); err != nil {
			log.Printf("[sync] Unpublish %s error: %v", local.ExternalID, err)
			continue
		}
		orphaned++
	}

	log.Printf("[sync] Done: %d created, %d updated, %d unpublished (no longer upstream)", created, updated, orphaned)
}

func equalTimePtrs(a, b *time.Time) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return a.Equal(*b)
}
