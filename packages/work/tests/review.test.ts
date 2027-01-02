/** The review of a pull request, on the Host of [work-host.ts](support/work-host.ts). */
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { operations } from '@system/api'
import { git, resolve, snapshot, type GitTree } from '@system/git'
import { evidenceOf, partsOf } from '@system/api/evidence'
import { findingsOf, newestHead, summaryBody, SUMMARY, type Entry } from '../src/publish.ts'
import { answerHere, throughProgram } from './support/gh-here.ts'
import type { WorkRecord } from '../src/record.ts'
import { workflows } from '../src/workflows.ts'
import type { Worker, WorkerRequest, WorkerResult } from '../src/index.ts'
import {
  home,
  repo,
  CHECK,
  ctx,
  work,
  seen,
  unregister,
  behave,
  change,
  start,
  registerLogin,
  registerWorker,
  taskObject,
  report,
  submit,
  every,
  finished,
  refused,
  read,
  until,
  github,
  setGithub,
  publication,
  gitHost,
  whileOthersFetch,
  failWrites,
  faultyGit,
} from './support/work-host.ts'

/** How a review ends: its short part, then its last line. */
const last = (important: number, weakened = 0) => `Merge evidence: important=${important}; tests-weakened=${weakened}; always-asked=none\n`
const short = (...findings: string[]) =>
  `Short findings:\n${(findings.length ? findings : ['none']).map((one) => `- ${one}\n`).join('')}${last(findings.filter((one) => one.startsWith('important')).length)}`

test('a review pins the head of a recorded open pull request while others fetch in the repository, goes to a Worker that did not write the change, and its important findings stand once in the one comment of the Host', {
  timeout: 900_000,
}, async (t) => {
  await gitHost(t)
  answerHere()

  const shape = workflows.review!
  assert.deepEqual(
    shape.steps.map(({ id, kind, capability, produces, repository }: any) => ({ id, kind, capability, produces, repository })),
    [{ id: 'review', kind: 'worker', capability: 'review.finding', produces: 'text', repository: 'read' }],
  )

  // A pull request the Host recorded, written by fake/1; a human then pushes one more commit to its branch.
  const original = await publication(
    (await submit({ task: { ...taskObject('Make the change under review.'), context: 'Context of the reviewed Work.' } })).work,
  )
  const number = original.publication!.number!
  const human = await change(original.candidate!, 'human.txt', 'human contribution')
  await git(repo, ['push', 'origin', `${human.commit}:system/${original.id}`])
  const base = original.base!.commit
  // The base branch moves on after the pull request's branch was made: the merge base is where the branch started, not the tip.
  const tip = await change(original.base!, 'dev-moved.txt')
  await git(repo, ['push', 'origin', `${tip.commit}:dev`])
  // Another branch is fetched while the review is admitted. It holds the candidate, so taking it for the head or for the base branch gives a wrong head or a wrong merge base.
  const other = await change(original.candidate!, 'other.txt')
  await git(repo, ['push', 'origin', `${other.commit}:refs/heads/other`])
  // The checkout has not seen the base branch move.
  await git(repo, ['update-ref', 'refs/remotes/origin/dev', base])
  const refs = await git(repo, ['for-each-ref'])
  const worktrees = await git(repo, ['worktree', 'list'])
  const remove = registerWorker('reviewer/1', ['review.finding'])
  t.after(remove)
  const checkout = '/tmp/review-checkout'
  const text = `The criterion holds.\n\n${short(`important: src/a.ts:1: @someone please look. I ran ${checkout}/src/a.ts and read /home/someone/.config/x. It leaves <details> open`, 'minor: b.ts:2: a taste')}`
  const reviewer = async () => ({
    status: 'succeeded' as const,
    text,
    model: 'model-r',
    prompt: `Your working directory is a git checkout of commit ${human.commit}; what you change there is thrown away.\nYour working directory is ${checkout}.\n`,
  })
  behave.worker = reviewer
  const review = (over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    work.submit({ workflow: 'review', task: { title: 'Review it', reviews: original.id, ...over }, ...extra } as any)
  const checks = seen.check.length

  // Admission.
  await assert.rejects(work.submit({ workflow: 'review', task: { title: 'No target' } }), refused(/reviews: missing/))
  await assert.rejects(review({ goal: 'x' }), refused(/goal: not a field/))
  await assert.rejects(review({ reviews: 'w-unknown' }), refused(/reviews: unknown Work/))
  behave.worker = async () => ({ status: 'failed', reason: 'nothing' })
  const nothing = await finished((await submit()).work)
  await assert.rejects(review({ reviews: nothing.id }), refused(/reviews: .*no recorded pull request/))
  await assert.rejects(review({}, { repository: repo }), refused(/reviews: .*repository/))
  await assert.rejects(review({}, { ref: 'HEAD' }), refused(/reviews: .*ref/))
  setGithub((s) => {
    s.prs.find((p: any) => p.number === number).state = 'CLOSED'
  })
  await assert.rejects(review(), refused(/reviews: .*closed/))
  setGithub((s) => {
    s.prs.find((p: any) => p.number === number).state = 'OPEN'
  })

  // It reads a repository, so its Project is a workspace: not one that has only its directory in the Host home.
  mkdirSync(join(home, 'projects', 'garden'), { recursive: true })
  t.after(() => rmSync(join(home, 'projects', 'garden'), { recursive: true }))
  await assert.rejects(
    review({}, { project: 'garden' }),
    refused(/^the Project garden is not a workspace of this Host; there are: named, stranger, third-repo$/),
  )

  // Admitted: the head as the remote has it, the merge base, no repository, no Check, no branch.
  behave.worker = reviewer
  const receipt = await whileOthersFetch('other', () => review({ context: 'Look at the tests.' }))
  assert.equal('base' in receipt, false)
  const done = await finished(receipt.work)
  assert.equal(done.status, 'succeeded', done.reason)
  assert.deepEqual(done.reviews, { work: original.id, number, url: original.publication!.url, head: human.commit, mergeBase: base })
  for (const key of ['repository', 'base', 'candidate', 'check']) assert.equal(key in done, false)
  assert.equal(seen.check.length, checks, 'no Check ran')
  assert.equal(await git(repo, ['for-each-ref']), refs, 'no ref is left, and no remote-tracking branch moved')
  assert.equal(await git(repo, ['worktree', 'list']), worktrees)

  // Its Attempt says what it read; that of a stored Work of `diff-review`, whose record has the same fields, was no review.
  const readingsOf = async (id: string) => (await work.inspect(id))!.steps[0]!.attempts.map(({ reading }) => reading)
  assert.deepEqual(await readingsOf(done.id), [{ commit: human.commit, important: 1, verdicts: [] }])
  const table = ctx.storageDomain.get('system_work')!.table('work')
  const stored = table.get(done.id) as WorkRecord
  const [admitted, ...later] = stored.events
  const old = 'w-00000000000d1ff0'
  await table.put(old, { ...stored, id: old, events: [{ ...admitted, workflow: { ...admitted.workflow, id: 'diff-review' } }, ...later] })
  assert.deepEqual(await readingsOf(old), [undefined])
  await table.delete(old)

  // What the Worker was given.
  const request = seen.worker.findLast((r) => r.step === 'review')!
  assert.equal(request.produces, 'text')
  assert.equal(request.base!.commit, human.commit)
  assert.equal('check' in request, false)
  assert.match(request.instructions, /context:\nLook at the tests\./)
  assert.match(
    request.stepInstructions!,
    /^You review a pull request whose newest change you did not write, at its head\. Your Account may have written an older part/,
  )
  for (const part of [
    `#${number}`,
    original.publication!.url!,
    `Head you read: ${human.commit}`,
    `Merge base of the head and dev: ${base}`,
    `git diff ${base} ${human.commit}`,
    CHECK.run,
    'Make the change under review.',
    'Context of the reviewed Work.',
    'add-file: Add the file.',
    `Work ${original.id}`,
    'added.txt:1',
    'fake/1',
    `Check Verdict of the Host: pass on ${original.candidate!.commit}`,
  ])
    assert.ok(request.evidence!.includes(part), `${part}\n${request.evidence}`)
  assert.equal(request.memory, undefined)
  assert.equal(done.steps[0]!.attempts[0]!.model, 'model-r')

  // The one comment.
  const pr = () => github().prs.find((p: any) => p.number === number)
  const mine = (id: string) => pr().comments.filter((c: any) => c.body.startsWith(`${SUMMARY}\n`) && c.body.includes(`\n- Review \`${id}\`, head `))
  const posted = async (id: string) => {
    await until(() => !!work.show(id)!.publication?.attempts.length)
    return work.show(id)!
  }
  const view = await posted(done.id)
  assert.equal(mine(done.id).length, 1)
  const comment = mine(done.id)[0]
  assert.ok(comment.body.includes(`\n- Review \`${done.id}\`, head \`${human.commit.slice(0, 12)}\`: important 1, minor 1, tests weakened 0\n`), comment.body)
  assert.ok(
    comment.body.includes(
      `\n- \`${done.id}\`: \`src/a.ts:1: @someone please look. I ran src/a.ts and read [path outside repository] It leaves <details> open\`\n`,
    ),
    `paths are mapped, and what could reach past its line is shown as code\n${comment.body}`,
  )
  assert.ok(!comment.body.includes('a taste') && !comment.body.includes('The criterion holds'), 'a minor finding is counted, and the rest is in the whole text')
  assert.ok(comment.body.includes('`system work show --work <Work ID>`') && comment.body.includes('`system artifact read --artifact <Artifact ID>`'))
  assert.equal(await read(view.result), text, 'the whole text is where the comment says')
  assert.equal(view.publication!.comment, comment.url)
  assert.equal(view.publication!.number, number)
  const before = pr().comments.length
  await Promise.all([work.publish(done.id), work.publish(done.id)])
  assert.equal(pr().comments.length, before, 'posting again posts nothing')

  // The same review of the same head is the same Work; after a push it is a new review of the new head, and its Worker is given the Memory of the reviewed Work's Project.
  const same = await review({ context: 'Look at the tests.' })
  assert.deepEqual([same.work, same.duplicate], [done.id, true])
  const pushed = await change(human, 'pushed.txt')
  await git(repo, ['push', 'origin', `${pushed.commit}:system/${original.id}`])
  const memory = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memory, 'Reviewers read the tests first.\n- Short line\n- Always run the tests for real.\n')
  behave.worker = async () => ({
    status: 'succeeded',
    text: short(
      'important: a.ts:1: Quote: Reviewers read the tests first. And "Always  run the\ttests for real." too. Short line stays, and reviewers read the tests first.',
    ),
    model: 'm',
  })
  const newer = await review({ context: 'Look at the tests.' })
  assert.notEqual(newer.work, done.id)
  assert.equal((await finished(newer.work)).reviews!.head, pushed.commit)
  assert.equal(seen.worker.findLast((r) => r.work === newer.work)!.memory, 'Reviewers read the tests first.\n- Short line\n- Always run the tests for real.\n')
  await posted(newer.work)
  assert.ok(
    mine(newer.work)[0].body.includes(
      `\n- \`${newer.work}\`: \`a.ts:1: Quote: [line of the Memory] And "[line of the Memory]" too. Short line stays, and reviewers read the tests first.\`\n`,
    ),
    'a line of the Memory is not posted; a short line and a lookalike are',
  )
  assert.ok((await read(work.show(newer.work)!.result))!.includes('Quote: Reviewers read the tests first.'), 'the record keeps the Worker text')
  rmSync(memory)

  // A failed post and a failed review.
  behave.worker = async () => {
    setGithub((s) => {
      s.mode = 'unreachable'
    })
    return { status: 'succeeded', text: 'Third.', model: 'm' }
  }
  const down = await finished((await review({ context: 'Down.' })).work)
  const stuck = await posted(down.id)
  assert.equal(stuck.status, 'succeeded')
  assert.match(stuck.publication!.reason!, /could not reach/)
  setGithub((s) => {
    delete s.mode
  })
  await work.publish(down.id)
  assert.notEqual((await work.publish(down.id)).publication!.attempts.at(-1)!.outcome, 'failed')
  assert.equal(mine(down.id).length, 1)
  const count = pr().comments.length
  behave.worker = async () => ({ status: 'failed', reason: 'nothing' })
  const broken = await finished((await review({ context: 'Broken.' })).work)
  assert.equal(broken.status, 'failed')
  await assert.rejects(work.publish(broken.id), /only a review that succeeded/)
  assert.equal(pr().comments.length, count)

  // A pull request with a repair by another Worker, begun by a Worker that was cut off: every writer is barred, a review may name the repair, and the reviewer reads both Tasks and reports in the order they ran.
  unregister.worker()
  remove()
  const both = ['develop.implement', 'review.finding']
  const cutWriter = registerWorker('cut/1', both)
  const firstWriter = registerWorker('first/1', both)
  behave.worker = async (request, ref) =>
    ref === 'cut/1'
      ? { status: 'failed', reason: 'signed out', unavailable: 'signed-out', change: await change(request.base!, 'cut.txt') }
      : { status: 'succeeded', change: await change(request.base!, 'first.txt'), report }
  const written = await publication((await submit({ task: taskObject('Written by the first Worker.') })).work)
  assert.deepEqual(
    written.steps[0]!.attempts.map((attempt) => [attempt.worker, attempt.change !== undefined]),
    [
      ['cut/1', true],
      ['first/1', false],
    ],
  )
  cutWriter()
  firstWriter()
  let secondWriter = registerWorker('second/1', both)
  behave.worker = async (request) => ({
    status: 'succeeded',
    change: await change(request.base!, 'second.txt'),
    report: { ...report, criteria: [{ id: 'fix-it', status: 'met', evidence: 'fixed.txt:1' }] },
  })
  const repairTask = {
    title: 'Repair it.',
    goal: 'Repair what the review found.',
    acceptance: [{ id: 'fix-it', requirement: 'Fix what the review found.' }],
    repairs: written.id,
  }
  const repaired = await publication((await work.submit({ workflow: 'development', repository: repo, task: repairTask })).work)
  assert.equal(repaired.status, 'succeeded')
  const cutAgain = registerWorker('cut/1', both)
  let firstAgain = registerWorker('first/1', [...both, 'tier.frontier'])
  behave.worker = async (_request, ref) => ({ status: 'succeeded', text: `Read by ${ref}.`, model: 'm' })
  const barred = await finished((await review({ reviews: repaired.id, context: 'Barred.' })).work)
  assert.equal(barred.status, 'failed')
  assert.match(barred.reason!, /cut\/1 \(wrote the change/)
  assert.match(barred.reason!, /first\/1 \(wrote the change/)
  assert.match(barred.reason!, /second\/1 \(wrote the change/)
  assert.deepEqual(
    [barred.reviews!.work, barred.reviews!.number],
    [repaired.id, written.publication!.number],
    'a review that names the repair reads the pull request of the Work it repaired',
  )
  const reader = registerWorker('third/1', ['review.finding'])
  const clear = await finished((await review({ reviews: repaired.id, context: 'Clear.' })).work)
  assert.equal(clear.steps[0]!.attempts[0]!.worker, 'third/1')
  const evidence = seen.worker.findLast((r) => r.work === clear.id)!.evidence!
  for (const part of [
    'Written by the first Worker.',
    'add-file: Add the file.',
    'Repair what the review found.',
    'fix-it: Fix what the review found.',
    'added.txt:1',
    'fixed.txt:1',
    'first/1',
    'second/1',
  ])
    assert.ok(evidence.includes(part), `${part}\n${evidence}`)
  const order = [`Work ${written.id}:`, 'added.txt:1', `Work ${repaired.id} (a repair of Work ${written.id}):`, 'fixed.txt:1'].map((part) =>
    evidence.indexOf(part),
  )
  assert.deepEqual(
    order,
    [...order].sort((x, y) => x - y),
    'the Work, then its repair',
  )
  assert.ok(!order.includes(-1))
  reader()
  cutAgain()

  // A repair goes back to the login that changed the pull request last, before one that runs as little and was used longer ago.
  behave.worker = async (request) => ({
    status: 'succeeded',
    change: await change(request.base!, `${request.work}.txt`),
    report: { ...report, criteria: [{ id: 'fix-it', status: 'met', evidence: 'fixed.txt:1' }] },
  })
  const repairAgain = async (title: string, tier?: 'economy') => {
    const view = await publication(
      (await work.submit({ workflow: 'development', repository: repo, task: { ...repairTask, title }, ...(tier ? { tier } : {}) })).work,
    )
    return [view, seen.worker.findLast((r) => r.work === view.id)!.continues] as const
  }
  const [back, carried] = await repairAgain('Repair it again.')
  assert.equal(back.steps[0]!.attempts[0]!.worker, 'second/1')
  assert.equal(back.tier, undefined, 'the change it repairs was recorded without a tier')
  assert.deepEqual(
    carried,
    { attempt: repaired.steps[0]!.attempts[0]!.id, commit: repaired.candidate!.commit },
    'it goes on from the last change, not from the first',
  )
  assert.equal(seen.worker.find((r) => r.work === repaired.id)!.continues, undefined, 'another login has nothing to go on from')
  secondWriter()
  secondWriter = registerWorker('second/1', [...both, 'tier.economy'])
  const [cheap, otherModel] = await repairAgain('Repair it at another tier.', 'economy')
  assert.deepEqual([cheap.steps[0]!.attempts[0]!.worker, otherModel], ['second/1', undefined], 'another tier reads the session anew')
  const [warm, fresh] = await repairAgain('Repair it after the tier.')
  assert.deepEqual(
    [warm.tier, warm.steps[0]!.attempts[0]!.worker, fresh?.commit],
    ['economy', 'second/1', cheap.candidate!.commit],
    'without a tier it has that of the last change, not of the first',
  )
  // Somebody else pushes while the first login repairs, so its change never reaches the pull request.
  secondWriter()
  const repairs = behave.worker
  behave.worker = async (request, ref) => {
    const human = await change(request.base!, 'human-late.txt')
    await git(repo, ['push', 'origin', `${human.commit}:system/${written.id}`])
    return repairs(request, ref)
  }
  const [unlanded] = await repairAgain('Repair a branch that moves.')
  behave.worker = repairs
  secondWriter = registerWorker('second/1', [...both, 'tier.economy'])
  assert.deepEqual(
    [unlanded.tier, unlanded.steps[0]!.attempts[0]!.worker, unlanded.status, unlanded.publication!.attempts.at(-1)!.outcome],
    [undefined, 'first/1', 'succeeded', 'failed'],
    'nobody offers the tier of the last change',
  )
  const [landed, from] = await repairAgain('Repair the moved branch.')
  assert.deepEqual(
    [landed.steps[0]!.attempts[0]!.worker, from?.commit],
    ['second/1', warm.candidate!.commit],
    'only a change that is on the pull request counts',
  )
  firstAgain()
  firstAgain = registerWorker('first/1', both)

  // An Account that is recorded to have left nothing of the change may review it. Any other ending of its Attempt bars it.
  behave.worker = async (request) =>
    request.attempt.endsWith('.1')
      ? { status: 'failed', reason: 'out of quota', unavailable: 'quota', change: request.base }
      : { status: 'succeeded', change: await change(request.base!, 'taken-over.txt') }
  const takenOver = await publication((await submit({ task: taskObject('Written by the second Account asked.') })).work)
  const [leftNothing, wrote] = takenOver.steps[0]!.attempts
  assert.deepEqual(
    [leftNothing!.status, leftNothing!.change, wrote!.status],
    ['failed', undefined, 'succeeded'],
    'an Attempt that changed nothing shows no commit',
  )
  assert.notEqual(leftNothing!.worker, wrote!.worker)
  // Registered under another ref, an Account is asked afresh: the login is what counts.
  const returned = work.registerWorker({
    ref: 'returned/1',
    login: leftNothing!.worker!,
    runtime: 'fake',
    capabilities: ['review.finding'],
    run: async () => ({ status: 'succeeded', text: 'Read.', model: 'm' }),
  })
  firstAgain()
  secondWriter()
  const free = await finished((await review({ reviews: takenOver.id, context: 'Nothing left.' })).work)
  assert.deepEqual([free.status, free.steps[0]!.attempts[0]?.worker], ['succeeded', 'returned/1'], free.reason)
  const works = ctx.storageDomain.get('system_work')!.table('work')
  const asRecorded = works.get(takenOver.id) as { events: { type: string; step?: string; attempt?: string; at: string; change?: GitTree }[] }
  const keptChange = await change(takenOver.base!, 'kept.txt')
  const ending = asRecorded.events.find((event) => event.type === 'observed')!
  const { change: _left, ...untold } = ending
  for (const [name, events] of [
    ['a kept change', [{ ...ending, change: keptChange }]],
    // Also what a record says that was written before an unchanged worktree was told from a failed capture.
    ['a change that could not be captured', [untold]],
    ['a cancelled Attempt', [{ ...untold, status: 'cancelled' }]],
    ['a lost Attempt', [{ type: 'attempt-lost', at: ending.at, step: ending.step, attempt: ending.attempt }]],
    ['no recorded end', []],
  ] as const) {
    await works.put(takenOver.id, { ...asRecorded, events: asRecorded.events.flatMap((event) => (event === ending ? events : [event])) })
    const still = await finished((await review({ reviews: takenOver.id, context: `After ${name}.` })).work)
    assert.equal(still.status, 'failed', name)
    assert.match(still.reason!, /returned\/1 \(wrote the change/, name)
  }
  await works.put(takenOver.id, asRecorded)
  await posted(free.id)
  await work.publish(free.id) // the automatic post may still be finishing
  returned()

  // `work.list` names the pull request of each review, running, failed or ended, from the record alone.
  const finish = Promise.withResolvers<void>()
  behave.worker = (request) =>
    new Promise<WorkerResult>((settle) => {
      request.signal.addEventListener('abort', () => settle({ status: 'cancelled', reason: 'the Host is stopping' }), { once: true })
      void finish.promise.then(() => settle({ status: 'succeeded', text: 'Read.', model: 'm' }))
    })
  const lister = registerWorker('lister/1', ['review.finding'])
  const running = await review({ context: 'Listed while it runs.' })
  await until(() => seen.worker.some((r) => r.work === running.work))
  const listed = async () => {
    const calls = github().calls.length
    const rows = operations['work.list'].result.parse({ works: await every() }).works
    assert.equal(github().calls.length, calls, 'listing asks the git host nothing')
    const pullRequest = { number, url: original.publication!.url }
    assert.deepEqual(
      [running.work, broken.id, done.id].map((id) => rows.find((row) => row.id === id)).map((row) => [row?.status, row?.reviews]),
      [
        ['running', pullRequest],
        ['failed', pullRequest],
        ['succeeded', pullRequest],
      ],
    )
    assert.deepEqual(
      rows.filter((row) => row.workflow !== 'review' && 'reviews' in row),
      [],
    )
  }
  await listed()

  // A review that succeeded and whose comment was not posted before the Host stopped is posted when it starts again.
  const record = ctx.storageDomain.get('system_work')!.table('work').get(done.id) as { events: { type: string }[] }
  const unposted = 'w-unposted-review'
  await ctx.storageDomain
    .get('system_work')!
    .table('work')
    .put(unposted, { id: unposted, events: record.events.filter((event) => event.type !== 'published') })
  lister()
  await ctx.fiber.dispose()
  await start(undefined, [], true, undefined, 'lister/2', ['review.finding'])
  assert.equal((await posted(unposted)).publication!.attempts[0]!.outcome, 'found')
  await work.publish(unposted) // the automatic post may still be finishing
  assert.deepEqual(
    [unposted, broken.id, clear.id].map((id) => mine(id).length),
    [1, 0, 0],
    'neither a review that failed nor one of another pull request is named',
  )
  await listed()
  finish.resolve()
  await posted((await finished(running.work)).id)
  unregister.worker()
  unregister.worker = registerWorker()

  await t.test('a named branch holds the candidate, is published, repaired and read by a review', async (namedTest) => {
    const originalWorker = behave.worker
    namedTest.after(() => {
      behave.worker = originalWorker
    })
    behave.worker = async (request) => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
    const task = { ...taskObject('Make a change on a named branch.'), branch: 'feat/some-words' }
    const named = await publication((await submit({ task })).work)
    const name = `feat/some-words-w${named.id.slice(2, 10)}`
    assert.deepEqual(named.integration, { state: 'done', branch: name })
    assert.equal(await resolve(repo, `refs/heads/${name}`), named.candidate!.commit)
    assert.equal(await resolve(github().remote, `refs/heads/${name}`), named.candidate!.commit)
    const pr = github().prs.find((p: any) => p.number === named.publication!.number)
    assert.equal(pr.headRefName, name)
    const other = await publication((await submit({ key: `another-${named.id}`, task })).work)
    assert.notEqual(other.integration.branch, name, 'two Works with the same requested branch stay apart')

    // Reopen the records before admitting the repair: its branch comes from integration.
    await ctx.fiber.dispose()
    await start(undefined, [], true)
    const repaired = await publication(
      (await work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('Repair the named Work.'), repairs: named.id } })).work,
    )
    assert.equal(repaired.status, 'succeeded', repaired.reason)
    assert.equal(repaired.base!.commit, named.candidate!.commit)
    assert.equal(repaired.candidate!.parent, named.candidate!.commit)
    assert.equal(await resolve(github().remote, `refs/heads/${name}`), repaired.candidate!.commit)
    assert.equal(repaired.publication!.number, pr.number)
    assert.equal(github().prs.find((p: any) => p.number === pr.number).comments.length, 1)

    const restore = behave.worker
    const remove = registerWorker('named-reviewer/1', ['review.finding'])
    try {
      behave.worker = async () => ({ status: 'succeeded', text: 'Read the repaired head.' })
      const reviewed = await finished((await work.submit({ workflow: 'review', task: { title: 'Review named branch', reviews: repaired.id } })).work)
      assert.equal(reviewed.status, 'succeeded', reviewed.reason)
      assert.equal(reviewed.reviews!.head, repaired.candidate!.commit)
      assert.equal(seen.worker.findLast((r) => r.step === 'review')!.base!.commit, repaired.candidate!.commit)
    } finally {
      remove()
      behave.worker = restore
    }
  })
})

test('a review goes to no Account that wrote a commit of the change, under its ref with another login, its login with another ref or a login that its ref has now, and to one whose commits are only in the base', {
  timeout: 300_000,
}, async (t) => {
  await gitHost(t)
  answerHere()
  unregister.worker()
  const both = ['develop.implement', 'review.finding']
  const passes = behave.check
  /** The commit a Worker leaves, with the message the Runtime gives it. */
  const commit = (base: GitTree, id: string) => change(base, `${id}.txt`, 'new\n', `system: implement of ${id}\n\nWork: ${id}\nAttempt: ${id}.implement.1`)
  const register = (ref: string, login: string) =>
    work.registerWorker({ ref, login, runtime: 'fake', capabilities: both, run: (request) => behave.worker(request, ref) })
  const write = async (ref: string, from: string) => {
    const remove = register(ref, `login of ${ref}`)
    behave.worker = async (request) => ({ status: 'succeeded', change: await commit(request.base!, request.work), report })
    try {
      return await finished((await submit({ ref: from })).work)
    } finally {
      remove()
    }
  }
  const merged = await write('merged/1', 'HEAD')
  const dev = await resolve(repo, 'refs/remotes/origin/dev')
  t.after(() => git(repo, ['push', '--force', 'origin', `${dev}:dev`]))
  await git(repo, ['push', '--force', 'origin', `${merged.candidate!.commit}:dev`])
  behave.check = async (request) => ({ ...(await passes(request)), exitCode: 1 })
  const earlier = await write('earlier/1', merged.candidate!.commit)
  assert.equal(earlier.check!.verdict, 'fail')
  behave.check = passes
  // A commit of a Work this Host does not hold bars nobody and does not stop the review.
  const foreign = await commit(earlier.candidate!, 'w-0123456789abcdef')
  await git(repo, ['push', 'origin', `${foreign.commit}:refs/heads/foreign`])
  t.after(() => git(repo, ['push', 'origin', ':refs/heads/foreign']))
  const later = await publication((await write('later/1', foreign.commit)).id)
  // A person pushed last, so no writer may read it.
  const human = await change(later.candidate!, 'human.txt')
  await git(repo, ['push', 'origin', `${human.commit}:system/${later.id}`])

  behave.worker = async () => ({ status: 'succeeded', text: short(), model: 'm' })
  const review = async (title: string) => finished((await work.submit({ workflow: 'review', task: { title, reviews: later.id } })).work)
  t.after(register('earlier/1', 'another login'))
  t.after(register('beside/1', 'another login'))
  t.after(register('twin/1', 'login of later/1'))
  const barred = await review('Only writers.')
  assert.equal(barred.reviews!.mergeBase, merged.candidate!.commit)
  assert.deepEqual(
    [barred.status, barred.reason],
    [
      'failed',
      'step review failed: no Worker is left for review.finding: earlier/1 (wrote the change under review), beside/1 (wrote the change under review), twin/1 (wrote the change under review)',
    ],
  )
  t.after(registerWorker('merged/1', both))
  const read = await review('One whose commit is in the base.')
  assert.deepEqual([read.status, read.steps[0]!.attempts[0]?.worker], ['succeeded', 'merged/1'], read.reason)
})

test('the reviews and repairs of a pull request stand in one comment of the Host in their order, under the state of the newest head', {
  timeout: 900_000,
}, async (t) => {
  await gitHost(t)
  answerHere()
  const remove = registerWorker('reader/1', ['review.finding'])
  t.after(remove)
  const texts: string[] = []
  const develop = behave.worker
  behave.worker = async (request) => {
    if (request.produces !== 'text') return { status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report }
    return { status: 'succeeded', text: texts.shift()!, model: 'm' }
  }
  t.after(() => {
    behave.worker = develop
  })
  const original = await publication((await submit()).work)
  const number = original.publication!.number!
  const stranger = { body: `${SUMMARY}\n\nof another login`, url: `${original.publication!.url}#issuecomment-900`, viewerDidAuthor: false }
  // What a Coordinator writes, with the login of the Host.
  const signed = {
    body: `**Coordinator (model)**\n\n${SUMMARY}\n\nread, and agreed`,
    url: `${original.publication!.url}#issuecomment-901`,
    viewerDidAuthor: true,
  }
  const pull = () => github().prs.find((p: any) => p.number === number)
  setGithub((s) => {
    s.prs.find((p: any) => p.number === number).comments.push(stranger, signed)
  })
  /** The one comment of the Host; that of another login and the signed one beside it are as they were. */
  const only = (): { body: string; url: string } => {
    const [other, coordinator, ...own] = pull().comments
    assert.deepEqual([other, coordinator], [stranger, signed])
    assert.equal(own.length, 1, JSON.stringify(own))
    assert.ok(own[0].body.startsWith(`${SUMMARY}\n\n`) && own[0].body.length <= 2_500, own[0].body)
    return own[0]
  }
  let serial = 0
  const review = async (text: string) => {
    texts.push(text)
    return publication((await work.submit({ workflow: 'review', task: { title: `Read ${++serial}`, reviews: original.id } })).work)
  }
  const repair = async () =>
    (await work.submit({ workflow: 'development', repository: repo, task: { ...taskObject(`Repair ${++serial}`), repairs: original.id } })).work
  const listed = () => [...only().body.matchAll(/^- (Review|Repair) `([^`]+)`, head `([^`]+)`(.*)$/gm)].map(([, ...parts]) => parts)
  const state = () => /^\*\*(.*?):\*\*.*?(?:`([0-9a-f]{40})`)?\.$/m.exec(only().body)!.slice(1)
  const publishAgain = async (id: string) => (await work.publish(id)).publication!.attempts.at(-1)!

  const first = await review(short('important: a.ts:3: loses a line', 'minor: a.ts:9: a name'))
  const second = await review(short())
  await Promise.all([first.id, second.id].map((id) => work.publish(id)))
  const [a, ownCommit] = [original.candidate!.commit, (id: string) => work.show(id)!.candidate!.commit.slice(0, 12)]
  const lines = [
    ['Review', first.id, a.slice(0, 12), ': important 1, minor 1, tests weakened 0'],
    ['Review', second.id, a.slice(0, 12), ': important 0, minor 0, tests weakened 0'],
  ]
  assert.deepEqual([listed(), state()], [lines, ['Not clean', a]])
  assert.ok(only().body.includes(`\n- \`${first.id}\`: \`a.ts:3: loses a line\`\n`))
  assert.deepEqual(
    [first.id, second.id].map((id) => work.show(id)!.publication!.comment),
    [only().url, only().url],
  )
  // The finished comment is read for a login value too: here one that only it holds. It is then written without any finding, whichever review writes it.
  {
    const removeLogin = registerLogin('comment/login', () => ['`: `a.ts:3: loses a line'])
    for (const id of [first.id, second.id]) {
      const { outcome, reason } = await publishAgain(id)
      assert.deepEqual([outcome, listed(), state()], ['found', lines, ['Not clean', a]], reason)
      assert.match(reason ?? '', /^the comment on the reviews and repairs holds a credential of Worker comment\/login[^]*; it was written without any finding$/)
      assert.ok(
        only().body.includes(`\n- 1 important finding(s) are left out here; they are in the text of \`${first.id}\`.\n`) && !only().body.includes('a line'),
        only().body,
      )
    }
    removeLogin()
    assert.equal((await publishAgain(first.id)).reason, undefined)
    assert.ok(only().body.includes('loses a line'))
  }
  // Two reviews are posted at the same moment, and the pull request has no comment of the Host.
  setGithub((s) => {
    s.prs.find((p: any) => p.number === number).comments.splice(2)
  })
  // A value in the words of the Host itself: nothing is written, not even without the findings.
  const removeWords = registerLogin('words/login', () => ['The Host wrote this from its records'])
  const unwritten = await publishAgain(first.id)
  assert.deepEqual([unwritten.outcome, pull().comments], ['failed', [stranger, signed]])
  assert.match(unwritten.reason!, /^the comment on the reviews and repairs holds a credential of Worker words\/login/)
  removeWords()
  const outcomes = await Promise.all([first.id, second.id].map(publishAgain))
  assert.deepEqual([outcomes.map((one) => one.outcome).sort(), listed()], [['found', 'opened'], lines], 'a comment that was deleted is made once')

  // Very many findings and a long Memory: the Host's thread is free between them, and each finding is shown or counted.
  const memory = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  writeFileSync(memory, Array.from({ length: 300 }, (_, at) => `- Fact ${at}: it stays true and is one line.\n`).join(''))
  const crowd = short(...Array.from({ length: 5_000 }, (_, at) => `important: f-${at}.ts:1: loses a line`))
  // Processor time of this thread, so that a busy machine does not count.
  let [longest, from] = [0, process.threadCpuUsage()]
  const ticks = setInterval(() => {
    const { user, system } = process.threadCpuUsage(from)
    longest = Math.max(longest, (user + system) / 1_000)
    from = process.threadCpuUsage()
  }, 1)
  const started = performance.now()
  // Through the program: what the stand-in does in this process would count too.
  const crowded = await throughProgram(() => review(crowd)).finally(() => clearInterval(ticks))
  rmSync(memory)
  t.diagnostic(`5,000 findings: read and published in ${Math.round(performance.now() - started)} ms, the thread held for at most ${Math.round(longest)} ms`)
  assert.ok(longest < 200, `the thread was held for ${longest} ms`)
  lines.push(['Review', crowded.id, a.slice(0, 12), ': important 5000, minor 0, tests weakened 0'])
  assert.deepEqual([listed(), state()], [lines, ['Not clean', a]])
  const shown = only().body.match(/^- `w-[^`]+`: /gm)!.length
  assert.ok(
    shown > 1 && only().body.includes(`\n- ${5_001 - shown} important finding(s) are left out here; they are in the text of \`${crowded.id}\`.\n`),
    only().body,
  )

  // A repair: its head has a review of an earlier head only. While its publication is not recorded, another one keeps its line.
  const failures = { published: 1_000_000 }
  failWrites(t, failures)
  const repaired = await repair()
  await until(() => only().body.includes(repaired))
  const looks = () => github().calls.filter((c: any) => c.args[1] === 'view' && c.args.at(-1).includes('comments')).length
  const before = looks()
  const waits = work.publish(first.id)
  await until(() => looks() > before)
  failures.published = 0
  await waits
  await publication(repaired)
  lines.push(['Repair', repaired, ownCommit(repaired), ''])
  const b = work.show(repaired)!.candidate!.commit
  assert.deepEqual([listed(), state()], [lines, ['Not reviewed', b]])
  assert.ok(!only().body.includes('loses a line'), 'a finding on an earlier head is not shown')

  // The newest review is of the newest head.
  const third = await review(short('minor: b.ts:1: a word'))
  lines.push(['Review', third.id, b.slice(0, 12), ': important 0, minor 1, tests weakened 0'])
  assert.deepEqual([listed(), state()], [lines, ['Clean', b]])

  // A review of the same head with a login value: its publication fails and says why, and the comment counts it without its findings, also when another one writes it.
  // The value is in the finding as the comment would show it, where the cut at 300 characters parts it, then only with its spaces drawn together, then only as written; the last is in no finding.
  const values = [
    'made-up finding [path outside repository] value-1234567890',
    'made-up finding /etc/login value-1234567890',
    'made-up\tfinding /etc/login value-1234567890',
    'made-up-cookie-@alice-value-1234567890',
  ]
  let value = values[0]!
  const removeLogin = registerLogin('finding/login', () => [value])
  const leaks = await review(`It prints ${values[3]}.\n${short(`important: c.ts:1: prints ${'a word '.repeat(37)}${values[2]}`)}`)
  lines.push(['Review', leaks.id, b.slice(0, 12), ': important 1, minor 0, tests weakened 0'])
  for (value of values) {
    assert.match((await publishAgain(leaks.id)).reason ?? '', /^the review holds a credential of Worker finding\/login; replace/, value)
    assert.ok(!JSON.stringify(work.show(leaks.id)).includes(JSON.stringify(value).slice(1, -1)), `the record of the refusal holds ${value}`)
    for (const again of [false, true]) {
      if (again) assert.equal((await publishAgain(third.id)).outcome, 'found')
      assert.deepEqual([listed(), state()], [lines, ['Not clean', b]])
      assert.ok(
        only().body.includes(`\n- 1 important finding(s) are left out here; they are in the text of \`${leaks.id}\`.\n`) && !only().body.includes('c.ts:1'),
        only().body,
      )
    }
  }
  const [refusal] = leaks.publication!.attempts
  assert.deepEqual([refusal!.outcome, refusal!.comment], ['failed', only().url])
  assert.match(refusal!.reason!, /^the review holds a credential of Worker finding\/login/)
  // When the comment cannot be written either, the reason says both.
  setGithub((s) => {
    s.mode = 'fail-comment'
    s.prs.find((p: any) => p.number === number).comments.splice(2)
  })
  assert.match(
    (await publishAgain(leaks.id)).reason!,
    /^the review holds a credential of Worker finding\/login[^]*; the comment was not written: [^]*commenting failed/,
  )
  setGithub((s) => {
    delete s.mode
  })
  assert.equal((await publishAgain(third.id)).outcome, 'opened')
  removeLogin()
  assert.ok(!JSON.stringify(github()).includes('value-1234567890'))

  // Somebody takes the repair off the branch, then rewrites the branch: publishing it again pushes nothing and says what the head is now.
  const branch = `refs/heads/system/${original.id}`
  const rewritten = await change(original.candidate!, 'rewritten.txt', 'rewritten')
  // The comment has a finding on the first of the two heads: with a login value it is written without any, and the repair says so.
  t.after(registerLogin('repaired/login', () => ['`: `a.ts:3: loses a line']))
  for (const [commit, now, refused] of [
    [a, 'Not clean', true],
    [rewritten.commit, 'Not reviewed', false],
  ] as const) {
    await git(repo, ['push', '--force', 'origin', `${commit}:${branch}`])
    const again = await publishAgain(repaired)
    assert.deepEqual([again.outcome, again.comment], ['found', only().url], again.reason)
    assert.equal(/holds a credential of Worker repaired\/login[^]*; it was written without any finding$/.test(again.reason ?? ''), refused, again.reason)
    assert.deepEqual([(await git(repo, ['ls-remote', 'origin', branch])).split('\t')[0], listed(), state()], [commit, lines, [now, commit]])
  }
  await git(repo, ['push', '--force', 'origin', `${b}:${branch}`])

  // The remote says what the newest head is: the git host can lag behind it, and a remote that does not answer leaves it unknown.
  const human = await change(work.show(repaired)!.candidate!, 'human.txt', 'human')
  await git(repo, ['push', 'origin', `${human.commit}:system/${original.id}`])
  setGithub((s) => {
    s.staleHead = b
  })
  await work.publish(third.id)
  assert.deepEqual(state(), ['Not reviewed', human.commit])
  const url = (await git(repo, ['config', 'remote.origin.url'])).trim()
  await git(repo, ['config', 'remote.origin.url', '/nowhere/at/all'])
  try {
    assert.equal((await publishAgain(third.id)).outcome, 'found')
    assert.deepEqual(state(), ['Not known', undefined])
  } finally {
    await git(repo, ['config', 'remote.origin.url', url])
    setGithub((s) => {
      delete s.staleHead
    })
  }

  assert.equal(
    await newestHead(repo, 'origin', { headRefName: 'gone', headRefOid: b }),
    b,
    'the branch is gone, as after a merge: the last head the git host has',
  )

  // Deleted between the read and the edit: made again. A lost answer: found again.
  setGithub((s) => {
    s.mode = 'delete-before-edit'
  })
  assert.equal((await publishAgain(third.id)).outcome, 'opened')
  assert.deepEqual([listed(), state()], [lines, ['Not reviewed', human.commit]])
  setGithub((s) => {
    s.mode = 'lost-comment'
  })
  const unread = await review('It reads well.\n')
  assert.equal(unread.publication!.attempts[0]!.outcome, 'failed')
  setGithub((s) => {
    delete s.mode
  })
  assert.equal((await publishAgain(unread.id)).outcome, 'found')
  lines.push(['Review', unread.id, human.commit.slice(0, 12), ': numbers unknown'])
  assert.deepEqual([listed(), state()], [lines, ['Not known', human.commit]])

  // The bytes of an earlier review were removed: the others are published, and its numbers are unknown.
  await ctx.artifacts.remove([{ artifact: ctx.artifacts.get(second.result!)!, rule: 'test' }])
  assert.equal((await publishAgain(third.id)).outcome, 'found')
  lines[1]![3] = ': numbers unknown'
  assert.deepEqual(listed(), lines)

  // The Host stopped between the comment on a repair and its record, and somebody pushed since: the commit is on the pull request.
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  const record = ledger.get(repaired) as WorkRecord
  await ledger.put(repaired, { ...record, events: record.events.filter((event) => event.type !== 'published') })
  await ctx.fiber.dispose()
  await start(undefined, [], true)
  const { publication: recovered } = await publication(repaired)
  assert.deepEqual([recovered!.attempts[0]!.outcome, recovered!.attempts[0]!.commit, recovered!.comment], ['found', b, only().url], recovered!.reason)
  assert.deepEqual(listed(), lines)
})

test('the comment on reviews and repairs says clean only of numbers it could read, and has at most 2,500 characters whatever the reviews hold', (t) => {
  const head = 'a'.repeat(40)
  const stateOf = (...reviews: string[]) =>
    /^\*\*(.*?):/m.exec(
      summaryBody(
        reviews.map((text, at) => ({ work: `w-${at}`, head, found: findingsOf(text) })),
        head,
      ),
    )![1]
  for (const [text, state] of [
    [short(), 'Clean'],
    [`Quoted:\n${short('important: a.ts:1: x')}\n${short('minor: a.ts:1: x')}`, 'Clean'],
    [short().replaceAll('\n', '\r\n'), 'Clean'],
    [short().replace(/Merge.*/, '`$&`'), 'Clean'],
    [short().replace('always-asked=none', 'always-asked=merge-rule'), 'Clean'],
    [short().replace('always-asked=none', 'always-asked=check, ci'), 'Clean'],
    [last(0), 'Not known'],
    ['Short findings:\n- none\n', 'Not known'],
    [`Short findings:\n${last(0)}`, 'Not known'],
    [`${short()}One more word.\n`, 'Not known'],
    [short().replace('- none', '- none\nand a line'), 'Not known'],
    [short().replace('always-asked=none', 'always-asked=all'), 'Not known'],
    [short().replace('tests-weakened=0', `tests-weakened=${'9'.repeat(400)}`), 'Not known'],
    // One part names a finding that the other does not.
    [`Short findings:\n- none\n${last(1)}`, 'Not clean'],
    [short('important: a.ts:1: x').replace('important=1', 'important=0'), 'Not clean'],
  ] as const)
    assert.equal(stateOf(text), state, text.slice(0, 200))
  assert.equal(
    findingsOf(short('important: a.ts:1: x', 'important: a.ts:2: y').replace('important=2', 'important=1')).numbers,
    undefined,
    'the two parts name another number',
  )
  assert.deepEqual([stateOf(), stateOf(short(), ''), stateOf('', short('important: a.ts:1: x'))], ['Not reviewed', 'Not known', 'Not clean'])

  // The gate reads the same last line of a text, by the same pattern.
  const readBy = (read: (text: string) => unknown, text: string) => {
    const { mock } = t.mock.method(RegExp.prototype, 'exec')
    try {
      read(text)
    } finally {
      mock.restore()
    }
    return mock.calls
      .filter(({ this: pattern }) => String(pattern).includes('Merge evidence'))
      .map(({ this: pattern, arguments: [line] }) => [String(pattern), line])
  }
  for (const text of [short(), `${short().replaceAll('\n', '\r\n')}\n \n`]) {
    assert.deepEqual(readBy(findingsOf, text), readBy(evidenceOf, text))
    assert.deepEqual(
      readBy(findingsOf, text).map(([, line]) => line),
      [last(0).trim()],
    )
  }

  const finding = (at: number) => `important: packages/work/src/file-${at}.ts:${at}: @someone ${'\u{1F600} `a` <b> '.repeat(at % 40)}`
  const many = findingsOf(`${'A long text. '.repeat(20_000)}\n${short(...Array.from({ length: 5_000 }, (_, at) => finding(at)))}`)
  const wide = findingsOf(short(`important: a.ts:1: ${'x '.repeat(100_000)}`))
  let cleaned = 0
  const clean = (text: string) => {
    cleaned++
    return text
  }
  const entries: Entry[] = Array.from({ length: 60 }, (_, at) =>
    at % 3 === 2
      ? { work: `w-${String(at).padStart(16, '0')}`, head: 'b'.repeat(40) }
      : { work: `w-${String(at).padStart(16, '0')}`, head, found: at % 3 ? wide : many, clean },
  )
  {
    const body = summaryBody(entries, head)
    assert.ok(body.length <= 2_500, `${body.length}`)
    const shown = body.match(/^- `w-\d+`: /gm)!.length
    assert.ok(shown > 1, body)
    assert.match(
      body,
      new RegExp(
        `^- ${20 * 5_001 - shown} important finding\\(s\\) are left out here; they are in the text of \`w-0{16}\`(?:, \`w-\\d{16}\`){3} and other reviews\\.$`,
        'm',
      ),
    )
    const named = body.match(/^- (?:Review|Repair) /gm)!.length
    assert.ok(
      body.includes(`\n- ${60 - named} earlier one(s) are left out here;`) && body.includes(`- Repair \`${entries.at(-1)!.work}\``),
      'the newest keep their line',
    )
  }
  assert.ok(cleaned < 100, 'only what can be shown is made fit to publish')
  // The whole text, to the last character: a review of an earlier head, a repair, a review inside a Work and one with more findings than fit.
  assert.equal(
    summaryBody(
      [
        { work: 'w-1', head: 'b'.repeat(40), found: findingsOf(short('important: a.ts:3: loses a line')), clean: (text) => text },
        { work: 'w-2', head },
        { work: 'w-3.review.1', head, found: findingsOf(short('important: a.ts:4: tells @someone', 'minor: a.ts:9: a name')), clean: (text) => text },
        { work: 'w-4', head, found: findingsOf(short(`important: ${'y'.repeat(1_001)}`)), clean: (text) => text },
      ],
      head,
    ),
    `System Host: the reviews and repairs of this pull request

**Not clean:** 2 of 2 review(s) name an important finding on the newest head \`aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\`.

- Review \`w-1\`, head \`bbbbbbbbbbbb\`: important 1, minor 0, tests weakened 0
- Repair \`w-2\`, head \`aaaaaaaaaaaa\`
- Review \`w-3.review.1\`, head \`aaaaaaaaaaaa\`: important 1, minor 1, tests weakened 0
- Review \`w-4\`, head \`aaaaaaaaaaaa\`: important 1, minor 0, tests weakened 0

Important findings on the newest head:

- \`w-3.review.1\`: \`a.ts:4: tells @someone\`
- 1 important finding(s) are left out here; they are in the text of \`w-4\`.

The Host wrote this from its records; it does not know of a commit pushed since. The whole text of a review is its \`result\`, and that of a repair its \`task\` and report: \`system work show --work <Work ID>\` names them, and \`system artifact read --artifact <Artifact ID>\` opens one. An ID with a dot is an Attempt of the Work before the dot: there the text of a review is the \`output\` of the Attempt.
`,
  )
  // A long finding is cut; one too long to be made fit to publish at a bounded cost is only counted.
  const long = (length: number) => {
    const read: number[] = []
    return {
      body: summaryBody(
        [
          {
            work: 'w-0',
            head,
            found: findingsOf(short(`important: ${'y'.repeat(length)}`)),
            clean: (text) => {
              read.push(text.length)
              return text
            },
          },
        ],
        head,
      ),
      read,
    }
  }
  assert.ok(long(1_000).body.includes(`\n- \`w-0\`: \`${'y'.repeat(300)}…\`\n`), long(1_000).body)
  assert.deepEqual(long(1_001).read, [])
  assert.match(long(1_001).body, /^- 1 important finding\(s\) are left out here; they are in the text of `w-0`\.$/m)
  // A finding is made fit to publish before it is cut: a cut path would no longer be known as one.
  const cut = summaryBody(
    [
      {
        work: 'w-0',
        head,
        found: findingsOf(short(`important: ${'y'.repeat(290)} SECRET-PATH-THAT-GOES-ON`)),
        clean: (text) => text.replace('SECRET-PATH-THAT-GOES-ON', '[path]'),
      },
    ],
    head,
  )
  assert.ok(cut.includes(' [path]') && !cut.includes('SECRET'), cut)
})

test('with nobody left who wrote nothing, a review goes to an Account that wrote an older part, and never to the writer of the newest change', {
  timeout: 300_000,
}, async (t) => {
  await gitHost(t)
  answerHere()
  await ctx.fiber.dispose()
  await start(4, [], true, undefined, 'none/1', ['other'])
  const both = ['develop.implement', 'review.finding']
  type Answer = Awaited<ReturnType<NonNullable<Worker['quota']>>>
  const over = (minutes: number): Answer => ({
    quota: {
      observedAt: new Date().toISOString(),
      windows: { five_hour: { percentUsed: 95, resetsAt: new Date(Date.now() + minutes * 60_000).toISOString() } },
    },
  })
  const removals: (() => void)[] = []
  const clear = () => removals.splice(0).forEach((remove) => void remove())
  /** The Accounts registered now, each with its login and what it says of its quota. */
  const accounts = (...list: [ref: string, answer?: Answer, login?: string][]) => {
    clear()
    for (const [ref, answer, login = `login of ${ref}`] of list)
      removals.push(
        work.registerWorker({
          ref,
          login,
          runtime: 'fake',
          capabilities: both,
          ...(answer === undefined ? {} : { quota: async () => answer }),
          run: (request) => behave.worker(request, ref),
        }),
      )
  }
  t.after(clear)
  const signed = (request: { base?: GitTree; work: string; step: string; attempt: string }, file: string) =>
    change(request.base!, file, 'new\n', `system: ${request.step} of ${request.work}\n\nWork: ${request.work}\nAttempt: ${request.attempt}`)
  const writes = async (request: WorkerRequest): Promise<WorkerResult> => ({
    status: 'succeeded',
    change: await signed(request, `${request.attempt}.txt`),
    report,
  })

  // Written by one Account, then repaired by a second whose Attempt left files at its time limit and by a third that went on from them.
  accounts(['older/1'])
  behave.worker = writes
  const original = await publication((await submit()).work)
  accounts(['cut/1'], ['newest/1'])
  behave.worker = async (request) =>
    request.attempt.endsWith('.1') ? { status: 'failed', reason: 'the time limit', timedOut: true, change: await signed(request, 'cut.txt') } : writes(request)
  const repaired = await publication(
    (await work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('Repair it.'), repairs: original.id } })).work,
  )
  assert.equal(repaired.status, 'succeeded', repaired.reason)
  const [cut, newest] = repaired.steps[0]!.attempts.map(({ worker }) => worker!) as [string, string]
  assert.deepEqual([cut, newest].sort(), ['cut/1', 'newest/1'])

  const release = Promise.withResolvers<void>()
  let hold = false
  behave.worker = async () => {
    const held = hold
    hold = false
    if (held) await release.promise
    return { status: 'succeeded', text: short(), model: 'm' }
  }
  const submitted = async (context: string) => (await work.submit({ workflow: 'review', task: { title: 'Review it', reviews: repaired.id, context } })).work
  const by = (id: string) => work.show(id)!.steps[0]!.attempts.map(({ worker }) => worker)
  const lineOf = (id: string) =>
    github()
      .prs.find((one: any) => one.number === original.publication!.number)
      .comments[0].body.split('\n')
      .find((one: string) => one.includes(id))
  const signedOut: Answer = { unavailable: 'signed-out' }
  const wrote: [string, undefined, string?][] = [
    [cut, undefined],
    [newest, undefined],
    ['twin/1', undefined, `login of ${newest}`],
  ]

  // Everybody who wrote nothing is out, though one of them is back within the hour.
  accounts(...wrote, ['older/1'], ['clean/1', over(10)], ['away/1', signedOut])
  const older = await finished(await submitted('Nobody else is left.'))
  assert.deepEqual([older.status, by(older.id)], ['succeeded', ['older/1']], older.reason)
  await publication(older.id)
  assert.match(lineOf(older.id), /; its Account wrote an older part of the change$/)

  // One that wrote nothing comes first, idle or only busy.
  accounts(...wrote, ['older/1'], ['clean/1'])
  const idle = await publication(await submitted('One is idle.'))
  assert.deepEqual(by(idle.id), ['clean/1'])
  assert.doesNotMatch(lineOf(idle.id), /older part/)
  hold = true
  const first = await submitted('It runs.')
  await until(() => by(first).length > 0)
  const second = await submitted('It waits.')
  await until(() => /clean\/1 runs 1 of 1/.test(work.show(second)!.waiting ?? ''))
  release.resolve()
  await finished(first)
  assert.deepEqual([(await finished(second)).status, by(second)], ['succeeded', ['clean/1']])

  // Only those who wrote the newest change have quota: the review waits for the first other one, also by a Host started since, and for no longer than an hour.
  accounts(...wrote, ['older/1', over(10)], ['clean/1', over(20)])
  const waits = await submitted('All others are out.')
  const awaits = () => until(() => /^the Worker older\/1 for step review, until /.test(work.show(waits)!.waiting ?? ''))
  await awaits()
  await ctx.fiber.dispose()
  removals.length = 0
  await start(4, [], true, undefined, 'none/1', ['other'], false)
  accounts(...wrote, ['older/1', over(10)], ['clean/1', over(20)])
  work.rowsMounted()
  await awaits()
  assert.deepEqual(by(waits), [])
  await work.cancel(waits)
  accounts(...wrote, ['older/1', over(90)], ['clean/1', over(120)], ['away/1', signedOut])
  const failed = await finished(await submitted('All others are out for long.'))
  assert.deepEqual([failed.status, by(failed.id)], ['failed', []])
  for (const [ref] of wrote) assert.ok(failed.reason!.includes(`${ref} (wrote the change under review)`), failed.reason)
  assert.match(failed.reason!, /older\/1 \(over the 80% ceiling until .*clean\/1 \(over the 80% ceiling until .*away\/1 \(signed out\)/)

  // The login of the writer was edited, and another Account has the one it had.
  accounts([newest, undefined, 'another login'], ['moved/1', undefined, `login of ${newest}`], ['older/1', over(90)])
  const edited = await finished(await submitted('The login was edited.'))
  assert.match(edited.reason ?? '', new RegExp(`${newest} \\(wrote the change under review\\), moved/1 \\(wrote the change under review\\), older/1 \\(over`))

  // A record that names no newest writer bars every writer, and so does a commit that names no Attempt.
  accounts(...wrote, ['older/1'])
  const works = ctx.storageDomain.get('system_work')!.table('work')
  const [admission] = (works.get(older.id) as WorkRecord).events
  assert.ok(admission.review!.newest!.includes(cut) && admission.review!.newest!.includes(newest) && !admission.review!.newest!.includes('older/1'))
  const { newest: _, ...review } = admission.review!
  await works.put('w-0000000000000001', { id: 'w-0000000000000001', events: [{ ...admission, at: new Date().toISOString(), review }] })
  await ctx.fiber.dispose()
  removals.length = 0
  await start(4, [], true, undefined, 'none/1', ['other'], false)
  accounts(...wrote, ['older/1'])
  work.rowsMounted()
  assert.match((await finished('w-0000000000000001')).reason!, /older\/1 \(wrote the change under review\)/)
  const allBarred = async (why: string) =>
    assert.match((await finished(await submitted(why))).reason ?? 'it did not fail', /older\/1 \(wrote the change under review\)/, why)
  // Also a record that does not say the login of who wrote it.
  const written = ctx.storageDomain.get('system_work')!.table('work')
  const stored = written.get(repaired.id) as WorkRecord
  const nameless = stored.events.map((event) => (event.type === 'dispatched' ? { ...event, login: undefined } : event))
  await written.put(repaired.id, JSON.parse(JSON.stringify({ ...stored, events: nameless })))
  await allBarred('No login is recorded.')
  await written.put(repaired.id, stored)
  let tip = repaired.candidate!
  for (const [why, message] of [
    ['A Work this Host does not hold wrote last.', 'x\n\nAttempt: w-0123456789abcdef.implement.1'],
    ['A person wrote last.', 'by hand'],
  ] as const) {
    tip = await change(tip, `${message.length}.txt`, 'new\n', message)
    await git(repo, ['push', 'origin', `${tip.commit}:system/${original.id}`])
    await allBarred(why)
  }

  // A repair ends with a change that nobody pushed, and the next one hands the same change in: whoever left it wrote the newest change too.
  const repair = async (worker: string, gives: typeof behave.worker) => {
    accounts([worker])
    behave.worker = gives
    const task = { ...taskObject(`Repair it by ${worker}.`), repairs: original.id }
    return finished((await work.submit({ repository: repo, workflow: 'development', task })).work)
  }
  const kept = await repair('lost/1', async (request) => ({ status: 'failed', reason: 'it broke', change: await signed(request, 'taken.txt') }))
  assert.deepEqual([kept.status, kept.steps[0]!.attempts[0]!.change !== undefined], ['failed', true])
  const taken = await repair('taker/1', async (request) => ({ status: 'succeeded', change: await signed(request, 'taken.txt'), report }))
  await publication(taken.id)
  assert.equal(taken.candidate!.tree, kept.steps[0]!.attempts[0]!.change!.tree)
  behave.worker = async () => ({ status: 'succeeded', text: short(), model: 'm' })
  /** Neither who left the newest change nor who handed it in may review, also when nobody else can; the writer of an older part may. */
  const olderAlone = async (why: string) => {
    accounts(['lost/1'], ['taker/1'], ['older/1', over(90)])
    const none = await finished(await submitted(`${why} Nobody is left.`))
    assert.match(none.reason ?? `read by ${by(none.id)}`, /lost\/1 \(wrote the .*taker\/1 \(wrote the .*older\/1 \(over/, why)
    accounts(['lost/1'], ['taker/1'], ['older/1'])
    const read = await finished(await submitted(why))
    assert.deepEqual([read.status, by(read.id)], ['succeeded', ['older/1']], `${why} ${read.reason}`)
  }
  await olderAlone('A change was taken over.')

  // A clean join with the base branch is no change. Any other merge is one of which nobody can say who wrote it.
  const { remote } = github()
  const dev = (await resolve(remote, 'refs/heads/dev'))!
  t.after(() => git(repo, ['push', '--force', 'origin', `${dev}:dev`]))
  const onDev = await change(await snapshot(repo, dev), 'on-dev.txt')
  const conflicting = await change(onDev, 'taken.txt', 'of dev\n')
  const push = (commit: string, branch: string) => git(repo, ['push', '--force', 'origin', `${commit}:refs/heads/${branch}`])
  const top = taken.candidate!
  const joined = async (other: string, tree?: string) => {
    const own = tree ?? (await git(repo, ['merge-tree', '--write-tree', top.commit, other])).trim()
    const commit = (await git(repo, ['commit-tree', own, '-p', top.commit, '-p', other, '-m', 'Merge dev'])).trim()
    await push(commit, `system/${original.id}`)
    return snapshot(repo, commit)
  }
  await push(onDev.commit, 'dev')
  const clean = await joined(onDev.commit)
  await olderAlone('A clean join.')
  accounts(['older/1'])
  const { failOnce } = faultyGit(t, repo, 'merge-tree')
  failOnce()
  await allBarred('Git cannot say what the join gives.')
  await joined(onDev.commit, (await change(clean, 'by-hand.txt')).tree)
  await allBarred('A person changed a file in the join.')
  await joined((await change(await snapshot(repo, dev), 'aside.txt')).commit)
  await allBarred('A merge of another branch.')
  await push(conflicting.commit, 'dev')
  await joined(conflicting.commit, clean.tree)
  await allBarred('A person cleared a conflict.')
})

test('a review goes first to a free Worker of another Provider than that of the newest change, and waits for none', { timeout: 300_000 }, async (t) => {
  await gitHost(t, false)
  answerHere()
  const boot = async () => {
    await ctx.fiber.dispose()
    await start(4, [], true, undefined, 'none/1', ['other'], false)
  }
  await boot()
  work.rowsMounted()
  const using = (percentUsed: number) => async () => ({
    quota: { observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed, resetsAt: new Date(Date.now() + 600_000).toISOString() } } },
  })
  let removals: (() => void)[] = []
  /** The Accounts registered now, in the order of the settings: each only reads, unless it says more. A ref is used for one case, so that no earlier use orders it. */
  const accounts = (...list: [ref: string, over?: Partial<Worker>][]) => {
    for (const remove of removals) remove()
    removals = list.map(([ref, over]) =>
      work.registerWorker({
        ref,
        runtime: 'fake',
        capabilities: ['review.finding'],
        settle: async () => true,
        ...over,
        run: (request) => behave.worker(request, ref),
      }),
    )
  }
  const writer: Partial<Worker> = { capabilities: ['develop.implement', 'tier.frontier'] }
  const answers = async (request: WorkerRequest): Promise<WorkerResult> =>
    request.produces === 'text'
      ? { status: 'succeeded', text: short(), model: 'm' }
      : {
          status: 'succeeded',
          change: await change(
            request.base!,
            `${request.attempt}.txt`,
            'new\n',
            `system: ${request.step} of ${request.work}\n\nWork: ${request.work}\nAttempt: ${request.attempt}`,
          ),
          report,
        }
  behave.worker = answers
  const by = (id: string, step = 'review') =>
    work
      .show(id)!
      .steps.find((one) => one.id === step)!
      .attempts.map((attempt) => attempt.worker)
  const developed = async (receipt = submit()) => {
    const view = await finished((await receipt).work)
    assert.equal(view.status, 'succeeded', view.reason)
    return view
  }
  const submitted = async (reviews: string, context: string) => (await work.submit({ workflow: 'review', task: { title: 'Review it', reviews, context } })).work
  const readBy = async (reviews: string, why: string) => {
    const view = await finished(await submitted(reviews, why))
    assert.equal(view.status, 'succeeded', `${why}: ${view.reason}`)
    return by(view.id)
  }

  // Inside a development Work, in both ways: the order of the settings alone names the Account of the writer's Provider.
  accounts(['a/1', writer], ['a/2'], ['b/1'])
  const original = await developed()
  assert.deepEqual([by(original.id, 'implement'), by(original.id)], [['a/1'], ['b/1']])
  accounts(['b/2', writer], ['b/3'], ['a/3'])
  const other = await developed()
  assert.deepEqual([by(other.id, 'implement'), by(other.id)], [['b/2'], ['a/3']])

  // A Work of review, also where the Account of the writer's Provider has more headroom; a stand-by stays behind a regular Worker.
  accounts(['a/4', { quota: using(10) }], ['b/4', { quota: using(50) }])
  assert.deepEqual(await readBy(original.id, 'More headroom.'), ['b/4'])
  accounts(['a/5'], ['b/5', { capabilities: [], standby: ['review.finding'] }])
  assert.deepEqual(await readBy(original.id, 'A stand-by.'), ['a/5'])

  // No Account of the other Provider can take it now: it goes at once to another Account of the writer's Provider.
  accounts(['a/6'], ['b/6', { quota: using(95) }])
  assert.deepEqual(await readBy(original.id, 'Out of quota.'), ['a/6'])
  accounts(['a/7'], ['b/7', { quota: async () => ({ unavailable: 'signed-out' }) }])
  assert.deepEqual(await readBy(original.id, 'Signed out.'), ['a/7'])
  accounts(['a/8'], ['b/8'])
  behave.worker = async (request, ref) => (ref === 'b/8' ? { status: 'failed', reason: 'overloaded', unavailable: 'overloaded' } : answers(request))
  assert.deepEqual(await readBy(original.id, 'It is overloaded.'), ['b/8', 'a/8'])
  assert.deepEqual(await readBy(original.id, 'It rests.'), ['a/8'])
  // One with a free place is taken although it runs more; a full one is not waited for.
  accounts(['a/9'], ['b/9', { concurrency: 2 }])
  const release = Promise.withResolvers<void>()
  behave.worker = async (request, ref) => {
    if (ref === 'b/9') await release.promise
    return answers(request)
  }
  const held: string[] = []
  for (const why of ['The first place.', 'The second place.']) {
    held.push(await submitted(original.id, why))
    await until(() => by(held.at(-1)!).length > 0)
  }
  assert.deepEqual(
    held.map((id) => by(id)),
    [['b/9'], ['b/9']],
  )
  assert.deepEqual(await readBy(original.id, 'It is full.'), ['a/9'])
  assert.deepEqual(
    held.map((id) => work.show(id)!.status),
    ['running', 'running'],
  )
  release.resolve()
  for (const id of held) await finished(id)

  // Repaired by another Provider: that of the repair counts, and the one that wrote first does not. Inside a development Work, whose writer is signed out by then:
  accounts(['a/10', writer], ['b/10', writer], ['b/11'], ['b/15'], ['a/11'])
  const findings = ['important: a.ts:1: it is wrong']
  behave.worker = async (request, ref) => {
    if (request.produces === 'text') return { status: 'succeeded', text: short(...findings.splice(0)), model: 'm' }
    return ref === 'a/10' && request.step !== 'implement' ? { status: 'failed', reason: 'signed out', unavailable: 'signed-out' } : answers(request)
  }
  const mended = await developed()
  assert.deepEqual(
    mended.steps.filter((step) => step.kind === 'worker').map((step) => [step.id, by(mended.id, step.id)]),
    [
      ['implement', ['a/10']],
      ['review', ['b/11']],
      ['repair-1', ['a/10', 'b/10']],
      ['review-1', ['a/11']],
    ],
  )
  // And by a Work of its own.
  behave.worker = answers
  accounts(['b/10', writer])
  const repaired = await developed(work.submit({ repository: repo, workflow: 'development', task: { ...taskObject('Repair it.'), repairs: original.id } }))
  await publication(repaired.id)
  accounts(['b/12'], ['a/12'])
  assert.deepEqual(await readBy(repaired.id, 'After the repair.'), ['a/12'])

  // Stopped with the Host, the review of a development Work goes to an Account never asked for it before one that was, whatever their Providers.
  const both = () => accounts(['a/13', writer], ['b/13'], ['a/14'])
  both()
  const begun = Promise.withResolvers<void>()
  behave.worker = async (request) => {
    if (request.produces !== 'text') return answers(request)
    const told = new Promise<WorkerResult>((done) => request.signal.addEventListener('abort', () => done({ status: 'cancelled' }), { once: true }))
    begun.resolve()
    return told
  }
  const stopped = (await submit()).work
  await begun.promise
  await boot()
  removals = []
  behave.worker = answers
  both()
  work.rowsMounted()
  await finished(stopped)
  assert.deepEqual(by(stopped), ['b/13', 'a/14'])

  // When nobody can say who wrote the newest change, the Provider of each writer counts.
  const human = await change(repaired.candidate!, 'human.txt')
  await git(repo, ['push', 'origin', `${human.commit}:system/${original.id}`])
  accounts(['b/16'], ['a/16'], ['c/16'])
  assert.deepEqual(await readBy(repaired.id, 'A person wrote last.'), ['c/16'])
})

test('the verdicts of a review on the criteria are read line by line, one that is wrong or stands twice is left out, and its findings stay the same whatever they say', () => {
  const met = '- 5be90e6d/one: met: a.ts:1'
  const one = { label: '5be90e6d/one', word: 'met', evidence: 'a.ts:1' }
  const unknown = '- 0123abcd/two-b: unknown: its Task was replaced: see the later one'
  const two = { label: '0123abcd/two-b', word: 'unknown', evidence: 'its Task was replaced: see the later one' }
  const cases: [string, string, object[]][] = [
    [
      'each line',
      `Criteria:\n${met}\n- 5be90e6d/three: not-met: b.ts:2\n${unknown}\n`,
      [one, { label: '5be90e6d/three', word: 'not-met', evidence: 'b.ts:2' }, two],
    ],
    ['empty lines, spaces at the end and line ends of Windows', `Criteria:\r\n\r\n${met}  \r\n${unknown}\r\n\r\n`, [one, two]],
    ['no part', '', []],
    ['a part without a line', 'Criteria:\n', []],
    ['no heading', `${met}\n`, []],
    ['another heading', `Criteria\n${met}\n`, []],
    ['a label twice', `Criteria:\n${met}\n${unknown}\n${met.replace(': met', ': not-met')}\n`, [two]],
    ['a label twice, once with another word', `Criteria:\n${met}\n${unknown}\n${met.replace(': met', ': partly')}\n`, [two]],
    ['another word', `Criteria:\n${met.replace(': met', ': Met')}\n${unknown}\n`, [two]],
    ['an ID alone', `Criteria:\n- one: met: a.ts:1\n${unknown}\n`, [two]],
    ['a whole Work ID', `Criteria:\n- w-5be90e6d01234567/one: met: a.ts:1\n${unknown}\n`, [two]],
    ['an ID that is no slug', `Criteria:\n- 5be90e6d/One_: met: a.ts:1\n${unknown}\n`, [two]],
    ['nothing behind the word', `Criteria:\n- 5be90e6d/one: met:  \n- 5be90e6d/three: met\n${unknown}\n`, [two]],
    ['another line between', `Criteria:\n${met}\nIt holds.\n${unknown}\n`, [one, two]],
    ['the part quoted before', `Criteria:\n- 5be90e6d/old: met: x\nCriteria:\n${met}\n`, [one]],
    ['200 characters', `Criteria:\n- 5be90e6d/one: met: ${'x'.repeat(200)}\n`, [{ ...one, evidence: 'x'.repeat(200) }]],
    ['201 characters', `Criteria:\n- 5be90e6d/one: met: ${'x'.repeat(201)}\n`, [{ ...one, evidence: `${'x'.repeat(199)}…` }]],
  ]
  for (const end of [short('minor: b.ts:2: a taste'), short('important: a.ts:1: x')])
    for (const [name, part, verdicts] of cases) {
      const text = `It holds.\n\n${part}${end}`
      assert.deepEqual(partsOf(text).verdicts, verdicts, name)
      assert.deepEqual([findingsOf(text), evidenceOf(text)], [findingsOf(end), evidenceOf(end)], name)
    }
  assert.deepEqual(partsOf(`Criteria:\n${met}\nShort findings:\n- none\n${unknown}\n${last(0)}`).verdicts, [one], 'what stands in the short part is no verdict')
  assert.deepEqual(partsOf(`Criteria:\n${met}\n${last(0)}`).verdicts, [one], 'without a short part')
})
