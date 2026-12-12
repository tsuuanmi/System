/** sbxpre-3: the Attempt's own `system` and the release it may read are the release the Host runs, never what `current` names at that moment. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { attemptSandbox, hostRelease, liesIn, type SandboxHost, type Workspace } from '../src/index.ts'

const root = mkdtempSync(join(tmpdir(), 'system-release-'))
after(() => rmSync(root, { recursive: true, force: true }))
const file = (path: string, text = 'x', mode?: number) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, mode ? { mode } : undefined)
}

/** An install with releases r1 (`'` in its name) and r2; `current` names r2; the Host runs from r1. */
function fixture(name: string) {
  const dir = join(root, name),
    home = join(dir, 'home'),
    install = join(home, '.system')
  const releases = ["it's-r1", 'r2'].map((r) => join(install, 'releases', r))
  for (const r of releases) {
    file(join(r, 'packages', 'cli', 'package.json'), JSON.stringify({ bin: { system: './lib/bin.js' } }))
    file(join(r, 'packages', 'cli', 'lib', 'bin.js'), '')
  }
  file(join(install, 'bin', 'system'), '#!/bin/sh\n', 0o755)
  symlinkSync(releases[1]!, join(install, 'current'))
  const ws = { root: join(dir, 'a'), work: join(dir, 'a', 'work'), home: join(dir, 'a', 'home') } as Workspace
  mkdirSync(ws.home, { recursive: true })
  const PATH = `${join(install, 'bin')}:/usr/bin`
  const module = join(releases[0]!, 'packages', 'cli', 'lib', 'bin.js')
  const host: SandboxHost = { home: () => home, gitCommonDir: () => undefined, gitHelpers: () => [], release: (p) => hostRelease(p, module) }
  return { home, install, releases, ws, PATH, module, host }
}

const withInstall = (install: string, body: () => void) => {
  const saved = process.env.SYSTEM_INSTALL
  process.env.SYSTEM_INSTALL = install
  try {
    body()
  } finally {
    if (saved === undefined) delete process.env.SYSTEM_INSTALL
    else process.env.SYSTEM_INSTALL = saved
  }
}

test('with no install on PATH the variables are unchanged and no root is added', () => {
  const f = fixture('none')
  withInstall(f.install, () => {
    const env = { PATH: '/usr/bin' }
    assert.equal(f.host.release(env.PATH), undefined)
    const sandbox = attemptSandbox(f.ws, { state: join(f.home, '.dsh', 'system'), command: '/bin/sh', env, writesRepository: true }, f.host)
    assert.deepEqual(sandbox.env, env)
    const policy = sandbox.policy
    assert.ok(!policy.readOnlyRoots.some((r) => r.startsWith(f.install)))
  })
})

test('a Host that runs from outside the install writes no script and mounts nothing, an install on PATH notwithstanding', () => {
  const f = fixture('checkout')
  withInstall(f.install, () => {
    assert.equal(hostRelease(f.PATH, import.meta.filename), undefined)
    const host: SandboxHost = { ...f.host, release: (p) => hostRelease(p, import.meta.filename) }
    const env = { PATH: f.PATH }
    const sandbox = attemptSandbox(f.ws, { state: join(f.home, '.dsh', 'system'), command: '/bin/sh', env, writesRepository: true }, host)
    assert.deepEqual(sandbox.env, env)
    assert.ok(!existsSync(join(f.ws.home, '.system-bin')), 'no script')
    assert.ok(!sandbox.policy.readOnlyRoots.some((r) => r.startsWith(join(f.install, 'releases'))), 'no release is mounted')
  })
})

test('a module at `releases/<commit>/packages/attempt/lib/sandbox.js` is in that release', () => {
  const f = fixture('lib')
  withInstall(f.install, () => {
    const module = join(f.releases[0]!, 'packages', 'attempt', 'lib', 'sandbox.js')
    file(module, '')
    const found = hostRelease(f.PATH, module)
    assert.equal(found?.release, f.releases[0])
    assert.equal(found?.entry, join(f.releases[0]!, 'packages', 'cli', 'lib', 'bin.js'))
  })
})

test('the script and the read-only root name the release the Host runs when `current` names another', () => {
  const f = fixture('moved')
  withInstall(f.install, () => {
    const release = f.host.release(f.PATH)
    assert.equal(release?.release, f.releases[0])
    const { policy } = attemptSandbox(
      f.ws,
      { state: join(f.home, '.dsh', 'system'), command: '/bin/sh', env: { PATH: f.PATH }, writesRepository: true },
      f.host,
    )
    const script = readFileSync(join(f.ws.home, '.system-bin', 'system'), 'utf8')
    assert.ok(policy.readOnlyRoots.includes(f.releases[0]!), 'the Host release is the read-only root')
    assert.ok(!policy.readOnlyRoots.includes(f.releases[1]!))
    assert.ok(script.includes(join(f.releases[0]!, 'packages', 'cli', 'lib', 'bin.js').replaceAll("'", "'\\''")), script)
    // the whole path, not the bare name: the random suffix of the temp directory can itself hold "r2" (failed on CI, 2026-12-12)
    assert.ok(!script.includes(f.releases[1]!))
    assert.ok(script.includes(`exec '${process.execPath}'`), "the Host's own Node, not the first `node` on PATH")
  })
})

test("a `'` in the release's path is quoted in the script", () => {
  const f = fixture('quote')
  withInstall(f.install, () => {
    attemptSandbox(f.ws, { state: join(f.home, '.dsh', 'system'), command: '/bin/sh', env: { PATH: f.PATH }, writesRepository: true }, f.host)
    const script = readFileSync(join(f.ws.home, '.system-bin', 'system'), 'utf8')
    assert.match(script, /it'\\''s-r1/)
  })
})

test("a home that encloses the directory of the Host's Node mounts that directory read-only, with the release", () => {
  const f = fixture('node-dir')
  const nodeDir = dirname(realpathSync(process.execPath))
  const host: SandboxHost = { ...f.host, home: () => dirname(nodeDir) }
  withInstall(f.install, () => {
    const { policy } = attemptSandbox(f.ws, { state: join(f.home, '.dsh', 'system'), command: '/bin/sh', env: { PATH: f.PATH }, writesRepository: true }, host)
    assert.ok(policy.readOnlyRoots.includes(nodeDir), `${nodeDir} in ${policy.readOnlyRoots}`)
  })
})

test('liesIn compares whole path components (Item sbxenv-6)', () => {
  assert.equal(liesIn('/a/b', '/a/b'), true)
  assert.equal(liesIn('/a/b', '/a/b/c'), true)
  assert.equal(liesIn('/a/b', '/a/b/..cred'), true)
  assert.equal(liesIn('/a/b', '/a/b/..data/inner'), true)
  assert.equal(liesIn('/a/b', '/a/b/..'), false)
  assert.equal(liesIn('/a/b', '/a/bc'), false)
  assert.equal(liesIn('/a/b', '/a'), false)
})

test('a release or PATH entry whose directory name starts with .. is still recognized as inside its parent (Item sbxenv-6)', () => {
  const f = fixture('dotdot-name')
  const dotRelease = join(f.install, 'releases', '..r1')
  file(join(dotRelease, 'packages', 'cli', 'package.json'), JSON.stringify({ bin: { system: './lib/bin.js' } }))
  file(join(dotRelease, 'packages', 'cli', 'lib', 'bin.js'), '')
  const dotBin = join(f.home, '..bin')
  file(join(dotBin, 'tool'), '#!/bin/sh\n', 0o755)
  const state = join(f.home, '.dsh', 'system')
  const dotCred = join(state, '..cred')
  file(dotCred, 'secret')
  symlinkSync(dotCred, join(f.ws.home, 'cred'))
  withInstall(f.install, () => {
    const module = join(dotRelease, 'packages', 'attempt', 'lib', 'sandbox.js')
    file(module, '')
    const found = hostRelease(f.PATH, module)
    assert.equal(found?.release, dotRelease)
    const { policy } = attemptSandbox(
      f.ws,
      { state, command: '/bin/sh', env: { PATH: `${dotBin}:${f.PATH}` }, writesRepository: true },
      { ...f.host, release: (p) => hostRelease(p, module) },
    )
    assert.ok(policy.readOnlyRoots.includes(dotBin), `${dotBin} in ${policy.readOnlyRoots}`)
    assert.ok(policy.writableFiles.includes(dotCred), `${dotCred} in ${policy.writableFiles}`)
  })
})

test('a link in the attempt home to exactly the passwd home or the state root is in no mount list (Item sbxenv-7)', () => {
  const f = fixture('exact-link')
  const state = join(root, 'elsewhere-state')
  mkdirSync(state, { recursive: true })
  symlinkSync(f.home, join(f.ws.home, 'to-home'))
  symlinkSync(state, join(f.ws.home, 'to-state'))
  withInstall(f.install, () => {
    const { policy } = attemptSandbox(f.ws, { state, command: '/bin/sh', env: { PATH: '/usr/bin' }, writesRepository: true }, f.host)
    const mounts = [...policy.readOnlyRoots, ...policy.additionalWritableRoots, ...policy.writableFiles]
    assert.ok(!mounts.includes(f.home), `${f.home} should not be mounted`)
    assert.ok(!mounts.includes(state), `${state} should not be mounted`)
  })
})

test('a git installed under the home binds its exec-path and its templates read-only, and nothing wider (sbxgit-1)', () => {
  const f = fixture('git')
  const exec = join(f.home, '.local', 'libexec', 'git-core'),
    templates = join(f.home, '.local', 'share', 'git-core', 'templates')
  mkdirSync(exec, { recursive: true })
  mkdirSync(templates, { recursive: true })
  const input = { state: join(f.home, '.dsh', 'system'), command: '/bin/sh', env: { PATH: '/usr/bin' }, writesRepository: true }
  const base = attemptSandbox(f.ws, input, f.host).policy.readOnlyRoots
  assert.ok(!base.includes(exec) && !base.includes(templates))
  const asked: (string | undefined)[] = []
  const host: SandboxHost = {
    ...f.host,
    gitHelpers: (path) => {
      asked.push(path)
      return [exec, templates]
    },
  }
  const roots = attemptSandbox(f.ws, input, host).policy.readOnlyRoots
  assert.deepEqual(asked, ['/usr/bin'])
  assert.ok(roots.includes(exec) && roots.includes(templates))
  assert.ok(!roots.includes(join(f.home, '.local', 'share')) && !roots.includes(join(f.home, '.local')))
  const system = attemptSandbox(f.ws, input, { ...f.host, gitHelpers: () => ['/usr/lib/git-core', '/usr/share/git-core/templates'] }).policy.readOnlyRoots
  assert.ok(!system.includes('/usr/lib/git-core') && !system.includes('/usr/share/git-core/templates'))
})
