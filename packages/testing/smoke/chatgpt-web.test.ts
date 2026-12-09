/**
 * The web Runtime (Site chatgpt) through the real Host and `system`, against the
 * local fake ChatGPT site of packages/runtime-web/tests/fake-chatgpt.ts: login by
 * cookie file, then a Work whose answer fills the output slot and is stored as
 * a conversation. No network and no account. A headed Chrome that cannot start fails it (packages/testing/support/headed.ts).
 */
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { repo, systemCli } from '../support/cli.ts'
import { CHROME, skipHeaded } from '../support/headed.ts'
import { findVnc } from '../../runtime-web/src/display.ts'

const skip = skipHeaded
const serve = join(repo, 'packages', 'runtime-web', 'tests', 'serve-fake-chatgpt.ts')
const cli = systemCli('system-web')
const { home } = cli
const system = (args: string[], input?: string) => cli.run(args, { input })
/** Logging in and rechecking are a human's: a pseudo-terminal, which merges stderr into stdout (ADR-0011). */
const human = (args: string[], env?: Record<string, string>) => cli.run(args, { terminal: true, env })
/** The fake sites run in their own processes: the CLI runner blocks this one while it waits. */
const servers: ChildProcess[] = []
/** The origin of the fake page the `web/chatgpt/latest` Account and the Site check use: the Chat menu of 2026-12-09, no Power control. */
let latest = ''
/** A fake site with these options; its origin. */
async function site(options: object): Promise<string> {
  const server = spawn(process.execPath, [serve, JSON.stringify(options)], { stdio: ['ignore', 'pipe', 'inherit'] })
  servers.push(server)
  return new Promise<string>((resolve) => server.stdout!.once('data', (d) => resolve(String(d).trim())))
}

before(async () => {
  if (skip) return
  const answer = '```result\ncontent of result\nsecond line\n```'
  const signedIn = await site({ answer })
  latest = await site({ answer })
  const signedOut = await site({ answer, signedIn: false })
  const erroring = await site({ answer, errorPages: 1000 })
  assert.equal(system(['init']).status, 0)
  // A second Site, listed in the row's `sites`: the shipped map again under another id, so the same fake page is its website.
  const second = join(home, 'chatgpt2.ui.yaml')
  copyFileSync(join(repo, 'packages', 'runtime-web', 'ui', 'chatgpt.ui.yaml'), second)
  writeFileSync(
    join(home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-web
  disabled: false
  config:
    maxConcurrentAttempts: 2
    sites: [${second}]
    accounts:
      - ref: web/chatgpt/1
        site: chatgpt
        capabilities: [research]
        url: ${signedIn}/
        executablePath: ${CHROME}
        timeouts: {load: 20, answer: 30, stable: 0.5}
      - ref: web/chatgpt/latest
        site: chatgpt
        capabilities: [research.latest]
        models: {economy: Latest, standard: Latest, frontier: Latest}
        url: ${latest}/
        executablePath: ${CHROME}
        timeouts: {load: 20, answer: 30, stable: 0.5}
      - ref: web/chatgpt/anon
        site: chatgpt
        capabilities: [web.search]
        url: ${signedOut}/
        executablePath: ${CHROME}
        timeouts: {load: 5, answer: 5, stable: 0.5}
      - ref: web/chatgpt/broken
        site: chatgpt
        capabilities: [research.broken]
        url: ${erroring}/
        executablePath: ${CHROME}
        timeouts: {load: 5, answer: 5, stable: 0.5}
      - ref: web/chatgpt2/default
        site: chatgpt2
        capabilities: [research.second-site]
        maxConcurrentAttempts: 3
        url: ${signedIn}/
        executablePath: ${CHROME}
        timeouts: {load: 20, answer: 30, stable: 0.5}
`,
  )
  await cli.start()
})

after(async () => {
  await cli.stop()
  for (const server of servers) server.kill('SIGTERM')
  rmSync(home, { recursive: true, force: true })
})

const cookies = (dir: string) => {
  const file = join(dir, 'cookies.json')
  writeFileSync(file, JSON.stringify([{ name: 'session', value: 'SECRET-COOKIE-VALUE', domain: '.chatgpt.com', path: '/', secure: true }]))
  return file
}

test('login imports a cookie file, reports the signed-in state and prints no cookie value', { skip, timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(home, 'cookies-'))
  const ran = human(['workers', 'login', 'web/chatgpt/1', '--cookies', cookies(dir)])
  assert.equal(ran.status, 0, ran.stderr + ran.stdout)
  assert.match(ran.stdout, /imported 1 cookie\(s\)/)
  assert.match(ran.stdout, /web\/chatgpt\/1: signed in/)
  assert.doesNotMatch(ran.stdout + ran.stderr, /SECRET-COOKIE-VALUE/)
  assert.ok(existsSync(join(dir, 'cookies.json')), "the operator's file is left alone")
})

test('login says so when the page still shows a sign-in wall', { skip, timeout: 120_000 }, () => {
  const walled = human(['workers', 'login', 'web/chatgpt/anon', '--cookies', cookies(mkdtempSync(join(home, 'cookies-')))])
  assert.equal(walled.status, 1)
  assert.match(walled.stdout, /not signed in: .*sign-in wall/)
})

test('a Work runs on the account: the answer fills the slot and the exchange is a conversation', { skip, timeout: 120_000 }, () => {
  const task = system(['task', 'new', '--text', 'Say something about the fake topic.']).stdout.trim().split('\n').at(-1)!
  const ran = system(['work', 'submit', '--capability', 'research', '--input', task])
  assert.equal(ran.status, 0, ran.stderr + ran.stdout)
  const record = JSON.parse(system(['work', 'show', ran.stdout.trim()]).stdout) as {
    state: { status: string; steps: { task: { outputs: { result: string } } } }
    events: { type: string; worker?: { ref: string } }[]
  }
  assert.equal(record.state.status, 'succeeded')
  assert.equal(record.events.find((e) => e.type === 'observed')?.worker?.ref, 'web/chatgpt/1')
  assert.equal(system(['artifact', 'cat', record.state.steps.task.outputs.result]).stdout, 'content of result\nsecond line')
  const workers = system(['workers'])
  assert.match(workers.stdout, /web\/chatgpt\/1\s+available/)
})

/** The command lines (a kernel ABI: /proc/<pid>/cmdline) of the Chrome browser processes whose profile is under `home`. */
function chromeCommandLines(): string[][] {
  const lines: string[][] = []
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      const argv = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
      if (argv.some((a) => a.startsWith('--user-data-dir=' + home)) && !argv.some((a) => a.startsWith('--type='))) lines.push(argv)
    } catch {
      // Gone since the listing.
    }
  }
  return lines
}

test('the Chrome of an attempt has OptimizationGuideModelExecution disabled next to each feature patchright disables', { skip, timeout: 120_000 }, async () => {
  const task = system(['task', 'new', '--text', 'Say something about the fake topic.']).stdout.trim().split('\n').at(-1)!
  // The attempt's Chrome ends with the attempt: read its command line while the Work runs, until the Work ends.
  const running = cli.runAsync(['work', 'submit', '--capability', 'research', '--input', task])
  let finished = false
  void running.done.then(() => (finished = true))
  let commands: string[][] = []
  while (commands.length === 0 && !finished) {
    commands = chromeCommandLines()
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const ran = await running.done
  assert.equal(ran.status, 0, ran.stderr + ran.stdout)
  assert.ok(commands.length > 0, "the Account's Chrome was seen running")
  // patchright's own list, read from the installed package: Chrome reads only the last --disable-features switch.
  const bundle = join(dirname(createRequire(join(repo, 'packages', 'runtime-web', 'package.json')).resolve('patchright-core')), 'lib', 'coreBundle.js')
  const own = /disabledFeatures = \[([^\]]*)\]/
    .exec(readFileSync(bundle, 'utf8'))![1]!
    .match(/"[A-Za-z]+"/g)!
    .map((f) => f.slice(1, -1))
  assert.ok(own.length > 3)
  for (const argv of commands) {
    const last = argv.filter((a) => a.startsWith('--disable-features=')).at(-1)!
    const features = last.slice('--disable-features='.length).split(',')
    for (const feature of ['OptimizationGuideModelExecution', ...own]) assert.ok(features.includes(feature), `${feature} in ${last}`)
  }
})

test('on the Chat menu with no Power control a Work runs on an Account whose `models` names Latest for each tier, and the Site check leaves the page in Chat mode', {
  skip,
  timeout: 120_000,
}, async () => {
  const task = system(['task', 'new', '--text', 'Say something on the new menu.']).stdout.trim().split('\n').at(-1)!
  const ran = system(['work', 'submit', '--capability', 'research.latest', '--input', task])
  assert.equal(ran.status, 0, ran.stderr + ran.stdout)
  const shown = system(['work', 'show', ran.stdout.trim()]).stdout
  const record = JSON.parse(shown) as {
    state: { status: string; steps: { task: { partial: { evidence: string } } } }
    events: { type: string; worker?: { ref: string } }[]
  }
  assert.equal(record.state.status, 'succeeded', shown)
  assert.equal(record.events.find((e) => e.type === 'observed')?.worker?.ref, 'web/chatgpt/latest')
  const evidence = JSON.parse(system(['artifact', 'cat', record.state.steps.task.partial.evidence]).stdout) as { modelSelected?: string }
  assert.equal(evidence.modelSelected, 'Latest')
  // The Site check on the same page: nothing drifted, and the Work-mode picker was not clicked.
  const checked = await new Promise<{ code: number | null; stdout: string }>((resolve) =>
    execFile(
      process.execPath,
      [
        join(repo, 'packages', 'runtime-web', 'src', 'site-check.ts'),
        '--map',
        join(repo, 'packages', 'runtime-web', 'ui', 'chatgpt.ui.yaml'),
        '--profile',
        mkdtempSync(join(home, 'check-')),
        '--url',
        `${latest}/`,
        '--chrome',
        CHROME,
        '--json',
      ],
      (error, stdout, stderr) => resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout: stdout || stderr }),
    ),
  )
  const report = JSON.parse(checked.stdout) as { drifted: string[] }
  assert.deepEqual([checked.code, report.drifted], [0, []], checked.stdout)
  assert.equal(await (await fetch(`${latest}/_/work-toggles`)).text(), '0')
})

test('a request the Site fails records the failure kind `site`, and `work report` counts it under the Outside cause `site`', { skip, timeout: 120_000 }, () => {
  const task = system(['task', 'new', '--text', 'Say something the Site cannot show.']).stdout.trim().split('\n').at(-1)!
  const ran = system(['work', 'submit', '--capability', 'research.broken', '--input', task])
  const id = ran.stdout.trim()
  assert.ok(id, ran.stderr)
  const record = JSON.parse(system(['work', 'show', id]).stdout) as {
    state: { status: string }
    events: { type: string; failure?: { kind: string } }[]
  }
  assert.equal(record.state.status, 'failed')
  assert.equal(record.events.find((e) => e.type === 'observed' && e.failure)?.failure?.kind, 'site')
  const report = JSON.parse(system(['work', 'report', id]).stdout) as {
    outsideFailures: number
    unrecordedFailures: number
    unknownFailures: number
    failures: { outside?: string }[]
  }
  assert.deepEqual(
    report.failures.map((f) => f.outside),
    ['site'],
  )
  assert.equal(report.outsideFailures, 1)
  assert.equal(report.unrecordedFailures + report.unknownFailures, 0)
})

test('the row settings reach a real Host: an Account on a Site listed in `sites`, with its own maxConcurrentAttempts, runs a Work', {
  skip,
  timeout: 120_000,
}, () => {
  assert.match(system(['workers']).stdout, /web\/chatgpt2\/default\s+available/)
  const task = system(['task', 'new', '--text', 'Say something about the second site.']).stdout.trim().split('\n').at(-1)!
  const ran = system(['work', 'submit', '--capability', 'research.second-site', '--input', task])
  assert.equal(ran.status, 0, ran.stderr + ran.stdout)
  const record = JSON.parse(system(['work', 'show', ran.stdout.trim()]).stdout) as {
    events: { type: string; worker?: { ref: string } }[]
    state: { status: string }
  }
  assert.equal(record.state.status, 'succeeded')
  assert.equal(record.events.find((e) => e.type === 'observed')?.worker?.ref, 'web/chatgpt2/default')
})

test('recheck passes on the signed-in account; on the walled one it fails and `system workers` shows the quarantine and what to do', {
  skip,
  timeout: 120_000,
}, () => {
  const passed = human(['workers', 'recheck', 'web/chatgpt/1'])
  assert.equal(passed.status, 0, passed.stderr + passed.stdout)
  assert.match(passed.stdout, /web\/chatgpt\/1: ready: .*nothing was sent/)
  const failed = human(['workers', 'recheck', 'web/chatgpt/anon'])
  assert.equal(failed.status, 1)
  assert.match(failed.stdout, /web\/chatgpt\/anon: not ready \(needs-sign-in\)/)
  assert.match(
    system(['workers']).stdout,
    /web\/chatgpt\/anon\s+unavailable .*- needs sign-in since \d\d:\d\d: run `system workers login web\/chatgpt\/anon --remote`, then `system workers recheck web\/chatgpt\/anon`/,
  )
  assert.match(system(['workers']).stdout, /web\/chatgpt\/1\s+available/)
})

// The remote login needs a VNC server (x11vnc or x0vncserver) as well.
const skipRemote = skip || (findVnc() ? false : 'neither x11vnc nor x0vncserver is on PATH (docs/operations/accounts-and-workers.md, "The web account")')
test('login --remote prints the tunnel and the address, serves noVNC behind the token, and Save reports the state', {
  skip: skipRemote,
  timeout: 120_000,
}, async () => {
  const running = cli.runAsync(['workers', 'login', 'web/chatgpt/1', '--remote'], { terminal: true })
  try {
    let url: string | undefined
    for (const end = Date.now() + 60_000; !url && Date.now() < end; ) {
      url = /(http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{43}\/)/.exec(running.stdout())?.[1]
      if (!url) await new Promise((r) => setTimeout(r, 100))
    }
    assert.ok(url, running.stdout() + running.stderr())
    const port = /127\.0\.0\.1:(\d+)/.exec(url)![1]
    assert.match(running.stdout(), new RegExp(`ssh -L ${port}:127\\.0\\.0\\.1:${port} \\S+@\\S+`))
    assert.equal((await fetch(url.replace(/[A-Za-z0-9_-]{43}/, 'wrong'))).status, 404)
    assert.equal((await fetch(url)).status, 200)
    assert.equal((await fetch(`${url}save`, { method: 'POST', headers: { origin: new URL(url).origin } })).status, 200)
    const ended = await running.done
    assert.equal(ended.status, 0, ended.stderr + ended.stdout)
    assert.match(ended.stdout, /web\/chatgpt\/1: signed in/)
  } finally {
    running.child.kill('SIGKILL')
  }
})
