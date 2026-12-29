// A review and a repair stand under the change they belong to, where its row is shown.
const workRows = (all, full) => {
  const known = new Map(all.map((w) => [w.id, w])),
    rows = all.slice(0, T.want),
    here = new Set(rows.map((w) => w.id)),
    of = new Map()
  for (const w of rows) {
    const up = w.reviews ? (known.get(w.reviews)?.repairs ?? w.reviews) : w.repairs,
      top = up && up !== w.id && here.has(up) ? up : w.id,
      g = of.get(top) || of.set(top, []).get(top)
    g.push({ w, top })
  }
  return (
    (rows.some((w) => full.get(w.id)?.total?.costUsd !== undefined) ? '<p class="d">Costs are at API prices, not what is paid.</p>' : '') +
    [...of]
      .flatMap(([top, g]) => g.sort((a, b) => (b.w.id === top) - (a.w.id === top)))
      .map(({ w, top }) => workRow(w, full.get(w.id), w.id !== top))
      .join('')
  )
}

// The Works read so far, with no email while those are hidden.
const read0 = () => new Map(veil({ w: [...T.full.values()], accounts: R.accounts }).w.map((w) => [w.id, w]))

// The end of a list of Works: that they are read, why they were not, and the button for more.
const rest = (total) =>
  (T.busy ? '<p class="d gap" role="status">Reading the Works…</p>' : '') +
  bad(T.failed && veil({ f: `The Works could not be read: ${T.failed}.`, accounts: R.accounts }).f) +
  (!T.busy && (T.failed || total > T.want)
    ? `<p class="gap"><button data-older="1">${T.failed ? 'Read again' : `Show older Works (${total - T.want} more)`}</button></p>`
    : '')

// The Works of the dialog are read once, and more of them on a press: the oldest of these reads is said.
const worksAt = () => readAt(T.at ? `, its Works at ${till(T.at)}` : '')

// What stands for the status of a Work that ran and that the page lists no more.
const GONE = 'No longer listed'

// The row that holds the Work whose dialog is open: of failed Works, or the one of a running Work or a published change.
const rowOf = (id) => {
  const failed = D.failures.rows.find((r) => r.works.some((w) => w.id === id)),
    r = D.running.find((w) => w.id === id),
    w = r || D.ended.done.find((w) => w.id === id && w.workflow === 'development' && link(w.url))
  return (
    failed ||
    (w && {
      id,
      title: w.title,
      project: w.project,
      why: false,
      works: [{ id, title: w.title, workflow: w.workflow, status: r ? 'running' : 'succeeded', at: w.since }],
    })
  )
}

// One that ran, or was a published change, and is in no list any more keeps what was read of it, its end too.
const ENDS = ['succeeded', 'failed', 'cancelled']
const workHtml = () => {
  const now = rowOf(T.work),
    was = T.row
  if (now) T.row = now
  const b =
    now ||
    (was?.why === false && {
      ...was,
      works: was.works.map((w) =>
        w.status === 'running' ? { ...w, status: ENDS.find((s) => s === T.full.get(w.id)?.status) || GONE } : w,
      ),
    })
  if (!b) return '<h2>Work</h2><p class="d">This Work is no longer listed.</p>'
  return `<h2>${e(bare(b.title || b.id))}</h2><p class="d">${whose(b.project, 'No project')}, ${e(b.id)}${b.works.length > 1 ? `, ${b.works.length} times` : ''}</p>${b.why === false ? '' : `<h2>Why</h2><p class="wrap">${e(b.reason ? because(b.full ?? b.reason) : 'The reason was not read.')}</p>`}<h2>${b.why === false ? 'Steps' : 'Works'}</h2>${workRows(b.works, read0())}${rest(b.works.length)}${worksAt()}`
}

const taskHtml = () => {
  const i = D.tasks.findIndex((t) => t.project === T.project && t.id === T.id),
    t = D.tasks[i]
  // Not in a list that was read whole, or of a Project that no list could be of.
  // `status` cuts a long ID and ends it with "…", so the open task may be that one.
  if (!t)
    return `<h2>Task</h2><p class="d">${!D.tasks.some((x) => x.project === T.project && x.id.endsWith('…') && T.id.startsWith(x.id.slice(0, -1))) && (D.tasksWhole.includes(T.project) || (!D.listsUnknown && !D.listsLeft && !D.projects.includes(T.project))) ? 'This task is not in the list.' : 'The task list is not known, so this task cannot be shown.'}</p>`
  const prs = t.prs
    ? t.prs.map(
        (p) =>
          `<li>${out0(p.url, `PR ${e(p.number)}`)} <span class="d">${p.state ? e(p.state) : 'state not known: ' + e(p.unknown)}</span></li>`,
      )
    : t.pulls.map((p) => `<li>${out0(p.url, `PR ${e(p.number)}`)}</li>`)
  // Of more than five, those that are over are one fold.
  const over = prs.length > 5 ? prs.filter((_, i) => ['merged', 'closed'].includes(t.prs?.[i].state)) : [],
    still = prs.filter((x) => !over.includes(x)),
    list = (L) => (L.length ? `<ul class="prs">${L.join('')}</ul>` : '')
  const full = read0(),
    total = t.works?.length
  const works = !t.works
    ? '<p class="d">The Works are not known: the Host gave no whole list of this Project.</p>'
    : !total
      ? `<p class="d">${/the Host holds no Work w-/.test(t.because) ? 'The Host no longer holds the Works this task names.' : 'No Work yet.'}</p>`
      : workRows(t.works, full) + rest(total)
  return `<h2>${e(bare(t.title))}</h2><p class="d">${whose(t.project)}, ${e(t.id)}</p>${wide() ? dim(dots([t.workers.map(called).join(', '), t.when && dueOf(t)])) : ''}<p><b>${e(own(Object.fromEntries(COL), t.column))}:</b> ${reason(t)}</p>${prs.length ? `<h2>Pull requests</h2>${list(still)}${over.length ? `<div class="shut">${fold(`prs ${t.project} ${t.id}`, over.length + ' merged or closed', list(over))}</div>` : ''}` : ''}<h2>Works</h2>${works}${worksAt()}`
}

// Drawn again, the dialog keeps its place and the focus.
const paint = (first) => {
  const d = $('dlg'),
    at = d.scrollTop,
    f = !first && key(document.activeElement),
    h = T.work ? workHtml() : taskHtml()
  if (first) show(h)
  else {
    d.innerHTML = h + CLOSE
    const t = d.querySelector('h2')
    t.id = 'dh'
    t.tabIndex = -1
    d.scrollTop = at
    if (f) d.querySelector(f)?.focus({ preventScroll: true })
  }
}

const readWorks = async () => {
  const mine = T,
    of = mine.work ? rowOf(mine.work) || mine.row : D.tasks.find((t) => t.project === mine.project && t.id === mine.id)
  if (mine.busy || !of?.works?.length) return
  mine.busy = true
  mine.failed = ''
  paint()
  const began = clock()
  try {
    const got = await within(LONG, async (signal) => {
      const a = await fetch(
        `${mine.work ? `failed.json?work=${encodeURIComponent(mine.work)}` : `item.json?project=${encodeURIComponent(mine.project)}&item=${encodeURIComponent(mine.id)}`}&from=${mine.asked}`,
        { cache: 'no-store', signal },
      )
      if (!a.ok)
        throw Error(
          a.status === 404 ? `the dashboard no longer lists this ${mine.work ? 'Work' : 'task'}` : 'the dashboard answered ' + a.status,
        )
      return a.json()
    })
    if (got.failed) throw Error(got.failed)
    for (const w of got.works) mine.full.set(w.id, w)
    mine.at ??= began
    mine.asked += 10
  } catch (x) {
    mine.failed = x instanceof TypeError ? 'the dashboard did not answer' : x.message
  }
  mine.busy = false
  if (mine === T && $('dlg').open) paint()
}

// The dialog follows the address.
const sync = () => {
  const k = named0()
  if (T?.work) {
    if (!k && $('dlg').open) return paint()
    T = undefined
  }
  if (!k) {
    if (T) {
      T = undefined
      if ($('dlg').open) $('dlg').close()
    }
    return
  }
  if (!D?.at) return
  if (T && T.project === k[0] && T.id === k[1] && $('dlg').open) return paint()
  T = { project: k[0], id: k[1], want: 10, asked: 0, full: new Map(), busy: false, failed: '' }
  paint(true)
  readWorks()
}
