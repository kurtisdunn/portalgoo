package collect

import (
	"bufio"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/shirou/gopsutil/v3/disk"
	"github.com/shirou/gopsutil/v3/host"

	"portalgoo-agent/internal/protocol"
)

// Filesystems that are never "real" disks.
var pseudoFS = map[string]bool{
	"tmpfs": true, "devtmpfs": true, "devfs": true, "overlay": true, "squashfs": true, "proc": true, "sysfs": true,
	"cgroup": true, "cgroup2": true, "autofs": true, "nsfs": true, "tracefs": true, "debugfs": true, "fuse.lxcfs": true,
	"ramfs": true, "efivarfs": true, "bpf": true, "pstore": true, "securityfs": true, "configfs": true, "mqueue": true,
	"hugetlbfs": true, "fusectl": true, "binfmt_misc": true, "rpc_pipefs": true, "nfs": true, "nfs4": true,
	"cifs": true, "smbfs": true, "afpfs": true, "fuse.sshfs": true, "nullfs": true, "iso9660": true, "udf": true,
	"CDFS": true, "UDF": true, // Windows names for optical discs and mounted ISOs
}

// Mounts reports the filesystems to measure: the configured ones, or every real local filesystem.
func Mounts(configured []string) []disk.PartitionStat {
	parts, _ := disk.Partitions(false)
	if len(configured) > 0 {
		var out []disk.PartitionStat
		for _, want := range configured {
			p := disk.PartitionStat{Mountpoint: want}
			for _, q := range parts {
				if q.Mountpoint == want {
					p = q
				}
			}
			out = append(out, p)
		}
		return out
	}
	var out []disk.PartitionStat
	seen := map[string]bool{}
	for _, p := range parts {
		if pseudoFS[p.Fstype] || seen[p.Mountpoint] || strings.HasPrefix(p.Mountpoint, "/snap/") ||
			strings.HasPrefix(p.Mountpoint, "/boot/efi") || strings.HasPrefix(p.Mountpoint, "/run") {
			continue
		}
		// APFS volumes share their container's space: "/" stands for the system and Data volumes.
		if runtime.GOOS == "darwin" && (strings.HasPrefix(p.Mountpoint, "/System/Volumes/") ||
			p.Mountpoint == "/Volumes/Recovery" || p.Mountpoint == "/Volumes/Preboot" || p.Mountpoint == "/Volumes/VM") {
			continue
		}
		if runtime.GOOS == "darwin" && (strings.HasPrefix(p.Mountpoint, "/Library/Developer") || strings.HasPrefix(p.Mountpoint, "/private/var/")) {
			continue
		}
		fi, err := Bounded(fsGuard, "stat "+p.Mountpoint, 5*time.Second, func() (os.FileInfo, error) {
			return os.Stat(onHost(p.Mountpoint))
		})
		if err != nil || !fi.IsDir() {
			continue // a file bind-mounted into a container (/etc/hosts)
		}
		seen[p.Mountpoint] = true
		out = append(out, p)
	}
	return out
}

// MountKey is the key segment for a mount: "/var/lib/pgsql" stays, spaces and odd characters become "_".
func MountKey(mount string) string {
	k := mountUnsafe.ReplaceAllString(mount, "_")
	if len(k) > 150 {
		k = k[:150]
	}
	return k
}

var mountUnsafe = regexp.MustCompile(`[^A-Za-z0-9_./:@-]+`)

// Disks adds disk.<mount>.total/.used/.free.
func Disks(m *protocol.Metrics, mounts []disk.PartitionStat) {
	for _, p := range mounts {
		// statfs on a mount whose disk or server stopped answering can block forever: bounded, and skipped while stuck.
		u, err := Bounded(fsGuard, "statfs "+p.Mountpoint, 5*time.Second, func() (*disk.UsageStat, error) {
			return disk.Usage(onHost(p.Mountpoint))
		})
		if err != nil || u == nil || u.Total == 0 {
			continue
		}
		k := "disk." + MountKey(p.Mountpoint)
		if protocol.CleanKey(k+".total") == "" {
			continue
		}
		m.Set(k+".total", float64(u.Total))
		m.Set(k+".used", float64(u.Used))
		m.Set(k+".free", float64(u.Free))
	}
}

// onHost maps a host path into the container when the agent runs in Docker with the host's / at HOST_ROOT.
func onHost(path string) string {
	if root := os.Getenv("HOST_ROOT"); root != "" && root != "/" {
		return strings.TrimRight(root, "/") + path
	}
	return path
}

func Uptime(m *protocol.Metrics) {
	if s, err := host.Uptime(); err == nil {
		m.Set("uptime.seconds", float64(s))
	}
}

// Battery adds battery.percent and battery.on_ac when the machine has a battery.
func Battery(m *protocol.Metrics) {
	switch runtime.GOOS {
	case "linux":
		batteryLinux(m, hostPath("HOST_SYS", "/sys")+"/class/power_supply")
	case "darwin":
		out, err := runCommand(5*time.Second, "pmset", "-g", "batt")
		if err == nil {
			batteryPmset(m, string(out))
		}
	}
}

func batteryLinux(m *protocol.Metrics, dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	read := func(name, file string) string {
		b, _ := os.ReadFile(dir + "/" + name + "/" + file)
		return strings.TrimSpace(string(b))
	}
	var pct float64
	var haveBat, ac, haveMains bool
	status := ""
	for _, e := range entries {
		switch read(e.Name(), "type") {
		case "Battery":
			if v, err := strconv.ParseFloat(read(e.Name(), "capacity"), 64); err == nil && !haveBat {
				pct, haveBat = v, true
				status = read(e.Name(), "status")
			}
		case "Mains":
			haveMains = true
			if read(e.Name(), "online") == "1" {
				ac = true
			}
		}
	}
	if !haveBat {
		return
	}
	if !haveMains {
		ac = status != "Discharging"
	}
	m.Set("battery.percent", pct)
	m.Set("battery.on_ac", b2f(ac))
}

var pmsetPct = regexp.MustCompile(`(\d+)%;`)

func batteryPmset(m *protocol.Metrics, out string) {
	if !strings.Contains(out, "InternalBattery") {
		return
	}
	p := pmsetPct.FindStringSubmatch(out)
	if p == nil {
		return
	}
	v, _ := strconv.ParseFloat(p[1], 64)
	m.Set("battery.percent", v)
	m.Set("battery.on_ac", b2f(strings.Contains(out, "'AC Power'")))
}

func b2f(b bool) float64 {
	if b {
		return 1
	}
	return 0
}

// ------------------------------------------------------------------------------------------- VMs (virsh)

var virshLine = regexp.MustCompile(`^\s*(\S+)\s+(\S+)\s+(.+?)\s*$`)

// VMs adds vm.<name>.state from `virsh list --all` when virsh is installed. It uses libvirt's read-only socket
// (`-r`), which any user may read, so the agent needs no libvirt group or polkit rule.
func VMs(states map[string]string) {
	path, err := exec.LookPath("virsh")
	if err != nil {
		return
	}
	out, err := runCommand(10*time.Second, path, "-r", "-c", "qemu:///system", "list", "--all")
	if err != nil {
		return
	}
	parseVirsh(string(out), states)
}

func parseVirsh(out string, states map[string]string) {
	sc := bufio.NewScanner(strings.NewReader(out))
	past := false
	for sc.Scan() {
		line := sc.Text()
		if strings.HasPrefix(strings.TrimSpace(line), "---") {
			past = true
			continue
		}
		if !past || strings.TrimSpace(line) == "" {
			continue
		}
		if x := virshLine.FindStringSubmatch(line); x != nil {
			states["vm."+protocol.SanitizeName(x[2])+".state"] = x[3]
		}
	}
}

// ------------------------------------------------------------------------------------------- systemd units

// Units adds unit.<name>.result (state) and unit.<name>.last_run / .next_run (epoch seconds) for each unit,
// reading <name>.service and <name>.timer.
func Units(m *protocol.Metrics, states map[string]string, units []string) {
	if len(units) == 0 {
		return
	}
	if _, err := exec.LookPath("systemctl"); err != nil {
		return
	}
	for _, u := range units {
		name := strings.TrimSuffix(strings.TrimSuffix(u, ".service"), ".timer")
		key := "unit." + protocol.SanitizeName(name)
		svc := systemctlShow(name+".service", "Result", "ExecMainExitTimestamp", "LoadState")
		if svc["LoadState"] == "not-found" || svc == nil {
			continue
		}
		if r := svc["Result"]; r != "" {
			states[key+".result"] = r
		}
		last := parseSystemdTime(svc["ExecMainExitTimestamp"])
		tmr := systemctlShow(name+".timer", "LastTriggerUSec", "NextElapseUSecRealtime", "LoadState")
		if tmr != nil && tmr["LoadState"] == "loaded" {
			if t := parseSystemdTime(tmr["LastTriggerUSec"]); t > last {
				last = t
			}
			if t := parseSystemdTime(tmr["NextElapseUSecRealtime"]); t > 0 {
				m.Set(key+".next_run", float64(t))
			}
		}
		if last > 0 {
			m.Set(key+".last_run", float64(last))
		}
	}
}

func systemctlShow(unit string, props ...string) map[string]string {
	args := []string{"show", unit, "--timestamp=unix"}
	for _, p := range props {
		args = append(args, "-p", p)
	}
	run := func(a []string) ([]byte, error) { return runCommand(5*time.Second, "systemctl", a...) }
	out, err := run(args)
	if err != nil { // systemd older than 251 has no --timestamp=unix
		a := append([]string{"show", unit}, args[3:]...)
		if out, err = run(a); err != nil {
			return nil
		}
	}
	res := map[string]string{}
	for _, line := range strings.Split(string(out), "\n") {
		if i := strings.IndexByte(line, '='); i > 0 {
			res[line[:i]] = strings.TrimSpace(line[i+1:])
		}
	}
	return res
}

// parseSystemdTime reads "@1764590400" (--timestamp=unix) or "Mon 2025-12-01 03:30:00 UTC". Zero if unset.
func parseSystemdTime(s string) int64 {
	if s == "" || s == "n/a" || s == "0" {
		return 0
	}
	if strings.HasPrefix(s, "@") {
		v, _ := strconv.ParseInt(s[1:], 10, 64)
		return v
	}
	for _, layout := range []string{"Mon 2006-01-02 15:04:05 MST", "Mon 2006-01-02 15:04:05 -0700"} {
		if t, err := time.Parse(layout, s); err == nil {
			return t.Unix()
		}
	}
	return 0
}
