// The Works in the dialog of one, as rows.
const workRows = (X, all, full) => {
  const rows = all.slice(0, X.want)
  return (
    (rows.some((w) => full.get(w.id)?.total?.costUsd !== undefined) ? PRICES : '') + rows.map((w) => workRow(X, w, full.get(w.id))).join('')
  )
}

// The Works read so far, with no email while those are hidden.
const read0 = (X) => new Map(veil({ w: [...X.full.values()], accounts: R.accounts }).w.map((w) => [w.id, w]))

// What stands beside a list of Works: that they are read, why they were not, and the button for more.
const rest = (X, total) =>
  (X.busy ? '<p class="d gap" role="status">Reading the Works…</p>' : '') +
  bad(X.failed && veil({ f: `The Works could not be read: ${X.failed}.`, accounts: R.accounts }).f) +
  (!X.busy && (X.failed || total > X.want)
    ? `<p class="gap"><button data-older="1">${X.failed ? 'Read again' : `Show older Works (${total - X.want} more)`}</button></p>`
    : '')

// The Works are read once, and more of them on a press: the oldest of these reads is said.
const worksAt = (X) => readAt(X.at ? `, its Works at ${till(X.at)}` : '')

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
// `t` holds what was read of the Work. In the pane its short name stands above its whole title.
const workHtml = (t, pane) => {
  const now = rowOf(t.work),
    was = t.row,
    runs = D.running.find((r) => r.id === t.work)
  if (now) t.row = now
  const b =
    now ||
    (was?.why === false && {
      ...was,
      works: was.works.map((w) =>
        w.status === 'running' ? { ...w, status: ENDS.find((s) => s === t.full.get(w.id)?.status) || GONE } : w,
      ),
    })
  if (!b) return '<h2>Work</h2><p class="d">This Work is no longer listed.</p>'
  const whole = bare(b.title || b.id),
    name = brief(b.title || b.id),
    head = pane
      ? paneHead(whose(b.project, 'No project'), name, [runs && `Began ${ago(runs.since)} ago`, b.id].filter(Boolean).join(', ')) +
        (whole === name ? '' : `<p class="wrap">${e(whole)}</p>`)
      : `<h2>${e(whole)}</h2><p class="d">${whose(b.project, 'No project')}, ${e(b.id)}${b.works.length > 1 ? `, ${b.works.length} times` : ''}</p>`
  return `${head}${runs ? `<p class="gap">${e(doing(runs))} ${workersOf(runs)}</p>` : ''}${b.why === false ? '' : `<h2>Why</h2><p class="wrap">${e(b.reason ? because(b.full ?? b.reason) : 'The reason was not read.')}</p>`}<h2>${b.why === false ? 'Steps' : 'Works'}</h2>${workRows(t, b.works, read0(t))}${rest(t, b.works.length)}${worksAt(t)}`
}

// The reason of a task in sentences, one for each of its parts. A name that begins one, as `owner/name#41`, stays as it is.
const sentences = (t) =>
  why(
    t,
    ((t.column === 'unknown' ? 'could not be checked: ' : '') + plain(t))
      .split('; ')
      .filter(Boolean)
      .map((s) => s.replace(/^\p{Ll}+(?=[\s,.:…]|$)/u, (word) => cap1(word)) + (/[.!?…]$/.test(s) ? '' : '.'))
      .join(' '),
  )

// A task, in its dialog and beside the list: its Project and short name, how it stands with its pull requests, its whole title where
// the name lacks some of it, its Works as steps from the first to the last, and all else in a fold.
const taskHtml = (X) => {
  const t = D.tasks.find((t) => t.project === X.project && t.id === X.id)
  // Not in a list that was read whole, or of a Project that no list could be of.
  // `status` cuts a long ID and ends it with "…", so the open task may be that one.
  if (!t)
    return `<h2>Task</h2><p class="d">${!D.tasks.some((x) => x.project === X.project && x.id.endsWith('…') && X.id.startsWith(x.id.slice(0, -1))) && (D.tasksWhole.includes(X.project) || (!D.listsUnknown && !D.listsLeft && !D.projects.includes(X.project))) ? 'This task is not in the list.' : 'The task list is not known, so this task cannot be shown.'}</p>`
  const prs = (t.prs || t.pulls).map(
    (p) => out0(p.url, `PR ${e(p.number)}`) + (!t.prs ? '' : ' ' + (p.state ? e(p.state) : 'state not known: ' + e(p.unknown))),
  )
  // Of more than five, those that are over are one fold.
  const over = prs.length > 5 ? prs.filter((_, i) => ['merged', 'closed'].includes(t.prs?.[i].state)) : [],
    still = prs.filter((x) => !over.includes(x))
  const full = read0(X),
    total = t.works?.length,
    works = !t.works
      ? '<p class="d">The Works are not known: the Host gave no whole list of this Project.</p>'
      : !total
        ? `<p class="d">${/the Host holds no Work w-/.test(t.because) ? 'The Host no longer holds the Works this task names.' : 'No Work yet.'}</p>`
        : `${rest(X, total)}<div>${t.works
            .slice(0, X.want)
            .reverse()
            .map((w) => workStep(X, w, full.get(w.id)))
            .join('')}</div>`,
    k = `${t.project} ${t.id}`,
    name = taskName(t),
    state = GROUPS.find(([g]) => g === groupOf(t))[1]
  return `<h2><span class="d who">${whose(t.project)}</span>${e(name)}</h2><p class="d stands">${[state, ...still].join(', ')}</p>${shortened(t.title, name) ? `<p class="wrap whole-title">${e(bare(t.title))}</p>` : ''}${works}<div class="about">${fold(
    'about ' + k,
    'About this task',
    `${dim(t.id)}${dim(dots([t.workers.map(called).join(', '), t.when && dueOf(t)]))}<p><b>${e(own(Object.fromEntries(COL), t.column))}:</b> ${sentences(t)}${t.byHand ? ' <span class="tag">Written by hand</span>' : ''}</p>${over.length ? `<div class="shut">${fold('prs ' + k, over.length + ' merged or closed', `<ul class="prs">${over.map((x) => `<li>${x}</li>`).join('')}</ul>`)}</div>` : ''}${worksAt(X)}`,
  )}</div>`
}

// Written again, the dialog keeps its place, the focus and the cursor in a field.
const rewrite = (h) => {
  const d = $('dlg'),
    at = d.scrollTop,
    x = document.activeElement,
    f = key(x),
    caret = x?.id === 'num' ? [x.selectionStart, x.selectionEnd] : undefined
  d.innerHTML = h + CLOSE
  const t = d.querySelector('h2')
  t.id = 'dh'
  t.tabIndex = -1
  d.scrollTop = at
  const back = f && d.querySelector(f)
  back?.focus({ preventScroll: true })
  if (caret) back?.setSelectionRange?.(...caret)
}
const paint = (first) => (first ? show : rewrite)(T.work ? workHtml(T) : taskHtml(T))

// What is read of the Works of a task or of one Work, 10 at a time.
const reader = (of) => ({ ...of, want: 10, asked: 0, full: new Map(), busy: false, failed: '' })

// What was read is written where it is shown: on the page for what stands beside a list, else in the dialog.
const repaint = (X) => {
  if (X && X === (beside() ? P : W)) draw()
  else if (X === T && $('dlg').open) paint()
}

const readWorks = async (mine, from = mine.asked) => {
  const of = mine.work ? rowOf(mine.work) || mine.row : D.tasks.find((t) => t.project === mine.project && t.id === mine.id)
  if (mine.busy || !of?.works?.length) return
  mine.busy = true
  mine.failed = ''
  repaint(mine)
  const began = clock()
  try {
    const got = await within(LONG, async (signal) => {
      const a = await fetch(
        `${mine.work ? `failed.json?work=${encodeURIComponent(mine.work)}` : `item.json?project=${encodeURIComponent(mine.project)}&item=${encodeURIComponent(mine.id)}`}&from=${from}`,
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
    mine.asked = Math.max(mine.asked, from + 10)
  } catch (x) {
    mine.failed = x instanceof TypeError ? 'the dashboard did not answer' : x.message
  }
  mine.busy = false
  repaint(mine)
}

// The dialog follows the address, but where the task of the address stands beside the list.
const sync = () => {
  const k = beside() ? undefined : named0()
  if (beside() && P && !P.begun) {
    P.begun = true
    readWorks(P)
  }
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
  T = reader({ project: k[0], id: k[1] })
  paint(true)
  readWorks(T)
}
