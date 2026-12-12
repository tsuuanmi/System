/**
 * The local patch of `@deepseek-ai/dsh-sandbox-local` (patches/README.md): a policy may also name `hiddenRoots` (`--tmpfs`),
 * `readOnlyRoots` (`--ro-bind`) and `writableFiles` (`--bind` of a file), mounted in that order around the writable roots.
 * `confine()` is the package's own call; the unpatched package ignores the fields, so these fail on it.
 */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const fromRoot = createRequire(new URL('../../../package.json', import.meta.url))
const fromDsh = createRequire(fromRoot.resolve('@deepseek-ai/dsh/package.json'))
const { Context } = (await import(pathToFileURL(fromDsh.resolve('@deepseek-ai/cordis')).href)) as { Context: new () => unknown }
const { LocalSandboxProvider } = (await import(pathToFileURL(fromDsh.resolve('@deepseek-ai/dsh-sandbox-local')).href)) as {
  LocalSandboxProvider: new (ctx: unknown, config: unknown) => Provider
}

interface Policy {
  mode: string
  workspaceRoot: string
  hiddenRoots?: string[]
  readOnlyRoots?: string[]
  writableFiles?: string[]
}
interface Provider {
  internals: Record<string, unknown>
  confine(argv: string[], policy: Policy): Promise<{ argv: string[]; enforcement: string }>
}

const root = realpathSync(mkdtempSync(join(tmpdir(), 'system-sandbox-patch-')))
after(() => rmSync(root, { recursive: true, force: true }))
const home = join(root, 'home'),
  work = join(root, 'work'),
  git = join(work, '.git')
mkdirSync(join(home, 'state'), { recursive: true })
mkdirSync(join(git, 'hooks'), { recursive: true })
writeFileSync(join(git, 'config'), '')
writeFileSync(join(home, 'login.json'), '{}')

/** A provider whose chain walk picks `runner` (the probes are stubbed, nothing is spawned). */
function provider(runner: 'bwrap' | 'landlock', config: object = {}, env: NodeJS.ProcessEnv = { PATH: join(root, 'no-such-bin') }): Provider {
  const p = new LocalSandboxProvider(new Context(), { runnerCommand: [], runnerFailureSignatures: [], probeTimeoutMs: 5000, ...config })
  Object.assign(p.internals, { probeBwrap: () => runner === 'bwrap', probeLandlock: () => (runner === 'landlock' ? 'full' : 'unusable'), env })
  return p
}
const policy = (extra: Partial<Policy>): Policy => ({ mode: 'workspace-write', workspaceRoot: work, ...extra })
/** The `[flag, path]` pairs of the bwrap argv, in order, for the flags this patch is about. */
const mounts = (argv: string[]) =>
  argv.flatMap((a, i) => (['--tmpfs', '--bind', '--ro-bind'].includes(a) && argv[i + 1] !== '/tmp' && argv[i + 1] !== '/' ? [[a, argv[i + 1]!]] : []))

test('confine mounts hidden roots, then writable roots, then read-only paths, then writable files', async () => {
  const out = await provider('bwrap').confine(
    ['true'],
    policy({
      hiddenRoots: [home],
      readOnlyRoots: [join(git, 'config'), join(git, 'hooks')],
      writableFiles: [join(home, 'login.json')],
    }),
  )
  const m = mounts(out.argv.slice(0, out.argv.indexOf('--', out.argv.indexOf('--die-with-parent'))))
  assert.deepEqual(m, [
    ['--tmpfs', home],
    ['--bind', work],
    ['--ro-bind', join(git, 'config')],
    ['--ro-bind', join(git, 'hooks')],
    ['--bind', join(home, 'login.json')],
  ])
  assert.equal(out.enforcement, 'full')
})

test('a bad entry throws rather than being dropped', async () => {
  const p = provider('bwrap')
  for (const [field, path] of [
    ['hiddenRoots', 'relative/dir'],
    ['readOnlyRoots', `${root}/a\0b`],
    ['writableFiles', join(root, 'missing')],
  ] as const) {
    await assert.rejects(p.confine(['true'], policy({ [field]: [path] })), new RegExp(field))
  }
})

test('a runner that cannot hide a path reports partial enforcement when the fields are used', async () => {
  const p = provider('landlock')
  assert.equal((await p.confine(['true'], policy({}))).enforcement, 'full')
  assert.equal((await p.confine(['true'], policy({ readOnlyRoots: [join(git, 'config')] }))).enforcement, 'partial')
})

// ---- i-34: the named sockets ----

/** A socket path is limited to about 100 bytes, and tmpdir() may be longer. */
const short = realpathSync(mkdtempSync(join(existsSync('/tmp') ? '/tmp' : tmpdir(), 's34-')))
const servers: Server[] = []
after(() => {
  for (const server of servers) server.close()
  rmSync(short, { recursive: true, force: true })
})
/** A listening unix socket node at `path` (its folders made); a name starting with a NUL is an abstract address. */
async function listen(path: string): Promise<string> {
  if (!path.startsWith('\0')) mkdirSync(dirname(path), { recursive: true })
  const server = createServer()
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(path, resolve))
  return path
}
const script = (name: string, body: string) => {
  mkdirSync(join(short, 'bin'), { recursive: true })
  const path = join(short, 'bin', name)
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
}
/** The argv after the last occurrence of `marker` in the mounts (before `--`): what came after the policy's own mounts. */
const after_ = (argv: string[], marker: string[]) => {
  const end = argv.indexOf('--')
  const body = argv.slice(0, end)
  let at = -1
  for (let i = 0; i + marker.length <= body.length; i++) if (marker.every((m, j) => body[i + j] === m)) at = i + marker.length
  return body.slice(at)
}

test('i-34: socket discovery follows Host addresses, and final masks survive later policy binds without exposing sibling paths', async () => {
  const base = join(short, 'i34')
  const xdg = join(base, 'run-user')
  const bus = await listen(join(xdg, 'bus'))
  writeFileSync(join(xdg, 'keep'), '')
  // an explicit address with an escaped space and two entries, a gpgconf answer with an escaped colon, a docker endpoint behind a symlinked parent
  const odd = await listen(join(base, 'odd dir', 'b'))
  writeFileSync(join(base, 'odd dir', 'other'), '')
  const second = await listen(join(base, 'second', 'bus2'))
  const gpg = await listen(join(base, 'g:d', 'S.gpg-agent'))
  const dockerReal = await listen(join(base, 'dreal', 'docker.sock'))
  symlinkSync(join(base, 'dreal'), join(base, 'dlink'))
  const rootless = await listen(join(xdg, 'docker.sock'))
  script('gpgconf', `printf '%s\\n' 'sysconfdir:/etc' 'agent-socket:${join(base, 'g%3ad', 'S.gpg-agent')}' 'agent-ssh-socket:/nonexistent/S.gpg-agent.ssh'`)
  script('docker', `printf '%s' '[{"Name":"default","Endpoints":{"docker":{"Host":"unix://${join(base, 'dlink', 'docker.sock')}"}}}]'`)
  const env = {
    PATH: join(short, 'bin'),
    XDG_RUNTIME_DIR: xdg,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(base, 'odd%20dir', 'b')};unix:path=${join(base, 'second', 'bus2')}`,
  }
  const roPolicy = (extra: Partial<Policy> = {}) => policy({ mode: 'read-only', readOnlyRoots: [xdg], ...extra })

  // denied by default; the read-only rebind of the parent comes first and cannot expose them: each node's directory is rebuilt after it
  const denied = (await provider('bwrap', {}, env).confine(['true'], roPolicy())).argv
  const tail = after_(denied, ['--ro-bind', xdg, xdg])
  for (const dir of [xdg, join(base, 'odd dir'), join(base, 'second'), join(base, 'g:d'), join(base, 'dreal')])
    assert.ok(
      tail.some((a, i) => a === '--tmpfs' && tail[i + 1] === dir),
      `${dir} is rebuilt`,
    )
  const rebinds = tail.flatMap((a, i) => (a === '--ro-bind' ? [tail[i + 1]!] : []))
  for (const node of [bus, odd, second, gpg, dockerReal, rootless]) assert.ok(!rebinds.includes(node) && !tail.includes(node), `${node} is not bound back`)
  assert.ok(rebinds.includes(join(xdg, 'keep')), 'a sibling of a denied node is bound back as it was')

  // allowing one name restores that name's sockets only
  const gpgOnly = after_((await provider('bwrap', { allowSockets: ['gpg-agent'] }, env).confine(['true'], roPolicy())).argv, ['--ro-bind', xdg, xdg])
  assert.ok(!gpgOnly.includes(join(base, 'g:d')), 'its directory is not rebuilt')
  assert.ok(gpgOnly.includes(join(base, 'second')) && gpgOnly.includes(join(base, 'dreal')), 'the other names stay denied')
  const dockerOnly = after_((await provider('bwrap', { allowSockets: ['docker'] }, env).confine(['true'], roPolicy())).argv, ['--ro-bind', xdg, xdg])
  assert.ok(!dockerOnly.includes(join(base, 'dreal')), 'docker through a symlinked parent is allowed at its physical node')
  assert.ok(
    dockerOnly.some((a, i) => a === '--ro-bind' && dockerOnly[i + 1] === rootless),
    'the rootless socket is bound back with its directory',
  )
  assert.ok(!dockerOnly.some((a, i) => a === '--ro-bind' && dockerOnly[i + 1] === bus))

  // an explicit endpoint through Config, with no environment at all
  const bare = { PATH: join(base, 'no-bin') }
  const explicit = (
    await provider(
      'bwrap',
      { sessionBusAddress: `unix:path=${odd.replace(' ', '%20')}`, gpgAgentSockets: [gpg], dockerEndpoints: [`unix://${dockerReal}`] },
      bare,
    ).confine(['true'], roPolicy())
  ).argv
  for (const dir of [join(base, 'odd dir'), join(base, 'g:d'), join(base, 'dreal')])
    assert.ok(
      explicit.some((a, i) => a === '--tmpfs' && explicit[i + 1] === dir),
      `${dir} from Config`,
    )
  assert.ok(!explicit.some((a, i) => a === '--tmpfs' && explicit[i + 1] === join(base, 'second')))

  // a node under a tmpfs the policy hid and nothing rebinds is not there; an allowed one is bound back exactly, its siblings stay hidden
  const hiddenRoot = join(base, 'odd dir')
  const hid = await provider('bwrap', { allowSockets: ['session-bus'] }, env).confine(['true'], policy({ hiddenRoots: [hiddenRoot] }))
  const exact = after_(hid.argv, ['--tmpfs', hiddenRoot])
  assert.ok(
    exact.some((a, i) => a === '--bind' && exact[i + 1] === odd && exact[i + 2] === odd),
    'the allowed node is bound exactly',
  )
  const hidDenied = after_((await provider('bwrap', {}, env).confine(['true'], policy({ hiddenRoots: [hiddenRoot] }))).argv, ['--tmpfs', hiddenRoot])
  assert.ok(!hidDenied.includes(odd), 'a denied node under a hidden root is not bound back')
  assert.ok(!exact.includes(join(hiddenRoot, 'other')), 'its siblings stay hidden')

  // a writable root over a denied node cannot be rebuilt without losing its writes: the provider says so instead of running exposed
  const writable = await provider('bwrap', {}, env).confine(['true'], policy({ workspaceRoot: xdg }))
  assert.equal(writable.enforcement, 'partial')

  // two independent concurrent confine calls do not share state
  const [a, b] = await Promise.all([
    provider('bwrap', {}, env).confine(['true'], roPolicy()),
    provider('bwrap', { allowSockets: ['session-bus', 'gpg-agent', 'docker'] }, env).confine(['true'], roPolicy()),
  ])
  assert.ok(a.argv.includes(join(base, 'second')) && !b.argv.includes(join(base, 'second')) && !b.argv.includes('--tmpfs'.repeat(0) + join(base, 'second')))
})

test('i-34: absent sockets are harmless, invalid allowances are rejected and unsupported protected endpoints never claim full enforcement', async () => {
  const none = {
    PATH: join(short, 'no-such-bin'),
    XDG_RUNTIME_DIR: join(short, 'absent-run'),
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(short, 'absent-run', 'bus')}`,
    DOCKER_HOST: `unix://${join(short, 'absent.sock')}`,
  }
  const plain = await provider('bwrap', {}, none).confine(['true'], policy({}))
  assert.equal(plain.enforcement, 'full')
  assert.deepEqual(plain.argv, (await provider('bwrap').confine(['true'], policy({}))).argv, 'nothing absent adds a mount')
  assert.ok(!plain.argv.includes(join(short, 'absent-run')))

  for (const config of [
    { allowSockets: ['ssh-agent'] },
    { sessionBusAddress: 'not an address' },
    { sessionBusAddress: 'unix:path=relative/bus' },
    { sessionBusAddress: 'unix:path=/x%zz' },
    { gpgAgentSockets: ['relative'] },
    { dockerEndpoints: ['tcp://127.0.0.1:2375'] },
    { dockerEndpoints: ['/var/run/x'] },
    { discoveryTimeoutMs: 0 },
  ])
    assert.throws(() => provider('bwrap', config), /sandbox-local/, JSON.stringify(config))

  // an abstract D-Bus address that is bound cannot be hidden by a mount; one that is not bound is no exposure
  const name = `system-i34-${process.pid}`
  assert.equal((await provider('bwrap', {}, { ...none, DBUS_SESSION_BUS_ADDRESS: `unix:abstract=${name}` }).confine(['true'], policy({}))).enforcement, 'full')
  await listen(`\0${name}`)
  const abstract = { ...none, DBUS_SESSION_BUS_ADDRESS: `unix:abstract=${name}` }
  assert.equal((await provider('bwrap', {}, abstract).confine(['true'], policy({}))).enforcement, 'partial')
  assert.equal((await provider('bwrap', { allowSockets: ['session-bus'] }, abstract).confine(['true'], policy({}))).enforcement, 'full')

  // a runner that cannot mount reports partial when it has a socket to hide
  const real = await listen(join(short, 'landlock', 'bus'))
  const withBus = { ...none, DBUS_SESSION_BUS_ADDRESS: `unix:path=${real}` }
  assert.equal((await provider('landlock', {}, withBus).confine(['true'], policy({}))).enforcement, 'partial')
  assert.equal((await provider('landlock', { allowSockets: ['session-bus'] }, withBus).confine(['true'], policy({}))).enforcement, 'full')

  // a discovery command that makes no answer within the configured bound fails the call, it does not guess
  script('gpgconf', 'exec /bin/sleep 60')
  await assert.rejects(provider('bwrap', { discoveryTimeoutMs: 300 }, { PATH: join(short, 'bin') }).confine(['true'], policy({})), /discoveryTimeoutMs/)
  script('gpgconf', 'exit 2')
  assert.equal(
    (await provider('bwrap', {}, { PATH: join(short, 'bin') }).confine(['true'], policy({}))).enforcement,
    'full',
    'a gpgconf that fails names nothing',
  )
})
