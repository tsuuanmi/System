// The part of the page that a link or an address names comes into view, with the focus.
const bring = () => {
  const s = $(want)
  if (!s) return
  want = undefined
  s.scrollIntoView?.()
  s.focus?.({ preventScroll: true })
}

// A text of a row that its two lines do not hold loses its last words, so that it never ends inside one.
const bars = () => {
  for (const s of document.querySelectorAll('span[data-fit]')) {
    // What was cut for a narrower window stands whole again first: a page with nothing new is not written anew.
    if (s.whole) s.textContent = s.whole
    const all = s.textContent
    while (s.scrollHeight > s.clientHeight + 1 && /\s/.test(s.textContent)) s.textContent = s.textContent.replace(/[\s,;:…]+\S*$/, '') + '…'
    if (s.textContent !== all) s.whole = all
  }
  for (const i of document.querySelectorAll('i[data-w]')) i.style.width = i.dataset.w + '%'
  for (const i of document.querySelectorAll('b[data-c]')) i.style.left = i.dataset.c + '%'
}
// The line of Projects fades where more of them follow.
const fade = () => {
  const x = $('pj')
  x.classList.toggle('cut', x.scrollWidth - x.clientWidth - x.scrollLeft >= 1)
}

const key = (x) => {
  if (!x || x === document.body) return
  if (x.tagName === 'H1') return 'h1'
  if (x.id) return '#' + CSS.escape(x.id)
  if (x.tagName === 'A') return `a[href="${CSS.escape(x.getAttribute('href'))}"]`
  if (x.tagName === 'SUMMARY') {
    const k = x.parentElement.dataset.note
    if (k) return `[data-note="${CSS.escape(k)}"]>summary`
  }
  for (const k of ['project', 'more', 'older', 'acc', 'close']) if (k in x.dataset) return `[data-${k}="${CSS.escape(x.dataset[k])}"]`
}

// What stands in each place, so that only what changed is written, and the columns of the page, which scroll by themselves.
const stood = new Map()
let lanes = []
const put = (id, html) => {
  if (stood.get(id) === html) return
  stood.set(id, html)
  $(id).innerHTML = html
}

const draw = () => {
  if (!held) return
  const f = key(document.activeElement),
    side = document.activeElement?.closest?.('aside'),
    bar = document.activeElement?.closest?.('#tabs'),
    head = document.activeElement?.closest?.('#pj'),
    { tagName, selectionStart, selectionEnd } = document.activeElement || {},
    known = F.at
  let now = { nav: '', bar: '', lanes: [] },
    html
  try {
    const all = tell('draw'),
      end = all.indexOf('\n')
    now = JSON.parse(all.slice(0, end))
    html = all.slice(end + 1)
  } catch (x) {
    html = `<h1>This page could not be drawn</h1><div class="cols"><div class="lane"><p class="empty">${x.message.replace(/[&<>]/g, '')}</p></div></div>`
  }
  const at = lanes
    .map($)
    .filter(Boolean)
    .map((x) => [x.id, x.scrollLeft, x.scrollTop])
  put('nav', now.nav)
  put('tabs', now.nav)
  put('pj', now.bar)
  put('view', html)
  lanes = now.lanes
  paper = now.heads ? now : undefined
  P = now.reader ? { nth: now.reader, begun: now.begun } : undefined
  const title = known && $('view').querySelector('h1')?.textContent
  document.title = (known ? (title || '') + ' · ' : '') + 'System'
  says()
  for (const [id, x, y] of at) Object.assign($(id) || {}, { scrollLeft: x, scrollTop: y })
  bars()
  dims()
  fade()
  if (!F.at) return
  if (now.bring)
    $('view')
      .querySelector(`a[href="${CSS.escape(now.bring)}"]`)
      ?.scrollIntoView?.({ block: 'nearest' })
  // The question stands beside the list of Home, with no dialog over it there.
  if (wide() && shownAsk && $('dlg').open) $('dlg').close()
  const back = f && (f[0] === '#' ? document : $(side ? 'nav' : bar ? 'tabs' : head ? 'pj' : 'view')).querySelector(f)
  if (back) {
    if (back.tagName === 'H1') back.tabIndex = -1
    back.focus({ preventScroll: true })
    // The place in a field where the operator writes.
    if (tagName === 'TEXTAREA') back.setSelectionRange?.(selectionStart, selectionEnd)
  }
  sync()
  if (want) bring()
  spot()
}

// The time of the view and its age. A view that became old is drawn anew.
const says = () => {
  const on = !!(reading || fresh)
  if (!held) return void ($('sync').textContent = on ? 'Reading…' : '')
  const { turned, sync, old } = ask('says', { flag: on })
  if (turned) return draw()
  $('sync').textContent = sync
  $('old').hidden = !old
  if ($('old').textContent !== old) $('old').textContent = old
}

// The heading that is read is marked in the contents: the last one whose place is at the top of what scrolls. After a press it is the one
// pressed until the place changes, since a heading near the end may not reach the top.
let aim
const spot = () => {
  if (!paper || !$('head-1')) return
  const pane = wide() ? $('lane-topic-' + paper.key) : undefined,
    y = (pane ?? document.scrollingElement)?.scrollTop,
    edge = (pane?.getBoundingClientRect?.().top ?? 0) + 60
  if (aim) aim.y ??= y
  if (aim?.y !== y || aim?.of !== paper.key) aim = undefined
  let now = paper.boxed ? 1 : 0
  for (let i = 1; i <= paper.heads; i++) if ($('head-' + i)?.getBoundingClientRect?.().top <= edge) now = i
  if (aim) now = +aim.k
  for (let i = 1; i <= paper.heads; i++) {
    const x = $('to-' + i)
    if (x) x.ariaCurrent = i === now ? 'true' : null
  }
}
