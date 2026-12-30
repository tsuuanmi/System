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

// The one fact of a row, the first that holds, with its kind: the step that runs, and of one that is done its day. A `when` in other words
// than a day is none.
const factOf = (t) => {
  const open = stillOpen(t),
    step = stepOf(t)
  if (step) return ['runs', step]
  if (t.column === 'done') return t.doneAt && ['', dayOf(t.doneAt)]
  if (open.some((p) => p.seen?.checks === 'failing')) return ['failed', 'CI failed']
  if (lastFailed(t)) return ['failed', 'Failed']
  if (open.length) return ['pull', 'PR ' + open[0].number]
  if (/^(before|after)-\d\d-\d\d$/.test(t.when)) return ['due', cap(t.when)]
}

// How a thing stands, a word at the right of its row: only one that runs or failed has a colour.
const mark = (s) => (s ? `<span class="st ${s[0]}">${e(s[1])}</span>` : '')
// The sign of a task that stands in the group In progress though nothing is known to move it.
const SIGNS = { stalled: ['failed', 'Stalled'], unknown: ['unknown', 'Not known'] },
  // Nothing is stuck where all pull requests are merged and nothing further is linked. After a last Work that failed, was cancelled or was
  // not published the reason says that in its place, but not after a review that failed.
  landed = (t) =>
    t.column === 'stalled' &&
    /nothing further is linked$/.test(t.because) &&
    !lastFailed(t) &&
    t.prs?.length > 0 &&
    t.prs.every((p) => p.state === 'merged'),
  sign = (t) => mark(landed(t) ? ['', 'Merged'] : own(SIGNS, t.column)),
  // A running Work of no item says beside its step which pull request it reads.
  ends = (t) => {
    const first = sign(t),
      fact = mark(factOf(t)) + (t.reads ? mark(['', 'PR ' + t.reads]) : '')
    return first || t.reads ? `<span class="ends">${first}${fact}</span>` : fact
  }
const taskRow = (t) =>
  `<a class="card"${tip(t.title)} href="${to0(t)}"${beside() && P?.project === t.project && P.id === t.id ? ' aria-current="true"' : ''}>${dot(t.project)}<span data-fit="" class="t">${e(wholeName(t.title))}</span>${ends(t)}</a>`
