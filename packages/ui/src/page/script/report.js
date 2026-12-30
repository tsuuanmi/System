// The report of a Topic: its note, with a box at the top, its contents, and its sources behind small numbers.

// The report that is shown: whose it is, its parts as HTML, its headings and its sources.
let paper

// A footnote of the form `[title](https address), opened 2026-12-29`, with any word before the day, is a source with a title, a
// site and a day. One of another form keeps its text and its link.
const SOURCE = RegExp(
    `^\\[((?:\\\\.|[^[\\]\\\\]|\\[[^[\\]]*\\])+)\\]\\((${TO})\\),\\s*[^\\d\\s[\\]()<>][^\\d[\\]()<>]*\\s(\\d{4}-\\d\\d-\\d\\d)\\.?$`,
  ),
  isDay = (d) => !isNaN(new Date(d)) && new Date(d).toISOString().startsWith(d),
  sourceOf = (text) => {
    const [, title, to, day] = SOURCE.exec(text.trim()) || []
    return link(to) && isDay(day)
      ? { title: plainly(title), to: freed(to), says: `${e(siteOf(freed(to)))}, opened ${dayOf(day)}` }
      : { text: inline(text) }
  }

// The words of a line as HTML without an element, and without its marks of footnotes.
const FOOT = /(?<!\\)\[\^[^[\]\s]+\]/g,
  plainly = (t) => inline(t.replace(FOOT, '')).replace(/<[^>]*>/g, '')

// The lines without those that hold footnotes, which are gathered in their order. A line set in goes on with the footnote before it.
const footnotes = (all) => {
  const out = outsideCode(all)
  let on
  return all.filter((x, i) => {
    if (on && out[i] && /^\s{2,}\S/.test(x)) {
      on[1] += ' ' + x.trim()
      return false
    }
    on = undefined
    const [, k, t] = (out[i] && /^\[\^([^[\]\s]+)\]:\s*(.*)$/.exec(x)) || []
    if (!k || feet.has(k)) return true
    feet.set(k, (on = [feet.size + 1, t]))
    return false
  })
}

// Where the box of a note begins and ends: a callout that the note begins with, else what stands under its first heading, else
// the words before that. Headings with nothing under them stand before the box.
const CALL = /^>\s*\[!([^[\]\s]+)\][+-]?\s*(.*)$/
const boxOf = (all) => {
  const out = outsideCode(all),
    head = (i) => out[i] && HEAD.test(all[i].trim()),
    next = (i) => {
      while (i < all.length && !head(i)) i++
      return i
    }
  let at = 0,
    from
  for (; at < all.length && (!all[at].trim() || head(at)); at++) if (head(at)) from = at
  if (at === all.length) return [0, 0]
  if (!CALL.test(all[at].trim())) return from === undefined && next(at) === all.length ? [0, 0] : [from ?? at, next(at)]
  let end = at
  while (all[end]?.trim()[0] === '>') end++
  return [at, end]
}

const boxHtml = (lines, note) => {
  if (!lines.length) return ''
  const [, word, title] = CALL.exec(lines[0].trim()) || []
  // A line across before the next heading parts nothing in a box.
  while (lines.length && (!lines.at(-1).trim() || RULE.test(lines.at(-1).trim()))) lines.pop()
  if (!lines.length) return ''
  return `<div class="top0">${
    word
      ? `<p class="name">${inline(title || cap(word))}</p>${blocks(
          lines.slice(1).map((x) => x.replace(/^\s*>\s?/, '')),
          note,
        )}`
      : blocks(lines, note)
  }</div>`
}

// A heading of a note: its ID, its look by its level, and its place in the contents, which have those of the levels 2 and 3. One
// of level 1 is taken as one of level 2, since the title of the report stands above it.
const headed = ([, marks, words], note) => {
  const level = Math.min(4, Math.max(2, marks.length))
  if (level > 3) return ' class="s4"'
  note.heads.push({ level, words: plainly(words) })
  return ` id="head-${note.heads.length}" class="s${level}" tabindex="-1"`
}

// The frame of a table scrolls sideways by itself, and `draw` keeps its place by its ID.
const framed = (html, note) => {
  const id = `grid-${++note.grids}-${note.key}`
  lanes.push(id)
  return `<div class="tb" id="${e(id)}" role="region" aria-label="Table ${note.grids}" tabindex="0">${html}</div>`
}

// A line never ends between a word, the marks after it and the sign that ends the sentence. A long word may still break.
const together = (h) =>
  h.replace(/(?:(?<=^|[\s>])[^\s<>]{1,24})?(?:<button class="c"[^>]*>\d+<\/button>)+[.,;:!?)]*/g, '<span class="keep">$&</span>')

// Each heading of the contents with what stands under it, up to the next one.
const sections = (h) =>
  h.replace(
    /(<h\d id="head-.*?<\/h\d>)(.*?)(?=<h\d id="head-|$)/gs,
    (_, head, rest) => `<section>${head}${rest && `<div>${rest}</div>`}</section>`,
  )

const paperOf = (t) => {
  feet = new Map()
  cites = new Map()
  noted = true
  const all = footnotes(anon(t.note).split(/\r?\n/)),
    note = { key: t.key, to: topicTo(t), base: wide() ? 2 : 1, levels: [], heads: [], grids: 0 },
    [from, to] = boxOf(all),
    before = blocks(all.slice(0, from), note),
    box = boxHtml(all.slice(from, to), note),
    inBox = note.heads.length > 0,
    rest = blocks(all.slice(to), note),
    words = all
      .join(' ')
      .replace(FOOT, '')
      .split(/\s+/)
      .filter((x) => /[\p{L}\p{N}]/u.test(x)).length,
    texts = [...feet.values()]
  // A mark in the text of a footnote stays as it is written.
  feet = new Map()
  return {
    ...note,
    before,
    box: together(box),
    inBox,
    // A line across before a heading parts nothing that the heading does not.
    rest: sections(together(rest)).replace(/<hr>(?=(<\/div><\/section>)?<section>)/g, ''),
    minutes: Math.max(1, Math.round(words / 220)),
    sources: texts.map(([k, text]) => ({ k, seen: cites.has(k), ...sourceOf(text) })),
  }
}

const contents = () =>
  paper.heads
    .map((x, i) => `<button${x.level > 2 ? ' class="deep"' : ''} id="to-${i + 1}" data-head="${i + 1}">${x.words}</button>`)
    .join('')

const sourcesHtml = () =>
  `<section id="sources" class="src"><h${paper.base + 1} class="s2">Sources <span class="d">${paper.sources.length}</span></h${paper.base + 1}><ol>${paper.sources
    .map(
      (x) =>
        `<li id="source-${x.k}" tabindex="-1"><span class="d">${x.k}</span><div>${x.to ? `<a href="${e(x.to)}">${x.title}</a><span class="d">${x.says}</span>` : x.text}</div>${x.seen ? `<button data-cite="${x.k}" aria-label="Back to the text of source ${x.k}">To the text</button>` : ''}</li>`,
    )
    .join('')}</ol></section>`

// When the report was written, when new results were last looked at where that was later, and when they are next where that is to come.
const whenHtml = (t) =>
  `<p class="d when">${dots([
    'Updated ' + moment(t.updated),
    new Date(t.looked) > new Date(t.updated) && 'Checked ' + moment(t.looked),
    new Date(t.nextLook) > clock() && 'Next check ' + moment(t.nextLook),
    paper.minutes + ' min to read',
  ])}</p>`

// `broad` where the contents and what stands behind the report have a column of their own.
const reportHtml = (t, title, broad) =>
  `<article class="whole report">${title}${whenHtml(t)}${t.schedules
    .map((s) => bad(trouble(s) && (t.schedules.length > 1 ? `${s.name}: ` : '') + trouble(s)))
    .join(
      '',
    )}${paper.before}${paper.box}${broad || !paper.heads.length ? '' : `<nav class="toc" aria-label="Contents">${fold('contents ' + t.key, 'Contents', contents())}</nav>`}${paper.rest}${paper.sources.length ? sourcesHtml() : ''}${broad || !isAsked(t) ? '' : behind(t)}</article>`

// The heading that is being read is marked in the contents: the last one that reached the top of what scrolls, or the one that was
// pressed until the place changes, since a heading near the end may not reach the top.
let aim
const spot = () => {
  if (!paper?.heads.length || !$('head-1')) return
  const pane = wide() ? $('lane-topic-' + paper.key) : undefined,
    y = (pane ?? document.scrollingElement)?.scrollTop,
    edge = (pane?.getBoundingClientRect?.().top ?? 0) + 60
  if (aim) aim.y ??= y
  if (aim?.y !== y || aim?.of !== paper.key) aim = undefined
  let now = paper.inBox ? 1 : 0
  paper.heads.forEach((_, i) => {
    if ($('head-' + (i + 1))?.getBoundingClientRect?.().top <= edge) now = i + 1
  })
  if (aim) now = +aim.k
  paper.heads.forEach((_, i) => {
    const x = $('to-' + (i + 1))
    if (x) x.ariaCurrent = i + 1 === now ? 'true' : null
  })
}

// The source of a mark, beside it; on a phone the style puts it at the bottom. `pressed` tells it from one that opened because the
// pointer rests on the mark, which closes when the pointer leaves both.
let popped, resting
const markOf = () => popped && $('cite-' + popped.at)

const popAt = () => {
  const m = markOf()?.getBoundingClientRect?.()
  if (!m) return
  const p = $('pop'),
    high = p.offsetHeight
  p.style.left = Math.max(12, Math.min(m.left - 20, innerWidth - p.offsetWidth - 12)) + 'px'
  // Below the mark, or above it where there is no room, and never over a margin of the window: the style keeps it lower than that.
  const end = innerHeight - high - 12
  p.style.top = Math.max(12, Math.min(m.bottom + 10 <= end ? m.bottom + 10 : m.top - high - 10, end)) + 'px'
}

const popHtml = (x) =>
  `${x.to ? `<b>${x.title}</b><p class="d">${x.says}</p>` : `<p>${x.text}</p>`}<p class="row">${x.to ? `<a class="go" href="${e(x.to)}">Open source</a>` : ''}<button data-sources="${x.k}">All sources</button></p>`

const popOff = (back) => {
  clearTimeout(resting)
  const m = markOf()
  popped = undefined
  $('pop').hidden = true
  if (m) m.ariaExpanded = 'false'
  if (back) m?.focus({ preventScroll: true })
}

const popUp = (at, pressed) => {
  popOff()
  const x = paper?.sources[parseInt(at) - 1]
  if (!x || !$('cite-' + at)) return
  popped = { at, pressed, html: popHtml(x) }
  $('pop').innerHTML = popped.html
  $('pop').hidden = false
  markOf().ariaExpanded = 'true'
  popAt()
  if (pressed) $('pop').focus({ preventScroll: true })
}

// After the page was drawn again the mark is a new element, or gone, and its source may be another.
const repop = () => {
  if (!popped) return
  const x = paper?.sources[parseInt(popped.at) - 1]
  if (!x || !markOf()) return popOff()
  if (popHtml(x) !== popped.html) $('pop').innerHTML = popped.html = popHtml(x)
  markOf().ariaExpanded = 'true'
  popAt()
}

const rests = (v) => {
  if (v.pointerType !== 'mouse') return
  const at = v.target.closest?.('[data-foot]')?.dataset.foot
  clearTimeout(resting)
  if (popped?.pressed) return
  if (at && at !== popped?.at) resting = setTimeout(() => popUp(at), 150)
  else if (!at && popped && !v.target.closest?.('#pop')) resting = setTimeout(popOff, 300)
}
