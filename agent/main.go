// portalgoo-agent pushes a host's metrics to Portalgoo once a minute (SPEC.md "The host agent").
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"

	"portalgoo-agent/internal/collect"
	"portalgoo-agent/internal/config"
	"portalgoo-agent/internal/protocol"
	"portalgoo-agent/internal/send"
	"portalgoo-agent/internal/sleepwatch"
)

// stopCh receives SIGTERM and SIGINT, and the Windows service manager's stop request (service_windows.go).
var stopCh = make(chan os.Signal, 1)

// Set at build time with -ldflags "-X main.version=...".
var version = "0.5.2"

func main() {
	cfgPath := flag.String("config", config.DefaultPath(), "config file")
	once := flag.Bool("once", false, "collect one batch, print the request JSON and exit (sends nothing)")
	showVersion := flag.Bool("version", false, "print the version and exit")
	flag.Parse()
	log.SetFlags(0)
	if *showVersion {
		fmt.Printf("portalgoo-agent %s %s/%s %s\n", version, runtime.GOOS, runtime.GOARCH, runtime.Version())
		return
	}
	if *once {
		printOnce(*cfgPath)
		return
	}
	serviceLog(*cfgPath)
	cfg, err := config.Load(*cfgPath)
	if err != nil {
		log.Fatalf("portalgoo-agent: %v", err)
	}
	a := newAgent(cfg)
	s, err := send.New(send.Options{Server: cfg.Server, Token: cfg.Token, CAFile: cfg.CAFile, Insecure: cfg.Insecure, Agent: a.info})
	if err != nil {
		log.Fatalf("portalgoo-agent: %v", err)
	}
	a.sender = s
	if cfg.Actions && a.docker != nil {
		s.OnActions = func(acts []protocol.Action) { go a.runActions(acts) }
	}
	log.Printf("portalgoo-agent %s starting: sending to %s every %s, sampling every %s", version, cfg.Server, cfg.Interval, cfg.Sample)
	if !runAsService(*cfgPath, a.run) {
		a.run()
	}
}

type agent struct {
	cfg     *config.Config
	info    protocol.Agent
	fast    *collect.Fast
	minute  *collect.Minute
	docker  *collect.Docker
	smart   *collect.Smart
	gpu     *collect.GPU
	customs []*collect.Custom
	runs    *collect.Runs
	sender  *send.Sender
	lastInv time.Time
	inv     *protocol.Inventory // the machine's inventory, rebuilt every 15 minutes; containers are added per batch
	lastErr map[string]string   // collector errors, logged when they change
}

func newAgent(cfg *config.Config) *agent {
	hn := cfg.Hostname
	if hn == "" {
		hn, _ = os.Hostname()
	}
	if len(hn) > 255 {
		hn = hn[:255]
	}
	info := protocol.Agent{Version: version, OS: runtime.GOOS, Arch: runtime.GOARCH, Hostname: hn, Protocol: protocol.Version}
	if cfg.Actions && cfg.ContainersURL != "" {
		info.Actions = []string{"restart"}
	}
	return &agent{
		cfg:     cfg,
		info:    info,
		fast:    collect.NewFast(),
		minute:  collect.NewMinute(cfg.Sample),
		docker:  collect.NewDocker(cfg.ContainersURL),
		smart:   collect.NewSmart(cfg.Smart),
		gpu:     collect.NewGPU(cfg.GPU),
		customs: collect.NewCustoms(cfg.Collectors),
		runs:    collect.NewRuns(),
		lastErr: map[string]string{},
	}
}

func (a *agent) run() {
	stop := stopCh
	signal.Notify(stop, syscall.SIGTERM, syscall.SIGINT)
	sleeps := sleepwatch.Watch()

	a.sender.Event("starting", time.Now())
	a.inv = collect.Inventory(collect.Mounts(a.cfg.Disks))
	a.lastInv = time.Now()
	a.docker.Collect(protocol.NewMetrics(), map[string]string{}) // the labelled containers go with the first inventory
	a.sendInventory()
	a.fast.Sample(time.Now()) // baseline for rates
	a.flushAsync()            // the starting event and inventory go now, not in a minute

	// Ticks on whole multiples of the sample interval, so batches line up with the minute.
	next := time.Now().Truncate(a.cfg.Sample).Add(a.cfg.Sample)
	timer := time.NewTimer(time.Until(next))
	for {
		select {
		case <-timer.C:
			now := time.Now()
			if ts, avg := a.minute.Add(now, a.fast.Sample(now)); avg != nil {
				a.finishBatch(ts, avg, now)
			}
			next = now.Truncate(a.cfg.Sample).Add(a.cfg.Sample)
			timer.Reset(time.Until(next))
		case n := <-sleeps:
			if n.Sleeping {
				a.sender.Event("sleeping", time.Now())
				ctx, cancel := context.WithTimeout(context.Background(), sleepwatch.MaxHold-2*time.Second)
				_ = a.sender.Flush(ctx, true)
				cancel()
				close(n.Done)
			} else {
				a.fast.Reset()
				a.minute.Discard()
				a.fast.Sample(time.Now())
			}
		case sig := <-stop:
			log.Printf("portalgoo-agent stopping (%s)", sig)
			a.sender.Event("stopping", time.Now())
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			_ = a.sender.Flush(ctx, true)
			cancel()
			return
		}
	}
}

// finishBatch adds the once-a-minute readings to the averages and queues the batch.
func (a *agent) finishBatch(ts int64, m *protocol.Metrics, now time.Time) {
	states := a.slow(m, now)
	b := protocol.Batch{TS: ts, Metrics: m}
	if len(states) > 0 {
		b.States = states
	}
	a.sender.Add(b)
	if now.Sub(a.lastInv) >= 15*time.Minute {
		a.inv = collect.Inventory(collect.Mounts(a.cfg.Disks))
		a.lastInv = now
	}
	a.sendInventory() // sent only when it differs from what Portalgoo has, so a new labelled container shows within a minute
	if a.sender.Due() {
		a.flushAsync()
	}
}

func (a *agent) slow(m *protocol.Metrics, now time.Time) map[string]string {
	states := map[string]string{}
	collect.Uptime(m)
	collect.Battery(m)
	collect.Disks(m, collect.Mounts(a.cfg.Disks))
	a.note("containers", a.docker.Collect(m, states))
	if a.cfg.Libvirt {
		collect.VMs(states)
	}
	collect.Units(m, states, a.cfg.Units)
	if a.sender != nil {
		for _, r := range a.runs.Collect(a.cfg.Units) {
			a.sender.EventRun(r)
		}
	}
	// A disk or share that stopped answering is skipped (never waited on); say so once, and once when it's back.
	var stuck error
	if s := collect.StuckMounts(); len(s) > 0 {
		stuck = fmt.Errorf("not answering, skipped until they do: %s", strings.Join(s, ", "))
	}
	a.note("disks", stuck)
	collect.RAID(m, states)
	a.smart.Collect(m, states, now)
	a.note("gpu", a.gpu.Collect(m, states, now))
	for i, c := range a.customs {
		a.note(fmt.Sprintf("custom%d", i), c.Due(now, m, states))
	}
	return states
}

// note logs a collector's error when it starts or changes, and once when it clears.
func (a *agent) note(name string, err error) {
	msg := ""
	if err != nil {
		msg = err.Error()
	}
	if msg == a.lastErr[name] {
		return
	}
	if msg == "" {
		log.Printf("%s: working again", name)
	} else {
		log.Printf("%s: %s", name, msg)
	}
	a.lastErr[name] = msg
}

// runActions carries out what Portalgoo asked for and reports each result, sent at once rather than in a minute.
func (a *agent) runActions(acts []protocol.Action) {
	for _, act := range acts {
		r := protocol.ActionResult{ID: act.ID, Kind: act.Kind, Target: act.Container}
		var err error
		switch act.Kind {
		case "restart":
			err = a.docker.Restart(act.Container)
		default:
			err = fmt.Errorf("this agent doesn't know the action %q", act.Kind)
		}
		r.OK = err == nil
		if err != nil {
			r.Message = err.Error()
			log.Printf("action %s %s failed: %v", act.Kind, act.Container, err)
		} else {
			log.Printf("action %s %s done", act.Kind, act.Container)
		}
		a.sender.EventAction(r, time.Now())
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	_ = a.sender.Flush(ctx, true) // forced: the result goes now, not at the next minute
}

// sendInventory queues the inventory with the current labelled containers.
func (a *agent) sendInventory() {
	inv := *a.inv
	inv.Containers = a.docker.Labelled()
	a.sender.SetInventory(&inv)
}

func (a *agent) flushAsync() {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()
		_ = a.sender.Flush(ctx, false)
	}()
}

// printOnce collects two samples two seconds apart and prints the request it would send.
func printOnce(path string) {
	cfg, err := config.Load(path)
	if err != nil {
		cfg, _ = config.Parse([]byte("server: http://localhost\ntoken: hgr_ag_" + "00000000000000000000000000000000\n"))
	}
	a := newAgent(cfg)
	a.fast.Sample(time.Now())
	time.Sleep(2 * time.Second)
	now := time.Now()
	m := a.fast.Sample(now)
	a.smart.RefreshNow() // -once waits for the disks instead of reading them in the background
	states := a.slow(m, now)
	inv := collect.Inventory(collect.Mounts(cfg.Disks))
	inv.Containers = a.docker.Labelled()
	req := protocol.Request{Agent: a.info, Inventory: inv,
		Batches: []protocol.Batch{{TS: now.Unix() - now.Unix()%60, Metrics: m, States: states}}}
	out, _ := json.MarshalIndent(req, "", "  ")
	fmt.Println(string(out))
}
