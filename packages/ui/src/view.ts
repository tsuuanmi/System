/**
 * What the page shows, made from the answers of a Host. A pure function: it asks nothing and keeps nothing.
 * A failed `status` means System could not be read; any other operation that failed leaves its part empty and adds one
 * line to `unknown`, because an older Host lacks some operations.
 */
import type { OperationName, Result } from '@system/api'
import type { Named, Names } from './names.ts'

/** The answer to one operation, or why there is none. */
export type Answer<N extends OperationName> = { result: Result<N> } | { failed: string }

export interface Answers {
  status: Answer<'status'>
  host: Answer<'host.status'>
  workers: Answer<'worker.list'>
  research: Answer<'research.list'>
  works: Answer<'work.list'>
  /** `work.show` of running Works, with the ID each was asked for. */
  shown: [id: string, answer: Answer<'work.show'>][]
  /** What the operator's names file holds; absent when none was given. */
  names?: Names
}

/** The runtimes whose Workers are programs of the Host, not Accounts. */
const PROGRAMS = ['citations', 'engineering']

export function view(answers: Answers) {
  if ('failed' in answers.status) throw new Error(answers.status.failed)
  const status = answers.status.result
  const unknown: string[] = []
  const got = <N extends OperationName>(name: string, answer: Answer<N>): Result<N> | undefined => {
    if ('result' in answer) return answer.result
    unknown.push(`${name}: ${answer.failed}`)
  }
  const host = got('host.status', answers.host)
  const workers = got('worker.list', answers.workers)?.workers ?? []
  const research = got('research.list', answers.research)?.results ?? []
  const works = new Map(got('work.list', answers.works)?.works.map((work) => [work.id, work]))

  /** For each running Work that was shown: the step that runs, whether an Attempt does, and their Workers. */
  const shown = new Map(answers.shown.flatMap(([id, answer]) => {
    const work = got(`work.show ${id}`, answer)
    if (!work) return []
    const running = work.steps.flatMap((step) => step.attempts.filter((attempt) => attempt.status === 'running'))
    return [[id, { step: work.steps.find((step) => step.state === 'running')?.id, busy: running.length > 0, workers: [...new Set(running.flatMap(({ worker }) => worker ?? []))] }] as const]
  }))

  for (const one of status.pullRequests.items) if (one.unknown !== undefined) unknown.push(`pull requests of ${one.repository}: ${one.unknown}`)
  if (status.todo.unknown !== undefined) unknown.push(`work lists: ${status.todo.unknown}`)
  // Notes that do not tell are named here and are nothing asked.
  for (const one of status.operator.asked.items) if (one.unknown !== undefined) unknown.push(`notes of ${one.project}: ${one.unknown}`)
  if (status.operator.asked.unknown !== undefined) unknown.push(`notes: ${status.operator.asked.unknown}`)
  const pulls = status.pullRequests.items.flatMap((one) => (one.open?.items ?? []).map((pull) => ({ repository: one.repository, ...pull })))

  // `status` does not say which repository a Project has, so a number alone is sure only when there is just one.
  const sole = status.pullRequests.items.length === 1 && !status.pullRequests.omitted

  /** The pull requests a `because` names: `#41`, or `owner/name#41` for one of another repository than the Project's. */
  const pullsIn = (because: string) => {
    // Not `item#41`, and not a number that `status` cut, which ends with "…". The page splits a `because` by the same rule.
    const named = new Map([...because.matchAll(/(?<![\w./#-])([\w.-]+\/[\w.-]+)?#(\d+)(?![\d…])/g)].map(([text, repository, number]) => [text, { repository, number: Number(number) }]))
    return [...named].map(([ref, { repository, number }]) => {
      const open = pulls.filter((pull) => pull.number === number && (repository === undefined ? sole : pull.repository === repository))
      return { ref, number, ...(open.length === 1 ? { url: open[0]!.url } : {}) }
    })
  }

  const tasks = status.todo.items.flatMap(({ project, list }) => (list?.items ?? []).map(({ id, title, when, state, because }) => ({
    project, id, title, when, because,
    // Words of the list, not of a Work or a pull request.
    byHand: state === 'waiting' || /^done on [^,]+, says the list/.test(because) || undefined,
    column: state === 'to do' ? 'todo' as const : state !== 'in progress' ? state : because.endsWith('nothing further is linked') ? 'stalled' as const : 'progress' as const,
    workers: [...new Set((because.match(/w-[0-9a-f]{16}/g) ?? []).flatMap((work) => shown.get(work)?.workers ?? []))],
    pulls: pullsIn(because),
  })))

  const signedOutSince = new Map(status.accounts.items.flatMap((one) => (one.signedOutSince === undefined ? [] : [[one.account, one.signedOutSince] as const])))
  const reasonOf = (id: string) => works.get(id)?.reason ?? status.ended.failures.items.find((group) => group.works.items.includes(id))?.reason
  const { asked } = status.operator
  const { submitted, schedules: scheduled } = status.ended
  const named = answers.names && 'result' in answers.names ? answers.names.result : new Map<string, Named>()

  const running = status.running.items.map(({ id, title, project, admittedAt, waiting }) => {
    const read = shown.get(id)
    // A Work that was not read one by one may "wait" for the Worker that runs it: then that is its step and Worker.
    const [, worker, step] = (!read && /^the Worker (?:(\S+) )?on step (\S+)$/.exec(waiting ?? '')) || []
    // Or for the Check by its name, which may be running: only a Work read one by one tells.
    const atCheck = !read && waiting?.startsWith('the Check "')
    return { id, title, project, since: admittedAt, step: atCheck ? 'check' : read?.step ?? step, workers: read?.workers ?? (worker ? [worker] : []), waiting: read?.busy || step || atCheck ? undefined : waiting, atCheck: atCheck || undefined }
  })
  const accounts = workers.filter(({ runtime }) => !PROGRAMS.includes(runtime))
  // A label stands for an Account only: another key of the names file, such as a branch name, rewrites no text.
  const refs = new Set([...accounts.map(({ ref }) => ref), ...signedOutSince.keys(), ...status.operator.signedOut.items.map(({ account }) => account), ...running.flatMap((one) => one.workers)])

  return {
    at: status.at,
    host: {
      ready: status.host.ready,
      release: /^[0-9a-f]{40}$/.test(status.host.release) ? status.host.release.slice(0, 7) : status.host.release,
      problems: problemsOf(status.host),
    },
    projects: [...new Set([...status.todo.items, ...asked.items, ...status.running.items].flatMap(({ project }) => project ?? []))],
    // Questions newest first; after them the items that tell no time, in the order of `status`.
    asked: asked.items.flatMap(askedIn).sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')),
    askedLeft: asked.omitted,
    askedUnknown: asked.unknown !== undefined || undefined,
    signedOut: status.operator.signedOut.items,
    running,
    runningLeft: status.running.omitted,
    ended: {
      since: status.ended.since,
      succeeded: submitted.succeeded + scheduled.succeeded,
      failed: submitted.failed + scheduled.failed,
      notPublished: submitted.notPublished + scheduled.notPublished,
      reasons: status.ended.failures.items.map(({ reason, count }) => ({ reason, count })),
      latest: status.ended.latest.items.flatMap(({ id, title, project, status: how, endedAt, reason }) => (how === 'succeeded' ? [] : [{ id, title, project, at: endedAt, status: how, reason: reason ?? reasonOf(id) }])),
    },
    tasks,
    tasksLeft: Object.fromEntries(status.todo.items.flatMap(({ project, list }) => (list?.omitted ? [[project, list.omitted]] : []))),
    tasksUnknown: Object.fromEntries(status.todo.items.flatMap((one) => (one.unknown === undefined ? [] : [[one.project, one.unknown]]))),
    accounts: accounts.map(({ ref, state, until, quota, quotaCeilingPercent: ceiling }) => ({
      ref,
      // `status` keeps the time until a sign-in succeeds, so such an Account waits for the operator.
      state: signedOutSince.has(ref) ? 'signed-out' as const : state,
      until,
      signedOutSince: signedOutSince.get(ref),
      email: named.get(ref)?.email,
      resets: named.get(ref)?.resets,
      // Apart from those of the names file, which the server puts on again after an edit of it.
      freeResets: quota?.resets,
      // The percent used at which System gives the Account no new Work; at 100 there is nothing to mark.
      ceiling: ceiling !== undefined && ceiling < 100 ? ceiling : undefined,
      windows: Object.entries(quota?.windows ?? {}).map(([name, { percentUsed, resetsAt }]) => ({ name, used: percentUsed, resetsAt, readAt: quota!.observedAt })),
    })),
    schedules: (host?.schedules ?? []).map(({ name, nextAt, last, reason, trouble }) => {
      const work = last && works.get(last.work)
      return { name, title: work?.title, project: work?.project, nextAt, reason, last: last?.status, troubles: (trouble ?? []).map(({ message }) => message) }
    }),
    results: research.map(({ work, title, project, admittedAt, status, evidence, conclusion }) => ({ id: work, title, project, at: admittedAt, status, evidence, conclusion })),
    pulls: pulls.map(({ repository: _, ...pull }) => pull),
    /** What `status` left out of the open pull requests and of the Projects' task lists. */
    pullsLeft: {
      count: status.pullRequests.items.reduce((sum, one) => sum + (one.open?.omitted ?? 0), 0),
      atLeast: status.pullRequests.omitted > 0 || status.pullRequests.items.some((one) => one.open?.atLeast),
      repositories: status.pullRequests.omitted,
    },
    listsLeft: status.todo.omitted,
    /** Where these are set, an empty list does not say that there is none. */
    listsUnknown: status.todo.unknown !== undefined || undefined,
    schedulesUnknown: 'failed' in answers.host || undefined,
    pullsUnknown: status.pullRequests.items.filter((one) => one.unknown !== undefined).length,
    /** The label of each ref that has one, which the page shows in its place. */
    labels: Object.fromEntries([...named].flatMap(([ref, { label }]) => (label === undefined || !refs.has(ref) ? [] : [[ref, label]]))),
    /** Without `worker.list` no Account is listed, which does not say that there is none. */
    accountsUnknown: 'failed' in answers.workers || undefined,
    namesFailed: answers.names && 'failed' in answers.names ? answers.names.failed : undefined,
    unknown,
  }
}

export type View = ReturnType<typeof view>

/** A text that says only that nothing is asked, or says nothing. */
const NOTHING = /^\s*(?:(?:- )?(?:nothing|none)\.?|-)?\s*$/i

/** One thing asked of the operator: a `question`, or a `note` in another form. */
export interface Asked {
  project: string
  /** When the item says it was asked. */
  at?: string
  question?: string
  recommend?: string
  /** The first sentence of the note. */
  note?: string
  /** When the notes changed, for a note that says no time. */
  changedAt?: string
  /** What the page folds out. */
  rest?: string
  /** `status` left out what comes after this item. */
  cut?: true
}

/**
 * The items of the list of an asked text, each with the lines that belong to it; what stands before the first is left
 * out. A text without a list is one item.
 */
function askedIn({ project, text, omitted, changedAt }: Result<'status'>['operator']['asked']['items'][number]): Asked[] {
  if (text === undefined) return []
  const [before, ...listed] = text.split(/^- /m)
  const items = (listed.length ? listed : [before!]).map((item) => item.trim())
  return items.flatMap((item, n) => {
    const cut = omitted && n === items.length - 1 ? true : undefined
    return NOTHING.test(item) && !cut ? [] : [{ project, ...formOf(unmarked(item), changedAt), cut }]
  })
}

/** Without the backticks and the `**` of Markdown; the `**` of a path such as `src/**` stays. */
const unmarked = (text: string) => text.replace(/`|(?<![/*])\*\*(?![/*])/g, '')

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** `<date> <time> UTC: <question?> Recommend: <answer>.` as `docs/operations/coordinator-notes.md` gives it. */
function formOf(item: string, changedAt: string | undefined): Omit<Asked, 'project' | 'cut'> {
  const [, day, time, after] = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC: ([\s\S]*)$/.exec(item) ?? []
  const date = new Date(`${day}T${time}:00.000Z`)
  // A day the calendar does not have, such as 30 February, is no time.
  const at = !Number.isNaN(date.getTime()) && date.toISOString().startsWith(`${day}T${time}`) ? date.toISOString() : undefined
  if (at === undefined) return { ...noteOf(item), changedAt }
  const [head, ...tail] = after!.split(/\n[ \t]*\n/)
  const [, question, recommend] = /^(.+?\?)(?: Recommend: (.+))?$/.exec(oneLine(head!)) ?? []
  return question === undefined ? { at, ...noteOf(after!) } : { at, question, recommend, rest: tail.join('\n\n').trim() || undefined }
}

/** The most characters of a note that stand unfolded. */
const SHORT = 160

/** The first sentence of a text within `SHORT` characters, and the rest of the text. */
function noteOf(text: string): { note: string; rest?: string } {
  // A sentence ends before a small letter only at the end of a paragraph, so "e.g. this" ends none.
  const sentence = /^[\s\S]*?(?:[.?!](?=\s(?!\s*\p{Ll})|$)|(?=\n[ \t]*(?:\n|[-*] )))/u.exec(text)?.[0] ?? text
  let note = oneLine(sentence)
  let end = sentence.length
  if ([...note].length > SHORT) {
    note = ''
    end = 0
    // Whole words, with room for "…"; a word that alone is longer is cut.
    for (const { 0: word, index } of sentence.matchAll(/\S+/g)) {
      const more = note ? `${note} ${word}` : word
      if ([...more].length >= SHORT) {
        if (!note) {
          note = [...word].slice(0, SHORT - 1).join('')
          end = index + note.length
        }
        break
      }
      note = more
      end = index + word.length
    }
    note += '…'
  }
  return { note, rest: text.slice(end).trim() || undefined }
}

function problemsOf({ unconfirmed, notMounted, sandbox, settings }: Result<'status'>['host']): string[] {
  const names = ({ items, omitted }: { items: string[]; omitted: number }) => `${items.join(', ')}${omitted ? ` and ${omitted} more` : ''}`
  const earlier = unconfirmed.items.length + unconfirmed.omitted
  return [
    ...(earlier ? [`${earlier} ${earlier === 1 ? 'Attempt of an earlier Host is' : 'Attempts of an earlier Host are'} not confirmed stopped`] : []),
    ...(notMounted.items.length ? [`not mounted: ${names(notMounted)}`] : []),
    ...Object.entries(sandbox).flatMap(([row, state]) => (state === 'off' ? [`the sandbox of ${row} is off`] : state === 'unknown' ? [`whether the sandbox of ${row} is on is not known`] : [])),
    ...(settings.pendingRestart.items.length ? [`settings wait for a restart: ${names(settings.pendingRestart)}`] : []),
    ...(settings.reason === undefined ? [] : [`an edit of the settings was refused: ${settings.reason}`]),
  ]
}
