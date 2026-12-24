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

  /** The open pull requests a text names, by number as above or by address. */
  const linkedIn = (text: string) => {
    const refs = pullsIn(text)
    // Not an address that only starts another, such as that of 41 in that of 410.
    return pulls.filter((pull) => refs.some(({ url }) => url === pull.url) || text.split(pull.url).slice(1).some((after) => !/^[\d…]/.test(after)))
      .map(({ repository, number }) => ({ repository, number }))
  }

  const tasks = status.todo.items.flatMap(({ project, list }) => (list?.items ?? []).map(({ id, title, when, state, because }) => ({
    project, id, title, when, because,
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
    asked: [
      ...asked.items.flatMap(({ project, text, omitted, changedAt, unknown }) =>
        text !== undefined && !omitted && NOTHING.test(text) ? [] : [{ project, ...linked(askedIn(text), linkedIn), omitted: omitted || undefined, changedAt, unknown }]),
      ...(asked.unknown === undefined ? [] : [{ project: 'All projects', unknown: asked.unknown }]),
    ],
    askedLeft: asked.omitted,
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
    accounts: accounts.map(({ ref, state, until, quota }) => ({
      ref,
      // `status` keeps the time until a sign-in succeeds, so such an Account waits for the operator.
      state: signedOutSince.has(ref) ? 'signed-out' as const : state,
      until,
      signedOutSince: signedOutSince.get(ref),
      email: named.get(ref)?.email,
      resets: named.get(ref)?.resets,
      windows: Object.entries(quota?.windows ?? {}).map(([name, { percentUsed, resetsAt }]) => ({ name, used: percentUsed, resetsAt, readAt: quota!.observedAt })),
    })),
    schedules: (host?.schedules ?? []).map(({ name, nextAt, last, reason, trouble }) => {
      const work = last && works.get(last.work)
      return { name, title: work?.title, project: work?.project, nextAt, reason, last: last?.status, troubles: (trouble ?? []).map(({ message }) => message) }
    }),
    results: research.map(({ work, title, project, admittedAt, status, evidence, conclusion }) => ({ id: work, title, project, at: admittedAt, status, evidence, conclusion })),
    pulls,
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

/**
 * An asked text as the items of its list, each with the lines that belong to it, and what stands before the first. A
 * text without a list is one item.
 */
function askedIn(text: string | undefined): { intro?: string; items?: string[] } {
  if (text === undefined) return {}
  const [before, ...items] = text.split(/^- /m).map((part) => part.trim())
  if (!items.length) return { items: [before!] }
  return { ...(before ? { intro: before } : {}), items }
}

/** With the pull requests that each item names, what stands before the first counting to it; without, when none does. */
function linked<T extends { intro?: string; items?: string[] }>(asked: T, linkedIn: (text: string) => { repository: string; number: number }[]) {
  const found = asked.items?.map((item, i) => linkedIn(i || !asked.intro ? item : `${asked.intro}\n${item}`))
  return found?.some((one) => one.length) ? { ...asked, linked: found } : asked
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
