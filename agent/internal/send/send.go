// Package send queues batches in memory and posts them to Portalgoo (SPEC.md "Protocol"): gzip, up to 60 batches
// held while Portalgoo is away (oldest dropped), backoff, and logs only when the connection changes state.
package send

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"sync"
	"time"

	"portalgoo-agent/internal/protocol"
)

type Sender struct {
	url    string
	token  string
	agent  protocol.Agent
	client *http.Client
	logf   func(string, ...interface{})
	now    func() time.Time

	mu        sync.Mutex
	sending   bool
	idle      chan struct{} // closed when the send in flight ends
	seq       uint64
	queue     []queuedBatch
	events    []queuedEvent
	inventory *protocol.Inventory // waiting to be sent
	sentInv   string              // JSON of the last inventory Portalgoo accepted

	nextAttempt time.Time
	failures    int
	down        bool      // logged "can't reach" and not yet "back"
	lastDownLog time.Time // the last "can't reach" line, repeated every 15 minutes while it lasts
	lastAuthLog time.Time
	Next        time.Duration // server's preferred interval
	// OnActions receives the actions Portalgoo hands out in an answer. Called outside the lock, after the answer.
	OnActions func([]protocol.Action)
}

// Every queued item has a sequence number, so a finished send removes exactly what it sent, even when items were
// added (and the oldest dropped) while it was in flight.
type queuedBatch struct {
	seq   uint64
	batch protocol.Batch
}

type queuedEvent struct {
	seq   uint64
	event protocol.Event
}

type Options struct {
	Server, Token, CAFile string
	Insecure              bool
	Agent                 protocol.Agent
	Logf                  func(string, ...interface{})
}

func New(o Options) (*Sender, error) {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: o.Insecure} //nolint:gosec // opt-in, documented
	if o.CAFile != "" {
		pem, err := os.ReadFile(o.CAFile)
		if err != nil {
			return nil, fmt.Errorf("caFile: %v", err)
		}
		pool, _ := x509.SystemCertPool()
		if pool == nil {
			pool = x509.NewCertPool()
		}
		if !pool.AppendCertsFromPEM(pem) {
			return nil, fmt.Errorf("caFile %s has no PEM certificates", o.CAFile)
		}
		tr.TLSClientConfig.RootCAs = pool
	}
	logf := o.Logf
	if logf == nil {
		logf = log.Printf
	}
	return &Sender{
		url: o.Server + protocol.IngestPath, token: o.Token, agent: o.Agent,
		client: &http.Client{Timeout: 30 * time.Second, Transport: tr},
		logf:   logf, now: time.Now, Next: 60 * time.Second,
	}, nil
}

// Add queues a batch, dropping the oldest past 60.
func (s *Sender) Add(b protocol.Batch) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seq++
	s.queue = append(s.queue, queuedBatch{s.seq, b})
	if n := len(s.queue) - protocol.MaxBatches; n > 0 {
		s.queue = append([]queuedBatch(nil), s.queue[n:]...)
	}
}

func (s *Sender) Event(kind string, ts time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seq++
	s.events = append(s.events, queuedEvent{s.seq, protocol.Event{Kind: kind, TS: ts.Unix()}})
	if n := len(s.events) - protocol.MaxEvents; n > 0 {
		s.events = append([]queuedEvent(nil), s.events[n:]...)
	}
}

// EventAction queues the result of an action Portalgoo asked for.
func (s *Sender) EventAction(r protocol.ActionResult, ts time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seq++
	s.events = append(s.events, queuedEvent{s.seq, protocol.Event{Kind: "action", TS: ts.Unix(), Action: &r}})
	if n := len(s.events) - protocol.MaxEvents; n > 0 {
		s.events = append([]queuedEvent(nil), s.events[n:]...)
	}
}

// EventRun queues a finished run of a systemd unit, stamped with its end time.
func (s *Sender) EventRun(r protocol.Run) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seq++
	s.events = append(s.events, queuedEvent{s.seq, protocol.Event{Kind: "run", TS: r.End, Run: &r}})
	if n := len(s.events) - protocol.MaxEvents; n > 0 {
		s.events = append([]queuedEvent(nil), s.events[n:]...)
	}
}

// SetInventory sends the inventory with the next request if it differs from what Portalgoo last accepted.
func (s *Sender) SetInventory(inv *protocol.Inventory) {
	b, _ := json.Marshal(inv)
	s.mu.Lock()
	defer s.mu.Unlock()
	if string(b) != s.sentInv {
		s.inventory = inv
	}
}

func (s *Sender) Queued() int { s.mu.Lock(); defer s.mu.Unlock(); return len(s.queue) }

// Due reports whether a send should be tried now (backoff respected).
func (s *Sender) Due() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return !s.sending && !s.now().Before(s.nextAttempt) && (len(s.queue) > 0 || len(s.events) > 0 || s.inventory != nil)
}

// Flush posts everything held. With force (sleep and stop notices) it ignores the backoff and, if another send
// is running, waits for it within ctx's deadline and then sends what's left, so a notice is never skipped.
func (s *Sender) Flush(ctx context.Context, force bool) error {
	s.mu.Lock()
	for s.sending {
		if !force {
			s.mu.Unlock()
			return nil
		}
		idle := s.idle
		s.mu.Unlock()
		select {
		case <-idle:
		case <-ctx.Done():
			return ctx.Err()
		}
		s.mu.Lock()
	}
	if !force && s.now().Before(s.nextAttempt) {
		s.mu.Unlock()
		return nil
	}
	s.sending = true
	s.idle = make(chan struct{})
	req := protocol.Request{Agent: s.agent, Inventory: s.inventory}
	var eventSeqs []uint64
	for _, e := range s.events {
		req.Events = append(req.Events, e.event)
		eventSeqs = append(eventSeqs, e.seq)
	}
	queued := append([]queuedBatch(nil), s.queue...)
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.sending = false
		close(s.idle)
		s.mu.Unlock()
	}()

	// Keep the body under the server's 1 MB limit: send the oldest part first if needed.
	var body []byte
	var err error
	n := len(queued)
	for ; ; n /= 2 {
		req.Batches = make([]protocol.Batch, n)
		for i := 0; i < n; i++ {
			req.Batches[i] = queued[i].batch
		}
		var plain int
		body, plain, err = protocol.Encode(&req)
		if err != nil {
			return err
		}
		if plain <= protocol.MaxBodyBytes || n <= 1 {
			break
		}
	}
	sentBatches := map[uint64]bool{}
	for i := 0; i < n; i++ {
		sentBatches[queued[i].seq] = true
	}
	sentEvents := map[uint64]bool{}
	for _, q := range eventSeqs {
		sentEvents[q] = true
	}
	status, answer, err := s.post(ctx, body)
	next := answer.Next
	if err == nil && status == 200 && len(answer.Actions) > 0 && s.OnActions != nil {
		defer s.OnActions(answer.Actions) // after the unlock below, so the handler may queue results
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	forget := func() {
		kept := s.queue[:0:0]
		for _, q := range s.queue {
			if !sentBatches[q.seq] {
				kept = append(kept, q)
			}
		}
		s.queue = kept
		keptE := s.events[:0:0]
		for _, e := range s.events {
			if !sentEvents[e.seq] {
				keptE = append(keptE, e)
			}
		}
		s.events = keptE
	}
	switch {
	case err == nil && status == 200:
		forget()
		if req.Inventory != nil {
			b, _ := json.Marshal(req.Inventory)
			s.sentInv = string(b)
			if s.inventory == req.Inventory {
				s.inventory = nil
			}
		}
		if s.down {
			s.logf("Reached Portalgoo again after %d failed attempts", s.failures)
		}
		s.down, s.failures = false, 0
		if next > 0 {
			s.Next = time.Duration(next) * time.Second
		}
		s.nextAttempt = s.now().Add(s.Next - 5*time.Second)
		if len(s.queue) > 0 && n < len(queued) { // more left after a split: go again straight away
			s.nextAttempt = time.Time{}
		}
		return nil
	case err == nil && status == 401:
		if s.now().Sub(s.lastAuthLog) >= time.Hour {
			s.logf("Portalgoo refused the token (401); create a new one in Settings > Machines. Retrying every 5 minutes")
			s.lastAuthLog = s.now()
		}
		s.down = true
		s.failures++
		s.nextAttempt = s.now().Add(5 * time.Minute)
		return fmt.Errorf("401")
	case err == nil && (status == 400 || status == 413 || status == 415 || status == 422):
		// The encoder keeps requests inside the server's limits, so this is a bug. Drop exactly what was sent.
		s.logf("Portalgoo rejected a request (HTTP %d); dropped %d batches. This is a bug, please report it", status, n)
		forget()
		if s.inventory == req.Inventory {
			s.inventory = nil
		}
		return fmt.Errorf("HTTP %d", status)
	default:
		if err == nil {
			err = fmt.Errorf("HTTP %d", status)
		}
		s.failures++
		if !s.down {
			s.logf("Can't reach Portalgoo (%v); holding batches in memory (up to 60)", err)
			s.down = true
			s.lastDownLog = s.now()
		} else if s.now().Sub(s.lastDownLog) >= 15*time.Minute {
			s.logf("Still can't reach Portalgoo after %d tries (%v); %d batches held", s.failures, err, len(s.queue))
			s.lastDownLog = s.now()
		}
		back := 15 * time.Second << min(s.failures-1, 5) // 15 s, 30 s ... 8 min
		if back > 5*time.Minute {
			back = 5 * time.Minute
		}
		s.nextAttempt = s.now().Add(back)
		return err
	}
}

func (s *Sender) post(ctx context.Context, body []byte) (int, protocol.Response, error) {
	var out protocol.Response
	r, err := http.NewRequestWithContext(ctx, http.MethodPost, s.url, bytes.NewReader(body))
	if err != nil {
		return 0, out, err
	}
	r.Header.Set("Authorization", "Bearer "+s.token)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Content-Encoding", "gzip")
	r.Header.Set("User-Agent", "portalgoo-agent/"+s.agent.Version)
	resp, err := s.client.Do(r)
	if err != nil {
		return 0, out, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if resp.StatusCode == 200 {
		_ = json.Unmarshal(data, &out)
	}
	return resp.StatusCode, out, nil
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
