const heads = () => [
    ['task', 'Task'],
    ['status', 'Status'],
    ...(wide() ? [['project', 'Project']] : []),
    ['why', 'Why'],
    ['worker', 'Worker'],
    ['due', 'Due'],
  ],
  order = new Intl.Collator(undefined, { numeric: true }).compare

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

const to0 = (t) => `#${e(view0())}?task=${e(encodeURIComponent(t.project))}/${e(encodeURIComponent(t.id))}`,
  opens = (t, name) => `<a class="task"${tip(t.title)} href="${to0(t)}">${e(name)}</a>`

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

// Whether a Work of a task runs, by its Works or, where the page does not have them, by the reason; and whether the last one
// failed, which the reason begins with.
const RUNS = RegExp('(?:^|; )' + IDS + ' runs?(?=$|;|…)'),
  runs = (t) => (t.works ? t.works.some((w) => w.status === 'running') : t.column === 'progress' && RUNS.test(t.because)),
  signOf = (t) =>
    runs(t)
      ? ['runs', 'Running']
      : /^its last Work w-[0-9a-f]{16} failed(?=$|;|…)/.test(t.because)
        ? ['failed', 'Failed']
        : t.column === 'stalled'
          ? ['stalled', 'Stalled']
          : undefined,
  // When its newest Work began, else when it is due; one that is done is due no more.
  dueOf = (t) => 'due ' + cap(t.when).replace(/^./, (c) => c.toLowerCase()),
  timeOf = (t) => {
    const at = t.works?.[0]?.at
    return at ? ago(at) + ' ago' : t.column === 'done' || !t.when ? '' : dueOf(t)
  }

// How a thing stands, a word at the right of its row: only one that runs or failed has a colour.
const mark = (s) => (s ? `<span class="st ${s[0]}">${s[1]}</span>` : '')
const card = (t, name) => {
  const s = signOf(t),
    at = timeOf(t)
  return `<a class="card"${tip(t.title)} href="${to0(t)}">${dot(t.project)}<span class="t">${e(name)}</span>${at ? `<span class="st">${e(at)}</span>` : ''}${mark(s)}</a>`
}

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

// The order is a column, with "-" when turned round, and one that the layout does not have is the usual order. Empty cells
// stay last, and equal rows keep their order.
const ordered = () => (heads().some(([k]) => k === S.sort.replace('-', '')) ? S.sort : ''),
  sorted = (rows) => {
    const by = ordered()
    if (!by) return rows
    const key = KEY[by.replace('-', '')],
      way = by.endsWith('-') ? -1 : 1
    return rows
      .map((r) => [key(r), r])
      .sort(([a], [b]) => (a && b ? way * order(a, b) : !a - !b))
      .map((x) => x[1])
  }
