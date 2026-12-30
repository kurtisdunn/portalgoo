package protocol

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"os"
	"regexp"
	"strings"
	"testing"
)

var update = flag.Bool("update", false, "rewrite testdata/request.golden.json")

// sample is a request with every field the agent sends filled in.
func sample() *Request {
	m := NewMetrics()
	m.Set("cpu.percent", 12.5)
	m.Set("mem.used", 6123456789)
	m.Set("disk./var/lib/pgsql.used", 1e9)
	m.Set("container.plex.cpu_percent", 3.25)
	m.Set("unit.br-backup.last_run", 1764559800)
	return &Request{
		Agent: Agent{Version: "0.1.0", OS: "linux", Arch: "amd64", Hostname: "server.example.home", Protocol: Version},
		Inventory: &Inventory{OS: "Rocky Linux", OSVersion: "10.0", Kernel: "6.12.0", CPUModel: "Example CPU", Cores: 8,
			MemTotal: 34359738368, BootTime: 1764500000,
			Disks:      []Disk{{Mount: "/", Device: "/dev/nvme0n1p3", FS: "xfs", Total: 5e11}},
			Interfaces: []Interface{{Name: "enp3s0", MAC: "02:00:00:00:00:01", Addresses: []string{"192.168.1.10/24"}, SpeedMbps: 1000}}},
		Batches: []Batch{{TS: 1764590400, Metrics: m, States: map[string]string{"container.plex.state": "running", "unit.br-backup.result": "success"}}},
		Events: []Event{{Kind: "starting", TS: 1764590401}, {Kind: "sleeping", TS: 1764590417},
			{Kind: "run", TS: 1764590300, Run: &Run{Unit: "backup", Result: "success", Start: 1764590000, End: 1764590300, ExitCode: new0(),
				Restic: []Restic{{Snapshot: "01234567", FilesNew: 1, FilesProcessed: 9, BytesProcessed: 1000, DataAdded: 10, DataAddedPacked: 5, DurationSeconds: 2.5}},
				Log:    []string{"done"}}}},
	}
}

func loadSchema(t *testing.T) map[string]interface{} {
	b, err := os.ReadFile("../../../docs/agent-protocol.schema.json")
	if err != nil {
		t.Fatal(err)
	}
	var s map[string]interface{}
	if err := json.Unmarshal(b, &s); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestEncoderMatchesSchema(t *testing.T) {
	schema := loadSchema(t)
	b, err := json.MarshalIndent(sample(), "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	var doc interface{}
	_ = json.Unmarshal(b, &doc)
	if errs := validate(schema, doc, "$"); len(errs) > 0 {
		t.Fatalf("encoder output doesn't match docs/agent-protocol.schema.json:\n%s", strings.Join(errs, "\n"))
	}
	// A minimal request (no inventory, no events, empty batch list) too.
	min, _ := json.Marshal(&Request{Agent: Agent{Version: "0.1.0", OS: "darwin", Arch: "amd64", Protocol: 1}, Batches: []Batch{}})
	_ = json.Unmarshal(min, &doc)
	if errs := validate(schema, doc, "$"); len(errs) > 0 {
		t.Fatal(errs)
	}
	golden := "../../testdata/request.golden.json"
	if *update {
		_ = os.WriteFile(golden, append(b, '\n'), 0o644)
	}
	want, err := os.ReadFile(golden)
	if err != nil || strings.TrimSpace(string(want)) != strings.TrimSpace(string(b)) {
		t.Fatalf("%s is out of date: go test ./internal/protocol -update", golden)
	}
}

func TestValidatorCatchesMistakes(t *testing.T) {
	schema := loadSchema(t)
	bad := []string{
		`{"agent":{"os":"linux","arch":"amd64"},"batches":[]}`,
		`{"agent":{"version":"1","os":"linux","arch":"amd64"},"batches":[{"ts":1764590401,"metrics":{}}]}`,
		`{"agent":{"version":"1","os":"linux","arch":"amd64"},"batches":[{"ts":1764590400,"metrics":{"Bad Key":1}}]}`,
		`{"agent":{"version":"1","os":"linux","arch":"amd64"},"events":[{"kind":"napping","ts":1764590400}]}`,
		`{"agent":{"version":"1","os":"linux","arch":"amd64"},"batches":[{"ts":1764590400000,"metrics":{}}]}`,
	}
	for _, s := range bad {
		var doc interface{}
		_ = json.Unmarshal([]byte(s), &doc)
		if len(validate(schema, doc, "$")) == 0 {
			t.Errorf("accepted %s", s)
		}
	}
}

func TestMetricsKeepOrder(t *testing.T) {
	m := NewMetrics()
	m.Set("z", 1)
	m.Set("a", 2)
	m.Set("z", 3)
	b, _ := json.Marshal(m)
	if string(b) != `{"z":3,"a":2}` {
		t.Fatal(string(b))
	}
}

// validate checks the JSON Schema keywords the generated schema uses (draft 2020-12 subset, no $ref).
func validate(s map[string]interface{}, v interface{}, at string) []string {
	var errs []string
	fail := func(f string, a ...interface{}) { errs = append(errs, at+": "+fmt.Sprintf(f, a...)) }
	if t, ok := s["type"].(string); ok && !isType(t, v) {
		fail("want %s, got %T", t, v)
		return errs
	}
	if c, ok := s["const"]; ok && fmt.Sprint(c) != fmt.Sprint(v) {
		fail("want const %v", c)
	}
	if e, ok := s["enum"].([]interface{}); ok {
		found := false
		for _, x := range e {
			found = found || fmt.Sprint(x) == fmt.Sprint(v)
		}
		if !found {
			fail("%v not in enum %v", v, e)
		}
	}
	switch x := v.(type) {
	case string:
		if n, ok := s["minLength"].(float64); ok && float64(len([]rune(x))) < n {
			fail("shorter than %v", n)
		}
		if n, ok := s["maxLength"].(float64); ok && float64(len([]rune(x))) > n {
			fail("longer than %v", n)
		}
		if p, ok := s["pattern"].(string); ok && !regexp.MustCompile(p).MatchString(x) {
			fail("%q doesn't match %s", x, p)
		}
	case float64:
		if n, ok := s["minimum"].(float64); ok && x < n {
			fail("below %v", n)
		}
		if n, ok := s["maximum"].(float64); ok && x > n {
			fail("above %v", n)
		}
		if n, ok := s["exclusiveMinimum"].(float64); ok && x <= n {
			fail("not above %v", n)
		}
		if n, ok := s["multipleOf"].(float64); ok && math.Mod(x, n) != 0 {
			fail("not a multiple of %v", n)
		}
	case []interface{}:
		if n, ok := s["maxItems"].(float64); ok && float64(len(x)) > n {
			fail("more than %v items", n)
		}
		if items, ok := s["items"].(map[string]interface{}); ok {
			for i, it := range x {
				errs = append(errs, validate(items, it, fmt.Sprintf("%s[%d]", at, i))...)
			}
		}
	case map[string]interface{}:
		if n, ok := s["maxProperties"].(float64); ok && float64(len(x)) > n {
			fail("more than %v properties", n)
		}
		if req, ok := s["required"].([]interface{}); ok {
			for _, r := range req {
				if _, ok := x[r.(string)]; !ok {
					fail("missing %s", r)
				}
			}
		}
		props, _ := s["properties"].(map[string]interface{})
		names, _ := s["propertyNames"].(map[string]interface{})
		for k, val := range x {
			if names != nil {
				errs = append(errs, validate(names, k, at+"."+k+"(name)")...)
			}
			if p, ok := props[k].(map[string]interface{}); ok {
				errs = append(errs, validate(p, val, at+"."+k)...)
			} else if ap, ok := s["additionalProperties"].(map[string]interface{}); ok {
				errs = append(errs, validate(ap, val, at+"."+k)...)
			} else if ap, ok := s["additionalProperties"].(bool); ok && !ap {
				fail("unexpected property %s", k)
			}
		}
	}
	return errs
}

func isType(t string, v interface{}) bool {
	switch t {
	case "object":
		_, ok := v.(map[string]interface{})
		return ok
	case "array":
		_, ok := v.([]interface{})
		return ok
	case "string":
		_, ok := v.(string)
		return ok
	case "number":
		_, ok := v.(float64)
		return ok
	case "integer":
		f, ok := v.(float64)
		return ok && f == math.Trunc(f)
	case "boolean":
		_, ok := v.(bool)
		return ok
	}
	return true
}

// Review 7: a NaN or Inf reading must not make every encode fail.
func TestNonFiniteValuesAreSkipped(t *testing.T) {
	m := NewMetrics()
	m.Set("cpu.percent", math.NaN())
	m.Set("net.rx_bps", math.Inf(1))
	m.Set("mem.used", 1)
	r := &Request{Agent: Agent{Version: "t", OS: "linux", Arch: "amd64", Protocol: 1}, Batches: []Batch{{TS: 1764590400, Metrics: m}}}
	if _, _, err := Encode(r); err != nil {
		t.Fatal(err)
	}
	if m.Len() != 1 {
		t.Fatal(m.Keys())
	}
}

// Review 8: the encoder keeps every request inside the server's hard limits, so nothing gets a 422.
func TestEncoderCapsToServerLimits(t *testing.T) {
	m := NewMetrics()
	for i := 0; i < 2500; i++ {
		m.Set(fmt.Sprintf("custom.k%04d", i), float64(i))
	}
	states := map[string]string{}
	for i := 0; i < 1200; i++ {
		states[fmt.Sprintf("container.c%04d.state", i)] = "running"
	}
	states["custom.long.note"] = strings.Repeat("é", 300)
	states["Bad Key"] = "x"
	r := &Request{Agent: Agent{Version: "t", OS: "linux", Arch: "amd64", Protocol: 1}, Batches: []Batch{{TS: 1764590400, Metrics: m, States: states}}}
	body, _, err := Encode(r)
	if err != nil {
		t.Fatal(err)
	}
	zr, _ := gzip.NewReader(bytes.NewReader(body))
	var doc interface{}
	if err := json.NewDecoder(zr).Decode(&doc); err != nil {
		t.Fatal(err)
	}
	if errs := validate(loadSchema(t), doc, "$"); len(errs) > 0 {
		t.Fatalf("%d problems, first: %s", len(errs), errs[0])
	}
	b := doc.(map[string]interface{})["batches"].([]interface{})[0].(map[string]interface{})
	if got := len(b["metrics"].(map[string]interface{})); got != 2000 {
		t.Fatalf("metrics kept %d, want the first 2000", got)
	}
	if _, ok := b["metrics"].(map[string]interface{})["custom.k0000"]; !ok {
		t.Fatal("the first keys must be the ones kept")
	}
}

func new0() *int { z := 0; return &z }
