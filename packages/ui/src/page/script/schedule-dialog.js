const choices = () =>
  '<p class="row gap"><button data-spause="1"><b>Pause</b></button><button data-sedit="1">Change</button><button data-sdelete="1">Delete</button></p>'

const postSchedule = (body) => written('schedule', { token: R.settings?.token, ...body }),
  TWICE = 'Pressing again, with nothing changed, adds nothing twice.'

// The line of a saved press goes once a read shows what the Host took over, or why it refused.
const refusal = () => D?.host?.problems.find((x) => x.startsWith('an edit of the settings'))
const taken = () => {
  const w = S.wrote
  if (!w || D.error || D.reading || D.schedulesUnknown) return
  const there = D.schedules.some((s) => s.name === w.name),
    no = refusal()
  // A view given while System is read again may be older than the write, so it says nothing of it.
  // Nothing the Host says shows a changed `at`: a second read after the write, with no refusal, is the sign.
  const shows = w.do === 'restore' ? there : w.do === 'change' ? (w.seen ??= D.at) !== D.at : !there
  if (shows || (no && no !== w.refusal)) {
    S.said = ''
    S.wrote = undefined
  }
}

// A write, from the dialog of turn `mine` or from a row. The Host takes it over within seconds, so System is read again.
const write = async (body, mine) => {
  if (!free()) return
  const x = D.settings?.aside.find((x) => x.id === body.id),
    wrote = { do: body.do, name: body.name ?? x?.name, refusal: refusal() },
    k = `${body.do} ${body.id ?? body.name}`,
    what = body.id ? pressed.ariaLabel : `${cap(body.do)} ${shownSch.title}`
  S.said = ''
  S.wrote = undefined
  const on = view0(),
    a = await once(k, () => postSchedule(body)),
    open = here(mine)
  if (a.why) {
    settled0(open, { k, what, said: missed(a) })
    return load(a.unknown)
  }
  S.said = 'Saved. The Host takes it over within seconds.'
  S.saidOn = on
  S.wrote = wrote
  if (open) $('dlg').close()
  draw()
  if (!open) through(what)
  // The Host may take it over after the next read has begun: one more follows, some seconds after the end of that one.
  twice = true
  return load()
}

// How many Questions of a Schedule rest, beside its cadence: first as the view has it, then as the list does.
const restSays = (c) => (c ? n(c, 'question') + ' resting. ' : '')

// The Questions of the Schedule whose dialog is open, in the order they are asked, and the resting ones.
const qrows = (L, verb, word) =>
  box(
    L.map(
      (x) =>
        `<div class="li"><div>${x.title ? e(x.title) : `${e(x.file)}<br><span class="bad">${e(x.why)}</span>`}</div>${changes() && (verb === 'wake' || x.title) ? `<button data-q${verb}="${e(x.file)}" aria-label="${word} ${e(x.title || x.file)}">${word}</button>` : ''}</div>`,
    ).join(''),
  )

const qmore = (c) => (c ? `<p class="d gap">${c} more not shown.</p>` : '')
const qlist = (q, open) =>
  q.failed
    ? `<p class="bad">The Questions are not shown: ${e(q.failed)}.</p>`
    : (q.questions.length ? qrows(q.questions, 'rest', 'Rest') : none('No Question yet.')) +
      qmore(q.more) +
      (q.resting.length
        ? `<details${open ? ' open' : ''}><summary>Resting</summary>${qrows(q.resting, 'wake', 'Wake')}${qmore(q.restingMore)}</details>`
        : '')

// The fold stays as it was. After a press the focus goes to the button that stands where the pressed one stood; without one it stays
// where the reader has it in the list: at the same Question, or at what stands where that one stood.
let listing = 0
const questions = async (verb, file) => {
  const mine = turn,
    nth = ++listing
  let got
  try {
    got = await within(LIMIT, async (signal) => {
      const a = await fetch('questions.json?schedule=' + encodeURIComponent(shownSch.name), { cache: 'no-store', signal })
      if (!a.ok) throw Error('the dashboard answered ' + a.status)
      return a.json()
    })
  } catch (x) {
    got = { failed: x instanceof TypeError ? 'the dashboard did not answer' : x.message }
  }
  // Only the list that was asked for last is shown.
  if (!here(mine) || nth !== listing) return
  const f = document.activeElement,
    held = f?.dataset ?? {},
    fold = !verb && f?.closest?.('#qlist summary')
  if (!verb) [verb, file] = 'qrest' in held ? ['rest', held.qrest] : 'qwake' in held ? ['wake', held.qwake] : []
  const list = $('qlist'),
    buttons = () => [...(list.querySelectorAll?.(`[data-q${verb}]`) ?? [])],
    at = verb ? buttons().findIndex((x) => x.dataset['q' + verb] === file) : -1,
    open = list.querySelector?.('details')?.open
  list.innerHTML = qlist(veil({ q: got, accounts: R.accounts }).q, open)
  if (!got.failed) $('srest').textContent = restSays(got.resting.length + (got.restingMore || 0))
  dims()
  $('qread').textContent = got.failed || till(clock()) === shownSch.readAt ? '' : `Read at ${till(clock())}.`
  if (fold) (list.querySelector('summary') || $('dh')).focus({ preventScroll: true })
  if (!verb) return
  const after = buttons(),
    next = after.find((x) => x.dataset['q' + verb] === file) || after[Math.max(0, Math.min(at, after.length - 1))]
  ;(next || $('dh')).focus?.({ preventScroll: true })
}

// Until the list is read again its buttons do nothing, and every other press works.
const qmove = async (verb, file) => {
  if (!free() || moving === turn) return
  const mine = turn,
    name = shownSch.name,
    what = pressed.ariaLabel,
    k = `${verb} ${name} ${file}`,
    a = await once(k, () => postSchedule({ do: verb, name, file }))
  if (a.why) settled0(here(mine), { k, what, said: missed(a, TWICE) })
  if (a.unknown) load(true)
  else if (!a.why) load()
  const own = here(mine)
  if (!own && !a.why) through(what)
  if (!own && !(shownSch.name === name && $('dlg').open && $('qlist'))) return
  // Also in a dialog of the Schedule that was opened meanwhile: the list there may be from before the press.
  const at = (moving = turn)
  dims()
  $('qread').textContent = 'Reading the Questions… Rest and Wake wait for it.'
  await (own ? questions(verb, file) : questions())
  if (moving === at) {
    moving = undefined
    dims()
  }
}
