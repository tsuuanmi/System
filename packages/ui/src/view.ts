/**
 * What the page shows, made from the answers of a Host. A pure function: it asks nothing and keeps nothing.
 * A failed `status` means System could not be read; any other operation that failed leaves its part empty and adds one
 * line to `unknown`, because an older Host lacks some operations.
 */
import type { OperationName, Result } from '@system/api'
import type { Named, Names } from './names.ts'

/** The answer to one operation, or why there is none. */
export type Answer<N extends OperationName> = { result: Result<N> } | { failed: string; missing?: true }

export interface Answers {
  status: Answer<'status'>
  host: Answer<'host.status'>
  workers: Answer<'worker.list'>
  research: Answer<'research.list'>
  works: Answer<'work.list'>
  /** Why the further pages of `work.list` stopped short of the period. */
  worksShort?: string
  /** `work.show` of running Works and of those that they repair, with the ID each was asked for. */
  shown: [id: string, answer: Answer<'work.show'>][]
  /** For each Project that `status` gives a list of, the pages of `todo.list` joined; absent where none was asked. */
  lists?: [project: string, answer: Answer<'todo.list'>][]
  /** What the operator's names file holds; absent when none was given. */
  names?: Names
}

type ListItem = NonNullable<Result<'todo.list'>['items']>[number]

/** An Attempt that the Host cannot tell has ended, as it names it in what a Work waits for. */
const UNSTOPPED = /Attempt (\S+) of (?:an earlier Host|a cancelled Work) is not confirmed stopped/
/** What a reason begins with when the last Work of its item stopped short of its result. */
const STOPPED = /^(?:its last Work w-[0-9a-f]{16} (?:failed|was cancelled)|the result of its last Work w-[0-9a-f]{16} was not published)$/
/** A further part of such a reason that tells of nothing that goes on. */
const IDLE = /^(?:the Host holds no Work w-[0-9a-f]{16}(?:, w-[0-9a-f]{16})*(?: and \d+ more)?|[\w./#-]+(?:, [\w./#-]+)*(?: and \d+ more)? (?:is|are) merged)$/

/** "pull request 41" or "PR 41"; after the plural, each number of a list. A cut number and a decimal are none. */
const SPOKEN = /\b(?:(pull requests|PRs)|pull request|PR)\s+(#?\d+(?![\d…]|\.\d)(?:(?:\s*,\s*and\s+|\s*,\s*|\s+and\s+|\s*&\s*)#?\d+(?![\d…]|\.\d|\s+(?:more|other)))*)/gi

/** The address of a pull request with at most one mark of punctuation written onto it. */
const ADDRESS = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+(?=(?!…)\p{P}?(?:\s|$))/gu

/** An `owner/name` just before spoken words ("owner/name PR 41"), or just after ("PR 41 of owner/name"). */
const NAMED_BEFORE = /(?<![\w./#-])([\w.-]+\/[\w.-]+)[`*]*(?:'s)?\s+$/
const NAMED_AFTER = /^\s+(?:of|in|on|from|at)\s+(?:the\s+)?(?:repository\s+)?[`*]*([\w.-]+\/[\w.-]+)/i

/** The runtimes whose Workers are programs of the Host, not Accounts. */
const PROGRAMS = ['citations', 'engineering']

export function view(answers: Answers) {
  if ('failed' in answers.status) throw new Error(answers.status.failed)
  const status = answers.status.result
  const unknown: string[] = []
  /** The operations the Host does not have, which are no failure. */
  const missing = new Set<string>()
  const got = <N extends OperationName>(name: string, answer: Answer<N>): Result<N> | undefined => {
    if ('result' in answer) return answer.result
    if (answer.missing) missing.add(name.split(' ')[0]!)
    else unknown.push(`${name}: ${answer.failed}`)
  }
  const host = got('host.status', answers.host)
  const workers = got('worker.list', answers.workers)?.workers ?? []
  const research = got('research.list', answers.research)?.results ?? []
  const works = new Map(got('work.list', answers.works)?.works.map((work) => [work.id, work]))
  if (answers.worksShort !== undefined) unknown.push(`work.list, further pages: ${answers.worksShort}`)
  /** The Attempts that are not confirmed stopped, as far as `status` lists them. */
  const unconfirmed = new Set(status.host.unconfirmed.items)

  /** For each Work that was shown: the step that runs, its Attempts that are at work, and the steps that ended. */
  const shown = new Map(answers.shown.flatMap(([id, answer]) => {
    const work = got(`work.show ${id}`, answer)
    if (!work) return []
    const running = work.steps.flatMap((step) => step.attempts.filter((attempt) => attempt.status === 'running' && !unconfirmed.has(attempt.id)))
    const ended = new Set(work.steps.flatMap((step) => (step.state === 'succeeded' || step.state === 'failed' ? [step.id] : [])))
    return [[id, { step: work.steps.find((step) => step.state === 'running')?.id, running, ended, diffOnly: work.workflow.id === 'diff-review', url: work.publication?.url, repairs: work.repairs }] as const]
  }))

  const unread = new Set(answers.shown.flatMap(([id, answer]) => ('failed' in answer ? [id] : [])))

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
    const url = pulls.find((pull) => pull.number === number && pull.repository === repository)?.url
      ?? (state && /^[\w.-]+\/[\w.-]+$/.test(repository ?? '') ? `https://github.com/${repository}/pull/${number}` : undefined)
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
    const named = new Map([...because.matchAll(/(?<![\w./#-])([\w.-]+\/[\w.-]+)?#(\d+)(?![\d…])/g)].map(([text, repository, number]) => [text, { repository, number: Number(number) }]))
    return [...named].map(([ref, { repository, number }]) => {
      const mine = byNumber.get(number)?.filter((pull) => repository === undefined || pull.repository === repository) ?? []
      // `#41` alone is of the Project's own repository, so none of one that the Host names with its repository.
      const foreign = (name: string | undefined) => repository === undefined && others.has(name!)
      const open = mine.length ? [] : pulls.filter((pull) => pull.number === number && (repository !== undefined ? pull.repository === repository : sole && !foreign(pull.repository)))
      const url = mine.length ? (mine.length === 1 && !foreign(mine[0]!.repository) ? prOf(mine[0]!).url : undefined) : open.length === 1 ? open[0]!.url : undefined
      return { ref, number, ...(url === undefined ? {} : { url }) }
    })
  }

  /** The repositories, in small letters, of which `status` lists every open pull request. */
  const whole = new Set(status.pullRequests.items.flatMap((one) => (one.open && !one.open.omitted && !one.open.atLeast ? [one.repository.toLowerCase()] : [])))

  /**
   * The pull requests an asked text names: by number as above, as "pull request 41" or "PR 41", or by address. One that
   * `status` does not list, of a repository whose list is not whole, is `unlisted`: named in one of those two ways, or,
   * with one repository, by a spoken number that the text does not say to be of another one. The page shows an unlisted
   * one only for the repository it may approve in. One that a whole list does not hold is `gone`: not open any more, or,
   * where it is `alone`, named only as `#41`, maybe an issue. `unsure`: one so named is neither, or what is left
   * of the text without these plain forms holds a digit or github.com, which may name another in any spelling.
   */
  const linkedIn = (text: string) => {
    const spoken = [...text.matchAll(SPOKEN)].map((match) => ({ match, numbers: match[2]!.match(/\d+/g)!.slice(0, match[1] ? undefined : 1).map(Number) }))
    const refs = pullsIn(`${text}\n${spoken.flatMap(({ numbers }) => numbers.map((number) => `#${number}`)).join(' ')}`)
    const keyOf = (repository: string, number: number) => `${repository.toLowerCase()}#${number}`
    /** Those that the text names with their repository. */
    const full = new Map([...text.matchAll(/(?<![\w./#-])([\w.-]+\/[\w.-]+)#(\d+)(?![\d…])/g), ...text.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?![\d…])/g)]
      .map(([, repository, number]) => [keyOf(repository!, Number(number)), { repository: repository!, number: Number(number) }]))
    const gone: { repository: string; number: number; alone?: true }[] = []
    const found: { repository: string; number: number; unlisted?: true }[] = pulls.flatMap(({ repository, number, url }) => {
      const by = refs.filter((ref) => ref.url === url)
      // Not an address that only starts another, such as that of 41 in that of 410.
      const named = full.has(keyOf(repository, number)) || text.split(url).slice(1).some((after) => !/^[\d…]/.test(after))
      return named || by.length ? [{ repository, number }] : []
    })
    const seen = new Set(found.map(({ repository, number }) => keyOf(repository, number)))
    const add = (repository: string, number: number, alone?: true) => {
      if (seen.has(keyOf(repository, number))) return
      seen.add(keyOf(repository, number))
      if (whole.has(repository.toLowerCase())) gone.push({ repository, number, ...(alone && { alone }) })
      else found.push({ repository, number, unlisted: true })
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
      if (whole.has(only.toLowerCase())) for (const { ref, number } of refs) if (ref === `#${number}` && !foreign.has(number)) add(only, number, true)
    }
    const own = sole ? status.pullRequests.items[0]!.repository : ''
    const named = spoken.flatMap(({ match, numbers }) => {
      const beside = [NAMED_BEFORE.exec(text.slice(0, match.index)), NAMED_AFTER.exec(text.slice(match.index + match[0].length))]
      const names = beside.flatMap((one) => one?.[1]!.replace(/\.+$/, '') ?? [])
      return numbers.flatMap((number) => (names.length ? names : [own]).map((name) => keyOf(name, number)))
    })
    // A "|" stands for each form taken out, so that what was beside it makes no new one. After "PR" only the first number is one.
    const left = text.replace(SPOKEN, (words, plural) => (plural ? '|' : words.replace(/\d+/, '|'))).replace(ADDRESS, '|')
      .replace(/(?<![\w./#-])([\w.-]+\/[\w.-]+)?#(\d+)(?![\d…])/g, (_, name = own, number) => (named.push(keyOf(name, Number(number))), '|'))
    return { found, gone, unsure: named.some((key) => !seen.has(key)) || /\p{N}|github\.com/iu.test(left) }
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
    const workers = read ? [...new Set(read.running.flatMap((attempt) => (attempt.id === stuck ? [] : attempt.worker ?? [])))] : worker ? [worker] : []
    // The step was read after `status`, and may have ended since.
    const gone = read?.ended.has(/^the Worker (?:\S+ )?on step (\S+)$/.exec(waiting ?? '')?.[1] ?? '')
    return { id, title, project, workflow, since: admittedAt, step: atCheck ? 'check' : read?.step ?? step, workers, waiting: stuck === undefined && (read?.running.length || gone || step || atCheck) ? undefined : waiting, atCheck: atCheck || undefined }
  })
  const runningBy = new Map(running.map((one) => [one.id, one]))

  /** The list of each Project that `todo.list` gave whole. */
  const lists = new Map((answers.lists ?? []).flatMap(([project, answer]) => {
    const list = got(`todo.list ${project}`, answer)
    if (list && !list.items) unknown.push(`todo.list ${project}: ${list.unknown ?? 'it has no list'}`)
    return list?.items ? [[project, { items: list.items, doneEarlier: list.doneEarlier ?? 0, foundEarlier: list.foundEarlier ?? 0 }] as const] : []
  }))
  const left = status.running.omitted > 0

  /** The address of the pull request a Work published to or reads, where an answer tells it. */
  const published = new Map(status.ended.latest.items.map(({ id, pullRequest }) => [id, pullRequest]))
  const urlOf = (id: string) => works.get(id)?.reviews?.url ?? shown.get(id)?.url ?? published.get(id)

  /**
   * The addresses of the pull requests that a running Work of a task is on. A repair or a review is on that of its change,
   * which any Work of the change may tell; `undefined` where none does.
   */
  const pullsOfWork = (work: NonNullable<ListItem['works']>[number], made: ListItem['works']) => {
    const read = work.reviews === undefined ? undefined : made.find(({ id }) => id === work.reviews)
    const change = work.repairs ?? read?.repairs ?? work.reviews
    // A change that is new has no pull request before it publishes one, which a Work that could not be read may have done.
    if (change === undefined) return unread.has(work.id) ? undefined : [urlOf(work.id)].filter((url) => url !== undefined)
    const of = new Set([work.id, change, ...made.filter(({ repairs }) => repairs === change).map(({ id }) => id)])
    for (const { id, reviews } of made) if (reviews !== undefined && of.has(reviews)) of.add(id)
    const urls = [...of].flatMap((id) => urlOf(id) ?? [])
    return urls.length ? urls : undefined
  }

  /** The addresses of the pull requests of work that still runs, as far as that is known: a running review's, those of the Works shown, and a task's. A reading of the diff alone holds no merge. */
  const inWork = new Set([...works.values()].flatMap((work) => (work.status === 'running' && work.workflow !== 'diff-review' && work.reviews ? [work.reviews.url] : [])))
  for (const { diffOnly, url, repairs } of shown.values()) if (!diffOnly) for (const one of [url, repairs && urlOf(repairs)]) if (one) inWork.add(one)

  const tasks = status.todo.items.flatMap(({ project, list }) => {
    const items = lists.get(project)?.items ?? list?.items ?? []
    /** The repositories that a reason of the Project names before a number: not the Project's own. Once for a Project. */
    const foreign = new Set(items.flatMap(({ because }) => because.match(/(?<![\w./#-])[\w.-]+\/[\w.-]+(?=#\d)/g) ?? []))
    return items.map((item) => {
    const { id, title, when, state, because } = item
    // Only `todo.list` gives these; an item of `status` has none.
    const { works: made, pulls: own, byHand, found, doneAt } = item as Partial<ListItem>
    const named = because.match(/w-[0-9a-f]{16}/g) ?? []
    const busy = made ? made.filter((work) => work.status === 'running').map((work) => work.id) : named.filter((work) => runningBy.has(work) || (left && /\bruns?\b/.test(because)))
    // A Work that was not read one by one, or that `status` left out, may have a Worker the page does not know.
    const unsure = busy.some((work) => {
      const one = runningBy.get(work)
      return one ? !shown.has(work) && !one.workers.length && !one.waiting && !one.atCheck : left
    })
    // With `todo.list` the Works and pull requests tell what goes on; without it, the words of the reason do.
    const [first, ...others] = because.split('; ')
    const merged = own?.filter((pull) => pull.state === 'merged') ?? []
    const stopped = STOPPED.test(first!) && others.every((part) => IDLE.test(part) || isMergedList(part, merged)) && byHand !== 'doing' && !busy.length
      && (own ?? []).every((pull) => pull.state === 'merged' || pull.state === 'closed')
    // Without the Works of the item, or where a running one does not tell, each pull request of it may be in work.
    const on = made?.filter((work) => work.status === 'running' && work.workflow !== 'diff-review').map((work) => pullsOfWork(work, made))
    const held = on?.every((urls) => urls !== undefined) ? on.flat() : busy.length ? (own?.map(prOf) ?? pullsIn(because)).map(({ url }) => url) : []
    for (const url of held) if (url !== undefined) inWork.add(url)
    return {
      project, id, title, when, because, found, doneAt,
      // Words of the list, not of a Work or a pull request. `status` does not say which state rests on `doing`.
      byHand: (made ? byHand !== undefined : state === 'waiting' || /^done on [^,]+, says the list/.test(because)) || undefined,
      column: when.startsWith('after-') && (state === 'waiting' || state === 'to do') ? 'later' as const : state === 'to do' ? 'todo' as const : state !== 'in progress' ? state : stopped || because.endsWith('nothing further is linked') ? 'stalled' as const : 'progress' as const,
      workers: [...new Set([...named, ...busy].flatMap((work) => runningBy.get(work)?.workers ?? shown.get(work)?.running.flatMap(({ worker }) => worker ?? []) ?? []))],
      unsure: unsure || undefined,
      pulls: pullsIn(because, own, own && foreign),
      prs: own?.map(prOf),
      works: made?.map((work) => ({ ...work, title: works.get(work.id)?.title, at: works.get(work.id)?.admittedAt })),
    }
    })
  })

  const signedOutSince = new Map(status.accounts.items.flatMap((one) => (one.signedOutSince === undefined ? [] : [[one.account, one.signedOutSince] as const])))
  const reasonOf = (id: string) => works.get(id)?.reason ?? status.ended.failures.items.find((group) => group.works.items.includes(id))?.reason
  const { asked } = status.operator
  const askedOf = asked.items.map(askedIn)
  const { submitted, schedules: scheduled } = status.ended
  const named = answers.names && 'result' in answers.names ? answers.names.result : new Map<string, Named>()

  const accounts = workers.filter(({ runtime }) => !PROGRAMS.includes(runtime))
  // A label stands for an Account only: another key of the names file, such as a branch name, rewrites no text.
  const refs = new Set([...accounts.map(({ ref }) => ref), ...signedOutSince.keys(), ...status.operator.signedOut.items.map(({ account }) => account), ...running.flatMap((one) => one.workers)])

  const failures = failuresOf(status, works, 'result' in answers.works, [...lists.values()].flatMap(({ items }) => items))

  // A Work of a Schedule is not in `latest`, and `status` only counts those: one that no answer says is of another
  // Workflow may have published a change. Those that `latest` left out may be among these.
  const byCoordinator = new Set(status.ended.latest.items.map(({ id }) => id))
  const others = new Set([
    ...[...works.values()].flatMap((work) => (work.status === 'succeeded' && work.admittedAt >= status.ended.since && work.workflow !== undefined && work.workflow !== 'development' ? [work.id] : [])),
    ...research.flatMap((one) => (one.status === 'succeeded' && (one.endedAt ?? '') >= status.ended.since ? [one.work] : [])),
  ].filter((id) => !byCoordinator.has(id)))
  const untold = status.ended.schedules.succeeded - Math.max(0, others.size - status.ended.latest.omitted)

  return {
    at: status.at,
    failures,
    missing: [...missing],
    /** Kept for the dialog of a task, whose Works are read apart. */
    unconfirmed: [...unconfirmed],
    host: {
      ready: status.host.ready,
      release: /^[0-9a-f]{40}$/.test(status.host.release) ? status.host.release.slice(0, 7) : status.host.release,
      problems: problemsOf(status.host),
    },
    projects: [...new Set([...status.todo.items, ...asked.items, ...status.running.items].flatMap(({ project }) => project ?? []))],
    // Those with a date newest first; after them the items that tell none, in the order of `status`.
    asked: askedOf.flatMap(({ rows }) => rows).map((row) => linked(row, linkedIn)).sort((a, b) => (b.at ?? b.said ?? '').localeCompare(a.at ?? a.said ?? '')),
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
    ended: {
      since: status.ended.since,
      succeeded: submitted.succeeded + scheduled.succeeded,
      failed: submitted.failed + scheduled.failed,
      notPublished: submitted.notPublished + scheduled.notPublished,
      // Only those that came twice: a single one repeats the row of its Work.
      reasons: status.ended.failures.items.flatMap(({ reason, count }) => {
        if (count < 2) return []
        const words = inWords(reason)
        return [{ reason: atWord(words, 300), full: words.length > 300 ? short(words) : undefined, count }]
      }),
      /** The Works a Coordinator submitted that succeeded, with the pull request each published to or read. */
      done: status.ended.latest.items.flatMap(({ id, title, project, workflow, status: how, endedAt, pullRequest }) => (how === 'succeeded' ? [{ id, title, project, workflow, at: endedAt, url: pullRequest }] : [])),
      /** How many Works of Schedules that succeeded may have published a change, which no row shows. */
      scheduled: untold > 0 ? untold : undefined,
      /** Where `status` left Works out of its latest, when the oldest it gave ended: those left out ended before. */
      cutAt: status.ended.latest.omitted ? status.ended.latest.items.at(-1)?.endedAt : undefined,
      latest: status.ended.latest.items.flatMap(({ id, title, project, status: how, endedAt, reason }) => (how === 'succeeded' ? [] : [{ id, title, project, at: endedAt, status: how, reason: reason ?? reasonOf(id) }])),
    },
    tasks,
    tasksLeft: Object.fromEntries(status.todo.items.flatMap(({ project, list }) => (list?.omitted && !lists.has(project) ? [[project, list.omitted]] : []))),
    doneEarlier: Object.fromEntries(status.todo.items.flatMap(({ project, list }) => {
      const count = (lists.get(project) ?? list)?.doneEarlier
      return count ? [[project, count]] : []
    })),
    /** Set when an item that is only counted, being done long ago, is one that System found by itself. */
    foundEarlier: [...lists.values()].some((list) => list.foundEarlier > 0) || undefined,
    /** Set when a list was left out or not read, which may hold such an item. A Host without `todo.list` refuses one that does. */
    foundUnknown: status.todo.unknown !== undefined || status.todo.omitted > 0 || status.todo.items.some((one) => one.unknown !== undefined)
      || (answers.lists ?? []).some(([project, answer]) => !lists.has(project) && !('missing' in answer)) || undefined,
    /** The Projects whose tasks are all here, so that a task that is not among them is in none. */
    tasksWhole: status.todo.items.flatMap((one) => (lists.has(one.project) || one.none || (one.list && !one.list.omitted) ? [one.project] : [])),
    /** Where `work.list` has more than the page that was read, what to ask it for after. */
    worksNext: answers.works && 'result' in answers.works ? answers.works.result.next : undefined,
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
      return { name, title: work?.title, project: work?.project, askedAt: work?.admittedAt, nextAt, reason: short(reason), last: last?.status, troubles: (trouble ?? []).map(({ message }) => message) }
    }),
    results: research.map(({ work, title, project, admittedAt, status, outcome, points, evidence, conclusion }) => ({ id: work, title, project, at: admittedAt, status, outcome, points: points && { found: points.found, asked: points.asked }, evidence, conclusion })),
    /** Set when `research.list` has more than the page that was read. */
    resultsMore: ('result' in answers.research && answers.research.result.next !== undefined) || undefined,
    pulls: pulls.map((pull) => ({ ...pull, busy: inWork.has(pull.url) || undefined })),
    /** What `status` left out of the open pull requests and of the Projects' task lists. */
    pullsLeft: {
      count: status.pullRequests.items.reduce((sum, one) => sum + (one.open?.omitted ?? 0), 0),
      atLeast: status.pullRequests.omitted > 0 || status.pullRequests.items.some((one) => one.open?.atLeast),
      repositories: status.pullRequests.omitted,
      /** The repositories of which `status` lists some open pull requests and not all. */
      cut: status.pullRequests.items.flatMap((one) => (one.open && (one.open.omitted || one.open.atLeast) ? [one.repository] : [])),
      /** The repositories that `status` lists, also one whose pull requests are not known. */
      listed: status.pullRequests.items.map((one) => one.repository),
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

type Listed = Result<'work.list'>['works'][number]
/** A Work of the period that failed, or whose result was not published. */
type Failure = { id: string; status: 'failed' | 'not-published'; title?: string | undefined; project?: string | undefined; workflow?: string | undefined; at?: string | undefined; endedAt?: string | undefined; reason?: string | undefined }

/**
 * The failed and unpublished Works of the period: those of `work.list` that began in it, and those `status` names. Works
 * of `work.list` with the same Project, Workflow and title are one row, newest first, the failed ones apart from the
 * unpublished; a Work without a title, or that no page holds, is a row of its own. A row says what became of the newest of
 * them: a Work of the same three that was admitted after it succeeded, or runs. Of a success it is not known whether it was
 * published while `status` counts unpublished Works that are not here. One whose publication is still open runs. A Work is
 * also settled when a later repair of the same Work succeeded, or an item of the work list that names it is done and it is
 * not one that may have failed after that; a row is settled when all its Works are.
 */
function failuresOf(status: Result<'status'>, listed: Map<string, Listed>, answered: boolean, items: ListItem[]) {
  const { since, submitted, schedules, failures, latest } = status.ended
  const found = new Map<string, Failure>()
  const of = (id: string, status: Failure['status'], reason?: string): Failure => {
    const work = listed.get(id)
    return { id, status, title: work?.title, project: work?.project, workflow: work?.workflow, at: work?.admittedAt, reason: work?.reason ?? reason }
  }
  for (const work of listed.values()) if (work.status === 'failed' && work.admittedAt >= since) found.set(work.id, of(work.id, 'failed'))
  // One that began before the period and ended in it, as far as the pages hold it.
  for (const group of failures.items) for (const id of group.works.items) if (listed.has(id)) found.set(id, of(id, group.class === 'not-published' ? 'not-published' : 'failed', group.reason))
  const grouped = new Map(failures.items.flatMap((group) => group.works.items.map((id) => [id, group.reason] as const)))
  for (const item of latest.items) {
    if (item.status === 'succeeded' || item.status === 'cancelled') continue
    const one = found.get(item.id) ?? of(item.id, item.status, grouped.get(item.id))
    // The title of `status` may be cut or otherwise changed: that of `work.list` comes first.
    found.set(item.id, { ...one, status: item.status, title: one.title ?? item.title, project: item.project ?? one.project, workflow: item.workflow, reason: item.reason ?? one.reason, endedAt: item.endedAt })
  }

  const keyOf = ({ id, title, project, workflow }: { id: string; title?: string | undefined; project?: string | undefined; workflow?: string | undefined }) => (title === undefined || !listed.has(id) ? id : JSON.stringify([project, workflow, title]))
  // `work.list` says succeeded also while the result is being published; `status` and the work lists say running.
  const going = new Set([...status.running.items, ...items.flatMap((item) => item.works ?? []).filter((work) => work.status === 'running')].map(({ id }) => id))
  /** When the newest Work of each key that succeeded, and was published, or that runs was admitted. */
  const newest = { succeeded: new Map<string, string>(), running: new Map<string, string>() }
  for (const work of listed.values()) {
    if (work.status === 'failed' || work.status === 'cancelled' || found.has(work.id)) continue
    const key = keyOf(work)
    const how = going.has(work.id) ? 'running' : work.status
    if (work.admittedAt > (newest[how].get(key) ?? '')) newest[how].set(key, work.admittedAt)
  }
  const counted = (status: Failure['status'], but = (_: Failure) => false) => [...found.values()].filter((one) => one.status === status && !but(one)).length
  // One that ran when `status` was read, or began after, is in none of its counts, so it does not stand for one of them.
  const ran = new Set(status.running.items.map(({ id }) => id))
  const afterStatus = (one: Failure) => ran.has(one.id) || (one.at ?? '') > status.at
  const failed = submitted.failed + schedules.failed
  const left = { failed: Math.max(0, failed - counted('failed', afterStatus)), notPublished: Math.max(0, submitted.notPublished + schedules.notPublished - counted('not-published')) }
  /** Whether a success of this key was admitted after `one`; `undefined` where that is not known. */
  const succeededAfter = (key: string, one: Failure) => {
    // Of one that no page holds, nothing is said of what came after it.
    if (!listed.has(one.id)) return undefined
    if (!((newest.succeeded.get(key) ?? '') > one.at!)) return false
    return left.notPublished ? undefined : true
  }
  /** The Works of done items, each with what its item rests on. */
  const done = new Map(items.flatMap((item) => (item.state === 'done' ? (item.works ?? []).map(({ id }) => [id, item] as const) : [])))
  /**
   * Whether a done item settles `one`. Where the list says on which day it was done, a Work that ended later is not
   * settled by that, nor one whose end time the Host did not give; one that ended that very day is not either when the
   * Host says that it is the item's last Work and failed, since which came first is then not known. The Host does not
   * tell when a publication failed, so that day settles no unpublished Work: the item does where its merged pull
   * requests alone make it done, which `byHand` tells, and `one` is its last Work: only that one the Host compares with the
   * last merge.
   */
  const doneSettles = (one: Failure) => {
    const item = done.get(one.id)
    if (item === undefined) return false
    const { because, byHand } = item
    if (one.status === 'not-published') return byHand === undefined && lastOf(item) === one.id
    const day = /^done on (\d{4}-\d\d-\d\d), says the list/.exec(because)?.[1]
    if (day === undefined) return true
    if (one.endedAt === undefined) return false
    const ended = dayOf(one.endedAt)
    return because.includes(`its last Work ${one.id} failed`) ? ended < day : ended <= day
  }
  /** The Work each repair repairs, as the work lists tell. */
  const repairs = new Map(items.flatMap((item) => item.works ?? []).flatMap(({ id, repairs }) => (repairs === undefined ? [] : [[id, repairs] as const])))
  /** When the newest repair of each Work that succeeded, and was published, was admitted. */
  const repaired = new Map<string, string>()
  for (const [id, of] of repairs) {
    const work = listed.get(id)
    if (work?.status === 'succeeded' && !found.has(id) && !going.has(id) && work.admittedAt > (repaired.get(of) ?? '')) repaired.set(of, work.admittedAt)
  }
  const settledAs = (key: string, one: Failure) => {
    if (succeededAfter(key, one)) return 'succeeded' as const
    if (!left.notPublished && one.at !== undefined && (repaired.get(repairs.get(one.id) ?? one.id) ?? '') > one.at) return 'repaired' as const
    return doneSettles(one) ? 'done' as const : undefined
  }
  const groups = new Map<string, { key: string; group: Failure[] }>()
  let open = 0
  /** Of those that `status` does not count, since they ran when it was read or began after it. */
  let after = 0
  let unsure = 0
  for (const one of found.values()) {
    const key = keyOf(one)
    const row = groups.get(`${one.status} ${key}`)
    if (row) row.group.push(one)
    else groups.set(`${one.status} ${key}`, { key, group: [one] })
    if (one.status !== 'failed' || settledAs(key, one) !== undefined) continue
    if (succeededAfter(key, one) === undefined) unsure++
    else if (afterStatus(one)) after++
    else open++
  }
  const time = (one: Failure) => one.at ?? one.endedAt ?? ''
  const rows = [...groups.values()].map(({ key, group }) => {
    group.sort((a, b) => time(b).localeCompare(time(a)))
    const first = group[0]!
    const after = (map: Map<string, string>) => (map.get(key) ?? '') > (first.at ?? '')
    const pending = group.find((one) => settledAs(key, one) === undefined)
    const later = pending === undefined ? settledAs(key, first) : after(newest.running) ? 'running' as const : undefined
    return {
      sorted: time(first),
      unsure: (pending !== undefined && succeededAfter(key, pending) === undefined) || undefined,
      id: first.id, status: first.status, title: short(first.title, 300), project: first.project, at: first.at, endedAt: first.endedAt, reason: short(first.reason, 300), later,
      /** The reason as the dialog has room for it, where the row cuts it. */
      full: (first.reason?.length ?? 0) > 300 ? short(first.reason) : undefined,
      works: group.map(({ id, status, workflow, title, at }) => ({ id, status: status === 'failed' ? status : 'succeeded' as const, workflow, title: short(title, 300), at })),
    }
  }).sort((a, b) => Number(isSettled(a.later)) - Number(isSettled(b.later)) || b.sorted.localeCompare(a.sorted))
  /** The failed Works of `status` and those after it, of which `open` have not succeeded since. */
  const all = failed + counted('failed') - counted('failed', afterStatus)
  // Without `work.list`, what came later is not known. Where `status` leaves running Works out, one of them may be among
  // those counted here: never more than its count, and one of those it counts may be missing here.
  return { rows: rows.map(({ sorted: _, ...row }) => row), left, all, open: answered ? Math.min(open, failed) + after : undefined, unsure: unsure + status.running.omitted }
}

/** The last Work of an item, as the Host has it: a review of a Work of the item, or of one that such a Work repairs, is none. */
function lastOf({ works = [] }: ListItem): string | undefined {
  const changes = new Set(works.flatMap(({ id, repairs }) => [id, repairs]))
  return works.find(({ reviews }) => reviews === undefined || !changes.has(reviews))?.id
}

/** The day of a time in the time zone of this process, which is the Host's: the days of a work list are of that zone. */
const dayOf = (time: string) => {
  const date = new Date(time)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

const isSettled = (later: string | undefined) => later !== undefined && later !== 'running'

/** A reason of a group as words: the Host puts a name in angle brackets where its Works differ. */
const inWords = (reason: string) => reason
  .replace(/(?:\bcommit )?<commit>/g, 'a commit')
  .replace(/(?:\bWork )?<work>/g, 'a Work')
  .replaceAll('<artifact>', 'an Artifact')
  .replaceAll('<time>', 'a time')
  .replaceAll('<number>', 'N')
  .replaceAll('<Workers>', 'some Workers')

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

/** The text, cut to `most` characters and "…". */
const cut = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '')}…`)
const short = (text: string | undefined, most = 600) => (text === undefined ? undefined : cut(text, most))
/** The text, cut at the last word that ends within `most` characters. */
const atWord = (text: string, most: number) => {
  const end = text.slice(0, most + 1).lastIndexOf(' ')
  return cut(text, text.length > most && end > 0 ? end : most)
}

/** The most Attempts of a step and criteria of a report that a dialog holds; the newest Attempts stay. */
const ATTEMPTS = 20
const CRITERIA = 50

type Attempt = Result<'work.show'>['steps'][number]['attempts'][number]
const isProgram = ({ worker }: Attempt) => worker !== undefined && PROGRAMS.includes(worker.split('/')[0]!)

/**
 * How long an Attempt ran: what its Worker reported, else from its beginning to its end. When a lost one stopped is not
 * known: its end is when that was found.
 */
const ranFor = ({ status, usage, startedAt, endedAt }: Attempt) =>
  usage?.durationMs ?? (startedAt === undefined || endedAt === undefined || status === 'lost' ? undefined : Date.parse(endedAt) - Date.parse(startedAt))

/** The sum of the figures that are there, none when there is none. */
const sum = (figures: (number | undefined)[]) => figures.reduce((all, one) => (one === undefined ? all : (all ?? 0) + one), undefined)

/**
 * The time and cost of a step, all its Attempts together, and how many that ended lack a time (`untimed`) or, of those of
 * a Worker, a cost (`uncosted`).
 */
function sumsOf({ kind, attempts }: Result<'work.show'>['steps'][number], timeOf: typeof ranFor) {
  const ended = attempts.filter(({ status }) => status !== 'running')
  const ran = ended.map(timeOf)
  const costs = ended.flatMap((one) => (kind === 'check' || isProgram(one) ? [] : [one.usage?.costUsd]))
  const lacking = (figures: (number | undefined)[]) => figures.filter((one) => one === undefined).length || undefined
  return { ms: sum(ran), untimed: lacking(ran), costUsd: sum(costs), uncosted: lacking(costs) }
}

/**
 * One Work of a task, as its dialog shows it, with its long texts cut. A time that `work.show` does not give is absent.
 * A running Attempt that is in `unconfirmed`, or that the Work waits for as not confirmed stopped, does not read as
 * running.
 */
export function detail(work: Result<'work.show'>, title?: string, unconfirmed: string[] = []) {
  const { id, status, workflow, publication, check } = work
  const stopping = new Set([...unconfirmed, UNSTOPPED.exec(work.waiting ?? '')?.[1]])
  const tried = publication?.attempts ?? []
  const last = tried.at(-1)
  const url = publication?.url
  const comment = publication?.comment
  // The Host gives the Verdict of the newest Check alone, which tells how long that one ran where the Host does not give the
  // times.
  const judged = work.steps.flatMap((step) => (step.kind === 'check' ? step.attempts : [])).findLast((one) => one.status === (check?.verdict === 'pass' ? 'succeeded' : 'failed'))
  const timeOf = (one: Attempt) => ranFor(one) ?? (one === judged ? check?.durationMs : undefined)
  const steps = work.steps.map((step) => ({ step, sums: sumsOf(step, timeOf) }))
  return {
    id, status, workflow: workflow.id, title: short(title, 300), repairs: work.repairs, reviews: work.reviews?.work,
    admittedAt: work.admittedAt,
    // What a Work publishes for its steps comes before its end, unless it is the last event of the record. Without a step
    // it comes after the end, and only the first try comes right after it.
    took: status === 'running' || (last?.step === undefined ? tried.length > 1 : last.at === work.updatedAt) ? undefined : Date.parse(work.updatedAt) - Date.parse(work.admittedAt),
    reason: short(work.reason), waiting: status === 'running' ? short(work.waiting) : undefined,
    total: { ms: sum(steps.map(({ sums }) => sums.ms)), costUsd: sum(steps.map(({ sums }) => sums.costUsd)) },
    pr: publication?.number ?? work.reviews?.number,
    published: url || comment ? { number: publication!.number, url, comment } : undefined,
    notPublished: last?.outcome === 'failed' ? short(last.reason ?? 'no reason was given') : undefined,
    steps: steps.map(({ step, sums }) => ({
      id: step.id, kind: step.kind, state: step.state, reason: short(step.reason), tries: step.attempts.length, ...sums,
      earlier: Math.max(0, step.attempts.length - ATTEMPTS) || undefined,
      attempts: step.attempts.slice(-ATTEMPTS).map((attempt) => {
        const { id, status, worker, model, reason, unavailable, usage, report, startedAt, endedAt } = attempt
        return {
          status: status === 'running' && stopping.has(id) ? 'not confirmed stopped' : status, worker, program: isProgram(attempt) || undefined, model, unavailable, reason: short(reason),
          startedAt, endedAt, ms: timeOf(attempt), costUsd: usage?.costUsd, inputTokens: usage?.inputTokens, cacheReadTokens: usage?.cacheReadTokens, outputTokens: usage?.outputTokens,
          criteria: report?.criteria.slice(0, CRITERIA).map((one) => ({ id: cut(one.id, 100), status: one.status, evidence: cut(one.evidence, 1500) })),
          criteriaLeft: Math.max(0, (report?.criteria.length ?? 0) - CRITERIA) || undefined,
        }
      }),
    })),
  }
}
export type Work = ReturnType<typeof detail>

/** A text that says only that nothing is asked, or says nothing. */
const NOTHING = /^\s*(?:(?:- )?(?:nothing|none)\.?|-)?\s*$/i

/** One thing asked of the operator: a `question`, or a `note` in another form. */
export interface Asked {
  project: string
  /** When the item says it was asked. */
  at?: string
  /** What the item says in place of such a time: a day alone, or one that cannot be read. */
  said?: string
  question?: string
  /** The numbered options after a question in prose, which the page shows with it. */
  options?: string
  recommend?: string
  /** `status` cut the recommendation, which is then in `rest` and not in `recommend`. */
  recommendCut?: true
  /** The first sentence of the note. */
  note?: string
  /** When the notes changed, for an item that says no time. */
  changedAt?: string
  /** What the page folds out. */
  rest?: string
  /** `status` left out what comes after this item. */
  cut?: true
}

/**
 * The items of the list of an asked text, each with the lines that belong to it. What stands before the first is one more
 * where it holds a question, and else is left out, which `more` tells. A text without a list is one item.
 */
function askedIn({ project, text, omitted, changedAt }: Result<'status'>['operator']['asked']['items'][number]): { rows: Asked[]; more?: boolean } {
  if (text === undefined) return { rows: [] }
  // A number of over three digits, such as a year at the start of a wrapped line, begins no item.
  const [before, ...parts] = text.split(/^([-*]|\d{1,3}[.)])(?:[ \t]+|$)/m)
  const listed = parts.filter((_, n) => n % 2)
  const items = listed.length ? listed : [before!]
  // A cut just after a marker leaves an item with nothing in it.
  const bare = omitted && listed.length > 0 && !unmarked(listed.at(-1)!).trim()
  const asked = optionsAsked(project, before!, parts, omitted, changedAt)
  // The question before numbered options is the last paragraph.
  const prose = listed.length ? unmarked(before!).trim().split(PARAGRAPH).slice(0, asked && -1).join('\n\n').trim() : ''
  const asks = ASKS.test(prose)
  const rows: Asked[] = [...(asks ? [{ project, ...proseOf(prose, changedAt) }] : []), ...(asked ? [asked.row] : [])]
  for (const [n, raw] of items.entries()) {
    const last = n === items.length - 1
    if (n < (asked?.count ?? 0) || (bare && last)) continue
    const item = unmarked(raw).trim()
    const cut = omitted && last ? true : undefined
    if (!NOTHING.test(item) || cut) rows.push({ project, ...formOf(item, cut, changedAt), cut })
  }
  // What stands before the cut is whole. With nothing there, a "…" still says that there is more.
  if (bare) {
    if (rows.length) rows.at(-1)!.cut = true
    else rows.push({ project, ...formOf('', true, changedAt), cut: true })
  }
  return { rows, more: !asks && !NOTHING.test(prose) }
}

const PARAGRAPH = /\n[ \t]*\n/
/** A question mark that ends a sentence, and not one in an address. */
const ASKS = /\?["')\]]*(?:\s|$)/

/** Prose that holds a question: where it does not begin with one, the question with the whole prose as its detail. */
function proseOf(prose: string, changedAt: string | undefined): Omit<Asked, 'project' | 'cut'> {
  const { note, ...form } = formOf(prose, undefined, changedAt)
  const { text } = timed(prose)
  const sentences = text.split(PARAGRAPH).flatMap((part) => oneLine(part).split(new RegExp(String.raw`(?<=${STOP})\s+`, 'u')))
  return ASKS.test(sentences[0]!) ? { ...form, note } : { ...form, question: sentences.find((one) => ASKS.test(one)), rest: text }
}

/** A question in the prose directly before a list, with the numbered entries after it as its options. */
function optionsAsked(project: string, before: string, parts: string[], omitted: number | undefined, changedAt: string | undefined): { count: number; row: Asked } | undefined {
  const { text, ...when } = timed(unmarked(before).trim().split(PARAGRAPH).at(-1)!.trim())
  if (!text.endsWith('?')) return
  const options: string[] = []
  let count = 0
  // A numbered entry that says when it was asked is a question of its own.
  for (; /^\d/.test(parts[2 * count] ?? ''); count++) {
    const option = unmarked(parts[2 * count + 1]!).trim()
    if (timed(option).at !== undefined) break
    if (option) options.push(`${parts[2 * count]} ${option}`)
  }
  if (!count) return
  const cut = omitted && 2 * count === parts.length ? true : undefined
  // An empty last entry says that the cut is after the last option, not in it.
  if (cut && unmarked(parts.at(-1)!).trim()) options.push(ended(options.pop()!))
  return { count, row: { project, ...(when.at === undefined ? { ...when, changedAt } : when), question: oneLine(text), options: options.join('\n') || undefined, cut } }
}

/**
 * The time a text says it was asked, or the date it begins with where that is none, and what follows it. A note in
 * brackets between the two is left out.
 */
function timed(item: string): { at?: string; said?: string; text: string } {
  const [, said, day, time, after] = /^((\d{4}-\d\d-\d\d)(?: ([\dx?]{1,2}:[\dx?]{1,2}))?(?: UTC)?)(?:\s+\((?:[^()]|\([^()]*\))*\))?: ([\s\S]*)$/.exec(item) ?? []
  if (said === undefined) return { text: item }
  const date = new Date(`${day}T${time}:00.000Z`)
  // A day the calendar does not have, such as 30 February, is no time.
  return said.endsWith(' UTC') && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(`${day}T${time}`) ? { at: date.toISOString(), text: after! } : { said, text: after! }
}

/**
 * Without the backticks, the `**`, the marks of headings and the boxes of Markdown; the `**` of a path such as `src/**`
 * stays. A heading begins a paragraph.
 */
const unmarked = (text: string) => text
  .replace(/`|(?<![/*])\*\*(?![/*])/g, '')
  .replace(/^[ \t]*#{1,6}[ \t]+/gm, '\n')
  .replace(/^([ \t]*(?:(?:[-*]|\d{1,3}[.)])[ \t]+)?)\[[ xX]\](?=\s|$)[ \t]*/gm, '$1')

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** With the "…" that says the text goes on. */
const ended = (text: string) => (text.endsWith('…') ? text : /[.?!:]$/.test(text) ? `${text} …` : `${text}…`)

/** A dot after one of these ends no sentence: a number, an abbreviation, or "no." before a number. */
const ABBREVIATION = String.raw`(?<!\p{L})(?:e\.g|i\.e|vs|cf|approx|incl|fig|Mr|Mrs|Ms|Dr|[Nn]os?(?=\.\s*[\d#]))`
/**
 * Where a sentence ends before more text; else it ends with the paragraph. Before a small letter it ends none, so
 * "etc. and" goes on.
 */
const STOP = String.raw`(?:(?:[?!]|(?<!\d|${ABBREVIATION})\.)(?=\s(?!\s*\p{Ll})))`
/** Where a sentence ends a line, which a number may do. */
const LINE_END = new RegExp(String.raw`(?:[?!]|(?<!${ABBREVIATION})\.)["')\]]?(?=\n)`, 'u')
const MARKED = /^[ \t]+(?:[-*]|\d{1,3}[.)])[ \t]/
const NUMBERED = /^[ \t]+(\d{1,3})[.)][ \t]/
/** A line that begins with a small letter goes on with the sentence above. */
const GOES_ON = /^[ \t]*["'([]*\p{Ll}/u

/**
 * Where the detail of an item begins: at an empty line, or at an indented line that follows the end of a sentence or
 * begins a list. A line that begins with a small letter is none. Inside an unfinished sentence a number begins a list
 * only as 1 with a 2 after it, so a wrapped number is none. A question and its `Recommend:` that come later are no detail.
 */
function detailOf(text: string): number {
  const blank = text.search(/\n[ \t]*\n/)
  const lines = (blank < 0 ? text : text.slice(0, blank)).split('\n')
  const lastQuestion = lines.findLastIndex((line) => /\?(?:\s|$)/.test(line))
  const lastRecommend = lines.findLastIndex((line) => line.includes('Recommend:'))
  let asked = false
  let advised = false
  let length = 0
  for (const [n, line] of lines.entries()) {
    if (n && /^[ \t]/.test(line) && (advised || lastRecommend < n)) {
      const above = lines[n - 1]!.trimEnd()
      const over = LINE_END.test(`${above}\n${line.trim()}`)
      const stopped = over && !GOES_ON.test(line) && (asked || lastQuestion < n)
      const number = NUMBERED.exec(line)?.[1]
      const listBegins = number === undefined
        ? MARKED.test(line)
        : over || above.endsWith(':') || (number === '1' && lines.slice(n + 1).some((next) => NUMBERED.exec(next)?.[1] === '2'))
      if (stopped || listBegins) return length - 1
    }
    asked ||= /\?(?:\s|$)/.test(line)
    advised ||= line.includes('Recommend:')
    length += line.length + 1
  }
  return length - 1
}

/** `<date> <time> UTC: <question?> Recommend: <answer>.` as `docs/operations/coordinator-notes.md` gives it. */
function formOf(item: string, cut: true | undefined, changedAt: string | undefined): Omit<Asked, 'project' | 'cut'> {
  const { text, ...dated } = timed(item)
  const when = dated.at === undefined ? { ...dated, changedAt } : dated
  const end = detailOf(text)
  const detail = text.slice(end).trim()
  const note = () => {
    const { note, rest } = noteOf(text, end)
    // With detail after it, what stands unfolded is whole: the cut is in the detail.
    return cut ? { note: detail ? note : ended(note), rest: rest && ended(rest) } : { note, rest }
  }
  if (text === item) return { ...note(), changedAt }
  const line = oneLine(text.slice(0, end))
  if (cut && !detail) {
    // The last line of what `status` gave: no recommendation in it is known to be whole.
    const [, question, recommend] = /^(.+?\?) (Recommend:.*)$/.exec(line) ?? /^(.+\?) (R\S*)$/.exec(line) ?? []
    if (question !== undefined && ('Recommend:'.startsWith(recommend!) || recommend!.startsWith('Recommend:'))) return { ...when, question, recommendCut: true, rest: ended(recommend!) }
    return /\?(?: |$)/.test(line) ? { ...when, question: ended(line) } : { ...when, ...note() }
  }
  const [, question, recommend] = /^(.+?\?)(?: Recommend: (.+))?$/.exec(line) ?? []
  return question === undefined ? { ...when, ...note() } : { ...when, question, recommend, rest: detail ? (cut ? ended(detail) : detail) : undefined }
}

/** The most characters of a note that stand unfolded. */
const SHORT = 160

/** The first sentence of the first `head` characters of a text, within `SHORT` characters, and the rest of the text. */
function noteOf(text: string, head: number): { note: string; rest?: string } {
  const first = text.slice(0, head)
  const sentence = new RegExp(String.raw`^[\s\S]*?${STOP}`, 'u').exec(first)?.[0] ?? first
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

type Pulls = { repository: string; number: number; alone?: true }[]
/** With the pull requests that its texts name: `linked` may be open, and `gone` are not; `unsure` where it may name another. */
function linked(asked: Asked, linkedIn: (text: string) => { found: Pulls; gone: Pulls; unsure: boolean }): Asked & { linked?: Pulls; gone?: Pulls; unsure?: true } {
  const { found, gone, unsure } = linkedIn([asked.question, asked.options, asked.recommend, asked.note, asked.rest].filter(Boolean).join('\n'))
  return { ...asked, ...(found.length ? { linked: found } : {}), ...(gone.length ? { gone } : {}), ...(unsure || asked.cut ? { unsure: true } : {}) }
}

function problemsOf({ unconfirmed, notMounted, sandbox, settings }: Result<'status'>['host']): string[] {
  const names = ({ items, omitted }: { items: string[]; omitted: number }) => `${items.join(', ')}${omitted ? ` and ${omitted} more` : ''}`
  const earlier = unconfirmed.items.length + unconfirmed.omitted
  return [
    ...(earlier ? [`${earlier} ${earlier === 1 ? 'Attempt is' : 'Attempts are'} not confirmed stopped`] : []),
    ...(notMounted.items.length ? [`not mounted: ${names(notMounted)}`] : []),
    ...Object.entries(sandbox).flatMap(([row, state]) => (state === 'off' ? [`the sandbox of ${row} is off`] : state === 'unknown' ? [`whether the sandbox of ${row} is on is not known`] : [])),
    ...(settings.pendingRestart.items.length ? [`settings wait for a restart: ${names(settings.pendingRestart)}`] : []),
    ...(settings.reason === undefined ? [] : [`an edit of the settings was refused: ${settings.reason}`]),
  ]
}
