// The page of Tasks: one list in groups with the chosen task beside it.

// The groups in their order: a name, whether it is open until a press folds it, and a line that says what it means.
const GROUPS = [
  ['running', 'Running', true],
  ['waits', 'Waits for you', true],
  ['progress', 'In progress', true],
  ['waiting', 'Waiting', false, 'Cannot start yet: each says what it waits for.'],
  ['todo', 'To do', true],
  ['later', 'Later', false, 'Put aside on purpose.'],
  ['done', 'Done', false, 'The last 7 days.'],
]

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
  // Whether the operator is asked on it, or for the merge of an open pull request of it. A running Work of no item is one that runs, whatever it reads.
  waitsFor = (t) =>
    !t.unlisted &&
    D.asked.some(
      (a) =>
        a.project === t.project &&
        (askedOn(a.item, t) ||
          stillOpen(t).some((p) =>
            a.pulls.some((x) => x.number === p.number && x.repository?.toLowerCase() === p.repository.toLowerCase()),
          )),
    ),
  // One that has a sign is in progress.
  groupOf = (t) => (waitsFor(t) ? 'waits' : stepOf(t) ? 'running' : own(SIGNS, t.column) ? 'progress' : t.column),
  // These tasks in the order of their states, so that those with a sign come after those that move. Of those that are done the newest is first.
  byState = (L) =>
    COL.flatMap(([k]) => {
      const of = L.filter((t) => t.column === k)
      return k === 'done' ? of.sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || '')) : of
    }),
  // The groups that have one of these tasks, each with its tasks. A running Work of no item, whose ID is that of its task, is no row where
  // Research shows it as asked now: `asks` counts these.
  inGroups = (L) => {
    const shown = new Set(asksNow(tree()).map((q) => q.work)),
      asks = L.filter((t) => shown.has(t.id)),
      of = byState(L.filter((t) => !asks.includes(t))).map((t) => [groupOf(t), t])
    return GROUPS.map(([k, name, open, says]) => ({
      k,
      name,
      open,
      says,
      tasks: of.flatMap(([g, t]) => (g === k ? [t] : [])),
      asks: k === 'running' ? asks.length : 0,
    })).filter((g) => g.tasks.length || g.asks)
  },
  asksRow = (c) =>
    c
      ? `<a class="it near" href="${ASKS}">${rowDot('')}<span class="t">${n(c, 'research question')}</span><span class="st">Research ›</span></a>`
      : ''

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

// A task that the address names is seen in the list: its group opens, with all its rows where it is not among the first, and `draw` brings
// its row into view. This is done once for a task, so a group that is folded by hand after that stays folded.
let led, bringRow
const lead0 = () => {
  const [project, id] = named0() || [],
    to = id !== undefined ? to0({ project, id }) : undefined
  if (to === led) return
  led = undefined
  for (const { k, tasks } of inGroups(D.tasks.filter(mine))) {
    const at = tasks.findIndex((t) => t.project === project && t.id === id)
    if (at < 0) continue
    led = bringRow = to
    S.open['group ' + k] = true
    if (at >= MOST) S.more[k] = true
  }
}

// The list.
const tasks = (p) => {
  const names = p ? [p] : D.projects,
    cut = names.reduce((s, x) => s + (own(D.tasksLeft, x) || 0), 0),
    // Those done over 7 days ago.
    early = names.reduce((s, x) => s + (own(D.doneEarlier || {}, x) || 0), 0),
    unread =
      more(cut, 'tasks') +
      (D.listsLeft ? dim(`The task lists of ${n(D.listsLeft, 'more Project')} are not shown.`) : '') +
      (D.listsUnknown ? bad('The task lists are not known.') : ''),
    groups = inGroups(D.tasks.filter((t) => !p || t.project === p))
  // Where every running Work that is known is of another Project, those that were left out are still said.
  if (D.runningLeft && groups[0]?.k !== 'running') groups.unshift({ k: 'running', name: 'Running', open: true, tasks: [], asks: 0 })
  return (
    (groups
      .map((g) =>
        groupOfRows(
          g,
          g.tasks.length + g.asks,
          g.tasks.map(taskRow),
          g.k === 'running'
            ? asksRow(g.asks) + left()
            : g.k === 'done' && early
              ? `<p class="d gap">${n(early, 'older task')} ${early === 1 ? 'is' : 'are'} not shown.</p>`
              : '',
        ),
      )
      .join('') || (unread ? '' : none('No task here.'))) + unread
  )
}
