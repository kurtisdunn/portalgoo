package collect

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"portalgoo-agent/internal/protocol"
)

// Docker reads containers from the Docker Engine API, over the socket or a socket proxy URL (read-only
// endpoints only: /containers/json and /containers/<id>/stats).
type Docker struct {
	base   string
	client *http.Client
	socket string
	prev   map[string]cpuReading
	// labelled: containers with portalgoo.* labels as of the last read, for the inventory (Docker discovery).
	labelled []protocol.Container
}

type cpuReading struct{ total, system float64 }

func NewDocker(url string) *Docker {
	if url == "" {
		return nil
	}
	d := &Docker{prev: map[string]cpuReading{}}
	if strings.HasPrefix(url, "unix://") {
		d.socket = strings.TrimPrefix(url, "unix://")
		sock := d.socket
		d.base = "http://docker"
		d.client = &http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				var dl net.Dialer
				return dl.DialContext(ctx, "unix", sock)
			},
		}}
	} else {
		d.base = strings.TrimRight(strings.Replace(url, "tcp://", "http://", 1), "/")
		d.client = &http.Client{Timeout: 10 * time.Second}
	}
	return d
}

type dockerContainer struct {
	ID     string            `json:"Id"`
	Names  []string          `json:"Names"`
	State  string            `json:"State"`
	Labels map[string]string `json:"Labels"`
}

type dockerStats struct {
	CPU struct {
		Usage struct {
			Total float64 `json:"total_usage"`
		} `json:"cpu_usage"`
		System float64 `json:"system_cpu_usage"`
		Online float64 `json:"online_cpus"`
	} `json:"cpu_stats"`
	Memory struct {
		Usage float64            `json:"usage"`
		Stats map[string]float64 `json:"stats"`
	} `json:"memory_stats"`
}

// Collect adds container.<name>.cpu_percent and .mem_bytes for running containers and container.<name>.state
// for all. A missing socket is silent (most hosts have no Docker).
func (d *Docker) Collect(m *protocol.Metrics, states map[string]string) error {
	if d == nil {
		return nil
	}
	if d.socket != "" {
		if _, err := os.Stat(d.socket); err != nil {
			return nil
		}
	}
	var list []dockerContainer
	if err := d.get("/containers/json?all=1", &list); err != nil {
		return err
	}
	type result struct {
		name string
		s    *dockerStats
		id   string
	}
	d.labelled = PortalgooLabels(list)
	results := make([]result, len(list))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 8)
	for i, c := range list {
		name := c.ID[:12]
		if len(c.Names) > 0 {
			name = strings.TrimPrefix(c.Names[0], "/")
		}
		name = protocol.SanitizeName(name)
		states["container."+name+".state"] = c.State
		results[i] = result{name: name, id: c.ID}
		if c.State != "running" {
			continue
		}
		wg.Add(1)
		go func(i int, id string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			var s dockerStats
			if d.get("/containers/"+id+"/stats?stream=false&one-shot=true", &s) == nil {
				results[i].s = &s
			}
		}(i, c.ID)
	}
	wg.Wait()
	seen := map[string]bool{}
	for _, r := range results {
		if r.s == nil {
			continue
		}
		seen[r.id] = true
		cur := cpuReading{r.s.CPU.Usage.Total, r.s.CPU.System}
		if p, ok := d.prev[r.id]; ok && cur.system > p.system && cur.total >= p.total {
			online := r.s.CPU.Online
			if online == 0 {
				online = 1
			}
			m.Set("container."+r.name+".cpu_percent", (cur.total-p.total)/(cur.system-p.system)*online*100)
		}
		d.prev[r.id] = cur
		mem := r.s.Memory.Usage
		// Same as `docker stats`: page cache doesn't count (cgroup v2 inactive_file, v1 total_inactive_file).
		if v, ok := r.s.Memory.Stats["inactive_file"]; ok && v < mem {
			mem -= v
		} else if v, ok := r.s.Memory.Stats["total_inactive_file"]; ok && v < mem {
			mem -= v
		}
		m.Set("container."+r.name+".mem_bytes", mem)
	}
	for id := range d.prev {
		if !seen[id] {
			delete(d.prev, id)
		}
	}
	return nil
}

// Labelled is the containers carrying portalgoo.* labels at the last read, sorted by name. Nil without Docker.
func (d *Docker) Labelled() []protocol.Container {
	if d == nil {
		return nil
	}
	return d.labelled
}

// PortalgooLabels keeps the containers that have portalgoo.* labels, and only those labels, inside the protocol's
// limits. Other labels never leave the host: they often hold secrets.
func PortalgooLabels(list []dockerContainer) []protocol.Container {
	var out []protocol.Container
	for _, c := range list {
		labels := map[string]string{}
		keys := make([]string, 0, len(c.Labels))
		for k := range c.Labels {
			if strings.HasPrefix(k, protocol.LabelPrefix) && len(k) <= 64 {
				keys = append(keys, k)
			}
		}
		sort.Strings(keys)
		for _, k := range keys {
			if len(labels) >= protocol.MaxLabels {
				break
			}
			labels[k] = trim(c.Labels[k], protocol.MaxLabelLength)
		}
		if len(labels) == 0 {
			continue
		}
		name := c.ID
		if len(name) > 12 {
			name = name[:12]
		}
		if len(c.Names) > 0 {
			name = strings.TrimPrefix(c.Names[0], "/")
		}
		out = append(out, protocol.Container{Name: protocol.SanitizeName(name), Labels: labels})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	if len(out) > protocol.MaxContainers {
		out = out[:protocol.MaxContainers]
	}
	return out
}

// containerName is Docker's own rule for names, so a name can never be a path.
var containerName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$`)

// Restart restarts one container by name (Docker gives it 10 s to stop), for an action Portalgoo asked for.
func (d *Docker) Restart(name string) error {
	if d == nil {
		return fmt.Errorf("this agent has no Docker connection (containers: in its config)")
	}
	if !containerName.MatchString(name) {
		return fmt.Errorf("%q isn't a container name", name)
	}
	c := &http.Client{Timeout: 45 * time.Second, Transport: d.client.Transport}
	resp, err := c.Post(d.base+"/containers/"+name+"/restart?t=10", "application/json", nil)
	if err != nil {
		return fmt.Errorf("couldn't reach Docker: %v", err)
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case 204, 200:
		return nil
	case 404:
		return fmt.Errorf("Docker has no container %q", name)
	case 401, 403, 405:
		return fmt.Errorf("Docker refused (HTTP %d); is the socket proxy read-only?", resp.StatusCode)
	default:
		return fmt.Errorf("Docker answered HTTP %d", resp.StatusCode)
	}
}

func (d *Docker) get(path string, into interface{}) error {
	resp, err := d.client.Get(d.base + path)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("docker %s: HTTP %d", strings.SplitN(path, "?", 2)[0], resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(into)
}
