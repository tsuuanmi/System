const CLOSE = '<p class="end2"><button class="round" data-close="1" aria-label="Close">' + svg('close') + '</button></p>'
const show = (h) => {
  const from = key(pressed) || followed || key(document.activeElement) || 'h1'
  if (!$('dlg').open) opener = from
  else if (shownPiece) inPiece = from
  followed = undefined
  shownAcc = shownAsk = shownPiece = spoken = undefined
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

// The first filter, or in the list, which has none, the field.
const first = () => ($('view').querySelector('.bar select') || $('find'))?.focus({ preventScroll: true })

const act = {
  unsay: (i) => {
    kept = kept.filter((x) => x.id !== +i)
    air()
  },
  now: () => {
    readLog(true)
    return load(true)
  },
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
  mode: (v) => {
    S.mode = v
    draw()
  },
  sort: (v) => {
    S.sort = S.sort === v ? v + '-' : v
    draw()
  },
  usual: () => {
    S.sort = ''
    draw()
    first()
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
  // Of the open dialog, else of what stands beside the list: nothing behind an open dialog can be pressed. "again" reads the
  // newest Works once more.
  older: (v) => {
    const X = $('dlg').open ? T : beside() ? P : W
    if (v === 'again') return readWorks(X, 0)
    if (X.asked >= X.want) X.want += 10
    readWorks(X)
  },
  clear: () => {
    S.find = S.status = S.worker = S.when = S.project = ''
    draw()
    first()
  },
  close: () => $('dlg').close(),
  wait: (k) => {
    const a = D.asked.find((x) => askId(x) === k)
    if (!a) return
    pick({ kind: 'wait', key: askId(R.asked[D.asked.indexOf(a)], R.asked) })
    if (wide()) return
    show(askHtml(a))
    shownAsk = k
  },
  sign: (r) => {
    pick({ kind: 'sign', key: r })
    if (!wide()) act.acc(r)
  },
  run: (v) => {
    W = reader({ work: v })
    pick({ kind: 'run', key: v })
    if (!wide()) act.work(v)
  },
  others: () => show(othersHtml()),
  acc: (r) => {
    show(accHtml(r))
    shownAcc = r
  },
  sch: (k) => {
    const s = plans().find((x) => x.name === k),
      x = s.entry
    show(
      `<h2>${e(s.title || s.name)}</h2><p class="d">${s.title && s.title !== s.name ? e(s.name) + '. ' : ''}${x ? `${e(cap1(cadence(x.at)))}. <span id="srest">${restSays(s.turn?.resting)}</span>` : ''}${nextSays(s)}${s.reason ? ': ' + e(told(s.reason)) : ''}</p>${[...s.troubles, ...(s.last === 'failed' ? ['The last question failed'] : [])].map((x) => `<p class="bad">${e(told(x))}</p>`).join('')}${worksOf(s)}${readAt()}${x ? '<h2>Questions</h2><div id="qlist"><p class="d">Reading the Questions…</p></div><p id="qread" class="d gap"></p>' : ''}`,
    )
    if (!x) return
    questions(x.name, till(D.at))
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
    S.open['sources ' + paper.key] = $('sources').open = true
    want = 'source-' + k
    bring()
  },
  cite: (k) => {
    want = `cite-${k}-1`
    bring()
  },
  quote: (k) => {
    $('quoted').open = true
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
  work: (v) => {
    T = reader({ work: v })
    S.open[`work ${v}`] = true
    paint(true)
    readWorks(T)
  },
}
