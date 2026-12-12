/** sbx-2: the bundle mounts DSH's Sandbox (`sandbox-local`), seen through a real Host. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as http } from 'node:http'
import { connect, createServer as unix, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { systemCli } from '../support/cli.ts'
import { git } from '../support/repo.ts'
import { layerSkip } from '../support/layer-gate.ts'

const cli = systemCli('system-sandbox-row', {})

before(() => {
  const ran = cli.run(['init'])
  assert.equal(ran.status, 0, ran.stderr)
})

after(() => rmSync(cli.home, { recursive: true, force: true }))

test('the booted Host has ctx.sandbox, and the profile validates with the sandbox-local row', () => {
  const dumped = cli.run(['--dump-config'])
  assert.equal(dumped.status, 0, dumped.stderr)
  assert.match(dumped.stdout, /- id: sandbox-local\n  name: '@deepseek-ai\/dsh-sandbox-local'/)
  const ran = cli.run(['doctor', '--json'])
  const report = JSON.parse(ran.stdout) as { rows: { id: string; mounted: boolean }[] }
  assert.equal(report.rows.find((row) => row.id === 'sandbox-local')?.mounted, true, ran.stdout)
})

test('a profile with attemptData on the runtime-cli row validates', () => {
  const patch = join(cli.home, 'profiles', 'system', 'cordis.patch.yml')
  writeFileSync(patch, '- id: runtime-cli\n  config:\n    attemptData:\n      /srv/repo: { DATA_DIR: /srv/data }\n')
  const dumped = cli.run(['--dump-config'])
  assert.equal(dumped.status, 0, dumped.stderr)
  assert.match(dumped.stdout, /attemptData/)
  const ran = cli.run(['doctor', '--json'])
  assert.equal(ran.status, 0, ran.stderr)
  const report = JSON.parse(ran.stdout) as { rows: { id: string; mounted: boolean }[] }
  assert.equal(report.rows.find((row) => row.id === 'runtime-cli')?.mounted, true, ran.stdout)
})

// ---- i-34: the named sockets, through a real Host and a real sandboxed attempt ----

const skip = layerSkip('bwrap', 'unprivileged user namespaces are off here (bubblewrap cannot start)')
const NAMES = ['session-bus', 'gpg-agent', 'docker'] as const

/** A Worker that connects to each stand-in socket and to a local HTTP server, and reports what happened. It also commits, so the Step succeeds. */
const PROBE = `import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
if (process.argv.includes('--version')) { console.log('0.0.0-probe'); process.exit(0) }
const here = dirname(fileURLToPath(import.meta.url))
const probe = JSON.parse(readFileSync(join(here, 'probe.json'), 'utf8'))
const tries = (path) => new Promise((resolve) => { const c = connect(path); c.on('connect', () => { c.destroy(); resolve('connected') }); c.on('error', () => resolve('denied')) })
const out = []
for (const [name, path] of Object.entries(probe.sockets)) out.push(name + '=' + await tries(path))
const web = await fetch('http://127.0.0.1:' + probe.port + '/').then((r) => r.text(), () => 'closed')
out.push('network=' + (web === 'ok' ? 'open' : 'closed'))
writeFileSync('NOTE.md', 'probe\\n')
spawnSync('git', ['add', 'NOTE.md'])
spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'probe'])
const reason = 'PROBE[' + out.join(';') + ']'
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: reason, structured_output: { status: 'done', reason }, usage: { input_tokens: 1, output_tokens: 1 } }))
`

test('i-34: a sandboxed attempt cannot connect to protected stand-in sockets by default and connects only to the name allowed in Host config', {
  skip,
  timeout: 600_000,
}, async () => {
  const dir = mkdtempSync(join(cli.home, 'i34-'))
  const tools = join(dir, 'tools'),
    bin = join(dir, 'bin'),
    repo = join(dir, 'repo')
  for (const d of [tools, bin, repo]) mkdirSync(d)
  // The fixture sockets sit in the directory of the agent's own command, which the layer already binds read-only: the old hiding cannot cover them.
  const path = { 'session-bus': join(tools, 'bus'), 'gpg-agent': join(tools, 'S.gpg-agent'), docker: join(tools, 'docker.sock') }
  const servers: Server[] = []
  for (const name of NAMES) {
    const server = unix((c) => {
      c.destroy()
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(path[name], resolve))
  }
  const web = http((_, res) => res.end('ok'))
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve))
  writeFileSync(join(tools, 'probe.json'), JSON.stringify({ sockets: path, port: (web.address() as { port: number }).port }))
  writeFileSync(join(tools, 'agent.mjs'), `#!${process.execPath}\n${PROBE}`, { mode: 0o755 })
  // Machine-readable stand-ins: gpgconf --list-dirs, and docker's own context JSON (neither reaches a real agent or daemon).
  writeFileSync(join(bin, 'gpgconf'), `#!/bin/sh\nprintf 'sysconfdir:/etc/gnupg\\nagent-socket:${path['gpg-agent']}\\n'\n`, { mode: 0o755 })
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\nprintf '[{"Name":"default","Endpoints":{"docker":{"Host":"unix://${path.docker}"}}}]'\n`, { mode: 0o755 })
  git(repo, 'init', '--quiet')
  writeFileSync(join(repo, 'README.md'), 'base\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '--quiet', '-m', 'base')

  const probe = join(tools, 'agent.mjs')
  const hostEnv = { PATH: `${bin}:${process.env.PATH}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=${path['session-bus']}`, DOCKER_HOST: `unix://${path.docker}` }
  let tokenSet = false
  async function attempt(allow: string[]): Promise<Record<string, string>> {
    writeFileSync(
      join(cli.home, 'profiles', 'system', 'cordis.patch.yml'),
      `- id: runtime-cli\n  config: ${JSON.stringify({
        $patch: 'replace',
        accounts: [
          { ref: 'claude-code/1', runtime: 'claude-code', capabilities: ['repo.write'], command: probe, tokenRef: 'CLAUDE_CODE_OAUTH_TOKEN', sandbox: true },
        ],
      })}\n- id: sandbox-local\n  config: ${JSON.stringify({ allowSockets: allow })}\n`,
    )
    await cli.start({ env: hostEnv })
    if (!tokenSet) {
      assert.equal(cli.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake-token\n', terminal: true }).status, 0)
      tokenSet = true
      await cli.start({ env: hostEnv })
    }
    const task = cli.run(['task', 'new', '--text', 'probe', '--repo', repo])
    assert.equal(task.status, 0, task.stderr)
    // Not spawnSync: this process serves the stand-in listeners the attempt connects to.
    const ran = await cli.runAsync(['work', 'submit', '--capability', 'repo.write', '--input', task.stdout.trim()], { env: hostEnv }).done
    const record = cli.run(['work', 'show', ran.stdout.trim().split('\n')[0]!])
    const text = record.stdout
    assert.equal(JSON.parse(text).state.status, 'succeeded', `${ran.stderr}${text}`)
    assert.match(text, /"sandbox": ?"bwrap"/, 'the attempt ran in the Sandbox with full enforcement')
    const found = /PROBE\[([^\]]*)\]/.exec(text)
    assert.ok(found, text)
    return Object.fromEntries(found[1]!.split(';').map((kv) => kv.split('=') as [string, string]))
  }
  try {
    // The outside control: each stand-in accepts a connection from this process.
    for (const name of NAMES) {
      await new Promise<void>((resolve, reject) =>
        connect(path[name])
          .on('connect', function (this: Socket) {
            this.destroy()
            resolve()
          })
          .on('error', reject),
      )
    }
    const none = await attempt([])
    assert.deepEqual(none, { 'session-bus': 'denied', 'gpg-agent': 'denied', docker: 'denied', network: 'open' })
    for (const name of NAMES) {
      const only = await attempt([name])
      assert.deepEqual(only, { ...Object.fromEntries(NAMES.map((n) => [n, n === name ? 'connected' : 'denied'])), network: 'open' }, `allowing ${name}`)
    }
  } finally {
    await cli.stop()
    for (const s of servers) s.close()
    web.close()
  }
})
