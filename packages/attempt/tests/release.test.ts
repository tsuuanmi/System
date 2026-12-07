/** sbxpre-3: the Attempt's own `system` and the release it may read are the release the Host runs, never what `current` names at that moment. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { attemptEnv, attemptPolicy, hostRelease, type SandboxHost, type Workspace } from '../src/index.ts'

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
  const host: SandboxHost = { home: () => home, gitCommonDir: () => undefined, release: (p) => hostRelease(p, module) }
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
    assert.deepEqual(attemptEnv(f.ws, env, f.host.release(env.PATH)), env)
    const policy = attemptPolicy(f.ws, { state: join(f.home, '.dsh', 'system'), command: '/bin/sh', env }, f.host)
    assert.ok(!policy.readOnlyRoots.some((r) => r.startsWith(f.install)))
  })
})

test('a Host that runs from outside the install writes no script and mounts nothing, an install on PATH notwithstanding', () => {
  const f = fixture('checkout')
  withInstall(f.install, () => {
    assert.equal(hostRelease(f.PATH, import.meta.filename), undefined)
  })
})

test('the script and the read-only root name the release the Host runs when `current` names another', () => {
  const f = fixture('moved')
  withInstall(f.install, () => {
    const release = f.host.release(f.PATH)
    assert.equal(release?.release, f.releases[0])
    const env = attemptEnv(f.ws, { PATH: f.PATH }, release)
    const script = readFileSync(join(f.ws.home, '.system-bin', 'system'), 'utf8')
    const policy = attemptPolicy(f.ws, { state: join(f.home, '.dsh', 'system'), command: '/bin/sh', env, ...(release ? { release } : {}) }, f.host)
    assert.ok(policy.readOnlyRoots.includes(f.releases[0]!), 'the Host release is the read-only root')
    assert.ok(!policy.readOnlyRoots.includes(f.releases[1]!))
    assert.ok(script.includes(join(f.releases[0]!, 'packages', 'cli', 'lib', 'bin.js').replaceAll("'", "'\\''")), script)
    assert.ok(!script.includes('r2'))
  })
})

test("a `'` in the release's path is quoted in the script", () => {
  const f = fixture('quote')
  withInstall(f.install, () => {
    attemptEnv(f.ws, { PATH: f.PATH }, f.host.release(f.PATH))
    const script = readFileSync(join(f.ws.home, '.system-bin', 'system'), 'utf8')
    assert.match(script, /it'\\''s-r1/)
  })
})
