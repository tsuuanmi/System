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
  /** One Work that the only Account offering the step answers with `result`, a second after it began. */
  const step = async (result?: Partial<WorkerResult>) => {
    behave.worker = async (request) => { t.mock.timers.tick(1000); return result ? { status: 'failed', reason: 'as told', ...result } : succeed(request, '') }
    await finished((await submit()).work)
    return new Date().toISOString()
  }
  const account = (ref: string, more: Partial<Worker>): Worker => ({ ref, runtime: 'fake', login: ref, capabilities: ['develop.implement'], run: (request) => behave.worker(request, ref).then((result) => ({ ...result, report })), ...more })
  /** Takes each step that no other Account can, so that no Work waits for one that rests. */
  const spare = account('spare/1', { capabilities: [], standby: ['develop.implement'], run: (request) => succeed(request, '').then((result) => ({ ...result, report })) })
  return { restart, settled, minutes, seen, step, account, spare }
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
  work.registerWorker(site)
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
  await minutes(31)
  assert.equal((await seen('site/1')).signIn!.endsAt, soon)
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

  // An Attempt is refused while the website is asked: the answer to the older question does not hide it.
  const late = Promise.withResolvers<Said>()
  answer = late.promise
  const asking = work.accounts()
  await settled()
  const newer = await step(refusal)
  late.resolve({ email: 'one@example.org' })
  await asking
  assert.deepEqual([asked, (await seen('site/1')).signIn], [10, { state: 'signed-out', at: newer }])

  // A boot that does not serve sends no login to a website, whatever it finds in the records.
  await restart(site)
  await minutes(1)
  login = 'the sixth login of site/1'
  await minutes(1)
  assert.equal(asked, 10)
})

test('an Account whose settings name another credential, or that an Attempt with the login before last is refused on, is told by the login it holds', { timeout: 300_000 }, async (t) => {
  const { minutes, settled, seen, step, account } = await clocked(t)
  let login = 'the first login of moved/1'
  const secrets = async () => [login]
  const remove = work.registerWorker(account('moved/1', { secrets, concurrency: 3 }))
  work.rowsMounted()
  // Two Attempts begin on the first login. One is refused before a third is refused on the second login, the other after it.
  const ends: (() => void)[] = []
  behave.worker = () => new Promise((done) => ends.push(() => done({ status: 'failed', ...refusal })))
  const works: string[] = []
  const begin = async () => { works.push((await submit()).work); await until(() => ends.length === works.length); await minutes(0) }
  const end = async (n: number) => { t.mock.timers.tick(1000); ends[n]!(); await finished(works[n]!); await settled(); return new Date().toISOString() }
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
  await work.replaceWorkers(async () => { remove(); work.registerWorker(account('moved/1', { secrets, login: 'another credential' })) })
  await minutes(1)
  assert.equal((await seen('moved/1')).signIn!.state, 'replaced')
  await step()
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

  await restart(spare)
  work.registerWorker(account('shut/1', { concurrency: 2 }))
  work.rowsMounted()
  // Two Attempts at once: what the second is refused for does not hide the block.
  const ends: ((result: WorkerResult) => void)[] = []
  behave.worker = () => new Promise((done) => ends.push(done))
  const works = [(await submit()).work, (await submit()).work]
  await until(() => ends.length === 2)
  ends[0]!({ status: 'failed', reason: 'the organization is disabled', unavailable: 'signed-out', blocked: true })
  await finished(works[0]!)
  ends[1]!({ status: 'failed', ...refusal })
  await finished(works[1]!)
  work.registerWorker(account('shut/2', {}))
  assert.deepEqual([await why('shut/1'), await why('shut/2')], [['signed-out', 'the organization is disabled'], ['paused', 'the provider blocked shut/1: the organization is disabled']])
})
