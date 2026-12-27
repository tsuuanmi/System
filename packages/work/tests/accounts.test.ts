/** `account.list`: which login each Account holds, and what the operator should be warned of; and what the Host learns of a sign-in, as `status` tells it. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { status } from '../../host/src/status.ts'
import { listAccounts, type Said } from '../src/accounts.ts'
import type { Worker, WorkerResult } from '../src/ports.ts'
import { behave, ctx, finished, home, report, start, submit, until, work } from './support/work-host.ts'

const worker = (ref: string, email?: string, said?: Said | Error, over: Partial<Worker> = {}): Worker => ({
  ref, runtime: ref.split('/')[0]!, capabilities: [], run: () => Promise.reject(new Error('listing Accounts runs no Attempt')),
  account: { ...(email === undefined ? {} : { email }), ...(said === undefined ? {} : { ask: async () => { if (said instanceof Error) throw said; return said } }) },
  ...over,
})
const list = async (...workers: Worker[]) => listAccounts(workers, async ({ account }) => await account?.ask?.(new AbortController().signal).catch(() => undefined) ?? {})
const warnings = async (...workers: Worker[]) => Object.fromEntries((await list(...workers)).map(account => [account.ref, account.warnings]))

test('an Account shows its provider, the declared email, the one the website reports and whether it is signed in', async () => {
  const { account: _, ...cli } = worker('codex/1')
  assert.deepEqual(await list(
    cli,
    worker('gemini-website/1', 'a@example.org', { email: 'A@example.org' }),
    worker('muse-website/1', 'm@example.org'),
    worker('chatgpt-website/1', undefined, new Error('no network')),
  ), [
    { ref: 'gemini-website/1', provider: 'gemini-website', state: 'signed-in', email: 'a@example.org', reportedEmail: 'A@example.org', warnings: [] },
    { ref: 'muse-website/1', provider: 'muse-website', state: 'unknown', email: 'm@example.org', warnings: [] },
    { ref: 'chatgpt-website/1', provider: 'chatgpt-website', state: 'unknown', warnings: [] },
  ])
})

test('two Accounts of one provider on the same login are both warned of; the same email at two providers is not', async () => {
  const same = (ref: string) => [`the same login as ${ref}: both spend one quota`]
  // What the website reports counts over what was declared, whatever its case.
  assert.deepEqual(await warnings(worker('g/1', undefined, { email: 'a@example.org' }), worker('g/2', undefined, { email: 'A@example.org' }), worker('c/1', undefined, { email: 'a@example.org' })),
    { 'g/1': same('g/2'), 'g/2': same('g/1'), 'c/1': [] })
  // A masked email matches the whole one.
  assert.deepEqual(await warnings(worker('d/1', undefined, { email: 'ab****yz@example.org' }), worker('d/2', 'abcdwxyz@example.org'), worker('d/3', 'abcdwxyq@example.org')),
    { 'd/1': same('d/2'), 'd/2': same('d/1'), 'd/3': [] })
  // One credential is one login, even when no email is known.
  assert.deepEqual(await warnings(worker('m/1', undefined, undefined, { login: 'COOKIES' }), worker('m/2', undefined, undefined, { login: 'COOKIES' })),
    { 'm/1': same('m/2'), 'm/2': same('m/1') })
})

test('an Account signed in as another email than declared, or signed out, says which email to use', async () => {
  assert.deepEqual(await warnings(worker('g/1', 'a@example.org', { email: 'b@example.org' }), worker('g/2', 'c@example.org', { signedOut: true }), worker('g/3', undefined, { signedOut: true })), {
    'g/1': ['signed in as b@example.org, declared as a@example.org: sign in as a@example.org, or correct the declared email'],
    'g/2': ['signed out: sign in again as c@example.org'],
    'g/3': ['signed out, and no email is declared: sign in with an email no other g Account uses (b@example.org, c@example.org)'],
  })
})

/** A Host on a clock that the test moves, before its rows are mounted; `minutes` also lets the Host look at the logins. */
async function clocked(t: TestContext) {
  await ctx.fiber.dispose()
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() })
  const restart = async (...workers: Worker[]) => {
    await ctx.fiber.dispose()
    await start(4, [], false, undefined, 'idle/1', ['other'], false)
    for (const worker of workers) work.registerWorker(worker)
  }
  t.after(async () => { await ctx.fiber.dispose(); t.mock.timers.reset(); await start() })
  await start(4, [], false, undefined, 'idle/1', ['other'], false)
  const succeed = behave.worker
  const settled = () => new Promise<void>((done) => setTimeout(done, 50))
  const minutes = async (count: number) => { t.mock.timers.tick(count * 60_000); await settled() }
  const seen = async (ref: string) => {
    const answer = await status({ home, root: home, readiness: { ready: true, rows: [] }, sandbox: {}, settings: { pendingRestart: [] }, schedules: [], work }, 24)
    assert.doesNotMatch(JSON.stringify(answer), /@example|login of|[0-9a-f]{32}/, 'no email, login or digest')
    const { account: _, ...one } = answer.accounts.items.find(({ account }) => account === ref)!
    return { ...one, named: answer.operator.signedOut.items.find(({ account }) => account === ref)?.since }
  }
  /** One Work that the only Account offering the step answers with `result`, `lasts` milliseconds after it began. */
  const step = async (result?: Partial<WorkerResult>, lasts = 1000) => {
    behave.worker = async (request) => { t.mock.timers.tick(lasts); return result ? { status: 'failed', reason: 'as told', ...result } : succeed(request, '') }
    await finished((await submit()).work)
    return new Date().toISOString()
  }
  /** A test that fails while an Attempt is open still ends. */
  const stopped = (signal: AbortSignal) => new Promise<WorkerResult>((done) => signal.addEventListener('abort', () => done({ status: 'cancelled' })))
  const account = (ref: string, more: Partial<Worker>): Worker => ({ ref, runtime: 'fake', login: ref, capabilities: ['develop.implement'], run: (request) => Promise.race([behave.worker(request, ref), stopped(request.signal)]).then((result) => ({ ...result, report })), ...more })
  /** Takes each step that no other Account can, so that no Work waits for one that rests. */
  const spare = account('spare/1', { capabilities: [], standby: ['develop.implement'], run: (request) => succeed(request, '').then((result) => ({ ...result, report })) })
  return { restart, settled, minutes, seen, step, account, spare, succeed }
}
const refusal = { reason: 'HTTP 401', unavailable: 'signed-out' } as const

test('another login than the refused one ends the refusal in `status`, also after a restart, and one that is refused too is named with its own time', { timeout: 300_000 }, async (t) => {
  const { restart, minutes, seen, step, account } = await clocked(t)
  let login = 'the first login of cli/1'
  const cli = account('cli/1', { secrets: async () => (login === '' ? [] : [login]), machine: 'studio' })
  /** What the CLI stores as its login while it runs. */
  let renewed: string | undefined
  const { run } = cli
  cli.run = (...given) => { login = renewed ?? login; return run(...given) }
  work.registerWorker(cli)
  work.rowsMounted()
  assert.deepEqual(await seen('cli/1'), { state: 'blind', used: {}, cannotAskQuota: true, machine: 'studio', named: undefined }, 'nothing is known of its sign-in')
  const first = await step(refusal)
  const out = await seen('cli/1')
  assert.deepEqual([out.signIn, out.named, out.state, out.restReason], [{ state: 'signed-out', at: first }, first, 'signed-out', 'HTTP 401'])
  // Its rest ends, and the login stays the refused one, or cannot be read.
  await minutes(11)
  login = ''
  await minutes(1)
  const same = await seen('cli/1')
  assert.deepEqual([same.named, same.state, same.restReason], [first, 'blind', undefined])
  login = 'the second login of cli/1'
  await minutes(1)
  const replaced = { state: 'replaced', at: new Date().toISOString() }
  assert.deepEqual([(await seen('cli/1')).signIn, (await seen('cli/1')).named], [replaced, undefined])
  await step({ reason: 'the time limit' })
  assert.deepEqual((await seen('cli/1')).signIn, replaced, 'a failure of another kind changes nothing')
  const second = await step(refusal)
  assert.deepEqual([(await seen('cli/1')).signIn, (await seen('cli/1')).named], [{ state: 'signed-out', at: second }, second])
  // The step tries the third login before the Host has looked for one.
  await minutes(21)
  login = 'the third login of cli/1'
  const third = await step(refusal)
  assert.equal((await seen('cli/1')).named, third)
  // A restart forgets the logins that were found: the records alone say since when, and the login held first is taken for the refused one.
  await restart(cli)
  work.rowsMounted()
  await minutes(1)
  assert.deepEqual([(await seen('cli/1')).signIn, (await seen('cli/1')).named], [{ state: 'signed-out', at: third }, first])
  login = 'the fourth login of cli/1'
  await minutes(1)
  assert.deepEqual([(await seen('cli/1')).signIn?.state, (await seen('cli/1')).named], ['replaced', undefined])
  const worked = await step()
  const { signIn, lastSuccessAt, failures } = await seen('cli/1')
  assert.deepEqual([signIn, lastSuccessAt, failures], [{ state: 'signed-in', at: worked }, worked, undefined])
  // The CLI renews its login in the Attempt that finds the Account blocked: the login held then is the refused one.
  renewed = 'the fifth login of cli/1'
  const shut = await step({ ...refusal, blocked: true })
  renewed = undefined
  await minutes(1)
  const blocked = await seen('cli/1')
  assert.deepEqual([blocked.signIn, blocked.named, blocked.state], [{ state: 'signed-out', at: shut }, shut, 'signed-out'])
  login = 'the sixth login of cli/1'
  await minutes(1)
  assert.deepEqual([(await seen('cli/1')).signIn?.state, (await seen('cli/1')).named], ['replaced', undefined])
  // The CLI removes its login in the Attempt that finds the Account blocked: the login held later is another one, also after a restart.
  await minutes(21)
  renewed = ''
  const gone = await step({ ...refusal, blocked: true })
  renewed = undefined
  await minutes(5)
  login = 'the sixth login of cli/1'
  await minutes(1)
  assert.equal((await seen('cli/1')).named, gone, 'the login that the Attempt began with is no other')
  login = ''
  await minutes(1)
  login = 'the seventh login of cli/1'
  await minutes(1)
  assert.deepEqual([(await seen('cli/1')).signIn?.state, (await seen('cli/1')).named], ['replaced', undefined])
  login = ''
  await restart(cli)
  work.rowsMounted()
  await minutes(1)
  assert.equal((await seen('cli/1')).signIn?.state, 'signed-out')
  login = 'the eighth login of cli/1'
  await minutes(1)
  assert.deepEqual([(await seen('cli/1')).signIn?.state, (await seen('cli/1')).named], ['replaced', undefined])
})

test('the Host asks each website once after its start and once for each login that was replaced, waits for none of them, and keeps what it said', { timeout: 300_000 }, async (t) => {
  const { restart, minutes, settled, seen, step, account } = await clocked(t)
  let [login, asked] = ['the first login of site/1', 0]
  /** What the store of the credentials waits for before it gives the login that it read. */
  let slow: Promise<void> | undefined
  const endsAt = '2099-01-01T00:00:00.000Z'
  let answer: Promise<Said> = new Promise(() => {})
  const never = answer
  const site = account('site/1', { secrets: async () => { const read = login; await slow; return [read] }, account: { ask: () => { asked++; return answer } } })
  const remove = work.registerWorker(site)
  let silent = 0
  let other = 'the first login of site/2'
  work.registerWorker(account('site/2', { capabilities: [], secrets: async () => [other], account: { ask: async () => { silent++; return {} } } }))
  await minutes(1)
  assert.equal(asked, 0, 'a boot that does not serve asks nobody')
  work.rowsMounted()
  const refused = await step(refusal)
  assert.deepEqual([asked, (await seen('site/1')).named], [1, refused], 'a step does not wait for the website')

  // The case that the operator saw: `account.list` says signed-in, and later Attempts fail for other causes.
  await minutes(60)
  answer = Promise.resolve({ email: 'one@example.org', endsAt })
  assert.equal((await work.accounts())[0]!.state, 'signed-in')
  const signIn = { state: 'signed-in', at: new Date().toISOString(), endsAt }
  await step({ reason: 'the time limit' })
  assert.deepEqual([(await seen('site/1')).signIn, (await seen('site/1')).named], [signIn, undefined])
  // A website that does not answer changes nothing.
  for (const silent of [{}, new Error('no network')]) {
    answer = silent instanceof Error ? Promise.reject(silent) : Promise.resolve(silent)
    await work.accounts()
    assert.deepEqual((await seen('site/1')).signIn, signIn)
  }
  await minutes(5)
  assert.deepEqual([asked, silent], [4, 4], 'the same login is not asked about again')
  other = 'the second login of site/2'
  await minutes(5)
  assert.deepEqual([silent, (await seen('site/2')).signIn], [5, undefined])
  signIn.at = await step()
  assert.deepEqual((await seen('site/1')).signIn, signIn, 'an Attempt that succeeds says nothing of the end')

  // Another login: what was known of the end of the last one is not said of it, and its website is asked once.
  answer = never
  login = 'the second login of site/1'
  await minutes(1)
  await minutes(5)
  assert.deepEqual([asked, (await seen('site/1')).signIn], [5, { state: 'signed-in', at: signIn.at }])
  answer = Promise.resolve({ signedOut: true })
  login = 'the third login of site/1'
  await minutes(1)
  const since = new Date().toISOString()
  assert.deepEqual([asked, (await seen('site/1')).named], [6, since])
  await minutes(5)
  await work.accounts()
  assert.deepEqual([(await seen('site/1')).signIn, (await seen('site/1')).named], [{ state: 'signed-out', at: new Date().toISOString() }, since])
  const soon = new Date(Date.now() + 30 * 60_000).toISOString()
  answer = Promise.resolve({ email: 'one@example.org', endsAt: soon })
  login = 'the fourth login of site/1'
  await minutes(1)
  await settled()
  assert.deepEqual([asked, (await seen('site/1')).signIn], [8, { state: 'signed-in', at: new Date().toISOString(), endsAt: soon }])
  assert.deepEqual([{ state: 'signed-in', at: await step(undefined, 31 * 60_000), endsAt: soon }, Date.now() > Date.parse(soon)], [(await seen('site/1')).signIn, true], 'an Attempt that began before that end shows no later one')
  assert.deepEqual([{ state: 'signed-in', at: await step() }, asked], [(await seen('site/1')).signIn, 8], 'a login that works after that end has a later one')

  // While the Host reads the login, `account.list` is told that this same login is refused: what is newer stands.
  const { promise, resolve } = Promise.withResolvers<void>()
  slow = promise
  login = 'the fifth login of site/1'
  await minutes(1)
  slow = undefined
  answer = Promise.resolve({ signedOut: true })
  await work.accounts()
  resolve()
  await minutes(5)
  assert.deepEqual([asked, (await seen('site/1')).signIn!.state], [9, 'signed-out'])

  // An Attempt succeeds, and the next is refused, while the website is asked: the answer to the older question does not hide it.
  let late = Promise.withResolvers<Said>()
  answer = late.promise
  let asking = work.accounts()
  await settled()
  const newest = await step()
  await minutes(1)
  late.resolve({ signedOut: true })
  await asking
  assert.deepEqual([asked, (await seen('site/1')).signIn], [10, { state: 'signed-in', at: newest }])
  late = Promise.withResolvers<Said>()
  answer = late.promise
  asking = work.accounts()
  await settled()
  const newer = await step(refusal)
  late.resolve({ email: 'one@example.org' })
  await asking
  assert.deepEqual([asked, (await seen('site/1')).signIn], [11, { state: 'signed-out', at: newer }])

  // The settings name another credential while the website is asked: its answer is of the one before.
  late = Promise.withResolvers<Said>()
  answer = late.promise
  asking = work.accounts()
  await settled()
  await work.replaceWorkers(async () => { remove(); work.registerWorker({ ...site, login: 'another credential' }) })
  late.resolve({ email: 'one@example.org' })
  await asking
  assert.deepEqual([asked, (await seen('site/1')).signIn], [12, { state: 'signed-out', at: newer }])

  // The website still names the email of a login that the provider blocked. Another login is asked about, and counts before a step looks at the block.
  const shut = await step({ ...refusal, blocked: true })
  await minutes(1)
  answer = Promise.resolve({ email: 'one@example.org' })
  await work.accounts()
  assert.deepEqual([asked, (await seen('site/1')).signIn, (await seen('site/1')).named], [13, { state: 'signed-out', at: shut }, newer])
  login = 'the sixth login of site/1'
  await minutes(1)
  await settled()
  assert.deepEqual([asked, (await seen('site/1')).signIn, (await seen('site/1')).named], [14, { state: 'signed-in', at: new Date().toISOString() }, undefined])

  // A boot that does not serve sends no login to a website, whatever it finds in the records.
  await restart(site)
  await minutes(1)
  login = 'the seventh login of site/1'
  await minutes(1)
  assert.equal(asked, 14)
  // The block is read back, and the first answer comes before the Host has looked at the login.
  work.rowsMounted()
  await settled()
  assert.deepEqual([asked, (await seen('site/1')).named], [15, newer])
  await minutes(1)
  await work.accounts()
  assert.deepEqual([asked, (await seen('site/1')).signIn, (await seen('site/1')).named], [16, { state: 'signed-out', at: shut }, newer])
})

test('an Account whose settings name another credential, or that an Attempt with the login before last is refused on, is told by the login it holds', { timeout: 300_000 }, async (t) => {
  const { restart, minutes, settled, seen, step, account, succeed } = await clocked(t)
  let login = 'the first login of moved/1'
  /** What the store of the credentials waits for before it gives the login that it read. */
  let slow: Promise<void> | undefined
  const secrets = async () => { const read = login; await slow; return [read] }
  const remove = work.registerWorker(account('moved/1', { secrets, concurrency: 3 }))
  work.rowsMounted()
  // Two Attempts begin on the first login. One is refused before a third is refused on the second login, the other after it.
  const ends: ((how?: 'blocked' | 'works') => void)[] = []
  behave.worker = (request) => new Promise((done) => ends.push((how) => done(how === 'works' ? succeed(request, '') : { status: 'failed', ...refusal, ...(how && { blocked: true }) })))
  const works: string[] = []
  const begin = async () => { works.push((await submit()).work); await until(() => ends.length === works.length); await minutes(0) }
  const end = async (n: number, how?: 'blocked') => { t.mock.timers.tick(1000); ends[n]!(how); await finished(works[n]!); await settled(); return new Date().toISOString() }
  await begin()
  await begin()
  await end(0)
  login = 'the second login of moved/1'
  await minutes(1)
  assert.equal((await seen('moved/1')).signIn!.state, 'replaced')
  await begin()
  const second = await end(2)
  const last = await end(1)
  await minutes(1)
  assert.deepEqual([(await seen('moved/1')).signIn, (await seen('moved/1')).named], [{ state: 'signed-out', at: last }, second])

  login = 'the third login of moved/1'
  await work.replaceWorkers(async () => { remove(); work.registerWorker(account('moved/1', { secrets, concurrency: 3, login: 'another credential' })) })
  await minutes(1)
  assert.equal((await seen('moved/1')).signIn!.state, 'replaced')

  /** Two Attempts begin on one login; the first is blocked after the CLI renewed it, and the other ends while the Host reads the renewed one. */
  const whileRead = async (how?: 'works') => {
    await minutes(21)
    const n = works.length
    await begin()
    await begin()
    const { promise, resolve } = Promise.withResolvers<void>()
    slow = promise
    login += ', renewed'
    for (const [at, as] of [[n, 'blocked'], [n + 1, how]] as const) {
      t.mock.timers.tick(1000)
      ends[at]!(as)
      await settled()
    }
    const last = new Date().toISOString()
    slow = undefined
    resolve()
    for (const id of works.slice(n)) await finished(id)
    return last
  }
  const beside = await whileRead()
  await minutes(1)
  assert.deepEqual((await seen('moved/1')).signIn, { state: 'signed-out', at: beside }, 'the renewed login is the refused one')
  login = 'the fourth login of moved/1'
  await minutes(1)
  const worked = await whileRead('works')
  const shut = new Date(Date.parse(worked) - 1000).toISOString()
  const stays = async () => { const { signIn, named, lastSuccessAt } = await seen('moved/1'); assert.deepEqual([signIn, named, lastSuccessAt], [{ state: 'signed-out', at: shut }, shut, worked], 'an Attempt that began before the block does not end it') }
  await stays()
  login = 'the fifth login of moved/1'
  await minutes(1)
  assert.equal((await seen('moved/1')).signIn!.state, 'replaced')

  // Two Attempts are blocked on one login, the second after the operator stored another: that one is not the refused one.
  await minutes(21)
  const n = works.length
  await begin()
  await begin()
  await end(n, 'blocked')
  login = 'the sixth login of moved/1'
  await end(n + 1, 'blocked')
  await minutes(1)
  assert.equal((await seen('moved/1')).signIn!.state, 'replaced')

  // The same is read back from the records.
  await whileRead('works')
  const read = await seen('moved/1')
  await restart(account('moved/1', { secrets }))
  work.rowsMounted()
  await minutes(1)
  assert.deepEqual([(await seen('moved/1')).signIn, (await seen('moved/1')).named], [read.signIn, read.named])
  login = 'the seventh login of moved/1'
  await minutes(1)
  assert.equal((await seen('moved/1')).signIn!.state, 'replaced')
  await step()
})

test('a quota probe that was asked before an Attempt ended does not hide what the Attempt showed of the sign-in', { timeout: 300_000 }, async (t) => {
  const { minutes, settled, seen, account, succeed } = await clocked(t)
  type Probed = Awaited<ReturnType<NonNullable<Worker['quota']>>>
  const quota = { observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed: 1 } } }
  let [probe, probes] = [Promise.resolve<Probed>({ quota }), 0]
  for (const worker of [account('probed/1', { concurrency: 2, quota: () => { probes++; return probe } }), account('spare/1', { concurrency: 2, capabilities: [], standby: ['develop.implement'] })]) work.registerWorker(worker)
  work.rowsMounted()
  /** An Attempt ends, refused or with success, while the probe of the next step is out, which then says `said`. Every later Attempt stays open until `signIn` was read. */
  const beside = async (refused: boolean, said: Probed) => {
    probe = Promise.resolve({ quota })
    const ends: ((refused: boolean) => void)[] = []
    // Without a log and a prompt, which are stored before the end gets its time.
    behave.worker = (request) => new Promise((done) => ends.push((refused) => done(refused ? { status: 'failed', ...refusal } : succeed(request, '').then(({ log: _, prompt: __, ...result }) => result))))
    const first = (await submit()).work
    await until(() => ends.length === 1)
    await minutes(31)
    const [late, before] = [Promise.withResolvers<Probed>(), probes]
    probe = late.promise
    const second = (await submit()).work
    await until(() => probes === before + 1)
    t.mock.timers.tick(1000)
    const at = new Date().toISOString()
    ends[0]!(refused)
    // The record of a refusal waits for the probe, and the rest does not.
    await until(async () => { const { state, signIn } = await seen('probed/1'); return refused ? state === 'signed-out' : signIn!.at === at })
    await settled()
    t.mock.timers.tick(1000)
    late.resolve(said)
    // The step of the second Work, and the refused one again, begin after what the probe said is known.
    await until(() => ends.length === (refused ? 3 : 2))
    const { signIn } = await seen('probed/1')
    for (const end of ends.slice(1)) end(false)
    for (const id of [first, second]) await finished(id)
    return [signIn, at]
  }
  const [good, worked] = await beside(false, { unavailable: 'signed-out' })
  assert.deepEqual(good, { state: 'signed-in', at: worked })
  await minutes(61)
  const [bad, refused] = await beside(true, { quota })
  assert.deepEqual(bad, { state: 'signed-out', at: refused })
})

test('an Account that rests says why, by the failure that began the rest, also after a restart, and one that is paused by whose block', { timeout: 300_000 }, async (t) => {
  const { restart, minutes, seen, step, account, spare } = await clocked(t)
  const quota = (percentUsed: number) => ({ observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed, resetsAt: new Date(Date.now() + 60 * 60_000).toISOString() } } })
  const why = async (ref: string) => { const { state, restReason } = await seen(ref); return [state, restReason] }
  const busy = account('busy/1', {})
  for (const worker of [busy, spare]) work.registerWorker(worker)
  work.rowsMounted()
  await step({ reason: 'HTTP 503', unavailable: 'overloaded' })
  assert.deepEqual(await why('busy/1'), ['resting', 'HTTP 503'])
  await restart(busy, spare)
  work.rowsMounted()
  assert.deepEqual(await why('busy/1'), ['resting', 'HTTP 503'])
  await minutes(11)
  assert.deepEqual(await why('busy/1'), ['blind', undefined])
  // An end that the service named lasts longer than a rest without one, and a later reading ends it.
  await step({ reason: 'the limit of 5 hours', unavailable: 'quota', quota: quota(100) })
  await minutes(40)
  assert.deepEqual(await why('busy/1'), ['over', 'the limit of 5 hours'])
  await restart(spare)

  let said: Awaited<ReturnType<NonNullable<Worker['quota']>>> = { unavailable: 'quota', quota: quota(100) }
  work.registerWorker(account('asked/1', { quota: async () => said }))
  work.rowsMounted()
  await step()
  assert.deepEqual(await why('asked/1'), ['over', 'a question for its quota found it out of quota'])
  said = { quota: quota(10) }
  await minutes(31)
  await step()
  assert.deepEqual(await why('asked/1'), ['headroom', undefined])
  said = { quota: quota(90) }
  await minutes(11)
  await step()
  assert.deepEqual(await why('asked/1'), ['over', undefined], 'a full window that no failure came with is no rest')

  await restart(spare, account('shut/2', {}))
  work.rowsMounted()
  await step({ reason: 'HTTP 503', unavailable: 'overloaded' })
  assert.deepEqual(await why('shut/2'), ['resting', 'HTTP 503'])
  work.registerWorker(account('shut/1', { concurrency: 2 }))
  // Two Attempts at once: what the second is refused for does not hide the block.
  const ends: ((result: WorkerResult) => void)[] = []
  behave.worker = () => new Promise((done) => ends.push(done))
  const works = [(await submit()).work, (await submit()).work]
  await until(() => ends.length === 2)
  ends[0]!({ status: 'failed', reason: 'the organization is disabled', unavailable: 'signed-out', blocked: true })
  await finished(works[0]!)
  ends[1]!({ status: 'failed', ...refusal })
  await finished(works[1]!)
  assert.deepEqual([await why('shut/1'), await why('shut/2')], [['signed-out', 'the organization is disabled'], ['paused', 'the provider blocked shut/1: the organization is disabled']])
})
