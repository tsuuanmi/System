// The Works read so far, with no email while those are hidden.
const read0 = (X) => new Map(veil({ w: [...X.full.values()], accounts: R.accounts }).w.map((w) => [w.id, w]))

// These Works as rows, under a heading that `said` a title; an `only` one is open from the start.
const workRows = (X, L, said, only) => {
  const full = read0(X)
  return L.map((w) => workRow(X, w, full.get(w.id), said, only)).join('')
}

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
const rowOf = (id, V = D) => {
  const failed = V.failures.rows.find((r) => r.works.some((w) => w.id === id)),
    r = V.running.find((w) => w.id === id),
    w = r || V.ended.done.find((w) => w.id === id && w.workflow === 'development' && link(w.url))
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
// `t` holds what was read of the Work.
const workHtml = (t, pane) => {
  const now = rowOf(t.work),
    was = veiled(t.row),
    runs = D.running.find((r) => r.id === t.work)
  if (now) t.row = rowOf(t.work, R)
  const b =
    now ||
    (was?.why === false && {
      ...was,
      works: was.works.map((w) =>
        w.status === 'running' ? { ...w, status: ENDS.find((s) => s === t.full.get(w.id)?.status) || GONE } : w,
      ),
    })
  if (!b) return '<h2>Work</h2><p class="d">This Work is no longer listed.</p>'
  const name = wholeName(b.title || b.id),
    head = pane
      ? paneHead(whose(b.project, 'No project'), e(name), [runs && `Began ${ago(runs.since)} ago`, b.id].filter(Boolean).join(', '))
      : `<h2>${e(name)}</h2><p class="d">${whose(b.project, 'No project')}, ${e(b.id)}${b.works.length > 1 ? `, ${b.works.length} times` : ''}</p>`
  return `${head}${runs ? `<p class="gap">${e(doing(runs))} ${workersOf(runs)}</p>` : ''}${b.why === false ? '' : `<h2>Why</h2><p class="wrap">${e(b.reason ? because(b.full ?? b.reason) : 'The reason was not read.')}</p>`}<h2>${b.why === false ? 'Steps' : 'Works'}</h2>${workRows(t, b.works.slice(0, t.want), b.title || b.id)}${rest(t, b.works.length)}${worksAt(t)}`
}

// What the facts of a task say too: that Works of it run, or that pull requests of it are open or merged, the last on a day.
const RAN = RegExp('^' + IDS + ' runs?$'),
  STANDS = /^(\S+(?:, \S+)*)(?: and \d+ more)? (?:is|are) (open|merged)(?:, the last on ([\d-]+))?$/,
  repeats = (t, part) => {
    const ran = RAN.exec(part)?.[1].split(', '),
      [, refs, state] = STANDS.exec(part) || [],
      its = (ref) => t.pulls.find((p) => p.ref === ref)?.url
    return ran
      ? ran.every((id) => t.works?.some((w) => w.id === id))
      : !!refs && refs.split(', ').every((ref) => its(ref) && t.prs?.some((p) => p.url === its(ref) && p.state === state))
  }

// Why a task stands there, in sentences: what no fact says, and all of a wait; and the last merge. A name as `owner/name#41` stays as it is.
const standing = (t) => {
  const parts = t.because.split('; '),
    wait = ['waiting', 'later', 'unknown'].includes(t.column) ? 0 : parts.findIndex((s) => s.startsWith('the list says it waits for: ')),
    gone = parts.map((s, i) => (wait < 0 || i < wait) && repeats(t, s)),
    says = plain(t)
      .split('; ')
      .filter((s, i) => s && !gone[i])
  if (t.column === 'unknown') says[0] = 'could not be checked: ' + (says[0] ?? '')
  return {
    last: parts.map((s, i) => gone[i] && STANDS.exec(s)?.[3]).find(Boolean),
    says: why(t, says.map((s) => s.replace(/^\p{Ll}+(?=[\s,.:…]|$)/u, (word) => cap1(word)) + (/[.!?…]$/.test(s) ? '' : '.')).join(' ')),
  }
}

// A task, in its dialog and beside the list: its Project and whole name, why it stands there, its facts, and its Works in order.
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
    still = prs.filter((x) => !over.includes(x)),
    shut = over.map((x) => `<li>${x}</li>`).join('')
  const total = t.works?.length,
    works = !t.works
      ? '<p class="d">The Works are not known: the Host gave no whole list of this Project.</p>'
      : !total
        ? `<p class="d">${/the Host holds no Work w-/.test(t.because) ? 'The Host no longer holds the Works this task names.' : 'No Work yet.'}</p>`
        : `${rest(X, total)}<div>${workRows(X, t.works.slice(0, X.want).reverse(), t.title, total === 1)}</div>`,
    state = own(Object.fromEntries(COL), t.column),
    { says, last } = standing(t),
    facts = [
      ['State', waitsFor(t) ? `${GROUPS[0][1]}, ${state.toLowerCase()}` : state],
      [
        prs.length === 1 ? 'Pull request' : 'Pull requests',
        [...still, last && 'the last on ' + last].filter(Boolean).join(', ') +
          (shut && fold(`prs ${t.project} ${t.id}`, over.length + ' merged or closed', `<ul class="prs">${shut}</ul>`)),
      ],
      ['Worker', e(t.workers.map(called).join(', '))],
      ['Due', e(cap(t.when))],
      ['ID', e(t.id)],
    ].filter(([, value]) => value)
  return `<h2><span class="d who">${whose(t.project)}</span>${e(wholeName(t.title))}</h2>${says || t.byHand ? `<p class="d stands">${says}${t.byHand ? ' <span class="tag">Written by hand</span>' : ''}</p>` : ''}<div class="opened"><dl class="facts">${facts.map(([word, value]) => `<div><dt class="d">${word}</dt><dd>${value}</dd></div>`).join('')}</dl><div>${works}${worksAt(X)}</div></div>`
}

// Written again, the dialog keeps its place, the focus and the cursor in a field.
const rewrite = (h) => {
  const d = $('dlg'),
    at = d.scrollTop,
    frames = [...d.querySelectorAll('.frame[id]')].map((x) => [x.id, x.scrollLeft]),
    x = document.activeElement,
    f = key(x),
    caret = x?.id === 'num' ? [x.selectionStart, x.selectionEnd] : undefined
  d.innerHTML = h + CLOSE
  const t = d.querySelector('h2')
  t.id = 'dh'
  t.tabIndex = -1
  d.scrollTop = at
  for (const [id, x] of frames) Object.assign(d.querySelector('#' + id) || {}, { scrollLeft: x })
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
