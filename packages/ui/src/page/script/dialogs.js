const CLOSE = '<p class="end2"><button class="round" data-close="1" aria-label="Close">' + svg('close') + '</button></p>'
const show = (h) => {
  const from = key(pressed) || followed || key(document.activeElement) || 'h1'
  if (!$('dlg').open) opener = from
  followed = undefined
  shownAcc = shownAsk = undefined
  turn++
  $('dlg').innerHTML = h + CLOSE
  bars()
  const t = $('dlg').querySelector('h2')
  t.id = 'dh'
  t.tabIndex = -1
  if (!$('dlg').open) $('dlg').showModal()
  if (sending) tell(STILL)
  dims()
  t.focus()
}

const act = {
  now: () => load(true),
  login,
  send,
  change,
  into,
  begin,
  project: (p) => {
    S.project = S.project === p ? '' : p
    // A task of another Project does not stay beside the list of this one.
    if (S.project && beside() && named0() && named0()[0] !== p) {
      history.replaceState(null, '', '#tasks')
      last = location.hash
    }
    draw()
  },
  more: (k) => {
    const L = () => [...$($('dlg').open ? 'dlg' : 'view').querySelectorAll(`#${CSS.escape('col-' + k)} :is(.card,.open,.an)`)],
      was = new Set(L().map(key))
    S.more[k] = true
    draw()
    L()
      .find((x) => !was.has(key(x)))
      ?.focus()
  },
  // Of the open dialog, else of what stands beside the list: nothing behind an open dialog can be pressed. "again" reads what
  // is shown once more, and so does a press after that read failed.
  older: (v) => {
    const X = $('dlg').open ? T : P
    if (X.busy) return
    if (v !== 'again' && !X.failed) X.want += 10
    readWorks(X, v === 'again' || (X.failed && X.again))
  },
  close: () => $('dlg').close(),
  wait: (k) => {
    const a = D.asked.find((x) => askId(x) === k)
    if (!a) return
    pick({ kind: 'wait', key: k })
    if (wide()) return
    show(askPane(a))
    shownAsk = true
  },
  sign: (r) => {
    pick({ kind: 'sign', key: r })
    if (!wide()) act.acc(r)
  },
  // An Account among the others: in the middle of Home, but where the Accounts themselves stand there.
  quota: (r) => (wide() && homeList() && !only() ? pick({ kind: 'acc', key: r }) : act.acc(r)),
  acc: (r) => {
    show(accHtml(r))
    shownAcc = r
  },
  insight: (k) => show(insightHtml(taught().find((x) => x.key === k))),
  point: (k) => show(pointHtml(k)),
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
    const r = D.results.find((x) => x.id === id)
    show(`<h2>${e(bare(r.title || r.id))}</h2><p class="d">${e(answered(r))}</p><div id="whole" class="say whole gap"></div>`)
    whole(id)
  },
  reanswer: (id) => {
    $('dh').focus()
    whole(id)
  },
}
