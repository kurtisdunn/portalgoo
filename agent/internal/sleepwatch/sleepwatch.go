// Package sleepwatch tells the agent when macOS is about to sleep and when it woke (SPEC.md "Sleep").
package sleepwatch

import "time"

// Notice is sent before sleep; the agent closes Done once it has told Portalgoo (or given up), and only then is
// the system allowed to sleep. Waking is sent with Done nil.
type Notice struct {
	Sleeping bool
	Done     chan struct{}
}

// MaxHold is how long sleep waits for the agent. macOS allows up to 30 s.
const MaxHold = 15 * time.Second
