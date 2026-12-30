// What the dialog shows, what stands beside the list of Tasks, and the Work chosen on Home: a task by its Project and ID, or a Work;
// how many of its changes are shown, and the Works that were read. Another page leaves the last two as they are.
let T, P, W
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
    implement: 'Writing the change',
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
  return (step ? cap(step) + (round > 1 ? ' ' + round : '') : own(NAME, one) || cap(one)) + (m ? `, lane ${m[1]}` : '')
}

const dur = (ms) =>
  ms === undefined
    ? ''
    : ms < 6e4
      ? Math.max(1, Math.round(ms / 1e3)) + ' s'
      : ms < 36e5
        ? Math.round(ms / 6e4) + ' min'
        : `${Math.floor(Math.round(ms / 6e4) / 60)} h ${Math.round(ms / 6e4) % 60} min`

const count = (v) => v.toLocaleString('en-GB'),
  out0 = (u, t) => (link(u) ? `<a href="${e(u)}">${t}</a>` : t)

// `claude-opus-5-6` is Opus 5.6; any other name of a model stands as it was recorded.
const model = (m) => (m || '').replace(/^claude-([a-z]+)-(\d+)-(\d{1,2})$/, (_, a, b, c) => `${cap1(a)} ${b}.${c}`)
const usd = (v) =>
    v > 0 && v < 0.005 ? 'under $0.01' : '$' + v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  tries = (c) => (c === 1 ? '1 try' : c + ' tries'),
  dots = (L) => L.filter(Boolean).join(' · ')

// A line of an opened Work: a name, what came of it and when it began, then its figures, each in the column of its head. A figure that a
// Worker did not give is a dash, and a sum that lacks one ends in "+".
const FIGURES = ['Model', 'Account', 'Time', 'Tokens in', 'Cached', 'Tokens out', 'Cost'],
  oneLine = (name, [kind, says], at, figures) =>
    `<div class="line"><span><b>${e(name)}</b>${says ? ` <span class="st${kind && ' ' + kind}">${e(says)}</span>` : ''}${at ? ` <span class="d">${moment(at)}</span>` : ''}</span>${FIGURES.map((_, i) => `<span class="f">${e(figures[i] ?? '')}</span>`).join('')}</div>`,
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
    since = state === 'running' && last?.startedAt && 'since ' + moment(last.startedAt),
    says = state === 'pending' ? (last ? 'not finished' : 'not begun') : since || word(state, s.kind === 'check'),
    [kind, came] = cameOf(state, says, judged(s))
  // A step of a Worker that ended well needs no word for it.
  return [kind, dots([many, (kind || state !== 'succeeded' || s.kind === 'check') && came])]
}

// The cells of a line that a Worker wrote with bars; the names of columns, which stand in brackets in the words before a table, make none.
const COLUMNS = /\(([^()|]+(?: \| [^()|]+)+)\)/,
  barred = (t) =>
    COLUMNS.test(t) && !t.replace(COLUMNS, '').includes(' | ') ? [] : t.replace(/^\s*(?:[-*]|\d+[.)]|Rows:) /, '').split(' | '),
  // Whether these lines are a table of their own: two or more in a row, those of two cells with their bar outside of code.
  gridded = (rows, L) =>
    rows.length > 1 && (rows[0].length > 2 || L.slice(0, rows.length).every((t) => t.replace(/`[^`]*`/g, '').includes(' | '))),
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
    if (!fits && !gridded(rows, all.slice(i))) {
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

// The gist of what a Worker said, without a heading above it: its first paragraph and the list right after it, of each item the first
// sentence. A line that goes on with an item is a part of it; what stands below an item is left out.
const REVIEWED =
    /^(?:\w+ )?(?:(?:re-)?review(?:ed)?|reading)(?: of)?(?: the)? (?:pull request|PR) #?\d+(?: at (?:commit |(?:its )?head ?)?(?:`?[0-9a-f]{7,40}`?)?)?(?:[:,]| and) *|^\w+ conversation [0-9a-f-]{36}$/i,
  ITEM = /^\s*(?:[-*]|\d+[.)])\s/,
  heard0 = (said = '') => cap1(said.trim().replace(REVIEWED, '')),
  letters = (t) => t.replace(/\s/g, '').length,
  gist = (said) => {
    const [first, ...rest] = heard0(said)
        .replace(/^(?:#{1,6} .*\n+)+/, '')
        .split(/\n[^\S\n]*\n+/),
      blocks = rest.filter((x) => !/^\s{2,}/.test(x)),
      end = blocks.findIndex((x) => !ITEM.test(x)),
      lines = []
    let below = false
    for (const x of [first, ...blocks.slice(0, end < 0 ? undefined : end)].join('\n').split('\n')) {
      const deep = /^\s{2,}/.test(x)
      if (ITEM.test(x)) below = deep
      if (below) continue
      if (lines.length && !ITEM.test(x) && (deep || ITEM.test(lines.at(-1)))) lines.push(`${lines.pop()} ${x.trim()}`)
      else lines.push(x)
    }
    return cap1(
      lines
        .map((x) =>
          ITEM.test(x)
            ? (/^.*?[.?!](?=\s+["'(*`]*[\p{Lu}\p{N}])/u.exec(x.replace(/^\s*\d+[.)]/, (k) => k.replace('.', ')')))?.[0] ?? x)
            : x,
        )
        .join('\n'),
    )
  }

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
    `Evidence <span class="d">${L.filter((c) => c.status === 'met').length} of ${L.length} met</span>`,
    L.map((c) =>
      fold(
        `${key} ${c.id}`,
        (own({ met: '', check: '<b class="d">Left to the Check</b> ' }, c.status) ?? `<b class="bad">${e(cap(c.status))}</b> `) +
          inline(anon(own(needs, c.id) ?? c.id)),
        textHtml(anon(c.evidence)),
        unmet(c),
      ),
    ).join('') + dim(left && `${left} more ${left === 1 ? 'criterion' : 'criteria'}`),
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
// A step in its line, and the gist of what was said; it opens to the rest. `heard` is said above it.
const stepRow = (w, s, heard, single) => {
  const L = s.attempts,
    last = L.at(-1),
    broke = s.state === 'failed' || (s.state === 'pending' && last),
    why = (broke && ((s === brokeAt(w) && endedBy(w)) || cap1(because(s.reason || last?.reason || '')) || (last && wasOff(last)))) || '',
    [kind, says] = stepCame(s),
    said = (s.state === 'succeeded' && last?.said?.trim()) || '',
    name = single && w.repairs && s.id === 'implement' ? 'Repair' : stepName(s.id),
    began = s.state !== 'running' && L[0]?.startedAt,
    // A short rest stands with the gist; a longer one opens.
    whole0 = heard0(said),
    more = letters(whole0) - letters(gist(said)) > (heard ? 0 : 90),
    brief0 = more ? gist(said) : whole0,
    one = s.tries < 2 && (!last || s.state === 'running' || last.status === s.state),
    // What stands above it already is not said again.
    note = (t) => dim(t && !why.startsWith(t.replace(/\.$/, '')) && !(why.endsWith('…') && t.startsWith(why.slice(0, -1))) && t),
    triesHtml = L.map((a, i) => {
      const lost = a.status === 'lost',
        [kind, came] = cameOf(a.status, lost && a.endedAt ? 'lost, found at ' + moment(a.endedAt) : word(a.status, s.kind === 'check'), a),
        say = a === last ? note : dim
      return (
        (one ? '' : oneLine(`Try ${(s.earlier || 0) + i + 1}`, [kind, cap1(came)], a.startedAt, figuresOf(s, a))) +
        say(wasOff(a)) +
        say(a.reason && cap1(because(a.reason)))
      )
    }).join(''),
    inside =
      (s.reason !== last?.reason ? note(s.reason && cap1(because(s.reason))) : '') +
      dim(s.earlier && s.earlier + ' earlier Attempts not shown.') +
      triesHtml +
      (more ? textHtml(said) : '')
  return `<li${kind && ` class="${kind}"`}>${oneLine(name, [kind, says], began, figuresOf(s))}${why && `<p class="bad">${inline(why)}</p>`}${brief0 && !heard ? textHtml(brief0) : ''}${inside && fold(`step ${w.id} ${s.id}`, heard ? 'Whole report' : 'More', inside)}</li>`
}

// The steps of a Work, below its kind and the time and cost of all where there are several. One that never began is left out once the
// Work has ended.
const stepRows = (w, x, heard) => {
  const L = w.steps.filter((s) => x.status === 'running' || s.state !== 'pending' || s.attempts.length),
    [time, cost] = sumOf([w]),
    single = L.length < 2
  return (
    (single ? '' : `<li class="all">${oneLine(x.kind, [], '', ['', '', time, '', '', '', cost])}</li>`) +
    L.map((s) => stepRow(x, s, heard && s.id === 'implement', single)).join('')
  )
}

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
    (links.length ? `<li><div class="line"><span><b>Pull request</b> ${links.join(', ')}</span></div></li>` : '') +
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
  const again = X === P || X === W ? '' : `open ${X.work ? 'it' : 'the task'} again`,
    button = again ? '' : ' <button data-older="again">Read again</button>',
    ran = `Its steps were read while it ran${info.status === GONE || !again ? '' : `: ${again} to read its end`}.`
  // What is known without the steps.
  const bare0 = dim(
    [
      own(ENDED, x.status) || x.status,
      x.admittedAt && 'began ' + moment(x.admittedAt),
      x.took !== undefined && 'took ' + dur(x.took),
      x.kind.toLowerCase() !== x.workflow && x.workflow,
      info.id,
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
  const [first] = chain,
    read = chain.filter(({ w }) => w?.steps),
    goal = first.w?.asked?.goal.trim().split(/\n\s*\n/)[0],
    changed =
      first.x.workflow === 'development' &&
      gist(first.w?.steps?.find((s) => s.id === 'implement' && s.state === 'succeeded')?.attempts.at(-1)?.said),
    heads = `<div class="line heads"><span></span>${FIGURES.map((h) => `<span class="f">${h}</span>`).join('')}</div>`,
    works = chain.map(
      ({ info, w, x }) => (w?.steps ? `<ol class="steps">${stepRows(w, x, changed && w === first.w)}</ol>` : '') + stateOf(X, info, w, x),
    ),
    links = published(read, prs)
  return `<div class="behind">${about('Why', goal && textHtml(goal))}${about('What changed', changed && textHtml(changed))}${about(
    'How it went',
    `<div class="went">${read.length ? heads : ''}${works.join('')}${links && `<ol class="steps">${links}</ol>`}</div>`,
  )}${read.length ? `<section class="more"><h3 class="hh">Details</h3><div>${evidence(read)}${dim(chain.map(({ id }) => id).join(', '))}</div></section>` : ''}</div>`
}
