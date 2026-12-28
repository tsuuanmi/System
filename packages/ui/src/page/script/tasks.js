// The page of Tasks in the parts that change while a task is looked for, and whole.
const tasks = (p) => {
  const phone = LIST.matches,
    typed = sought(),
    all = D.tasks.filter((t) => !p || t.project === p),
    total = D.tasks.length
  // A filter is its id in S, its name, the word for all, the values that occur, and whether a task has one. That of the list begins with Waiting.
  const filters = [
    [
      'status',
      'Status',
      'All statuses',
      (phone ? [...COL.filter(([k]) => k === 'waiting'), ...COL.filter(([k]) => k !== 'waiting')] : COL).filter(([k]) =>
        all.some((t) => t.column === k),
      ),
      (t, v) => t.column === v,
    ],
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
  // One whose value no task has holds nothing back.
  const on = filters.filter(([id, , , options]) => options.some(([v]) => v === S[id])),
    L = all.filter((t) => on.every(([id, , , , is]) => is(t, S[id])) && has(t, typed)),
    held = on.length > 0 || !!p || typed.length > 0
  // What the one button of a phone says is set, in place of the filters it folds away.
  const folded = on.length + (p ? 1 : 0)
  const TH = heads(),
    cols = COL.map(([k, h]) => [k, h, L.filter((t) => t.column === k)]).filter(([k, , c]) => k !== 'unknown' || c.length),
    names = p ? [p] : D.projects,
    left = names.reduce((s, x) => s + (own(D.tasksLeft, x) || 0), 0),
    bad = names
      .filter((x) => own(D.tasksUnknown, x))
      .map((x) => `<p class="bad">${e(x)}: ${e(own(D.tasksUnknown, x))}</p>`)
      .join(''),
    lists = D.listsLeft
      ? `<p class="d gap">The task lists of ${D.listsLeft} more ${D.listsLeft === 1 ? 'Project' : 'Projects'} are not shown.</p>`
      : ''
  const early = names.reduce((s, x) => s + (own(D.doneEarlier || {}, x) || 0), 0),
    gone =
      more(left, 'tasks') +
      (early ? `<p class="d gap">${n(early, 'task')} done over 7 days ago ${early === 1 ? 'is' : 'are'} not shown.</p>` : '') +
      (p && all.length ? '' : lists),
    others = all.length && D.listsUnknown ? `<p class="d gap">Other task lists are not known. ${WHY}</p>` : ''
  const unread = !all.length && D.listsUnknown && `The task lists are not known. ${WHY}`
  const most = phone ? 10 : 30,
    count = !total ? '' : held ? `${L.length} of ${n(total, 'task')} shown` : n(total, 'task'),
    unset = total && held ? '<button data-clear="1">Clear filters</button>' : ''
  const bar = `<div class="row bar"><input id="find" type="search" aria-label="Find a task" placeholder="Find a task" autocomplete="off" autocapitalize="none" spellcheck="false" value="${e(S.find)}"><span class="seg"><button data-mode="board" aria-pressed="${S.mode === 'board'}">${phone ? 'List' : 'Board'}</button><button data-mode="table" aria-pressed="${S.mode === 'table'}">Table</button></span><button class="fold" data-filters="1" aria-expanded="${S.filters}">Filters${folded ? `: ${folded} set` : ''}</button><span class="filters${S.filters ? ' open' : ''}"><select id="project" aria-label="Project"><option value="">All projects</option>${D.projects.map((x) => `<option${x === S.project ? ' selected' : ''}>${e(x)}</option>`).join('')}</select>${filters.map(([id, name, any, options]) => `<select id="${id}" aria-label="${name}"><option value="">${any}</option>${options.map(([v, h]) => `<option value="${e(v)}"${v === S[id] ? ' selected' : ''}>${e(h)}</option>`).join('')}</select>`).join('')}</span><span id="count" class="d" role="status">${count}</span><span id="unset">${unset}</span>${S.mode === 'table' && ordered() ? '<button class="usual" data-usual="1">Usual order</button>' : ''}</div>`
  const found = !L.length
    ? all.length
      ? none('No task here.') + gone + others
      : gone || (bad ? '' : none(unread || 'No task here.'))
    : (S.mode === 'board'
        ? `<div class="board${phone ? ' list' : ''}" id="board">${cols
            .map(
              ([k, h, c]) =>
                `<section class="col${c.length ? '' : ' none'}" id="col-${k}"><h2 class="ch">${h} <span class="d">${c.length}</span></h2>${c
                  .slice(0, S.more[k] ? c.length : most)
                  .map(card)
                  .join(
                    '',
                  )}${!S.more[k] && c.length > most ? `<p class="gap"><button data-more="${k}">Show ${c.length - most} more</button></p>` : ''}</section>`,
            )
            .join('')}</div>`
        : `<label class="sorter">Sort <select id="sort"><option value="">Usual order</option>${TH.flatMap(([k, h]) => [
            [k, h],
            [k + '-', h + ', reversed'],
          ])
            .map(([v, h]) => `<option value="${v}"${v === S.sort ? ' selected' : ''}>${h}</option>`)
            .join(
              '',
            )}</select></label><table class="stack"><thead><tr>${TH.map(([k, h]) => `<th${S.sort.replace('-', '') === k ? ` aria-sort="${S.sort === k ? 'ascending' : 'descending'}"` : ''}><button data-sort="${k}">${h}</button>`).join('')}</tr></thead><tbody>${sorted(
            cols.flatMap(([, h, c], i) => c.map((t) => ({ t, h, rank: String(i) }))),
          )
            .map(
              ({ t, h }) =>
                `<tr><td><span class="text">${opens(t)}</span></td>${phone ? `<td>${h}</td>` : `<td><i class="dot ${t.column}"></i>${h}</td><td>${e(t.project)}</td>`}<td><span class="text">${reason(t, phone && t.byHand)}</span></td><td>${tags(t.workers, '', words)}</td><td>${e(cap(t.when))}</td></tr>`,
            )
            .join('')}</tbody></table>`) +
      gone +
      others
  return { count, unset, found, whole: `${newer(['todo.list'])}${bad}${bar}<div id="found">${found}</div>` }
}

const chosen = () => (D.projects.includes(S.project) ? S.project : '')
