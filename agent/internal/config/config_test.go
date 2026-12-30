package config

import (
	"strings"
	"testing"
	"time"
)

const tok = "hgr_ag_abcdefghijklmnopqrstuvwxyz0123456789"

func TestParse(t *testing.T) {
	c, err := Parse([]byte(`
server: https://portalgoo.example.home/
token: ` + tok + `
interval: 60s
sample: 15s
disks: [/, /var/lib/pgsql]
containers: http://socket-proxy:2375
units: [br-backup]
collectors:
  - name: raid
    command: [/usr/local/libexec/portalgoo/raid-status.sh]
    every: 5m
    timeout: 10s
`))
	if err != nil {
		t.Fatal(err)
	}
	if c.Server != "https://portalgoo.example.home" || c.Interval != time.Minute || c.Sample != 15*time.Second ||
		c.ContainersURL != "http://socket-proxy:2375" || !c.Libvirt || c.Collectors[0].Every != 5*time.Minute {
		t.Fatalf("%+v", c)
	}
	c, _ = Parse([]byte("server: http://h\ntoken: " + tok + "\ncontainers: false\n"))
	if c.ContainersURL != "" {
		t.Fatal("containers: false")
	}
}

func TestProblems(t *testing.T) {
	_, err := Parse([]byte("server: ftp://x\ntoken: nope\nsample: 2m\ncollectors: [{name: Bad.Name}]\n"))
	if err == nil {
		t.Fatal("accepted")
	}
	for _, want := range []string{"server", "token", "sample", "collectors[0].name", "collectors[0].command"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("no problem about %s in %v", want, err)
		}
	}
	if _, err := Parse([]byte("server: http://h\ntoken: " + tok + "\nsurprise: 1\n")); err == nil {
		t.Fatal("unknown key accepted")
	}
}

func TestCAFileFromEnvironment(t *testing.T) {
	t.Setenv("PORTALGOO_AGENT_CA_FILE", "/etc/portalgoo-agent/ca.crt")
	c, err := Parse([]byte("server: https://h.example.home\ntoken: " + tok + "\n"))
	if err != nil || c.CAFile != "/etc/portalgoo-agent/ca.crt" {
		t.Fatalf("%v %+v", err, c)
	}
}
