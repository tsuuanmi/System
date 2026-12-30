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
  return p.broken ? ['bad', `${p.broken} of ${all} broken`] : ['', open ? `${open} not known` : all ? `All ${all} kept` : 'No limits']
}
const productRow = (p, now) =>
  `<a class="it" id="product-${e(p.key)}" href="${e(productTo(p))}"${tip(p.title)}${p.key === now?.key ? ' aria-current="true"' : ''}>${dot(p.project)}<span class="t">${e(p.title)}</span>${mark(keeps(p))}</a>`

// The files that are left out, with why. A Project that has one is not said to be without a measure.
const unmeasured = () => {
  const { refused = [], more = [] } = D.operations || {},
    out = [...refused, ...more],
    shown = (x) => !x.project || mine(x)
  return {
    files:
      refused
        .filter(shown)
        .map((x) => bad(`${[x.project, x.file].filter(Boolean).join('/')} is left out: ${x.why}`))
        .join('') +
      more
        .filter(shown)
        .map((x) => bad(`${n(x.count, 'file')} of ${x.project}/operations ${x.count === 1 ? 'is' : 'are'} not read.`))
        .join(''),
    projects: projectsNow.filter(
      (project) => mine({ project }) && ![...products(), ...out].some((x) => !x.project || x.project === project),
    ),
  }
}

const inUnit = (value, unit) => e([value, unit].filter((x) => x !== '').join(' '))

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
    `<span class="t">${e(m.title)}</span><span class="v${isBroken(m) ? ' bad' : ''}">${isOpen(m) ? 'not known' : inUnit(m.value, m.unit) + (isBroken(m) ? ', broken' : '')}</span><span class="v d">${m.min === undefined ? 'at most' : 'at least'} ${inUnit(m.min ?? m.max, m.unit)}</span>`,
    dim(m.how) +
      dim(isOpen(m) && m.why && `Not known: ${m.why}`) +
      lately(m) +
      (task
        ? `<p><a href="#tasks?task=${e(encodeURIComponent(task.project))}/${e(encodeURIComponent(task.id))}">${e(wholeName(task.title))}</a></p>`
        : '') || none('Nothing more is known.'),
  )
}

// The place that stops the most tasks, among all stops; each that shares the first place is named, in a `p`, which base.css keeps to
// the length of a line.
const bottleneck = ({ stops }) => {
  const most = Math.max(0, ...stops.map((s) => s.count)),
    first = stops.filter((s) => s.count === most).map((s) => s.title),
    all = stops.reduce((sum, s) => sum + s.count, 0)
  return most
    ? `<div class="li"><span class="d">Bottleneck this week</span><p>${e(and(first))}</p><span class="d">${e(most)} of ${e(all)}${first.length > 1 ? ' each' : ''}</span></div>`
    : ''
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
        ? `<${h} class="hh">${name}</${h}>${L.map(([title, value]) => `<div class="li qq"><div>${e(title)}</div><span class="d">${value}</span></div>`).join('')}`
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
        ),
    )
  return `<p class="${colour}">${when}</p>${bottleneck(p)}<nav class="stages" aria-label="Stages">${[
    ['research', 'research'],
    ['tasks', 'development'],
    ['operations', 'operations'],
  ]
    .map(([to, stage]) => `<a href="#${to}"${stage === p.stage ? ' aria-current="step"' : ''}>${cap1(stage)}</a>`)
    .join('')}</nav>${limits && stops ? `<div class="halves">${limits}${stops}</div>` : limits + stops}`
}

const operations = () => {
  const L = products(),
    chosen = productAt(),
    p = chosen || (wide() ? L[0] : undefined),
    { files, projects } = unmeasured(),
    any = D.operations?.products.length || files
  if (p && !wide())
    return `<p class="back"><a href="#operations">${svg('back')}Operations</a></p><h1>${e(p.title)}</h1><div class="cols">${lane('lane-product-' + p.key, p.title, `${p.title.toLowerCase() === p.project.toLowerCase() ? '' : `<p class="d">${whose(p.project)}</p>`}${productHtml(p, 'h2')}`)}</div>`
  const list = !D.operations
    ? none('What is measured is not known: this page does not read it.')
    : !any
      ? none('No product is measured yet.')
      : group('measured', 'Measured', L.map((x) => productRow(x, p)).join('')) +
        files +
        group('unmeasured', 'Not measured', projects.map((x) => `<p class="li">${whose(x)}</p>`).join(''))
  return `<h1>Operations</h1><div class="cols${p ? ' res' : ''}">${lane('lane-products', 'Products', list)}${p ? lane('lane-product-' + p.key, p.title, `<h2 id="mid" tabindex="-1">${e(p.title)}</h2>${productHtml(p, 'h3')}`, ' pane') : ''}</div>`
}
