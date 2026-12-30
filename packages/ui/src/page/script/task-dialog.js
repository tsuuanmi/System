// The Works read so far, with no email while those are hidden.
const read0 = (X) => new Map(veil({ w: [...X.full.values()], accounts: R.accounts }).w.map((w) => [w.id, w]))

// These Works, the newest first, as changes: each with its reviews and repairs, from the first to the last. What still runs comes first,
// then what has an open one of the pull requests `prs`.
const chains = (X, L, prs = []) => {
  const full = read0(X),
    all = new Map(L.map((info) => [info.id, { id: info.id, info, w: full.get(info.id), x: known(info, full.get(info.id)) }])),
    root = (one, seen = new Set()) => {
      const of = all.get(one.info.reviews || one.info.repairs || one.w?.reviews || one.w?.repairs)
      return !of || seen.has(of) ? one : root(of, seen.add(of))
    },
    found = new Map()
  for (const one of [...all.values()].reverse()) {
    const of = root(one)
    if (!found.has(of)) found.set(of, [])
    if (one === of) found.get(of).unshift(one)
    else found.get(of).push(one)
  }
  const last = (chain) => (chain.some((c) => c.info.status === 'running') ? 0 : pullOf(chain, prs)?.state === 'open' ? 1 : 2)
  return [...found.values()].reverse().sort((a, b) => last(a) - last(b))
}

// The pull request of a change, as the list or its Works name it, with its state where it is one of `prs`. Of two with its number, in two
// repositories, it is the one with its address.
const pullOf = (chain, prs) => {
  const c = chain.findLast((c) => c.info.pull || c.w?.pr)
  if (!c) return
  const { number, url } = c.info.pull ?? { number: c.w.pr, url: c.w.published?.url },
    same = prs.filter((p) => p.number === number),
    its = same.length > 1 ? same.find((p) => url && p.url?.toLowerCase() === url.toLowerCase()) : same[0]
  return { number, told: !!its, state: its?.state }
}

// When the last step of a change ended, else when its last Work began.
const lastOf = (chain) =>
  chain
    .flatMap(({ info, w }) => [info.at || w?.admittedAt, ...(w?.steps ?? []).flatMap((s) => s.attempts.map((a) => a.endedAt))])
    .filter(Boolean)
    .sort()
    .at(-1)

// One change alone stands open. Of more each is a row that opens, the first open where it still goes on. `said` is the
// title above them and `prs` are the pull requests there.
const workRows = (X, all, said, prs = []) => {
  if (all.length === 1) return chainHtml(X, all[0], prs)
  return all
    .map((chain, i) => {
      const { id, x } = chain[0],
        pull = pullOf(chain, prs),
        on = pull?.state === 'open' || chain.some((c) => c.x.status === 'running'),
        { status } = (chain.find((c) => c.x.status === 'running') ?? chain.at(-1)).x,
        over = ['merged', 'closed'].includes(pull?.state),
        kind = (!over && own({ running: 'runs', failed: 'failed' }, status)) || '',
        named = x.title && wholeName(x.title) !== wholeName(said),
        says = [
          pull ? [`PR ${pull.number}`, pull.state].filter(Boolean).join(' ') : named && x.kind,
          !over && (kind || (status !== 'succeeded' && (own(ENDED, status) || status || '').toLowerCase())),
        ].filter(Boolean),
        [time = '', cost = ''] = sumOf(chain.map((c) => c.w || {})),
        at = lastOf(chain)
      return `<details class="work step${kind && ' ' + kind}" data-note="work ${e(id)}"${(S.open['work ' + id] ??= (on && !i) || undefined) ? ' open' : ''}><summary><i class="k"></i><span class="n">${e(named ? wholeName(bare(x.title)) : x.kind)}</span>${mark([kind, says.join(', ')])}<span class="f">${time}</span><span class="f">${cost}</span><span class="f at">${at ? moment(at) : ''}</span></summary><div class="held">${chainHtml(X, chain, [])}</div></details>`
    })
    .join('')
}

// What stands beside a list of changes: that they are read, why they were not, and the button for more.
const rest = (X, total) =>
  (X.busy ? '<p class="d gap" role="status">Reading the Works…</p>' : '') +
  bad(X.failed && veil({ f: `The Works could not be read: ${X.failed}.`, accounts: R.accounts }).f) +
  (!X.busy && (X.failed || total > X.want)
    ? `<p class="gap"><button data-older="1">${X.failed ? 'Read again' : `Show older (${total - X.want} more)`}</button></p>`
    : '')

// The Works are read once, and more of them on a press: the oldest of these reads is said.
const worksAt = (X) =>
  dim([...X.full.values()].some((w) => w.total?.costUsd !== undefined) && 'Costs are at API prices, not what is paid.') +
  readAt(X.at ? `, its Works at ${till(X.at)}` : '')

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
  const all = chains(t, b.works),
    name = wholeName(b.title || b.id),
    head = pane
      ? paneHead(whose(b.project, 'No project'), e(name), [runs && `Began ${ago(runs.since)} ago`, b.id].filter(Boolean).join(', '))
      : `<h2>${e(name)}</h2><p class="d">${whose(b.project, 'No project')}, ${e(b.id)}${b.works.length > 1 ? `, ${b.works.length} times` : ''}</p>`
  return `${head}${runs ? `<p class="gap">${e(doing(runs))} ${workersOf(runs)}</p>` : ''}${b.why === false ? '' : `<h2>Why</h2><p class="wrap">${e(b.reason ? because(b.full ?? b.reason) : 'The reason was not read.')}</p>`}${b.why === false ? '' : '<h2>Works</h2>'}${workRows(t, all.slice(0, t.want), b.title || b.id)}${rest(t, all.length)}${worksAt(t)}`
}

// What the facts of a task say too: that Works of it run, or that pull requests of it are open or merged, the last on a day.
const RAN = RegExp('^' + IDS + ' runs?$'),
  STANDS = /^(\S+(?:, \S+)*)(?: and \d+ more)? (?:is|are) (open|merged|closed)(?:, the last on ([\d-]+))?$/,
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
    gone = parts.map((s, i) => (wait < 0 || i < wait || (!wait && ['merged', 'closed'].includes(STANDS.exec(s)?.[2]))) && repeats(t, s)),
    says = plain(t)
      .split('; ')
      .filter((s, i) => s && !gone[i])
  if (t.column === 'unknown') says[0] = 'could not be checked: ' + (says[0] ?? '')
  return {
    last: parts.map((s, i) => gone[i] && STANDS.exec(s)?.[3]).find(Boolean),
    says: why(t, says.map((s) => s.replace(/^\p{Ll}+(?=[\s,.:…]|$)/u, (word) => cap1(word)) + (/[.!?…]$/.test(s) ? '' : '.')).join(' ')),
  }
}

// When a task was done: a list that was written by hand has the day alone.
const doneOn = (t) => (!t.doneAt ? '' : ' ' + (t.doneAt.length > 10 ? moment : dayOf)(t.doneAt))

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
  const all = t.works && chains(X, t.works, t.prs || t.pulls),
    total = all?.length,
    works = !all
      ? '<p class="d">The Works are not known: the Host gave no whole list of this Project.</p>'
      : !total
        ? `<p class="d">${/the Host holds no Work w-/.test(t.because) ? 'The Host no longer holds the Works this task names.' : 'No Work yet.'}</p>`
        : `<div>${workRows(X, all.slice(0, X.want), t.title, t.prs || t.pulls)}</div>${rest(X, total)}`,
    state = own(Object.fromEntries(COL), t.column),
    { says, last } = standing(t),
    done = t.column === 'done',
    stood = (waitsFor(t) ? `${GROUPS[0][1]}, ${state.toLowerCase()}` : state) + (done ? doneOn(t) : ''),
    sums = sumOf((all || []).slice(0, X.want).flatMap((chain) => chain.map((c) => c.w || {})))
      .filter(Boolean)
      .join(', '),
    facts = [
      own(SIGNS, t.column) ? `<span class="bad">${stood}</span>` : stood,
      still.join(', ') + (last && !done ? (prs.length === 1 ? ' ' : ', the last ') + dayOf(last) : ''),
      shut && fold(`prs ${t.project} ${t.id}`, over.length + ' merged or closed', `<ul class="prs">${shut}</ul>`),
      e(t.workers.map(called).join(', ')),
      !done && t.when && 'Due ' + e(cap(t.when).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())),
      sums && (total > X.want ? `Last ${X.want} changes: ` : '') + sums,
      e(t.id),
    ].filter(Boolean)
  return `<h2><span class="d who">${whose(t.project)}</span>${e(wholeName(t.title))}</h2><div class="d facts">${facts.map((x) => `<div>${x}</div>`).join('')}</div>${says || t.byHand ? `<p class="d stands">${says}${t.byHand ? ' <span class="tag">Written by hand</span>' : ''}</p>` : ''}${works}${worksAt(X)}`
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

// What is read of the Works of a task or of one Work, the changes 10 at a time.
const reader = (of) => ({ ...of, want: 10, full: new Map(), busy: false, failed: '' })

// What was read is written where it is shown: on the page for what stands beside a list, else in the dialog.
const repaint = (X) => {
  if (X && X === (beside() ? P : W)) draw()
  else if (X === T && $('dlg').open) paint()
}

// The Works of the changes that are shown are read, those not read yet or all of them `again`, in as few asks as the dashboard takes.
const readWorks = async (mine, again) => {
  mine.begun = true
  const of = mine.work ? rowOf(mine.work) || mine.row : D.tasks.find((t) => t.project === mine.project && t.id === mine.id),
    ids = chains(mine, of?.works || [], of?.prs || of?.pulls)
      .slice(0, mine.want)
      .flatMap((chain) => chain.map((c) => c.id))
      .filter((id) => again || !mine.full.has(id))
  if (mine.busy || !ids.length) return
  mine.busy = true
  mine.failed = ''
  mine.again = again
  if (again) mine.at = undefined
  repaint(mine)
  const began = clock(),
    path = mine.work
      ? `failed.json?work=${encodeURIComponent(mine.work)}`
      : `item.json?project=${encodeURIComponent(mine.project)}&item=${encodeURIComponent(mine.id)}`
  try {
    for (let i = 0; i < ids.length; i += 50) {
      const got = await within(LONG, async (signal) => {
        const a = await fetch(`${path}&works=${ids.slice(i, i + 50)}`, { cache: 'no-store', signal })
        if (!a.ok)
          throw Error(
            a.status === 404 ? `the dashboard no longer lists this ${mine.work ? 'Work' : 'task'}` : 'the dashboard answered ' + a.status,
          )
        return a.json()
      })
      if (got.failed) throw Error(got.failed)
      for (const w of got.works) mine.full.set(w.id, w)
      mine.at ??= began
    }
  } catch (x) {
    mine.failed = x instanceof TypeError ? 'the dashboard did not answer' : x.message
  }
  mine.busy = false
  repaint(mine)
}

// The dialog follows the address, but where the task of the address stands beside the list.
const sync = () => {
  const k = beside() ? undefined : named0()
  if (beside() && P && !P.begun) readWorks(P)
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
