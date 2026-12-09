/**
 * The Site checker (src/site-check.ts) on the fake ChatGPT page, through a real headed Chrome on a private Xvfb: a
 * shipped map holds and nothing is sent; a map whose Send no longer matches is reported, by the CLI, with a snapshot
 * and exit 1; a signed-out page checks nothing but its sign-in; a map that does not load exits 2 with no browser.
 * Belongs to `test:web`.
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { parse, stringify } from 'yaml'
import { webDefaults, type WebConfig } from '../src/config.ts'
import { BrowserSession } from '../src/session.ts'
import { main, siteCheck, type SiteCheckReport } from '../src/site-check.ts'
import { CHROME, skipHeaded } from '../../testing/support/headed.ts'
import { realSubprocess } from '../../testing/support/process.ts'
import { CHATGPT, POWER_CHATGPT, POWER_MAP, POWER_SOURCE } from './chatgpt-site.ts'
import { FakeChatGpt, type FakeOptions } from './fake-chatgpt.ts'

const root = mkdtempSync(join(tmpdir(), 'system-site-check-'))
const fakes: FakeChatGpt[] = []
after(async () => {
  await Promise.all(fakes.map((fake) => fake.stop()))
  rmSync(root, { recursive: true, force: true })
})
let count = 0
const profile = () => join(root, `profile-${count++}`)

async function fakeSite(options: FakeOptions = {}): Promise<FakeChatGpt> {
  const fake = new FakeChatGpt({ thinkMs: 50, codeWidget: true, ...options })
  await fake.start()
  fakes.push(fake)
  return fake
}

/** The checker's own CLI, as a process: its exit code and what it printed. */
function cli(args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [join(import.meta.dirname, '..', 'src', 'site-check.ts'), ...args],
      { env: { ...process.env, ...env } },
      (error, stdout, stderr) => {
        resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr })
      },
    )
  })
}

test('the shipped map holds on the fake ChatGPT: nothing drifted, the models listed, and nothing was sent', { skip: skipHeaded }, async () => {
  const fake = await fakeSite()
  const web: WebConfig = { ...webDefaults(profile(), CHATGPT.map), url: `${fake.origin}/`, executablePath: CHROME }
  const session = new BrowserSession({ web, subprocess: realSubprocess() })
  const report = await siteCheck({ site: CHATGPT, web, session })
  assert.equal(report.schema, 'site-check@1')
  assert.equal(report.site, 'chatgpt')
  assert.equal(report.uiRevision, CHATGPT.map.uiRevision)
  assert.equal(report.mapHash, CHATGPT.map.hash)
  assert.equal(report.auth, 'signed-in')
  assert.deepEqual(report.drifted, [])
  assert.equal(report.snapshot, undefined)
  assert.deepEqual(report.models, ['Latest', 'GPT-6', 'GPT-5.6 Sol', 'GPT-5.5'])
  // The Chat menu of 2026-12-09 has no Power control, and nothing in the map clicks the picker of Work mode.
  assert.equal(report.powerLevels, null)
  assert.equal(fake.workToggles, 0, 'the checker clicked the Work-mode picker')
  const by = new Map(report.bindings.map((b) => [b.role, b]))
  // An empty composer shows Voice, not Send: Send cannot be checked without typing, and the Enter fallback is what resolves.
  assert.equal(by.get('composer.send')?.status, 'unchecked')
  assert.equal(by.get('composer.insert')?.status, 'ok')
  assert.equal(by.get('model.option')?.status, 'ok')
  assert.equal(by.get('answer.turn')?.status, 'unchecked')
  assert.equal(by.get('auth.loginPage')?.status, 'unchecked')
  assert.equal(fake.sent.length, 0, 'the checker sent a prompt')
})

test('a map that still binds Power (N-1) reads its levels from the older menu', { skip: skipHeaded }, async () => {
  const fake = await fakeSite({ powerMenu: true })
  const web: WebConfig = { ...webDefaults(profile(), POWER_MAP), url: `${fake.origin}/`, executablePath: CHROME }
  const report = await siteCheck({ site: POWER_CHATGPT, web, session: new BrowserSession({ web, subprocess: realSubprocess() }) })
  assert.deepEqual(report.drifted, [])
  assert.equal(report.powerLevels, 5)
  assert.deepEqual(report.models, ['Latest', 'GPT-6', 'GPT-5.6 Sol', 'GPT-5.5'])
})

test('a map whose model-list toggle matches nothing: the CLI names that role and what depends on it, with a snapshot, and exits 1', {
  skip: skipHeaded,
}, async () => {
  const fake = await fakeSite({ powerMenu: true })
  const map = structuredClone(POWER_SOURCE) as unknown as {
    elements: Record<string, { candidates: unknown[] }>
    settings: Record<string, number>
  }
  map.elements['model.view-toggle']!.candidates = [{ css: '#a-toggle-nobody-renders' }]
  // A short wait for what is not there: the test is about the report, not about how long a page may take.
  map.settings.resolveMs = 500
  const file = join(root, 'chatgpt.ui.yaml')
  writeFileSync(file, stringify(map))
  const ran = await cli(['--map', file, '--profile', profile(), '--url', `${fake.origin}/`, '--chrome', CHROME, '--json'])
  assert.equal(ran.code, 1, ran.stderr)
  const report = JSON.parse(ran.stdout) as SiteCheckReport
  assert.equal(report.auth, 'signed-in')
  // The action that shows the list, and the two roles that live in the list; the menu itself and the Power slider still hold.
  assert.deepEqual(report.drifted, ['model.showModels', 'model.option', 'model.selected'])
  assert.equal(report.bindings.find((b) => b.role === 'model.power')?.status, 'ok')
  assert.equal(report.bindings.find((b) => b.role === 'composer.input')?.status, 'ok')
  assert.equal(report.models, null)
  // The whole page, not the size a failure's evidence is cut to: the element that replaced the drifted one may be anywhere.
  assert.ok(report.snapshot && report.snapshot.dom.length > 0 && !report.snapshot.truncated)
  assert.equal(fake.sent.length, 0)
})

test('a signed-out page reports the sign-in state with a snapshot and checks nothing else', { skip: skipHeaded }, async () => {
  const fake = await fakeSite({ loggedOutHome: true })
  const web: WebConfig = { ...webDefaults(profile(), CHATGPT.map), url: `${fake.origin}/`, executablePath: CHROME }
  const report = await siteCheck({ site: CHATGPT, web, session: new BrowserSession({ web, subprocess: realSubprocess() }) })
  assert.equal(report.auth, 'signed-out')
  assert.equal(report.models, null)
  for (const b of report.bindings.filter((b) => !b.role.startsWith('auth.'))) {
    assert.equal(b.status, 'unchecked', b.role)
    assert.equal(b.reason, 'not signed in', b.role)
  }
  assert.equal(report.bindings.find((b) => b.role === 'auth.signedOut')?.reason, 'holds')
  // A page that is not the signed-in one comes with its structure: a map that misreads the sign-in state is repaired from it.
  assert.ok(report.snapshot && !report.snapshot.truncated)
})

test('a map that does not load exits 2 and starts no browser', async () => {
  const file = join(root, 'broken.ui.yaml')
  writeFileSync(file, 'schema: nothing-like-a-map\n')
  const ran = await cli(['--map', file, '--profile', profile()], { SYSTEM_NO_BROWSER: '1' })
  assert.equal(ran.code, 2)
  assert.ok(ran.stderr.length > 0)
  assert.equal(ran.stdout, '')
})

/** `main` in this process: its exit code and what it wrote. */
async function runMain(args: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = ''
  let err = ''
  const code = await main(args, { out: (t) => (out += t), err: (t) => (err += t) })
  return { code, out, err }
}

test('an action that changes the Account is reported: the checker exits 2 naming it, and the shipped map exits 0 leaving the page in Chat mode', {
  skip: skipHeaded,
}, async () => {
  // The shipped map: nothing changes, exit 0, the hidden picker of Work was never clicked.
  const calm = await fakeSite({ startOnWork: false })
  const shipped = join(root, 'shipped', 'chatgpt.ui.yaml')
  mkdirSync(join(root, 'shipped'))
  writeFileSync(shipped, readFileSync(new URL('../ui/chatgpt.ui.yaml', import.meta.url), 'utf8'))
  const fine = await runMain(['--map', shipped, '--profile', profile(), '--url', `${calm.origin}/`, '--chrome', CHROME])
  assert.equal(fine.code, 0, fine.err + fine.out)
  assert.equal(calm.workToggles, 0)

  // A map whose model.open clicks the hidden picker of Work: it leaves the Account in Work, and the check says which action did.
  const fake = await fakeSite({ startOnWork: false })
  const map = parse(readFileSync(new URL('../ui/chatgpt.ui.yaml', import.meta.url), 'utf8')) as {
    elements: Record<string, { candidates: unknown[] }>
    actions: Record<string, { do: string; target: string; verify?: unknown; sideEffect?: string; timeouts?: Record<string, number> }>
    settings: Record<string, number>
  }
  map.elements['work.picker'] = { candidates: [{ css: '#work-toggle' }] }
  map.actions['model.open'] = {
    do: 'click',
    target: 'work.picker',
    verify: { visible: 'work.picker' },
    sideEffect: 'reversible',
    timeouts: { resolveMs: 3000, verifyMs: 500 },
  }
  map.settings.resolveMs = 500
  const file = join(root, 'changing', 'chatgpt.ui.yaml')
  mkdirSync(join(root, 'changing'))
  writeFileSync(file, stringify(map))
  const ran = await runMain(['--map', file, '--profile', profile(), '--url', `${fake.origin}/`, '--chrome', CHROME])
  assert.equal(ran.code, 2, ran.out + ran.err)
  assert.match(ran.err, /model\.open/)
  assert.equal(fake.workToggles, 1)
})
