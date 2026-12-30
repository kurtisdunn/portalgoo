package collect

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"portalgoo-agent/internal/protocol"
)

// GPU adds gpu.<id>.percent, .mem_used, .mem_total, .power_watts and .temp, and the gpu.<id>.name state
// (SPEC.md "What it collects"), read once a minute. Nvidia cards come from nvidia-smi (id: its index, 0, 1, ...);
// AMD and Intel cards from sysfs on Linux (id: card0, card1, ...). Intel's driver gives no busy percentage, so
// Intel cards report temperature and power only, where the driver exposes them. Apple GPUs aren't covered.
type GPU struct {
	sysRoot string
	smi     func(ctx context.Context) ([]byte, error)
	energy  map[string]energyReading
}

type energyReading struct {
	uj float64
	at time.Time
}

func NewGPU(enabled bool) *GPU {
	if !enabled || runtime.GOOS != "linux" {
		return nil
	}
	return &GPU{sysRoot: hostPath("HOST_SYS", "/sys"), smi: runNvidiaSmi, energy: map[string]energyReading{}}
}

func runNvidiaSmi(ctx context.Context) ([]byte, error) {
	path, err := exec.LookPath("nvidia-smi")
	if err != nil {
		return nil, nil // no Nvidia driver: nothing to read, not an error
	}
	cmd := exec.CommandContext(ctx, path,
		"--query-gpu=index,name,utilization.gpu,memory.used,memory.total,power.draw,temperature.gpu",
		"--format=csv,noheader,nounits")
	cmd.WaitDelay = waitDelay
	return cmd.Output()
}

// Collect reads every GPU. The error is nvidia-smi's, for the agent's log.
func (g *GPU) Collect(m *protocol.Metrics, states map[string]string, now time.Time) error {
	if g == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	out, err := g.smi(ctx)
	if err == nil {
		ParseNvidiaSmi(string(out), m, states)
	}
	g.sysfs(m, states, now)
	return err
}

// ParseNvidiaSmi reads nvidia-smi's CSV (no header, no units). Fields it can't report are "[N/A]" and skipped.
func ParseNvidiaSmi(out string, m *protocol.Metrics, states map[string]string) {
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		f := strings.Split(line, ",")
		if len(f) < 7 {
			continue
		}
		for i := range f {
			f[i] = strings.TrimSpace(f[i])
		}
		p := "gpu." + protocol.SanitizeName(f[0]) + "."
		if f[1] != "" {
			states[p+"name"] = trim(f[1], protocol.MaxStateLength)
		}
		set := func(key, s string, scale float64) {
			if v, err := strconv.ParseFloat(s, 64); err == nil {
				m.Set(p+key, v*scale)
			}
		}
		set("percent", f[2], 1)
		set("mem_used", f[3], 1<<20) // MiB
		set("mem_total", f[4], 1<<20)
		set("power_watts", f[5], 1)
		set("temp", f[6], 1)
	}
}

// sysfs reads AMD and Intel cards from /sys/class/drm/card<N>/device. Nvidia cards there are skipped, since
// nvidia-smi already covered them.
func (g *GPU) sysfs(m *protocol.Metrics, states map[string]string, now time.Time) {
	cards, _ := filepath.Glob(filepath.Join(g.sysRoot, "class", "drm", "card[0-9]*"))
	for _, card := range cards {
		name := filepath.Base(card)
		if strings.Contains(name, "-") { // connectors: card0-DP-1
			continue
		}
		dev := filepath.Join(card, "device")
		vendor := strings.TrimSpace(readFile(filepath.Join(dev, "vendor")))
		var label string
		switch vendor {
		case "0x1002":
			label = "AMD GPU"
		case "0x8086":
			label = "Intel GPU"
		default:
			continue
		}
		p := "gpu." + name + "."
		if v := strings.TrimSpace(readFile(filepath.Join(dev, "product_name"))); v != "" {
			label = v
		}
		states[p+"name"] = trim(label, protocol.MaxStateLength)
		if v, ok := readNumber(filepath.Join(dev, "gpu_busy_percent")); ok {
			m.Set(p+"percent", v)
		}
		if v, ok := readNumber(filepath.Join(dev, "mem_info_vram_used")); ok {
			m.Set(p+"mem_used", v)
		}
		if v, ok := readNumber(filepath.Join(dev, "mem_info_vram_total")); ok {
			m.Set(p+"mem_total", v)
		}
		hw, _ := filepath.Glob(filepath.Join(dev, "hwmon", "hwmon*"))
		for _, h := range hw {
			if v, ok := readNumber(filepath.Join(h, "temp1_input")); ok {
				m.Set(p+"temp", v/1000) // millidegrees
			}
			if v, ok := readNumber(filepath.Join(h, "power1_average")); ok {
				m.Set(p+"power_watts", v/1e6) // microwatts
			} else if v, ok := readNumber(filepath.Join(h, "power1_input")); ok {
				m.Set(p+"power_watts", v/1e6)
			} else if v, ok := readNumber(filepath.Join(h, "energy1_input")); ok {
				// Intel exposes a cumulative energy counter (microjoules); power is its rate.
				if prev, ok := g.energy[name]; ok && v >= prev.uj && now.After(prev.at) {
					m.Set(p+"power_watts", (v-prev.uj)/1e6/now.Sub(prev.at).Seconds())
				}
				g.energy[name] = energyReading{uj: v, at: now}
			}
			break
		}
	}
}

func readFile(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return string(b)
}

func readNumber(path string) (float64, bool) {
	s := strings.TrimSpace(readFile(path))
	if s == "" {
		return 0, false
	}
	v, err := strconv.ParseFloat(s, 64)
	return v, err == nil
}
