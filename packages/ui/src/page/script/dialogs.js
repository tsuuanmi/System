const CLOSE =
  '<p class="end2"><button class="round" data-close="1" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></p>'
// The heading of the dialog names it, and can have the focus.
const fill = (h) => {
  $('dlg').innerHTML = h + CLOSE
  const t = $('dlg').querySelector('h2')
  t.id = 'dh'
  t.tabIndex = -1
  return t
}
const show = (h) => {
  const from = key(pressed) || followed || key(document.activeElement) || 'h1'
  if (!$('dlg').open) opener = from
  followed = undefined
  shownAcc = shownAsk = undefined
  turn++
  const t = fill(h)
  bars()
  if (!$('dlg').open) $('dlg').showModal()
  if (sending) say0(STILL)
  dims()
  t.focus()
}
// Written again, the dialog keeps its place and the focus.
const rewrite = (h) => {
  const d = $('dlg'),
    at = d.scrollTop,
    frames = [...d.querySelectorAll('.frame[id]')].map((x) => [x.id, x.scrollLeft]),
    f = key(document.activeElement)
  fill(h)
  d.scrollTop = at
  for (const [id, x] of frames) Object.assign(d.querySelector('#' + id) || {}, { scrollLeft: x })
  if (f) d.querySelector(f)?.focus({ preventScroll: true })
}

// The dialog of a task: with a Project and an ID, that of another one.
const paint = (project, id) => {
  const all = tell(id === undefined ? 'dialog' : 'task', { key: project, value: id }),
    end = all.indexOf('\n')
  T = { nth: +all.slice(0, end), project: project ?? T.project, id: id ?? T.id }
  ;(id === undefined ? rewrite : show)(all.slice(end + 1))
}
// What was read is written where it is shown: on the page for what stands beside a list, else in the dialog.
const repaint = (nth) => {
  if (beside() && P?.nth === nth) draw()
  else if (T?.nth === nth && $('dlg').open) paint()
}
// The Works of the changes that are shown are read, in as few asks as the dashboard takes; `how` is a press on "older" (1) or that all are
// read once more (again).
const readWorks = async (nth, how = '') => {
  const { project, id, works } = ask('read', { nth, key: how })
  if (P?.nth === nth) P.begun = true
  if (!works.length) return
  repaint(nth)
  let failed = ''
  try {
    for (let i = 0; i < works.length; i += 50) {
      const body = await got(
        `item.json?project=${encodeURIComponent(project)}&item=${encodeURIComponent(id)}&works=${works.slice(i, i + 50)}`,
        'the dashboard no longer lists this task',
      )
      failed = tell('works', { nth }, body)
      if (failed) break
    }
  } catch (x) {
    failed = whyOf(x)
  }
  tell('end', { nth, value: failed })
  repaint(nth)
}
// The dialog follows the address, but where the task of the address stands beside the list.
const sync = () => {
  const k = beside() ? undefined : named0()
  if (beside() && P && !P.begun) readWorks(P.nth)
  if (!k) {
    if (T) {
      T = undefined
      if ($('dlg').open) $('dlg').close()
    }
    return
  }
  if (!F.at) return
  if (T && T.project === k[0] && T.id === k[1] && $('dlg').open) return paint()
  paint(...k)
  readWorks(T.nth)
}

// The whole text of an answer is read when its dialog is open, and only then. Until it is in, the conclusion that the list gives stands there.
const whole = async (id) => {
  const mine = turn,
    put0 = (value, body) => void ($('whole').innerHTML = tell('whole', { key: id, value }, body))
  put0('')
  let body,
    failed = ''
  try {
    body = await got('answer.json?work=' + encodeURIComponent(id), 'the dashboard no longer lists this answer')
  } catch (x) {
    failed = whyOf(x)
  }
  if (here(mine)) put0(failed, body)
}

const pick = (kind, k) => {
  tell('pick', { key: kind, value: k })
  if (wide()) draw()
}

const act = {
  now: () => load(true),
  login,
  send,
  change,
  into: (p) => {
    tell('into', { key: p })
    for (const b of document.querySelectorAll('button[data-into]')) b.setAttribute('aria-pressed', b.dataset.into === p)
  },
  begin: () => show(tell('begin')),
  project: (p) => {
    // A task of another Project does not stay beside the list of this one.
    if (tell('project', { key: p }) && beside() && named0() && named0()[0] !== p) {
      history.replaceState(null, '', '#tasks')
      last = location.hash
    }
    draw()
  },
  more: (k) => {
    const L = () => [...$($('dlg').open ? 'dlg' : 'view').querySelectorAll(`#${CSS.escape('col-' + k)} :is(.card,.open,.an)`)],
      was = new Set(L().map(key))
    tell('more', { key: k })
    draw()
    L()
      .find((x) => !was.has(key(x)))
      ?.focus()
  },
  // Of the open dialog, else of what stands beside the list: nothing behind an open dialog can be pressed.
  older: (v) => readWorks(($('dlg').open ? T : P).nth, v),
  close: () => $('dlg').close(),
  wait: (k) => {
    const h = tell('wait', { key: k })
    if (!h) return
    pick('wait', k)
    if (wide()) return
    show(h)
    shownAsk = true
  },
  sign: (r) => {
    pick('sign', r)
    if (!wide()) act.acc(r)
  },
  // An Account among the others: in the middle of Home, but where the Accounts themselves stand there.
  quota: (r) => (tell('roomy') ? pick('acc', r) : act.acc(r)),
  acc: (r) => {
    show(tell('acc', { key: r }))
    shownAcc = r
  },
  insight: (k) => show(tell('insight', { key: k })),
  point: (k) => show(tell('point', { key: k })),
  // A press in the contents leads to its heading, also from a part behind the report.
  head: (k) => {
    aim = { k, of: paper.key }
    want = 'head-' + k
    if ($(want)) {
      bring()
      spot()
    } else location.hash = paper.to
  },
  foot: (k) => {
    want = 'source-' + k
    bring()
  },
  cite: (k) => {
    want = `cite-${k}-1`
    bring()
  },
  answer: (id) => {
    show(tell('answer', { key: id }))
    whole(id)
  },
  reanswer: (id) => {
    $('dh').focus()
    whole(id)
  },
}
