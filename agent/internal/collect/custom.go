package collect

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"sort"
	"time"

	"portalgoo-agent/internal/config"
	"portalgoo-agent/internal/protocol"
)

// Custom runs the config's commands on their own schedule. Each prints one JSON object; numbers (and
// true/false as 1/0) become custom.<name>.<key> metrics, strings become states. Nested objects flatten with dots.
type Custom struct {
	cfg  config.Custom
	next time.Time
}

func NewCustoms(cs []config.Custom) []*Custom {
	out := make([]*Custom, len(cs))
	for i, c := range cs {
		out[i] = &Custom{cfg: c}
	}
	return out
}

const dueSlack = 2 * time.Second

// Due runs the command if its time has come and adds what it printed. The error is for the caller to log once.
func (c *Custom) Due(now time.Time, m *protocol.Metrics, states map[string]string) error {
	// A little slack: the agent calls this once a minute, a moment early or late, so "every: 1m" runs every batch.
	if now.Add(dueSlack).Before(c.next) {
		return nil
	}
	c.next = now.Add(c.cfg.Every)
	ctx, cancel := context.WithTimeout(context.Background(), c.cfg.Timeout)
	defer cancel()
	var out bytes.Buffer
	cmd := exec.CommandContext(ctx, c.cfg.Command[0], c.cfg.Command[1:]...)
	cmd.Stdout = &out
	cmd.WaitDelay = waitDelay // a script's children holding stdout open can't keep the agent waiting
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("collector %s: %v", c.cfg.Name, err)
	}
	return ParseCustom(c.cfg.Name, out.Bytes(), m, states)
}

func ParseCustom(name string, out []byte, m *protocol.Metrics, states map[string]string) error {
	var obj map[string]interface{}
	if err := json.Unmarshal(bytes.TrimSpace(out), &obj); err != nil {
		return fmt.Errorf("collector %s: output isn't one JSON object: %v", name, err)
	}
	flatten("custom."+name, obj, m, states)
	return nil
}

func flatten(prefix string, obj map[string]interface{}, m *protocol.Metrics, states map[string]string) {
	keys := make([]string, 0, len(obj))
	for k := range obj {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		key := prefix + "." + protocol.SanitizeName(k)
		switch v := obj[k].(type) {
		case float64:
			if protocol.CleanKey(key) != "" {
				m.Set(key, v)
			}
		case bool:
			if protocol.CleanKey(key) != "" {
				m.Set(key, b2f(v))
			}
		case string:
			if protocol.CleanKey(key) != "" {
				if len(v) > protocol.MaxStateLength {
					v = v[:protocol.MaxStateLength]
				}
				states[key] = v
			}
		case map[string]interface{}:
			flatten(key, v, m, states)
		}
	}
}
