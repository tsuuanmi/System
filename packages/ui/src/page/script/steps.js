// What the dialog shows and what stands beside the list of Tasks: a task by its Project and ID, how many of its changes are shown, and the
// Works that were read. Another page leaves the second as it is.
let T, P
// `attest` and `engineering` are no Workflows of this release: their labels are for the Works of them that a Host has stored.
const KIND = {
    development: 'Development',
    review: 'Review',
    'diff-review': 'Reading of the diff',
    research: 'Research',
    brainstorm: 'Proposals',
    investigate: 'Investigation',
    attest: 'Check of a report',
    operations: 'Measurement',
    engineering: 'Measurement',
  },
  NAME = {
    implement: 'Writing',
    check: 'Check',
    review: 'Review',
    report: 'Report',
    citations: 'Check of the citations',
    synthesis: 'Synthesis',
    quotations: 'Quotations',
    attest: 'Checking the claims',
    measure: 'Measuring',
    faults: 'Trying faults',
    verdict: 'Judging the limits',
    'idea-a': 'Proposal A',
    'idea-b': 'Proposal B',
  },
  ENDED = { running: 'Running', succeeded: 'Succeeded', failed: 'Failed', cancelled: 'Cancelled' }

// The rounds of a step count from 2 after the first, which has the name alone: `check` and `check-1` are Check and Check 2, `repair-1` is Repair.
const stepName = (id) => {
  const m = /^\w+-(\d+)\.(.+)$/.exec(id),
    one = m ? m[2] : id,
    [, step, k] = /^(check|review|repair)-(\d+)$/.exec(one) || [],
    round = +k + (step === 'repair' ? 0 : 1)
  return (step ? cap(step) + (round > 1 ? ' ' + round : '') : own(NAME, one) || cap(one)) + (m ? ` ${m[1]}` : '')
}

const dur = (ms) =>
  ms === undefined
    ? ''
    : ms < 6e4
      ? Math.max(1, Math.round(ms / 1e3)) + ' s'
      : ms < 36e5
        ? Math.round(ms / 6e4) + ' min'
        : `${Math.floor(Math.round(ms / 6e4) / 60)} h ${Math.round(ms / 6e4) % 60} min`

// A number of tokens in three figures: 773K, 10.2M.
const count = (v) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 }).format(v),
  out0 = (u, t) => (link(u) ? `<a href="${e(u)}">${t}</a>` : t)

// `claude-opus-5-6` is Opus 5.6; any other name of a model stands as it was recorded.
const model = (m) => (m || '').replace(/^claude-([a-z]+)-(\d+)-(\d{1,2})$/, (_, a, b, c) => `${cap1(a)} ${b}.${c}`)
const usd = (v) =>
    v > 0 && v < 0.005 ? 'under $0.01' : '$' + v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  tries = (c) => (c === 1 ? '1 try' : c + ' tries'),
  dots = (L) => L.filter(Boolean).join(' · ')

// A line of an opened Work: a name and what came of it, then its time and its cost. A figure that a Worker did not give is left out, and a
// sum that lacks one ends in "+". The heading above says the day `onDay`; only another is said here.
let onDay = '',
  rounds = {}
// The hour of a step, with the day where that is another.
const hourOf = (t) => (dm(t) === onDay ? hm(t) : moment(t)),
  oneLine = (name, [kind, says], { time, cost }) =>
    `<div class="line"><span><span class="sn">${e(name)}</span>${says ? ` <span class="st${kind && ' ' + kind}">${e(says)}</span>` : ''}</span><span class="f">${e(time)}</span><span class="f">${e(cost)}</span></div>`,
  // When a step or a try began, who did it, and what it read and wrote: below its line once that is open.
  usedOf = (at, { who, where, given, cached, got }) =>
    dim(
      [
        at && 'Began ' + hourOf(at),
        [who, where].filter(Boolean).join(' on '),
        (given || cached || got) &&
          'Tokens ' + [given && given + ' in', cached && cached + ' cached', got && got + ' out'].filter(Boolean).join(', '),
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  summed = (L, put) => {
    const known = L.filter((v) => v !== undefined)
    return known.length ? put(known.reduce((a, b) => a + b)) + (known.length < L.length ? '+' : '') : ''
  },
  // The time or cost of a whole step, which the dashboard counted over all its tries, also those that are not shown.
  totalOf = (s, k, lack) => [...(s[k] === undefined ? [] : [s[k]]), ...(s[lack] ? [undefined] : [])],
  // Those of a step, or of the one try `a` of it.
  figuresOf = (s, a) => {
    const L = a ? [a] : s.attempts,
      last = L.at(-1),
      host = s.kind === 'check' || last?.program,
      ended = L.filter((x) => !['running', 'not confirmed stopped'].includes(x.status)),
      tokens = (k) => (host ? '' : summed([...ended.map((x) => x[k]), ...(!a && s.earlier && ended.length ? [undefined] : [])], count)),
      sum = (k, lack, put) => summed(a ? ended.map((x) => x[k]) : totalOf(s, k, lack), put)
    return !last
      ? {}
      : {
          who: model(last.model),
          where: host ? 'Host' + (last.program ? ', ' + called(last.worker) : '') : last.worker && title(last.worker),
          time: sum('ms', 'untimed', dur),
          given: tokens('inputTokens'),
          cached: tokens('cacheReadTokens'),
          got: tokens('outputTokens'),
          cost: host ? '' : sum('costUsd', 'uncosted', usd),
        }
  },
  // The time and cost of these Works together, once a step of one has ended.
  sumOf = (works) => {
    const steps = works.flatMap((w) => w.steps ?? [undefined]),
      begun = steps.filter((s) => !s || s.ms !== undefined || s.untimed || s.uncosted),
      of = (k, lack) => begun.flatMap((s) => (s ? totalOf(s, k, lack) : [undefined]))
    return begun.some(Boolean) || works.some((w) => w.failed)
      ? [summed(of('ms', 'untimed'), dur), summed(of('costUsd', 'uncosted'), usd)]
      : []
  }

// What came of a step or of one of its tries, `a`: its criteria, else its state in words. While it runs only that is said.
const unmet = (c) => c.status !== 'met' && c.status !== 'check',
  word = (state, check) => (state !== 'succeeded' ? state : check ? 'passed' : 'done'),
  cameOf = (state, says, a) => {
    const C = (state !== 'running' && a?.criteria) || [],
      many0 = (is) => C.filter((c) => c.status === is).length,
      no = C.some(unmet),
      parts = C.length && [
        // It is the word of its Worker. Where some were left out, those that are shown are not told as all.
        `says ${many0('met')}${a.criteriaLeft ? '' : ' of ' + C.length} met`,
        a.criteriaLeft && no && `${C.filter(unmet).length} not met`,
        many0('check') && `${many0('check')} left to the Check`,
        a.criteriaLeft && `${a.criteriaLeft} not shown`,
        state !== 'succeeded' && !(state === 'failed' && no) && says,
      ]
    return [state === 'failed' || no ? 'failed' : state === 'running' ? 'runs' : '', parts ? parts.filter(Boolean).join(', ') : says]
  }

// The last try of a step that has criteria, and what came of the step.
const judged = (s) => s.attempts.filter((a) => a.criteria?.length).at(-1)
const stepCame = (s) => {
  const last = s.attempts.at(-1),
    state = s.state === 'running' && last?.status === 'not confirmed stopped' ? last.status : s.state,
    many = s.tries > 1 && tries(s.tries),
    since = state === 'running' && last?.startedAt && 'since ' + hourOf(last.startedAt),
    says = state === 'pending' ? (last ? 'not finished' : 'not begun') : since || word(state, s.kind === 'check'),
    [kind, came] = cameOf(state, says, judged(s))
  // A step of a Worker that ended well needs no word for it.
  return [kind, dots([many, (kind || state !== 'succeeded' || s.kind === 'check') && came])]
}

// The cells of a line that a Worker wrote with bars; the names of columns, which stand in brackets in the words before a table, make none.
const COLUMNS = /\(([^()|]+(?: \| [^()|]+)+)\)/,
  barred = (t) =>
    COLUMNS.test(t) && !t.replace(COLUMNS, '').includes(' | ') ? [] : t.replace(/^\s*(?:[-*]|\d+[.)]|Rows:) /, '').split(' | '),
  // Whether these lines are a table of their own: two or more in a row, with more than one bar each. One bar alone stands in prose too.
  gridded = (rows) => rows.length > 1 && rows[0].length > 2,
  // Whether a line goes on with the one before it, which its writer broke at the width of a file.
  goesOn = (before, t) => before?.length >= 60 && !/^#/.test(before) && /^[\p{L}\p{N}`(]/u.test(t) && !/^\d+[.)] /.test(t)

// The change whose text is drawn, and how many frames of tables it has so far: `draw` keeps the place of each by its ID.
let gridsOf = '',
  grids = 0
const gridFrame = (html) => {
  const id = `frame-${gridsOf}-${++grids}`
  lanes.push(id)
  return `<div class="frame" id="${id}" role="region" aria-label="Table ${grids}" tabindex="0">${html}</div>`
}

// The text of a Worker, drawn from its Markdown, each table in a frame. Lines with bars alone are a table too: its head is what the words
// before it have in brackets, else its first line where that has short cells, else empty.
const textHtml = (text) => {
  const all = text.split(/\r?\n/),
    open = outsideCode(all)
  let out = '',
    plain = []
  const flush = () => {
    if (plain.join('').trim()) out += `<div class="whole">${marked(plain.join('\n'))}</div>`
    plain = []
  }
  for (let i = 0; i < all.length; i++) {
    const grid = open[i] && table(all, i),
      rows = []
    if (grid) {
      flush()
      out += gridFrame(grid.html)
      i = grid.end - 1
      continue
    }
    while (open[i + rows.length] && barred(all[i + rows.length]).length > (rows[0]?.length > 2 ? 2 : 1))
      rows.push(barred(all[i + rows.length]))
    const before = plain.findLast((x) => x.trim()) ?? '',
      named = COLUMNS.exec(before)?.[1].split(' | '),
      fits = !!rows.length && named?.length === rows[0].length
    if (!fits && !gridded(rows)) {
      if (open[i] && open[i - 1] && goesOn(plain.at(-1), all[i])) plain.push(`${plain.pop()} ${all[i]}`)
      else plain.push(all[i])
      continue
    }
    i += rows.length - 1
    while (plain.length && !plain.at(-1).trim()) plain.pop()
    const head = fits ? named : rows[0].every((x) => x.length < 40) ? rows.shift() : rows[0].map(() => ' ')
    if (fits)
      plain.push(
        plain
          .pop()
          .replace(COLUMNS, '')
          .replace(/[ :]+$/, ':'),
      )
    flush()
    const lines = [head, head.map(() => '-'), ...rows].map((r) => `| ${r.join(' | ')} |`)
    out += gridFrame(table(lines, 0).html)
  }
  flush()
  return out
}

// What a Worker said without a heading above it or the words before it that only name what was read; its first paragraph, with the list
// that this ends in. The name ends at a colon, a full stop or its paragraph: in a sentence that goes on it stays.
const REVIEWED =
    /^(?:(?:an?|the|my|independent|adversarial|careful|full|final|second|third|code|security) )*(?:(?:re-)?review(?:ed)?|reading)(?: of)?(?: the)? (?:(?:pull request|PR) #?|#)\d+(?: at (?:commit |(?:its )?head ?)?(?:`?[0-9a-f]{7,40}`?)?)?(?:[:.](?=\s|$)|(?=\s*$|[^\S\n]*\n[^\S\n]*\n))\s*|^\w+ conversation \w+(?:-\w+)*\.?$/i,
  letters = (t) => t.replace(/\s/g, '').length,
  unnamed = (said) => cap1(said.trim().replace(REVIEWED, '')),
  heard0 = (said = '') => cap1(unnamed(said).replace(/^(?:#{1,6} .*\n+)+/, '')),
  opening = (said) => {
    const [first, next] = heard0(said).split(/\n[^\S\n]*\n+/)
    return first.endsWith(':') && next ? `${first}\n\n${next}` : first
  },
  // The first two sentences of a text in Markdown, which open to the rest where that is more than a few words. Where they end in a list
  // that a colon announces, they have all of it.
  LISTED = /^[^]*?:[^\S\n]*\n\s*(?:[-*]|\d+[.)]) [^]*?(?=\n\s*\n(?!\s*(?:[-*]|\d+[.)]) |[^\S\n]{2})|$)/,
  // As much of the beginning of a text as ends outside a block of code.
  uncut = (text) => {
    const L = text.split('\n'),
      open = outsideCode([...L, ''])
    return open.at(-1) ? text : L.slice(0, open.lastIndexOf(true) + 1).join('\n')
  },
  lead = (key, text) => {
    const [begins] = /^(?:[^]*?(?<!\b(?:e\.g|i\.e|etc|vs|cf))[.?!](?=\s+["'(*`]*[\p{Lu}\p{N}])){2}/u.exec(text) || [],
      [listed] = LISTED.exec(text) || [],
      most = begins && listed && begins.length > listed.search(/:[^\S\n]*\n\s*(?:[-*]|\d+[.)]) /) ? listed : begins,
      two = most && uncut(most)
    return !two || letters(text) - letters(two) < 60
      ? textHtml(text)
      : fold(key, `<div class="lead">${marked(two)}</div>`, textHtml(text.slice(two.length).trim()))
  }

// The criteria of a change, each with what its newest report says of it (`said`) and a reader of the change (`heard`): the newest `met` or
// `not-met`, which a later `unknown` does not replace, and which counts before the word of the writer. Those that are not met come first,
// open. One is known by its requirement, or by its ID where the Task was not read: a repair can give an ID of the change to another
// requirement. `unread` says that not every Work of the change was read.
const counted = (r) => r.heard && r.heard.word !== 'unknown',
  notMet = (r) => (counted(r) ? r.heard.word === 'not-met' : unmet(r.said)),
  // The word of the writer. What is left to the Check has no other answer yet.
  wrote = (c) => `Writer: ${unmet(c) ? 'not met' : c.status === 'met' ? 'met' : 'left to the Check'}`,
  signOf = (r) =>
    !counted(r)
      ? `<span class="st${unmet(r.said) ? ' bad' : ''}">${wrote(r.said)}</span>`
      : notMet(r)
        ? '<span class="st bad">Not met</span>'
        : '<span class="st" role="img" aria-label="Met" title="Met">✓</span>',
  // Each word with its evidence, the reader's first. Alone, the writer's has its name in the line above it.
  shownBy = ({ heard, said }) => {
    const part = (by, text) => `<p class="d by">${e(by)}</p>` + textHtml(anon(text))
    return !heard
      ? textHtml(anon(said.evidence))
      : part(`Reader: ${heard.word.replace('-', ' ')}, at ${heard.commit.slice(0, 7)}`, heard.evidence) +
          (said ? part(wrote(said), said.evidence) : '')
  },
  // How many there are of each, where "met" alone is the word of a reader.
  tally = (L, left) => {
    const many0 = (is) => L.filter(is).length,
      own0 = (status) => many0((r) => !counted(r) && r.said.status === status),
      read = L.some(counted),
      met = many0((r) => counted(r) && !notMet(r)),
      no = many0(notMet)
    return [
      read ? `${met}${left ? '' : ' of ' + L.length} met` : "the writer's word",
      no > 0 && (!read || left || met + no < L.length) && `${no} not met`,
      own0('check') && `${own0('check')} left to the Check`,
      read && own0('met') && `${own0('met')} only the writer's word`,
      left && `${left} not shown`,
    ]
      .filter(Boolean)
      .join(', ')
  }
const evidence = (chain, unread) => {
  const rows0 = new Map(),
    readings = []
  let left = 0
  for (const { w } of chain)
    for (const s of w.steps) {
      const a = judged(s)
      for (const c of a?.criteria || []) {
        const need = own(w.asked?.needs ?? {}, c.id) ?? c.id
        rows0.set(need, { ...rows0.get(need), said: c })
      }
      left = a?.criteriaLeft || left
      for (const { reading, endedAt } of s.attempts) if (reading) readings.push({ ...reading, at: endedAt || w.admittedAt })
    }
  readings.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  for (const { commit, verdicts } of readings)
    for (const v of verdicts || []) {
      // A label is the first eight digits of a Work and the ID of a criterion of its Task.
      const [work, id] = v.label.split('/'),
        w = chain.find((c) => c.w.id.startsWith('w-' + work))?.w,
        need = w && (w.asked ? own(w.asked.needs, id) : id),
        r = rows0.get(need)
      if (!need || (v.word === 'unknown' && (!r || counted(r)))) continue
      // One that only its reader names is one of those that the report had no room for.
      if (!r && left) left--
      rows0.set(need, { ...r, heard: { ...v, commit } })
    }
  if (!rows0.size) return ''
  const rows = [...rows0].sort(([, x], [, y]) => notMet(y) - notMet(x)),
    L = rows.map(([, r]) => r),
    key = 'crit ' + chain[0].id,
    lost = readings.reduce((sum, r) => sum + (r.left || 0), 0)
  return fold(
    key,
    `<h3>Evidence <span class="d">${tally(L, left)}</span></h3>`,
    `<div class="proof">${rows
      .map(([need, r]) => fold(`${key} ${need}`, `${signOf(r)}<span class="need">${inline(anon(need))}</span>`, shownBy(r), notMet(r)))
      .join('')}</div>` +
      dim(left && `${left} more ${left === 1 ? 'criterion' : 'criteria'}`) +
      dim(lost && (lost === 1 ? '1 verdict of a reader is not shown.' : `${lost} verdicts of readers are not shown.`)) +
      readings.map((r) => dim(!r.verdicts && `The verdicts on ${r.commit.slice(0, 7)} could not be read.`)).join('') +
      dim(unread && 'Not every Work was read: a verdict can be missing.'),
    L.some(notMet),
  )
}

const wasOff = (a) => a.unavailable && cap1(because('the Worker could not take it: ' + a.unavailable))
// Why a Work ended without its result, a sentence for each part: said at the step it names, else at the last that failed, else below
// the steps.
const brokeAt = (w) => {
    const L = w.steps.filter((s) => s.state === 'failed'),
      [, id] = /^step (\S+) failed: /.exec(w.reason) || []
    return L.find((s) => s.id === id) ?? L.at(-1)
  },
  endedBy = (w) =>
    w.reason &&
    because(w.reason)
      .replace(/^step \S+ failed: |; the comment on it is \S+/g, '')
      .split('; ')
      .map((s) => cap1(s) + (/[.!?…]$/.test(s) ? '' : '.'))
      .join(' ')
// The name of a step in its change: the rounds of writing, Check, review and repair count over all its Works.
const roundOf = (w, s) => {
  const kind = w.repairs && s.id === 'implement' ? 'repair' : /^(check|review|repair)(?:-\d+)?$/.exec(s.id)?.[1]
  if (!kind) return stepName(s.id)
  rounds[kind] = (rounds[kind] || 0) + 1
  return cap(kind) + (rounds[kind] > 1 ? ' ' + rounds[kind] : '')
}
// A step in its line, which opens to the rest: when it began, by whom, its tokens, its tries and what its Worker said, whole. Why it failed
// stands below it without a press.
const stepRow = (w, s) => {
  const L = s.attempts,
    last = L.at(-1),
    broke = s.state === 'failed' || (s.state === 'pending' && last),
    why = (broke && ((s === brokeAt(w) && endedBy(w)) || cap1(because(s.reason || last?.reason || '')) || (last && wasOff(last)))) || '',
    said = (s.state === 'succeeded' && last?.said) || '',
    one = s.tries < 2 && (!last || s.state === 'running' || last.status === s.state),
    // The line of one that runs says since when.
    began = !(one && s.state === 'running') && L[0]?.startedAt,
    // What stands above it already is not said again.
    note = (t) => dim(t && !why.startsWith(t.replace(/\.$/, '')) && !(why.endsWith('…') && t.startsWith(why.slice(0, -1))) && t),
    triesHtml = L.map((a, i) => {
      const lost = a.status === 'lost',
        [kind, came] = cameOf(a.status, lost && a.endedAt ? 'lost, found at ' + hourOf(a.endedAt) : word(a.status, s.kind === 'check'), a),
        say = a === last ? note : dim,
        figures = figuresOf(s, a)
      return (
        (one ? '' : oneLine(`Try ${(s.earlier || 0) + i + 1}`, [kind, cap1(came)], figures) + usedOf(a.startedAt, figures)) +
        say(wasOff(a)) +
        say(a.reason && cap1(because(a.reason)))
      )
    }).join(''),
    figures = figuresOf(s),
    inside =
      (one || s.tries > 1 ? usedOf(began, figures) : '') +
      (s.reason !== last?.reason ? note(s.reason && cap1(because(s.reason))) : '') +
      dim(s.earlier && s.earlier + ' earlier Attempts not shown.') +
      triesHtml +
      (said.trim() && textHtml(said.trim())),
    row = oneLine(roundOf(w, s), stepCame(s), figures)
  return `<li>${inside ? fold(`step ${w.id} ${s.id}`, row, inside) : row}${why && `<p class="bad">${inline(why)}</p>`}</li>`
}

// The steps of a Work. One that never began is left out once the Work has ended.
const stepRows = (w, x) =>
  w.steps
    .filter((s) => x.status === 'running' || s.state !== 'pending' || s.attempts.length)
    .map((s) => stepRow(x, s))
    .join('')

// What stands below the steps of a change: its pull request, but not one of `prs`, which stand above it, and why the last result was not
// published.
const unsaid = (chain, prs) => {
  const of = (is) => chain.map(({ w }) => w).findLast(is),
    number = of((w) => w.pr)?.pr,
    last = of((w) => w.published || w.notPublished)
  return (
    (number && !pullOf(chain, prs)?.told
      ? `<p>${out0(of((w) => w.pr === number && w.published)?.published.url, `PR ${e(number)}`)}</p>`
      : '') + bad(last?.notPublished && 'Not published: ' + times(last.notPublished))
  )
}

// A Work as it is known: what the list says of it, and what was read of it once that is there. The list is read again and a Work
// once: an end that the list tells is the newer state.
const known = (info, w) => {
  const read = w && !w.failed ? w : {},
    x = { ...info, admittedAt: info.at, ...read }
  if (info.status !== 'running') x.status = info.status
  x.stale = read.status === 'running' && x.status !== 'running'
  x.kind = x.reviews ? own(KIND, x.workflow) || 'Review' : x.repairs ? 'Repair' : own(KIND, x.workflow) || cap(x.workflow)
  return x
}

// Why the steps of a Work are not there, or what became of it: nothing where all is well.
const stateOf = (X, info, w, x) => {
  const again = X === P ? '' : 'open the task again',
    button = again ? '' : ' <button data-older="again">Read again</button>',
    ran = `Its steps were read while it ran${!again ? '' : `: ${again} to read its end`}.`
  // What is known without the steps.
  const bare0 = dim(
    [
      own(ENDED, x.status) || x.status,
      x.admittedAt && 'began ' + moment(x.admittedAt),
      x.took !== undefined && 'took ' + dur(x.took),
      x.kind.toLowerCase() !== x.workflow && x.workflow,
    ]
      .filter(Boolean)
      .join(', '),
  )
  if (!w) {
    if (X.busy) return '<p class="d">Reading its steps…</p>'
    return bare0 + (X.failed ? '' : `<p class="d">Its steps were not read${again && ': ' + again}.${button}</p>`)
  }
  if (w.failed) return bare0 + bad(`Its steps could not be read: ${w.failed}.`)
  const runs = w.steps.some((s) => s.state === 'running'),
    // An end that no step tells: a Work that was cancelled, or failed after its steps, or is in no list any more.
    ended =
      !brokeAt(w) &&
      [!['running', 'succeeded'].includes(x.status) && `${own(ENDED, x.status) || x.status}.`, endedBy(w)].filter(Boolean).join(' ')
  return `${ended ? `<p class="${x.status === 'failed' ? 'bad' : 'd'}">${e(ended)}</p>` : ''}${x.stale ? `<p class="d">${ran}${button}</p>` : dim(!runs && w.waiting && 'Waiting for ' + because(w.waiting))}`
}

const about = (name, html) => (html ? `<section><h3 class="hh">${name}</h3><div>${html}</div></section>` : '')

// A change with its reviews and repairs, or another Work alone: why, what changed, how it went, and behind a press the evidence. `prs`
// are the pull requests that stand above it.
const chainHtml = (X, chain, prs) => {
  gridsOf = (X === T ? 'dlg-' : '') + chain[0].id
  grids = 0
  rounds = {}
  const [first] = chain,
    read = chain.filter(({ w }) => w?.steps),
    began = read.flatMap(({ w }) => w.steps.flatMap((s) => s.attempts.map((a) => a.startedAt))).find(Boolean),
    goal = first.w?.asked?.goal.trim(),
    changed =
      first.x.workflow === 'development' &&
      opening(first.w?.steps?.find((s) => s.id === 'implement' && s.state === 'succeeded')?.attempts.at(-1)?.said),
    day = began ? dm(began) : '',
    works = ((onDay = day), chain).map(
      ({ info, w, x }) => (w?.steps ? `<ol class="steps">${stepRows(w, x)}</ol>` : '') + stateOf(X, info, w, x),
    )
  return `<div class="behind">${about('Why', goal && lead('why ' + first.id, goal))}${about('What changed', changed && lead('what ' + first.id, changed))}${about(
    `How it went${day && `<span class="on">${day}</span>`}`,
    works.join('') + unsaid(read, prs),
  )}${evidence(read, read.length < chain.length)}</div>`
}
