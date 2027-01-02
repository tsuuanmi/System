// The task that is open: its Project and ID, how many of its changes are read, which of them and which part its address names (`at`, `part`), and
// the Works that were read.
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
// A try that has not ended, whose figures are not known yet.
const unended = (x) => ['running', 'not confirmed stopped'].includes(x.status)
// The hour of a try, with the day where that is another.
const hourOf = (t) => (dm(t) === onDay ? hm(t) : moment(t)),
  // When a try began where no line above says it, who did it, what it read and wrote, and how long it took and what it cost, each a text.
  usedOf = (at, { who, where, given, cached, got, time, cost }) =>
    [
      at && 'Began ' + hourOf(at),
      [who, where].filter(Boolean).join(' on '),
      (given || cached || got) &&
        'Tokens ' + [given && given + ' in', cached && cached + ' cached', got && got + ' out'].filter(Boolean).join(', '),
      time,
      cost,
    ].filter(Boolean),
  summed = (L, put) => {
    const known = L.filter((v) => v !== undefined)
    return known.length ? put(known.reduce((a, b) => a + b)) + (known.length < L.length ? '+' : '') : ''
  },
  // The time or cost of a whole step, which the dashboard counted over all its tries that ended, also those that are not shown. One that
  // is open lacks in it, but for a cost where that is a program of the Host.
  lacksOpen = (s, k) => s.attempts.some((x) => unended(x) && (k !== 'costUsd' || (s.kind !== 'check' && !x.program))),
  totalOf = (s, k, lack) => [...(s[k] === undefined ? [] : [s[k]]), ...(s[lack] || lacksOpen(s, k) ? [undefined] : [])],
  // Those of a step, or of the one try `a` of it.
  figuresOf = (s, a) => {
    const L = a ? [a] : s.attempts,
      last = L.at(-1),
      host = s.kind === 'check' || last?.program,
      ended = L.filter((x) => !unended(x)),
      lacks = !a && ended.length && (s.earlier || L.some(unended)),
      tokens = (k) => (host ? '' : summed([...ended.map((x) => x[k]), ...(lacks ? [undefined] : [])], count)),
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
      begun = steps.filter((s) => !s || s.ms !== undefined || s.untimed || s.uncosted || s.attempts.some(unended)),
      of = (k, lack) => begun.flatMap((s) => (s ? totalOf(s, k, lack) : [undefined]))
    return begun.some(Boolean) || works.some((w) => w.failed)
      ? [summed(of('ms', 'untimed'), dur), summed(of('costUsd', 'uncosted'), usd)]
      : []
  },
  // What the Workers of these Works used together: the models, or of one Worker alone its model and its Account, and the tokens. A try that is
  // not there or has not ended, or a Work whose steps were not read, lacks in each sum.
  spentBy = (works) => {
    const steps = works.flatMap((w) => w.steps ?? []).filter((s) => s.attempts.length && s.kind !== 'check' && !s.attempts.at(-1).program),
      tried = steps.flatMap((s) => s.attempts),
      ended = tried.filter((x) => !unended(x)),
      some = works.some((w) => !w.steps) || steps.some((s) => s.earlier),
      accounts = [...new Set(tried.map((x) => x.worker && title(x.worker)))].filter(Boolean),
      models = (or) => [...new Set(tried.map((x) => model(x.model) || (or && x.worker && title(x.worker))))].filter(Boolean).join(', '),
      tokens = (k) => summed([...ended.map((x) => x[k]), ...(some || tried.some(unended) ? [undefined] : [])], count)
    return usedOf('', {
      ...(accounts.length === 1 && !some ? { who: models(), where: accounts[0] } : { who: models(true) }),
      given: tokens('inputTokens'),
      cached: tokens('cacheReadTokens'),
      got: tokens('outputTokens'),
    })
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

// What a Worker said without a heading above it or the words before it that only name what was read. The name ends at a colon, a full stop or its
// paragraph: in a sentence that goes on it stays.
const REVIEWED =
    /^(?:(?:an?|the|my|independent|adversarial|careful|full|final|second|third|code|security) )*(?:(?:re-)?review(?:ed)?|reading)(?: of)?(?: the)? (?:(?:pull request|PR) #?|#)\d+(?: at (?:commit |(?:its )?head ?)?(?:`?[0-9a-f]{7,40}`?)?)?(?:[:.](?=\s|$)|(?=\s*$|[^\S\n]*\n[^\S\n]*\n))\s*|^\w+ conversation \w+(?:-\w+)*\.?$/i,
  unnamed = (said) => cap1(said.trim().replace(REVIEWED, '')),
  heard0 = (said = '') => cap1(unnamed(said).replace(/^(?:#{1,6} .*\n+)+/, '')),
  // A text in Markdown as its words in one paragraph, of which the style shows three lines. What is cut off here is beyond these in any window.
  glance = (text, more = '') => {
    const words = text
      .split('\n')
      .filter((t) => !/^\s*(?:`{3,}|~{3,}|\|?(?:\s*:?-+:?\s*\|)+)/.test(t))
      .map((t) => unmarked(t).trim())
      .filter(Boolean)
      .join(' ')
    return words && `<p class="three${more}">${e(short(words, 1500))}</p>`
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
      silent = many0((r) => !counted(r) && !r.said),
      good = read ? met : own0('met')
    return [
      (read || silent < L.length) && `${read ? '' : 'its writer says '}${good}${left ? '' : ' of ' + L.length} shown`,
      no > 0 && (left || good + no < L.length) && `${no} not shown`,
      own0('check') && `${own0('check')} left to the Check`,
      silent && `${silent} not known`,
      read && own0('met') && `${own0('met')} only the writer's word`,
      left && `${left} left out`,
    ]
      .filter(Boolean)
      .join(', ')
  }
// What was asked for: how many of it are shown, with a line for each criterion that is not shown, and the beginning of why, or not known; and each one
// with all its evidence, as the report has it.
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
    head = `Asked for<span class="on">${tally(
      rows.map(([, r]) => r),
      left,
    )}</span>`,
    notes =
      dim(left && `${left} more ${left === 1 ? 'criterion' : 'criteria'}`) +
      dim(lost && (lost === 1 ? '1 verdict of a reader is not shown.' : `${lost} verdicts of readers are not shown.`)) +
      readings.map((r) => dim(!r.verdicts && `The verdicts on ${r.commit.slice(0, 7)} could not be read.`)).join('') +
      dim(unread && 'Not every Work was read: a verdict can be missing.'),
    line = ([need, r], tag) =>
      `<${tag} class="line"><span class="need"${tip(need)}>${inline(anon(need))}</span><span class="st${notMet(r) ? ' bad' : ''}">${signOf(r)}</span></${tag}>`,
    lines = rows
      .filter(([, r]) => notMet(r) || signOf(r) === 'Not known')
      .map((row) => {
        const [, r] = row
        return notMet(r)
          ? `<li class="no">${line(row, 'div')}${glance((counted(r) ? r.heard : r.said).evidence, ' d')}</li>`
          : `<li>${line(row, 'div')}</li>`
      })
      .join('')
  return [
    `<section><h3 class="hh">${head}</h3><div>${lines && `<ul class="steps proof">${lines}</ul>`}${notes}</div></section>`,
    `<section><h3 class="hh">${head}</h3><div class="rest">${rows
      .map((row) => line(row, 'h4') + shownBy(row[1], (text) => textHtml(anon(text))))
      .join('')}${notes}</div></section>`,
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
  // A reason as sentences, one for each part.
  sentences = (reason) =>
    reason
      .split('; ')
      .filter(Boolean)
      .map((s) => cap1(s) + (/[.!?…]$/.test(s) ? '' : '.'))
      .join(' '),
  endedBy = (w) => sentences(reasonOf(w)),
  // Whether a step tells by its own failure how its Work ended: the one that the reason names, or that failed last of all.
  tells = (w, s) =>
    w.status === 'failed' &&
    !w.stale &&
    s === brokeAt(w) &&
    (/^step \S+ failed: /.test(w.reason) || s === w.steps.findLast((one) => one.attempts.length || one.state === 'failed')),
  // How a Work ended that no step of it tells, in a few words, and the whole reason where that says more.
  endOf = (w) => {
    if (w.status === 'running' || w.steps.some((s) => tells(w, s))) return ['', '']
    const all = endedBy(w)
    if (w.status === 'failed') return ['The Work failed', all]
    if (all.length <= 48) return [all.replace(/\.$/, '') || (w.status === 'succeeded' ? '' : `The Work was ${w.status}`), '']
    return [`The Work ${w.status === 'succeeded' ? 'ended' : 'was ' + w.status}`, all]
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
// A step as the timeline has it: the day and the time at which it began, its name and in a few words how it came out, and what was used for it, which
// the report has below that; why it did not end well, as a whole (`why`); and what the report has of it: that, its tries and what its Worker said, but
// not of the step `over`, whose words the report has above. `end` is how its Work ended, where this step is the last of it.
const stepRow = (w, s, over, [end, endWhy] = ['', '']) => {
  const L = s.attempts,
    last = L.at(-1),
    broke = s.state === 'failed' || (s.state === 'pending' && last),
    // One that was not finished when its Work ended says only that end.
    cut = !!end && ['pending', 'running'].includes(s.state),
    told = sentences(
      (broke && !cut && ((tells(w, s) && reasonOf(w)) || because(s.reason || last?.reason || '') || (last && wasOff(last)))) || '',
    ),
    one = s.tries < 2 && (!last || s.state === 'running' || last.status === s.state || (cut && last.status === w.status)),
    began = beganAt(s),
    // What stands above it already is not said again.
    note = (t) => dim(t && !told.startsWith(t.replace(/\.$/, '')) && !(told.endsWith('…') && t.startsWith(told.slice(0, -1))) && t)
  if (began) onDay = dm(began)
  const triesHtml = L.map((a, i) => {
      const lost = a.status === 'lost',
        [kind, came] = cameOf(a.status, lost && a.endedAt ? 'lost, found at ' + hourOf(a.endedAt) : word(a.status, s.kind === 'check'), a),
        say = a === last ? note : dim
      return (
        (one
          ? ''
          : `<p class="try">Try ${(s.earlier || 0) + i + 1}${came ? ` <span class="st ${kind}">${e(cap1(came))}</span>` : ''}</p>` +
            dim(dots(usedOf(a.startedAt !== began && a.startedAt, figuresOf(s, a))))) +
        say(a.unavailable && cap1(wasOff(a))) +
        say(cap1(because(apart(w, a.reason))))
      )
    }).join(''),
    name = roundOf(w, s),
    said = (s.state === 'succeeded' && s !== over && last?.said?.trim()) || '',
    inside =
      bad(told) +
      (endWhy && `<p class="${w.status === 'failed' ? 'bad' : 'd'}">${e(endWhy)}</p>`) +
      (s.reason !== last?.reason ? note(cap1(because(apart(w, s.reason)))) : '') +
      dim(s.earlier && s.earlier + ' earlier Attempts not shown.') +
      triesHtml +
      (said && textHtml(said)),
    [kind, came] = stepCame(s),
    line = [!cut && came !== 'Done' && came, end, s.earlier && !began && 'Start not known'].filter(Boolean).join('. '),
    wrong = (!cut && (kind === 'failed' || told)) || (end && w.status === 'failed') ? ' bad' : line ? '' : ' heard'
  return {
    name,
    day: began ? dm(began) : '',
    now: kind === 'runs' && !cut ? ' aria-current="step"' : last ? '' : ' class="later"',
    hour: began ? hm(began) : '',
    html: `<p class="sn">${e(name)}</p><p class="how${wrong}"${line && tip(line)}>${e(line || came)}</p>`,
    used: dots(usedOf('', figuresOf(s))),
    why: [told && [name, told], w.status === 'failed' && endWhy && [name, endWhy]].filter(Boolean),
    inside: inside && `<h4 class="hh">${e(name)}</h4>${inside}`,
  }
}

// The steps of a Work. One that never began is left out once the Work has ended.
const stepRows = (w, x, over) =>
  w.steps
    .filter((s) => x.status === 'running' || s.state !== 'pending' || s.attempts.length)
    .map((s, i, L) => stepRow(x, s, over, i === L.length - 1 ? endOf(x) : undefined))

// The lines of a timeline: of each step, `whole` also what was used for it, and of what is said of a Work and of no step, which has no name. The day
// stands above the first that began and above each that began on another.
const timelineHtml = (L, whole) => {
  let day = ''
  const line = ({ day: of, now = '', hour = '', html, used }) => {
    const on = of && of !== day ? of : ''
    day = on || day
    return `${on && `<li class="day"><span class="at">${on}</span><div></div></li>`}<li${now}><span class="at">${hour}</span><div>${html}${whole && used ? `<p class="used d">${e(used)}</p>` : ''}</div></li>`
  }
  return `<ol class="timeline${whole ? ' all' : ''}">${L.map(line).join('')}</ol>`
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
    ended = none && endOf(x)[0]
  return `${ended ? `<p class="${x.status === 'failed' ? 'bad' : 'd'}">${e(ended)}</p>` : ''}${x.stale ? `<p class="d">Its steps were read while it ran.${button}</p>` : dim(!runs && w.waiting && 'Waiting for ' + because(w.waiting))}`
}

const about = (name, html) => (html ? `<section><h3 class="hh">${name}</h3><div>${html}</div></section>` : '')

// A change with its reviews and repairs, or another Work alone, in the parts that the page of the task and that of its report are made of: its steps in
// one timeline over all its Works (`lines`), why one failed (`whys`), what it was made for and what its writer said, what each Worker said (`inside`),
// and what was asked for, at a glance and with its evidence.
const partsOfChange = (X, chain) => {
  gridsOf = chain[0].id
  grids = 0
  rounds = {}
  onDay = ''
  const [first] = chain,
    read = chain.filter(({ w }) => w?.steps),
    writing =
      first.x.workflow === 'development'
        ? first.w?.steps?.find((s) => s.id === 'implement' && s.state === 'succeeded' && s.attempts.at(-1)?.said?.trim())
        : undefined,
    // The later Works of the change, which the words of the first do not speak of: its repairs, else its reviews.
    since = [
      ['repair', chain.slice(1).filter(({ x }) => x.kind === 'Repair').length],
      ['review', chain.length - 1],
    ].find(([, many]) => many),
    unpublished = read.findLast(({ w }) => w.published || w.notPublished)?.w.notPublished,
    works = chain.map(({ w, x }) => {
      const rows = w?.steps ? stepRows(w, x, writing) : [],
        state = stateOf(X, w, x, !rows.length),
        ended = w?.steps && !rows.length && endOf(x)[1]
      return {
        lines: [...rows, ...(state ? [{ html: `<div>${state}</div>` }] : [])],
        whys: [...rows.flatMap((r) => r.why), ...(ended ? [[x.kind, ended]] : [])],
        inside: rows.map((r) => r.inside).join(''),
      }
    }),
    [asked, proof] = evidence(read, read.length < chain.length)
  return {
    lines: works.flatMap((w) => w.lines),
    whys:
      works
        .flatMap((w) => w.whys)
        .map(([name, text]) => `<p class="bad"><b>${e(name)}:</b> ${inline(text)}</p>`)
        .join('') + bad(unpublished && 'Not published: ' + times(unpublished)),
    goal: first.w?.asked?.goal.trim() ?? '',
    said: writing?.attempts.at(-1).said.trim() ?? '',
    changed: `What changed${since ? `<span class="on">as first written, ${n(since[1], since[0])} since</span>` : ''}`,
    inside: works.map((w) => w.inside).join(''),
    asked,
    proof,
  }
}

// The timeline of a task: its newest steps, and above them a row for the earlier ones, which leads to the report. What is said of a Work and of
// no step stays, also of an earlier one.
const LATEST = 12,
  stepsHtml = (lines, to) => {
    const steps = lines.filter((x) => x.name),
      over = Math.max(0, steps.length - LATEST)
    if (!steps.length) return lines.map((x) => x.html).join('')
    return (
      (over ? linkRow('to-earlier', to, '', n(over, 'earlier step'), ['', '']) : '') +
      timelineHtml(lines.filter((x) => !x.name || steps.indexOf(x) >= over))
    )
  }

// The report of a change: a line for each step with what was used for it, then each text as a whole.
const changeReport = (X, chain) => {
  const { lines, goal, said, changed, inside, proof } = partsOfChange(X, chain),
    steps = lines.some((x) => x.name) ? timelineHtml(lines, true) : lines.map((x) => x.html).join('')
  return `<div class="behind">${about('Steps', steps + dim(lines.some((x) => x.used?.includes('$')) && 'Costs are at API prices.'))}${about(
    'Why',
    goal && textHtml(goal),
  )}${about(changed, said && textHtml(said))}${about('What each Worker said', inside && `<div class="rest">${inside}</div>`)}${proof}</div>`
}
