// The buttons that send. Until its answer a press dims those of its thing, by its key in `going`; one of a dialog dims those of dialogs.
const SENDS = 'button[data-login],button[data-send]',
  SENDING = 'Sending…',
  STILL = 'The press before is still being sent. Press again after its answer.',
  // The key of the thing of a press.
  keyOf = (press) => press.slice(press.indexOf(' ') + 1),
  ofDialog = (press) => press === undefined || press === 'start',
  held = (press) => (ofDialog(press) ? sending : going.has(keyOf(press))),
  dims = () => {
    for (const b of document.querySelectorAll(SENDS)) b.setAttribute('aria-disabled', held(b.dataset.send))
  },
  // Where the open dialog tells of a press.
  place = () => $('dlg').open && $('lsaid'),
  tell = (t, bad) => {
    const w = place()
    if (!w) return
    w.textContent = t
    w.className = bad ? 'bad' : 'd'
  },
  once = async (act) => {
    sending = true
    tell(SENDING)
    dims()
    try {
      return await act()
    } finally {
      sending = false
      dims()
      const w = place()
      if (w) w.textContent = ''
    }
  }
const going = new Set(),
  alone = async (key, act) => {
    going.add(key)
    try {
      return await act()
    } finally {
      going.delete(key)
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
