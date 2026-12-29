// The part of the page that a link or an address names comes into view, with the focus. Of a heading beside its text,
// or a mark in it, its section does: the heading stays in view while the section scrolls.
const bring = () => {
  const s = $(want)
  if (!s) return
  want = undefined
  const beside = s.closest?.('.report > section > :is(.s2, .s3)')
  ;(beside?.parentElement ?? s).scrollIntoView?.()
  s.focus?.({ preventScroll: true })
}

// A text of a row that its two lines do not hold loses its last words, so that it never ends inside one.
const bars = () => {
  for (const s of document.querySelectorAll('span[data-fit]'))
    while (s.scrollHeight > s.clientHeight + 1 && /\s/.test(s.textContent)) s.textContent = s.textContent.replace(/[\s,;:]+\S*$/, '') + '…'
  for (const i of document.querySelectorAll('i[data-w]')) i.style.width = i.dataset.w + '%'
  for (const i of document.querySelectorAll('b[data-c]')) i.style.left = i.dataset.c + '%'
}

const key = (x) => {
  if (!x || x === document.body || x.closest?.('#pop')) return
  if (x.tagName === 'H1') return 'h1'
  if (x.id) return '#' + CSS.escape(x.id)
  if (x.tagName === 'A') return `a[href="${CSS.escape(x.getAttribute('href'))}"]`
  if (x.tagName === 'SUMMARY') {
    const k = x.parentElement.dataset.note
    if (k) return `[data-note="${CSS.escape(k)}"]>summary`
  }
  for (const k of ['project', 'sort', 'clear', 'usual', 'more', 'older', 'acc', 'sch', 'sback', 'work', 'hide', 'close', 'unsay', 'qsend'])
    if (k in x.dataset) return `[data-${k}="${CSS.escape(x.dataset[k])}"]`
}

const state0 = () => {
  const said = D?.error
  return `<h1>${said ? 'System was not read' : 'Reading System'}</h1><div class="cols">${lane('lane-first', 'The first read', `<p class="empty d">${said ? `System could not be read: ${e(said)}. The round arrow asks again.` : 'The first read can take a minute.'}</p>`)}</div>`
}

// While a letter is put together from several keys, as one with an accent can be, the page waits to be drawn: a new field would cut it off.
// A field that lost the focus, as one that is gone has, may never say that it ended: what waits looks for that by itself.
let composing,
  held = false

const lapse = () => {
  if (held) composing === document.activeElement ? setTimeout(lapse, 500) : draw()
}

// What scrolls inside the page: its columns. Each stays where it was when the page is drawn again.
const rolls = () => lanes.map($).filter(Boolean)

// A row of what is to check that a read took away leaves the focus to the heading.
const draw = () => {
  if (composing && composing === document.activeElement) {
    if (!held) setTimeout(lapse, 500)
    held = true
    return
  }
  composing = undefined
  held = false
  const x = document.activeElement,
    f = key(x),
    caret = ['num', 'find'].includes(x?.id) ? [x.selectionStart, x.selectionEnd] : undefined,
    side = document.activeElement?.closest?.('aside'),
    bar = document.activeElement?.closest?.('#tabs'),
    head = document.activeElement?.closest?.('#pj')
  let r = view0()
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
  projectsNow = projectNames()
  // A part of System that is not there, or no more, leaves the address.
  if (partNamed() && !partIs(partNamed())) leave(true)
  if (!named0()) S.under = partNamed()
  // What stands beside the list of Home has no dialog over it there.
  const now = wide() && r === 'home' && $('dlg').open && atNow()
  if (now && now.key === { part: shownPiece, wait: shownAsk?.[0], run: T?.work }[now.kind]) $('dlg').close()
  $('nav').innerHTML = $('tabs').innerHTML = tabs(r)
  // A Topic or a product that is a page of its own on a phone names its Project itself.
  $('pj').innerHTML = !wide() && (r === 'research' ? topicOf(tree()) : r === 'operations' && productAt()) ? '' : projectBar()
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
  air()
  refate()
  const back =
    (f && (f[0] === '#' ? document : $(side ? 'nav' : bar ? 'tabs' : head ? 'pj' : 'view')).querySelector(f)) ||
    (/^#look-/.test(f) && $('view').querySelector('h1'))
  if (back) {
    if (back.tagName === 'H1') back.tabIndex = -1
    back.focus({ preventScroll: true })
    if (caret) back.setSelectionRange?.(...caret)
  }
  sync()
  syncPart()
  if (want) bring()
  // The steps of the Work in the pane are read once.
  if (wide() && r === 'home' && W && !W.asked && !W.busy && !W.failed && atNow()?.key === W.work) readWorks(W)
  spot()
  repop()
}

// The open dialog of a question follows its pull requests, also once the notes hold it no more; `draw` gives a button there its focus again.
const refate = () => {
  if (!shownAsk || !$('dlg').open) return
  const a = (shownAsk[1] = D.asked.find((x) => askId(x) === shownAsk[0]) || shownAsk[1]),
    had = $('dlg').contains(document.activeElement)
  $('fates').innerHTML = reviews(a)
  if (had && !$('dlg').contains(document.activeElement)) $('dh').focus({ preventScroll: true })
}

// The time of the view is said while System is read: by this request, or by the server while it gives the last view. Its age is
// said whenever it is old, also while a request for the next one has no answer.
const says = () => {
  if (D?.at && late() !== agedAs) return draw()
  const on = reading || fresh || R?.reading
  $('sync').textContent =
    (D?.at && on ? `Updated ${till(D.at)} · ` : '') + (on || (partNamed() === 'host' && Log?.reading) ? 'Reading…' : '')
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
