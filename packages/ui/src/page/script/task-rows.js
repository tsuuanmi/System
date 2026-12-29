// What a row of a task says, how one is found, and the order of the table.
const order = new Intl.Collator(undefined, { numeric: true }).compare

// Due: now, then the days of before- and after-, then other words. A day names no year: it is the one nearest to today,
// at most half a year away.
const due = (w) => {
  const m = /^(before|after)-(\d\d)-(\d\d)$/.exec(w)
  if (!m) return !w ? '' : w === 'now' ? 'a' : 'c' + w
  const now = clock(),
    y = now.getFullYear(),
    off = new Date(y, m[2] - 1, +m[3]) - now,
    year = off > 1577e7 ? y - 1 : off < -1577e7 ? y + 1 : y
  return `b${year}-${m[2]}-${m[3]} ${m[1] === 'before' ? 0 : 1}`
}

const to0 = (t) => `#${e(view0())}?task=${e(encodeURIComponent(t.project))}/${e(encodeURIComponent(t.id))}`

// The short name of a task, the same in its row and where it is opened, made once for a view.
let nameOf, namedFor
const taskName = (t) => {
  if (namedFor !== D) {
    namedFor = D
    nameOf = naming(D.tasks.map((x) => x.title))
  }
  return nameOf(t.title)
}

// The words typed, without regard to case and accents. Some letters are no letter with an accent to Unicode.
const flatly = (t) =>
  t
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[đøł]/g, (c) => ({ đ: 'd', ø: 'o', ł: 'l' })[c])

const sought = () => flatly(S.find).split(/\s+/).filter(Boolean),
  has = (t, L) => {
    const all = flatly([t.title, t.id, t.project].join('\n'))
    return L.every((w) => all.includes(w))
  }

// The step that runs now of a task, by its Works or, where the page does not have them, by the reason; and whether its last Work
// failed, which without them the reason begins with.
const RUNS = RegExp('(?:^|; )' + IDS + ' runs?(?=$|;|…)'),
  stepOf = (t) => {
    const ids = t.works
      ? t.works.filter((w) => w.status === 'running').map((w) => w.id)
      : (t.column === 'progress' && RUNS.exec(t.because)?.[1].split(', ')) || []
    if (!ids.length) return
    const r = D.running.find((r) => ids.includes(r.id) && r.step)
    return !r ? 'Running' : r.atCheck ? 'At the Check' : stepName(r.step)
  },
  lastFailed = (t) =>
    t.column !== 'done' &&
    (t.works?.length ? t.works[0].status === 'failed' : /^its last Work w-[0-9a-f]{16} failed(?=$|;|…)/.test(t.because)),
  dueOf = (t) => 'due ' + cap(t.when).replace(/^./, (c) => c.toLowerCase())

// The one fact of a row, the first that holds, with its kind. A `when` in other words than a day is none.
const factOf = (t) => {
  const open = stillOpen(t),
    step = stepOf(t)
  if (open.some((p) => p.seen?.checks === 'failing')) return ['failed', CI.failing]
  if (step) return ['runs', step]
  if (lastFailed(t)) return ['failed', 'Failed']
  if (open.length) return ['pull', 'PR ' + open[0].number]
  if (t.column !== 'done' && /^(before|after)-\d\d-\d\d$/.test(t.when)) return ['due', cap(t.when)]
}

// How a thing stands, a word at the right of its row: only one that runs or failed has a colour.
const mark = (s) => (s ? `<span class="st ${s[0]}">${e(s[1])}</span>` : '')
// The sign of a task that stands in the group In progress though nothing is known to move it.
const SIGNS = { stalled: ['failed', 'Stalled'], unknown: ['unknown', 'Not known'] },
  sign = (t) => mark(own(SIGNS, t.column)),
  ends = (t) => (sign(t) ? `<span class="ends">${sign(t)}${mark(factOf(t))}</span>` : mark(factOf(t)))
const taskRow = (t) =>
  `<a class="card"${tip(t.title)} href="${to0(t)}"${beside() && P?.project === t.project && P.id === t.id ? ' aria-current="true"' : ''}>${dot(t.project)}<span class="t">${e(taskName(t))}</span>${ends(t)}</a>`

// Without a Worker, and not only one whose Worker the page does not know.
const alone = (t) => !t.workers.length && !t.unsure
const KEY = {
  task: (r) => r.t.title,
  status: (r) => r.rank,
  project: (r) => r.t.project,
  why: (r) => plain(r.t),
  worker: (r) => r.t.workers.map(called).join(', '),
  due: (r) => due(r.t.when),
}

// The order is a column, with "-" when turned round. Empty cells stay last, and equal rows keep their order.
const sorted = (rows) => {
  if (!S.sort) return rows
  const key = KEY[S.sort.replace('-', '')],
    way = S.sort.endsWith('-') ? -1 : 1
  return rows
    .map((r) => [key(r), r])
    .sort(([a], [b]) => (a && b ? way * order(a, b) : !a - !b))
    .map((x) => x[1])
}
