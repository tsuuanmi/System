/** The review of a pull request, on the Host of [work-host.ts](support/work-host.ts). */
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { operations } from '@system/api'
import { git, resolve, type GitTree } from '@system/git'
import { evidenceOf } from '@system/api/evidence'
import { findingsOf, newestHead, rendersMention, summaryBody, SUMMARY, type Entry } from '../src/publish.ts'
import { answerHere, throughProgram } from './support/gh-here.ts'
import type { WorkRecord } from '../src/record.ts'
import { workflows } from '../src/workflows.ts'
import type { WorkerResult } from '../src/index.ts'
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
  const asked = (shape.steps[0] as { instructions: string }).instructions
  for (const part of [
    /Read the Task, then the change and the code it touches[^.]*, then the reports/,
    /Leave out only what a merge of the base branch brought in without a conflict: a line resolved or edited in the merge is read/,
    /Never take a report's word/,
    /each acceptance criterion/,
    /holds, does not hold or cannot be told/,
    /each rule of the architecture[^.]*change touches and that no test already proves[^.]*`broken`, `kept` or `cannot be judged from what was read`[^.]*document and line[^.]*passage that only describes or proposes is no rule[^.]*passage that requires or forbids is one whatever the status of its document[^.]*change itself rewrites is judged as it stood before[^.]*rewriting is named[^.]*written none/,
    /read what changed since that head[^.]*answer about the written rules that this newer part touches/,
    /broken written rule[^]*`important`[^]*no written rule[^]*at most `minor`/,
    /Run no test file, typecheck or documentation check to confirm what is reported, and do not break code to try the tests\./,
    /one aimed thing[^.]*one named doubt/,
    /what you ran and why, and what it printed/,
    /Start from the table of cases, whose rows stand in the evidence of the criteria in the writer's reports[^.]*look for what it lacks/,
    /A table that is not there, in a report that could have held it, is itself a finding, `minor` because its repair changes no file; the rules and cases that it leaves open are ranked as above\./,
    /compare that with the table\. A rule or a case that can happen and that the table lacks[^.]*is a finding, `important` when it is a rule that matters/,
    /each step the change adds or repairs, ask what a reader sees when it fails or is cancelled halfway[^.]*input is not of the form[^.]*more than the answer can hold, also as many small items[^.]*something else changes the same thing at the same time, arrives out of order or was left by an earlier run, and look for its row in the table\. Name each of these cases that can happen and that neither a test nor the Task answers, also where a row says that it cannot happen/,
    /deleted, skipped, loosened or isolated/,
    /`important`[^]*`minor`/,
    /file and line/,
    /did not look at/,
    /published on the pull request/,
    /path in the repository/,
    /nothing of the Memory/,
    /Do not push, comment or open/,
    /`Short findings:`[^]*`- important: <file>:<line>: <what is wrong>`[^]*`- none`/,
    /last line[^]*`Merge evidence: important=<number>; tests-weakened=<number>; always-asked=<kinds>`/,
    /`credentials`[^]*`permissions`[^]*`check`[^]*`dependency`[^]*`none`/,
  ])
    assert.match(asked, part)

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
  setGithub((s) => {
    s.users = ['someone', 'alice']
  })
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

  // What the Worker was given.
  const request = seen.worker.findLast((r) => r.step === 'review')!
  assert.equal(request.produces, 'text')
  assert.equal(request.base!.commit, human.commit)
  assert.equal('check' in request, false)
  assert.match(request.instructions, /context:\nLook at the tests\./)
  assert.match(request.stepInstructions!, /^You review a pull request you did not write/)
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
  const renders = () => github().calls.filter((c: any) => c.args[0] === 'api' && c.args[1] === 'markdown' && c.input.text.startsWith(SUMMARY))
  assert.deepEqual(
    renders().map((c: any) => c.args),
    [['api', 'markdown', '--input', '-']],
    'the comment is rendered once before it is posted',
  )
  assert.deepEqual([renders()[0].input.mode, renders()[0].input.context], ['gfm', 'test/project'])
  assert.equal(renders()[0].input.text, comment.body, 'the body that would be posted was rendered')
  assert.ok(
    renders().every((c: any) => c.args.every((a: string) => !a.includes('someone'))),
    'the text is no argument',
  )
  assert.equal(view.publication!.comment, comment.url)
  assert.equal(view.publication!.number, number)
  const before = pr().comments.length
  await Promise.all([work.publish(done.id), work.publish(done.id)])
  assert.equal(pr().comments.length, before, 'posting again posts nothing')

  // A mention the rewriting cannot make inert, which the git host renders as a link, is posted as code; a failed rendering posts nothing.
  behave.worker = async () => {
    setGithub((s) => {
      s.mode = 'fail-render'
    })
    return { status: 'succeeded', text: short('important: a.ts:1: ask @someone and &#64;alice'), model: 'm' }
  }
  const live = await finished((await review({ context: 'Live.' })).work)
  const unposted0 = await posted(live.id)
  assert.equal(unposted0.publication!.attempts[0]!.outcome, 'failed')
  assert.match(unposted0.publication!.reason!, /rendering failed/)
  assert.equal(mine(live.id).length, 0, 'nothing is posted when the rendering fails')
  setGithub((s) => {
    delete s.mode
  })
  await work.publish(live.id) // the automatic post may still be finishing
  assert.notEqual((await work.publish(live.id)).publication!.attempts.at(-1)!.outcome, 'failed')
  const [asCode] = mine(live.id)
  assert.ok(
    asCode.body.includes('shown as written, because rendered it would notify') &&
      asCode.body.includes(`\n- \`${live.id}\`: \`a.ts:1: ask @someone and &#64;alice\`\n`),
    asCode.body,
  )
  assert.ok(
    renders().some((c: any) => c.input.text.includes(`\n- \`${live.id}\`: a.ts:1: ask \`@someone\` and &#64;alice\n`)),
    'the usual form was asked about first, with its mention inert',
  )
  assert.equal(await rendersMention('test/project', asCode.body), false, 'the code renders no mention link')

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
      `\n- \`${newer.work}\`: a.ts:1: Quote: [line of the Memory] And "[line of the Memory]" too. Short line stays, and reviewers read the tests first.\n`,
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
  const hour = Date.now() + 60 * 60_000
  const clock = t.mock.method(Date, 'now', () => hour)
  const [late, old] = await repairAgain('Repair it an hour later.')
  clock.mock.restore()
  assert.deepEqual([late.steps[0]!.attempts[0]!.worker, old?.commit], ['second/1', landed.candidate!.commit], 'the session is gone on in whatever its age')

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
  const later = await publication((await write('later/1', foreign.commit)).id)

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

test('a review goes to a login that has not read the same head of the pull request before one that reads or read it, and to that one when it is the only one', {
  timeout: 300_000,
}, async (t) => {
  await gitHost(t)
  answerHere()
  await ctx.fiber.dispose()
  await start(4, [], true)
  const originals = [await publication((await submit()).work), await publication((await submit()).work)]
  const [original, other] = originals as [(typeof originals)[0], (typeof originals)[0]]
  const held = Promise.withResolvers<void>()
  t.after(() => held.resolve())
  /** By its quota the first login is preferred to the second; each has places left. */
  const reader = (ref: string, login: string, percentUsed: number) => {
    const remove = work.registerWorker({
      ref,
      login,
      runtime: 'fake',
      concurrency: 4,
      capabilities: ['review.finding'],
      quota: async () => ({ quota: { observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed } } } }),
      run: (request) => behave.worker(request, ref),
    })
    t.after(remove)
    return remove
  }
  const removeFirst = reader('first/1', 'one', 5)
  const removeSecond = reader('second/1', 'two', 60)
  let serial = 0
  const review = async (of = original) => (await work.submit({ workflow: 'review', task: { title: `Read ${++serial}`, reviews: of.id } })).work
  const readBy = (id: string) => work.show(id)!.steps[0]!.attempts[0]?.worker
  const ended = async (id: string) => {
    await finished(id)
    return readBy(id)
  }
  const push = async (file: string) => {
    const { commit } = await change(original.candidate!, file)
    for (const { id } of originals) await git(repo, ['push', '--force', 'origin', `${commit}:system/${id}`])
  }

  behave.worker = async () => ({ status: 'failed', reason: 'nothing' })
  assert.equal(await ended(await review()), 'first/1')
  behave.worker = async () => ({ status: 'succeeded', text: short(), model: 'm' })
  assert.equal(await ended(await review()), 'first/1', 'an Attempt without a result does not count')
  await push('second-head.txt')
  assert.equal(await ended(await review()), 'first/1', 'a review of another head does not count')
  assert.equal(await ended(await review()), 'second/1', 'given after the first had ended')

  // Two reviews together, while the second login runs more: reviews of another pull request at the same head, which do not count.
  await push('third-head.txt')
  behave.worker = async () => {
    await held.promise
    return { status: 'succeeded', text: short(), model: 'm' }
  }
  removeFirst()
  const load = [await review(other), await review(other)]
  await until(() => load.every((id) => readBy(id) === 'second/1'))
  const firstAgain = reader('first/1', 'one', 5)
  const together = await Promise.all([review(), review()])
  await until(() => together.every((id) => readBy(id) !== undefined))
  assert.deepEqual(together.map(readBy).sort(), ['first/1', 'second/1'], 'given together')
  held.resolve()
  await Promise.all([...load, ...together].map(finished))

  removeSecond()
  firstAgain()
  reader('renamed/1', 'one', 5)
  const removeThird = reader('third/1', 'three', 60)
  assert.equal(await ended(await review()), 'third/1', 'the login counts, whatever the ref it read under')
  removeThird()
  assert.equal(await ended(await review()), 'renamed/1', 'the only login takes a further review')
})

test('an ended Work of the Workflow `diff-review`, which this release cannot run, is listed and shown as it was, and counts nowhere as a review', {
  timeout: 300_000,
}, async (t) => {
  await gitHost(t)
  answerHere()
  await ctx.fiber.dispose()
  await start(4, [], true)
  const original = await publication((await submit()).work)
  const { number, url, repository } = original.publication!
  /** By its quota the reviewer is preferred to the reader of the diff. */
  const readers = () => {
    for (const [ref, percentUsed] of [
      ['reviewer/1', 5],
      ['muse-website/1', 60],
    ] as const)
      t.after(
        work.registerWorker({
          ref,
          runtime: 'fake',
          capabilities: ['review.finding'],
          quota: async () => ({ quota: { observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed } } } }),
          run: async () => ({ status: 'succeeded', text: short(), model: 'm' }),
        }),
      )
  }
  readers()
  const review = async (title: string) => publication((await work.submit({ workflow: 'review', task: { title, reviews: original.id } })).work)
  const comment = () => github().prs.find((p: any) => p.number === number).comments[0].body
  const reviewed = await review('Read it')
  assert.equal(reviewed.steps[0]!.attempts[0]!.worker, 'reviewer/1')
  const before = comment()
  assert.match(before, /^\*\*Clean:\*\* none of 1 review/m)

  // The record as a release that had the Workflow wrote it: one lane answered, the other failed, and that Host stopped before it could post them.
  const at = '2026-12-27T00:00:00.000Z'
  const id = 'w-stored-reading'
  const put = async (kind: string, text: string) => (await ctx.artifacts.putText({ kind, text, work: id })).id
  const [task, diff, output] = [
    await put('task', JSON.stringify({ title: 'Read the diff', reviews: original.id })),
    await put('diff', 'This text holds the Task of a change and then its whole diff.\n'),
    await put('text', 'Short findings:\n- important: added.txt:1: it is wrong\n'),
  ]
  const lanes = ['readings-1', 'readings-2']
  const reads = lanes.map((lane) => `${lane}.read`)
  const line = { kind: 'line', required: true }
  const stored = {
    id,
    events: [
      {
        type: 'admitted',
        at,
        key: id,
        request: id,
        task,
        project: 'named',
        workflow: {
          id: 'diff-review',
          version: 1,
          task: { title: line, reviews: line },
          steps: reads.map((step) => ({ id: step, kind: 'worker', capability: 'review.diff', produces: 'text', instructions: 'Read it.' })),
          pools: [{ id: 'readings', min: 1, members: lanes.map((lane, index) => ({ lane, steps: [reads[index]] })) }],
        },
        review: {
          work: original.id,
          number,
          url,
          repository,
          head: original.candidate,
          mergeBase: original.base!.commit,
          evidence: diff,
          writers: ['fake/1'],
        },
      },
      { type: 'dispatched', at, step: reads[0], attempt: `${id}.${reads[0]}.1`, worker: 'chatgpt-website/1' },
      { type: 'dispatched', at, step: reads[1], attempt: `${id}.${reads[1]}.1`, worker: 'muse-website/1' },
      { type: 'observed', at, step: reads[0], attempt: `${id}.${reads[0]}.1`, status: 'failed', reason: 'a server fault' },
      { type: 'observed', at, step: reads[1], attempt: `${id}.${reads[1]}.1`, status: 'succeeded', output, model: 'm' },
      { type: 'terminal', at, status: 'succeeded', reason: 'the pool readings went on with 1 of 2 reports, 1 missing: readings-1' },
    ],
  }
  const ledger = () => ctx.storageDomain.get('system_work')!.table('work')
  await ledger().put(id, stored)
  await ctx.fiber.dispose()
  const said = t.mock.method(process.stderr, 'write')
  await start(4, [], true)
  readers()

  const view = operations['work.show'].result.parse(work.show(id))
  assert.deepEqual([view.status, view.workflow, 'result' in view], ['succeeded', { id: 'diff-review', version: 1 }, false])
  assert.deepEqual(view.reviews, { work: original.id, number, url, head: original.candidate!.commit, mergeBase: original.base!.commit, diff })
  assert.deepEqual(
    view.steps.map(({ state, attempts }) => [state, attempts[0]!.output]),
    [
      ['failed', undefined],
      ['succeeded', output],
    ],
  )
  const row = operations['work.list'].result.parse({ works: await every() }).works.find((one) => one.id === id)
  assert.deepEqual([row?.workflow, row?.status, row?.title, row?.reviews], ['diff-review', 'succeeded', 'Read the diff', { number, url }])

  await assert.rejects(work.publish(id), refused(/only a review that succeeded is posted/))
  const lines = said.mock.calls.map((call) => String(call.arguments[0]))
  said.mock.restore()
  assert.deepEqual(
    lines.filter((one) => one.includes(id)),
    [],
    'a start does not try to post it',
  )
  await work.publish(reviewed.id)
  assert.equal(comment(), before, 'the comment names the one review and is as it was')
  const next = await review('Read it again')
  assert.equal(next.steps[0]!.attempts[0]!.worker, 'muse-website/1', 'who only read the diff has not reviewed the head')
  assert.match(comment(), /^\*\*Clean:\*\* none of 2 review/m)

  // A repair of the same head is given the reviews of it and nothing of the reading.
  behave.worker = async (request) => ({ status: 'succeeded', change: await change(request.base!, 'repaired.txt') })
  const repaired = await publication(
    (await work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair it.'), repairs: original.id } })).work,
  )
  assert.equal(repaired.base!.commit, view.reviews!.head)
  const { reviews, works } = seen.worker.find((request) => request.work === repaired.id)!.record!
  assert.deepEqual(
    [...reviews.matchAll(/^Review Work (\S+) by/gm)].map(([, name]) => name),
    [reviewed.id, next.id],
  )
  assert.ok(![reviews, works].some((text) => text.includes(id) || text.includes('it is wrong')), `${reviews}${works}`)
  assert.deepEqual(ledger().get(id), stored, 'its record is as that release wrote it')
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
  assert.ok(only().body.includes(`\n- \`${first.id}\`: a.ts:3: loses a line\n`))
  assert.deepEqual(
    [first.id, second.id].map((id) => work.show(id)!.publication!.comment),
    [only().url, only().url],
  )
  // The finished comment is read for a login value too, in both forms: here one that only the usual form holds, then one that only the other holds. It is then written without any finding, whichever review writes it.
  for (const value of ['`: a.ts:3: loses a line', 'This text is shown as written']) {
    const removeLogin = registerLogin('comment/login', () => [value])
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
  // Its comment is first written without any finding, for a value that only the other form holds, and the repair says so.
  const removeForm = registerLogin('form/login', () => ['This text is shown as written'])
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
  const {
    attempts: [firstTry],
    comment,
    reason,
  } = work.show(repaired)!.publication!
  assert.deepEqual([firstTry!.outcome, firstTry!.reason, comment], ['found', reason, only().url])
  assert.match(reason ?? '', /^the comment on the reviews and repairs holds a credential of Worker form\/login[^]*; it was written without any finding$/)
  removeForm()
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
    s.mode = 'fail-render'
    s.prs.find((p: any) => p.number === number).comments.splice(2)
  })
  assert.match(
    (await publishAgain(leaks.id)).reason!,
    /^the review holds a credential of Worker finding\/login[^]*; the comment was not written: [^]*rendering failed/,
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
  for (const [commit, now] of [
    [a, 'Not clean'],
    [rewritten.commit, 'Not reviewed'],
  ] as const) {
    await git(repo, ['push', '--force', 'origin', `${commit}:${branch}`])
    const again = await publishAgain(repaired)
    assert.deepEqual([again.outcome, again.comment], ['found', only().url], again.reason)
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
  for (const asWritten of [false, true]) {
    const body = summaryBody(entries, head, asWritten)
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
  const whole = (asWritten: boolean) =>
    summaryBody(
      [
        { work: 'w-1', head: 'b'.repeat(40), found: findingsOf(short('important: a.ts:3: loses a line')), clean: (text) => text },
        { work: 'w-2', head },
        { work: 'w-3.review.1', head, found: findingsOf(short('important: a.ts:4: tells @someone', 'minor: a.ts:9: a name')), clean: (text) => text },
        { work: 'w-4', head, found: findingsOf(short(`important: ${'y'.repeat(1_001)}`)), clean: (text) => text },
      ],
      head,
      asWritten,
    )
  const pinned = (note: string, finding: string) => `System Host: the reviews and repairs of this pull request

**Not clean:** 2 of 2 review(s) name an important finding on the newest head \`aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\`.

${note}- Review \`w-1\`, head \`bbbbbbbbbbbb\`: important 1, minor 0, tests weakened 0
- Repair \`w-2\`, head \`aaaaaaaaaaaa\`
- Review \`w-3.review.1\`, head \`aaaaaaaaaaaa\`: important 1, minor 1, tests weakened 0
- Review \`w-4\`, head \`aaaaaaaaaaaa\`: important 1, minor 0, tests weakened 0

Important findings on the newest head:

- \`w-3.review.1\`: ${finding}
- 1 important finding(s) are left out here; they are in the text of \`w-4\`.

The Host wrote this from its records; it does not know of a commit pushed since. The whole text of a review is its \`result\`, and that of a repair its \`task\` and report: \`system work show --work <Work ID>\` names them, and \`system artifact read --artifact <Artifact ID>\` opens one. An ID with a dot is an Attempt of the Work before the dot: there the text of a review is the \`output\` of the Attempt.
`
  assert.equal(whole(false), pinned('', 'a.ts:4: tells `@someone`'))
  assert.equal(
    whole(true),
    pinned('This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.\n\n', '`a.ts:4: tells @someone`'),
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
  assert.ok(long(1_000).body.includes(`\n- \`w-0\`: ${'y'.repeat(300)}…\n`), long(1_000).body)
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
