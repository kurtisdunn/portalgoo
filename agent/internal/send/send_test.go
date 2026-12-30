package send

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"portalgoo-agent/internal/protocol"
)

type fakeServer struct {
	mu       sync.Mutex
	status   int
	requests []protocol.Request
}

func (f *fakeServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Header.Get("Content-Encoding") != "gzip" || r.Header.Get("Authorization") != "Bearer hgr_ag_x" || r.URL.Path != protocol.IngestPath {
		w.WriteHeader(400)
		return
	}
	zr, _ := gzip.NewReader(r.Body)
	var req protocol.Request
	_ = json.NewDecoder(zr).Decode(&req)
	f.requests = append(f.requests, req)
	w.WriteHeader(f.status)
	_, _ = w.Write([]byte(`{"next":60}`))
}

func batch(ts int64) protocol.Batch {
	m := protocol.NewMetrics()
	m.Set("cpu.percent", float64(ts%100))
	return protocol.Batch{TS: ts, Metrics: m}
}

func TestQueueBackoffAndRecovery(t *testing.T) {
	srv := &fakeServer{status: 503}
	ts := httptest.NewServer(srv)
	defer ts.Close()
	var logs []string
	clock := time.Unix(1764590400, 0)
	s, _ := New(Options{Server: ts.URL, Token: "hgr_ag_x", Agent: protocol.Agent{Version: "t", OS: "linux", Arch: "amd64"},
		Logf: func(f string, a ...interface{}) { logs = append(logs, f) }})
	s.now = func() time.Time { return clock }
	ctx := context.Background()

	for i := int64(0); i < 70; i++ {
		s.Add(batch(1764590400 + i*60))
	}
	if s.Queued() != 60 {
		t.Fatalf("queued %d, want 60 (oldest dropped)", s.Queued())
	}
	s.Event("starting", clock)
	if err := s.Flush(ctx, false); err == nil {
		t.Fatal("503 counted as sent")
	}
	if s.Due() {
		t.Fatal("no backoff after a failure")
	}
	_ = s.Flush(ctx, true) // second failure: logged once only
	if len(logs) != 1 {
		t.Fatalf("logs %v", logs)
	}

	srv.status = 200
	clock = clock.Add(10 * time.Minute)
	if !s.Due() {
		t.Fatal("not due after backoff")
	}
	if err := s.Flush(ctx, false); err != nil {
		t.Fatal(err)
	}
	last := srv.requests[len(srv.requests)-1]
	if len(last.Batches) != 60 || last.Batches[0].TS != 1764590400+10*60 || len(last.Events) != 1 {
		t.Fatalf("sent %d batches from %d, %d events", len(last.Batches), last.Batches[0].TS, len(last.Events))
	}
	if s.Queued() != 0 || len(logs) != 2 {
		t.Fatalf("queue %d, logs %v", s.Queued(), logs)
	}
}

func TestUnauthorizedAndRejected(t *testing.T) {
	srv := &fakeServer{status: 401}
	ts := httptest.NewServer(srv)
	defer ts.Close()
	var logs []string
	clock := time.Unix(1764590400, 0)
	s, _ := New(Options{Server: ts.URL, Token: "hgr_ag_x", Agent: protocol.Agent{Version: "t", OS: "linux", Arch: "amd64"},
		Logf: func(f string, a ...interface{}) { logs = append(logs, f) }})
	s.now = func() time.Time { return clock }
	s.Add(batch(1764590400))
	_ = s.Flush(context.Background(), false)
	clock = clock.Add(4 * time.Minute)
	if s.Due() {
		t.Fatal("401 retried before 5 minutes")
	}
	clock = clock.Add(time.Minute)
	_ = s.Flush(context.Background(), false)
	if len(logs) != 1 || s.Queued() != 1 {
		t.Fatalf("logs %v, queued %d", logs, s.Queued())
	}
	srv.status = 422
	clock = clock.Add(5 * time.Minute)
	_ = s.Flush(context.Background(), false)
	if s.Queued() != 0 {
		t.Fatal("422 batch kept")
	}
}

func TestInventoryOnlyWhenChanged(t *testing.T) {
	srv := &fakeServer{status: 200}
	ts := httptest.NewServer(srv)
	defer ts.Close()
	s, _ := New(Options{Server: ts.URL, Token: "hgr_ag_x", Agent: protocol.Agent{Version: "t", OS: "linux", Arch: "amd64"}, Logf: func(string, ...interface{}) {}})
	inv := &protocol.Inventory{OS: "Linux", Cores: 4}
	s.SetInventory(inv)
	_ = s.Flush(context.Background(), true)
	s.SetInventory(&protocol.Inventory{OS: "Linux", Cores: 4})
	s.Add(batch(1764590400))
	_ = s.Flush(context.Background(), true)
	if srv.requests[0].Inventory == nil || srv.requests[1].Inventory != nil {
		t.Fatal("inventory sent again without a change")
	}
}

// blockingServer holds the first request until release is closed.
type blockingServer struct {
	mu       sync.Mutex
	n        int
	release  chan struct{}
	started  chan struct{}
	requests []protocol.Request
}

func (b *blockingServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	zr, _ := gzip.NewReader(r.Body)
	var req protocol.Request
	_ = json.NewDecoder(zr).Decode(&req)
	b.mu.Lock()
	b.n++
	first := b.n == 1
	b.mu.Unlock()
	if first {
		close(b.started)
		<-b.release
	}
	b.mu.Lock()
	b.requests = append(b.requests, req)
	b.mu.Unlock()
	_, _ = w.Write([]byte(`{"next":60}`))
}

func newBlocking(t *testing.T) (*blockingServer, *Sender, func()) {
	b := &blockingServer{release: make(chan struct{}), started: make(chan struct{})}
	ts := httptest.NewServer(b)
	s, _ := New(Options{Server: ts.URL, Token: "hgr_ag_x", Agent: protocol.Agent{Version: "t", OS: "darwin", Arch: "arm64"}, Logf: func(string, ...interface{}) {}})
	return b, s, ts.Close
}

// Review 2: a sleep or stop notice sent while another send is running must wait for it, not vanish.
func TestForcedFlushWaitsForTheSendInFlight(t *testing.T) {
	b, s, stop := newBlocking(t)
	defer stop()
	s.Add(batch(1764590400))
	go func() { _ = s.Flush(context.Background(), false) }()
	<-b.started
	s.Event("stopping", time.Unix(1764590470, 0))
	go func() { time.Sleep(100 * time.Millisecond); close(b.release) }()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := s.Flush(ctx, true); err != nil {
		t.Fatal(err)
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	found := false
	for _, r := range b.requests {
		for _, e := range r.Events {
			found = found || e.Kind == "stopping"
		}
	}
	if !found {
		t.Fatalf("the stopping event never reached Portalgoo (%d requests)", len(b.requests))
	}
}

// Review 3: a batch added while a POST is in flight with a full queue must survive the send's clean-up.
func TestBatchAddedDuringSendIsKept(t *testing.T) {
	b, s, stop := newBlocking(t)
	defer stop()
	for i := int64(0); i < 60; i++ {
		s.Add(batch(1764590400 + i*60))
	}
	done := make(chan struct{})
	go func() { _ = s.Flush(context.Background(), false); close(done) }()
	<-b.started
	s.Add(batch(1764590400 + 60*60)) // queue full: the oldest (already being sent) is dropped
	close(b.release)
	<-done
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.queue) != 1 || s.queue[0].batch.TS != 1764590400+60*60 {
		t.Fatalf("queue after send: %d items", len(s.queue))
	}
}

// A Portalgoo that hangs once (the client times out awaiting headers) and then answers: the sender must recover.
func TestRecoversAfterATimeout(t *testing.T) {
	var mu sync.Mutex
	calls := 0
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		calls++
		n := calls
		mu.Unlock()
		if n == 1 {
			time.Sleep(700 * time.Millisecond)
		}
		_, _ = w.Write([]byte(`{"next":60}`))
	}))
	defer ts.Close()
	s, _ := New(Options{Server: ts.URL, Token: "hgr_ag_x", Agent: protocol.Agent{Version: "t", OS: "linux", Arch: "amd64"},
		Logf: func(string, ...interface{}) {}})
	s.client.Timeout = 300 * time.Millisecond
	start := time.Now()
	s.now = func() time.Time { return start.Add(time.Since(start) * 100) } // 100x: the 15 s backoff takes 150 ms
	s.Add(batch(1764590400))
	deadline := time.Now().Add(5 * time.Second)
	for s.Queued() > 0 && time.Now().Before(deadline) {
		if s.Due() {
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			_ = s.Flush(ctx, false)
			cancel()
		}
		time.Sleep(20 * time.Millisecond)
	}
	if s.Queued() != 0 {
		mu.Lock()
		defer mu.Unlock()
		t.Fatalf("still %d queued after %d requests", s.Queued(), calls)
	}
}

func TestStillDownIsLoggedEveryQuarterHour(t *testing.T) {
	srv := &fakeServer{status: 503}
	ts := httptest.NewServer(srv)
	defer ts.Close()
	var logs []string
	clock := time.Unix(1764590400, 0)
	s, _ := New(Options{Server: ts.URL, Token: "hgr_ag_x", Agent: protocol.Agent{Version: "t", OS: "linux", Arch: "amd64"},
		Logf: func(f string, a ...interface{}) { logs = append(logs, f) }})
	s.now = func() time.Time { return clock }
	s.Add(batch(1764590400))
	for i := 0; i < 8; i++ { // a try every 5 minutes for 40 minutes
		_ = s.Flush(context.Background(), true)
		clock = clock.Add(5 * time.Minute)
	}
	if len(logs) != 3 { // the first, then at 15 and 30 minutes
		t.Fatalf("%d log lines: %v", len(logs), logs)
	}
}

func TestActionsHandedOverAndResultsSent(t *testing.T) {
	var got []protocol.Request
	var mu sync.Mutex
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		zr, _ := gzip.NewReader(r.Body)
		var req protocol.Request
		_ = json.NewDecoder(zr).Decode(&req)
		mu.Lock()
		got = append(got, req)
		first := len(got) == 1
		mu.Unlock()
		if first {
			_, _ = w.Write([]byte(`{"next":60,"actions":[{"id":"a1","kind":"restart","container":"plex"}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"next":60}`))
	}))
	defer ts.Close()
	s, _ := New(Options{Server: ts.URL, Token: "hgr_ag_x", Agent: protocol.Agent{Version: "t", OS: "linux", Arch: "amd64", Actions: []string{"restart"}}})
	var handed []protocol.Action
	s.OnActions = func(a []protocol.Action) {
		handed = a
		s.EventAction(protocol.ActionResult{ID: a[0].ID, Kind: a[0].Kind, Target: a[0].Container, OK: true}, time.Unix(1764590460, 0))
	}
	s.Add(batch(1764590400))
	if err := s.Flush(context.Background(), true); err != nil {
		t.Fatal(err)
	}
	if len(handed) != 1 || handed[0].Container != "plex" {
		t.Fatalf("actions handed over: %+v", handed)
	}
	if err := s.Flush(context.Background(), true); err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || len(got[1].Events) != 1 || got[1].Events[0].Kind != "action" || got[1].Events[0].Action == nil || !got[1].Events[0].Action.OK {
		t.Fatalf("second request: %+v", got)
	}
	if len(got[0].Agent.Actions) != 1 {
		t.Fatal("the agent should say it takes restarts")
	}
}
