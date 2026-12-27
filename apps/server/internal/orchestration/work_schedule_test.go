package orchestration

import (
	"slices"
	"testing"
	"time"
)

func TestSchedulePreviewRequiresFullGrantBeforeExpiry(t *testing.T) {
	now := time.Date(2027, 1, 5, 1, 2, 3, 0, time.UTC)
	start := now.Add(time.Minute)
	spec := ScheduleSpec{Repeat: "daily", TimeZone: "Asia/Shanghai", ResumeAt: start.In(time.FixedZone("East", 8*3600)).Format(time.RFC3339), Runs: 4, RequestsPerRun: 8}
	last := start.AddDate(0, 0, 3)
	expiry := last.Add(time.Nanosecond)
	dates, err := spec.Preview(now, expiry)
	if err != nil || !slices.Equal(dates, []string{"2027-01-05T01:03:03Z", "2027-01-06T01:03:03Z", "2027-01-07T01:03:03Z"}) {
		t.Fatal(dates, err)
	}
	if _, err = spec.Preview(now, last); err == nil {
		t.Fatal("fourth run equal to expiry was accepted")
	}
	if _, err = spec.Preview(start, expiry); err == nil {
		t.Fatal("start must be in the future")
	}
	for reason, mutate := range map[string]func(*ScheduleSpec){
		"invalid start":       func(s *ScheduleSpec) { s.ResumeAt = "2027-01-05T01:03:03" },
		"unknown cadence":     func(s *ScheduleSpec) { s.Repeat = "sometimes" },
		"unknown zone":        func(s *ScheduleSpec) { s.TimeZone = "Fake/Nowhere" },
		"server local zone":   func(s *ScheduleSpec) { s.TimeZone = "Local" },
		"missing zone":        func(s *ScheduleSpec) { s.TimeZone = "" },
		"unexpected interval": func(s *ScheduleSpec) { s.IntervalMinutes = 1 },
		"zero interval":       func(s *ScheduleSpec) { s.Repeat = "interval" },
		"long interval":       func(s *ScheduleSpec) { s.Repeat = "interval"; s.IntervalMinutes = 60 },
		"zero runs":           func(s *ScheduleSpec) { s.Runs = 0 },
		"too many runs":       func(s *ScheduleSpec) { s.Repeat = "hourly"; s.Runs = 101 },
		"zero calls":          func(s *ScheduleSpec) { s.RequestsPerRun = 0 },
		"too many calls":      func(s *ScheduleSpec) { s.RequestsPerRun = 97 },
	} {
		invalid := spec
		mutate(&invalid)
		if _, err := invalid.Preview(now, now.AddDate(0, 0, 300)); err == nil {
			t.Errorf("accepted %s", reason)
		}
	}
}

func TestScheduleCoalescesElapsedSlotsAndSkipsOverlap(t *testing.T) {
	start := time.Date(2027, 1, 5, 1, 0, 0, 1234, time.UTC)
	expiry := start.AddDate(0, 0, 366)
	stamp := func(at time.Time) string { return at.Format(time.RFC3339Nano) }
	spec := ScheduleSpec{Repeat: "interval", IntervalMinutes: 1, TimeZone: "UTC", ResumeAt: stamp(start), Runs: 4, RequestsPerRun: 8}
	at := start.Add(500000 * time.Minute)
	for _, tc := range []struct {
		observed time.Time
		due      string
		skipped  int
	}{
		{start.Add(-time.Nanosecond), "", 0},
		{start, stamp(start), 0},
		{at.Add(-time.Nanosecond), stamp(at.Add(-time.Minute)), 499999},
		{at, stamp(at), 500000},
		{expiry, "", 366 * 24 * 60},
	} {
		if due, n := spec.Due(start, tc.observed, expiry); due != tc.due || n != tc.skipped {
			t.Errorf("at %s got %s skipped %d", tc.observed, due, n)
		}
	}
	done := at.Add(2 * time.Minute)
	if n := spec.Count(at, done, expiry); n != 2 {
		t.Fatal("overlapping slots", n)
	}
	if n := spec.Count(at, at, expiry); n != 0 {
		t.Fatal("recounted current slot", n)
	}
	if n := spec.Count(at, at.Add(-time.Second), expiry); n != 0 {
		t.Fatal("clock rewind", n)
	}
	next := spec.Next(done.Add(13*time.Second), expiry, 2)
	if !slices.Equal(next, []string{stamp(done.Add(time.Minute)), stamp(done.Add(2 * time.Minute))}) {
		t.Fatal("drift", next)
	}
	if got := spec.Next(expiry.Add(-time.Minute), expiry, 2); len(got) != 0 {
		t.Fatal("included expiry", got)
	}
	if due, n := spec.Due(done, done, expiry); due != stamp(done) || n != 0 {
		t.Fatal("counted dates before expected", due, n)
	}
}

func TestScheduleGraceAndCalendarSkips(t *testing.T) {
	start := time.Date(2027, 3, 13, 7, 30, 0, 0, time.UTC)
	expiry := start.AddDate(0, 0, 31)
	spec := ScheduleSpec{Repeat: "daily", TimeZone: "America/New_York", ResumeAt: start.Format(time.RFC3339), Runs: 3, RequestsPerRun: 8}
	// The 02:30 slot on March 14 doesn't exist. Subsequent dates remain at 02:30.
	dates, err := spec.Preview(start.Add(-time.Second), expiry)
	if err != nil || !slices.Equal(dates, []string{"2027-03-13T07:30:00Z", "2027-03-15T06:30:00Z", "2027-03-16T06:30:00Z"}) {
		t.Fatal("gap", dates, err)
	}
	third, _ := workTime(dates[2])
	if due, n := spec.Due(start, third.Add(time.Hour), expiry); due != dates[2] || n != 2 {
		t.Fatal("within grace", due, n)
	}
	if due, n := spec.Due(start, third.Add(time.Hour+time.Nanosecond), expiry); due != "" || n != 3 {
		t.Fatal("late", due, n)
	}
	if due, n := spec.Due(start, third, third); due != "" || n != 2 {
		t.Fatal("expired", due, n)
	}
	if n := spec.Count(start, third, expiry); n != 2 {
		t.Fatal("counted missing hour", n)
	}
	spec.Repeat = "weekly"
	if dates := spec.Next(start, expiry, 1); !slices.Equal(dates, []string{"2027-03-20T06:30:00Z"}) {
		t.Fatal("weekly drift", dates)
	}
}

func TestScheduleRepeatedHourOncePerDateButElapsedHourly(t *testing.T) {
	first := time.Date(2027, 11, 6, 5, 30, 0, 0, time.UTC)
	secondFold := first.Add(25 * time.Hour)
	expiry := first.AddDate(0, 0, 4)
	spec := ScheduleSpec{Repeat: "daily", TimeZone: "America/New_York", ResumeAt: first.Format(time.RFC3339), Runs: 3, RequestsPerRun: 8}
	if n := spec.Count(first, secondFold, expiry); n != 1 {
		t.Fatal("duplicated repeated calendar hour", n)
	}
	if got := spec.Next(secondFold, expiry, 1); !slices.Equal(got, []string{"2027-11-08T06:30:00Z"}) {
		t.Fatal("day after fold", got)
	}
	spec.ResumeAt = secondFold.Format(time.RFC3339)
	if dates, err := spec.Preview(first, expiry); err != nil || dates[0] != spec.ResumeAt {
		t.Fatal("changed explicitly chosen first instant", dates, err)
	}
	spec.Repeat = "hourly"
	spec.ResumeAt = first.Format(time.RFC3339)
	if n := spec.Count(first, secondFold, expiry); n != 25 {
		t.Fatal("elapsed hours", n)
	}
}

func TestScheduleAdvanceAccountsForBusyAndPausedSlotsOnlyOnce(t *testing.T) {
	first := time.Date(2027, 1, 5, 10, 0, 0, 0, time.UTC)
	at := func(minutes int) time.Time { return first.Add(time.Duration(minutes) * time.Minute) }
	stamp := func(minutes int) string { return at(minutes).Format(time.RFC3339Nano) }
	spec := ScheduleSpec{Repeat: "interval", TimeZone: "UTC", ResumeAt: stamp(0), IntervalMinutes: 5, Runs: 3, RequestsPerRun: 4}
	s := WorkSchedule{
		ScheduleRequest: ScheduleRequest{ScheduleSpec: spec}, ExpiresAt: stamp(30),
		Started: 1, Through: stamp(0), LastDueAt: stamp(0),
	}
	// Settlement accounts for both crossed slots, including the exact boundary.
	if n := s.Advance(at(10)); n != 2 || !slices.Equal(s.Dates, []string{stamp(15), stamp(20)}) {
		t.Fatal("overlap", n, s)
	}
	s.Paused = true
	if n := s.Advance(at(18)); n != 1 || len(s.Dates) != 0 || s.Through != stamp(18) {
		t.Fatal("pause", n, s)
	}
	s.Paused = false
	for _, minutes := range []int{6, 18} {
		if n := s.Advance(at(minutes)); n != 0 || s.Through != stamp(18) || !slices.Equal(s.Dates, []string{stamp(20), stamp(25)}) {
			t.Fatal("clock rollback or replay reopened a slot", n, s)
		}
	}
	if n := s.Advance(at(31)); n != 2 || len(s.Dates) != 0 || s.Skipped != 5 || s.Started != 1 || s.LastDueAt != stamp(0) {
		t.Fatal("expiry or grant accounting", n, s)
	}
	// Resuming a series paused before its first admission has no prior cursor.
	unstarted := WorkSchedule{ScheduleRequest: ScheduleRequest{ScheduleSpec: spec}, ExpiresAt: stamp(30)}
	if n := unstarted.Advance(at(5)); n != 2 || unstarted.Started != 0 || !slices.Equal(unstarted.Dates, []string{stamp(10), stamp(15), stamp(20)}) {
		t.Fatal("missed first start", n, unstarted)
	}
}
