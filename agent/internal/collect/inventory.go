package collect

import (
	"bufio"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/shirou/gopsutil/v3/cpu"
	"github.com/shirou/gopsutil/v3/disk"
	"github.com/shirou/gopsutil/v3/host"
	"github.com/shirou/gopsutil/v3/mem"
	"github.com/shirou/gopsutil/v3/net"

	"portalgoo-agent/internal/protocol"
)

// Inventory describes the machine. The agent sends it at start and whenever it changes.
func Inventory(mounts []disk.PartitionStat) *protocol.Inventory {
	inv := &protocol.Inventory{}
	if h, err := host.Info(); err == nil {
		inv.OS, inv.OSVersion, inv.Kernel = osName(h.Platform), trim(h.PlatformVersion, 64), trim(h.KernelVersion, 128)
		inv.BootTime = int64(h.BootTime)
	}
	if c, err := cpu.Info(); err == nil && len(c) > 0 {
		inv.CPUModel = trim(strings.TrimSpace(c[0].ModelName), 128)
	}
	if n, err := cpu.Counts(true); err == nil && n > 0 {
		inv.Cores = n
	}
	if v, err := mem.VirtualMemory(); err == nil {
		inv.MemTotal = float64(v.Total)
	}
	for _, p := range mounts {
		d := protocol.Disk{Mount: trim(p.Mountpoint, 255), Device: trim(p.Device, 255), FS: trim(p.Fstype, 32)}
		if u, err := Bounded(fsGuard, "statfs "+p.Mountpoint, 5*time.Second, func() (*disk.UsageStat, error) {
			return disk.Usage(onHost(p.Mountpoint))
		}); err == nil && u != nil {
			d.Total = float64(u.Total)
		}
		if d.Mount != "" && len(inv.Disks) < 64 {
			inv.Disks = append(inv.Disks, d)
		}
	}
	f := NewFast()
	if ifs, err := net.Interfaces(); err == nil {
		for _, i := range ifs {
			if !f.physicalInterface(i.Name) || len(inv.Interfaces) >= 64 {
				continue
			}
			x := protocol.Interface{Name: trim(i.Name, 64), MAC: trim(i.HardwareAddr, 32)}
			for _, a := range i.Addrs {
				if len(x.Addresses) < 32 {
					x.Addresses = append(x.Addresses, trim(a.Addr, 64))
				}
			}
			if runtime.GOOS == "linux" {
				b, _ := os.ReadFile(f.sysRoot + "/class/net/" + i.Name + "/speed")
				if v, err := strconv.ParseFloat(strings.TrimSpace(string(b)), 64); err == nil && v > 0 {
					x.SpeedMbps = v
				}
			}
			inv.Interfaces = append(inv.Interfaces, x)
		}
	}
	return inv
}

// osName: "Rocky Linux" from /etc/os-release on Linux, "macOS" on darwin.
func osName(platform string) string {
	if runtime.GOOS == "darwin" {
		return "macOS"
	}
	if f, err := os.Open(hostPath("HOST_ETC", "/etc") + "/os-release"); err == nil {
		defer f.Close()
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			if v, ok := strings.CutPrefix(sc.Text(), "NAME="); ok {
				return trim(strings.Trim(v, `"`), 64)
			}
		}
	}
	return trim(platform, 64)
}

func trim(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}
