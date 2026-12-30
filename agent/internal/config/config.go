// Package config reads the agent's YAML config (SPEC.md "Config").
package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"portalgoo-agent/internal/protocol"
)

type Custom struct {
	Name    string        `yaml:"name"`
	Command []string      `yaml:"command"`
	Every   time.Duration `yaml:"-"`
	Timeout time.Duration `yaml:"-"`
	EveryS  string        `yaml:"every"`
	TimeS   string        `yaml:"timeout"`
}

type Config struct {
	Server   string `yaml:"server"`
	Token    string `yaml:"token"`
	CAFile   string `yaml:"caFile"`
	Insecure bool   `yaml:"insecureSkipVerify"`
	// Interval between sends and Sample between counter reads inside a batch.
	IntervalS string        `yaml:"interval"`
	SampleS   string        `yaml:"sample"`
	Interval  time.Duration `yaml:"-"`
	Sample    time.Duration `yaml:"-"`
	// Disks: mount points to report; empty means every real filesystem.
	Disks []string `yaml:"disks"`
	// Containers: true reads /var/run/docker.sock; a URL (unix:///path or http://proxy:2375) reads that.
	Containers    interface{} `yaml:"containers"`
	ContainersURL string      `yaml:"-"`
	Libvirt       bool        `yaml:"libvirt"`
	// Units: systemd units to report (backups), without .service/.timer: [br-backup].
	Units      []string `yaml:"units"`
	Collectors []Custom `yaml:"collectors"`
	Hostname   string   `yaml:"hostname"`
	// Smart reads disk health with smartctl (if installed) once an hour; GPU reads nvidia-smi and sysfs.
	Smart bool `yaml:"smart"`
	GPU   bool `yaml:"gpu"`
	// Actions lets admins restart this host's containers from Portalgoo. Off unless set; needs a Docker connection
	// that allows POST /containers/<name>/restart (a read-only socket proxy refuses it).
	Actions bool `yaml:"actions"`
}

// DefaultPath is where the config lives for this OS.
func DefaultPath() string {
	if runtime.GOOS == "windows" {
		pd := os.Getenv("ProgramData")
		if pd == "" {
			pd = `C:\ProgramData`
		}
		return filepath.Join(pd, "portalgoo-agent", "config.yaml")
	}
	if runtime.GOOS == "darwin" {
		if _, err := os.Stat("/Library/Application Support/portalgoo-agent/config.yaml"); err == nil {
			return "/Library/Application Support/portalgoo-agent/config.yaml"
		}
		if home, err := os.UserHomeDir(); err == nil {
			return home + "/Library/Application Support/portalgoo-agent/config.yaml"
		}
	}
	return "/etc/portalgoo-agent.yaml"
}

func Load(path string) (*Config, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return Parse(b)
}

func Parse(b []byte) (*Config, error) {
	c := &Config{Libvirt: true, Smart: true, GPU: true}
	dec := yaml.NewDecoder(strings.NewReader(string(b)))
	dec.KnownFields(true)
	if err := dec.Decode(c); err != nil {
		return nil, fmt.Errorf("config: %v", err)
	}
	var problems []string
	add := func(f string, a ...interface{}) { problems = append(problems, fmt.Sprintf(f, a...)) }

	if env := os.Getenv("PORTALGOO_AGENT_TOKEN"); env != "" {
		c.Token = env
	}
	if env := os.Getenv("PORTALGOO_AGENT_SERVER"); env != "" {
		c.Server = env
	}
	if env := os.Getenv("PORTALGOO_AGENT_CA_FILE"); env != "" {
		c.CAFile = env
	}
	c.Server = strings.TrimRight(c.Server, "/")
	if u, err := url.Parse(c.Server); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		add("server must be an http(s) URL like https://portalgoo.example.home")
	}
	if !protocol.TokenPattern.MatchString(c.Token) {
		add("token must look like hgr_ag_ followed by 32 or more characters (create one in Settings > Machines)")
	}
	c.Interval = dur(c.IntervalS, 60*time.Second, "interval", add)
	c.Sample = dur(c.SampleS, 15*time.Second, "sample", add)
	if c.Interval < 60*time.Second {
		add("interval must be at least 60s (batches are one minute each)")
	}
	if c.Sample < time.Second || c.Sample > 60*time.Second {
		add("sample must be between 1s and 60s")
	}
	switch v := c.Containers.(type) {
	case nil:
		c.ContainersURL = "unix:///var/run/docker.sock" // used only if the socket exists
	case bool:
		if v {
			c.ContainersURL = "unix:///var/run/docker.sock"
		}
	case string:
		c.ContainersURL = v
		if !strings.HasPrefix(v, "unix://") && !strings.HasPrefix(v, "http://") && !strings.HasPrefix(v, "https://") && !strings.HasPrefix(v, "tcp://") {
			add("containers must be true, false or a URL (unix:///var/run/docker.sock, http://socket-proxy:2375)")
		}
	default:
		add("containers must be true, false or a URL")
	}
	names := map[string]bool{}
	for i := range c.Collectors {
		cc := &c.Collectors[i]
		if protocol.CleanKey("custom."+cc.Name) == "" || strings.Contains(cc.Name, ".") {
			add("collectors[%d].name %q must be lower-case letters, digits, - and _", i, cc.Name)
		}
		if names[cc.Name] {
			add("collectors[%d].name %q is used twice", i, cc.Name)
		}
		names[cc.Name] = true
		if len(cc.Command) == 0 {
			add("collectors[%d].command is empty", i)
		}
		cc.Every = dur(cc.EveryS, 60*time.Second, fmt.Sprintf("collectors[%d].every", i), add)
		cc.Timeout = dur(cc.TimeS, 10*time.Second, fmt.Sprintf("collectors[%d].timeout", i), add)
	}
	if len(problems) > 0 {
		return nil, errors.New("config: " + strings.Join(problems, "; "))
	}
	return c, nil
}

func dur(s string, def time.Duration, field string, add func(string, ...interface{})) time.Duration {
	if s == "" {
		return def
	}
	d, err := time.ParseDuration(s)
	if err != nil || d <= 0 {
		add("%s %q isn't a duration like 60s or 5m", field, s)
		return def
	}
	return d
}
