/** What Settings > Machines shows with a new token: the agent config and the install commands. No secrets kept. */

import { IMAGE_REGISTRY, releaseUrl } from '@/lib/repo'

/** The agent config a new token goes into, for Settings > Machines. */
export function agentConfigSnippet(publicUrl: string, token: string): string {
  return [
    `server: ${publicUrl}`,
    `token: ${token}`,
    '# caFile: /etc/portalgoo-agent/ca.crt   # for a private CA',
    'interval: 60s',
    'sample: 15s',
    'containers: true',
    'libvirt: true',
    '',
  ].join('\n')
}

export interface InstallCommand {
  platform: 'linux' | 'macos' | 'windows' | 'docker'
  label: string
  /** The archive to download first (from agent/package.sh), or null for Docker. */
  archive: string | null
  /** The release page to download it from, or null for Docker. */
  downloadUrl: string | null
  command: string
  note?: string
}

/**
 * The agent release the install commands name. Kept equal to agent/VERSION (a test checks), which build.sh and
 * package.sh stamp into the binaries and archives. PORTALGOO_AGENT_VERSION overrides it when an install serves a
 * different release.
 */
export const AGENT_VERSION = '0.5.1'

export interface InstallOptions {
  version?: string
  /**
   * Trust a private CA: the admin ticked "Portalgoo uses a private CA" in Add a machine and gave the certificate's path
   * on the host being added (relative paths are from where the command runs).
   */
  ca?: { path: string }
}

/** Quoted for PowerShell, where a quote inside single quotes is doubled. */
const psq = (v: string) => `'${v.replace(/'/g, "''")}'`

const shq = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`

/**
 * The install commands Settings > Machines shows with a new token (SPEC.md "Install"). The archives come from
 * `agent/package.sh`; each unpacks to portalgoo-agent/ with an install.sh for its OS.
 */
export function installCommands(publicUrl: string, token: string, opts: InstallOptions = {}): InstallCommand[] {
  const version = opts.version ?? process.env.PORTALGOO_AGENT_VERSION ?? AGENT_VERSION
  const caPath = opts.ca?.path.trim() || null
  const args = `--server ${shq(publicUrl)} --token ${shq(token)}${caPath ? ` --ca ${shq(caPath)}` : ''}`
  const caNote = caPath ? `Copy Portalgoo's CA certificate to ${caPath} on this host first.` : ''
  const withCa = (note: string) => (caPath ? `${caNote} ${note}` : note)
  // --mount, unlike -v, refuses a missing file instead of creating an empty folder in its place. Docker wants an
  // absolute source, so a relative path is taken from the current directory.
  const caSource = caPath ? (caPath.startsWith('/') ? shq(caPath) : `"$PWD"/${shq(caPath)}`) : null
  const downloadUrl = releaseUrl(version)
  return [
    {
      platform: 'linux',
      label: 'Linux (systemd)',
      archive: `portalgoo-agent-${version}-linux-<amd64|arm64|armv7>.tar.gz`,
      downloadUrl,
      command: `tar xzf portalgoo-agent-${version}-linux-*.tar.gz && sudo ./portalgoo-agent/install.sh ${args}`,
      note: withCa('Adds the docker and libvirt groups when the host has them. Logs: journalctl -u portalgoo-agent'),
    },
    {
      platform: 'macos',
      label: 'macOS (launchd)',
      archive: `portalgoo-agent-${version}-macos.tar.gz`,
      downloadUrl,
      command: `tar xzf portalgoo-agent-${version}-macos.tar.gz && sudo ./portalgoo-agent/install.sh ${args}`,
      note: withCa('Picks the build for the Mac: macOS 13 and later, or the legacy build for 10.13 to 12.'),
    },
    {
      platform: 'windows',
      label: 'Windows',
      archive: `portalgoo-agent-${version}-windows-<amd64|arm64>.zip`,
      downloadUrl,
      command:
        `Expand-Archive -Force "portalgoo-agent-${version}-windows-$($env:PROCESSOR_ARCHITECTURE.ToLower()).zip" .; ` +
        `powershell -ExecutionPolicy Bypass -File .\\portalgoo-agent\\install.ps1 -Server ${psq(publicUrl)} -Token ${psq(token)}` +
        (caPath ? ` -Ca ${psq(caPath)}` : ''),
      note: withCa('Run it in PowerShell as an administrator. Installs a Windows service that starts with the machine.'),
    },
    {
      platform: 'docker',
      label: 'Docker',
      archive: null,
      downloadUrl: null,
      command: [
        'docker run -d --name portalgoo-agent --restart unless-stopped --pid host --network host',
        '-v /proc:/host/proc:ro -v /sys:/host/sys:ro -v /etc/os-release:/host/etc/os-release:ro',
        '-v /var/run/docker.sock:/var/run/docker.sock:ro -v /:/rootfs:ro',
        ...(caSource
          ? [
              `--mount type=bind,source=${caSource},target=/etc/portalgoo-agent/ca.crt,readonly`,
              '-e PORTALGOO_AGENT_CA_FILE=/etc/portalgoo-agent/ca.crt',
            ]
          : []),
        `-e PORTALGOO_AGENT_SERVER=${shq(publicUrl)} -e PORTALGOO_AGENT_TOKEN=${shq(token)} ${IMAGE_REGISTRY}/portalgoo-agent:${version}`,
      ].join(' \\\n  '),
      ...(caPath ? { note: caNote } : {}),
    },
  ]
}
