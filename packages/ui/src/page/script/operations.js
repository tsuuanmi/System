// The page Operations: what is off, then what runs well, and beside the list what was chosen of it.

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
const productRow = (p) =>
  `<a class="it" id="product-${e(p.key)}" href="${e(productTo(p))}"${tip(p.title)}>${dot(p.project)}<span class="t">${e(p.title)}</span>${mark(keeps(p))}</a>`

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

// Money has both digits of its cents, or none.
const unitOf = (value, unit) =>
    unit === 'USD'
      ? '$' + String(value).replace(/\.\d$/, '$&0')
      : unit === '%'
        ? value + '%'
        : [value, unit].filter((x) => x !== '').join(' '),
  inUnit = (value, unit) => e(unitOf(value, unit))

// The values of up to the last 14 days, the last one of a day that is there twice, where there is more than one to compare.
const lately = ({ history }) => {
  const L = Object.entries(Object.fromEntries(history))
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-14)
  return L.filter(([, value]) => value !== null).length > 1
    ? `<p class="d">${L.map(([day, value]) => `${dayOf(day)}: ${value ?? 'not known'}`).join(' · ')}</p>`
    : ''
}

const limitWord = (m) => (m.min === undefined ? 'at most' : 'at least')

// What is counted for a limit, its last days, and the task that mends it.
const limitSays = (p, m) => {
  const task = D.tasks.find((t) => t.project === p.project && t.id === `broken-limit-${m.id}`)
  return (
    dim(m.how) +
    dim(isOpen(m) && m.why && `Not known: ${m.why}`) +
    lately(m) +
    (task ? `<p><a href="${e(taskTo(task))}">${e(wholeName(task.title))}</a></p>` : '')
  )
}

// A limit: its title, its value and what it may be, which opens to the rest.
const limitRow = (p, m) =>
  fold(
    `limit ${p.key}/${m.id}`,
    `<span class="t">${e(m.title)}</span><span class="v${isBroken(m) ? ' bad' : ''}">${isOpen(m) ? 'not known' : inUnit(m.value, m.unit)}</span><span class="v d">${limitWord(m)} ${inUnit(m.min ?? m.max, m.unit)}</span>`,
    limitSays(p, m) || none('Nothing more is known.'),
  )

// What a product has; `h` is the level of a heading there.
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
  return `<p class="${colour}">${when}</p>${limits}${stops}`
}

// What is off. Each thing has its row (`id`, `to`, `project`, `title`, `fact`) and what that opens: its heading (`name`), and `html` with headings of a level.

const limitOff = (p, m) => ({
    id: `off-limit-${p.key}/${m.id}`,
    to: `#operations?limit=${encodeURIComponent(p.project)}/${encodeURIComponent(p.product)}/${m.id}`,
    project: p.project,
    title: m.title,
    // A unit that is a word stands once.
    fact: `${/^(USD|%)$/.test(m.unit) ? unitOf(m.value, m.unit) : m.value} of ${unitOf(m.min ?? m.max, m.unit)}`,
    runs: true,
    html: () => {
      const [colour, when] = measured(p)
      return `<div class="facts"><div><p class="d">Value</p><p>${inUnit(m.value, m.unit)}</p></div><div><p class="d">${cap1(limitWord(m))}</p><p>${inUnit(m.min ?? m.max, m.unit)}</p></div></div><p class="${colour}">${when}</p>${limitSays(p, m)}${leadsTo(productTo(p), `Open ${e(p.title)}`)}`
    },
  }),
  productOpen = (p) => ({
    id: `off-product-${p.key}`,
    to: productTo(p),
    project: p.project,
    title: `Measurement of ${p.title}`,
    fact: p.failed ? 'Failed' : 'Late',
    name: p.title,
    html: (h) => `<section class="product">${productHtml(p, h)}</section>`,
  }),
  // A problem of the Host is known by its words without what it counts or names, which a read can change.
  hostKey = (text) => text.split(': ')[0].replace(/^\d+ (\w+?)s? (?:is|are) /, '$1 '),
  hostOff = (text) => ({
    id: `off-host-${hostKey(text)}`,
    // An address takes no half of a pair, which a cut text can end with.
    to: '#operations?host=' + encodeURIComponent(hostKey(text).replace(/[\ud800-\udfff]/g, '')),
    title: text,
    fact: 'Host',
    name: 'Host',
    html: () => bad(text),
  }),
  scheduleOff = (s) => ({
    id: `off-schedule-${s.name}`,
    to: '#operations?failed=' + encodeURIComponent(s.name),
    project: s.project,
    title: titleOf(s.project || '', s.name),
    fact: s.last === 'failed' ? 'Failed' : 'In trouble',
    html: () =>
      bad(trouble(s)) +
      dim(restsWhole(s) ? 'Rests' : nextSays(s)) +
      shownTopics()
        .filter((t) => t.schedules.some((x) => x.name === s.name))
        .map((t) => leadsTo(topicTo(t), `Open ${e(t.title)}`))
        .join(''),
  })

const ourPlans = () => plans().filter((s) => !s.project || mine(s))
const offNow = () => {
  const L = products()
  return [
    ...L.flatMap((p) => p.measures.filter(isBroken).map((m) => limitOff(p, m))),
    ...L.filter((p) => measured(p)[0] === 'bad').map(productOpen),
    ...[!D.host.ready && 'The Host is not ready.', ...D.host.problems.map((x) => cap1(times(x)))].filter(Boolean).map(hostOff),
    ...ourPlans()
      .filter((s) => !s.paused && trouble(s))
      .map(scheduleOff),
  ]
}

// How many limits there are, are kept and are not known. The old numbers of a product that is not measured now keep no limit.
const limitsNow = () => {
  const L = products(),
    sum = (of) => L.reduce((c, p) => c + of(p), 0),
    all = sum((p) => p.measures.length),
    kept = sum((p) => (measured(p)[0] === 'bad' ? 0 : p.measures.filter((m) => !isOpen(m) && !isBroken(m)).length))
  return { all, kept, unknown: all - kept - sum((p) => p.broken), products: L.length }
}

// Whether something may be off that is not in the list.
const mayBeOff = () =>
  D.error ||
  late() ||
  D.schedulesUnknown ||
  D.accountsUnknown ||
  D.settings?.failed ||
  ourPlans().some((s) => s.unread || s.turn?.failed) ||
  !limitsNow().products ||
  limitsNow().unknown ||
  unread0()

const COUNT = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'],
  sentence = (L) => {
    const c = L.length,
      unsure = mayBeOff()
    if (!c) return unsure ? 'Not all is known.' : 'All is well.'
    return `${unsure || L.some((x) => !x.runs) ? '' : 'Everything runs. '}${COUNT[c] ?? c} ${c === 1 ? 'thing is' : 'things are'} off.${unsure ? ' Not all is known.' : ''}`
  }

// What runs: the tasks and the questions, with "+" where more may run.
const LIMITS = '#operations?limits',
  RUNS = '#operations?running',
  tasksNow = () => {
    // A question that is asked now is no task, as on Goals.
    const asks = new Set(asksNow(shownTopics()).map((q) => q.work))
    return D.tasks.filter((t) => mine(t) && stepOf(t) && !asks.has(t.id))
  },
  runsSay = () => {
    const count = (c, more, w) => (c ? (more ? `${c}+ ${w}s` : n(c, w)) : more ? w + 's not known' : ''),
      [tasks, asks] = [tasksNow().length, asksNow(shownTopics()).length]
    return !tasks && !asks && D.runningLeft
      ? 'Not known'
      : cap1([count(tasks, D.runningLeft, 'task'), count(asks, unheard(), 'question')].filter(Boolean).join(', ')) || 'Nothing'
  },
  runsHtml = (h) => {
    const tasks = tasksNow()
        .map((t) => taskRow(t))
        .join(''),
      asks = byTopic(asksNow(shownTopics()), h, 'now', (q) => askLine(again(q.at), q)),
      more = left() + (unheard() ? none('Which questions are asked now is not known whole.') : '')
    return `<div class="behind">${(tasks && headedBy(h, 'Tasks', tasks)) + (asks && headedBy(h, 'Questions', asks)) + more || none('Nothing runs now.')}</div>`
  }

const limitsSay = () => {
    const { all, kept, unknown, products: c } = limitsNow(),
      more = unread0() ? '+' : ''
    if (!c || (all && unknown === all)) return 'Not known'
    return all ? `${kept} of ${all}${more} kept${unknown ? `, ${unknown} not known` : ''}` : more ? 'Not known' : 'No limits'
  },
  limitsHtml = (h) =>
    unread0() +
    (!D.operations
      ? none('What is measured is not known: this page does not read it.')
      : products()
          .map((p) => `<section class="product"><${h}>${productRow(p)}</${h}>${productHtml(p, below(h))}</section>`)
          .join('') || (unread0() ? '' : none('No product is measured yet.')))

const accountsSay = () => {
    const all = new Set([...D.accounts.map((a) => a.ref), ...out()]).size
    return D.accountsUnknown ? 'Not known' : all ? `${D.accounts.filter((a) => !halted(a).length).length} of ${all} ready` : 'None'
  },
  schedulesSay = () => {
    const L = ourPlans(),
      on = L.filter((s) => !s.paused),
      asking = on.filter((s) => !restsWhole(s)),
      [next] = asking.filter(ahead).sort((a, b) => new Date(a.nextAt) - new Date(b.nextAt))
    if (next) return 'Next ' + soon(next.nextAt)
    return D.schedulesUnknown || D.settings?.failed || asking.length ? 'Not known' : on.length ? 'Rests' : L.length ? 'Paused' : 'None'
  }

const wellNow = () => [
  { id: 'well-running', to: RUNS, title: 'Running now', fact: runsSay(), html: runsHtml },
  { id: 'well-limits', to: LIMITS, title: 'Limits', fact: limitsSay(), html: limitsHtml },
  // The quota of each stands on Home alone.
  { id: 'well-accounts', to: '#home', want: 'accounts', title: 'Accounts', fact: accountsSay() },
  { id: 'schedule', to: ASKS, title: 'Schedules', fact: schedulesSay(), html: (h) => `<div class="behind">${calendar(h)}</div>` },
]

// What an address opens: a thing of the list, or a product, which stands in Limits.
const operationAt = (hash = location.hash, L = [...offNow(), ...wellNow()]) => {
  const p = productAt(hash)
  return L.find((x) => x.html && x.to === hash) || (p && { ...productOpen(p), id: 'well-limits' })
}

const operations = () => {
  const off = offNow(),
    well = wellNow(),
    chosen = operationAt(location.hash, [...off, ...well]),
    // What stands beside the list by itself stays while it is off, whatever a read brings before it.
    x = chosen || (wide() ? off.find((x) => x.id === S.off) || off[0] || well[0] : undefined)
  if (!chosen) S.off = x?.id
  const name = x && e(x.name ?? x.title)
  if (x && !wide())
    return `${backTo({ to: '#operations', title: 'Operations' })}<h1>${name}</h1><div class="cols">${lane('lane-' + x.id, x.name ?? x.title, `${x.project && x.project.toLowerCase() !== (x.name ?? x.title).toLowerCase() ? `<p class="who d">${whose(x.project)}</p>` : ''}${x.html('h2')}`)}</div>`
  const rows = (name, L) =>
      L.length
        ? `<section><h2>${name}</h2>${L.map((y) => linkRow(y.id, y.to, y.project, y.title, [L === off ? 'bad' : '', y.fact], y.id === x?.id, y.want)).join('')}</section>`
        : '',
    list = lane('lane-operations', 'How it runs', `<p>${sentence(off)}</p>${rows('Look at', off)}${rows('Runs well', well)}`)
  return `<h1>Operations</h1><div class="cols${x ? ' two' : ''}">${list}${x ? lane('lane-' + x.id, x.name ?? x.title, `<h2 id="mid" tabindex="-1">${dot(x.project)}${name}</h2>${x.html('h3')}`, ' pane') : ''}</div>`
}
