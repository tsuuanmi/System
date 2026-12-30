// What a row of a task says, and how one is found.
const order = new Intl.Collator(undefined, { numeric: true }).compare

const to0 = (t) => `#${e(view0())}?task=${e(encodeURIComponent(t.project))}/${e(encodeURIComponent(t.id))}`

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
    (t.works?.length ? t.works[0].status === 'failed' : /^its last Work w-[0-9a-f]{16} failed(?=$|;|…)/.test(t.because))

// The one fact of a row, the first that holds, with its kind: of one that is done its day. A `when` in other words than a day is none.
const factOf = (t) => {
  if (t.column === 'done') return t.doneAt && ['', dayOf(t.doneAt)]
  const open = stillOpen(t),
    step = stepOf(t)
  if (open.some((p) => p.seen?.checks === 'failing')) return ['failed', CI.failing]
  if (step) return ['runs', step]
  if (lastFailed(t)) return ['failed', 'Failed']
  if (open.length) return ['pull', 'PR ' + open[0].number]
  if (/^(before|after)-\d\d-\d\d$/.test(t.when)) return ['due', cap(t.when)]
}

// How a thing stands, a word at the right of its row: only one that runs or failed has a colour.
const mark = (s) => (s ? `<span class="st ${s[0]}">${e(s[1])}</span>` : '')
// The sign of a task that stands in the group In progress though nothing is known to move it.
const SIGNS = { stalled: ['failed', 'Stalled'], unknown: ['unknown', 'Not known'] },
  // Of one whose pull requests are all merged nothing is stuck.
  landed = (t) => t.column === 'stalled' && t.prs?.length > 0 && t.prs.every((p) => p.state === 'merged'),
  sign = (t) => mark(landed(t) ? ['', 'Merged'] : own(SIGNS, t.column)),
  ends = (t) => (sign(t) ? `<span class="ends">${sign(t)}${mark(factOf(t))}</span>` : mark(factOf(t)))
const taskRow = (t) =>
  `<a class="card"${tip(t.title)} href="${to0(t)}"${beside() && P?.project === t.project && P.id === t.id ? ' aria-current="true"' : ''}>${dot(t.project)}<span class="t">${e(wholeName(t.title))}</span>${ends(t)}</a>`
