import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AGENT_VERSION, agentConfigSnippet, installCommands } from '../src/lib/server/agent-install'

const token = 'hgr_ag_abcdefghijklmnopqrstuvwxyz0123456789'

describe('agent install commands', () => {
  it('fill in the server and token, quoted for the shell', () => {
    const cmds = installCommands('https://portalgoo.example.home', token)
    expect(cmds.map((c) => c.platform)).toEqual(['linux', 'macos', 'windows', 'docker'])
    for (const c of cmds) expect(c.command).toContain(`'${token}'`)
    expect(cmds[0]!.command).toBe(
      `tar xzf portalgoo-agent-${AGENT_VERSION}-linux-*.tar.gz && sudo ./portalgoo-agent/install.sh --server 'https://portalgoo.example.home' --token '${token}'`,
    )
    // The shell reads the quoted values back unchanged, even with a quote in the URL.
    const odd = installCommands("https://portalgoo.example.home/it's", token)[1]!.command
    const args = odd.slice(odd.indexOf('--server'))
    const out = execFileSync('sh', ['-c', `printf '%s\\n' ${args}`])
      .toString()
      .trim()
      .split('\n')
    expect(out).toEqual(['--server', "https://portalgoo.example.home/it's", '--token', token])
  })

  it('quote for PowerShell and pick the zip for the machine on Windows', () => {
    const win = installCommands("https://portalgoo.example.home/it's", token, { ca: { path: 'ca.crt' } })[2]!
    expect(win.command).toContain('windows-$($env:PROCESSOR_ARCHITECTURE.ToLower()).zip')
    expect(win.command).toMatch(/\.\\portalgoo-agent\\install\.ps1 -Server 'https:\/\/portalgoo\.example\.home\/it''s'/)
    expect(win.command).toMatch(/-Ca 'ca\.crt'$/)
  })

  it('name the published agent image and the release page', () => {
    const cmds = installCommands('https://h.example.home', token, { version: '9.9.9' })
    expect(cmds.at(-1)!.command).toMatch(/ ghcr\.io\/kurtisdunn\/portalgoo-agent:9\.9\.9$/)
    expect(cmds[0]!.downloadUrl).toBe('https://github.com/kurtisdunn/portalgoo/releases/tag/v9.9.9')
  })

  it('writes an agent config the agent accepts', () => {
    expect(agentConfigSnippet('https://portalgoo.example.home', token)).toMatch(
      /^server: https:\/\/portalgoo.example.home\ntoken: hgr_ag_/,
    )
  })

  it('name the archives with the version agent/build.sh stamps into the binary', () => {
    const v = readFileSync(join(__dirname, '../../../agent/VERSION'), 'utf8').trim()
    expect(AGENT_VERSION).toBe(v)
    expect(installCommands('https://h.example.home', token, { version: '9.9.9' })[1]!.archive).toBe(
      'portalgoo-agent-9.9.9-macos.tar.gz',
    )
  })

  it('pass --ca only when asked, with the path given', () => {
    const plain = installCommands('https://portalgoo.example.home', token)
    for (const c of plain) expect(c.command).not.toMatch(/--ca|-Ca|CA_FILE|ca\.crt/)
    const ca = installCommands('https://portalgoo.example.home', token, { ca: { path: '/etc/ssl/home-ca.pem' } })
    expect(ca[0]!.command).toMatch(/install\.sh --server .* --token .* --ca '\/etc\/ssl\/home-ca\.pem'$/)
    expect(ca[1]!.command).toMatch(/--ca '\/etc\/ssl\/home-ca\.pem'$/)
    expect(ca[0]!.note).toMatch(/home-ca\.pem/)
  })

  it('mount the CA in Docker so a missing file fails instead of becoming a folder', () => {
    const abs = installCommands('https://h.example.home', token, { ca: { path: '/etc/ssl/home-ca.pem' } }).at(-1)!.command
    expect(abs).toContain("--mount type=bind,source='/etc/ssl/home-ca.pem',target=/etc/portalgoo-agent/ca.crt,readonly")
    expect(abs).toContain('-e PORTALGOO_AGENT_CA_FILE=/etc/portalgoo-agent/ca.crt')
    expect(abs).not.toMatch(/-v [^ ]*ca/)
    const rel = installCommands('https://h.example.home', token, { ca: { path: 'ca.crt' } }).at(-1)!.command
    expect(rel).toContain('source="$PWD"/\'ca.crt\',')
    // The shell turns it into a real absolute path.
    const src = /source=(\S+?),target/.exec(rel)![1]!
    const out = execFileSync('sh', ['-c', `cd /tmp && printf '%s' ${src}`]).toString()
    expect(out).toMatch(/^\/.*\/ca\.crt$/)
  })
})
