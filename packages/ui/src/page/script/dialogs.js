const CLOSE = '<p class="end2"><button class="round" data-close="1" aria-label="Close">' + svg('close') + '</button></p>'
const show = (h) => {
  const from = key(pressed) || followed || key(document.activeElement) || 'h1'
  if (!$('dlg').open) opener = from
  else if (shownPiece) inPiece = from
  followed = undefined
  shownAcc = shownForm = shownAsk = shownPiece = undefined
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
  review: (v) => {
    const n = +v
    show(`<h2>Review pull request #${n}</h2><div id="appr" aria-live="polite"><p class="d">Asking the dashboard.</p></div>`)
    shownPull = { number: n, state: {} }
    follow(turn, true)
  },
  bynum: () => {
    const v = S.num.trim()
    if (/^[1-9]\d{0,8}$/.test(v)) return act.review(v)
    S.numWhy = $('numwhy').textContent = 'Type a number of 1 to 9 digits.'
  },
  reread: () => {
    shownPull.lost = shownPull.sent = undefined
    ask({ do: 'read', number: shownPull.number }, ++turn)
  },
  merge: (head) => {
    if (shownPull.sends || unanswered(shownPull.number)) return
    shownPull.sent = shownPull.state.read?.url || true
    ask({ do: 'merge', number: shownPull.number, head, shown: shownPull.state.read?.shown }, ++turn)
  },
  takeback: (head) => {
    if (!shownPull.sends) ask({ do: 'take-back', number: shownPull.number, head }, ++turn)
  },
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
    const read = R.asked[D.asked.indexOf(a)]
    pick({ kind: 'wait', key: askId(read, R.asked), a: read })
    if (wide()) return
    show(askHtml(a))
    shownAsk = [k, a]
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
      `<h2>${e(s.title || s.name)}</h2><p class="d">${s.title && s.title !== s.name ? e(s.name) + '. ' : ''}${x ? `${e(cap1(cadence(x.at)))}. <span id="srest">${restSays(s.turn?.resting)}</span>` : ''}${nextSays(s)}${s.reason ? ': ' + e(told(s.reason)) : ''}</p>${[...s.troubles, ...(s.last === 'failed' ? ['The last question failed'] : [])].map((x) => `<p class="bad">${e(told(x))}</p>`).join('')}${worksOf(s)}${readAt()}${x && changes() ? '<div id="sact"></div><p id="swhy" class="bad" role="alert"></p>' : ''}${x ? '<h2>Questions</h2><div id="qlist"><p class="d">Reading the Questions…</p></div><p id="qread" class="d gap"></p>' : ''}`,
    )
    if (!x) return
    shownSch = { ...x, title: s.title || s.name, readAt: till(D.at) }
    if (changes()) $('sact').innerHTML = choices()
    questions()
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
  ask: () => {
    const L = askable()
    openForm(L[0], L)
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
  qsend,
  qrest: (f) => qmove('rest', f),
  qwake: (f) => qmove('wake', f),
  spause: () => write({ do: 'pause', name: shownSch.name }, turn),
  sdelete: () => {
    $('sact').innerHTML =
      '<p class="gap">Delete this Schedule? It is kept aside and can be put back from this page, and its Questions, its state and its Works stay.</p><p class="row gap"><button data-ssure="1">Delete</button><button data-skeep="1">Keep it</button></p>'
  },
  ssure: () => write({ do: 'delete', name: shownSch.name }, turn),
  skeep: () => {
    $('sact').innerHTML = choices()
  },
  sback: (id) => write({ do: 'restore', id }),
  sedit: () => {
    const x = shownSch,
      c = simple(x.at),
      k = picked(c),
      time = k === 'daily' ? two(c.day) + ':' + two(c.m) : '08:00'
    x.was = [k, time]
    $('sact').innerHTML =
      `<p class="row gap"><label for="cad">How often</label> <select id="cad">${CAD.map(([v, h]) => `<option value="${v}"${v === k ? ' selected' : ''}>${h}</option>`).join('')}</select></p><p class="row gap" id="ftime"${k === 'daily' ? '' : ' hidden'}><label for="time">At, in the time zone of the Host</label> <input id="time" type="time" value="${time}"></p><p class="row gap" id="fexpr"${k === 'custom' ? '' : ' hidden'}><label for="expr">Expression</label> <input id="expr" autocomplete="off" value="${e(x.at)}"></p>${x.workflow === 'research' ? `<p class="row gap"><label for="reports">Reports</label> <input id="reports" type="number" min="1" value="${e(x.reports ?? '')}"></p>` : ''}<p class="row gap"><button data-scheck="1">Show the next times</button><button data-skeep="1">Back</button></p><div id="next" aria-live="polite"></div>`
  },
  scheck: async () => {
    const asked = ++edits
    if ($('reports')?.validity?.badInput) {
      $('next').innerHTML = '<p class="bad">Reports is not a number.</p>'
      return
    }
    const x = shownSch,
      mine = turn,
      k = $('cad').value,
      time = $('time').value,
      n = x.workflow === 'research' ? $('reports').value : ''
    // A choice that was left as it was leaves the expression as it is written.
    const at =
      k === 'custom'
        ? $('expr').value.trim()
        : k === x.was[0] && (k !== 'daily' || time === x.was[1])
          ? x.at
          : expression(k, simple(x.at), time)
    x.meant = { at, ...(x.workflow === 'research' ? { reports: n === '' ? null : +n } : {}) }
    $('next').innerHTML = '<p class="d">Asking…</p>'
    const a = await postSchedule({ do: 'check', at })
    if (!here(mine) || edits !== asked) return
    $('next').innerHTML = a.times
      ? `<p>The next times:</p><ul>${a.times.map((t) => `<li>${e(till(t))}</li>`).join('')}</ul><p class="gap"><button data-ssave="1">Save</button></p>`
      : `<p class="bad">${e(a.why)}</p>`
    dims()
    $('next').scrollIntoView?.({ block: 'nearest' })
  },
  ssave: () => {
    const x = shownSch
    write({ do: 'change', name: x.name, ...x.meant, was: { at: x.at, reports: x.reports } }, turn)
  },
  work: (v) => {
    T = reader({ work: v })
    S.open[`work ${v}`] = true
    paint(true)
    readWorks(T)
  },
}
