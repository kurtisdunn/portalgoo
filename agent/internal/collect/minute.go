package collect

import (
	"time"

	"portalgoo-agent/internal/protocol"
)

// Minute averages fast samples into one-minute batches. A sample describes the interval before it, so it
// belongs to the minute half a sample earlier (the 12:01:00 reading counts for 12:00).
type Minute struct {
	sample time.Duration
	cur    int64 // minute start, epoch seconds; 0 = none yet
	order  []string
	sums   map[string]float64
	counts map[string]int
}

func NewMinute(sample time.Duration) *Minute {
	return &Minute{sample: sample, sums: map[string]float64{}, counts: map[string]int{}}
}

// MinuteOf is the minute a sample taken at t counts toward.
func (a *Minute) MinuteOf(t time.Time) int64 {
	s := t.Add(-a.sample / 2).Unix()
	return s - s%60
}

// Add records a sample. When it starts a new minute the finished one is returned (ts and averages).
func (a *Minute) Add(t time.Time, m *protocol.Metrics) (int64, *protocol.Metrics) {
	min := a.MinuteOf(t)
	var doneTS int64
	var done *protocol.Metrics
	if a.cur != 0 && min != a.cur {
		doneTS, done = a.cur, a.averages()
		a.reset()
	}
	a.cur = min
	for _, k := range m.Keys() {
		v, _ := m.Get(k)
		if _, ok := a.counts[k]; !ok {
			a.order = append(a.order, k)
		}
		a.sums[k] += v
		a.counts[k]++
	}
	return doneTS, done
}

// Discard drops the minute in progress (after a sleep, or at stop: partial minutes aren't sent).
func (a *Minute) Discard() { a.reset(); a.cur = 0 }

func (a *Minute) reset() {
	a.order = nil
	a.sums = map[string]float64{}
	a.counts = map[string]int{}
}

func (a *Minute) averages() *protocol.Metrics {
	out := protocol.NewMetrics()
	for _, k := range a.order {
		out.Set(k, a.sums[k]/float64(a.counts[k]))
	}
	return out
}
