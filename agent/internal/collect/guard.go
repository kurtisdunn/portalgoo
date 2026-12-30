package collect

import (
	"context"
	"errors"
	"os/exec"
	"sort"
	"sync"
	"time"
)

// A call that can block without limit must never run on the agent's main loop: one hung disk (a network share
// whose server went away, a drive that stopped answering) used to stop the whole agent, with no batches sent and no
// log line, until it was restarted. Guard runs such calls with a time limit, and while one is still stuck it
// doesn't start another for the same key, so stuck calls can't pile up.
type Guard struct {
	mu    sync.Mutex
	stuck map[string]time.Time // key -> when the call that hasn't returned started
}

// ErrStuck means the call didn't answer in time, or an earlier one for the same key still hasn't.
var ErrStuck = errors.New("not answering")

func NewGuard() *Guard { return &Guard{stuck: map[string]time.Time{}} }

// fsGuard bounds filesystem calls on mounts (statfs, stat).
var fsGuard = NewGuard()

// Stuck lists the keys whose calls haven't returned, sorted, for the agent's log.
func (g *Guard) Stuck() []string {
	g.mu.Lock()
	defer g.mu.Unlock()
	out := make([]string, 0, len(g.stuck))
	for k := range g.stuck {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// Bounded runs fn for key with a limit of d. It returns ErrStuck when fn takes longer (fn keeps running in the
// background and clears the key when it finally returns) or when an earlier call for key is still running.
func Bounded[T any](g *Guard, key string, d time.Duration, fn func() (T, error)) (T, error) {
	var zero T
	g.mu.Lock()
	if _, busy := g.stuck[key]; busy {
		g.mu.Unlock()
		return zero, ErrStuck
	}
	g.stuck[key] = time.Now()
	g.mu.Unlock()

	type result struct {
		v   T
		err error
	}
	done := make(chan result, 1) // buffered: a late answer never blocks the goroutine
	go func() {
		v, err := fn()
		g.mu.Lock()
		delete(g.stuck, key)
		g.mu.Unlock()
		done <- result{v, err}
	}()
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case r := <-done:
		return r.v, r.err
	case <-t.C:
		return zero, ErrStuck
	}
}

// waitDelay is how long a command gets after its timeout to exit and close its output. Without it, a script whose
// children hold its stdout open (or a process stuck in the kernel) makes Wait block forever even after the kill.
const waitDelay = 2 * time.Second

// runCommand runs a program with a timeout and returns its standard output. It never blocks longer than
// timeout + waitDelay, whatever the program and its children do.
func runCommand(timeout time.Duration, name string, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.WaitDelay = waitDelay
	return cmd.Output()
}

// StuckMounts lists the filesystem calls that haven't returned ("statfs /Volumes/Media"), for the agent's log.
func StuckMounts() []string { return fsGuard.Stuck() }
