const CLOSE = '<p class="end2"><button class="round" data-close="1" aria-label="Close">' + svg('close') + '</button></p>'
const show = (h) => {
  const from = key(pressed) || followed || key(document.activeElement) || 'h1'
  if (!$('dlg').open) opener = from
  followed = undefined
  shownAcc = shownAsk = spoken = undefined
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
  unsay: (i) => {
    kept = kept.filter((x) => x.id !== +i)
    air()
  },
  now: () => load(true),
  save,
  login,
  hide: () => {
    hide = !hide
    try {
      localStorage.setItem('hide-emails', hide ? '1' : '')
    } catch {}
    D = veil(R)
    draw()
  },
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
    const L = () => [...$($('dlg').open ? 'dlg' : 'view').querySelectorAll(`#${CSS.escape('col-' + k)} :is(.card,.open,.an,.acc)`)],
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
    pick({ kind: 'wait', key: askId(R.asked[D.asked.indexOf(a)], R.asked) })
    if (wide()) return
    show(askHtml(a))
    shownAsk = true
  },
  sign: (r) => {
    pick({ kind: 'sign', key: r })
    if (!wide()) act.acc(r)
  },
  others: () => show(othersHtml()),
  acc: (r) => {
    show(accHtml(r))
    shownAcc = r
  },
  insight: (k) => show(insightHtml(insights().find((x) => x.key === k))),
  // A press in the contents leads to its heading, also from a part behind the report.
  head: (k) => {
    aim = { k, of: paper.key }
    want = 'head-' + k
    if ($(want)) {
      bring()
      spot()
    } else location.hash = paper.to
  },
  foot: (at) => (popped?.at === at && popped.pressed ? popOff(true) : popUp(at, true)),
  sources: (k) => {
    popOff()
    want = 'source-' + k
    bring()
  },
  cite: (k) => {
    want = `cite-${k}-1`
    bring()
  },
  quote: (k) => {
    want = 'quoted-' + k
    bring()
  },
  unquote: (k) => {
    want = `quote-${k}-1`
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
