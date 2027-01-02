// The part of the page that a link or an address names comes into view, with the focus.
const bring = () => {
  const s = $(want)
  if (!s) return
  want = undefined
  // A row in a fold is seen once that is open.
  const shut = s.closest?.('details:not([open])')
  if (shut) shut.open = true
  s.scrollIntoView?.()
  s.focus?.({ preventScroll: true })
}

// A text of a row that its two lines do not hold loses its last words, so that it never ends inside one.
const bars = () => {
  for (const s of document.querySelectorAll('span[data-fit]'))
    while (s.scrollHeight > s.clientHeight + 1 && /\s/.test(s.textContent)) s.textContent = s.textContent.replace(/[\s,;:…]+\S*$/, '') + '…'
  for (const i of document.querySelectorAll('i[data-w]')) i.style.width = i.dataset.w + '%'
  for (const i of document.querySelectorAll('b[data-c]')) i.style.left = i.dataset.c + '%'
}

const key = (x) => {
  if (!x || x === document.body) return
  if (x.tagName === 'H1') return 'h1'
  if (x.id) return '#' + CSS.escape(x.id)
  if (x.tagName === 'H2' && x.closest('.pane')) return '.pane h2'
  // A row of the list can have the same address, and is known by its ID.
  if (x.tagName === 'A') return `a:not([id])[href="${CSS.escape(x.getAttribute('href'))}"]`
  if (x.tagName === 'SUMMARY') {
    const k = x.parentElement.dataset.note
    if (k) return `[data-note="${CSS.escape(k)}"]>summary`
  }
  for (const k of ['project', 'more', 'older', 'acc', 'close']) if (k in x.dataset) return `[data-${k}="${CSS.escape(x.dataset[k])}"]`
}

const state0 = () => {
  const said = D?.error
  return `<h1>${said ? 'System was not read' : 'Reading System'}</h1><div class="cols">${lane('lane-first', 'The first read', `<p class="empty d">${said ? `System could not be read: ${e(said)}. The round arrow asks again.` : 'The first read can take a minute.'}</p>`)}</div>`
}

// What scrolls inside the page: its columns. Each stays where it was when the page is drawn again.
const rolls = () => lanes.map($).filter(Boolean)

// How far down the row of what is open stands in the list of the page Work, where it is seen there.
const seenAt = (row) => {
  const a = $(row)?.getBoundingClientRect?.(),
    b = $('lane-goals')?.getBoundingClientRect?.()
  return a?.height && b && a.bottom > b.top && a.top < b.bottom ? a.top : undefined
}

const draw = () => {
  const was = drawn !== D && wide() && S.row,
    stood = was ? seenAt(was) : undefined
  drawn = D
  const f = key(document.activeElement),
    side = document.activeElement?.closest?.('aside'),
    bar = document.activeElement?.closest?.('#tabs'),
    head = document.activeElement?.closest?.('#pj'),
    { tagName, selectionStart, selectionEnd } = document.activeElement || {}
  let r = view0()
  shownRow = undefined
  if (!D?.at) {
    $('nav').innerHTML = $('pj').innerHTML = ''
    $('view').innerHTML = state0()
    $('tabs').innerHTML = ''
    document.title = 'System'
    says()
    $('old').hidden = true
    return
  }
  if (!own(V, r)) r = 'home'
  if (r !== 'goals') S.row = ''
  projectsNow = projectNames()
  $('nav').innerHTML = $('tabs').innerHTML = tabs(r)
  // What is a page of its own on a phone names its Project itself.
  const one =
    !wide() && (r === 'home' ? { x: openHome() } : r === 'goals' ? openIn(places()) : r === 'operations' && { x: operationAt()?.project })
  $('pj').innerHTML = one?.x || one?.t || one?.task ? '' : projectBar()
  agedAs = late()
  const at = rolls().map((x) => [x.id, x.scrollLeft, x.scrollTop])
  lanes = []
  try {
    $('view').innerHTML = V[r]()
  } catch (x) {
    $('view').innerHTML =
      `<h1>This page could not be drawn</h1><div class="cols">${lane('lane-fault', 'What went wrong', `<p class="empty">${e(x.message)}</p>`)}</div>`
  }
  document.title = ($('view').querySelector('h1')?.textContent || '') + ' · System'
  says()
  for (const [id, x, y] of at) Object.assign($(id) || {}, { scrollLeft: x, scrollTop: y })
  bars()
  dims()
  fade()
  const back = f && (f[0] === '#' ? document : $(side ? 'nav' : bar ? 'tabs' : head ? 'pj' : 'view')).querySelector(f)
  if (back) {
    if (/^H[12]$/.test(back.tagName)) back.tabIndex = -1
    back.focus({ preventScroll: true })
    // The place in a field where the operator writes.
    if (tagName === 'TEXTAREA') back.setSelectionRange?.(selectionStart, selectionEnd)
  }
  // A task is read each time it is opened. What was read stays while another page is looked at from beside the list.
  const task = r === 'goals' && openIn(places()).task
  if (!task && (r === 'goals' || !wide())) P = undefined
  if (task && P && !P.begun) readWorks(P)
  // A read that moves the row that is seen does not take it out of view, nor does one bring back a row that the reader scrolled away from.
  if (was && stood === undefined) shownRow = undefined
  if (stood !== undefined && seenAt(was) !== stood) shownRow ??= was
  if (shownRow) $(shownRow)?.scrollIntoView?.({ block: 'nearest' })
  if (want) bring()
  spot()
}

// The time of the view is said while System is read: by this request, or by the server while it gives the last view. Its age is
// said whenever it is old, also while a request for the next one has no answer.
const says = () => {
  if (D?.at && late() !== agedAs) return draw()
  const on = reading || fresh || D?.reading
  $('sync').textContent = (D?.at && on ? `Updated ${till(D.at)} · ` : '') + (on ? 'Reading…' : '')
  if (!D?.at) return
  const o = $('old'),
    t = D.error
      ? `System could not be read: ${D.error}. This is from ${till(D.at)}${agedAs ? `, ${ago(D.at)} old` : ''}.`
      : agedAs
        ? `This is ${ago(D.at)} old.`
        : ''
  o.hidden = !t
  if (o.textContent !== t) o.textContent = t
}
