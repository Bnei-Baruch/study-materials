package api

import (
	"strconv"
	"strings"
	"time"
)

// conventionLeadDays is how far ahead of its first day a convention starts
// pulling in the regular rows of its dates. It is wider than
// regularEventsHorizonDays because the lessons of a convention, and of the week
// around it, are prepared well before the convention starts.
const conventionLeadDays = 60

// maxSessionWithDetails is the longest convention session whose sub-items are
// folded into it. Longer rows (e.g. "Local Activities" 05:20-16:00) are time
// frames rather than sessions, so whatever runs inside them stays on its own.
const maxSessionWithDetails = 4 * 60 // minutes

// dateWindow is a multi-day container in the feed, by its first and last day.
type dateWindow struct {
	extID      string
	start, end time.Time
}

func (w dateWindow) contains(d time.Time) bool {
	return !d.Before(w.start) && !d.After(w.end)
}

// conventionWindows are the date ranges whose regular rows are imported ahead of
// the rolling horizon: upcoming conventions, and "convention week" events, which
// are multi-day special events with one of those conventions inside their dates.
type conventionWindows struct {
	conventions []dateWindow
	weeks       []dateWindow
}

func (c conventionWindows) contains(d time.Time) bool {
	for _, w := range c.conventions {
		if w.contains(d) {
			return true
		}
	}
	return c.weekFor(d) != ""
}

// weekFor returns the external ID of the convention week that covers d, or "".
func (c conventionWindows) weekFor(d time.Time) string {
	for _, w := range c.weeks {
		if w.contains(d) {
			return w.extID
		}
	}
	return ""
}

func findConventionWindows(extEvents []externalEvent, today time.Time) conventionWindows {
	var out conventionWindows
	latestStart := today.AddDate(0, 0, conventionLeadDays)

	collect := func(extType string) []dateWindow {
		var ws []dateWindow
		for _, ext := range extEvents {
			if ext.Type != extType || ext.Private || !hasHebrewTitle(ext) || isNotBroadcast(ext) {
				continue
			}
			start, err := time.Parse("2006-01-02", ext.Date)
			if err != nil {
				continue
			}
			end := start
			if ed, err := time.Parse("2006-01-02", ext.EndDate); err == nil {
				end = ed
			}
			if end.Before(today) || start.After(latestStart) {
				continue
			}
			ws = append(ws, dateWindow{extID: ext.ID, start: start, end: end})
		}
		return ws
	}

	out.conventions = collect("conference")
	for _, w := range collect("special") {
		if !w.end.After(w.start) {
			continue
		}
		for _, c := range out.conventions {
			if w.contains(c.start) && w.contains(c.end) {
				out.weeks = append(out.weeks, w)
				break
			}
		}
	}
	return out
}

// minuteRange converts a row's times to minutes since midnight. A row that ends
// after midnight gets an end past 24:00.
func minuteRange(ext externalEvent) (start, end int, ok bool) {
	start, okStart := toMinutes(ext.StartTime)
	end, okEnd := toMinutes(ext.EndTime)
	if !okStart || !okEnd || start == end {
		return 0, 0, false
	}
	if end < start {
		end += 24 * 60
	}
	return start, end, true
}

func toMinutes(t string) (int, bool) {
	h, m, found := strings.Cut(t, ":")
	if !found {
		return 0, false
	}
	hours, err1 := strconv.Atoi(h)
	mins, err2 := strconv.Atoi(m)
	if err1 != nil || err2 != nil {
		return 0, false
	}
	return hours*60 + mins, true
}

// isSessionDetail reports whether ext is a sub-item of a longer session of the
// same convention (e.g. "Questions and answers" inside "Lesson 1"). The calendar
// folds these into the session, and study materials belong to the session too.
func isSessionDetail(ext externalEvent, sameDay []*externalEvent) bool {
	if ext.ParentID == "" {
		return false
	}
	start, end, ok := minuteRange(ext)
	if !ok {
		return false
	}
	for _, outer := range sameDay {
		if outer.ID == ext.ID || outer.ParentID != ext.ParentID {
			continue
		}
		oStart, oEnd, ok := minuteRange(*outer)
		if !ok || oEnd-oStart > maxSessionWithDetails {
			continue
		}
		if start >= oStart && end <= oEnd && end-start < oEnd-oStart {
			return true
		}
	}
	return false
}
