// The buttons that send. One press is sent at a time: until its answer they are dim.
const SENDS = 'button[data-login],button[data-send]',
  SENDING = 'Sending…',
  STILL = 'The press before is still being sent. Press again after its answer.',
  dims = () => {
    for (const b of document.querySelectorAll(SENDS)) b.setAttribute('aria-disabled', sending)
  },
  // Where the open dialog tells of a press.
  place = () => $('dlg').open && $('lsaid'),
  say0 = (t, bad) => {
    const w = place()
    if (!w) return
    w.textContent = t
    w.className = bad ? 'bad' : 'd'
  },
  once = async (act) => {
    sending = true
    say0(SENDING)
    dims()
    try {
      return await act()
    } finally {
      sending = false
      dims()
      const w = place()
      if (w) w.textContent = ''
    }
  },
  // Whether the dialog of that turn is still open.
  here = (mine) => mine === turn && $('dlg').open

// The answer to a write, and its text; `why` where it did not go through, and `unknown` where it may have been done. The fetch keeps its
// default mode: in another, the browser may send no Origin.
const written = async (url, body) => {
  try {
    const { ok, status, text } = await within(LONG, async (signal) => {
      const a = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      return { ok: a.ok, status: a.status, text: await a.text().catch(() => '') }
    })
    let got0
    try {
      got0 = JSON.parse(text)
    } catch {}
    if (ok && got0) return { ...got0, text }
    if (status === 403) load()
    if (got0?.refused) return { why: got0.refused }
    return { why: 'the dashboard answered ' + status, unknown: ok || status >= 500 }
  } catch {
    return { why: 'the dashboard did not answer', unknown: true }
  }
}

// The sign-in of a website Account with a pasted cookie. What was in the field is sent once and kept nowhere.
const login = async (r) => {
  const f = $('login'),
    text = f.value
  f.value = ''
  if (sending) return say0('The press before is still being sent. Paste the login again after its answer.')
  f.disabled = true
  const mine = turn,
    a = await once(() => written('login', { token: F.logins, ref: r, login: text })),
    // The dialog of this Account tells what became of the press, also one that was opened again meanwhile.
    own0 = $('dlg').open && shownAcc === r
  f.disabled = false
  if (a.why) {
    if (own0) {
      say0(a.unknown ? `It is not known whether this was done: ${a.why}. Press Check again.` : tell('named', { key: a.why }), true)
      // In the middle of the dialog: what stays in place covers its edges.
      place()?.scrollIntoView?.({ block: 'center' })
    }
    return a.unknown && load(true)
  }
  F = ask('login', { key: r, value: a.at })
  draw()
  load()
  // One that was opened again stays as it is but for this line: something can be typed there.
  if (here(mine)) act.acc(r)
  if (own0) say0(a.said)
}

// Another button may come in the place of the one that was pressed, and the second half of a double press would fall on it. So for this long
// after it came the thing of that press, by its key, takes no other. The next thing does.
const SETTLES = 600,
  settle = (k) => {
    const one = { key: k }
    settling = one
    setTimeout(() => {
      if (settling === one) settling = undefined
    }, SETTLES)
  },
  keyOf = (press) => press.slice(press.indexOf(' ') + 1)

const send = async (press) => {
  if (sending) return $('dlg').open && say0(STILL)
  if (settling?.key === keyOf(press)) return
  const text = tell('press', { key: press })
  if (!text) return
  const { thing, draft, body } = JSON.parse(text, (_, x) => x ?? undefined),
    own0 = $('dlg').open,
    mine = turn,
    // In the dialog of the press while that is open, else at its thing.
    say = (value, bad) => {
      if (own0 && here(mine)) return say0(value, bad)
      tell('told', { key: thing, value, flag: !!bad })
      draw()
    }
  if (!body.project) return say('Choose a Project, then press Start again.', true)
  const sent = once(() => written('feedback', body))
  if (!own0) say(SENDING)
  const a = await sent
  if (a.why) {
    say(
      a.unknown
        ? `It is not known whether this was kept: ${a.why}. See whether it stands here before you press again.`
        : a.why[0].toUpperCase() + a.why.slice(1),
      true,
    )
    // It may have been kept, or the thing be another now: then this brings the other button. Else the same one can be pressed at once.
    await load()
    if (!draft && !$('send-' + press)) settle(keyOf(press))
    return
  }
  F = ask('sent', { key: draft, value: body.goal ?? body.text ?? '' }, a.text)
  if (own0 && here(mine)) $('dlg').close()
  const from = document.activeElement?.id
  draw()
  settle(keyOf(press))
  // The button that was pressed is gone: the focus goes to the one in its place, or to the heading.
  if (!own0 && from && !$(from)) ($('change-' + thing) || $('mid') || $('view').querySelector('h1'))?.focus?.({ preventScroll: true })
  // A view that was asked for before the press does not have it.
  load()
}

const change = (k) => {
  if (settling?.key === k) return
  const first = tell('change', { key: k })
  draw()
  settle(k)
  $(first)?.focus?.({ preventScroll: true })
}
