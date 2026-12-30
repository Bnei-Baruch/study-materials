package api

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/Bnei-Baruch/study-material-service/storage"
	"go.mongodb.org/mongo-driver/bson"
)

// memEventStore keeps events in memory. ListEventsFiltered understands only the
// filters these tests need.
type memEventStore struct {
	storage.EventStore
	events map[string]storage.Event
	saves  int
}

func (m *memEventStore) SaveEvent(e *storage.Event) error {
	if e.ID == "" {
		e.ID = fmt.Sprintf("new%03d", len(m.events))
	}
	m.events[e.ID] = *e
	m.saves++
	return nil
}

func (m *memEventStore) GetEvent(id string) (*storage.Event, error) {
	e, ok := m.events[id]
	if !ok {
		return nil, fmt.Errorf("event not found: %s", id)
	}
	return &e, nil
}

func (m *memEventStore) ListEventsFiltered(filter bson.M, _, _ int, _ bool) ([]storage.Event, int, error) {
	var out []storage.Event
	for _, e := range m.events {
		if t, ok := filter["type"]; ok && e.Type != t {
			continue
		}
		if d, ok := filter["date"].(bson.M); ok {
			if e.Date.Before(d["$gte"].(time.Time)) || e.Date.After(d["$lte"].(time.Time)) {
				continue
			}
		}
		out = append(out, e)
	}
	return out, len(out), nil
}

func (m *memEventStore) byExternalID(id string) *storage.Event {
	for _, e := range m.events {
		if e.ExternalID == id {
			return &e
		}
	}
	return nil
}

type anyEventType struct{ storage.EventTypeStore }

func (anyEventType) GetEventTypeByName(name string) (*storage.EventType, error) {
	return &storage.EventType{Name: name}, nil
}

func readJSON(t *testing.T, path string, v any) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, v); err != nil {
		t.Fatal(err)
	}
}

func day(t *testing.T, s string) time.Time {
	t.Helper()
	d, err := time.Parse("2006-01-02", s)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

// conventionWeek returns a store with the events of 14-22.2.2027 as an earlier
// sync left them, and the calendar's rows for 13-23.2.2027.
func conventionWeek(t *testing.T) (*App, *memEventStore, []externalEvent) {
	t.Helper()
	var stored []storage.Event
	readJSON(t, "testdata/convention_week_stored.json", &stored)
	store := &memEventStore{events: map[string]storage.Event{}}
	for _, e := range stored {
		store.events[e.ID] = e
	}
	var feed []externalEvent
	readJSON(t, "testdata/convention_week_feed.json", &feed)
	return &App{eventStore: store, eventTypeStore: anyEventType{}}, store, feed
}

func TestSync_ConventionWeekIsImportedAheadOfHorizon(t *testing.T) {
	a, store, feed := conventionWeek(t)
	a.applyExternalEvents(feed, day(t, "2026-12-30"))

	const week, convention = "UrSOD5", "mxmf7Y"
	for _, tc := range []struct{ extID, parent, start, eventType string }{
		{"adm-5183", week, "03:00", "morning_lesson"},
		{"adm-3814", week, "12:00", "noon_lesson"},
		{"adm-9414", week, "16:00", "studying_from_the_sources"},
		{"adm-5190", week, "02:40", "morning_lesson"}, // starts with its preparation
		{"adm-23429", week, "18:30", "special_event"},
		{"adm-23100", convention, "08:30", "other"},
		{"adm-23121", convention, "08:30", "other"}, // was stored as a convention
		{"adm-23110", convention, "11:00", "other"}, // was stored as a convention
		{"adm-21454", "", "", "convention"},
		{"adm-23140", "", "", "special_event"},
	} {
		e := store.byExternalID(tc.extID)
		if e == nil {
			t.Errorf("%s was not imported", tc.extID)
			continue
		}
		if e.ParentEventID != tc.parent || e.StartTime != tc.start || e.Type != tc.eventType {
			t.Errorf("%s: got parent=%q start=%q type=%q, want %q %q %q", tc.extID,
				e.ParentEventID, e.StartTime, e.Type, tc.parent, tc.start, tc.eventType)
		}
	}
	for extID, why := range map[string]string{
		"adm-23385": "a sub-item of lesson 1",
		"adm-23379": "a sub-item of the film",
		"adm-23404": "not broadcast",
		"adm-23101": "a break",
		"adm-5182":  "the day before the convention week",
		"adm-3820":  "the day after the convention week",
	} {
		if store.byExternalID(extID) != nil {
			t.Errorf("%s was imported, but it is %s", extID, why)
		}
	}
	for _, e := range store.events {
		if e.Public {
			t.Errorf("%s was published by the sync", e.ExternalID)
		}
	}
}

func TestSync_ConventionWeekSecondRunChangesNothing(t *testing.T) {
	a, store, feed := conventionWeek(t)
	a.applyExternalEvents(feed, day(t, "2026-12-30"))
	saves := store.saves
	a.applyExternalEvents(feed, day(t, "2026-12-30"))
	if store.saves != saves {
		t.Fatalf("second run saved %d events, want 0", store.saves-saves)
	}
}

func TestSync_AdminEditsOnConvertedSessionAreKept(t *testing.T) {
	a, store, feed := conventionWeek(t)
	lesson := store.events["EXLe5H"]
	lesson.Public = true
	store.events["EXLe5H"] = lesson
	a.applyExternalEvents(feed, day(t, "2026-12-30"))

	got := store.events["EXLe5H"]
	got.HideFromLessonsTab = true
	got.Type = "lecture"
	store.events["EXLe5H"] = got
	a.applyExternalEvents(feed, day(t, "2026-12-30"))

	got = store.events["EXLe5H"]
	if !got.Public || !got.HideFromLessonsTab || got.Type != "lecture" || got.ParentEventID != "mxmf7Y" {
		t.Fatalf("admin edits were lost: %+v", got)
	}
}

func TestSync_ConventionTooFarAheadIsNotPulledIn(t *testing.T) {
	a, store, feed := conventionWeek(t)
	a.applyExternalEvents(feed, day(t, "2026-12-01"))
	if store.byExternalID("adm-5183") != nil {
		t.Fatal("lessons were imported more than conventionLeadDays ahead")
	}
}

func TestIsSessionDetail_LongTimeFrameKeepsItsLessons(t *testing.T) {
	frame := externalEvent{ID: "frame", ParentID: "conv", StartTime: "05:20", EndTime: "16:00"}
	lesson := externalEvent{ID: "lesson", ParentID: "conv", StartTime: "12:00", EndTime: "13:00"}
	if isSessionDetail(lesson, []*externalEvent{&frame, &lesson}) {
		t.Fatal("a lesson inside an all-day time frame was treated as a sub-item")
	}
}

func TestNestedConventionIDs(t *testing.T) {
	a, _, feed := conventionWeek(t)
	a.applyExternalEvents(feed, day(t, "2026-12-30"))

	got := a.nestedConventionIDs("UrSOD5")
	found := false
	for _, id := range got {
		found = found || id == "mxmf7Y"
	}
	if !found {
		t.Fatalf("the convention is missing from the week: %v", got)
	}
	if ids := a.nestedConventionIDs("mxmf7Y"); len(ids) != 0 {
		t.Fatalf("a convention has nested conventions: %v", ids)
	}
}
