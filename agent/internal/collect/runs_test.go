package collect

import (
	"strings"
	"testing"
)

func TestParseRunLog(t *testing.T) {
	lines := []string{
		"Dumping database...",
		`{"message_type":"summary","files_new":12,"files_changed":3,"files_unmodified":4000,"data_added":1048576,"data_added_packed":524288,"total_files_processed":4015,"total_bytes_processed":2147483648,"total_duration":42.5,"snapshot_id":"0123456789abcdef0123"}`,
		`{"message_type":"error","error":{"message":"permission denied"},"during":"archival","item":"/srv/x"}`,
		`{"message_type":"status","percent_done":0.5}`,
		"rclone: url https://user:hunter2@example.home/x password=abc123 token: zzzzzz",
		"",
		`{"message_type":"exit_error","code":1,"message":"Fatal: unable to save snapshot"}`,
	}
	sums, log := ParseRunLog(lines)
	if len(sums) != 1 {
		t.Fatalf("want 1 summary, got %d", len(sums))
	}
	s := sums[0]
	if s.Snapshot != "01234567" || s.FilesNew != 12 || s.DataAdded != 1048576 || s.DataAddedPacked != 524288 ||
		s.BytesProcessed != 2147483648 || s.DurationSeconds != 42.5 || s.FilesProcessed != 4015 {
		t.Fatalf("summary: %+v", s)
	}
	want := []string{
		"Dumping database...",
		"restic error: /srv/x: permission denied",
		"rclone: url https://user:[redacted]@example.home/x password=[redacted] token: [redacted]",
		"restic: Fatal: unable to save snapshot",
	}
	if strings.Join(log, "\n") != strings.Join(want, "\n") {
		t.Fatalf("log:\n%s", strings.Join(log, "\n"))
	}
}

func TestParseRunLogKeepsTheLastLines(t *testing.T) {
	var lines []string
	for i := 0; i < 100; i++ {
		lines = append(lines, "line")
	}
	lines = append(lines, "last")
	_, log := ParseRunLog(lines)
	if len(log) != 40 || log[39] != "last" {
		t.Fatalf("got %d lines, last %q", len(log), log[len(log)-1])
	}
}

func TestRunsReportEachRunOnce(t *testing.T) {
	r := NewRuns()
	var asked string
	r.journal = func(id string) []string { asked = id; return []string{"done"} }
	p := map[string]string{
		"LoadState": "loaded", "ActiveState": "inactive", "Result": "exit-code",
		"ExecMainStartTimestamp": "@1765300000", "ExecMainExitTimestamp": "@1765300600",
		"ExecMainStatus": "3", "InvocationID": "0123456789abcdef0123456789abcdef",
	}
	run, ok := r.finished("br-backup", p)
	if !ok || run.Unit != "br-backup" || run.Result != "exit-code" || run.Start != 1765300000 || run.End != 1765300600 ||
		run.ExitCode == nil || *run.ExitCode != 3 || len(run.Log) != 1 || asked != p["InvocationID"] {
		t.Fatalf("first: %v %+v", ok, run)
	}
	if _, ok := r.finished("br-backup", p); ok {
		t.Fatal("the same run was reported twice")
	}
	// The next run is under way: its start is after the last exit, and it isn't reported until it ends.
	p["ActiveState"] = "activating"
	p["ExecMainStartTimestamp"] = "@1765386000"
	if _, ok := r.finished("br-backup", p); ok {
		t.Fatal("a run in progress was reported")
	}
	p["ActiveState"] = "inactive"
	p["ExecMainExitTimestamp"] = "@1765386900"
	p["Result"] = "success"
	if run, ok := r.finished("br-backup", p); !ok || run.Result != "success" || run.End != 1765386900 {
		t.Fatalf("second: %v %+v", ok, run)
	}
	if _, ok := r.finished("gone", map[string]string{"LoadState": "not-found"}); ok {
		t.Fatal("a missing unit was reported")
	}
}
