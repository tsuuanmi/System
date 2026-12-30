// The page of Tasks: one list in groups with the chosen task beside it.

// The groups in their order: a name, whether it is open until a press folds it, and a line that says what it means.
const GROUPS = [
  ['running', 'Running', true],
  ['waits', 'Waits for you', true],
  ['progress', 'In progress', true],
  ['waiting', 'Waiting', false, 'Starts by hand once the thing named is there.'],
  ['todo', 'To do', true],
  ['later', 'Later', false, 'Put aside on purpose, not planned yet.'],
  ['done', 'Done', false, 'Listed tasks, the last 7 days.'],
]

// The pull requests of a task that are open: by its list, or without that by the list of the open ones, which `seen` is of.
const stillOpen = (t) =>
    (t.prs || t.pulls)
      .map((p) => {
        const seen = p.url && D.pulls.find((x) => x.url === p.url)
        return { ...p, seen, repository: seen?.repository ?? /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\//.exec(p.url || '')?.[1] ?? '' }
      })
      .filter((p) => p.state === 'open' || (!p.state && p.seen)),
  // Whether something asked of the operator in the same Project names one of them.
  waitsFor = (t) => {
    const asked = D.asked.filter((a) => a.project === t.project).flatMap((a) => a.linked || [])
    return (
      asked.length > 0 &&
      stillOpen(t).some((p) => asked.some((x) => x.number === p.number && x.repository.toLowerCase() === p.repository.toLowerCase()))
    )
  },
  // One that has a sign is in progress.
  groupOf = (t) => (waitsFor(t) ? 'waits' : stepOf(t) ? 'running' : own(SIGNS, t.column) ? 'progress' : t.column),
  // These tasks in the order of their states, so that those with a sign come after those that move.
  byState = (L) => COL.flatMap(([k]) => L.filter((t) => t.column === k)),
  // The groups that have one of these tasks, each with its tasks.
  inGroups = (L) => {
    const of = byState(L).map((t) => [groupOf(t), t])
    return GROUPS.map(([k, name, open, says]) => ({ k, name, open, says, tasks: of.flatMap(([g, t]) => (g === k ? [t] : [])) })).filter(
      (g) => g.tasks.length,
    )
  }

// In the wide layout a task stands beside the list.
const beside = () => wide() && view0() === 'tasks'

// That task: the one of the address, or until one is chosen the first of the list. It stays while it is in the list, whatever a read brings before it.
const stand = () => {
  if (!beside()) return
  const k = named0(),
    is = (project, id) => P?.project === project && P.id === id
  if (k) {
    if (!is(...k)) P = reader({ project: k[0], id: k[1] })
    P.auto = false
    return P
  }
  const L = inGroups(D.tasks.filter(mine)),
    all = L.flatMap((g) => g.tasks)
  if (P?.auto && all.some((t) => is(t.project, t.id))) return P
  const t = all[0]
  if (t && is(t.project, t.id)) P.auto = true
  else P = t && reader({ project: t.project, id: t.id, auto: true })
  return P
}

// A group folds at its heading. It shows 8 of its rows, and the rest on a press.
const MOST = 8
const groupOfRows = ({ k, name, open, says }, count, rows, end = '') => {
  const note = 'group ' + k
  return `<details class="g" id="col-${k}" data-note="${note}"${(S.open[note] ?? open) ? ' open' : ''}><summary><h2>${name}${count ? ` <span class="d">${count}</span>` : ''}</h2></summary>${says ? dim(says) : ''}${rows
    .slice(0, S.more[k] ? rows.length : MOST)
    .join('')}${moreOf(k, S.more[k] ? 0 : rows.length - MOST)}${end}</details>`
}

// A running Work that no task holds, and its step. One that reads a pull request is named after that.
const looseRow = (w) => {
  const name = w.reads?.title || w.title || w.id
  return `<div class="card" id="run-${e(w.id)}" tabindex="-1"${tip(name)}>${dot(w.project)}<span data-fit="" class="t">${e(brief(name))}</span><span class="ends">${mark(['runs', stepAt(w)])}${mark(w.reads && ['', 'PR ' + w.reads.number])}</span></div>`
}

// The list, and the parts of it that change while a task is looked for.
const tasks = (p) => {
  const typed = sought(),
    all = D.tasks.filter((t) => !p || t.project === p),
    L = all.filter((t) => has(t, typed)),
    names = p ? [p] : D.projects,
    cut = names.reduce((s, x) => s + (own(D.tasksLeft, x) || 0), 0),
    // Those done over 7 days ago.
    early = names.reduce((s, x) => s + (own(D.doneEarlier || {}, x) || 0), 0),
    unread =
      names
        .filter((x) => own(D.tasksUnknown, x))
        .map((x) => bad(`${x}: ${own(D.tasksUnknown, x)}`))
        .join('') +
      more(cut, 'tasks') +
      (D.listsLeft ? dim(`The task lists of ${n(D.listsLeft, 'more Project')} are not shown.`) : '') +
      (D.listsUnknown ? bad('The task lists are not known.') : ''),
    apart = typed.length ? [] : loose(),
    groups = inGroups(L)
  // Where every running Work that is known is of another Project, those that were left out are still said.
  if (!typed.length && (apart.length || D.runningLeft) && groups[0]?.k !== 'running')
    groups.unshift({ k: 'running', name: 'Running', open: true, tasks: [] })
  const found =
    (groups
      .map((g) =>
        groupOfRows(
          g,
          g.tasks.length + (g.k === 'running' ? apart.length : 0),
          [...g.tasks.map(taskRow), ...(g.k === 'running' ? apart.map(looseRow) : [])],
          g.k === 'running'
            ? left()
            : g.k === 'done' && early
              ? `<p class="d gap">${n(early, 'older task')} ${early === 1 ? 'is' : 'are'} not shown.</p>`
              : '',
        ),
      )
      .join('') || (unread ? '' : none('No task here.'))) + unread
  return {
    count: typed.length ? n(L.length, 'task') + ' found' : '',
    found,
    whole: `<div class="row bar slim"><input id="find" type="search" aria-label="Find a task" placeholder="Find a task" autocomplete="off" autocapitalize="none" spellcheck="false" value="${e(S.find)}"><span id="count" class="d" role="status">${typed.length ? n(L.length, 'task') + ' found' : ''}</span></div><div id="found">${found}</div>`,
  }
}
