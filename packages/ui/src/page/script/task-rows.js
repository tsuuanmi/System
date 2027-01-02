// The tasks: where each stands by what it does now, what its row says, and the part Tasks of the page Work with its lists.
const order = new Intl.Collator(undefined, { numeric: true }).compare

const taskTo = (t) => `#goals?task=${encodeURIComponent(t.project)}/${encodeURIComponent(t.id)}`,
  taskId = (t) => `task-${t.project}/${t.id}`,
  taskAt = (project, id) => D.tasks.find((t) => t.project === project && t.id === id),
  // Whether a task that is not there may be in a list that was not read whole, or under an ID that `status` cut and ended with "…".
  mayBeTask = (project, id) =>
    D.tasks.some((t) => t.project === project && t.id.endsWith('…') && id.startsWith(t.id.slice(0, -1))) ||
    !(D.tasksWhole.includes(project) || (!D.listsUnknown && !D.listsLeft && !D.projects.includes(project)))

// The pull requests of a task that are open: by its list, or without that by the list of the open ones, which `seen` is of.
const stillOpen = (t) =>
    (t.prs || t.pulls)
      .map((p) => {
        const seen = p.url && D.pulls.find((x) => x.url === p.url)
        return { ...p, seen, repository: seen?.repository ?? /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\//.exec(p.url || '')?.[1] ?? '' }
      })
      .filter((p) => p.state === 'open' || (!p.state && p.seen)),
  // `status` cuts a long id, which ends with a mark then.
  askedOn = (id, t) => id === t.id || (t.id.endsWith('…') && id.startsWith(t.id.slice(0, -1))),
  // Whether a question is asked for this open pull request.
  asksFor = (a, p) => a.pulls.some((x) => x.number === p.number && x.repository?.toLowerCase() === p.repository.toLowerCase()),
  // Whether a question is asked on it, or for the merge of an open pull request of it. A running Work of no item is one that runs, whatever it reads.
  asksOn = (a, t) => !t.unlisted && a.project === t.project && (askedOn(a.item, t) || stillOpen(t).some((p) => asksFor(a, p))),
  waitsFor = (t) => D.asked.some((a) => asksOn(a, t))

// The step of a running Work and for how long it runs, or where that is not known for how long the Work does; that of a task of which one runs; and
// whether the last Work of a task failed, which without its Works the reason begins with.
const stepAt = (w) => {
    const word = w?.atCheck ? 'At the Check' : w?.step ? stepName(w.step) : w?.waiting ? 'Waiting' : 'Running',
      since = w?.stepSince ?? w?.since
    return [word, since && ago(since)]
  },
  stepOf = (t) => {
    const L = D.running.filter((r) => t.runs.includes(r.id)),
      [word, time] = stepAt(L.find((r) => r.step) ?? L[0])
    return t.runs.length ? [word, t.reads && 'PR ' + t.reads, time].filter(Boolean).join(', ') : ''
  },
  lastFailed = (t) =>
    t.column !== 'done' &&
    (t.works?.length ? t.works[0].status === 'failed' : /^its last Work w-[0-9a-f]{16} failed(?=$|;|…)/.test(t.because))

// The columns of a task that is in progress though nothing is known to move it: an opened one has the word in the colour of a fault.
const SIGNS = ['stalled', 'unknown'],
  // Nothing is stuck where all pull requests are merged and nothing further is linked. After a last Work that failed, was cancelled or was
  // not published the reason says that in its place, but not after a review that failed.
  landed = (t) =>
    t.column === 'stalled' &&
    /nothing further is linked$/.test(t.because) &&
    !lastFailed(t) &&
    t.prs?.length > 0 &&
    t.prs.every((p) => p.state === 'merged')

// The day and the other task that a task waits for, as the last part of its reason names them.
const waitsOn = (t) => {
  const what = /^(?:it waits for|the list says it waits for:) (.*)$/.exec(t.because.split('; ').at(-1))?.[1] ?? '',
    id = /^the item ([^\s…]+)/.exec(what)?.[1],
    day = /(?:^| and )the day (\d{4}-\d\d-\d\d)$/.exec(what)?.[1],
    other = id && taskAt(t.project, id)
  return cap1([day && 'until ' + dayOf(day), id && 'after ' + (other ? brief(other.title) : 'another task')].filter(Boolean).join(', '))
}

// Where a task stands, the first that holds: its group, and what its row says. A `when` in other words than a day is none.
const standsAt = (t) => {
  const open = stillOpen(t),
    step = stepOf(t),
    wait = waitsOn(t)
  if (step) return ['run', step]
  if (t.column === 'done') return ['done', t.doneAt ? dayOf(t.doneAt) : '']
  if (waitsFor(t)) return ['wait', 'You, on Home']
  // A question that `status` left out is not on Home.
  if (/(?:^|; )the operator is asked: /.test(t.because) && ['waiting', 'later'].includes(t.column)) return ['wait', 'You']
  if (open.some((p) => p.seen?.checks === 'failing')) return ['fail', 'CI failed']
  if (lastFailed(t)) return ['fail', 'Failed']
  if (t.column === 'stalled' && !landed(t)) return ['fail', 'Stalled']
  if (t.column === 'unknown') return ['unknown', '']
  if (open.length) return ['wait', 'PR ' + open[0].number]
  if (wait) return ['wait', wait]
  if (t.column === 'waiting') return ['wait', 'Waiting']
  if (t.prs?.some((p) => p.state === 'merged')) return ['next', 'Part merged']
  if (/^(before|after)-\d\d-\d\d$/.test(t.when)) return ['next', cap(t.when)]
  return ['next', t.column === 'todo' ? '' : Object.fromEntries(COL)[t.column]]
}

// How a thing stands, a word at the right of its row: only one that runs or failed has a colour.
const mark = (s) => (s?.[1] ? `<span class="st ${s[0]}">${e(s[1])}</span>` : '')
// A row, with a small line below its name where there is one: for a task its goal, for a question its Topic.
const card = ({ id, to, project, title, below, fact }, now) => {
  const name = `<span data-fit="" class="t">${e(wholeName(title))}</span>`
  return `<a class="card"${tip(title)} href="${e(to)}" id="${e(id)}"${now ? ' aria-current="true"' : ''}>${rowDot(project)}${
    below ? `<span class="names">${name}<span class="sub">${e(brief(below))}</span></span>` : name
  }${mark(fact)}</a>`
}

// The tasks. A question of research that is asked now is none, unless an item holds its Work.
const realTasks = () => {
    const asks = new Set(asksNow(forest().flatMap(([, L]) => L)).map((q) => q.work))
    return D.tasks.filter((t) => !t.unlisted || !asks.has(t.id))
  },
  // The questions that are asked now and that no item holds, each with the ID of its row, its step and for how long.
  asksAlone = () => asksNow(shownTopics()).filter((q) => !D.tasks.some((t) => !t.unlisted && t.runs.includes(q.work))),
  askRowId = (q) => 'now-' + q.work,
  askSays = (q) => {
    const w = D.running.find((r) => r.id === q.work)
    return (w?.step ? stepAt(w) : ['Asking', ago(q.at)]).filter(Boolean).join(', ')
  }

// Where a task can stand. Of what runs, failed or waits for the operator each has its row on the page Work; the others are behind a row with their
// number, each of which has an address of its own.
const GROUPS = { run: 'Running', fail: 'Failed', wait: 'Waiting', next: 'Next', unknown: 'State not known', done: 'Done' },
  COLOURS = { run: 'runs', fail: 'failed' },
  LISTS = { wait: 'waiting', next: 'next', unknown: 'unknown', done: 'done' },
  listTo = (k) => '#goals?tasks=' + LISTS[k],
  listAt = (hash) => Object.keys(LISTS).find((k) => listTo(k) === hash),
  isYours = (k, says) => k === 'wait' && says.startsWith('You'),
  // The list that a task is in, none for one that has its own row on the page.
  listWith = (t) => {
    const [k, says] = standsAt(t)
    return LISTS[k] && !isYours(k, says) ? k : undefined
  }
// The rows of the tasks that are shown by where they stand, those that wait for the operator as `you`. `goals` are all that were read.
const taskRows = (goals) => {
  const titles = new Map(goals.map((d) => [d.key, d.title])),
    of = { run: [], fail: [], you: [], wait: [], next: [], unknown: [], done: [] }
  for (const t of realTasks().filter(mine)) {
    const [k, says] = standsAt(t)
    of[isYours(k, says) ? 'you' : k].push({
      id: taskId(t),
      to: taskTo(t),
      project: t.project,
      title: t.title,
      below: titles.get(t.goal),
      fact: [COLOURS[k] ?? '', says],
      at: t.doneAt || '',
    })
  }
  for (const q of asksAlone())
    of.run.push({
      id: askRowId(q),
      to: topicTo(q.t),
      project: q.t.project,
      title: q.name,
      below: q.t.id && q.t.title,
      fact: [COLOURS.run, askSays(q)],
    })
  of.done.sort((a, b) => b.at.localeCompare(a.at))
  return of
}
// What may be missing of the tasks, each in a line. With any of it no number of them is sure.
const untoldTasks = () => more(shownOf(D.tasksLeft), 'tasks') + unlisted()
// The part Tasks. `row` is the ID of the row of what is open.
const tasksPart = (goals, row, told) => {
  const of = taskRows(goals),
    notes = untoldTasks(),
    unsure = notes ? '+' : ''
  return `<section id="tasks"><h2>Tasks</h2>${[...of.run, ...of.fail, ...of.you].map((x) => card(x, x.id === row)).join('')}${Object.keys(
    LISTS,
  )
    .map((k) => {
      const c = of[k].length + (k === 'done' ? shownOf(D.doneEarlier) : 0)
      return k === 'unknown' && !c
        ? ''
        : linkRow('tasks-' + k, listTo(k), '', GROUPS[k], ['', c || !unsure ? c + unsure : 'Not known'], 'tasks-' + k === row)
    })
    .join('')}${notIn(notes, told)}</section>`
}
// One of the lists, opened.
const listHtml = (goals, k) => {
  const L = taskRows(goals)[k],
    early = k === 'done' ? shownOf(D.doneEarlier) : 0,
    notes = untoldTasks()
  return (
    (L.map((x) => card(x)).join('') || (early ? '' : none(notes ? 'Not known.' : 'No task is here.'))) +
    dim(early && `${n(early, 'older task')} ${early === 1 ? 'is' : 'are'} not shown.`) +
    notes
  )
}
