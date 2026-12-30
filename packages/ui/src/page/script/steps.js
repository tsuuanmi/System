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
    `<div class="line"><span><b>${e(name)}</b>${says ? ` <span class="st${kind && ' ' + kind}">${e(says)}</span>` : ''}${at ? ` <span class="d">${e(at)}</span>` : ''}</span>${FIGURES.map((_, i) => `<span class="f">${e(figures[i] ?? '')}</span>`).join('')}</div>`,
  summed = (L, put) => {
    const known = L.filter((v) => v !== undefined)
    return known.length ? put(known.reduce((a, b) => a + b)) + (known.length < L.length ? '+' : '') : L.length ? '–' : ''
  },
  figuresOf = (s, L = s.attempts, left = s.earlier) => {
    const last = L.at(-1),
      host = s.kind === 'check' || last?.program,
      ended = L.filter((a) => !['running', 'not confirmed stopped'].includes(a.status)),
      of = (k) => [...ended.map((a) => a[k]), ...(left && ended.length ? [undefined] : [])],
      its = (k, put) => (host ? '' : summed(of(k), put))
    return !last
      ? []
      : [
          model(last.model),
          host ? 'Host' + (last.program ? ', ' + called(last.worker) : '') : last.worker && title(last.worker),
          summed(of('ms'), dur),
          its('inputTokens', count),
          its('cacheReadTokens', count),
          its('outputTokens', count),
          its('costUsd', usd),
        ]
  },
  // The time and cost of these Works together, once a step of one has ended.
  sumOf = (works) => {
    const steps = works.flatMap((w) => w.steps ?? [undefined]),
      begun = steps.filter((s) => !s || s.ms !== undefined || s.untimed || s.uncosted),
      of = (k, lack) => begun.flatMap((s) => (!s ? [undefined] : [...(s[k] === undefined ? [] : [s[k]]), ...(s[lack] ? [undefined] : [])]))
    return begun.some(Boolean) ? [summed(of('ms', 'untimed'), dur), summed(of('costUsd', 'uncosted'), usd)] : []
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
    return [state === 'failed' || no ? 'failed' : state === 'running' ? 'runs' : '', parts ? parts.filter(Boolean).join(', ') : cap1(says)]
  }

// The last try of a step that has criteria, and what came of the step.
const judged = (s) => s.attempts.filter((a) => a.criteria?.length).at(-1)
const stepCame = (s) => {
  const last = s.attempts.at(-1),
    state = s.state === 'running' && last?.status === 'not confirmed stopped' ? last.status : s.state,
    since = state === 'running' && last?.startedAt ? ' since ' + till(last.startedAt) : '',
    says = state === 'pending' ? (last ? 'not finished' : 'not begun') : word(state, s.kind === 'check') + since,
    [kind, came0] = cameOf(state, says, judged(s))
  return [kind, dots([s.tries > 1 && tries(s.tries), came0])]
}

// The text of a Worker, drawn; and the lines of a table that it wrote with bars alone, under the words in brackets that name its columns.
// A line broken by its writer at the width of a file goes on.
const textHtml = (text) => `<div class="whole">${marked(text.replace(/(.{60,})\n(?=[\p{L}\p{N}`(])(?!\d+[.)] )/gu, '$1 '))}</div>`,
  // The cells of a line with bars; the names of columns, which stand in brackets in the words before a table, make none.
  COLUMNS = /\(([^()|]+(?: \| [^()|]+)+)\)/,
  barred = (t) =>
    COLUMNS.test(t) && !t.replace(COLUMNS, '').includes(' | ')
      ? []
      : t
          .replace(/^\s*(?:[-*]|\d+[.)]|Rows:) /, '')
          .split(' | ')
          .slice(0, /^\||```/.test(t) ? 0 : undefined),
  proof = (text) => {
    const all = text.split(/\r?\n/)
    let out = '',
      plain = []
    const flush = () => {
      if (plain.join('').trim()) out += textHtml(plain.join('\n'))
      plain = []
    }
    for (let i = 0; i < all.length; i++) {
      const rows = []
      while (i + rows.length < all.length && barred(all[i + rows.length]).length > 2) rows.push(barred(all[i + rows.length]))
      if (rows.length < 2) {
        plain.push(all[i])
        continue
      }
      i += rows.length - 1
      const named = COLUMNS.exec(plain.at(-1) ?? '')?.[1].split(' | '),
        head = named?.length === rows[0].length ? named : rows[0].every((x) => x.length < 40) ? rows.shift() : rows[0].map(() => ' ')
      if (head === named) plain.push(plain.pop().replace(COLUMNS, '').replace(' :', ':'))
      flush()
      out += `<div class="frame">${
        table(
          [head, head.map(() => '-'), ...rows].map((r) => `| ${r.join(' | ')} |`),
          0,
        ).html
      }</div>`
    }
    flush()
    return out
  }

// The gist of what a Worker said: its first paragraph and the list right after it, of each item the first sentence.
const REVIEWED =
    /^(?:\w+ )?(?:(?:re-)?review(?:ed)?|reading)(?: of)?(?: the)? (?:pull request|PR) #?\d+(?: at (?:commit |(?:its )?head ?)?(?:`?[0-9a-f]{7,40}`?)?)?(?:[:,]| and) *|^\w+ conversation [0-9a-f-]{36}$/i,
  ITEM = /^\s*(?:[-*]|\d+[.)])\s/,
  gist = (said = '') => {
    const [first, next = ''] = said
        .trim()
        .replace(REVIEWED, '')
        .split(/\n\s*\n/),
      lines = (ITEM.test(next) ? first + '\n' + next : first).split('\n')
    return cap1(
      lines
        .filter((x) => !/^\s{2,}/.test(x))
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
    for (const s of w.steps ?? []) {
      const a = judged(s)
      for (const c of a?.criteria || []) last.set(c.id, c)
      left = a?.criteriaLeft || left
    }
  const L = [...last.values()].sort((x, y) => unmet(y) - unmet(x)),
    needs = Object.assign({}, ...chain.map(({ w }) => w.asked?.needs)),
    key = 'crit ' + chain[0].id
  if (!L.length) return ''
  return fold(
    key,
    `Evidence <span class="d">${L.filter((c) => c.status === 'met').length} of ${L.length} met</span>`,
    L.map((c) =>
      fold(
        `${key} ${c.id}`,
        (own({ met: '', check: '<b class="d">Left to the Check</b> ' }, c.status) ?? `<b class="bad">${e(cap(c.status))}</b> `) +
          inline(anon(own(needs, c.id) ?? c.id)),
        proof(anon(c.evidence)),
        unmet(c),
      ),
    ).join('') + dim(left && `${left} more ${left === 1 ? 'criterion' : 'criteria'}`),
    L.some(unmet),
  )
}

const wasOff = (a) => a.unavailable && cap1(because('the Worker could not take it: ' + a.unavailable))
// Why a Work ended without its result, a sentence for each part: said at the step that failed, else below the steps.
const endedBy = (w) =>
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
    why =
      (broke && ((s.state === 'failed' && endedBy(w)) || cap1(because(s.reason || last?.reason || '')) || (last && wasOff(last)))) || '',
    [kind, came] = stepCame(s),
    said = (s.state === 'succeeded' && last?.said) || '',
    // A step of a Worker that ended well needs no word for it.
    says =
      kind || s.kind === 'check' || s.state !== 'succeeded'
        ? came.toLowerCase().replace(/^running since/, 'since')
        : s.tries > 1
          ? tries(s.tries)
          : '',
    name = single && w.repairs && s.id === 'implement' ? 'Repair' : stepName(s.id),
    began = s.state !== 'running' && L[0]?.startedAt,
    short0 = heard ? '' : gist(said),
    one = s.tries < 2 && (!last || s.state === 'running' || last.status === s.state),
    note = (t) => dim(t && !(one && t === short(why, 300)) && t),
    inside =
      (s.reason !== last?.reason ? note(s.reason && cap1(because(s.reason))) : '') +
      dim(s.earlier && s.earlier + ' earlier Attempts not shown.') +
      L.map((a, i) => {
        const lost = a.status === 'lost',
          its = cameOf(a.status, lost && a.endedAt ? 'lost, found at ' + till(a.endedAt) : word(a.status, s.kind === 'check'), a)
        return (
          (one ? '' : oneLine(`Try ${(s.earlier || 0) + i + 1}`, its, a.startedAt && moment(a.startedAt), figuresOf(s, [a], 0))) +
          note(wasOff(a)) +
          note(a.reason && cap1(because(a.reason)))
        )
      }).join('') +
      (said && (heard || said.trim().length > short0.length + 90) ? textHtml(said) : '')
  return `<li${kind && ` class="${kind}"`}>${oneLine(name, [kind, says], began && moment(began), figuresOf(s))}${why ? `<p class="bad">${inline(short(why, 300))}</p>` : ''}${short0 && textHtml(short0)}${inside && fold(`step ${w.id} ${s.id}`, heard ? 'Whole report' : 'More', inside)}</li>`
}

// The steps of a Work; where there are several, below its kind and the time and cost of all.
const stepRows = (w, x, heard) => {
  const L = w.steps.filter((s) => w.status === 'running' || s.state !== 'pending' || s.attempts.length),
    [time, cost] = sumOf([w]),
    single = L.length < 2
  return `${single ? '' : `<li class="all">${oneLine(x.kind, ['', ''], '', ['', '', time, '', '', '', cost])}</li>`}${L.map((s) => stepRow(w, s, heard && s.id === 'implement', single)).join('')}`
}

// The pull request of a Work and its comment there, as the last line of its steps.
const published = (w) => {
  const { url, comment } = w.published || {},
    links = [(url || w.pr) && out0(url, w.pr ? `PR ${e(w.pr)}` : 'pull request'), comment && out0(comment, 'comment')].filter(Boolean)
  return (
    (links.length ? `<li><div class="line"><span><b>Pull request</b> ${links.join(', ')}</span></div></li>` : '') +
    (w.notPublished ? `<li>${bad('Not published: ' + times(w.notPublished))}</li>` : '')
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
  x.adds = x.kind.toLowerCase() === x.workflow ? '' : x.workflow
  x.says = [own(ENDED, x.status) || x.status, x.admittedAt && 'began ' + till(x.admittedAt), x.took !== undefined && 'took ' + dur(x.took)]
    .filter(Boolean)
    .join(', ')
  return x
}

// Why the steps of a Work are not there, or what became of it: nothing where all is well.
const stateOf = (X, info, w, x) => {
  const again = X === P || X === W ? '' : `open ${X.work ? 'it' : 'the task'} again`,
    button = again ? '' : ' <button data-older="again">Read again</button>',
    ran = `Its steps were read while it ran${info.status === GONE || !again ? '' : `: ${again} to read its end`}.`
  // Without its steps there is no fold for the rest.
  const bare0 = dim([x.says, x.adds, info.id].filter(Boolean).join(', '))
  if (!w) {
    if (X.busy) return '<p class="d">Reading its steps…</p>'
    return bare0 + (X.failed ? '' : `<p class="d">Its steps were not read${again && ': ' + again}.${button}</p>`)
  }
  if (w.missing)
    return `${bare0}<p class="d">${e(cap1(OPS['work.show']))} need a newer release of System than this Host runs (${e(D.host.release)}).</p>`
  if (w.failed) return bare0 + bad(`Its steps could not be read: ${w.failed}.`)
  const told = w.steps.some((s) => s.state === 'failed'),
    runs = w.steps.some((s) => s.state === 'running')
  return `${w.reason && !told ? `<p class="${x.status === 'failed' ? 'bad' : 'd'}">${e(endedBy(w))}</p>` : ''}${x.stale ? `<p class="d">${ran}${button}</p>` : dim(!runs && w.waiting && 'Waiting for ' + because(w.waiting))}`
}

const about = (name, html) => (html ? `<section><h3 class="hh">${name}</h3><div>${html}</div></section>` : '')

// A change with its reviews and repairs, or another Work alone: why, what changed, how it went, and behind a press the evidence.
const chainHtml = (X, chain, plain) => {
  const first = chain[0],
    changed =
      first.x.workflow === 'development' &&
      first.w?.steps?.find((s) => s.id === 'implement' && s.state === 'succeeded')?.attempts.at(-1)?.said,
    read = chain.filter(({ w }) => w?.steps),
    links = published(read.map(({ w }) => w).findLast((w) => w.published || w.notPublished) ?? {})
  return `<div class="behind">${about('Why', first.w?.asked && textHtml(first.w.asked.goal.split(/\n\s*\n/)[0]))}${about('What changed', changed && textHtml(gist(changed)))}${about(
    'How it went',
    `<div class="went">${read.length ? `<div class="line heads"><span></span>${FIGURES.map((h) => `<span class="f">${h}</span>`).join('')}</div>` : ''}${chain
      .map(
        ({ info, w, x }) =>
          (w?.steps ? `<ol class="steps">${stepRows(w, x, !!changed && w === first.w)}</ol>` : '') + stateOf(X, info, w, x),
      )
      .join('')}${!plain && links ? `<ol class="steps">${links}</ol>` : ''}</div>`,
  )}${read.length ? `<section class="more"><h3 class="hh">Details</h3><div>${evidence(read)}${dim(chain.map(({ id }) => id).join(', '))}</div></section>` : ''}</div>`
}
