// The tasks of a goal: what a row says, and in which order they stand.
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
  // Whether a question is asked on it, or for the merge of an open pull request of it. A running Work of no item is one that runs, whatever it reads.
  asksOn = (a, t) =>
    !t.unlisted &&
    a.project === t.project &&
    (askedOn(a.item, t) ||
      stillOpen(t).some((p) => a.pulls.some((x) => x.number === p.number && x.repository?.toLowerCase() === p.repository.toLowerCase()))),
  waitsFor = (t) => D.asked.some((a) => asksOn(a, t))

// The step of a running Work, and that of a task of which one runs; and whether the last Work of a task failed, which without its Works
// the reason begins with.
const stepAt = (w) => (w?.atCheck ? 'At the Check' : w?.step ? stepName(w.step) : w?.waiting ? 'Waiting' : 'Running'),
  stepOf = (t) => {
    const L = D.running.filter((r) => t.runs.includes(r.id))
    return t.runs.length ? stepAt(L.find((r) => r.step) ?? L[0]) : ''
  },
  lastFailed = (t) =>
    t.column !== 'done' &&
    (t.works?.length ? t.works[0].status === 'failed' : /^its last Work w-[0-9a-f]{16} failed(?=$|;|…)/.test(t.because))

// The sign of a task that is in progress though nothing is known to move it.
const SIGNS = { stalled: ['failed', 'Stalled'], unknown: ['unknown', 'Not known'] },
  // Nothing is stuck where all pull requests are merged and nothing further is linked. After a last Work that failed, was cancelled or was
  // not published the reason says that in its place, but not after a review that failed.
  landed = (t) =>
    t.column === 'stalled' &&
    /nothing further is linked$/.test(t.because) &&
    !lastFailed(t) &&
    t.prs?.length > 0 &&
    t.prs.every((p) => p.state === 'merged')

// The state of a task in a word or two, the first that holds, with its kind. A `when` in other words than a day is none. A running Work of no item
// says beside its step which pull request it reads.
const factOf = (t) => {
  const open = stillOpen(t),
    step = stepOf(t)
  if (step) return ['runs', step + (t.reads ? ', PR ' + t.reads : '')]
  if (t.column === 'done') return ['', 'Done' + (t.doneAt ? ' ' + dayOf(t.doneAt) : '')]
  if (waitsFor(t)) return ['', 'Waits for you']
  if (open.some((p) => p.seen?.checks === 'failing')) return ['failed', 'CI failed']
  if (lastFailed(t)) return ['failed', 'Failed']
  if (landed(t)) return ['', 'Merged']
  if (own(SIGNS, t.column)) return SIGNS[t.column]
  if (open.length) return ['pull', 'PR ' + open[0].number]
  return /^(before|after)-\d\d-\d\d$/.test(t.when) ? ['due', cap(t.when)] : ['', Object.fromEntries(COL)[t.column]]
}

// How a thing stands, a word at the right of its row: only one that runs or failed has a colour.
const mark = (s) => (s?.[1] ? `<span class="st ${s[0]}">${e(s[1])}</span>` : '')
const taskRow = (t, now) =>
  `<a class="card"${tip(t.title)} href="${e(taskTo(t))}" id="${e(taskId(t))}"${now ? ' aria-current="true"' : ''}>${rowDot(t.project)}<span data-fit="" class="t">${e(wholeName(t.title))}</span>${mark(factOf(t))}</a>`

// The tasks of a place: those that run, then those that wait, first for the operator and then in the order of their states, then those done, the newest first. Of
// each it shows 8, and the rest on a press. Below the open goal of the wide layout those done are behind one row. `open` is the task that is open,
// whose row is seen when it opens and when it comes to another place.
const MOST = 8
const taskRows = (x, open) => {
  const rank = (t) => (waitsFor(t) ? -1 : COL.findIndex(([k]) => k === t.column)),
    part = (t) => (stepOf(t) ? 'run' : t.column === 'done' ? 'done' : 'wait')
  return ['run', 'wait', 'done']
    .map((k) => {
      const L = x.tasks.filter((t) => part(t) === k),
        id = `${k} ${x.row}`
      L.sort(k === 'done' ? (a, b) => (b.doneAt || '').localeCompare(a.doneAt || '') : k === 'wait' ? (a, b) => rank(a) - rank(b) : () => 0)
      if (!L.length) return ''
      const at = L.indexOf(open),
        folds = wide() && k === 'done'
      if (at >= MOST) S.more[id] = true
      if (at >= 0) {
        if (folds && (S.row !== taskId(open) || S.part !== id)) S.open[id] = true
        S.part = id
      }
      const rows = `<section id="col-${e(id)}">${L.slice(0, S.more[id] ? L.length : MOST)
        .map((t) => taskRow(t, t === open))
        .join('')}${moreOf(id, S.more[id] ? 0 : L.length - MOST)}</section>`
      return folds ? fold(id, `${L.length} done`, rows) : rows
    })
    .join('')
}
