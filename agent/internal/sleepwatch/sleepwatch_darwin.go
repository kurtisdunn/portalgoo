//go:build darwin && cgo

package sleepwatch

/*
#cgo LDFLAGS: -framework IOKit -framework CoreFoundation
int portalgooWatchPower(void);
*/
import "C"

import (
	"runtime"
	"time"
)

var notices chan Notice

// Watch starts listening for power notifications on a thread of its own. Nil if they aren't available.
func Watch() <-chan Notice {
	notices = make(chan Notice, 4)
	ready := make(chan bool)
	go func() {
		runtime.LockOSThread()
		ready <- true
		C.portalgooWatchPower() // runs the CFRunLoop; returns only on failure
	}()
	<-ready
	return notices
}

//export portalgooPowerEvent
func portalgooPowerEvent(kind C.int) {
	if kind == 1 {
		done := make(chan struct{})
		select {
		case notices <- Notice{Sleeping: true, Done: done}:
		default:
			return
		}
		select {
		case <-done:
		case <-time.After(MaxHold):
		}
		return
	}
	select {
	case notices <- Notice{Sleeping: false}:
	default:
	}
}
