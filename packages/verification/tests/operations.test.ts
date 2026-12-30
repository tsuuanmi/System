/** The program Workers of the `operations` Workflow, on real repositories and a real `ctx.subprocess`. */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { addWorktree, git, inTurn, type GitTree } from '@system/git'
import type { WorkerRequest, WorkerResult } from '@system/work'
import { crowdedGit } from '../../git/tests/support/crowded-git.ts'
import { operationsWorkers } from '../src/operations.ts'
import { bootTree, hangingFilter, makeRepo, type Tree } from './support/index.ts'

const tmp = mkdtempSync(join(tmpdir(), 'system-operations-tests-'))
process.env.TMPDIR = tmp

let tree: Tree
before(async () => {
  tree = await bootTree()
})
after(async () => {
  await tree.dispose()
  rmSync(tmp, { recursive: true, force: true })
})

const limit = (id: string, bound: object = { max: 5 }) => ({ id, statement: `${id} stays in bounds`, unit: 'ms', ...bound })
const caseOf = (fields: object = {}) => ({ id: 'small', system: 'A small system', limits: [limit('delay')], measure: 'echo {}', faults: 'echo {}', ...fields })
const window = { title: 'Judge the small system', case: 'small', since: '2026-01-01T00:00:00Z', until: '2026-01-02T00:00:00Z' }
/** JSON is a part of YAML, so a case is written as JSON. */
const repoWith = (t: TestContext, text: string) => makeRepo(t, { 'cases/small.yml': text })
let attempts = 0
/**
 * No other run of these tests has it, also one in a process namespace of its own, where process IDs repeat: it is in the
 * marks of the Attempts and in the lengths of the sleeps, so what is found or ended by either is this run's own.
 */
const RUN = randomInt(1e6, 1e7)
const run = (
  step: 'measure' | 'faults' | 'verdict',
  base: GitTree,
  more: Partial<WorkerRequest> = {},
  limitMs?: number,
  subprocess = tree.subprocess,
): Promise<WorkerResult> =>
  operationsWorkers(subprocess, limitMs)
    .find((worker) => worker.ref === `operations/${step}`)!
    .run({
      work: 'w-1',
      attempt: `w-${RUN}.${step}.${++attempts}`,
      step,
      instructions: '',
      task: window,
      base,
      produces: 'text',
      inputs: [],
      signal: new AbortController().signal,
      ...more,
    })
/** The three program steps on one case, as the Workflow runs them. */
async function judge(t: TestContext, fields: object, limitMs?: number): Promise<{ text: string; rows: string[][] }> {
  return judgeAt((await repoWith(t, JSON.stringify(caseOf(fields)))).trees[0]!, limitMs)
}
async function judgeAt(base: GitTree, limitMs?: number, task: Record<string, string> = window): Promise<{ text: string; rows: string[][] }> {
  const inputs = [{ step: 'report', text: 'The report.' }]
  for (const step of ['measure', 'faults'] as const) {
    const result = await run(step, base, { task }, limitMs)
    assert.equal(result.status, 'succeeded', result.reason)
    inputs.push({ step, text: result.text! })
  }
  const { status, text = '', reason } = await run('verdict', base, { inputs, task })
  assert.equal(status, 'succeeded', reason)
  return {
    text,
    rows: text
      .split('\n')
      .filter((line) => line.startsWith('| '))
      .slice(2)
      .map((line) => line.slice(2, -2).split(/(?<!\\) \| /)),
  }
}
const print = (results: object) => `printf '%s\\n' '${JSON.stringify(results)}'`
const matching = (pattern: string): number[] => spawnSync('pgrep', ['-f', pattern], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number)
const exists = (pattern: string): boolean => matching(pattern).length > 0
async function assertCleaned(repository: string): Promise<void> {
  assert.deepEqual(
    readdirSync(tmp).filter((name) => name.startsWith('system-case-')),
    [],
    'no scratch directory is left',
  )
  assert.equal((await git(repository, ['worktree', 'list'])).trim().split('\n').length, 1, 'no worktree is left')
}

test('a case or a window that does not hold is refused, naming the file and the field, before any command runs', async (t) => {
  const marker = join(tmp, 'ran')
  const commands = { measure: `touch ${marker}`, faults: `touch ${marker}` }
  const written = (fields: object) => JSON.stringify(caseOf({ ...commands, ...fields }))
  const refusals: [string, string, RegExp, object?][] = [
    ['a missing case', written({}), /cases\/absent\.yml/, { case: 'absent' }],
    ['a case outside cases/', written({}), /case: .*\.\.\/small/, { case: '../small' }],
    ...[
      'packages/../cases/small.yml',
      './cases/small.yml',
      'packages//cases/small.yml',
      '/packages/x/cases/small.yml',
      'packages/x/small.yml',
      'packages/x/cases/small.json',
    ].map((path): [string, string, RegExp, object] => [
      `the path ${path}`,
      written({}),
      /^case: .* cases\/<id>\.yml.* <directories>\/cases\/<id>\.yml/,
      { case: path },
    ]),
    // The root has a case of this name, which is not read instead.
    ['a missing path', written({}), /^packages\/x\/cases\/small\.yml: could not be read/, { case: 'packages/x/cases/small.yml' }],
    ['no YAML', 'id: [', /cases\/small\.yml: not valid YAML/],
    ['an unknown field', written({ timeout: 5 }), /cases\/small\.yml: timeout: unknown field/],
    ['an unknown field of a limit', written({ limits: [{ ...limit('delay'), colour: 'red' }] }), /cases\/small\.yml: limits\[0\]\.colour: unknown field/],
    ['a repeated limit ID', written({ limits: [limit('delay'), limit('delay')] }), /cases\/small\.yml: limits\[1\]\.id: repeated ID delay/],
    ['neither bound', written({ limits: [limit('delay', {})] }), /cases\/small\.yml: limits\[0\]: .*max.*min.*neither/],
    ['both bounds', written({ limits: [limit('delay', { max: 5, min: 1 })] }), /cases\/small\.yml: limits\[0\]: .*max.*min.*both/],
    ['a bound that is no finite number', written({ limits: [limit('delay')] }).replace('"max":5', '"max":.inf'), /cases\/small\.yml: limits\[0\]\.max: /],
    ['no command', written({ faults: undefined }), /cases\/small\.yml: faults: /],
    ['the ID of another case', written({ id: 'large' }), /cases\/small\.yml: id: /],
    ['a time that is not ISO', written({}), /since: /, { since: 'yesterday' }],
    ['a window that ends before it starts', written({}), /until: /, { until: '2025-01-01T00:00:00Z' }],
  ]
  for (const [what, text, reason, task] of refusals) {
    const { trees } = await repoWith(t, text)
    for (const step of ['measure', 'faults', 'verdict'] as const) {
      const result = await run(step, trees[0]!, { task: { ...window, ...task } })
      assert.equal(result.status, 'failed', `${what}: ${step}`)
      assert.match(result.reason!, reason, what)
      assert.doesNotMatch(result.reason!, /\n/, what)
    }
  }
  assert.equal(existsSync(marker), false, 'no command ran')
})

test('after a stop of the Host `faults` runs again only where its case says that it can, and `measure` always', async (t) => {
  const repeatable = async (fields: object, step: 'measure' | 'faults') => {
    const { status, reason } = await run(step, (await repoWith(t, JSON.stringify(caseOf(fields)))).trees[0]!, { stoppedBefore: true })
    return status === 'succeeded' ? status : reason
  }
  assert.equal(await repeatable({ faultsRepeatable: true }, 'faults'), 'succeeded')
  assert.equal(await repeatable({}, 'measure'), 'succeeded')
  const refusal =
    'cases/small.yml: faults is not run again: a stop of the Host cut this step off, the command may have run in part, and the case does not say `faultsRepeatable: true`; look at what it left, then submit the Task again'
  for (const fields of [{}, { faultsRepeatable: false }]) assert.equal(await repeatable(fields, 'faults'), refusal)
})

test('a limit no command measured is not measured, with the reason, and never met', async (t) => {
  const good = { value: 1, source: 'a log' }
  const cases: [string, string, RegExp][] = [
    ['an error after good output', `${print({ delay: good })}; echo broke >&2; exit 3`, /exit status 3/],
    ['a signal', `${print({ delay: good })}; kill -9 $$`, /ended with exit status 137, as of a command ended by SIGKILL/],
    ['no output', 'true', /no JSON object/],
    ['no JSON', 'echo fine', /no JSON object/],
    ['a list', 'echo "[1]"', /no JSON object/],
    ['JSON that is not the last line', `${print({ delay: good })}; echo done`, /no JSON object/],
    [
      'a last line cut to its valid end',
      `printf 'INVALID%70000s%s' '' '${JSON.stringify({ delay: good })}'`,
      /measure: the last line of its output was not kept whole/,
    ],
    ['a limit left out', 'echo {}', /measure: gave nothing for it; faults: gave nothing for it/],
    ['a limit the case does not have', print({ delay: good, other: good }), /names other, which the case does not have/],
    ['its own reason', print({ delay: { unknown: 'the log is gone' } }), /the log is gone/],
    ['a value and a reason', print({ delay: { ...good, unknown: 'unsure' } }), /not a value with its source/],
    ['a value without a source', print({ delay: { value: 1 } }), /not a value with its source/],
    ['a text for a value', print({ delay: { value: '1', source: 'a log' } }), /not a finite number/],
    ['null for a value', print({ delay: { value: null, source: 'a log' } }), /not a finite number/],
    ['a number beyond all numbers', `echo '{"delay":{"value":-1e999,"source":"a log"}}'`, /not a finite number/],
  ]
  await Promise.all(
    cases.map(async ([what, measure, reason]) => {
      const { rows, text } = await judge(t, { measure })
      assert.equal(rows.length, 1, what)
      assert.match(rows[0]![1]!, reason, what)
      assert.equal(rows[0]![3], 'not measured', what)
      assert.match(text, /The case does not hold: 0 met, 0 broken, 1 not measured/, what)
    }),
  )
  const outlived = join(tmp, 'outlived')
  const slow = await judge(t, { measure: `${print({ delay: good })}; sleep 10; touch ${outlived}` }, 300)
  assert.equal(existsSync(outlived), false, 'the time limit stopped the command')
  assert.match(slow.rows[0]![1]!, /ran longer than 0\.3 s/)
  assert.equal(slow.rows[0]![3], 'not measured')
  // The command ends well and prints a value, but the subprocess service cannot say that nothing of it is left.
  const unsettled = {
    spawn: (spec: Parameters<typeof tree.subprocess.spawn>[0]) => {
      const handle = tree.subprocess.spawn(spec)
      return { done: handle.done, collected: handle.collected, waitForExit: async () => false, terminate() {} }
    },
  } as unknown as typeof tree.subprocess
  const left = await run('measure', (await repoWith(t, JSON.stringify(caseOf({ measure: print({ delay: good }) })))).trees[0]!, {}, undefined, unsettled)
  assert.deepEqual(JSON.parse(left.text!).results, { delay: { unknown: 'left processes that could not be ended' } }, left.reason)
})

test('the case holds only when every limit is met, bounds included, whichever command measured it', async (t) => {
  const limits = [limit('low', { min: 5 }), limit('high', { max: 5 }), limit('twice', { max: 5 })]
  const held = await judge(t, {
    limits,
    measure: print({ low: { value: 5, source: 'a | b\nc' }, twice: { value: 1, source: 'measured' } }),
    // More than is kept of the output comes before the last line.
    faults: `head -c 70000 /dev/zero | tr '\\0' x; echo; ${print({ high: { value: 5, source: 'faults' }, low: { unknown: 'not | here' }, twice: { value: 2, source: 'injected' } })}`,
  })
  assert.match(held.text, /^The case holds: 3 met, 0 broken, 0 not measured\.$/m)
  assert.ok(held.text.endsWith('the report below does not change it.\n\n---\nA Worker wrote the report below.\n\nThe report.'), held.text)
  assert.deepEqual(held.rows, [
    ['low: low stays in bounds (min 5 ms)', '5 ms', 'measure: a \\| b c; faults did not measure it: not \\| here', 'met'],
    ['high: high stays in bounds (max 5 ms)', '5 ms', 'faults: faults', 'met'],
    ['twice: twice stays in bounds (max 5 ms)', '1 ms', 'measure: measured', 'met'],
  ])
  const broken = await judge(t, {
    limits,
    measure: print({ low: { value: 4.9, source: 'a' }, high: { value: 5.1, source: 'a' }, twice: { value: 1, source: 'measured' } }),
    faults: print({ twice: { value: 6, source: 'injected' } }),
  })
  assert.match(broken.text, /The case does not hold: 0 met, 3 broken, 0 not measured/)
  assert.deepEqual(
    broken.rows.map((row) => [row[1], row[3]]),
    [
      ['4.9 ms', 'broken'],
      ['5.1 ms', 'broken'],
      ['6 ms', 'broken'],
    ],
    'of two values the one that breaks the limit counts',
  )
  // Every limit has a value from the other command, and still the case does not hold.
  const all = print({ delay: { value: 1, source: 'a' } })
  for (const [step, other] of [
    ['measure', 'faults'],
    ['faults', 'measure'],
  ] as const) {
    for (const [command, reason] of [
      ['exit 1', 'ended with exit status 1'],
      ['echo fine', 'the last line of its output is no JSON object'],
    ]) {
      const failed = await judge(t, { [step]: command, [other]: all })
      assert.match(failed.text, new RegExp(`^The case does not hold: 1 met, 0 broken, 0 not measured\\. The ${step} command failed: ${reason}\\.$`, 'm'))
    }
  }
})

test('a Task that names the path of a case file has that file read at the pinned commit, not one of the same ID in cases/', async (t) => {
  const value = print({ delay: { value: 1, source: 'a' } })
  const { trees } = await makeRepo(t, {
    'cases/small.yml': JSON.stringify(caseOf({ system: 'The system of the root' })),
    'packages/x/cases/small.yml': JSON.stringify(caseOf({ system: 'The system of package x', measure: value })),
  })
  const { text } = await judgeAt(trees[0]!, undefined, { ...window, case: 'packages/x/cases/small.yml' })
  assert.match(text, /^System: The system of package x$/m)
  assert.match(text, /^The case holds: 1 met, 0 broken, 0 not measured\.$/m)
})

test('neither command sees a process of the machine, and faults gets no way to the serving Host', {
  skip: process.platform === 'darwin' && 'a process namespace needs Linux',
}, async (t) => {
  // A sleep no other process has, written so that the pattern does not match the shell that looks for it.
  const outside = spawn('sleep', [`95${RUN}`])
  t.after(() => outside.kill())
  assert.ok(exists(`sleep 95${RUN}`))
  const look = `pgrep -f 'sleep [9]5${RUN}' > /dev/null; printf '{"delay":{"value":%s,"source":"pgrep"}}' $?`
  for (const command of ['measure', 'faults'])
    assert.deepEqual((await judge(t, { [command]: look })).rows, [['delay: delay stays in bounds (max 5 ms)', '1 ms', `${command}: pgrep`, 'met']])

  const [operator, serving, linked, unlisted, away] = ['operator-', 'serving-', 'linked-', 'unlisted-', 'away-'].map((name) =>
    mkdtempSync(join(tmp, name)),
  ) as [string, string, string, string, string]
  writeFileSync(join(operator, 'file'), '')
  mkdirSync(join(serving, 'bin'))
  const [host, other] = [`host-${RUN}`, `other ${RUN}`]
  const command = join(serving, 'bin', host)
  for (const file of [command, join(away, host)]) writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 })
  // A home and directories of the PATH as an operator may link them; `linked` is as the setup guide links the launcher.
  const [home, alias] = [join(operator, '..', `home-${RUN}`), join(operator, '..', `alias-${RUN}`)]
  symlinkSync(serving, home)
  symlinkSync(join(serving, 'bin'), alias)
  symlinkSync(away, join(serving, 'away'))
  symlinkSync(command, join(linked, host))
  symlinkSync(join(linked, 'nothing'), join(linked, 'broken'))
  writeFileSync(join(linked, other), '#!/bin/sh\necho ran\n', { mode: 0o755 })
  symlinkSync(command, join(unlisted, host))
  chmodSync(unlisted, 0o311)
  t.after(() => chmodSync(unlisted, 0o700))
  const directories = [join(serving, 'bin'), join(home, 'away'), alias, unlisted, 'cases', linked]
  const given = { HOME: operator, DSH_HOME: home, SYSTEM_HOME: home, PATH: [...directories, process.env.PATH].join(':') }
  const saved = Object.keys(given).map((name) => [name, process.env[name]] as const)
  t.after(() => saved.forEach(([name, value]) => (value === undefined ? delete process.env[name] : (process.env[name] = value))))
  Object.assign(process.env, given)
  // How many entries HOME has, whether SYSTEM_HOME is set, whether a command of the serving Host is found, and whether another
  // program beside a link to it runs and a directory of the checkout stays on the PATH. `measure` gets all five.
  const ways = `cd "\${HOME:?}"; printf '{"home":{"value":%s,"source":"ls"},"host":{"value":%s,"source":"printenv"},"path":{"value":%s,"source":"command"},"other":{"value":%s,"source":"other"},"checkout":{"value":%s,"source":"PATH"}}' $(ls -A | wc -l) $(printenv SYSTEM_HOME | wc -l) $(command -v ${host} | wc -l) $('${other}' | wc -l) $(printenv PATH | grep -cE '(^|:)cases:')`
  for (const [step, value] of [
    ['measure', '1 ms'],
    ['faults', '0 ms'],
  ] as const) {
    const { rows } = await judge(t, { limits: ['home', 'host', 'path', 'other', 'checkout'].map((id) => limit(id)), [step]: ways })
    assert.deepEqual(
      rows.map((row) => row.slice(1, 3)),
      [
        [value, `${step}: ls`],
        [value, `${step}: printenv`],
        [value, `${step}: command`],
        ['1 ms', `${step}: other`],
        ['1 ms', `${step}: PATH`],
      ],
    )
  }
})

test('when no process namespace can be made while the Host serves, neither command step succeeds, and the reason says why', {
  skip: process.platform === 'darwin' && 'bubblewrap needs Linux',
}, async (t) => {
  const { repository, trees } = await repoWith(t, JSON.stringify(caseOf()))
  const bin = mkdtempSync(join(tmp, 'bin-'))
  writeFileSync(join(bin, 'bwrap'), '#!/bin/sh\necho "No permissions to create new namespace" >&2\nexit 1\n', { mode: 0o755 })
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  t.after(() => {
    process.env.PATH = path
  })
  // A step that does not succeed gives the Work no text of it, so no verdict is made.
  for (const step of ['measure', 'faults'] as const) {
    const { status, reason = '', text } = await run(step, trees[0]!)
    assert.deepEqual([status, text], ['failed', undefined], step)
    assert.match(reason, /^no process namespace can be made: .*No permissions to create new namespace/)
  }
  await assertCleaned(repository)
})

test('a replacement ref changes neither the case a step reads, the files its command runs from nor what git shows it', async (t) => {
  const files = (max: number, value: number) => ({
    'cases/small.yml': JSON.stringify(
      caseOf({ limits: [limit('delay', { max }), limit('shown', { max })], measure: 'cat out.json', faults: 'git show HEAD:shown.json' }),
    ),
    'out.json': JSON.stringify({ delay: { value, source: `the file that says ${value}` } }),
    'shown.json': JSON.stringify({ shown: { value, source: `the commit that says ${value}` } }),
  })
  const { repository, trees } = await makeRepo(t, files(5, 7), files(500, 8))
  await git(repository, ['update-ref', `refs/replace/${trees[0]!.commit}`, trees[1]!.commit])
  const { rows } = await judgeAt(trees[0]!)
  assert.deepEqual(rows, [
    ['delay: delay stays in bounds (max 5 ms)', '7 ms', 'measure: the file that says 7', 'broken'],
    ['shown: shown stays in bounds (max 5 ms)', '7 ms', 'faults: the commit that says 7', 'broken'],
  ])
})

test('a command and what it started end before the step answers, also when the Attempt is cancelled or waiting for the command fails, and nothing is left', {
  timeout: 300_000,
}, async (t) => {
  // Sleeps no other process has. A session of its own takes one out of the command's process group, and it ignores TERM.
  const naps = { cancelled: `sleep 97${RUN}`, left: `sleep 98${RUN}`, failed: `sleep 99${RUN}` }
  const unmarked = `sleep 96${RUN}`
  // What a failure leaves of them. A command cannot say which they are: it knows a process by another ID than the machine does.
  t.after(() => {
    for (const pid of [...Object.values(naps), unmarked].flatMap(matching)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      }
    }
  })
  const stubborn = (nap: string) => `sh -c 'trap "" TERM; exec ${nap}' > /dev/null 2>&1 &`
  const start = (what: keyof typeof naps) =>
    `perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' ${stubborn(naps[what])} ${naps[what]} & echo started > ${join(tmp, what)}`
  const started = async (what: keyof typeof naps) => {
    for (let waited = 0; !(existsSync(join(tmp, what)) && exists(naps[what])) && waited < 120_000; waited += 20)
      await new Promise((wake) => setTimeout(wake, 20))
    assert.ok(exists(naps[what]), `the command runs: ${what}`)
  }
  // Files left read-only, as a package store does, must not keep the scratch directory.
  const store = 'mkdir "$HOME/store" && touch "$HOME/store/f" && chmod 555 "$HOME/store"'
  // A checkout git no longer knows as its own must not keep its registration.
  const { repository, trees } = await repoWith(
    t,
    JSON.stringify(
      caseOf({
        measure: `${start('cancelled')}; wait`,
        faults: `${start('left')}; env -i ${stubborn(unmarked)} ${store}; rm .git; ${print({ delay: { value: 1, source: 'a' } })}`,
      }),
    ),
  )
  const failing = await repoWith(t, JSON.stringify(caseOf({ measure: `${start('failed')}; wait` })))
  /**
   * The subprocess service, losing a command once it runs: it can neither say how it ended nor end it. Where the service
   * has a systemd scope it ends everything itself, so only here does the settlement of the Attempt show on every machine.
   */
  const lost = async () => {
    throw new Error('the service lost the command')
  }
  const broken = {
    spawn: (spec: Parameters<typeof tree.subprocess.spawn>[0]) => ({
      ...tree.subprocess.spawn(spec),
      done: started('failed').then(lost),
      waitForExit: lost,
      terminate() {},
    }),
  } as unknown as typeof tree.subprocess
  const abort = new AbortController()
  const [stopped, ended, failed] = await Promise.all([
    run('measure', trees[0]!, { signal: abort.signal }).then((result) => ({ ...result, runs: exists(naps.cancelled) })),
    run('faults', trees[0]!).then((result) => ({ ...result, runs: exists(naps.left) || exists(unmarked) })),
    run('measure', failing.trees[0]!, {}, undefined, broken).then((result) => ({ ...result, runs: exists(naps.failed) })),
    started('cancelled').then(() => abort.abort()),
  ])
  assert.deepEqual([stopped.status, stopped.runs], ['cancelled', false], 'nothing runs after a cancel')
  assert.equal(ended.status, 'succeeded', ended.reason)
  assert.deepEqual(JSON.parse(ended.text!).results, { delay: { value: 1, source: 'a' } })
  assert.equal(ended.runs, false, 'nothing runs after the command ended')
  assert.deepEqual([failed.status, failed.reason, failed.runs], ['failed', 'the service lost the command', false], 'nothing runs after waiting failed')
  await assertCleaned(repository)
  await assertCleaned(failing.repository)
})

test('a command step keeps its result when its checkout cannot be deleted, which is reported, and a cancel during the checkout ends it and what it started', async (t) => {
  const { repository, trees } = await repoWith(
    t,
    JSON.stringify(caseOf({ measure: `mkdir held && touch held/file && /bin/chmod 555 held; ${print({ delay: { value: 1, source: 'a' } })}` })),
  )
  // Only another user's file resists the Host's own `chmod`, and a test cannot make one: here that `chmod` does nothing.
  const bin = mkdtempSync(join(tmp, 'bin-'))
  writeFileSync(join(bin, 'chmod'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  const open = () => spawnSync('/bin/chmod', ['-R', 'u+rwX', tmp])
  t.after(() => {
    process.env.PATH = path
    open()
  })
  let reported = ''
  const stderr = t.mock.method(process.stderr, 'write', (text: string) => {
    reported += text
    return true
  })
  const kept = await run('measure', trees[0]!)
  stderr.mock.restore()
  process.env.PATH = path
  assert.equal(kept.status, 'succeeded', kept.reason)
  assert.deepEqual(JSON.parse(kept.text!).results, { delay: { value: 1, source: 'a' } })
  const [scratch] = readdirSync(tmp).filter((name) => name.startsWith('system-case-'))
  assert.ok(reported.includes(`removing ${join(tmp, scratch!)}: EACCES`), reported)
  open()
  rmSync(join(tmp, scratch!), { recursive: true })
  await assertCleaned(repository)

  const { hang, command } = hangingFilter(t, RUN)
  t.after(() => matching(hang).forEach((pid) => process.kill(pid, 'SIGKILL')))
  writeFileSync(join(repository, '.git', 'info', 'attributes'), '* filter=hang\n')
  await git(repository, ['config', 'filter.hang.smudge', command])
  const abort = new AbortController()
  const pending = run('measure', trees[0]!, { signal: abort.signal })
  for (; !exists(hang); await new Promise((wake) => setTimeout(wake, 20))) t.signal.throwIfAborted()
  const since = Date.now()
  abort.abort()
  assert.equal((await pending).status, 'cancelled')
  assert.ok(Date.now() - since < 60_000, `the step ended ${Date.now() - since} ms after the cancel`)
  assert.equal(exists(hang), false)
  await assertCleaned(repository)
})

test('the settlements of Attempts that an earlier Host left, at once in one repository, remove their scratch directories and every registration, whatever is in the place of a directory', {
  timeout: 300_000,
}, async (t) => {
  const { repository, trees } = await repoWith(t, JSON.stringify(caseOf()))
  const [work, step] = [`w-${RUN}`, 'left']
  const [measure, faults] = operationsWorkers(tree.subprocess)
  const leave = async (worker = measure!, whole = true) => {
    const attempt = `${work}.${step}.${++attempts}`
    const scratch = join(tmp, `system-case-${attempt}`)
    mkdirSync(scratch)
    if (whole) await addWorktree(repository, join(scratch, 'work'), trees[0]!.commit)
    // The Host was killed between the registration and the files.
    else await git(repository, ['worktree', 'add', '--detach', '--quiet', '--lock', '--no-checkout', join(scratch, 'work'), trees[0]!.commit])
    // What git takes for this checkout, and would delete, when a link to it has the name.
    const outside = join(tmp, `outside-${attempts}`)
    mkdirSync(join(outside, 'work'), { recursive: true })
    writeFileSync(join(outside, 'work', '.git'), readFileSync(join(scratch, 'work', '.git')))
    return { scratch, outside, settle: () => worker.settle!(attempt, { work, step, produces: 'text', base: trees[0]! }) }
  }
  const [gone, linked, swapped, taken, loosed] = [await leave(), await leave(), await leave(), await leave(), await leave()]
  const left = [await leave(), await leave(faults), await leave(measure, false), gone, linked, swapped, taken, loosed]
  const link = ({ scratch, outside }: typeof gone) => {
    rmSync(scratch, { recursive: true, force: true })
    symlinkSync(outside, scratch)
  }
  for (const { scratch } of [gone, taken]) rmSync(scratch, { recursive: true })
  link(linked)
  link(loosed)
  const asked = crowdedGit(t)
  // Another removal has its turn, and links take the place of one directory and the name of one that is gone, and one link goes, when every settlement has asked for its own.
  let settled!: Promise<unknown[]>
  await inTurn(repository, {}, async () => {
    const before = asked()
    settled = Promise.all(left.map((one) => one.settle()))
    for (; asked() < before + left.length; await new Promise((wake) => setImmediate(wake))) t.signal.throwIfAborted()
    rmSync(loosed.scratch)
    link(swapped)
    link(taken)
  })
  assert.deepEqual(
    await settled,
    left.map(() => true),
  )
  for (const { scratch, outside } of [linked, swapped, taken]) {
    assert.deepEqual(readdirSync(join(outside, 'work')), ['.git'], 'git ran behind no link')
    rmSync(scratch)
  }
  await assertCleaned(repository)
})
