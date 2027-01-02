// The task that is open: its Project and ID, how many of its changes are shown and which one was pressed (`at`), and the Works that were read.
let P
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

// A figure that a Worker did not give is left out, and a sum that lacks one ends in "+". The day that stands above the steps now is `onDay`; only
// another is said with an hour.
let onDay = '',
  rounds = {}
// The hour of a try, with the day where that is another.
const hourOf = (t) => (dm(t) === onDay ? hm(t) : moment(t)),
  // When a try began where no line above says it, who did it, what it read and wrote, and how long it took and what it cost, as the details have it.
  usedOf = (at, { who, where, given, cached, got, time, cost }) =>
    dim(
      [
        at && 'Began ' + hourOf(at),
        [who, where].filter(Boolean).join(' on '),
        (given || cached || got) &&
          'Tokens ' + [given && given + ' in', cached && cached + ' cached', got && got + ' out'].filter(Boolean).join(', '),
        time,
        cost,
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
        `says ${many0('met')}${a.criteriaLeft ? '' : ' of ' + C.length} shown`,
        a.criteriaLeft && no && `${C.filter(unmet).length} not shown`,
        many0('check') && `${many0('check')} left to the Check`,
        a.criteriaLeft && `${a.criteriaLeft} left out`,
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
    says = state === 'pending' ? (last ? 'not finished' : 'not begun') : word(state, s.kind === 'check'),
    [kind, came] = cameOf(state, says, judged(s)),
    well = state === 'succeeded' && !kind,
    // How many important findings a review named, where it says so.
    found = well ? last?.reading?.important : undefined
  return [
    found ? 'failed' : kind,
    cap1(
      [found === undefined ? (well ? says : came) : found ? n(found, 'important finding') : 'no important finding', many]
        .filter(Boolean)
        .join(', '),
    ),
  ]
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
    const text = heard0(said),
      [one, two] = [...text.matchAll(/\n[^\S\n]*\n+/g)].map((m) => m.index),
      first = text.slice(0, one)
    return first.endsWith(':') && one ? text.slice(0, two) : first
  },
  LISTED = /^[^]*?:[^\S\n]*\n\s*(?:[-*]|\d+[.)]) [^]*?(?=\n\s*\n(?!\s*(?:[-*]|\d+[.)]) |[^\S\n]{2})|$)/,
  // As much of the beginning of a text as ends outside a block of code.
  uncut = (text) => {
    const L = text.split('\n'),
      open = outsideCode([...L, ''])
    return open.at(-1) ? text : L.slice(0, open.lastIndexOf(true) + 1).join('\n')
  },
  // A text in Markdown as its first two sentences and the rest, which is empty where that is no more than a few words. Where they end in
  // a list that a colon announces, they have all of it.
  parted = (text) => {
    const [begins] = /^(?:[^]*?(?<!\b(?:e\.g|i\.e|etc|vs|cf))[.?!](?=\s+["'(*`]*[\p{Lu}\p{N}])){2}/u.exec(text) || [],
      [listed] = LISTED.exec(text) || [],
      most = begins && listed && begins.length > listed.search(/:[^\S\n]*\n\s*(?:[-*]|\d+[.)]) /) ? listed : begins,
      two = most && uncut(most)
    return !two || letters(text) - letters(two) < 60 ? [text, ''] : [two, text.slice(two.length).trim()]
  },
  // The same of what a Worker said, the first two sentences of its opening: the rest has also the headings and the words that these leave out before them.
  partedSaid = (said = '') => {
    const all = said.trim(),
      text = heard0(all),
      [first] = parted(opening(all)),
      before = all.slice(0, all.length - text.length)
    return [
      first,
      [before, text.slice(first.length)]
        .map((x) => x.trim())
        .filter(Boolean)
        .join('\n\n'),
    ]
  }

// The criteria of a change, each with what its newest report says of it (`said`) and a reader of the change (`heard`): the newest `met` or
// `not-met`, which a later `unknown` does not replace, and which counts before the word of the writer. One that the Task asks for and
// nobody spoke of has neither. Those that are not shown come first. One is known by its requirement, or by its ID where the Task was not
// read: a repair can give an ID of the change to another requirement. `unread` says that not every Work of the change was read.
const counted = (r) => r.heard && r.heard.word !== 'unknown',
  notMet = (r) => (counted(r) ? r.heard.word === 'not-met' : !!r.said && unmet(r.said)),
  // The word of the writer. What is left to the Check has no other answer yet.
  wrote = (c) => `Writer: ${unmet(c) ? 'not shown' : c.status === 'met' ? 'shown' : 'left to the Check'}`,
  READ = { met: 'shown', 'not-met': 'not shown', unknown: 'not known' },
  signOf = (r) => (counted(r) ? cap1(READ[r.heard.word]) : !r.said || r.said.status === 'check' ? 'Not known' : wrote(r.said)),
  // Each word with its evidence, the reader's first, each text as `put` has it. Alone, the writer's has its name in the line of the criterion.
  shownBy = ({ heard, said }, put) => {
    const part = (by, text) => `<p class="d by">${e(by)}</p>` + put(text)
    return !heard
      ? said
        ? (said.status === 'check' ? dim(wrote(said)) : '') + put(said.evidence)
        : ''
      : part(`Reader: ${READ[heard.word]}, at ${heard.commit.slice(0, 7)}`, heard.evidence) + (said ? part(wrote(said), said.evidence) : '')
  },
  // How many there are of each, where "shown" alone is the word of a reader.
  tally = (L, left) => {
    const many0 = (is) => L.filter(is).length,
      own0 = (status) => many0((r) => !counted(r) && r.said?.status === status),
      read = L.some(counted),
      met = many0((r) => counted(r) && !notMet(r)),
      no = many0(notMet),
      silent = many0((r) => !counted(r) && !r.said)
    return [
      read ? `${met}${left ? '' : ' of ' + L.length} shown` : silent < L.length && "the writer's word",
      no > 0 && (!read || left || met + no < L.length) && `${no} not shown`,
      own0('check') && `${own0('check')} left to the Check`,
      silent && `${silent} not known`,
      read && own0('met') && `${own0('met')} only the writer's word`,
      left && `${left} left out`,
    ]
      .filter(Boolean)
      .join(', ')
  }
// The line of each criterion, and what the details have of it: below one that is not shown stands at once why, as far as two sentences go.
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
  // So is one that the Task alone names. What a review is asked is no criterion of the change.
  for (const { w } of chain)
    for (const need of w.reviews ? [] : Object.values(w.asked?.needs ?? {})) {
      if (rows0.has(need)) continue
      if (left) left--
      rows0.set(need, {})
    }
  if (!rows0.size) return ['', '']
  const rows = [...rows0].sort(([, x], [, y]) => notMet(y) - notMet(x)),
    lost = readings.reduce((sum, r) => sum + (r.left || 0), 0),
    lines = rows.map(([need, r]) => {
      const no = notMet(r),
        decides = no && anon((counted(r) ? r.heard : r.said).evidence),
        [first, more] = no ? parted(decides) : []
      return [
        `<li${no ? ' class="no"' : ''}><div class="line"><span class="need"${tip(need)}>${inline(anon(need))}</span><span class="st${no ? ' bad' : ''}">${signOf(r)}</span></div>${no ? textHtml(first) : ''}</li>`,
        need,
        r,
        decides,
        more,
      ]
    })
  return [
    about(
      `Asked for<span class="on">${tally(
        rows.map(([, r]) => r),
        left,
      )}</span>`,
      `<ul class="steps proof">${lines.map(([line]) => line).join('')}</ul>` +
        dim(left && `${left} more ${left === 1 ? 'criterion' : 'criteria'}`) +
        dim(lost && (lost === 1 ? '1 verdict of a reader is not shown.' : `${lost} verdicts of readers are not shown.`)) +
        readings.map((r) => dim(!r.verdicts && `The verdicts on ${r.commit.slice(0, 7)} could not be read.`)).join('') +
        dim(unread && 'Not every Work was read: a verdict can be missing.'),
    ),
    lines
      .map(([, need, r, decides, more]) => {
        let stood = false
        const held = shownBy(r, (text) => {
          const own1 = anon(text)
          // What stands below its line already is not said again.
          if (stood || own1 !== decides) return textHtml(own1)
          stood = true
          return more && textHtml(more)
        })
        return held && `<h4 class="hh">${inline(anon(need))}</h4>${held}`
      })
      .join(''),
  ]
}

const wasOff = (a) => a.unavailable && because('the Worker could not take it: ' + a.unavailable)
// Why a Work ended without its result, a sentence for each part; and the step that its reason names, else the last that failed.
const brokeAt = (w) => {
    const L = w.steps.filter((s) => s.state === 'failed'),
      [, id] = /^step (\S+) failed: /.exec(w.reason) || []
    return L.find((s) => s.id === id) ?? L.at(-1)
  },
  reasonOf = (w) => because(w.reason || '').replace(/^step \S+ failed: |; the comment on it is \S+/g, ''),
  endedBy = (w) =>
    w.reason &&
    reasonOf(w)
      .split('; ')
      .map((s) => cap1(s) + (/[.!?…]$/.test(s) ? '' : '.'))
      .join(' ')
// A reason as its first sentence, without its full stop, and the rest of it.
const leads = (text) => {
    const [first] = /^(?:[^]*?(?:(?=; )|(?<!\b(?:e\.g|i\.e|etc|vs|cf))[.?!](?=\s+["'(*`]*[\p{Lu}\p{N}]))|[^]*)/u.exec(text)
    return [first.trim().replace(/(?<!\.)\.$/, ''), text.slice(first.length).replace(/^[;\s]+/, '')]
  },
  // Whether a step tells by its own failure how its Work ended: the one that the reason names, or that failed last of all.
  tells = (w, s) =>
    w.status === 'failed' &&
    !w.stale &&
    s === brokeAt(w) &&
    (/^step \S+ failed: /.test(w.reason) || s === w.steps.findLast((one) => one.attempts.length || one.state === 'failed')),
  // How a Work ended that no step of it tells, in one sentence, and the rest of its reason.
  endOf = (w) => {
    if (w.status === 'running' || w.steps.some((s) => tells(w, s))) return ['', '']
    const [first, more] = leads(reasonOf(w))
    return [
      cap1(
        w.status === 'failed'
          ? 'the Work failed' + (first && ': ' + first)
          : first || (w.status === 'succeeded' ? '' : `the Work was ${w.status}`),
      ),
      more,
    ]
  },
  // Why a try was cancelled, without that it was, which is how its Work ended.
  apart = (w, reason = '') =>
    w.status !== 'cancelled'
      ? reason
      : reason
          .split('; ')
          .filter((s) => !/^(?:cancelled|.* was stopped|(?:.* while )?the Work was being cancelled)$/.test(s))
          .join('; '),
  // When the first try of a step began, also where that try is not shown.
  beganAt = (s) => (s.earlier ? s.began : s.attempts[0]?.startedAt)
// The name of a step in its change: the rounds of writing, Check, review and repair count over all its Works.
const roundOf = (w, s) => {
  const kind = w.repairs && s.id === 'implement' ? 'repair' : /^(check|review|repair)(?:-\d+)?$/.exec(s.id)?.[1]
  if (!kind) return stepName(s.id)
  rounds[kind] = (rounds[kind] || 0) + 1
  return cap(kind) + (rounds[kind] > 1 ? ' ' + rounds[kind] : '')
}
// A step in the timeline: when it began, its name, and below that one line on how it came out, with why it failed; before the first of another day
// that day. And what the details have of it: by whom, its tokens, its time and cost, its tries and what its Worker said, of which `more` is the rest
// where the beginning stands above. `end` is how its Work ended, where this step is the last of it.
const stepRow = (w, s, more, [end, endMore] = ['', '']) => {
  const L = s.attempts,
    last = L.at(-1),
    broke = s.state === 'failed' || (s.state === 'pending' && last),
    // One that was not finished when its Work ended says only that end.
    cut = !!end && ['pending', 'running'].includes(s.state),
    // Why it did not end well, of which the line has the first sentence.
    told = (broke && !cut && ((tells(w, s) && reasonOf(w)) || because(s.reason || last?.reason || '') || (last && wasOff(last)))) || '',
    [why, whyMore] = leads(told),
    said = more ?? ((s.state === 'succeeded' && last?.said) || ''),
    one = s.tries < 2 && (!last || s.state === 'running' || last.status === s.state || (cut && last.status === w.status)),
    began = beganAt(s),
    day = began && dm(began) !== onDay ? dm(began) : '',
    // What stands above it already is not said again.
    above = cap1(told),
    note = (t) => dim(t && !above.startsWith(t.replace(/\.$/, '')) && !(above.endsWith('…') && t.startsWith(above.slice(0, -1))) && t)
  if (day) onDay = day
  const triesHtml = L.map((a, i) => {
      const lost = a.status === 'lost',
        [kind, came] = cameOf(a.status, lost && a.endedAt ? 'lost, found at ' + hourOf(a.endedAt) : word(a.status, s.kind === 'check'), a),
        say = a === last ? note : dim,
        figures = figuresOf(s, a)
      return (
        (one
          ? ''
          : `<p class="try">Try ${(s.earlier || 0) + i + 1}${came ? ` <span class="st ${kind}">${e(cap1(came))}</span>` : ''}</p>` +
            usedOf(a.startedAt !== began && a.startedAt, figures)) +
        say(a.unavailable && cap1(wasOff(a))) +
        say(cap1(because(apart(w, a.reason))))
      )
    }).join(''),
    figures = figuresOf(s),
    name = roundOf(w, s),
    inside =
      (one || s.tries > 1 ? usedOf('', figures) : '') +
      (s.reason !== last?.reason ? note(cap1(because(apart(w, s.reason)))) : '') +
      dim(cap1(whyMore)) +
      dim(cap1(endMore)) +
      dim(s.earlier && s.earlier + ' earlier Attempts not shown.') +
      triesHtml +
      (said.trim() && (more ? dim('It said more:') : '') + textHtml(said.trim()))
  const [kind, came] = stepCame(s),
    now = kind === 'runs' && !cut ? ' aria-current="step"' : last ? '' : ' class="later"',
    line = [!cut && came !== 'Done' && came + (why && ': ' + why), end, s.earlier && !began && 'It is not known when it began']
      .filter(Boolean)
      .join('. '),
    wrong = (!cut && (kind === 'failed' || why)) || (end && w.status === 'failed') ? ' bad' : line ? '' : ' heard'
  return [
    `${day && `<li class="day"><span class="at">${day}</span><div></div></li>`}<li${now}><span class="at">${began ? hm(began) : ''}</span><div><p class="sn">${e(name)}</p><p class="how${wrong}">${inline(line || came)}</p></div></li>`,
    inside && `<h4 class="hh">${e(name)}</h4>${inside}`,
  ]
}

// The steps of a Work. One that never began is left out once the Work has ended. `wrote` is the step whose words stand above, with the rest of them.
const stepRows = (w, x, wrote) =>
  w.steps
    .filter((s) => x.status === 'running' || s.state !== 'pending' || s.attempts.length)
    .map((s, i, L) => stepRow(x, s, s === wrote?.step ? wrote.more : undefined, i === L.length - 1 ? endOf(x) : undefined))

// What stands below the steps of a change: its pull request, but not one of `prs`, which stand above it, nor any where there are none
// given, and why the last result was not published.
const unsaid = (chain, prs) => {
  const of = (is) => chain.map(({ w }) => w).findLast(is),
    number = of((w) => w.pr)?.pr,
    last = of((w) => w.published || w.notPublished)
  return (
    (number && prs && !pullOf(chain, prs)?.told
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

// Why the steps of a Work are not there, what it waits for, or how it ended where no step of it began, `none`: nothing where all is well.
const stateOf = (X, w, x, none) => {
  const button = ' <button data-older="again">Read again</button>'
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
    return bare0 + (X.failed ? '' : `<p class="d">Its steps were not read.${button}</p>`)
  }
  if (w.failed) return bare0 + bad(`Its steps could not be read: ${w.failed}.`)
  const runs = w.steps.some((s) => s.state === 'running'),
    ended = none && endOf(x).filter(Boolean).map(cap1).join('. ')
  return `${ended ? `<p class="${x.status === 'failed' ? 'bad' : 'd'}">${e(ended)}</p>` : ''}${x.stale ? `<p class="d">Its steps were read while it ran.${button}</p>` : dim(!runs && w.waiting && 'Waiting for ' + because(w.waiting))}`
}

const about = (name, html) => (html ? `<section><h3 class="hh">${name}</h3><div>${html}</div></section>` : '')

// A change with its reviews and repairs, or another Work alone: why, what changed, how it went and what was asked for, each in lines that do
// not open, and in one row the details. `prs` are the pull requests that stand above it, and nothing where its own does.
const chainHtml = (X, chain, prs) => {
  gridsOf = chain[0].id
  grids = 0
  rounds = {}
  const [first] = chain,
    read = chain.filter(({ w }) => w?.steps),
    [goal, moreGoal] = parted(first.w?.asked?.goal.trim() ?? ''),
    writing =
      first.x.workflow === 'development' &&
      first.w?.steps?.find((s) => s.id === 'implement' && s.state === 'succeeded' && s.attempts.length),
    [changed, more] = partedSaid((writing && writing.attempts.at(-1).said) || ''),
    wrote = changed && { step: writing, more },
    // Of several changes what this one took and cost; of one alone the facts of the task say it, and of one step its own line.
    sums =
      prs || read.flatMap(({ w }) => w.steps).filter((s) => s.attempts.length).length < 2
        ? ''
        : sumOf(read.map(({ w }) => w))
            .filter(Boolean)
            .join(' · ')
  onDay = ''
  // One timeline over all its Works: what is said of one and not of a step stands at the line too, where there are steps.
  const works = chain.map(({ w, x }) => {
      const rows = w?.steps ? stepRows(w, x, wrote) : []
      return [rows.map(([line]) => line).join(''), stateOf(X, w, x, !rows.length), rows.map((r) => r[1])]
    }),
    stepped = works.some(([rows]) => rows),
    went = works
      .map(([rows, state]) => rows + (state && stepped ? `<li><span class="at"></span><div>${state}</div></li>` : state))
      .join(''),
    [asked0, proof] = evidence(read, read.length < chain.length),
    details =
      dim(sums && 'The whole change: ' + sums) +
      (moreGoal && `<h4 class="hh">Why, the rest</h4>${textHtml(moreGoal)}`) +
      works.flatMap(([, , rest]) => rest).join('') +
      proof
  return `<div class="behind">${about('Why', goal && textHtml(goal))}${about('What changed', changed && textHtml(changed))}${about(
    'How it went',
    (stepped ? `<ol class="timeline">${went}</ol>` : went) + unsaid(read, prs),
  )}${asked0}${details && fold('details ' + first.id, '<h3>Details</h3>', `<div class="rest">${details}</div>`)}</div>`
}
