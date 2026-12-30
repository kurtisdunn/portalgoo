package collect

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"

	"portalgoo-agent/internal/protocol"
)

// Runs reports each finished run of the configured systemd units once (SPEC.md "Protocol", run events): its result,
// start and end, the restic backup summaries it printed (`restic backup --json`) and the last lines of its log.
//
// Runs are told apart by the service's ExecMainExitTimestamp. The latest run is reported again after the agent
// restarts; Portalgoo ignores a run event it already has (same kind and time).
type Runs struct {
	reported map[string]int64 // unit -> exit time of the last run reported
	journal  func(invocation string) []string
}

func NewRuns() *Runs {
	return &Runs{reported: map[string]int64{}, journal: journalLines}
}

// Collect returns the runs that finished since the last call.
func (r *Runs) Collect(units []string) []protocol.Run {
	if len(units) == 0 {
		return nil
	}
	if _, err := exec.LookPath("systemctl"); err != nil {
		return nil
	}
	var out []protocol.Run
	for _, u := range units {
		name := strings.TrimSuffix(strings.TrimSuffix(u, ".service"), ".timer")
		p := systemctlShow(name+".service", "LoadState", "ActiveState", "Result", "ExecMainStartTimestamp",
			"ExecMainExitTimestamp", "ExecMainStatus", "InvocationID")
		if run, ok := r.finished(name, p); ok {
			out = append(out, run)
		}
	}
	return out
}

// finished turns `systemctl show` properties into a run, if a run ended that hasn't been reported yet.
func (r *Runs) finished(name string, p map[string]string) (protocol.Run, bool) {
	if p == nil || p["LoadState"] != "loaded" {
		return protocol.Run{}, false
	}
	switch p["ActiveState"] {
	case "activating", "deactivating", "reloading":
		return protocol.Run{}, false // still running
	}
	start := parseSystemdTime(p["ExecMainStartTimestamp"])
	end := parseSystemdTime(p["ExecMainExitTimestamp"])
	if end == 0 || end < start || end == r.reported[name] {
		return protocol.Run{}, false
	}
	r.reported[name] = end
	run := protocol.Run{Unit: name, Result: p["Result"], Start: start, End: end}
	if c, err := strconv.Atoi(p["ExecMainStatus"]); err == nil {
		run.ExitCode = &c
	}
	if id := p["InvocationID"]; id != "" && r.journal != nil {
		run.Restic, run.Log = ParseRunLog(r.journal(id))
	}
	return protocol.CapRun(run), true
}

// journalLines reads one invocation's messages from the journal. The agent's systemd unit needs the
// systemd-journal group for this; without it the run is still reported, just without its log.
func journalLines(invocation string) []string {
	if !invocationID.MatchString(invocation) {
		return nil
	}
	out, err := runCommand(10*time.Second, "journalctl", "--no-pager", "-q", "-o", "cat", "-n", "2000",
		"_SYSTEMD_INVOCATION_ID="+invocation)
	if err != nil && len(out) == 0 {
		return nil
	}
	var lines []string
	sc := bufio.NewScanner(bytes.NewReader(out))
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		lines = append(lines, sc.Text())
	}
	return lines
}

var invocationID = regexp.MustCompile(`^[0-9a-f]{32}$`)

// ParseRunLog pulls restic's backup summaries out of a run's output and keeps the other lines as its log.
// restic's other JSON messages are left out, except errors, which become plain lines.
func ParseRunLog(lines []string) ([]protocol.Restic, []string) {
	var sums []protocol.Restic
	var log []string
	for _, line := range lines {
		t := strings.TrimSpace(line)
		if t == "" {
			continue
		}
		if strings.HasPrefix(t, "{") && strings.Contains(t, `"message_type"`) {
			var m resticMessage
			if json.Unmarshal([]byte(t), &m) != nil {
				log = append(log, Redact(t))
				continue
			}
			switch m.MessageType {
			case "summary":
				sums = append(sums, m.summary())
			case "error":
				msg := m.Error.Message
				if m.Item != "" {
					msg = m.Item + ": " + msg
				}
				log = append(log, Redact("restic error: "+msg))
			case "exit_error":
				log = append(log, Redact("restic: "+m.Message))
			}
			continue
		}
		log = append(log, Redact(t))
	}
	if len(log) > protocol.MaxRunLogLines {
		log = log[len(log)-protocol.MaxRunLogLines:]
	}
	return sums, log
}

type resticMessage struct {
	MessageType string `json:"message_type"`
	Message     string `json:"message"`
	Item        string `json:"item"`
	Error       struct {
		Message string `json:"message"`
	} `json:"error"`
	SnapshotID      string  `json:"snapshot_id"`
	FilesNew        int64   `json:"files_new"`
	FilesChanged    int64   `json:"files_changed"`
	FilesUnmodified int64   `json:"files_unmodified"`
	DataAdded       int64   `json:"data_added"`
	DataAddedPacked int64   `json:"data_added_packed"`
	TotalFiles      int64   `json:"total_files_processed"`
	TotalBytes      int64   `json:"total_bytes_processed"`
	TotalDuration   float64 `json:"total_duration"`
}

func (m resticMessage) summary() protocol.Restic {
	s := m.SnapshotID
	if len(s) > 8 {
		s = s[:8] // restic's short id, as `restic snapshots` shows it
	}
	return protocol.Restic{
		Snapshot: s, FilesNew: m.FilesNew, FilesChanged: m.FilesChanged, FilesUnmodified: m.FilesUnmodified,
		FilesProcessed: m.TotalFiles, BytesProcessed: m.TotalBytes, DataAdded: m.DataAdded,
		DataAddedPacked: m.DataAddedPacked, DurationSeconds: m.TotalDuration,
	}
}

// Redact hides what looks like a secret in a log line before it leaves the machine: key=value pairs for
// passwords and tokens, bearer tokens, passwords in URLs and long token-shaped strings.
func Redact(s string) string {
	for _, r := range redactions {
		s = r.re.ReplaceAllString(s, r.with)
	}
	return s
}

var redactions = []struct {
	re   *regexp.Regexp
	with string
}{
	{regexp.MustCompile(`(?i)\b((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)`), `${1}[redacted]`},
	{regexp.MustCompile(`(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{16,}`), `${1} [redacted]`},
	{regexp.MustCompile(`(://[^/\s:@]+:)[^@\s/]+@`), `${1}[redacted]@`},
	{regexp.MustCompile(`\b(?:ghp|gho|ghs|github_pat|glpat|xox[abpr]|sk|hgr_ag)[-_][A-Za-z0-9_-]{16,}`), `[redacted]`},
	{regexp.MustCompile(`\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}`), `[redacted]`},
}
