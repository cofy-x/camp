package orchestration

import (
	"time"
	_ "time/tzdata" // Named calendar zones are required in the standalone image.

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

const (
	maxScheduleRuns = 100
	// Work grants last at most 366 days. Allow for local calendar transitions.
	maxCalendarDays = 370
)

// ScheduleSpec keeps the first authorized instant as the anchor. Delayed starts,
// pauses and variable completion times never move the cadence.
type ScheduleSpec struct {
	Repeat          string `json:"repeat"`
	TimeZone        string `json:"timeZone"`
	ResumeAt        string `json:"resumeAt"`
	IntervalMinutes int    `json:"intervalMinutes,omitempty"`
	Runs            int    `json:"runs"`
	RequestsPerRun  int    `json:"requestsPerRun"`
}

// Preview validates the full finite grant even though the UI shows only three dates.
func (s ScheduleSpec) Preview(now, expiry time.Time) ([]string, error) {
	if s.Runs < 1 || s.Runs > maxScheduleRuns || s.RequestsPerRun < 1 || s.RequestsPerRun > 96 {
		return nil, rejection.New("invalid_work_item", "Choose 1 to 100 runs and 1 to 96 model requests per run.")
	}
	c, err := s.clock()
	if err != nil {
		return nil, err
	}
	if !c.first.After(now) || !c.first.Before(expiry) {
		return nil, rejection.New("invalid_work_item", "Choose a future start before this Work’s authorization expires.")
	}
	dates := c.next(now, expiry, s.Runs)
	if len(dates) != s.Runs {
		return nil, rejection.New("invalid_work_item", "The schedule extends beyond this Work’s authorization. Choose fewer runs, start earlier or extend the expiry.")
	}
	return dates[:min(3, len(dates))], nil
}

// Next returns strictly future instants before expiry. The caller supplies the
// remaining run limit so a pause never restores consumed runs.
func (s ScheduleSpec) Next(after, expiry time.Time, limit int) []string {
	c, err := s.clock()
	if err != nil {
		return []string{}
	}
	return c.next(after, expiry, limit)
}

// Due coalesces a late scan to the most recent occurrence. A slot older than
// one hour is skipped. A shorter period is superseded by the next slot.
func (s ScheduleSpec) Due(expected, now, expiry time.Time) (due string, skipped int) {
	c, err := s.clock()
	if err != nil {
		return "", 0
	}
	latest, count := c.window(expected.Add(-time.Nanosecond), now, expiry)
	if count == 0 || !now.Before(expiry) || now.Sub(latest) > time.Hour {
		return "", count
	}
	return latest.UTC().Format(time.RFC3339Nano), count - 1
}

// Count measures skipped slots during a pause or an active session. A slot
// exactly at completion is skipped too, avoiding a second immediate dispatch.
func (s ScheduleSpec) Count(fromExclusive, throughInclusive, expiry time.Time) int {
	c, err := s.clock()
	if err != nil {
		return 0
	}
	_, count := c.window(fromExclusive, throughInclusive, expiry)
	return count
}

type scheduleClock struct {
	first  time.Time
	period time.Duration // elapsed intervals
	days   int           // local calendar intervals
}

func (s ScheduleSpec) clock() (scheduleClock, error) {
	if s.TimeZone == "" || s.TimeZone == "Local" || len(s.TimeZone) > 128 {
		return scheduleClock{}, rejection.New("invalid_work_item", "Choose a named time zone.")
	}
	zone, err := time.LoadLocation(s.TimeZone)
	if err != nil {
		return scheduleClock{}, rejection.New("invalid_work_item", "Choose an available time zone.")
	}
	first, err := workTime(s.ResumeAt)
	if err != nil {
		return scheduleClock{}, err
	}
	c := scheduleClock{first: first.In(zone)}
	if s.Repeat != "interval" && s.IntervalMinutes != 0 {
		return scheduleClock{}, rejection.New("invalid_work_item", "Only a minute interval takes an interval length.")
	}
	switch s.Repeat {
	case "interval":
		if s.IntervalMinutes < 1 || s.IntervalMinutes > 59 {
			return scheduleClock{}, rejection.New("invalid_work_item", "Choose an interval of 1 to 59 minutes.")
		}
		c.period = time.Duration(s.IntervalMinutes) * time.Minute
	case "hourly":
		c.period = time.Hour
	case "daily":
		c.days = 1
	case "weekly":
		c.days = 7
	default:
		return scheduleClock{}, rejection.New("invalid_work_item", "Choose a minute interval, hourly, daily or weekly.")
	}
	return c, nil
}

func (c scheduleClock) next(after, expiry time.Time, limit int) []string {
	dates := []string{}
	if limit <= 0 || !after.Before(expiry) {
		return dates
	}
	limit = min(limit, maxScheduleRuns)
	if c.period > 0 {
		start := c.first
		if !after.Before(start) {
			start = after.Add(c.period - after.Sub(start)%c.period)
		}
		for at := start; at.Before(expiry) && len(dates) < limit; at = at.Add(c.period) {
			dates = append(dates, at.UTC().Format(time.RFC3339Nano))
		}
	} else {
		c.calendar(after, expiry.Add(-time.Nanosecond), limit, func(at time.Time) {
			dates = append(dates, at.UTC().Format(time.RFC3339Nano))
		})
	}
	return dates
}

func (c scheduleClock) window(after, through, expiry time.Time) (time.Time, int) {
	if !through.Before(expiry) {
		through = expiry.Add(-time.Nanosecond)
	}
	if through.Before(c.first) || !after.Before(through) {
		return time.Time{}, 0
	}
	if c.period > 0 {
		last := through.Sub(c.first) / c.period
		n := last + 1
		if !after.Before(c.first) {
			n -= after.Sub(c.first)/c.period + 1
		}
		return c.first.Add(last * c.period), int(n)
	}
	var latest time.Time
	count := 0
	c.calendar(after, through, maxCalendarDays, func(at time.Time) {
		latest = at
		count++
	})
	return latest, count
}

// Calendar dates stay at the selected wall time across offset changes.
// UTC civil dates let us detect normalization of a missing hour or whole day.
// Repeated hours have one occurrence. Keep the exact chosen first instant.
func (c scheduleClock) calendar(after, through time.Time, limit int, visit func(time.Time)) {
	day := func(t time.Time) time.Time {
		y, m, d := t.In(c.first.Location()).Date()
		return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	}
	base := day(c.first)
	offset := max(0, int((day(after).Unix()-base.Unix())/86400)/c.days*c.days)
	last := day(through)
	h, m, s := c.first.Clock()
	for end := offset + maxCalendarDays; offset < end && limit > 0; offset += c.days {
		date := base.AddDate(0, 0, offset)
		if date.After(last) {
			break
		}
		y, month, d := date.Date()
		at := c.first
		if offset != 0 {
			at = time.Date(y, month, d, h, m, s, c.first.Nanosecond(), c.first.Location())
			if day(at) != date || at.Hour() != h || at.Minute() != m || at.Second() != s {
				continue
			}
		}
		if at.After(after) && !at.After(through) {
			visit(at)
			limit--
		}
	}
}
