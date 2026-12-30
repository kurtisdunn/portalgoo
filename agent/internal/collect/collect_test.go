package collect

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"portalgoo-agent/internal/config"
	"portalgoo-agent/internal/protocol"
)

func metrics(kv ...interface{}) *protocol.Metrics {
	m := protocol.NewMetrics()
	for i := 0; i < len(kv); i += 2 {
		m.Set(kv[i].(string), kv[i+1].(float64))
	}
	return m
}

func TestMinuteAveragesFifteenSecondSamples(t *testing.T) {
	a := NewMinute(15 * time.Second)
	base := time.Unix(1764590400, 0) // 12:00:00
	// Readings at 12:00:15, :30, :45 and 12:01:00 describe 12:00; 12:01:15 starts 12:01.
	var ts int64
	var got *protocol.Metrics
	for i, v := range []float64{10, 20, 30, 40, 99} {
		ts, got = a.Add(base.Add(time.Duration(i+1)*15*time.Second), metrics("cpu.percent", v, "mem.used", v*2))
		if i < 4 && got != nil {
			t.Fatalf("batch finished early at sample %d", i)
		}
	}
	if ts != 1764590400 || got == nil {
		t.Fatalf("ts %d, batch %v", ts, got)
	}
	if v, _ := got.Get("cpu.percent"); v != 25 {
		t.Fatalf("cpu.percent avg %v, want 25", v)
	}
	if v, _ := got.Get("mem.used"); v != 50 {
		t.Fatalf("mem.used avg %v", v)
	}
	if got.Keys()[0] != "cpu.percent" {
		t.Fatal("order lost")
	}
	// A key seen in only some samples averages over those.
	a.Add(base.Add(90*time.Second), metrics("net.rx_bps", 4.0))
	_, got = a.Add(base.Add(135*time.Second), metrics("cpu.percent", 1.0))
	if v, _ := got.Get("net.rx_bps"); v != 4 {
		t.Fatalf("net.rx_bps %v", v)
	}
	if v, _ := got.Get("cpu.percent"); v != 99 {
		t.Fatalf("cpu.percent %v", v)
	}
}

func TestCustomOutput(t *testing.T) {
	m := protocol.NewMetrics()
	st := map[string]string{}
	err := ParseCustom("raid", []byte(`{"ok": true, "members": 2, "state": "clean", "disk": {"a b": 1}, "list": [1]}`), m, st)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]float64{"custom.raid.disk.a_b": 1, "custom.raid.members": 2, "custom.raid.ok": 1}
	for k, v := range want {
		if g, ok := m.Get(k); !ok || g != v {
			t.Errorf("%s = %v", k, g)
		}
	}
	if m.Len() != 3 || st["custom.raid.state"] != "clean" {
		t.Fatal(m.Keys(), st)
	}
	if ParseCustom("x", []byte("nope"), m, st) == nil {
		t.Fatal("accepted non-JSON")
	}
}

func TestVirsh(t *testing.T) {
	st := map[string]string{}
	parseVirsh(` Id   Name            State
--------------------------------
 1    homeassistant   running
 -    win11           shut off
`, st)
	if st["vm.homeassistant.state"] != "running" || st["vm.win11.state"] != "shut off" || len(st) != 2 {
		t.Fatal(st)
	}
}

func TestBatteryLinux(t *testing.T) {
	dir := t.TempDir()
	w := func(p, v string) {
		_ = os.MkdirAll(filepath.Dir(filepath.Join(dir, p)), 0o755)
		_ = os.WriteFile(filepath.Join(dir, p), []byte(v+"\n"), 0o644)
	}
	w("BAT0/type", "Battery")
	w("BAT0/capacity", "87")
	w("BAT0/status", "Discharging")
	w("AC/type", "Mains")
	w("AC/online", "0")
	m := protocol.NewMetrics()
	batteryLinux(m, dir)
	if p, _ := m.Get("battery.percent"); p != 87 {
		t.Fatal(m.Keys())
	}
	if ac, _ := m.Get("battery.on_ac"); ac != 0 {
		t.Fatal("on_ac")
	}
	m = protocol.NewMetrics()
	batteryLinux(m, t.TempDir())
	if m.Len() != 0 {
		t.Fatal("battery on a machine without one")
	}
}

func TestBatteryPmset(t *testing.T) {
	m := protocol.NewMetrics()
	batteryPmset(m, "Now drawing from 'AC Power'\n -InternalBattery-0 (id=123)\t85%; charging; 0:40 remaining present: true\n")
	if p, _ := m.Get("battery.percent"); p != 85 {
		t.Fatal(m.Keys())
	}
	if ac, _ := m.Get("battery.on_ac"); ac != 1 {
		t.Fatal("on_ac")
	}
	m = protocol.NewMetrics()
	batteryPmset(m, "Now drawing from 'AC Power'\n")
	if m.Len() != 0 {
		t.Fatal("desktop Mac reported a battery")
	}
}

func TestSystemdTimes(t *testing.T) {
	if parseSystemdTime("@1764559800") != 1764559800 {
		t.Fatal("unix")
	}
	if parseSystemdTime("Mon 2025-12-01 03:30:00 UTC") != 1764559800 {
		t.Fatal(parseSystemdTime("Mon 2025-12-01 03:30:00 UTC"))
	}
	if parseSystemdTime("n/a") != 0 || parseSystemdTime("") != 0 {
		t.Fatal("unset")
	}
}

func TestMountKey(t *testing.T) {
	for in, want := range map[string]string{"/": "/", "/var/lib/pgsql": "/var/lib/pgsql", "/Volumes/Decoy HDD": "/Volumes/Decoy_HDD"} {
		if got := MountKey(in); got != want || protocol.CleanKey("disk."+got+".used") == "" {
			t.Errorf("%q -> %q", in, got)
		}
	}
}

func TestFastSamplesRates(t *testing.T) {
	f := NewFast()
	now := time.Now()
	first := f.Sample(now)
	if _, ok := first.Get("cpu.percent"); ok {
		t.Fatal("rate on the first sample")
	}
	time.Sleep(time.Second) // macOS CPU tick counters can lag a few hundred ms
	second := f.Sample(now.Add(time.Second))
	if v, ok := second.Get("cpu.percent"); !ok || v < 0 || v > 100 {
		t.Fatalf("cpu.percent %v %v", v, ok)
	}
	if _, ok := second.Get("mem.total"); !ok {
		t.Fatal("mem.total")
	}
	for _, k := range second.Keys() {
		if protocol.CleanKey(k) == "" {
			t.Errorf("bad key %q", k)
		}
	}
}

func TestCustomEveryMinuteRunsEveryBatch(t *testing.T) {
	c := NewCustoms([]config.Custom{{Name: "x", Command: []string{"/bin/echo", `{"n": 1}`}, Every: time.Minute, Timeout: 5 * time.Second}})[0]
	t0 := time.Unix(1_764_590_400, 0)
	runs := 0
	// Batches a little under a minute apart, as the agent's ticker gives them.
	for i := 0; i < 5; i++ {
		m := protocol.NewMetrics()
		st := map[string]string{}
		if err := c.Due(t0.Add(time.Duration(i)*(time.Minute-300*time.Millisecond)), m, st); err != nil {
			t.Fatal(err)
		}
		if _, ok := m.Get("custom.x.n"); ok {
			runs++
		}
	}
	if runs != 5 {
		t.Fatalf("ran %d times in 5 batches, want 5", runs)
	}
}

func TestOpticalDiscsAreNotDisks(t *testing.T) {
	for _, fs := range []string{"iso9660", "udf", "CDFS", "UDF"} {
		if !pseudoFS[fs] {
			t.Errorf("%s should be skipped like other non-disk filesystems", fs)
		}
	}
	if pseudoFS["NTFS"] || pseudoFS["ext4"] || pseudoFS["apfs"] {
		t.Error("real filesystems must not be skipped")
	}
}
