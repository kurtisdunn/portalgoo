package collect

import (
	"os"
	"regexp"
	"runtime"
	"strconv"
	"strings"

	"portalgoo-agent/internal/protocol"
)

// RAID adds raid.<array>.degraded and .sync_percent, and the raid.<array>.state state, for Linux software RAID
// (SPEC.md "What it collects"). Hosts without md arrays send nothing.
func RAID(m *protocol.Metrics, states map[string]string) {
	if runtime.GOOS != "linux" {
		return
	}
	b, err := os.ReadFile(hostPath("HOST_PROC", "/proc") + "/mdstat")
	if err != nil {
		return
	}
	ParseMdstat(string(b), m, states)
}

var (
	mdHeader   = regexp.MustCompile(`^(md\S+)\s*:\s*(\S+)`)
	mdMembers  = regexp.MustCompile(`\[(\d+)/(\d+)\]\s*\[([U_]+)\]`)
	mdProgress = regexp.MustCompile(`(recovery|resync|reshape|check|repair)\s*=\s*([\d.]+)%`)
)

// ParseMdstat reads /proc/mdstat. State is one of clean, degraded, recovering, resyncing, reshaping, checking,
// inactive. A degraded array that is rebuilding is "recovering" and still counts as degraded.
func ParseMdstat(text string, m *protocol.Metrics, states map[string]string) {
	var name, state string
	degraded := false
	flush := func() {
		if name == "" {
			return
		}
		p := "raid." + protocol.SanitizeName(name) + "."
		m.Set(p+"degraded", b2f(degraded))
		if state == "" {
			state = "clean"
			if degraded {
				state = "degraded"
			}
		}
		states[p+"state"] = state
		name, state, degraded = "", "", false
	}
	for _, line := range strings.Split(text, "\n") {
		if h := mdHeader.FindStringSubmatch(line); h != nil {
			flush()
			name = h[1]
			if h[2] == "inactive" {
				state = "inactive"
				degraded = true
			}
			if strings.Contains(line, "(F)") {
				degraded = true
			}
			continue
		}
		if name == "" {
			continue
		}
		if mm := mdMembers.FindStringSubmatch(line); mm != nil {
			want, _ := strconv.Atoi(mm[1])
			have, _ := strconv.Atoi(mm[2])
			if have < want || strings.Contains(mm[3], "_") {
				degraded = true
			}
		}
		if pr := mdProgress.FindStringSubmatch(line); pr != nil {
			v, _ := strconv.ParseFloat(pr[2], 64)
			m.Set("raid."+protocol.SanitizeName(name)+".sync_percent", v)
			if state == "" {
				state = map[string]string{
					"recovery": "recovering", "resync": "resyncing", "reshape": "reshaping", "check": "checking", "repair": "checking",
				}[pr[1]]
			}
		}
	}
	flush()
}
