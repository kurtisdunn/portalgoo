#!/usr/bin/env -S npx tsx
/**
 * portalgoo: admin commands (SPEC.md). Run with `pnpm portalgoo <command>` in the repo, or `portalgoo <command>` in the image.
 *
 *   generate-key                       print a new PORTALGOO_SECRET_KEY
 *   rotate-key --old <k> --new <k>     re-encrypt every stored secret with a new key
 *   migrate                            run database migrations (the web process also does this at start)
 *   create-admin <email> [name]        create the first admin; the password comes from stdin (closes /setup)
 *   check-config [dir]                 validate a config folder and print any problems
 *   schema [out-dir]                   write the JSON Schema files for editors (default docs/schema)
 *   agent-schema [file]                write the agent protocol's JSON Schema (default docs/agent-protocol.schema.json)
 *   agent-token <host>                 create an agent token for a host in hosts.yaml (printed once)
 *   agent-token --list [host]          list tokens (hint, created, last used, revoked)
 *   agent-token --revoke <token id>    revoke a token
 *   new-integration <type> [name]      scaffold packages/integrations/<type>: definition, fixture, test, icon
 *   import homepage <dir> [--out <dir>] turn a Homepage config into a new Portalgoo config folder (default ./config-from-homepage)
 *   dev-setup                          create an empty ./config (config.starter) and apps/web/.env.local with a new key
 */
import { mkdir, writeFile, cp, access } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [command, ...args] = process.argv.slice(2)

function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}

async function main(): Promise<number> {
  switch (command) {
    case 'generate-key': {
      const { generateKey } = await import('@portalgoo/core/secrets')
      console.log(generateKey())
      return 0
    }
    case 'rotate-key': {
      const { parseKey } = await import('@portalgoo/core/secrets')
      const { connect, rotateSecretKey, migrateToLatest } = await import('@portalgoo/db')
      const oldKey = parseKey(flag('old') ?? process.env.PORTALGOO_SECRET_KEY)
      const newKey = parseKey(flag('new'))
      const conn = connect()
      try {
        await migrateToLatest(conn)
        const n = await rotateSecretKey(conn, oldKey, newKey)
        console.log(
          `Re-encrypted ${n} secret${n === 1 ? '' : 's'}. Set PORTALGOO_SECRET_KEY to the new key and restart Portalgoo.`,
        )
        return 0
      } finally {
        await conn.destroy()
      }
    }
    case 'migrate': {
      const { parseKey } = await import('@portalgoo/core/secrets')
      const { connect, migrateToLatest } = await import('@portalgoo/db')
      const { migrateAuth } = await import('@portalgoo/auth')
      const conn = connect()
      try {
        const ran = await migrateToLatest(conn)
        const auth = await migrateAuth({
          conn,
          secretKey: parseKey(process.env.PORTALGOO_SECRET_KEY),
          publicUrl: process.env.PORTALGOO_PUBLIC_URL || 'http://localhost:3000',
        })
        console.log(ran.length || auth.length ? `Applied: ${[...ran, ...auth].join(', ')}` : 'Database is up to date.')
        return 0
      } finally {
        await conn.destroy()
      }
    }
    case 'create-admin': {
      const email = args[0]
      if (!email || !email.includes('@')) {
        console.error('Usage: portalgoo create-admin <email> [name] < password-file   (or echo it in on stdin)')
        return 2
      }
      // The password comes from stdin, so it never sits in the command line or the shell history.
      const chunks: Buffer[] = []
      for await (const c of process.stdin) chunks.push(c as Buffer)
      const password = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '')
      const { parseKey } = await import('@portalgoo/core/secrets')
      const { connect, migrateToLatest } = await import('@portalgoo/db')
      const { createAuth, createFirstAdmin, migrateAuth, SetupClosedError } = await import('@portalgoo/auth')
      const conn = connect()
      try {
        const settings = {
          conn,
          secretKey: parseKey(process.env.PORTALGOO_SECRET_KEY),
          publicUrl: process.env.PORTALGOO_PUBLIC_URL || 'http://localhost:3000',
        }
        await migrateToLatest(conn)
        await migrateAuth(settings)
        await createFirstAdmin(createAuth(settings), conn, { email, name: args[1] ?? email.split('@')[0]!, password })
        console.log(`Created the admin ${email.toLowerCase()}. The setup page is closed now; sign in at /login.`)
        return 0
      } catch (e) {
        if (e instanceof SetupClosedError) {
          console.error('Portalgoo already has an admin; add people in Settings > Users.')
          return 1
        }
        console.error((e as Error).message)
        return 1
      } finally {
        await conn.destroy()
      }
    }
    case 'check-config': {
      const { loadConfig, formatProblem } = await import('@portalgoo/core/config')
      const dir = resolve(args[0] ?? process.env.PORTALGOO_CONFIG_DIR ?? './config')
      const r = await loadConfig(dir)
      if (r.ok) {
        const c = r.config
        console.log(
          `${dir}: OK. ${c.hosts.length} hosts, ${c.integrations.length} integrations, ${c.dashboard.groups.length} groups.`,
        )
        return 0
      }
      for (const p of r.problems) console.error(formatProblem(p))
      return 1
    }
    case 'schema': {
      const { FILE_NAMES, jsonSchemaFor } = await import('@portalgoo/core/config')
      const out = resolve(args[0] ?? 'docs/schema')
      await mkdir(out, { recursive: true })
      for (const name of FILE_NAMES)
        await writeFile(join(out, `${name}.json`), JSON.stringify(jsonSchemaFor(name), null, 2) + '\n')
      console.log(`Wrote ${FILE_NAMES.length} schema files to ${out}`)
      return 0
    }
    case 'agent-schema': {
      const { agentProtocolJsonSchema, AGENT_SCHEMA_FILE } = await import('@portalgoo/core/agent-protocol')
      const root = resolve(import.meta.dirname, '../../..')
      const out = resolve(args[0] ?? join(root, AGENT_SCHEMA_FILE))
      await writeFile(out, JSON.stringify(agentProtocolJsonSchema(), null, 2) + '\n')
      console.log(`Wrote the agent protocol schema to ${out}`)
      return 0
    }
    case 'agent-token': {
      const { connect, migrateToLatest, createAgentToken, listAgentTokens, revokeAgentToken } =
        await import('@portalgoo/db')
      const conn = connect()
      try {
        await migrateToLatest(conn)
        const revoke = flag('revoke')
        if (revoke) {
          const ok = await revokeAgentToken(conn, revoke)
          console.log(ok ? `Revoked ${revoke}.` : `No live token with id ${revoke}.`)
          return ok ? 0 : 1
        }
        if (args.includes('--list')) {
          const host = args.find((a) => !a.startsWith('--'))
          const day = (t: number | null) => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') : '-')
          const rows = await listAgentTokens(conn, host)
          if (!rows.length) console.log(host ? `No tokens for ${host}.` : 'No agent tokens.')
          for (const t of rows)
            console.log(
              `${t.id}  ${t.hostId}  ${t.hint}  created ${day(t.createdAt)}  last used ${day(t.lastUsedAt)}${t.revokedAt ? `  revoked ${day(t.revokedAt)}` : ''}`,
            )
          return 0
        }
        const host = args[0]
        if (!host || host.startsWith('--')) {
          console.error('Usage: portalgoo agent-token <host id> | --list [host] | --revoke <token id>')
          return 1
        }
        const { loadConfig } = await import('@portalgoo/core/config')
        const dir = resolve(process.env.PORTALGOO_CONFIG_DIR ?? './config')
        const r = await loadConfig(dir)
        const h = r.ok ? r.config.hosts.find((x) => x.id === host) : undefined
        if (!h || !h.agent) {
          console.error(
            r.ok
              ? `"${host}" isn't an agent host in ${dir}/hosts.yaml. Agent hosts: ${
                  r.config.hosts
                    .filter((x) => x.agent)
                    .map((x) => x.id)
                    .join(', ') || '(none)'
                }`
              : `${dir} has config problems; run "portalgoo check-config".`,
          )
          return 1
        }
        const t = await createAgentToken(conn, host, 'cli')
        const server = process.env.PORTALGOO_PUBLIC_URL || 'https://portalgoo.example.home'
        console.log(`Token for ${host} (id ${t.id}), shown once. Agent config:\n`)
        console.log(`server: ${server}\ntoken: ${t.token}\ninterval: 60s\nsample: 15s`)
        return 0
      } finally {
        await conn.destroy()
      }
    }
    case 'import': {
      const [kind, dir] = args
      if (kind !== 'homepage' || !dir) {
        console.error('Usage: portalgoo import homepage <homepage config dir> [--out <new dir>] [--force]')
        return 1
      }
      const { importHomepage, writeImport, formatReport } = await import('@portalgoo/importer-homepage')
      const out = resolve(flag('out') ?? 'config-from-homepage')
      const r = await importHomepage(resolve(dir))
      // The result is checked before anything is written (SPEC.md "Homepage importer"); --force writes it anyway.
      if (r.problems.length && !args.includes('--force')) {
        console.log(`${formatReport(r)}\n\nNothing written: fix the problems above, or pass --force to write anyway.`)
        return 1
      }
      const written = await writeImport(r, out)
      console.log(`${formatReport(r)}\n\nWrote ${written.join(', ')}`)
      return r.problems.length ? 1 : 0
    }
    case 'new-integration': {
      const [type, ...name] = args
      if (!type) {
        console.error('Usage: portalgoo new-integration <type> [display name]')
        return 1
      }
      const { scaffoldIntegration } = await import('@portalgoo/integrations/scaffold')
      const root = resolve(import.meta.dirname, '../../../packages/integrations')
      if (!existsSync(join(root, 'src/index.ts'))) {
        console.error('new-integration works in a checkout of the Portalgoo repo (pnpm portalgoo new-integration <type>).')
        return 1
      }
      const { builtinIntegrations } = await import('@portalgoo/integrations')
      const r = await scaffoldIntegration(type, root, name.length ? name.join(' ') : undefined, {
        taken: builtinIntegrations.map((d) => d.type),
      })
      console.log(
        `Created ${r.dir}:\n${r.files.map((f) => `  ${f}`).join('\n')}\n\nNext:\n${r.next.map((n) => `  - ${n}`).join('\n')}`,
      )
      return 0
    }
    case 'dev-setup': {
      const { generateKey } = await import('@portalgoo/core/secrets')
      const root = resolve(import.meta.dirname, '../../..')
      const config = join(root, 'config')
      const exists = (p: string) =>
        access(p).then(
          () => true,
          () => false,
        )
      if (!(await exists(config))) {
        await cp(join(root, 'config.starter'), config, { recursive: true })
        console.log('Created ./config, empty: open the app and the setup wizard fills it (config.example/ has a fuller example)')
      }
      const envFile = join(root, 'apps/web/.env.local')
      if (!(await exists(envFile))) {
        await writeFile(
          envFile,
          `PORTALGOO_SECRET_KEY=${generateKey()}\nPORTALGOO_CONFIG_DIR=../../config\nDATABASE_URL=file:../../data/portalgoo.db\nPORTALGOO_PUBLIC_URL=http://localhost:3000\n`,
          { mode: 0o600 },
        )
        console.log('Created apps/web/.env.local with a new secret key')
      }
      return 0
    }
    default:
      console.log(`Usage: portalgoo <command>

  generate-key                       print a new PORTALGOO_SECRET_KEY
  rotate-key --old <key> --new <key> re-encrypt stored secrets with a new key
  migrate                            run database migrations
  create-admin <email> [name]        create the first admin; the password comes from stdin
  check-config [dir]                 validate a config folder
  schema [out-dir]                   write JSON Schema files (default docs/schema)
  agent-schema [file]                write the agent protocol schema (default docs/agent-protocol.schema.json)
  agent-token <host>                 create an agent token (also --list [host], --revoke <token id>)
  new-integration <type> [name]      scaffold packages/integrations/<type> (definition, fixture, test, icon)
  import homepage <dir> [--out <dir>] turn a Homepage config into a new Portalgoo config folder
  dev-setup                          create an empty ./config and apps/web/.env.local for development`)
      return command ? 1 : 0
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error((e as Error).message)
    process.exit(1)
  },
)
