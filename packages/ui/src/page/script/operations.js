// The page Operations: the products that are in use, and whether each keeps its limits.

const isBroken = (m) => m.value !== null && (m.min === undefined ? m.value > m.max : m.value < m.min),
  isOpen = (m) => m.value === null

// The products that are shown, those with a broken limit first; and the one of the address, "?product=<project>/<product>".
const products = () =>
    (D.operations?.products || [])
      .filter(mine)
      .map((p) => ({ ...p, key: `${p.project}/${p.product}`, broken: p.measures.filter(isBroken).length }))
      .sort((a, b) => !a.broken - !b.broken || order(a.title, b.title)),
  productTo = (p) => `#operations?product=${encodeURIComponent(p.project)}/${encodeURIComponent(p.product)}`,
  productAt = (hash = location.hash) => products().find((p) => productTo(p) === hash)

// When a product was measured, and in the colour of a fault that the latest measurement failed or that one was missed: it is over an
// hour late, or without a time for the next the numbers are older than 26 hours.
const measured = (p) => {
  const over = (t, ms) => clock() - new Date(t) > ms,
    from = `These numbers are from ${till(p.updated)}`
  if (p.failed) return ['bad', `The measurement at ${till(p.failed)} failed. ${from}`]
  if (!p.next) return over(p.updated, 936e5) ? ['bad', `Not measured since ${till(p.updated)}`] : ['d', `Measured at ${till(p.updated)}`]
  return over(p.next, 36e5)
    ? ['bad', `The measurement due at ${till(p.next)} was missed. ${from}`]
    : ['d', `Measured at ${till(p.updated)}, next at ${till(p.next)}`]
}
const keeps = (p) => {
  if (measured(p)[0] === 'bad') return ['bad', 'Not measured']
  const open = p.measures.filter(isOpen).length,
    all = p.measures.length
  return p.broken ? ['bad', `${p.broken} of ${all} missed`] : ['', open ? `${open} not known` : all ? `All ${all} met` : 'No limits']
}
const productRow = (p, now) =>
  `<a class="it" id="product-${e(p.key)}" href="${e(productTo(p))}"${tip(p.title)}${p.key === now?.key ? ' aria-current="true"' : ''}>${dot(p.project)}<span class="t">${e(p.title)}</span>${mark(keeps(p))}</a>`

// The files that are left out, with why.
const unread0 = () => {
  const { refused = [], more = [] } = D.operations || {},
    shown = (x) => !x.project || mine(x)
  return [
    ...refused.filter(shown).map((x) => `${[x.project, x.file].filter(Boolean).join('/')} is left out: ${x.why}`),
    ...more.filter(shown).map((x) => `${n(x.count, 'file')} of ${x.project}/operations ${x.count === 1 ? 'is' : 'are'} not read.`),
  ]
    .map(bad)
    .join('')
}

const inUnit = (value, unit) =>
  e(unit === 'USD' ? '$' + value : unit === '%' ? value + '%' : [value, unit].filter((x) => x !== '').join(' '))

// The values of up to the last 14 days, the last one of a day that is there twice, where there is more than one to compare.
const lately = ({ history }) => {
  const L = Object.entries(Object.fromEntries(history))
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-14)
  return L.filter(([, value]) => value !== null).length > 1
    ? `<p class="d">${L.map(([day, value]) => `${dayOf(day)}: ${value ?? 'not known'}`).join(' · ')}</p>`
    : ''
}

// A limit: its title, its value and what it may be. Opened it says what is counted, and names the task that mends it.
const limitRow = (p, m) => {
  const task = D.tasks.find((t) => t.project === p.project && t.id === `broken-limit-${m.id}`)
  return fold(
    `limit ${p.key}/${m.id}`,
    `<span class="t">${e(m.title)}</span><span class="v${isBroken(m) ? ' bad' : ''}">${isOpen(m) ? 'not known' : inUnit(m.value, m.unit)}</span><span class="v d">${m.min === undefined ? 'at most' : 'at least'} ${inUnit(m.min ?? m.max, m.unit)}</span>`,
    dim(m.how) +
      dim(isOpen(m) && m.why && `Not known: ${m.why}`) +
      lately(m) +
      (task ? `<p><a href="${e(taskTo(task))}">${e(wholeName(task.title))}</a></p>` : '') || none('Nothing more is known.'),
  )
}

// What stands under the title of a product; `h` is the level of a heading there.
const productHtml = (p, h) => {
  const [colour, when] = measured(p),
    rank = (m) => (isBroken(m) ? 0 : isOpen(m) ? 1 : 2),
    section = (name, h) => (h ? `<section class="${name}">${h}</section>` : ''),
    limits = section(
      'limits',
      [...p.measures]
        .sort((a, b) => rank(a) - rank(b))
        .map((m) => limitRow(p, m))
        .join(''),
    ),
    list = (name, L) =>
      L.length
        ? `<${h} class="hh">${e(name)}</${h}>${L.map(([title, value]) => `<div class="li qq"><div>${e(title)}</div><span class="d">${value}</span></div>`).join('')}`
        : '',
    stops = section(
      'stops',
      list(
        'Where tasks stopped',
        p.stops.map((s) => [s.title, e(s.count)]),
      ) +
        list(
          'Spent for each $1 of writing',
          [...(p.perWriting || [])].sort((a, b) => b.value - a.value).map((k) => [k.title, inUnit(k.value, 'USD')]),
        ) +
        (p.lists || [])
          .map((l) =>
            list(
              l.title,
              l.rows.map((r) => [r.title, e(r.value)]),
            ),
          )
          .join(''),
    )
  return `<p class="${colour}">${when}</p>${limits && stops ? `<div class="halves">${limits}${stops}</div>` : limits + stops}`
}

// The row that leads to the calendar of the questions.
const scheduleRow = (now) => {
  const says = asksSay(shownTopics())
  return `<a class="it" id="schedule" href="${ASKS}"${now ? ' aria-current="true"' : ''}><span class="t">Schedule</span>${mark(['', says])}</a>`
}

const operations = () => {
  const L = products(),
    asks = location.hash === ASKS,
    chosen = productAt(),
    p = chosen || (wide() && !asks ? L[0] : undefined),
    files = unread0(),
    any = D.operations?.products.length || files,
    back = backTo({ to: '#operations', title: 'Operations' })
  if (asks && !wide()) return `${back}<h1>Schedule</h1><div class="cols">${lane('lane-questions', 'Schedule', calendar('h2'))}</div>`
  // One product alone needs no list beside it.
  if (L.length === 1 && !files && !asks)
    return `<h1>Operations</h1><div class="cols">${lane('lane-product-' + L[0].key, L[0].title, `<h2 id="mid" tabindex="-1">${dot(L[0].project)}${e(L[0].title)}</h2>${productHtml(L[0], 'h3')}<div class="gap">${scheduleRow()}</div>`, ' pane')}</div>`
  if (p && !wide())
    return `${back}<h1>${e(p.title)}</h1><div class="cols">${lane('lane-product-' + p.key, p.title, `${p.title.toLowerCase() === p.project.toLowerCase() ? '' : `<p class="d">${whose(p.project)}</p>`}${productHtml(p, 'h2')}`)}</div>`
  const list =
      files +
      (!D.operations
        ? none('What is measured is not known: this page does not read it.')
        : !any
          ? none('No product is measured yet.')
          : L.map((x) => productRow(x, p)).join('')) +
      scheduleRow(asks),
    pane = asks
      ? lane('lane-questions', 'Schedule', `<div class="behind"><h2 id="mid" tabindex="-1">Schedule</h2>${calendar('h3')}</div>`, ' pane')
      : p
        ? lane('lane-product-' + p.key, p.title, `<h2 id="mid" tabindex="-1">${e(p.title)}</h2>${productHtml(p, 'h3')}`, ' pane')
        : ''
  return `<h1>Operations</h1><div class="cols${pane ? ' res' : ''}">${lane('lane-products', 'Products', list)}${pane}</div>`
}
