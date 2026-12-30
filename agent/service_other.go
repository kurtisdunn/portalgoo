//go:build !windows

package main

// runAsService is Windows only; elsewhere systemd or launchd runs the agent as a normal process.
func runAsService(string, func()) bool { return false }

// serviceLog is Windows only; elsewhere the log goes to stderr, which systemd and launchd capture.
func serviceLog(string) {}
