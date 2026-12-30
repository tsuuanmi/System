/**
 * What the page shows, made from the answers of a Host. A pure function: it asks nothing and keeps nothing.
 * A failed `status` means System could not be read; any other operation that failed leaves its part empty and adds one
 * line to `unknown`, because an older Host lacks some operations.
 */
import type { OperationName, Result } from '@system/api'
import { askedIn, linked } from './asked.ts'
import type { Named, Names } from './names.ts'
import { short } from './text.ts'
import { PROGRAMS, UNSTOPPED } from './work.ts'

/** The answer to one operation, or why there is none. */
export type Answer<N extends OperationName> = { result: Result<N> } | { failed: string; missing?: true }

export interface Answers {
  status: Answer<'status'>
  host: Answer<'host.status'>
  workers: Answer<'worker.list'>
  research: Answer<'research.list'>
  works: Answer<'work.list'>
  /** `work.show` of running Works, with the ID each was asked for. */
  shown: [id: string, answer: Answer<'work.show'>][]
  /** For each Project that `status` gives a list of, the pages of `todo.list` joined; absent where none was asked. */
  lists?: [project: string, answer: Answer<'todo.list'>][]
  /** What the operator's names file holds; absent when none was given. */
  names?: Names
}

type ListItem = NonNullable<Result<'todo.list'>['items']>[number]

/** What a reason begins with when the last Work of its item stopped short of its result. */
const STOPPED = /^(?:its last Work w-[0-9a-f]{16} (?:failed|was cancelled)|the result of its last Work w-[0-9a-f]{16} was not published)$/
/** A further part of such a reason that tells of nothing that goes on. */
const IDLE = /^(?:the Host holds no Work w-[0-9a-f]{16}(?:, w-[0-9a-f]{16})*(?: and \d+ more)?|[\w./#-]+(?:, [\w./#-]+)*(?: and \d+ more)? (?:is|are) merged)$/

/** Before what the list says an item waits for, where a reason has it behind other parts: somebody's words, which name nothing of the item's own. */
const WAITS = /; (?:the list says it waits for|else waiting): /

/** "pull request 41" or "PR 41"; after the plural, each number of a list. A cut number and a decimal are none. */
const SPOKEN =
  /\b(?:(pull requests|PRs)|pull request|PR)\s+(#?\d+(?![\d…]|\.\d)(?:(?:\s*,\s*and\s+|\s*,\s*|\s+and\s+|\s*&\s*)#?\d+(?![\d…]|\.\d|\s+(?:more|other)))*)/gi

/** An `owner/name` just before spoken words ("owner/name PR 41"), or just after ("PR 41 of owner/name"). */
const NAMED_BEFORE = /(?<![\w./#-])([\w.-]+\/[\w.-]+)[`*]*(?:'s)?\s+$/
const NAMED_AFTER = /^\s+(?:of|in|on|from|at)\s+(?:the\s+)?(?:repository\s+)?[`*]*([\w.-]+\/[\w.-]+)/i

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
  /** The Attempts that are not confirmed stopped, as far as `status` lists them. */
  const unconfirmed = new Set(status.host.unconfirmed.items)

  /** For each Work that was shown: the step that runs, its Attempts that are at work, and the steps that ended. */
  const shown = new Map(
    answers.shown.flatMap(([id, answer]) => {
      const work = got(`work.show ${id}`, answer)
      if (!work) return []
      const running = work.steps.flatMap((step) => step.attempts.filter((attempt) => attempt.status === 'running' && !unconfirmed.has(attempt.id)))
      const ended = new Set(work.steps.flatMap((step) => (step.state === 'succeeded' || step.state === 'failed' ? [step.id] : [])))
      return [
        [
          id,
          {
            step: work.steps.find((step) => step.state === 'running')?.id,
            running,
            ended,
          },
        ] as const,
      ]
    }),
  )

  for (const one of status.pullRequests.items) if (one.unknown !== undefined) unknown.push(`pull requests of ${one.repository}: ${one.unknown}`)
  if (status.todo.unknown !== undefined) unknown.push(`work lists: ${status.todo.unknown}`)
  for (const one of status.todo.items) if (one.unknown !== undefined) unknown.push(`task list of ${one.project}: ${one.unknown}`)
  // A missing file or heading says that nothing is asked there; every other cause may hide a question.
  const unreadNotes = status.operator.asked.items.filter((one) => one.unknown !== undefined && !/there is no HANDOFF\.md$|has no heading "/.test(one.unknown))
  for (const one of unreadNotes) unknown.push(`notes of ${one.project}: ${one.unknown}`)
  if (status.operator.asked.unknown !== undefined) unknown.push(`notes: ${status.operator.asked.unknown}`)
  const pulls = status.pullRequests.items.flatMap((one) => (one.open?.items ?? []).map((pull) => ({ repository: one.repository, ...pull })))

  // `status` does not say which repository a Project has, so a number alone is sure only when there is just one.
  const sole = status.pullRequests.items.length === 1 && !status.pullRequests.omitted

  /** A pull request of an item, with its address: that of `status` while it is open, else the one of GitHub. */
  const prOf = ({ repository, number, state, unknown: why }: ListItem['pulls'][number]) => {
    const url =
      pulls.find((pull) => pull.number === number && pull.repository === repository)?.url ??
      (state && /^[\w.-]+\/[\w.-]+$/.test(repository ?? '') ? `https://github.com/${repository}/pull/${number}` : undefined)
    return { number, state, unknown: why, url }
  }

  /**
   * The pull requests a `because` names: `#41`, or `owner/name#41` for one of another repository than the Project's.
   * One that the item has (`own`, of `todo.list`) links to its address, and `#41` only when the item has one of that
   * number. Else the address is that of `status` while it is open.
   */
  const pullsIn = (because: string, own: ListItem['pulls'] = [], others = new Set<string>()) => {
    // Once for an item: it may have very many.
    const byNumber = new Map<number, ListItem['pulls']>()
    for (const pull of own) {
      const same = byNumber.get(pull.number)
      if (same) same.push(pull)
      else byNumber.set(pull.number, [pull])
    }
    // Not `item#41`, and not a number that `status` cut, which ends with "…". The page splits a `because` by the same rule.
    const named = new Map(
      [...because.matchAll(/(?<![\w./#-])([\w.-]+\/[\w.-]+)?#(\d+)(?![\d…])/g)].map(([text, repository, number]) => [
        text,
        { repository, number: Number(number) },
      ]),
    )
    return [...named].map(([ref, { repository, number }]) => {
      const mine = byNumber.get(number)?.filter((pull) => repository === undefined || pull.repository === repository) ?? []
      // `#41` alone is of the Project's own repository, so none of one that the Host names with its repository.
      const foreign = (name: string | undefined) => repository === undefined && others.has(name!)
      const open = mine.length
        ? []
        : pulls.filter((pull) => pull.number === number && (repository !== undefined ? pull.repository === repository : sole && !foreign(pull.repository)))
      const url = mine.length
        ? mine.length === 1 && !foreign(mine[0]!.repository)
          ? prOf(mine[0]!).url
          : undefined
        : open.length === 1
          ? open[0]!.url
          : undefined
      return { ref, number, ...(url === undefined ? {} : { url }) }
    })
  }

  /** The repositories, in small letters, of which `status` lists every open pull request. */
  const whole = new Set(status.pullRequests.items.flatMap((one) => (one.open && !one.open.omitted && !one.open.atLeast ? [one.repository.toLowerCase()] : [])))

  /**
   * The pull requests an asked text names that may be open: by number as above, as "pull request 41" or "PR 41", or by
   * address. One that `status` does not list counts where the list of its repository is not whole: named in one of those
   * two ways, or, with one repository, by a spoken number that the text does not say to be of another one.
   */
  const linkedIn = (text: string) => {
    const spoken = [...text.matchAll(SPOKEN)].map((match) => ({
      match,
      numbers: match[2]!
        .match(/\d+/g)!
        .slice(0, match[1] ? undefined : 1)
        .map(Number),
    }))
    const refs = pullsIn(`${text}\n${spoken.flatMap(({ numbers }) => numbers.map((number) => `#${number}`)).join(' ')}`)
    const keyOf = (repository: string, number: number) => `${repository.toLowerCase()}#${number}`
    /** Those that the text names with their repository. */
    const full = new Map(
      [
        ...text.matchAll(/(?<![\w./#-])([\w.-]+\/[\w.-]+)#(\d+)(?![\d…])/g),
        ...text.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?![\d…])/g),
      ].map(([, repository, number]) => [keyOf(repository!, Number(number)), { repository: repository!, number: Number(number) }]),
    )
    const found: { repository: string; number: number }[] = pulls.flatMap(({ repository, number, url }) => {
      const by = refs.filter((ref) => ref.url === url)
      // Not an address that only starts another, such as that of 41 in that of 410.
      const named =
        full.has(keyOf(repository, number)) ||
        text
          .split(url)
          .slice(1)
          .some((after) => !/^[\d…]/.test(after))
      return named || by.length ? [{ repository, number }] : []
    })
    const seen = new Set(found.map(({ repository, number }) => keyOf(repository, number)))
    const add = (repository: string, number: number) => {
      if (whole.has(repository.toLowerCase()) || seen.has(keyOf(repository, number))) return
      seen.add(keyOf(repository, number))
      found.push({ repository, number })
    }
    for (const { repository, number } of full.values()) add(repository, number)
    if (sole) {
      const only = status.pullRequests.items[0]!.repository
      const other = (name: string | undefined) => name !== undefined && name.replace(/\.+$/, '').toLowerCase() !== only.toLowerCase()
      /** The numbers said to be of another repository: with it, or with its name before or after the spoken words. */
      const foreign = new Set([...full.values()].flatMap(({ repository, number }) => (other(repository) ? [number] : [])))
      for (const { match, numbers } of spoken) {
        const before = NAMED_BEFORE.exec(text.slice(0, match.index))?.[1]
        const after = NAMED_AFTER.exec(text.slice(match.index + match[0].length))?.[1]
        if (other(before) || other(after)) for (const number of numbers) foreign.add(number)
      }
      for (const number of spoken.flatMap(({ numbers }) => numbers)) if (!foreign.has(number)) add(only, number)
    }
    return found
  }

  const running = status.running.items.map(({ id, title, project, workflow, admittedAt, waiting }) => {
    const read = shown.get(id)
    // A Work that was not read one by one may "wait" for the Worker that runs it: then that is its step and Worker.
    const [, worker, step] = (!read && /^the Worker (?:(\S+) )?on step (\S+)$/.exec(waiting ?? '')) || []
    // Or for the Check by its name, which may be running: only a Work read one by one tells.
    const atCheck = !read && waiting?.startsWith('the Check "')
    // An Attempt that is not confirmed stopped still reads as running, and its Worker is not at work. The one that the
    // Work waits for counts also where `status` cut it off its list.
    const stuck = UNSTOPPED.exec(waiting ?? '')?.[1]
    const workers = read ? [...new Set(read.running.flatMap((attempt) => (attempt.id === stuck ? [] : (attempt.worker ?? []))))] : worker ? [worker] : []
    // The step was read after `status`, and may have ended since.
    const gone = read?.ended.has(/^the Worker (?:\S+ )?on step (\S+)$/.exec(waiting ?? '')?.[1] ?? '')
    return {
      id,
      title,
      project,
      workflow,
      since: admittedAt,
      step: atCheck ? 'check' : (read?.step ?? step),
      workers,
      waiting: stuck === undefined && (read?.running.length || gone || step || atCheck) ? undefined : waiting,
      atCheck: atCheck || undefined,
    }
  })
  const runningBy = new Map(running.map((one) => [one.id, one]))

  /** The list of each Project that `todo.list` gave whole. */
  const lists = new Map(
    (answers.lists ?? []).flatMap(([project, answer]) => {
      const list = got(`todo.list ${project}`, answer)
      if (list && !list.items) unknown.push(`todo.list ${project}: ${list.unknown ?? 'it has no list'}`)
      return list?.items ? [[project, { items: list.items, doneEarlier: list.doneEarlier ?? 0 }] as const] : []
    }),
  )
  const left = status.running.omitted > 0

  const tasks = status.todo.items.flatMap(({ project, list }) => {
    const items = lists.get(project)?.items ?? list?.items ?? []
    /** The repositories that a reason of the Project names before a number: not the Project's own. Once for a Project. */
    const foreign = new Set(items.flatMap(({ because }) => because.match(/(?<![\w./#-])[\w.-]+\/[\w.-]+(?=#\d)/g) ?? []))
    return items.map((item) => {
      const { id, title, when, state, because } = item
      // Only `todo.list` gives these; an item of `status` has none.
      const { works: made, pulls: own, byHand, doneAt } = item as Partial<ListItem>
      const words = because.split(WAITS)[0]!
      const named = words.match(/w-[0-9a-f]{16}/g) ?? []
      // No Work of a waiting item runs, so one that its words name is another's.
      const busy = made
        ? made.filter((work) => work.status === 'running').map((work) => work.id)
        : state === 'waiting'
          ? []
          : named.filter((work) => runningBy.has(work) || (left && /\bruns?\b/.test(words)))
      // With `todo.list` the Works and pull requests tell what goes on; without it, the words of the reason do.
      const [first, ...others] = because.split('; ')
      const merged = own?.filter((pull) => pull.state === 'merged') ?? []
      const stopped =
        STOPPED.test(first!) &&
        others.every((part) => IDLE.test(part) || isMergedList(part, merged)) &&
        byHand !== 'doing' &&
        !busy.length &&
        (own ?? []).every((pull) => pull.state === 'merged' || pull.state === 'closed')
      return {
        project,
        id,
        title,
        when,
        because,
        doneAt,
        // Words of the list, not of a Work or a pull request. `status` does not say which state rests on `doing`.
        byHand: (made ? byHand !== undefined : state === 'waiting' || /^done on [^,]+, says the list/.test(because)) || undefined,
        column:
          when.startsWith('after-') && (state === 'waiting' || state === 'to do')
            ? ('later' as const)
            : state === 'to do'
              ? ('todo' as const)
              : state !== 'in progress'
                ? state
                : stopped || because.endsWith('nothing further is linked')
                  ? ('stalled' as const)
                  : ('progress' as const),
        workers: [
          ...new Set(
            [...(made || state === 'waiting' ? [] : named), ...busy].flatMap(
              (work) => runningBy.get(work)?.workers ?? shown.get(work)?.running.flatMap(({ worker }) => worker ?? []) ?? [],
            ),
          ),
        ],
        /** Its Works that run. */
        runs: busy,
        pulls: pullsIn(because, own, own && foreign),
        prs: own?.map(prOf),
        works: made?.map(({ pull, ...work }) => ({
          ...work,
          title: works.get(work.id)?.title,
          at: works.get(work.id)?.admittedAt,
          pull: pull && { number: pull.number, url: own?.filter((one) => one.number === pull.number && one.repository === pull.repository).map(prOf)[0]?.url },
        })),
      }
    })
  })

  const held = new Set(tasks.flatMap(({ runs }) => runs))
  /** The running Works that no item of a list holds, the newest first, each as a task of its own. One that reads an open pull request has the title of that. */
  const unlisted = running
    .filter(({ id }) => !held.has(id))
    .sort((a, b) => b.since.localeCompare(a.since))
    .map(({ id, title, project, workflow, since, workers }): (typeof tasks)[number] & { unlisted: true; reads: number | undefined } => {
      const url = works.get(id)?.reviews?.url
      const pull = pulls.find((one) => one.url === url)
      return {
        unlisted: true,
        project: project ?? '',
        id,
        title: pull?.title ?? title ?? id,
        /** The number of the pull request that it reads. */
        reads: pull?.number,
        when: 'now',
        because: `${id} runs`,
        doneAt: undefined,
        byHand: undefined,
        column: 'progress',
        workers,
        runs: [id],
        pulls: [],
        prs: pull && [{ number: pull.number, state: 'open', unknown: undefined, url: pull.url }],
        works: [{ id, workflow, status: 'running', title, at: since, pull: undefined }],
      }
    })

  const signedOutSince = new Map(status.accounts.items.flatMap((one) => (one.signedOutSince === undefined ? [] : [[one.account, one.signedOutSince] as const])))
  const { asked } = status.operator
  const askedOf = asked.items.map(askedIn)
  const named = answers.names && 'result' in answers.names ? answers.names.result : new Map<string, Named>()

  const accounts = workers.filter(({ runtime }) => !PROGRAMS.includes(runtime))
  // A label stands for an Account only: another key of the names file, such as a branch name, rewrites no text.
  const refs = new Set([
    ...accounts.map(({ ref }) => ref),
    ...signedOutSince.keys(),
    ...status.operator.signedOut.items.map(({ account }) => account),
    ...running.flatMap((one) => one.workers),
  ])

  return {
    at: status.at,
    /** Kept for an opened task, whose Works are read apart. */
    unconfirmed: [...unconfirmed],
    host: {
      ready: status.host.ready,
      release: /^[0-9a-f]{40}$/.test(status.host.release) ? status.host.release.slice(0, 7) : status.host.release,
      problems: problemsOf(status.host),
    },
    projects: [...new Set([...status.todo.items, ...asked.items, ...status.running.items].flatMap(({ project }) => project ?? []))],
    // Those with a date newest first; after them the items that tell none, in the order of `status`.
    asked: askedOf
      .flatMap(({ rows }) => rows)
      .map((row) => linked(row, linkedIn))
      .sort((a, b) => (b.at ?? b.said ?? '').localeCompare(a.at ?? a.said ?? '')),
    askedLeft: asked.omitted,
    /** Why the Projects that have notes are not known. */
    askedUnknown: asked.unknown,
    askedUnread: unreadNotes.map(({ project }) => project),
    /** The Projects whose notes hold text before the list that is not shown. */
    askedMore: asked.items.flatMap(({ project }, n) => (askedOf[n]!.more ? [project] : [])),
    signedOut: status.operator.signedOut.items,
    signedOutLeft: status.operator.signedOut.omitted,
    running,
    runningLeft: status.running.omitted,
    tasks: [...tasks, ...unlisted],
    tasksLeft: Object.fromEntries(status.todo.items.flatMap(({ project, list }) => (list?.omitted && !lists.has(project) ? [[project, list.omitted]] : []))),
    doneEarlier: Object.fromEntries(
      status.todo.items.flatMap(({ project, list }) => {
        const count = (lists.get(project) ?? list)?.doneEarlier
        return count ? [[project, count]] : []
      }),
    ),
    /** The Projects whose tasks are all here, so that a task that is not among them is in none. */
    tasksWhole: status.todo.items.flatMap((one) => (lists.has(one.project) || one.none || (one.list && !one.list.omitted) ? [one.project] : [])),
    /** Where `work.list` has more than the page that was read, what to ask it for after. */
    worksNext: answers.works && 'result' in answers.works ? answers.works.result.next : undefined,
    tasksUnknown: Object.fromEntries(status.todo.items.flatMap((one) => (one.unknown === undefined ? [] : [[one.project, one.unknown]]))),
    accounts: accounts.map(({ ref, state, until, quota, quotaCeilingPercent: ceiling }) => ({
      ref,
      // `status` keeps the time until a sign-in succeeds, so such an Account waits for the operator.
      state: signedOutSince.has(ref) ? ('signed-out' as const) : state,
      until,
      rest: restOf({ state, until }),
      signedOutSince: signedOutSince.get(ref),
      email: named.get(ref)?.email,
      resets: named.get(ref)?.resets,
      // Apart from those of the names file, which the server puts on again after an edit of it.
      freeResets: quota?.resets,
      // The percent used at which System gives the Account no new Work; at 100 there is nothing to mark.
      ceiling: ceiling !== undefined && ceiling < 100 ? ceiling : undefined,
      windows: Object.entries(quota?.windows ?? {}).map(([name, { percentUsed, resetsAt }]) => ({
        name,
        used: percentUsed,
        resetsAt,
        readAt: quota!.observedAt,
      })),
    })),
    schedules: (host?.schedules ?? []).map(({ name, paused, nextAt, last, reason, trouble }) => {
      const work = last && works.get(last.work)
      return {
        name,
        project: work?.project,
        paused,
        nextAt,
        reason: short(reason),
        last: last?.status,
        troubles: (trouble ?? []).map(({ message }) => message),
      }
    }),
    results: research.map(({ work, title, project, topic, admittedAt, status, outcome, points, evidence, conclusion }) => ({
      id: work,
      title,
      project,
      topic,
      at: admittedAt,
      status,
      outcome,
      points: points && { found: points.found, asked: points.asked },
      evidence,
      conclusion,
    })),
    /** Set when `research.list` has more than the page that was read. */
    resultsMore: ('result' in answers.research && answers.research.result.next !== undefined) || undefined,
    pulls,
    /** The repositories that `status` lists, also one whose pull requests are not known. */
    repositories: status.pullRequests.items.map((one) => one.repository),
    listsLeft: status.todo.omitted,
    /** Where these are set, an empty list does not say that there is none. */
    listsUnknown: status.todo.unknown !== undefined || undefined,
    schedulesUnknown: 'failed' in answers.host || undefined,
    /** The label of each ref that has one, which the page shows in its place. */
    labels: Object.fromEntries([...named].flatMap(([ref, { label }]) => (label === undefined || !refs.has(ref) ? [] : [[ref, label]]))),
    /** Without `worker.list` no Account is listed, which does not say that there is none. */
    accountsUnknown: 'failed' in answers.workers || undefined,
    namesFailed: answers.names && 'failed' in answers.names ? answers.names.failed : undefined,
    unknown,
  }
}

export type View = Omit<ReturnType<typeof view>, 'accounts'> & {
  /** `saved` is when a new login was stored by the page, while the Host has said nothing of it. */
  accounts: (ReturnType<typeof view>['accounts'][number] & { saved?: string | undefined })[]
}

/** What the Host says of the rest of a signed-out Account: its end, which each refusal sets anew, or that a block has none. */
export const restOf = (worker: { state: string; until?: string | undefined } | undefined): string | undefined =>
  worker?.state === 'signed-out' ? (worker.until ?? 'blocked') : undefined

function problemsOf({ unconfirmed, notMounted, sandbox, settings }: Result<'status'>['host']): string[] {
  const names = ({ items, omitted }: { items: string[]; omitted: number }) => `${items.join(', ')}${omitted ? ` and ${omitted} more` : ''}`
  const earlier = unconfirmed.items.length + unconfirmed.omitted
  return [
    ...(earlier ? [`${earlier} ${earlier === 1 ? 'Attempt is' : 'Attempts are'} not confirmed stopped`] : []),
    ...(notMounted.items.length ? [`not mounted: ${names(notMounted)}`] : []),
    ...Object.entries(sandbox).flatMap(([row, state]) =>
      state === 'off' ? [`the sandbox of ${row} is off`] : state === 'unknown' ? [`whether the sandbox of ${row} is on is not known`] : [],
    ),
    ...(settings.pendingRestart.items.length ? [`settings wait for a restart: ${names(settings.pendingRestart)}`] : []),
    ...(settings.reason === undefined ? [] : [`an edit of the settings was refused: ${settings.reason}`]),
  ]
}

/**
 * Whether a part of a reason is what the Host says of the merged pull requests of an item, whole or cut at its end:
 * `#1, owner/name#2, #3 and 1 more are merged`.
 */
function isMergedList(part: string, merged: ListItem['pulls']): boolean {
  if (!merged.length) return false
  let rest = part.replace(/;?…$/, '')
  const cut = rest !== part
  for (const [n, { repository, number }] of merged.slice(0, 3).entries()) {
    const names = [`#${number}`, `${repository}#${number}`].map((name) => (n ? `, ${name}` : name))
    const name = names.find((one) => rest.startsWith(one))
    if (name === undefined) return cut && names.some((one) => one.startsWith(rest))
    rest = rest.slice(name.length)
  }
  const tail = `${merged.length > 3 ? ` and ${merged.length - 3} more` : ''} ${merged.length === 1 ? 'is' : 'are'} merged`
  return cut ? tail.startsWith(rest) : rest === tail
}
