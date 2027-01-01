package api

import (
	"testing"

	"github.com/Bnei-Baruch/study-material-service/storage"
)

const replacedTitle = "סעודה שנייה"

// mealStore returns a store holding a published meal synced from calendar row
// adm-old, on 2.1.2027 at 05:45, for each of the given local IDs.
func mealStore(t *testing.T, ids ...string) (*App, *memEventStore) {
	t.Helper()
	store := &memEventStore{events: map[string]storage.Event{}}
	for _, id := range ids {
		store.events[id] = storage.Event{
			ID: id, ExternalID: "adm-old-" + id, Type: "meal", Date: day(t, "2027-01-02"),
			StartTime: "05:45", EndTime: "06:15", Public: true,
			Titles: map[string]string{"he": replacedTitle},
		}
	}
	return &App{eventStore: store, eventTypeStore: anyEventType{}}, store
}

func newMealRow() []externalEvent {
	return []externalEvent{{
		ID: "adm-new", Type: "regular", Date: "2027-01-02", StartTime: "05:50", EndTime: "06:20",
		Title: map[string]string{"he": replacedTitle, "en": "Meal"},
	}}
}

func TestSync_ReplacedRowKeepsTheEvent(t *testing.T) {
	a, store := mealStore(t, "old1")
	a.applyExternalEvents(newMealRow(), day(t, "2027-01-01"))

	if len(store.events) != 1 {
		t.Fatalf("got %d events, want 1", len(store.events))
	}
	// Parts hang on the event ID, so keeping the ID keeps them.
	got := store.events["old1"]
	if got.ExternalID != "adm-new" || got.StartTime != "05:50" || got.EndTime != "06:20" || !got.Public {
		t.Fatalf("event was not taken over: %+v", got)
	}

	saves := store.saves
	a.applyExternalEvents(newMealRow(), day(t, "2027-01-01"))
	if store.saves != saves {
		t.Fatalf("second run saved %d events, want 0", store.saves-saves)
	}
}

func TestSync_DeletedRowIsStillUnpublished(t *testing.T) {
	a, store := mealStore(t, "old1")
	a.applyExternalEvents(nil, day(t, "2027-01-01"))

	got := store.events["old1"]
	if got.Public || got.ExternalID != "adm-old-old1" {
		t.Fatalf("deleted event: %+v", got)
	}
}

func TestSync_TwoCandidatesAreNotAdopted(t *testing.T) {
	a, store := mealStore(t, "old1", "old2")
	a.applyExternalEvents(newMealRow(), day(t, "2027-01-01"))

	if len(store.events) != 3 || store.byExternalID("adm-new") == nil {
		t.Fatalf("want a new event beside the two old ones: %+v", store.events)
	}
	for _, id := range []string{"old1", "old2"} {
		if e := store.events[id]; e.ExternalID != "adm-old-"+id || e.Public {
			t.Fatalf("%s: %+v", id, e)
		}
	}
}
