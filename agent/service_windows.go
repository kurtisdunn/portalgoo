//go:build windows

package main

import (
	"log"
	"os"
	"path/filepath"
	"syscall"
	"time"

	"golang.org/x/sys/windows/svc"
)

// serviceName is the Windows service the installer creates (install/install-windows.ps1).
const serviceName = "portalgoo-agent"

// serviceLog sends the log to portalgoo-agent.log next to the config when the Windows service manager started the
// process (a service has no console). Called before anything is logged, so the starting line lands there too.
func serviceLog(cfgPath string) {
	if is, err := svc.IsWindowsService(); err != nil || !is {
		return
	}
	if f, err := os.OpenFile(filepath.Join(filepath.Dir(cfgPath), "portalgoo-agent.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		log.SetOutput(f)
	}
}

// runAsService runs the agent under the Windows service manager when it started the process, and reports
// whether it did.
func runAsService(cfgPath string, run func()) bool {
	is, err := svc.IsWindowsService()
	if err != nil || !is {
		return false
	}
	if err := svc.Run(serviceName, &service{run: run}); err != nil {
		log.Printf("portalgoo-agent: service: %v", err)
	}
	return true
}

type service struct{ run func() }

func (s *service) Execute(_ []string, req <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	status <- svc.Status{State: svc.StartPending}
	done := make(chan struct{})
	go func() { s.run(); close(done) }()
	status <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	for {
		select {
		case c := <-req:
			switch c.Cmd {
			case svc.Interrogate:
				status <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				status <- svc.Status{State: svc.StopPending, WaitHint: 10000}
				stopCh <- syscall.SIGTERM // run() sends the stopping event and flushes, as on SIGTERM elsewhere
				select {
				case <-done:
				case <-time.After(9 * time.Second):
				}
				return false, 0
			}
		case <-done:
			return false, 1 // the agent stopped by itself; a non-zero exit lets the recovery settings restart it
		}
	}
}
