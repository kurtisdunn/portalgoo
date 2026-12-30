package collect

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"portalgoo-agent/internal/protocol"
)

// SmartEvery is how often disk health is read: drives don't change faster, and each read can wake a disk.
const SmartEvery = time.Hour

// Smart reads disk health with smartctl (SPEC.md "What it collects": smart.<device>.*). It runs in the background
// once an hour; every batch repeats the last result so the snapshot always has it. Disks in standby are skipped
// (`-n standby`) and keep their previous reading. Without smartctl, or without permission to run it, the reason
// goes in the state agent.smart and no smart.* keys are sent.
type Smart struct {
	mu      sync.Mutex
	running bool
	last    time.Time
	metrics map[string]float64
	order   []string
	states  map[string]string
	status  string
	run     func(ctx context.Context, args ...string) ([]byte, error)
	sysRoot string
}

func NewSmart(enabled bool) *Smart {
	if !enabled {
		return nil
	}
	return &Smart{
		metrics: map[string]float64{},
		states:  map[string]string{},
		run:     runSmartctl,
		sysRoot: hostPath("HOST_SYS", "/sys"),
	}
}

func runSmartctl(ctx context.Context, args ...string) ([]byte, error) {
	path, err := exec.LookPath("smartctl")
	if err != nil {
		for _, p := range []string{"/usr/sbin/smartctl", "/usr/local/sbin/smartctl", "/opt/homebrew/bin/smartctl", "/usr/local/bin/smartctl"} {
			if _, e := os.Stat(p); e == nil {
				path, err = p, nil
				break
			}
		}
	}
	if err != nil {
		return nil, errNoSmartctl
	}
	// smartctl's exit code is a bit mask that is non-zero for warnings too; the JSON is what counts.
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.WaitDelay = waitDelay
	out, err := cmd.Output()
	if len(out) > 0 {
		return out, nil
	}
	return nil, err
}

type smartError string

func (e smartError) Error() string { return string(e) }

const errNoSmartctl = smartError("not installed")

// Collect adds the last reading and starts a new one in the background when it's due.
func (s *Smart) Collect(m *protocol.Metrics, states map[string]string, now time.Time) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.running && (s.last.IsZero() || now.Sub(s.last) >= SmartEvery) {
		s.running = true
		s.last = now
		go s.refresh()
	}
	for _, k := range s.order {
		m.Set(k, s.metrics[k])
	}
	for k, v := range s.states {
		states[k] = v
	}
	if s.status != "" {
		states["agent.smart"] = s.status
	}
}

// RefreshNow reads every disk before returning (for portalgoo-agent -once).
func (s *Smart) RefreshNow() {
	if s == nil {
		return
	}
	s.mu.Lock()
	s.running, s.last = true, time.Now()
	s.mu.Unlock()
	s.refresh()
}

func (s *Smart) refresh() {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	m := protocol.NewMetrics()
	states := map[string]string{}
	status := s.read(ctx, m, states)
	emmc(s.sysRoot, m)

	s.mu.Lock()
	defer s.mu.Unlock()
	s.running = false
	s.status = status
	// A disk skipped in standby keeps its last reading; one that's gone loses it.
	for _, k := range m.Keys() {
		v, _ := m.Get(k)
		if _, ok := s.metrics[k]; !ok {
			s.order = append(s.order, k)
		}
		s.metrics[k] = v
	}
	for k, v := range states {
		s.states[k] = v
	}
}

type smartScan struct {
	Devices []struct {
		Name string `json:"name"`
		Type string `json:"type"`
	} `json:"devices"`
}

// read scans for disks and reads each one. The answer is the agent.smart state: ok, not installed, no access.
func (s *Smart) read(ctx context.Context, m *protocol.Metrics, states map[string]string) string {
	out, err := s.run(ctx, "--scan-open", "--json")
	if err == errNoSmartctl {
		return "not installed"
	}
	var scan smartScan
	if err != nil || json.Unmarshal(out, &scan) != nil {
		return "no access"
	}
	if len(scan.Devices) == 0 {
		if strings.Contains(string(out), "ermission denied") || strings.Contains(string(out), "Operation not permitted") {
			return "no access"
		}
		return "no disks"
	}
	read, denied := 0, 0
	for _, d := range scan.Devices {
		args := []string{"-a", "--json", "-n", "standby"}
		if d.Type != "" {
			args = append(args, "-d", d.Type)
		}
		out, err := s.run(ctx, append(args, d.Name)...)
		if err != nil {
			continue
		}
		switch ParseSmart(SmartKey(d.Name, d.Type), out, m, states) {
		case smartRead:
			read++
		case smartDenied:
			denied++
		}
	}
	if read == 0 && denied > 0 {
		return "no access"
	}
	return "ok"
}

// SmartKey is the key segment for a device: /dev/sda is sda, /dev/disk0 is disk0, a disk behind a RAID controller
// adds its type (bus_0_megaraid_1).
func SmartKey(name, typ string) string {
	k := strings.TrimPrefix(name, "/dev/")
	if strings.Contains(typ, ",") {
		k += "_" + typ
	}
	return protocol.SanitizeName(strings.ReplaceAll(k, "/", "_"))
}

type smartResult int

const (
	smartSkipped smartResult = iota // in standby, or no SMART support
	smartRead
	smartDenied
)

type smartDevice struct {
	Smartctl struct {
		Messages []struct {
			String   string `json:"string"`
			Severity string `json:"severity"`
		} `json:"messages"`
	} `json:"smartctl"`
	ModelName   string `json:"model_name"`
	SmartStatus *struct {
		Passed bool `json:"passed"`
	} `json:"smart_status"`
	Temperature struct {
		Current *float64 `json:"current"`
	} `json:"temperature"`
	PowerOnTime struct {
		Hours *float64 `json:"hours"`
	} `json:"power_on_time"`
	ATA struct {
		Table []struct {
			ID    int     `json:"id"`
			Value float64 `json:"value"`
			Raw   struct {
				Value float64 `json:"value"`
			} `json:"raw"`
		} `json:"table"`
	} `json:"ata_smart_attributes"`
	NVMe *struct {
		PercentageUsed *float64 `json:"percentage_used"`
		MediaErrors    *float64 `json:"media_errors"`
	} `json:"nvme_smart_health_information_log"`
}

// ParseSmart reads one `smartctl -a --json` answer into smart.<key>.* metrics and the smart.<key>.status state
// (passed or failed, whose changes become events on the server).
func ParseSmart(key string, out []byte, m *protocol.Metrics, states map[string]string) smartResult {
	var d smartDevice
	if json.Unmarshal(out, &d) != nil {
		return smartSkipped
	}
	if d.SmartStatus == nil {
		for _, msg := range d.Smartctl.Messages {
			if strings.Contains(msg.String, "ermission denied") || strings.Contains(msg.String, "Operation not permitted") {
				return smartDenied
			}
		}
		return smartSkipped // standby, or a device without SMART (a USB bridge, a virtual disk)
	}
	p := "smart." + key + "."
	m.Set(p+"healthy", b2f(d.SmartStatus.Passed))
	if d.SmartStatus.Passed {
		states[p+"status"] = "passed"
	} else {
		states[p+"status"] = "failed"
	}
	if d.ModelName != "" {
		states[p+"model"] = trim(strings.TrimSpace(d.ModelName), protocol.MaxStateLength)
	}
	if d.Temperature.Current != nil {
		m.Set(p+"temp", *d.Temperature.Current)
	}
	if d.PowerOnTime.Hours != nil {
		m.Set(p+"power_on_hours", *d.PowerOnTime.Hours)
	}
	if d.NVMe != nil {
		if d.NVMe.PercentageUsed != nil {
			m.Set(p+"wear_percent", *d.NVMe.PercentageUsed)
		}
		if d.NVMe.MediaErrors != nil {
			m.Set(p+"media_errors", *d.NVMe.MediaErrors)
		}
	}
	for _, a := range d.ATA.Table {
		switch a.ID {
		case 5: // Reallocated_Sector_Ct
			m.Set(p+"reallocated", a.Raw.Value)
		case 197: // Current_Pending_Sector
			m.Set(p+"pending", a.Raw.Value)
		case 231, 233, 177: // SSD_Life_Left, Media_Wearout_Indicator, Wear_Leveling_Count: normalised, 100 is new
			if _, ok := m.Get(p + "wear_percent"); !ok && a.Value > 0 && a.Value <= 100 {
				m.Set(p+"wear_percent", 100-a.Value)
			}
		}
	}
	return smartRead
}

// emmc adds smart.<mmcblkN>.wear_percent from the eMMC life-time estimate (Raspberry Pi and other boards with
// soldered storage), which needs no smartctl: 0x01 means up to 10% used, 0x0a up to 100%, 0x0b past its life.
func emmc(sysRoot string, m *protocol.Metrics) {
	matches, _ := filepath.Glob(filepath.Join(sysRoot, "block", "mmcblk*", "device", "life_time"))
	for _, f := range matches {
		dev := filepath.Base(filepath.Dir(filepath.Dir(f)))
		if strings.Contains(dev, "boot") || strings.Contains(dev, "rpmb") {
			continue // partitions of the same chip
		}
		b, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		fields := strings.Fields(string(b))
		if len(fields) == 0 {
			continue
		}
		best := -1.0
		for _, x := range fields { // type A and type B memory: the worse of the two
			if v, err := strconv.ParseInt(strings.TrimPrefix(x, "0x"), 16, 64); err == nil && v > 0 && float64(v) > best {
				best = float64(v)
			}
		}
		if best < 0 {
			continue
		}
		wear := best * 10
		if wear > 100 {
			wear = 100
		}
		m.Set("smart."+protocol.SanitizeName(dev)+".wear_percent", wear)
	}
}
