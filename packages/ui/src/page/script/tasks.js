// The page of Tasks: one list in groups with the chosen task beside it, or a table.

// The groups in their order: a name, whether it is open until a press folds it, and a line that says what it means.
const GROUPS = [
  ['waits', 'Waits for you', true],
  ['progress', 'In progress', true],
  ['waiting', 'Waiting', false, 'Waiting: starts by itself or by you once the thing named is there.'],
  ['todo', 'To do', true],
  ['later', 'Later', false, 'Later: put aside on purpose, not planned yet.'],
  ['done', 'Done', false],
]

// The pull requests of a task that are open: by its list, or without that by the list of the open ones, which `seen` is of. One
// that a press of this page merged is not.
const stillOpen = (t) =>
    (t.prs || t.pulls)
      .map((p) => {
        const seen = p.url && D.pulls.find((x) => x.url === p.url)
        return { ...p, seen, repository: seen?.repository ?? /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\//.exec(p.url || '')?.[1] ?? '' }
      })
      .filter((p) => (p.state === 'open' || (!p.state && p.seen)) && !done(fateAt(p))),
  // Whether something asked of the operator in the same Project names one of them.
  waitsFor = (t) => {
    const asked = D.asked.filter((a) => a.project === t.project).flatMap((a) => a.linked || [])
    return (
      asked.length > 0 &&
      stillOpen(t).some((p) => asked.some((x) => x.number === p.number && x.repository.toLowerCase() === p.repository.toLowerCase()))
    )
  },
  // The group of its state: one that has a sign is in progress.
  stateGroup = (t) => (own(SIGNS, t.column) ? 'progress' : t.column),
  groupOf = (t) => (waitsFor(t) ? 'waits' : stateGroup(t)),
  // These tasks in the order of their states, so that those with a sign come after those that move.
  byState = (L) => COL.flatMap(([k]) => L.filter((t) => t.column === k)),
  // The groups that have one of these tasks, each with its tasks.
  inGroups = (L) => {
    const of = byState(L).map((t) => [groupOf(t), t])
    return GROUPS.map(([k, name, open, says]) => ({ k, name, open, says, tasks: of.flatMap(([g, t]) => (g === k ? [t] : [])) })).filter(
      (g) => g.tasks.length,
    )
  }

// Tasks is a table where that was pressed, in the wide layout only. Else a task stands beside the list there.
const tabled = () => wide() && S.mode === 'table',
  beside = () => wide() && !tabled() && view0() === 'tasks'

// That task: the one of the address, or until one is chosen the first in progress that has a Work, else the first of the list. It
// stays while it is in the list, whatever a read brings before it.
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
  const t = L.find((g) => g.k === 'progress')?.tasks.find((t) => t.column === 'progress' && t.works?.length) || all[0]
  if (t && is(t.project, t.id)) P.auto = true
  else P = t && reader({ project: t.project, id: t.id, auto: true })
  return P
}

// A group folds at its heading. It shows 8 of its rows, and the rest on a press.
const MOST = 8
const groupOfRows = ({ k, name, open, says, dotted }, count, rows, end = '') => {
  const note = 'group ' + k
  return `<details class="g" id="col-${k}" data-note="${note}"${(S.open[note] ?? open) ? ' open' : ''}><summary><h2>${name}${count ? ` <span class="d">${count}</span>` : ''}</h2></summary>${says ? dim(says) : ''}${rows
    .slice(0, S.more[k] ? rows.length : MOST)
    .join('')}${moreOf(k, S.more[k] ? 0 : rows.length - MOST, dotted)}${end}</details>`
}

// The list or the table, and the parts of it that change while a task is looked for.
const tasks = (p) => {
  const table = tabled(),
    typed = sought(),
    all = D.tasks.filter((t) => !p || t.project === p),
    total = D.tasks.length
  // A filter of the table is its id in S, its name, the word for all, the values that occur, and whether a task has one.
  const filters = table
    ? [
        ['status', 'Status', 'All statuses', GROUPS.filter(([k]) => all.some((t) => stateGroup(t) === k)), (t, v) => stateGroup(t) === v],
        [
          'worker',
          'Worker',
          'All Workers',
          [
            ...[...new Set(all.flatMap((t) => t.workers))].map((r) => [r, called(r)]).sort((a, b) => order(a[1], b[1])),
            ...(all.some(alone) ? [['-', 'Nobody']] : []),
          ],
          (t, v) => (v === '-' ? alone(t) : t.workers.includes(v)),
        ],
        ['when', 'Due', 'Any time', [...new Set(all.map((t) => t.when))].filter(Boolean).map((w) => [w, cap(w)]), (t, v) => t.when === v],
      ]
    : []
  // One whose value no task has holds nothing back.
  const on = filters.filter(([id, , , options]) => options.some(([v]) => v === S[id])),
    L = all.filter((t) => on.every(([id, , , , is]) => is(t, S[id])) && has(t, typed)),
    held = on.length > 0 || !!p || typed.length > 0
  const names = p ? [p] : D.projects,
    left = names.reduce((s, x) => s + (own(D.tasksLeft, x) || 0), 0),
    bad = names
      .filter((x) => own(D.tasksUnknown, x))
      .map((x) => `<p class="bad">${e(x)}: ${e(own(D.tasksUnknown, x))}</p>`)
      .join(''),
    lists = D.listsLeft
      ? `<p class="d gap">The task lists of ${D.listsLeft} more ${D.listsLeft === 1 ? 'Project' : 'Projects'} are not shown.</p>`
      : ''
  // Those done over 7 days ago.
  const early = names.reduce((s, x) => s + (own(D.doneEarlier || {}, x) || 0), 0),
    gone = more(left, 'tasks') + (p && all.length ? '' : lists),
    others = all.length && D.listsUnknown ? `<p class="d gap">Other task lists are not known. ${WHY}</p>` : ''
  const unread = !all.length && D.listsUnknown && `The task lists are not known. ${WHY}`
  const count = !total ? '' : held ? `${L.length} of ${n(total, 'task')} shown` : n(total, 'task'),
    unset = total && held ? '<button data-clear="1">Clear filters</button>' : ''
  const bar = `<div class="row bar${table ? '' : ' slim'}"><input id="find" type="search" aria-label="Find a task" placeholder="Find a task" autocomplete="off" autocapitalize="none" spellcheck="false" value="${e(S.find)}">${wide() ? `<button id="mode" data-mode="${table ? 'list' : 'table'}">${table ? 'List' : 'Table'}</button>` : ''}${filters.map(([id, name, any, options]) => `<select id="${id}" aria-label="${name}"><option value="">${any}</option>${options.map(([v, h]) => `<option value="${e(v)}"${v === S[id] ? ' selected' : ''}>${e(h)}</option>`).join('')}</select>`).join('')}<span id="count" class="d" role="status">${count}</span><span id="unset">${unset}</span>${table && S.sort ? '<button data-usual="1">Usual order</button>' : ''}</div>`
  const found =
    (L.length
      ? table
        ? tableOf(L)
        : inGroups(L)
            .map((g) =>
              groupOfRows(
                g,
                g.tasks.length,
                g.tasks.map(taskRow),
                g.k === 'done' && early ? `<p class="d gap">${n(early, 'older task')} ${early === 1 ? 'is' : 'are'} not shown.</p>` : '',
              ),
            )
            .join('')
      : all.length
        ? none('No task here.')
        : gone || bad
          ? ''
          : none(unread || 'No task here.')) +
    gone +
    others +
    changed(p, typed)
  return { count, unset, found, whole: `${newer(['todo.list'])}${bad}${bar}<div id="found">${found}</div>` }
}

const HEADS = [
  ['task', 'Task'],
  ['status', 'Status'],
  ['project', 'Project'],
  ['why', 'Why'],
  ['worker', 'Worker'],
  ['due', 'Due'],
]
const tableOf = (L) =>
  `<table class="stack"><thead><tr>${HEADS.map(([k, h]) => `<th${S.sort.replace('-', '') === k ? ` aria-sort="${S.sort === k ? 'ascending' : 'descending'}"` : ''}><button data-sort="${k}">${h}</button>`).join('')}</tr></thead><tbody>${sorted(
    byState(L).map((t) => ({ t, rank: String(COL.findIndex(([k]) => k === t.column)) })),
  )
    .map(
      ({ t }) =>
        `<tr><td><span class="text"><a class="task"${tip(t.title)} href="${to0(t)}">${e(taskName(t))}</a></span></td><td>${GROUPS.find(([k]) => k === stateGroup(t))[1]}${sign(t) && '<br>' + sign(t)}</td><td>${whose(t.project)}</td><td><span class="text">${reason(t, false)}</span></td><td>${tags(t.workers, '', words)}</td><td>${e(cap(t.when))}</td></tr>`,
    )
    .join('')}</tbody></table>`
