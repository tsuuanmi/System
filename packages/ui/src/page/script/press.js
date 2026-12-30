// The buttons that send. One press is sent at a time: until its answer they are dim.
const SENDS = 'button[data-login]',
  SENDING = 'Sending…',
  STILL = 'The press before is still being sent. Press again after its answer.',
  dims = () => {
    for (const b of document.querySelectorAll(SENDS)) b.setAttribute('aria-disabled', sending)
  },
  // Where the open dialog tells of a press.
  place = () => $('dlg').open && $('lsaid'),
  tell = (t, bad) => {
    const w = place()
    if (!w) return
    w.textContent = t
    w.className = bad ? 'bad' : 'd'
  },
  // What became of presses whose dialog was gone at the answer, until it is put away or the same press (`k`) goes through.
  air = () => {
    const o = $('told'),
      f = key(document.activeElement),
      h = veil({ L: kept, accounts: R.accounts })
        .L.map(
          ({ id, what, said }) =>
            `<p><span><b>${e(what)}</b> ${e(said)}</span><button class="round" data-unsay="${id}" aria-label="Put away: ${e(what)}">${svg('close')}</button></p>`,
        )
        .join('')
    if (h === aired) return
    o.innerHTML = aired = h
    if (/unsay/.test(f)) (o.querySelector(f) || o.querySelector('button') || $('now')).focus({ preventScroll: !h })
  },
  // The reason stands in the middle of the dialog: what stays in place covers its edges.
  settled0 = (own, x) => {
    const why = place()
    if (!own || !why) {
      kept.unshift({ ...x, id: ++presses })
      air()
      return why && tell('What came of the press before is told on the page, under this dialog.', true)
    }
    tell(x.said, true)
    why.scrollIntoView?.({ block: 'center' })
  },
  // A dialog that is not the one of the press says that it went through.
  through = (what) => {
    if (place()) tell(veil({ t: `This went through: ${what}`, accounts: R.accounts }).t)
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
    }
  }

// Whether the dialog of that turn is still open.
const here = (mine) => mine === turn && $('dlg').open

// The answer to a write; `why` where it did not go through, and `unknown` where it may have been done. The fetch keeps its default
// mode: in another, the browser may send no Origin.
const post0 = (url, body) =>
    within(LONG, async (signal) => {
      const a = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      return { ok: a.ok, status: a.status, got: await a.json().catch(() => null) }
    }),
  written = async (url, body) => {
    try {
      const { ok, status, got } = await post0(url, body)
      if (ok && got) return got
      if (status === 403) load()
      if (got?.refused) return { why: got.refused }
      return { why: 'the dashboard answered ' + status, unknown: ok || status >= 500 }
    } catch {
      return { why: 'the dashboard did not answer', unknown: true }
    }
  }
