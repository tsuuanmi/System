// The buttons that send. One press is sent at a time: until its answer they are dim.
const SENDS =
    'button:is([data-save],[data-spause],[data-ssure],[data-ssave],[data-sback],[data-qsend],[data-qrest],[data-qwake],[data-login])',
  SENDING = 'Sending…',
  STILL = 'The press before is still being sent. Press again after its answer.',
  // `moving` is the turn of the dialog whose Questions are read again after a rest or wake.
  waits0 = (b) => sending || (moving === turn && ('qrest' in b.dataset || 'qwake' in b.dataset)),
  dims = () => {
    for (const b of document.querySelectorAll(SENDS)) b.setAttribute('aria-disabled', waits0(b))
  },
  // Where the open dialog tells of a press: beside the field of the last one, where that has a place of its own. With none open, Research says that one is sent.
  place = () => $('dlg').open && ((spoken && $(spoken)) || $('swhy') || $('said')),
  tell = (t, bad) => {
    const w = place()
    if (w) {
      w.textContent = t
      w.className = bad ? 'bad' : 'd'
    } else if (!$('dlg').open) {
      S.said = t
      S.saidOn = view0()
      draw()
    }
  },
  // What became of presses whose dialog was gone at the answer, until it is put away or the same press (`k`, of a label its Account) goes through.
  air = () => {
    const o = $('told'),
      f = key(document.activeElement),
      h = veil({ L: kept, accounts: R.accounts })
        .L.map(
          ({ id, k, what = 'Label of ' + title(k), said }) =>
            `<p><span><b>${e(what)}</b> ${e(said)}</span><button class="round" data-unsay="${id}" aria-label="Put away: ${e(what)}">${svg('close')}</button></p>`,
        )
        .join('')
    if (h === aired) return
    o.innerHTML = aired = h
    if (/unsay/.test(f)) (o.querySelector(f) || o.querySelector('button') || $('now')).focus({ preventScroll: !h })
  },
  // The reason stands at the field it names, or before the button, in the middle of the dialog: what stays in place covers its edges.
  settled0 = (own, x, field) => {
    const why = place()
    if (!own || !why) {
      kept.unshift({ ...x, id: ++presses })
      air()
      return why && tell('What came of the press before is told on the page, under this dialog.', true)
    }
    tell(x.said, true)
    if (field) {
      const more = $(field)?.closest?.('details')
      if (more) more.open = true
      $('f' + field)?.append?.(why)
      $(field)?.focus?.({ preventScroll: true })
    } else $('qact')?.before?.(why)
    why.scrollIntoView?.({ block: 'center' })
  },
  // A dialog that is not the one of the press says that it went through.
  through = (what) => {
    if (place()) tell(veil({ t: `This went through: ${what}`, accounts: R.accounts }).t)
  },
  free = () => {
    if (sending) tell(STILL)
    return !sending
  },
  once = async (k, act) => {
    sending = true
    tell(SENDING)
    dims()
    try {
      const a = await act()
      if (!a.why) kept = kept.filter((x) => x.k !== k)
      return a
    } finally {
      sending = false
      dims()
      air()
      const w = place()
      if (w) w.textContent = ''
      if ([SENDING, STILL].includes(S.said)) {
        S.said = ''
        draw()
      }
    }
  }

// Whether the dialog of that turn is still open.
const here = (mine) => mine === turn && $('dlg').open

// The answer to a write; `why` where it did not go through, and `unknown` where it may have been done. The fetch keeps its default
// mode: in another, the browser may send no Origin.
const post0 = (url, body, ms = LIMIT) =>
    within(ms, async (signal) => {
      const a = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      return { ok: a.ok, status: a.status, got: await a.json().catch(() => null) }
    }),
  written = async (url, body, ms) => {
    try {
      const { ok, status, got } = await post0(url, body, ms)
      if (ok && got) return got
      if (status === 403) load()
      if (got?.refused) return { why: got.refused }
      return { why: 'the dashboard answered ' + status, unknown: ok || status >= 500 }
    } catch {
      return { why: 'the dashboard did not answer', unknown: true }
    }
  }

// What the page says of a press that did not go through. Without an answer it may have been done.
const missed = (a, then = 'System is read again: look at it before you press again.') =>
  a.unknown ? `It is not known whether this was done: ${a.why}. ${then}` : `Not done: ${a.why}.`

// The dialog is not drawn again: what was typed since this save was asked for stays.
const saved = (r, label, at) => {
  const a = D.accounts.find((x) => x.ref === r),
    who = a && ids(a, heads(r)),
    f = $('label')
  $('dh').textContent = heads(r)
  $('who').textContent = who || ''
  $('who').hidden = !who
  if (!f || f.dataset.typed > at) return
  f.value = label
  if (hide && holds(label)) $('fld').innerHTML = field(r)
}

// Save the label in the field of the dialog.
const save = async (r) => {
  spoken = undefined
  if (!free()) return
  const label = $('label').value,
    at = edits,
    mine = turn,
    a = await once(r, () => written('label', { token: R.write, ref: r, label }))
  if (!a.why) {
    const labels = { ...R.labels, [r]: a.label }
    if (!a.label) delete labels[r]
    R = { ...R, tag: undefined, labels }
    D = veil(R)
    draw()
    load()
    if (shownAcc === r && $('dlg').open) saved(r, a.label ?? '', at)
    if (!here(mine)) through('Label of ' + title(r))
    return
  }
  settled0(here(mine), { k: r, said: a.unknown ? missed(a) : `Not saved: ${a.why}.` })
  if (a.unknown) load(true)
}

// With emails hidden, a label that holds one has no field: what it shows is not what would be saved.
const field = (r) => {
  const l = own(R.labels, r) ?? ''
  return !D.write
    ? ''
    : hide && holds(l)
      ? '<p class="d">The label holds an email. Turn Hide emails off to change it.</p>'
      : `<p class="row gap"><label for="label">Label</label> <input id="label" data-ref="${e(r)}" autocomplete="off" value="${e(l)}"><button data-save="${e(r)}">Save</button></p><p id="said" class="bad" role="alert"></p>`
}
