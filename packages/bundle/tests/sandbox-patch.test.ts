/**
 * The local patch of `@deepseek-ai/dsh-sandbox-local` (patches/README.md): a policy may also name `hiddenRoots` (`--tmpfs`),
 * `readOnlyRoots` (`--ro-bind`) and `writableFiles` (`--bind` of a file), mounted in that order around the writable roots.
 * `confine()` is the package's own call; the unpatched package ignores the fields, so these fail on it.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
function provider(runner: 'bwrap' | 'landlock'): Provider {
  const p = new LocalSandboxProvider(new Context(), { runnerCommand: [], runnerFailureSignatures: [], probeTimeoutMs: 5000 })
  Object.assign(p.internals, { probeBwrap: () => runner === 'bwrap', probeLandlock: () => (runner === 'landlock' ? 'full' : 'unusable') })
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
