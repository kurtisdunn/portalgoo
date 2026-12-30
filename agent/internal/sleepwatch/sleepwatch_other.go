//go:build !darwin || !cgo

package sleepwatch

// Watch returns nil where there are no sleep notifications (Linux, or a macOS build without cgo).
func Watch() <-chan Notice { return nil }
