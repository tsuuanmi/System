/**
 * What the page shows, made from the answers of a Host. A pure function: it asks nothing and keeps nothing.
 * A failed `status` means System could not be read; any other operation that failed leaves its part empty and adds one
 * line to `unknown`, because an older Host lacks some operations.
 */
import type { OperationName, Result } from '@system/api'
import { currentName, isProgram, currentNames } from '@system/work/names'
import { askedIn, linked } from './asked.ts'
import { failuresOf, inWords, isMergedList, type ListItem } from './failures.ts'
import type { Named, Names } from './names.ts'
import { atWord, short } from './text.ts'
import { UNSTOPPED } from './work.ts'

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

/** What a reason begins with when the last Work of its item stopped short of its result. */
const STOPPED = /^(?:its last Work w-[0-9a-f]{16} (?:failed|was cancelled)|the result of its last Work w-[0-9a-f]{16} was not published)$/
/** A further part of such a reason that tells of nothing that goes on. */
const IDLE = /^(?:the Host holds no Work w-[0-9a-f]{16}(?:, w-[0-9a-f]{16})*(?: and \d+ more)?|[\w./#-]+(?:, [\w./#-]+)*(?: and \d+ more)? (?:is|are) merged)$/

/** One thing of `until` that has not come, as the Host says it. */
const LACKS =
  /\d{4}-\d\d-\d\d has not begun|#\d+ is (?:open|closed without a merge|unknown: .*)|w-[0-9a-f]{16} (?:runs|failed|was cancelled)|the Host holds no Work w-[0-9a-f]{16}|the list has no item \S+|the item \S+ (?:is not done \(.*|can never be done: .*|and this one wait for each other)/
    .source
/** A reason that ends with such a thing, or with one and the beginning of the next where `status` cut it. The words of `waiting` stand before them, and end a reason only without `until`. */
const AWAITED = RegExp(`(?:^|; )(?:${LACKS})(?: and \\d+ more|;? ?…|; (?:(?:[#\\d]|w-|the )[^;]*|w|t|th|the)…)?$`)

/**
 * The words of a reason that tell what is the item's own: what stands before the wait where that ends with a thing of `until`,
 * else all. Beside a Work that runs the wait begins with words of the Host, or after the "…" where `status` cut them.
 */
const ownWords = (state: string, because: string) => {
  const at = state === 'waiting' ? 0 : because.search(/; the list says it waits for: |…; /)
  return at >= 0 && AWAITED.test(because.slice(at).replace(/^; the list says it waits for: /, '')) ? because.slice(0, at) : because
}

/** "pull request 41" or "PR 41"; after the plural, each number of a list. A cut number and a decimal are none. */
const SPOKEN =
  /\b(?:(pull requests|PRs)|pull request|PR)\s+(#?\d+(?![\d…]|\.\d)(?:(?:\s*,\s*and\s+|\s*,\s*|\s+and\s+|\s*&\s*)#?\d+(?![\d…]|\.\d|\s+(?:more|other)))*)/gi

/** The address of a pull request with at most one mark of punctuation written onto it. */
const ADDRESS = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+(?=(?!…)\p{P}?(?:\s|$))/gu

/** An `owner/name` just before spoken words ("owner/name PR 41"), or just after ("PR 41 of owner/name"). */
const NAMED_BEFORE = /(?<![\w./#-])([\w.-]+\/[\w.-]+)[`*]*(?:'s)?\s+$/
const NAMED_AFTER = /^\s+(?:of|in|on|from|at)\s+(?:the\s+)?(?:repository\s+)?[`*]*([\w.-]+\/[\w.-]+)/i

/** A Work or a group of failures that an answer lists, with the names of now of its Workflow, in its reason and in what it waits for. */
const ofNow = <T extends { workflow?: string | undefined; reason?: string | undefined; waiting?: string | undefined }>(one: T): T => ({
  ...one,
  ...(one.workflow === undefined ? {} : { workflow: currentName(one.workflow) }),
  ...(one.reason === undefined ? {} : { reason: currentNames(one.reason) }),
  ...(one.waiting === undefined ? {} : { waiting: currentNames(one.waiting) }),
})
const allOfNow = <T extends { items: Parameters<typeof ofNow>[0][] }>(list: T): T => ({ ...list, items: list.items.map(ofNow) })

export function view(answers: Answers) {
  if ('failed' in answers.status) throw new Error(answers.status.failed)
  const { running: listed, ended } = answers.status.result
  const status = {
    ...answers.status.result,
    running: allOfNow(listed),
    ended: { ...ended, failures: allOfNow(ended.failures), latest: allOfNow(ended.latest) },
  }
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
  const works = new Map(got('work.list', answers.works)?.works.map((work) => [work.id, ofNow(work)]))
  if (answers.worksShort !== undefined) unknown.push(`work.list, further pages: ${answers.worksShort}`)
  /** The Attempts that are not confirmed stopped, as far as `status` lists them. */
  const unconfirmed = new Set(status.host.unconfirmed.items)

  /** For each Work that was shown: the step that runs, its Attempts that are at work, and the steps that ended. */
  const shown = new Map(
    answers.shown.flatMap(([id, answer]) => {
      const work = got(`work.show ${id}`, answer)
      if (!work) return []
      const running = work.steps.flatMap((step) =>
        step.attempts.flatMap(({ id, status, worker }) =>
          status === 'running' && !unconfirmed.has(id) ? [{ id, worker: worker && currentName(worker) }] : [],
        ),
      )
      const ended = new Set(work.steps.flatMap((step) => (step.state === 'succeeded' || step.state === 'failed' ? [step.id] : [])))
      return [
        [
          id,
          {
            step: work.steps.find((step) => step.state === 'running')?.id,
            running,
            ended,
            diffOnly: work.workflow.id === 'diff-review',
            url: work.publication?.url,
            repairs: work.repairs,
          },
        ] as const,
      ]
    }),
  )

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
   * The pull requests an asked text names: by number as above, as "pull request 41" or "PR 41", or by address. One that
   * `status` does not list, of a repository whose list is not whole, is `unlisted`: named in one of those two ways, or,
   * with one repository, by a spoken number that the text does not say to be of another one. The page shows an unlisted
   * one only for the repository it may approve in. One that a whole list does not hold is `gone`: not open any more, or,
   * where it is `alone`, named only as `#41`, maybe an issue. `unsure`: one so named is neither, or what is left
   * of the text without these plain forms holds a digit or github.com, which may name another in any spelling.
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
    const gone: { repository: string; number: number; alone?: true }[] = []
    const found: { repository: string; number: number; unlisted?: true }[] = pulls.flatMap(({ repository, number, url }) => {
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
    const left = text
      .replace(SPOKEN, (words, plural) => (plural ? '|' : words.replace(/\d+/, '|')))
      .replace(ADDRESS, '|')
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
      return list?.items ? [[project, { items: list.items, doneEarlier: list.doneEarlier ?? 0, foundEarlier: list.foundEarlier ?? 0 }] as const] : []
    }),
  )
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
  const inWork = new Set(
    [...works.values()].flatMap((work) => (work.status === 'running' && work.workflow !== 'diff-review' && work.reviews ? [work.reviews.url] : [])),
  )
  for (const { diffOnly, url, repairs } of shown.values()) if (!diffOnly) for (const one of [url, repairs && urlOf(repairs)]) if (one) inWork.add(one)

  const tasks = status.todo.items.flatMap(({ project, list }) => {
    const items = lists.get(project)?.items ?? list?.items ?? []
    /** The repositories that a reason of the Project names before a number: not the Project's own. Once for a Project. */
    const foreign = new Set(items.flatMap(({ because }) => because.match(/(?<![\w./#-])[\w.-]+\/[\w.-]+(?=#\d)/g) ?? []))
    return items.map((item) => {
      const { id, title, when, state, because } = item
      // Only `todo.list` gives these; an item of `status` has none.
      const { works: made, pulls: own, byHand, found, doneAt } = item as Partial<ListItem>
      const words = ownWords(state, because)
      const named = words.match(/w-[0-9a-f]{16}/g) ?? []
      const busy = made
        ? made.filter((work) => work.status === 'running').map((work) => work.id)
        : named.filter((work) => runningBy.has(work) || (left && /\bruns?\b/.test(words)))
      // A Work that was not read one by one, or that `status` left out, may have a Worker the page does not know.
      const unsure = busy.some((work) => {
        const one = runningBy.get(work)
        return one ? !shown.has(work) && !one.workers.length && !one.waiting && !one.atCheck : left
      })
      // With `todo.list` the Works and pull requests tell what goes on; without it, the words of the reason do.
      const [first, ...others] = because.split('; ')
      const merged = own?.filter((pull) => pull.state === 'merged') ?? []
      const stopped =
        STOPPED.test(first!) &&
        others.every((part) => IDLE.test(part) || isMergedList(part, merged)) &&
        byHand !== 'doing' &&
        !busy.length &&
        (own ?? []).every((pull) => pull.state === 'merged' || pull.state === 'closed')
      // Without the Works of the item, or where a running one does not tell, each pull request of it may be in work.
      const on = made?.filter((work) => work.status === 'running' && work.workflow !== 'diff-review').map((work) => pullsOfWork(work, made))
      const held = on?.every((urls) => urls !== undefined) ? on.flat() : busy.length ? (own?.map(prOf) ?? pullsIn(because)).map(({ url }) => url) : []
      for (const url of held) if (url !== undefined) inWork.add(url)
      return {
        project,
        id,
        title,
        when,
        because,
        found,
        doneAt,
        // Words of the list, not of a Work or a pull request. `status` does not say which state rests on `doing`. False is one that
        // waits for what `until` names.
        byHand:
          !made && state === 'waiting' ? !AWAITED.test(because) : (made ? byHand !== undefined : /^done on [^,]+, says the list/.test(because)) || undefined,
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
            [...(made ? [] : named), ...busy].flatMap(
              (work) => runningBy.get(work)?.workers ?? shown.get(work)?.running.flatMap(({ worker }) => worker ?? []) ?? [],
            ),
          ),
        ],
        unsure: unsure || undefined,
        pulls: pullsIn(because, own, own && foreign),
        prs: own?.map(prOf),
        /** With `status` alone: the Works and pull requests that its reason names as its own, as they stand there. */
        holds: made ? undefined : [...named, ...pullsIn(words).map(({ ref }) => ref)],
        works: made?.map((work) => ({ ...ofNow(work), title: works.get(work.id)?.title, at: works.get(work.id)?.admittedAt })),
      }
    })
  })

  const signedOutSince = new Map(status.accounts.items.flatMap((one) => (one.signedOutSince === undefined ? [] : [[one.account, one.signedOutSince] as const])))
  const reasonOf = (id: string) => works.get(id)?.reason ?? status.ended.failures.items.find((group) => group.works.items.includes(id))?.reason
  const { asked } = status.operator
  const askedOf = asked.items.map(askedIn)
  const { submitted, schedules: scheduled } = status.ended
  const named = answers.names && 'result' in answers.names ? answers.names.result : new Map<string, Named>()

  const accounts = workers.filter(({ ref }) => !isProgram(ref))
  // A label stands for an Account only: another key of the names file, such as a branch name, rewrites no text.
  const refs = new Set([
    ...accounts.map(({ ref }) => ref),
    ...signedOutSince.keys(),
    ...status.operator.signedOut.items.map(({ account }) => account),
    ...running.flatMap((one) => one.workers),
  ])

  const failures = failuresOf(
    status,
    works,
    'result' in answers.works,
    [...lists.values()].flatMap(({ items }) => items),
  )

  // A Work of a Schedule is not in `latest`, and `status` only counts those: one that no answer says is of another
  // Workflow may have published a change. Those that `latest` left out may be among these.
  const byCoordinator = new Set(status.ended.latest.items.map(({ id }) => id))
  const others = new Set(
    [
      ...[...works.values()].flatMap((work) =>
        work.status === 'succeeded' && work.admittedAt >= status.ended.since && work.workflow !== undefined && work.workflow !== 'development' ? [work.id] : [],
      ),
      ...research.flatMap((one) => (one.status === 'succeeded' && (one.endedAt ?? '') >= status.ended.since ? [one.work] : [])),
    ].filter((id) => !byCoordinator.has(id)),
  )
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
      done: status.ended.latest.items.flatMap(({ id, title, project, workflow, status: how, endedAt, pullRequest }) =>
        how === 'succeeded' ? [{ id, title, project, workflow, at: endedAt, url: pullRequest }] : [],
      ),
      /** How many Works of Schedules that succeeded may have published a change, which no row shows. */
      scheduled: untold > 0 ? untold : undefined,
      /** Where `status` left Works out of its latest, when the oldest it gave ended: those left out ended before. */
      cutAt: status.ended.latest.omitted ? status.ended.latest.items.at(-1)?.endedAt : undefined,
      latest: status.ended.latest.items.flatMap(({ id, title, project, status: how, endedAt, reason }) =>
        how === 'succeeded' ? [] : [{ id, title, project, at: endedAt, status: how, reason: reason ?? reasonOf(id) }],
      ),
    },
    tasks,
    tasksLeft: Object.fromEntries(status.todo.items.flatMap(({ project, list }) => (list?.omitted && !lists.has(project) ? [[project, list.omitted]] : []))),
    doneEarlier: Object.fromEntries(
      status.todo.items.flatMap(({ project, list }) => {
        const count = (lists.get(project) ?? list)?.doneEarlier
        return count ? [[project, count]] : []
      }),
    ),
    /** Set when an item that is only counted, being done long ago, is one that System found by itself. */
    foundEarlier: [...lists.values()].some((list) => list.foundEarlier > 0) || undefined,
    /** Set when a list was left out or not read, which may hold such an item. A Host without `todo.list` refuses one that does. */
    foundUnknown:
      status.todo.unknown !== undefined ||
      status.todo.omitted > 0 ||
      status.todo.items.some((one) => one.unknown !== undefined) ||
      (answers.lists ?? []).some(([project, answer]) => !lists.has(project) && !('missing' in answer)) ||
      undefined,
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
    schedules: (host?.schedules ?? []).map(({ name, nextAt, last, reason, trouble }) => {
      const work = last && works.get(last.work)
      return {
        name,
        title: work?.title,
        project: work?.project,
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
