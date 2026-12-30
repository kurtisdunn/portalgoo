// Package collect reads the host's numbers (SPEC.md "What it collects"). Fast collectors run every sample
// (15 s) and are averaged into the minute; slow ones run once per batch. Nothing is written to disk.
package collect

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/shirou/gopsutil/v3/cpu"
	"github.com/shirou/gopsutil/v3/disk"
	"github.com/shirou/gopsutil/v3/host"
	"github.com/shirou/gopsutil/v3/load"
	"github.com/shirou/gopsutil/v3/mem"
	"github.com/shirou/gopsutil/v3/net"

	"portalgoo-agent/internal/protocol"
)

// Fast holds the previous counters, so CPU, disk I/O and network come out as rates.
type Fast struct {
	at      time.Time
	cpu     *cpu.TimesStat
	diskio  map[string]disk.IOCountersStat
	netio   map[string]net.IOCountersStat
	sysRoot string
}

func NewFast() *Fast { return &Fast{sysRoot: hostPath("HOST_SYS", "/sys")} }

// Reset forgets the counters, after a sleep, so the first rates after waking aren't averaged over the nap.
func (f *Fast) Reset() { f.at = time.Time{}; f.cpu = nil; f.diskio = nil; f.netio = nil }

// Sample reads everything fast. Rates need two readings, so the first call returns gauges only.
func (f *Fast) Sample(now time.Time) *protocol.Metrics {
	m := protocol.NewMetrics()
	dt := now.Sub(f.at).Seconds()
	first := f.at.IsZero() || dt <= 0
	f.at = now

	if ts, err := cpu.Times(false); err == nil && len(ts) > 0 {
		cur := ts[0]
		if !first && f.cpu != nil {
			busy, total := cpuBusyTotal(cur)
			pb, pt := cpuBusyTotal(*f.cpu)
			if total-pt > 0 {
				m.Set("cpu.percent", clamp((busy-pb)/(total-pt)*100, 0, 100))
			}
		}
		f.cpu = &cur
	}
	if l, err := load.Avg(); err == nil {
		m.Set("cpu.load1", l.Load1)
		m.Set("cpu.load5", l.Load5)
	}
	if v, err := mem.VirtualMemory(); err == nil {
		m.Set("mem.total", float64(v.Total))
		m.Set("mem.used", float64(v.Used))
		m.Set("mem.available", float64(v.Available))
		m.Set("mem.cached", float64(v.Cached))
	}
	if s, err := mem.SwapMemory(); err == nil {
		m.Set("swap.used", float64(s.Used))
	}
	if t, ok := cpuTemperature(); ok {
		m.Set("temp.cpu", t)
	}

	if io, err := disk.IOCounters(); err == nil {
		io = f.wholeDisks(io)
		if !first && f.diskio != nil {
			var rd, wr, busy float64
			for name, c := range io {
				p, ok := f.diskio[name]
				if !ok || c.ReadBytes < p.ReadBytes || c.WriteBytes < p.WriteBytes {
					continue
				}
				rd += float64(c.ReadBytes - p.ReadBytes)
				wr += float64(c.WriteBytes - p.WriteBytes)
				ioMs := float64(c.IoTime) - float64(p.IoTime)
				if c.IoTime == 0 && p.IoTime == 0 {
					ioMs = float64(c.ReadTime+c.WriteTime) - float64(p.ReadTime+p.WriteTime)
				}
				if b := ioMs / (dt * 1000) * 100; b > busy {
					busy = b
				}
			}
			m.Set("diskio.read_bps", rd/dt)
			m.Set("diskio.write_bps", wr/dt)
			m.Set("diskio.busy_percent", clamp(busy, 0, 100))
		}
		f.diskio = io
	}

	if io, err := net.IOCounters(true); err == nil {
		cur := map[string]net.IOCountersStat{}
		for _, c := range io {
			if f.physicalInterface(c.Name) {
				cur[c.Name] = c
			}
		}
		if !first && f.netio != nil {
			var rx, tx float64
			for name, c := range cur {
				p, ok := f.netio[name]
				if !ok || c.BytesRecv < p.BytesRecv || c.BytesSent < p.BytesSent {
					continue
				}
				rx += float64(c.BytesRecv - p.BytesRecv)
				tx += float64(c.BytesSent - p.BytesSent)
			}
			m.Set("net.rx_bps", rx/dt)
			m.Set("net.tx_bps", tx/dt)
		}
		f.netio = cur
	}
	return m
}

func cpuBusyTotal(t cpu.TimesStat) (busy, total float64) {
	total = t.User + t.System + t.Idle + t.Nice + t.Iowait + t.Irq + t.Softirq + t.Steal
	return total - t.Idle - t.Iowait, total
}

// wholeDisks drops partitions and virtual devices on Linux (counting sda and sda1 would double the bytes).
func (f *Fast) wholeDisks(io map[string]disk.IOCountersStat) map[string]disk.IOCountersStat {
	if runtime.GOOS != "linux" {
		return io
	}
	out := map[string]disk.IOCountersStat{}
	for name, c := range io {
		if _, err := os.Stat(filepath.Join(f.sysRoot, "block", name, "device")); err == nil {
			out[name] = c
		}
	}
	return out
}

var skipIfPrefixes = []string{"lo", "docker", "veth", "br-", "virbr", "vnet", "tailscale", "utun", "tun", "tap",
	"bridge", "awdl", "llw", "anpi", "ap", "gif", "stf", "cni", "flannel", "cali", "zt", "wg", "podman", "kube"}

// physicalInterface: real NICs only (SPEC.md: skips lo, docker, veth, bridges, tailscale). On Linux an interface
// with a device link in /sys is hardware; on macOS en* interfaces are.
func (f *Fast) physicalInterface(name string) bool {
	for _, p := range skipIfPrefixes {
		if strings.HasPrefix(name, p) {
			return false
		}
	}
	switch runtime.GOOS {
	case "linux":
		_, err := os.Stat(filepath.Join(f.sysRoot, "class", "net", name, "device"))
		return err == nil
	case "darwin":
		return strings.HasPrefix(name, "en")
	}
	return true
}

var tempHints = []string{"package", "core", "cpu", "tdie", "tctl", "k10temp", "coretemp", "soc", "tc0", "pmu tdie", "x86_pkg"}

// cpuTemperature: the hottest CPU package or core sensor, in °C.
func cpuTemperature() (float64, bool) {
	ts, _ := host.SensorsTemperatures() // partial results come with an error; use what there is
	best, found := 0.0, false
	for _, t := range ts {
		k := strings.ToLower(t.SensorKey)
		match := false
		for _, h := range tempHints {
			if strings.Contains(k, h) {
				match = true
				break
			}
		}
		if match && t.Temperature > 0 && t.Temperature < 125 && t.Temperature > best {
			best, found = t.Temperature, true
		}
	}
	return best, found
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func hostPath(env, def string) string {
	if v := os.Getenv(env); v != "" {
		return v
	}
	return def
}
