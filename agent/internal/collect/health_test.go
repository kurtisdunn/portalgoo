package collect

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"portalgoo-agent/internal/config"
	"portalgoo-agent/internal/protocol"
)

func get(t *testing.T, m *protocol.Metrics, k string) float64 {
	t.Helper()
	v, ok := m.Get(k)
	if !ok {
		t.Fatalf("%s missing (have %v)", k, m.Keys())
	}
	return v
}

const ataJSON = `{"smartctl":{"exit_status":0},"model_name":"WDC WD40EFRX-68N32N0","smart_status":{"passed":true},
"temperature":{"current":34},"power_on_time":{"hours":31245},
"ata_smart_attributes":{"table":[{"id":5,"value":200,"raw":{"value":8}},{"id":197,"value":200,"raw":{"value":0}},
{"id":9,"value":58,"raw":{"value":31245}}]}}`

const ssdJSON = `{"model_name":"Samsung SSD 870 EVO 1TB","smart_status":{"passed":true},"temperature":{"current":29},
"ata_smart_attributes":{"table":[{"id":177,"value":96,"raw":{"value":40}}]}}`

const nvmeJSON = `{"model_name":"Samsung SSD 980 PRO 2TB","smart_status":{"passed":false},"temperature":{"current":45},
"power_on_time":{"hours":1200},"nvme_smart_health_information_log":{"percentage_used":3,"media_errors":2}}`

func TestParseSmart(t *testing.T) {
	m, st := protocol.NewMetrics(), map[string]string{}
	if ParseSmart("sda", []byte(ataJSON), m, st) != smartRead {
		t.Fatal("ATA disk not read")
	}
	if get(t, m, "smart.sda.healthy") != 1 || get(t, m, "smart.sda.temp") != 34 || get(t, m, "smart.sda.reallocated") != 8 ||
		get(t, m, "smart.sda.power_on_hours") != 31245 || get(t, m, "smart.sda.pending") != 0 {
		t.Fatal(m.Keys())
	}
	if st["smart.sda.status"] != "passed" || st["smart.sda.model"] != "WDC WD40EFRX-68N32N0" {
		t.Fatal(st)
	}
	if _, ok := m.Get("smart.sda.wear_percent"); ok {
		t.Fatal("a hard disk has no wear")
	}

	ParseSmart("sdb", []byte(ssdJSON), m, st)
	if get(t, m, "smart.sdb.wear_percent") != 4 {
		t.Fatal("SATA SSD wear should be 100 - normalised Wear_Leveling_Count")
	}

	ParseSmart("nvme0", []byte(nvmeJSON), m, st)
	if get(t, m, "smart.nvme0.healthy") != 0 || get(t, m, "smart.nvme0.wear_percent") != 3 || get(t, m, "smart.nvme0.media_errors") != 2 {
		t.Fatal(m.Keys())
	}
	if st["smart.nvme0.status"] != "failed" {
		t.Fatal(st)
	}

	standby := `{"smartctl":{"exit_status":2,"messages":[{"string":"Device is in STANDBY mode, exit(2)","severity":"information"}]}}`
	if ParseSmart("sdc", []byte(standby), m, st) != smartSkipped {
		t.Fatal("a disk in standby isn't a reading")
	}
	denied := `{"smartctl":{"exit_status":2,"messages":[{"string":"Smartctl open device: /dev/sda failed: Permission denied","severity":"error"}]}}`
	if ParseSmart("sda", []byte(denied), protocol.NewMetrics(), st) != smartDenied {
		t.Fatal("permission denied not recognised")
	}
}

func TestSmartKey(t *testing.T) {
	for in, want := range map[[2]string]string{
		{"/dev/sda", "sat"}:          "sda",
		{"/dev/disk0", ""}:           "disk0",
		{"/dev/nvme0", "nvme"}:       "nvme0",
		{"/dev/bus/0", "megaraid,1"}: "bus_0_megaraid_1",
		{"/dev/sdb", "usbjmicron,0"}: "sdb_usbjmicron_0",
	} {
		if got := SmartKey(in[0], in[1]); got != want {
			t.Errorf("SmartKey(%q, %q) = %q, want %q", in[0], in[1], got, want)
		}
	}
}

func TestSmartReadAndStatus(t *testing.T) {
	answers := map[string]string{
		"--scan-open": `{"devices":[{"name":"/dev/sda","type":"sat"},{"name":"/dev/nvme0","type":"nvme"}]}`,
		"/dev/sda":    ataJSON,
		"/dev/nvme0":  nvmeJSON,
	}
	s := &Smart{metrics: map[string]float64{}, states: map[string]string{}, sysRoot: t.TempDir(),
		run: func(_ context.Context, args ...string) ([]byte, error) {
			return []byte(answers[args[0]] + answers[args[len(args)-1]]), nil
		}}
	s.RefreshNow()
	m, st := protocol.NewMetrics(), map[string]string{}
	s.Collect(m, st, s.last) // not due again: repeats the reading
	if st["agent.smart"] != "ok" || get(t, m, "smart.nvme0.healthy") != 0 || get(t, m, "smart.sda.healthy") != 1 {
		t.Fatal(st, m.Keys())
	}

	// The next hour sda is in standby: it keeps its reading.
	answers["/dev/sda"] = `{"smartctl":{"messages":[{"string":"Device is in STANDBY mode"}]}}`
	s.RefreshNow()
	m = protocol.NewMetrics()
	s.Collect(m, st, s.last)
	if get(t, m, "smart.sda.temp") != 34 {
		t.Fatal("a disk in standby lost its last reading")
	}

	none := &Smart{metrics: map[string]float64{}, states: map[string]string{}, sysRoot: t.TempDir(),
		run: func(context.Context, ...string) ([]byte, error) { return nil, errNoSmartctl }}
	none.RefreshNow()
	m, st = protocol.NewMetrics(), map[string]string{}
	none.Collect(m, st, none.last)
	if st["agent.smart"] != "not installed" || m.Len() != 0 {
		t.Fatal(st, m.Keys())
	}
	var nilSmart *Smart
	nilSmart.Collect(m, st, time.Now()) // smart: false
}

func TestEMMCWear(t *testing.T) {
	root := t.TempDir()
	for dev, life := range map[string]string{"mmcblk0": "0x02 0x03\n", "mmcblk0boot0": "0x09 0x09\n"} {
		dir := filepath.Join(root, "block", dev, "device")
		os.MkdirAll(dir, 0o755)
		os.WriteFile(filepath.Join(dir, "life_time"), []byte(life), 0o644)
	}
	m := protocol.NewMetrics()
	emmc(root, m)
	if get(t, m, "smart.mmcblk0.wear_percent") != 30 || m.Len() != 1 {
		t.Fatal(m.Keys())
	}
}

func TestParseMdstat(t *testing.T) {
	text := `Personalities : [raid1] [raid6] [raid5] [raid4]
md0 : active raid1 sdb1[1] sda1[0]
      976630464 blocks super 1.2 [2/2] [UU]
      bitmap: 0/8 pages [0KB], 65536KB chunk

md1 : active raid1 sdd1[2] sdc1[0]
      976630464 blocks super 1.2 [2/1] [U_]
      [==>..................]  recovery = 12.6% (123456/976630464) finish=80.1min speed=150000K/sec

md2 : active raid5 sdg1[3](F) sdf1[1] sde1[0]
      1953260544 blocks super 1.2 level 5, 512k chunk, algorithm 2 [3/2] [UU_]

md3 : active raid1 sdi1[1] sdh1[0]
      976630464 blocks super 1.2 [2/2] [UU]
      [=>...................]  check =  7.5% (1/2) finish=90min speed=1K/sec

md127 : inactive sdj[0](S)
      976631512 blocks super 1.2

unused devices: <none>
`
	m, st := protocol.NewMetrics(), map[string]string{}
	ParseMdstat(text, m, st)
	want := map[string]string{"md0": "clean", "md1": "recovering", "md2": "degraded", "md3": "checking", "md127": "inactive"}
	for md, state := range want {
		if st["raid."+md+".state"] != state {
			t.Errorf("%s state %q, want %q", md, st["raid."+md+".state"], state)
		}
	}
	for md, d := range map[string]float64{"md0": 0, "md1": 1, "md2": 1, "md3": 0, "md127": 1} {
		if get(t, m, "raid."+md+".degraded") != d {
			t.Errorf("%s degraded should be %v", md, d)
		}
	}
	if get(t, m, "raid.md1.sync_percent") != 12.6 || get(t, m, "raid.md3.sync_percent") != 7.5 {
		t.Fatal(m.Keys())
	}
	if _, ok := m.Get("raid.md0.sync_percent"); ok {
		t.Fatal("a clean array has no sync progress")
	}
}

func TestParseNvidiaSmi(t *testing.T) {
	m, st := protocol.NewMetrics(), map[string]string{}
	ParseNvidiaSmi("0, NVIDIA GeForce RTX 3060, 37, 1024, 12288, 41.52, 52\n1, Tesla P4, 0, 0, 7680, [N/A], 30\n", m, st)
	if get(t, m, "gpu.0.percent") != 37 || get(t, m, "gpu.0.mem_used") != 1024<<20 || get(t, m, "gpu.0.mem_total") != 12288<<20 ||
		get(t, m, "gpu.0.power_watts") != 41.52 || get(t, m, "gpu.0.temp") != 52 {
		t.Fatal(m.Keys())
	}
	if _, ok := m.Get("gpu.1.power_watts"); ok {
		t.Fatal("[N/A] should be skipped")
	}
	if st["gpu.0.name"] != "NVIDIA GeForce RTX 3060" || st["gpu.1.name"] != "Tesla P4" {
		t.Fatal(st)
	}
}

func TestGPUSysfs(t *testing.T) {
	root := t.TempDir()
	write := func(path, v string) {
		p := filepath.Join(root, path)
		os.MkdirAll(filepath.Dir(p), 0o755)
		os.WriteFile(p, []byte(v+"\n"), 0o644)
	}
	write("class/drm/card0/device/vendor", "0x1002")
	write("class/drm/card0/device/gpu_busy_percent", "23")
	write("class/drm/card0/device/mem_info_vram_used", "536870912")
	write("class/drm/card0/device/mem_info_vram_total", "8589934592")
	write("class/drm/card0/device/hwmon/hwmon3/temp1_input", "48000")
	write("class/drm/card0/device/hwmon/hwmon3/power1_average", "35000000")
	write("class/drm/card0-DP-1/status", "connected")
	write("class/drm/card1/device/vendor", "0x8086")
	write("class/drm/card1/device/hwmon/hwmon4/energy1_input", "1000000000")
	write("class/drm/card2/device/vendor", "0x10de") // Nvidia: nvidia-smi's job

	g := &GPU{sysRoot: root, energy: map[string]energyReading{}, smi: func(context.Context) ([]byte, error) { return nil, nil }}
	t0 := time.Unix(1764590400, 0)
	m, st := protocol.NewMetrics(), map[string]string{}
	g.Collect(m, st, t0)
	if get(t, m, "gpu.card0.percent") != 23 || get(t, m, "gpu.card0.mem_total") != 8<<30 || get(t, m, "gpu.card0.temp") != 48 ||
		get(t, m, "gpu.card0.power_watts") != 35 {
		t.Fatal(m.Keys())
	}
	if st["gpu.card0.name"] != "AMD GPU" || st["gpu.card1.name"] != "Intel GPU" || st["gpu.card2.name"] != "" {
		t.Fatal(st)
	}
	if _, ok := m.Get("gpu.card1.power_watts"); ok {
		t.Fatal("Intel power needs two energy readings")
	}
	write("class/drm/card1/device/hwmon/hwmon4/energy1_input", "1600000000") // 600 J over 60 s
	m = protocol.NewMetrics()
	g.Collect(m, st, t0.Add(time.Minute))
	if get(t, m, "gpu.card1.power_watts") != 10 {
		t.Fatal(m.Keys())
	}
	for _, k := range m.Keys() {
		if strings.Contains(k, "DP") || strings.HasPrefix(k, "gpu.card2") {
			t.Fatal("unexpected", k)
		}
	}
}

func TestPortalgooLabels(t *testing.T) {
	long := strings.Repeat("x", 400)
	list := []dockerContainer{
		{ID: "aaaaaaaaaaaaaaaa", Names: []string{"/jellyfin"}, Labels: map[string]string{
			"portalgoo.name": "Jellyfin", "portalgoo.group": "Media", "portalgoo.href": long,
			"com.docker.compose.project": "media", "traefik.http.routers.x.rule": "Host(`x`)",
		}},
		{ID: "bbbbbbbbbbbbbbbb", Names: []string{"/db"}, Labels: map[string]string{"POSTGRES_PASSWORD": "secret"}},
		{ID: "cccccccccccccccc", Labels: map[string]string{"portalgoo.name": "Nameless"}},
	}
	got := PortalgooLabels(list)
	if len(got) != 2 || got[0].Name != "cccccccccccc" || got[1].Name != "jellyfin" {
		t.Fatal(got)
	}
	j := got[1].Labels
	if len(j) != 3 || j["portalgoo.name"] != "Jellyfin" || len(j["portalgoo.href"]) != protocol.MaxLabelLength {
		t.Fatal(j)
	}
	if _, ok := j["com.docker.compose.project"]; ok {
		t.Fatal("non-portalgoo labels must never leave the host")
	}
}

func TestRestart(t *testing.T) {
	var paths []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.Method+" "+r.URL.Path+"?"+r.URL.RawQuery)
		switch r.URL.Path {
		case "/containers/plex/restart":
			w.WriteHeader(204)
		case "/containers/ro/restart":
			w.WriteHeader(403)
		default:
			w.WriteHeader(404)
		}
	}))
	defer srv.Close()
	d := NewDocker(srv.URL)
	if err := d.Restart("plex"); err != nil {
		t.Fatal(err)
	}
	if err := d.Restart("ro"); err == nil || !strings.Contains(err.Error(), "read-only") {
		t.Fatalf("got %v", err)
	}
	if err := d.Restart("gone"); err == nil || !strings.Contains(err.Error(), "no container") {
		t.Fatalf("got %v", err)
	}
	for _, bad := range []string{"../etc", "..", "", "a/b"} {
		if err := d.Restart(bad); err == nil {
			t.Fatalf("accepted %q as a name", bad)
		}
	}
	if paths[0] != "POST /containers/plex/restart?t=10" || len(paths) != 3 {
		t.Fatal(paths)
	}
	var none *Docker
	if none.Restart("plex") == nil {
		t.Fatal("no Docker should be an error")
	}
}

func TestBoundedNeverWaitsOnAStuckCall(t *testing.T) {
	g := NewGuard()
	release := make(chan struct{})
	start := time.Now()
	_, err := Bounded(g, "statfs /mnt/dead", 50*time.Millisecond, func() (int, error) {
		<-release // a statfs on a dead share: blocks until the share answers
		return 1, nil
	})
	if err != ErrStuck || time.Since(start) > time.Second {
		t.Fatalf("err %v after %v", err, time.Since(start))
	}
	// While it's stuck, the same key isn't tried again (no pile-up), and the log can name it.
	calls := 0
	if _, err := Bounded(g, "statfs /mnt/dead", time.Second, func() (int, error) { calls++; return 2, nil }); err != ErrStuck || calls != 0 {
		t.Fatalf("second call ran while the first was stuck: %v, %d", err, calls)
	}
	if s := g.Stuck(); len(s) != 1 || s[0] != "statfs /mnt/dead" {
		t.Fatal(s)
	}
	// Other keys are unaffected.
	if v, err := Bounded(g, "statfs /", time.Second, func() (int, error) { return 3, nil }); err != nil || v != 3 {
		t.Fatal(v, err)
	}
	// When the share answers, the key clears and the next call runs.
	close(release)
	deadline := time.Now().Add(2 * time.Second)
	for len(g.Stuck()) > 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if v, err := Bounded(g, "statfs /mnt/dead", time.Second, func() (int, error) { return 4, nil }); err != nil || v != 4 {
		t.Fatal(v, err)
	}
}

func TestCommandsCantHangOnTheirChildren(t *testing.T) {
	// The script exits at once but leaves a child holding stdout open for 30 s: without WaitDelay the agent waited
	// the full 30 s (or forever, for a child that never exits).
	start := time.Now()
	_, _ = runCommand(200*time.Millisecond, "sh", "-c", "sleep 30 & sleep 30")
	if took := time.Since(start); took > 5*time.Second {
		t.Fatalf("runCommand took %v", took)
	}
	c := &Custom{cfg: config.Custom{Name: "hang", Command: []string{"sh", "-c", "sleep 30 & echo '{}'; sleep 30"}, Every: time.Minute, Timeout: 200 * time.Millisecond}}
	start = time.Now()
	_ = c.Due(time.Now(), protocol.NewMetrics(), map[string]string{})
	if took := time.Since(start); took > 5*time.Second {
		t.Fatalf("custom collector took %v", took)
	}
}
