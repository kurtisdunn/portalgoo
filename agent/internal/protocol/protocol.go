// Package protocol is the body of POST /api/agent/v1/ingest (SPEC.md "Protocol"), mirroring
// packages/core/src/agent-protocol.ts. The encoder is tested against docs/agent-protocol.schema.json.
package protocol

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"math"
	"regexp"
	"sort"
	"unicode/utf16"
)

const (
	Version        = 1
	IngestPath     = "/api/agent/v1/ingest"
	MaxBatches     = 60
	MaxEvents      = 20
	MaxNumericKeys = 400
	HardMaxKeys    = 2000
	MaxStateKeys   = 1000
	MaxKeyLength   = 200
	MaxStateLength = 200
	MaxBodyBytes   = 1000000
	TokenPrefix    = "hgr_ag_"
	// Docker discovery limits: labelled containers per host, labels per container, bytes per label value.
	MaxContainers  = 200
	MaxLabels      = 32
	MaxLabelLength = 256
	LabelPrefix    = "portalgoo."
)

// MetricKey is the server's key pattern: dotted names starting with a lower-case letter.
var MetricKey = regexp.MustCompile(`^[a-z][A-Za-z0-9_./:@-]*$`)

// TokenPattern is what a valid agent token looks like.
var TokenPattern = regexp.MustCompile(`^hgr_ag_[A-Za-z0-9_-]{32,}$`)

type Agent struct {
	Version  string `json:"version"`
	OS       string `json:"os"`
	Arch     string `json:"arch"`
	Hostname string `json:"hostname,omitempty"`
	Protocol int    `json:"protocol"`
	// Actions the agent will carry out when Portalgoo asks (actions: true in its config): "restart".
	Actions []string `json:"actions,omitempty"`
}

type Disk struct {
	Mount  string  `json:"mount"`
	Device string  `json:"device,omitempty"`
	FS     string  `json:"fs,omitempty"`
	Total  float64 `json:"total,omitempty"`
}

type Interface struct {
	Name      string   `json:"name"`
	MAC       string   `json:"mac,omitempty"`
	Addresses []string `json:"addresses,omitempty"`
	SpeedMbps float64  `json:"speedMbps,omitempty"`
}

// Container is a container that describes its own tile with portalgoo.* labels (SPEC.md "Docker discovery").
// Only labelled containers are listed, and only their portalgoo.* labels are sent.
type Container struct {
	Name   string            `json:"name"`
	Labels map[string]string `json:"labels"`
}

type Inventory struct {
	OS         string      `json:"os,omitempty"`
	OSVersion  string      `json:"osVersion,omitempty"`
	Kernel     string      `json:"kernel,omitempty"`
	CPUModel   string      `json:"cpuModel,omitempty"`
	Cores      int         `json:"cores,omitempty"`
	MemTotal   float64     `json:"memTotal,omitempty"`
	BootTime   int64       `json:"bootTime,omitempty"`
	Disks      []Disk      `json:"disks,omitempty"`
	Interfaces []Interface `json:"interfaces,omitempty"`
	Containers []Container `json:"containers,omitempty"`
}

// Metrics keeps the agent's key order, so the server's 400-key cap keeps the same keys every minute.
type Metrics struct {
	keys   []string
	values map[string]float64
}

func NewMetrics() *Metrics { return &Metrics{values: map[string]float64{}} }

// Set records a value. NaN and infinities are skipped: JSON can't carry them and the server would refuse the batch.
func (m *Metrics) Set(k string, v float64) {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return
	}
	if _, ok := m.values[k]; !ok {
		m.keys = append(m.keys, k)
	}
	m.values[k] = v
}
func (m *Metrics) Get(k string) (float64, bool) { v, ok := m.values[k]; return v, ok }
func (m *Metrics) Len() int                     { return len(m.keys) }
func (m *Metrics) Keys() []string               { return m.keys }

func (m *Metrics) MarshalJSON() ([]byte, error) {
	var b bytes.Buffer
	b.WriteByte('{')
	for i, k := range m.keys {
		if i > 0 {
			b.WriteByte(',')
		}
		kb, _ := json.Marshal(k)
		b.Write(kb)
		b.WriteByte(':')
		vb, err := json.Marshal(m.values[k])
		if err != nil {
			return nil, err
		}
		b.Write(vb)
	}
	b.WriteByte('}')
	return b.Bytes(), nil
}

func (m *Metrics) UnmarshalJSON(data []byte) error {
	var raw map[string]float64
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	*m = *NewMetrics()
	for k, v := range raw {
		m.Set(k, v)
	}
	return nil
}

type Batch struct {
	TS      int64             `json:"ts"`
	Metrics *Metrics          `json:"metrics"`
	States  map[string]string `json:"states"`
}

type Event struct {
	Kind   string        `json:"kind"` // sleeping, starting, stopping, action, run
	TS     int64         `json:"ts"`
	Action *ActionResult `json:"action,omitempty"`
	Run    *Run          `json:"run,omitempty"`
}

// Limits on a run event (SPEC.md "Protocol"): the log's last lines, each cut short, and restic summaries per run.
const (
	MaxRunLogLines   = 40
	MaxRunLogLine    = 240
	MaxRunSummaries  = 10
	MaxRunUnitLength = 128
)

// Run is one finished run of a configured systemd unit (a backup, usually), sent once as a "run" event.
type Run struct {
	Unit     string   `json:"unit"`   // without .service
	Result   string   `json:"result"` // systemd's Result: success, exit-code, timeout, signal, ...
	Start    int64    `json:"start"`  // epoch seconds
	End      int64    `json:"end"`    // epoch seconds
	ExitCode *int     `json:"exitCode,omitempty"`
	Restic   []Restic `json:"restic,omitempty"` // summaries of `restic backup --json` printed during the run
	Log      []string `json:"log,omitempty"`    // the run's last log lines, oldest first
}

// Restic is restic's backup summary (its JSON "summary" message), in Portalgoo's names.
type Restic struct {
	Snapshot        string  `json:"snapshot,omitempty"`
	FilesNew        int64   `json:"filesNew"`
	FilesChanged    int64   `json:"filesChanged"`
	FilesUnmodified int64   `json:"filesUnmodified"`
	FilesProcessed  int64   `json:"filesProcessed"`
	BytesProcessed  int64   `json:"bytesProcessed"`
	DataAdded       int64   `json:"dataAdded"`                 // before compression
	DataAddedPacked int64   `json:"dataAddedPacked,omitempty"` // what was stored (restic 0.17+)
	DurationSeconds float64 `json:"durationSeconds"`
}

// Action is something Portalgoo asks the agent to do, handed out in the ingest response.
type Action struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"` // restart
	Container string `json:"container"`
}

// ActionResult reports how an action went, as an "action" event.
type ActionResult struct {
	ID      string `json:"id"`
	Kind    string `json:"kind"`
	Target  string `json:"target"`
	OK      bool   `json:"ok"`
	Message string `json:"message,omitempty"`
}

type Request struct {
	Agent     Agent      `json:"agent"`
	Inventory *Inventory `json:"inventory,omitempty"`
	Batches   []Batch    `json:"batches"`
	Events    []Event    `json:"events,omitempty"`
}

type Response struct {
	Next    int      `json:"next"`
	Actions []Action `json:"actions,omitempty"`
}

// Encode gives the gzip body and its size before compression. The body is kept inside the server's hard limits
// (SPEC.md "Schema and limits"): valid keys only, the first 2,000 metrics and 1,000 states of a batch, states
// at most 200 characters, 20 events, 60 batches. The caller's request isn't changed.
func Encode(r *Request) ([]byte, int, error) {
	out := *r
	if out.Batches == nil {
		out.Batches = []Batch{}
	}
	if len(out.Batches) > MaxBatches {
		out.Batches = out.Batches[len(out.Batches)-MaxBatches:]
	}
	if len(out.Events) > MaxEvents {
		out.Events = out.Events[len(out.Events)-MaxEvents:]
	}
	evs := make([]Event, len(out.Events))
	for i, e := range out.Events {
		if e.Run != nil {
			r := CapRun(*e.Run)
			e.Run = &r
		}
		evs[i] = e
	}
	out.Events = evs
	bs := make([]Batch, len(out.Batches))
	for i, b := range out.Batches {
		bs[i] = capBatch(b)
	}
	out.Batches = bs
	plain, err := json.Marshal(&out)
	if err != nil {
		return nil, 0, err
	}
	var gz bytes.Buffer
	w := gzip.NewWriter(&gz)
	if _, err := w.Write(plain); err != nil {
		return nil, 0, err
	}
	if err := w.Close(); err != nil {
		return nil, 0, err
	}
	return gz.Bytes(), len(plain), nil
}

// CapRun keeps a run inside the limits: the last MaxRunLogLines lines of at most MaxRunLogLine characters, and
// the last MaxRunSummaries restic summaries.
func CapRun(r Run) Run {
	r.Unit = truncateUTF16(r.Unit, MaxRunUnitLength)
	r.Result = truncateUTF16(r.Result, 64)
	if len(r.Log) > MaxRunLogLines {
		r.Log = r.Log[len(r.Log)-MaxRunLogLines:]
	}
	lines := make([]string, len(r.Log))
	for i, l := range r.Log {
		lines[i] = truncateUTF16(l, MaxRunLogLine)
	}
	r.Log = lines
	rs := r.Restic
	if len(rs) > MaxRunSummaries {
		rs = rs[len(rs)-MaxRunSummaries:]
	}
	r.Restic = append([]Restic(nil), rs...) // a copy: the caller's request isn't changed
	for i := range r.Restic {
		r.Restic[i].Snapshot = truncateUTF16(r.Restic[i].Snapshot, 64)
	}
	return r
}

// CleanKey makes a key the server accepts, or returns "" if it can't.
func CleanKey(k string) string {
	if len(k) > MaxKeyLength || !MetricKey.MatchString(k) {
		return ""
	}
	return k
}

// SanitizeName turns a free-form name (a container, a VM) into a key segment.
var unsafeChars = regexp.MustCompile(`[^A-Za-z0-9_.:@-]+`)

func SanitizeName(s string) string {
	s = unsafeChars.ReplaceAllString(s, "_")
	if len(s) > 100 {
		s = s[:100]
	}
	return s
}

func capBatch(b Batch) Batch {
	m := NewMetrics()
	if b.Metrics != nil {
		for _, k := range b.Metrics.keys {
			if m.Len() >= HardMaxKeys {
				break
			}
			if CleanKey(k) != "" {
				m.Set(k, b.Metrics.values[k])
			}
		}
	}
	states := map[string]string{} // always sent, so "no states" is never read as "states unchanged"
	keys := make([]string, 0, len(b.States))
	for k := range b.States {
		if CleanKey(k) != "" {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	for _, k := range keys {
		if len(states) >= MaxStateKeys {
			break
		}
		states[k] = truncateUTF16(b.States[k], MaxStateLength)
	}
	return Batch{TS: b.TS, Metrics: m, States: states}
}

// truncateUTF16 cuts s to at most n UTF-16 code units (how the server's JavaScript counts string length).
func truncateUTF16(s string, n int) string {
	if len(s) <= n {
		return s
	}
	units := 0
	for i, r := range s {
		units += len(utf16.Encode([]rune{r}))
		if units > n {
			return s[:i]
		}
	}
	return s
}
