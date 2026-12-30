/**
 * Stands in for GitHub and for what the gate says of it, in the process of the test. `gh` is a small shell script that hands
 * each call over and gives back the answer, so a call starts no Node program. While that process is held, no call is answered.
 */
import { execFileSync } from 'node:child_process'
import { closeSync, constants, mkdirSync, openSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const GATE_GH = join(import.meta.dirname, '..', '..', '..', 'gate', 'tests', 'fixtures', 'gh.ts')
/**
 * The files of a call are named by its process, whose ID an earlier call may have had. Its pipe comes first, held open for
 * both ends, so that no answer comes before its reader.
 */
const GH = `#!/bin/sh
call="$CALLS/$$"
rm -f "$call" && mkfifo "$call" && exec 3<>"$call" || exit 1
printf '%s\\0' "$PPID" "$GH_PROMPT_DISABLED" "$@" > "$call.args"
case "$*" in *' --body-file -') cat > "$call.in";; esac
echo "$$" > "$CALLS/new"
read -r status <&3
[ "$status" = real ] && exec '${process.execPath}' '${GATE_GH}' "$@"
cat "$call.out"
cat "$call.err" >&2
exit "$status"
`
const where = (program: string) => execFileSync('/bin/sh', ['-c', `command -v ${program}`], { encoding: 'utf8' }).trim()
const PROGRAMS = Object.fromEntries(['git', 'mkfifo', 'cat', 'rm'].map((name) => [name, where(name)]))
export const GIT = PROGRAMS.git!

/** What a call ends with: its failure, or its output and status. */
class Failed extends Error {}
const fail = (why: string): never => {
  throw new Failed(why)
}
type Answer = { out?: string; err?: string; status: number | 'real' }

/**
 * The `state` has the `repository`, the runs of `check` on `dev`, the `pulls` by number, the steps that `fail` with what they
 * say, the step whose answer is `lost` after its change was made, the step that does `hang`, and how many reads of a merged pull
 * request (`unread`) or of any (`blind`) fail. `after` has what changes of the state itself once a step was answered. A pull request has what someone else does to it as a step arrives (`before`), once it was
 * answered (`on`) or as it fails (`failing`). A test may change all of it between two runs. `real` hands what the command
 * itself does not ask to the `gh` of the gate's own tests.
 */
export function github(dir: string, state: any) {
  const [bin, calls] = [join(dir, 'bin'), join(dir, 'calls')]
  mkdirSync(bin)
  mkdirSync(calls)
  writeFileSync(join(bin, 'gh'), GH, { mode: 0o755 })
  for (const [name, path] of Object.entries(PROGRAMS)) symlinkSync(path, join(bin, name))
  execFileSync(PROGRAMS.mkfifo!, [join(calls, 'new')])
  const gates: number[] = []
  const writes: string[] = []
  const pids: number[] = []
  const unread: number[] = []
  let release = () => {}
  const released = new Promise<void>((done) => {
    release = done
  })
  const never = new Promise<never>(() => {})

  /** The answer, the lines and the exit status of `packages/gate`. */
  const gate = async (number: string, processes: number[]): Promise<Answer> => {
    gates.push(Number(number))
    const pull = state.pulls[number]
    const { gate, headRefOid } = pull
    if (gate.hang) {
      pids.push(...processes)
      await never
    }
    if (gate.hold) await released
    if (gate.delay) await new Promise((done) => setTimeout(done, gate.delay))
    // What someone else did while the gate ran.
    Object.assign(pull, gate.after)
    if (gate.dev) state.dev = gate.dev
    if (gate.works) state.works = gate.works
    if (gate.fails) return { err: `gate: ${gate.fails}\n`, status: 1 }
    const status = gate.status ?? ({ merge: 0, 'not-yet': 3, ask: 4 } as Record<string, number>)[gate.answer] ?? 0
    return { out: `${[gate.answer, `pull request #${gate.number ?? number} at ${headRefOid}`, ...gate.reasons].join('\n')}\n`, status }
  }

  const { repository } = state
  const at = (oid: string): any => Object.values<any>(state.pulls).find((one) => one.headRefOid === oid) ?? fail('no such commit (HTTP 404)')
  // The fields that `list` and `view` ask for, and no other.
  const view = (pull: any, fields: string) => Object.fromEntries(fields.split(',').map((name) => [name, pull[name]]))
  /** The calls the command makes. Any other is refused, and counts as a write. */
  const steps: [string, RegExp, (subject: string, head: string, more: string) => unknown][] = [
    [
      'list',
      RegExp(`^pr list --repo ${repository} --state open --limit 1000 --json ([\\w,]+)$`),
      (fields) =>
        Object.values<any>(state.pulls)
          .filter((one) => one.state === 'OPEN')
          .map((one) => view({ ...one, ...one.listed }, fields))
          .reverse(),
    ],
    [
      'view',
      RegExp(`^pr view (\\d+) --repo ${repository} --json ((?!comments)[\\w,]+)$`),
      (number, fields) => {
        if (state.blind > 0) {
          state.blind--
          fail('no view')
        }
        if (state.pulls[number].state === 'MERGED' && state.unread) {
          state.unread--
          unread.push(Date.now())
          fail('could not reach github.com')
        }
        return view(state.pulls[number], fields)
      },
    ],
    // What the `--jq` of the call gives.
    [
      'comments',
      RegExp(
        `^pr view (\\d+) --repo ${repository} --json comments --jq \\[\\.comments\\[\\] \\| select\\(\\.body \\| startswith\\((".*")\\) and contains\\((".*")\\)\\) \\| {viewerDidAuthor, authorAssociation}\\] \\| unique$`,
      ),
      (number, title, words) =>
        [
          ...new Set<string>(
            state.pulls[number].comments
              .filter(({ body }: any) => body.startsWith(JSON.parse(title)) && body.includes(JSON.parse(words)))
              .map(({ viewerDidAuthor, authorAssociation }: any) => JSON.stringify({ viewerDidAuthor, authorAssociation })),
          ),
        ].map((one) => JSON.parse(one)),
    ],
    [
      'dev',
      RegExp(`^api --method GET repos/${repository}/commits/heads/dev/check-runs\\?check_name=check&filter=all&per_page=100$`),
      () => ({ check_runs: state.dev }),
    ],
    [
      'checks',
      RegExp(`^api --method GET repos/${repository}/commits/([0-9a-f]{40})/check-runs\\?check_name=check&filter=all&per_page=100$`),
      (oid) => ({ check_runs: at(oid).checks }),
    ],
    ['commit', RegExp(`^api --method GET repos/${repository}/git/commits/([0-9a-f]{40})$`), (oid) => ({ parents: at(oid).parents })],
    [
      'comment',
      RegExp(`^pr comment (\\d+) --repo ${repository} --body-file -$`),
      (number, _, body) => {
        // The longest that GitHub takes.
        if (body.length > 65_536) fail('GraphQL: Body is too long (maximum is 65536 characters)')
        state.pulls[number].comments.push({ body, viewerDidAuthor: true, authorAssociation: 'OWNER' })
      },
    ],
    [
      'written',
      RegExp(`^api --method GET repos/${repository}/issues/(\\d+)/comments\\?per_page=100&since=[0-9TZ:.-]+$`),
      (number) => state.pulls[number].comments.map(({ body }: any) => ({ body })),
    ],
    [
      'ready',
      RegExp(`^pr ready (\\d+) --repo ${repository}$`),
      (number) => {
        if (state.pulls[number].isDraft) state.pulls[number].marks++
        state.pulls[number].isDraft = false
      },
    ],
    // One ID a line, as the `--jq` of the call gives them.
    [
      'marks',
      RegExp(
        `^api --paginate repos/${repository}/issues/(\\d+)/events\\?per_page=100 --jq \\.\\[\\] \\| select\\(\\.event == "ready_for_review"\\) \\| \\.id$`,
      ),
      (number) => Array.from({ length: state.pulls[number].marks }, (_, at) => `${at + 1}\n`).join(''),
    ],
    [
      'undo',
      RegExp(`^pr ready (\\d+) --repo ${repository} --undo$`),
      (number) => {
        if (state.pulls[number].state !== 'OPEN') fail(`Pull request #${number} is closed`)
        state.pulls[number].isDraft = true
      },
    ],
    [
      'merge',
      RegExp(`^pr merge (\\d+) --repo ${repository} --squash --match-head-commit ([0-9a-f]{40})$`),
      (number, head) => {
        const pull = state.pulls[number]
        if (pull.state !== 'OPEN') fail('Pull request is not mergeable: it is closed')
        if (pull.isDraft) fail('Pull request is still a draft')
        if (pull.headRefOid !== head) fail('Head branch was modified. Review and try the merge again.')
        if (state.queued) return
        pull.state = 'MERGED'
        // The merge starts a new check.
        state.dev = []
      },
    ],
    [
      'join',
      RegExp(`^api --method PUT repos/${repository}/pulls/(\\d+)/update-branch -f expected_head_sha=([0-9a-f]{40})$`),
      (number, head) => {
        const pull = state.pulls[number]
        if (pull.headRefOid !== head) fail('gh: expected head sha didn’t match current head ref. (HTTP 422)')
        if (pull.conflict) fail('gh: merge conflict between base and head (HTTP 422)')
        // The merge commit, on which CI has not begun.
        Object.assign(pull, { headRefOid: 'f'.repeat(38) + number.padStart(2, '0'), parents: [{}, {}], checks: [] })
        pull.gate = { answer: 'not-yet', reasons: ['missing: the check `check` did not run on the head'] }
      },
    ],
  ]
  const answer = async (call: string): Promise<Answer> => {
    const [parent = '', prompt, ...args] = readFileSync(`${call}.args`, 'utf8').split('\0').slice(0, -1)
    const pid = Number(call.slice(calls.length + 1))
    if (args[0] === 'gate') return gate(args[1]!, [Number(parent), pid])
    const line = args.join(' ')
    const [step, form, act] = steps.find(([, one]) => one.test(line)) ?? []
    if (!step) {
      if (state.real) return { status: 'real' }
      writes.push(line)
      return fail(`unexpected gh ${line}`)
    }
    if (prompt !== '1') fail('gh would ask a question')
    const [, subject = '', head = '', words = ''] = form!.exec(line)!
    if (['comment', 'ready', 'undo', 'merge', 'join'].includes(step)) writes.push(`${step} ${subject}`)
    if (state.hang === step) {
      pids.push(pid)
      await never
    }
    const pull = state.pulls[subject]
    Object.assign(pull ?? {}, pull?.before?.[step])
    if (state.fail?.[step]) {
      Object.assign(pull ?? {}, pull?.failing?.[step])
      fail(state.fail[step])
    }
    // As `gh` does of one that is no draft: it succeeds, changes nothing and says so.
    const err = step === 'ready' && !pull.isDraft ? `! Pull request ${repository}#${subject} is already "ready for review"\n` : ''
    const found = act!(subject, head, step === 'comment' ? readFileSync(`${call}.in`, 'utf8') : words)
    Object.assign(pull ?? {}, pull?.on?.[step])
    Object.assign(state, state.after?.[step])
    if (state.lost === step) fail('the answer was lost')
    return { out: typeof found === 'string' ? found : found === undefined ? '' : JSON.stringify(found), err, status: 0 }
  }
  // Open for both ends, so that it does not end between two calls.
  const heard = new Socket({ fd: openSync(join(calls, 'new'), constants.O_RDWR | constants.O_NONBLOCK), readable: true, writable: false })
  createInterface({ input: heard }).on('line', async (pid) => {
    const call = join(calls, pid)
    const {
      out = '',
      err = '',
      status,
    } = await answer(call).catch((error: Error): Answer => ({ err: `${error instanceof Failed ? error.message : error.stack}\n`, status: 1 }))
    try {
      writeFileSync(`${call}.out`, out)
      writeFileSync(`${call}.err`, err)
      const reply = openSync(call, constants.O_WRONLY | constants.O_NONBLOCK)
      writeFileSync(reply, `${status}\n`)
      closeSync(reply)
    } catch {
      // The command ended this call, or the test is over.
    }
  })
  return {
    env: { PATH: bin, CALLS: calls },
    /** The pull requests the gate was asked about, the calls that are no read the command makes, and the processes that hang. */
    gates,
    writes,
    pids,
    /** When each read of a merged pull request failed. */
    unread,
    /** Lets a gate that is held answer. */
    release,
    /** One entry for each time a run of the command found the lock taken. */
    waits: () => {
      try {
        return readFileSync(join(calls, 'waits'), 'utf8').split('\n').slice(0, -1)
      } catch {
        return []
      }
    },
    close: () => heard.destroy(),
  }
}
