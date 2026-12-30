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

// A line of an opened Work: a name, what came of it and when it began, then its figures, each in the column of its head. A figure that a
// Worker did not give is a dash, and a sum that lacks one ends in "+". The heading above says the day `onDay`; only another is said here.
let onDay = '',
  rounds = {}
const FIGURES = ['Model', 'Account', 'Time', 'Tokens in', 'Cached', 'Tokens out', 'Cost'],
  // The hour of a step, with the day where that is another.
  hourOf = (t) => (dm(t) === onDay ? hm(t) : moment(t)),
  oneLine = (name, [kind, says], at, figures) =>
    `<div class="line"><span><span class="sn">${e(name)}</span>${says ? ` <span class="st${kind && ' ' + kind}">${e(says)}</span>` : ''}</span><span class="f">${e(figures[2] ?? '')}</span><span class="f">${e(figures[6] ?? '')}</span></div>`,
  // Who did a step and when, and what it read and wrote: below its line once that is open.
  usedOf = (at, [who, where, , given, cached, got]) =>
    dim(
      [
        at && hourOf(at),
        who && who !== '–' ? who + (where ? ' on ' + where : '') : where,
        given && given !== '–' && `${given} tokens in${cached && cached !== '–' ? ` (${cached} cached)` : ''}, ${got} out`,
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  summed = (L, put) => {
    const known = L.filter((v) => v !== undefined)
    return known.length ? put(known.reduce((a, b) => a + b)) + (known.length < L.length ? '+' : '') : L.length ? '–' : ''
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
      ? []
      : [
          // A step of a Worker that recorded no model says so once it ended; a Check has none.
          model(last.model) || (host || !ended.includes(last) ? '' : '–'),
          host ? 'Host' + (last.program ? ', ' + called(last.worker) : '') : last.worker && title(last.worker),
          sum('ms', 'untimed', dur),
          tokens('inputTokens'),
          tokens('cacheReadTokens'),
          tokens('outputTokens'),
          host ? '' : sum('costUsd', 'uncosted', usd),
        ]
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
        // Where some were left out, those that are shown are not told as all.
        `${many0('met')}${a.criteriaLeft ? '' : ' of ' + C.length} met`,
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
// that this ends in; and its first sentence. The name ends at a colon, a full stop or its paragraph: in a sentence that goes on it stays.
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
  },
  firstOf = (said) => oneSentence(heard0(said).split(/:?\n\s*(?:[-*]|\d+[.)])\s/)[0])

// The criteria of a change, each by its words and with what its newest report says of it; those that are not met come first, open.
const evidence = (chain) => {
  const last = new Map()
  let left = 0
  for (const { w } of chain)
    for (const s of w.steps) {
      const a = judged(s)
      for (const c of a?.criteria || []) last.set(c.id, c)
      left = a?.criteriaLeft || left
    }
  if (!last.size) return ''
  const L = [...last.values()].sort((x, y) => unmet(y) - unmet(x)),
    needs = Object.assign({}, ...chain.map(({ w }) => w.asked?.needs)),
    key = 'crit ' + chain[0].id
  return fold(
    key,
    `<b>Evidence</b> <span class="d">${left ? cameOf('succeeded', '', { criteria: L, criteriaLeft: left })[1] : `${L.filter((c) => c.status === 'met').length} of ${L.length} met`}</span>`,
    `<div class="proof">${L.map((c) =>
      fold(
        `${key} ${c.id}`,
        `<span class="st${unmet(c) ? ' bad' : ''}">${own({ met: '✓', check: '✓' }, c.status) ?? 'Not met'}</span><span class="need">${inline(anon(own(needs, c.id) ?? c.id))}</span>`,
        textHtml(anon(c.evidence)),
        unmet(c),
      ),
    ).join('')}</div>` + dim(left && `${left} more ${left === 1 ? 'criterion' : 'criteria'}`),
    L.some(unmet),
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
// A step in its line, below it the first sentence of what was said; both open to the rest. `heard` is said above it.
const stepRow = (w, s, heard) => {
  const L = s.attempts,
    last = L.at(-1),
    broke = s.state === 'failed' || (s.state === 'pending' && last),
    why = (broke && ((s === brokeAt(w) && endedBy(w)) || cap1(because(s.reason || last?.reason || '')) || (last && wasOff(last)))) || '',
    [kind, says] = stepCame(s),
    said = (s.state === 'succeeded' && last?.said) || '',
    began = s.state !== 'running' && L[0]?.startedAt,
    first = heard ? '' : firstOf(said),
    one = s.tries < 2 && (!last || s.state === 'running' || last.status === s.state),
    // What stands above it already is not said again.
    note = (t) => dim(t && !why.startsWith(t.replace(/\.$/, '')) && !(why.endsWith('…') && t.startsWith(why.slice(0, -1))) && t),
    triesHtml = L.map((a, i) => {
      const lost = a.status === 'lost',
        [kind, came] = cameOf(a.status, lost && a.endedAt ? 'lost, found at ' + hourOf(a.endedAt) : word(a.status, s.kind === 'check'), a),
        say = a === last ? note : dim
      return (
        (one
          ? ''
          : oneLine(`Try ${(s.earlier || 0) + i + 1}`, [kind, cap1(came)], a.startedAt, figuresOf(s, a)) +
            usedOf(a.startedAt, figuresOf(s, a))) +
        say(wasOff(a)) +
        say(a.reason && cap1(because(a.reason)))
      )
    }).join(''),
    inside =
      (s.tries < 2 ? usedOf(began, figuresOf(s)) : '') +
      (s.reason !== last?.reason ? note(s.reason && cap1(because(s.reason))) : '') +
      dim(s.earlier && s.earlier + ' earlier Attempts not shown.') +
      triesHtml +
      (said.trim() && !heard ? textHtml(unnamed(said)) : heard && said ? textHtml(unnamed(said)) : ''),
    row = oneLine(roundOf(w, s), [kind, says], began, figuresOf(s)) + ''
  return `<li${kind && ` class="${kind}"`}>${inside ? fold(`step ${w.id} ${s.id}`, row, inside) : row}${why && `<p class="bad">${inline(why)}</p>`}</li>`
}

// The steps of a Work. One that never began is left out once the Work has ended.
const stepRows = (w, x, heard) =>
  w.steps
    .filter((s) => x.status === 'running' || s.state !== 'pending' || s.attempts.length)
    .map((s) => stepRow(x, s, heard && s.id === 'implement'))
    .join('')

// The pull request of a change, but not one of `prs`, which stand above it, and the comment there, as the last line of its steps; and
// why the last result was not published.
const published = (chain, prs) => {
  const of = (is) => chain.map(({ w }) => w).findLast(is),
    last = of((w) => w.published || w.notPublished),
    number = of((w) => w.pr)?.pr,
    comment = of((w) => w.published?.comment)?.published.comment,
    links = [
      number && !pullOf(chain, prs)?.told && out0(of((w) => w.pr === number && w.published?.url)?.published.url, `PR ${e(number)}`),
      comment && out0(comment, 'comment'),
    ].filter(Boolean)
  return (
    (links.length ? `<li><div><span class="sn">Pull request</span> ${links.join(', ')}</div></li>` : '') +
    (last?.notPublished ? `<li>${bad('Not published: ' + times(last.notPublished))}</li>` : '')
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
      ({ info, w, x }) => (w?.steps ? `<ol class="steps">${stepRows(w, x, changed && w === first.w)}</ol>` : '') + stateOf(X, info, w, x),
    )
  return `<div class="behind">${about('Why', goal && lead('why ' + first.id, goal))}${about('What changed', changed && lead('what ' + first.id, changed))}${about(
    `How it went${day && `<span class="on">${day}</span>`}`,
    `<div class="went">${works.join('')}</div>`,
  )}${evidence(read)}</div>`
}
