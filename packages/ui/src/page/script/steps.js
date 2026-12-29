// The open task: its Project and ID, the rows its dialog shows, what was asked for, and the Works that were read.
let T
const KIND = {
    development: 'Change',
    review: 'Review',
    'diff-review': 'Reading of the diff',
    research: 'Research',
    brainstorm: 'Proposals',
    investigate: 'Investigation',
    attest: 'Check of a report',
    sort: 'Sorting of results',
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
    sort: 'Sorting',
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

const attempt = (a, k, nth, check) => {
  const ended = !['running', 'not confirmed stopped'].includes(a.status),
    by = !check && !a.program,
    how = check && a.status === 'succeeded' ? 'passed' : a.status
  const lines = [
    cap1(
      [
        nth,
        a.startedAt && 'began ' + till(a.startedAt),
        a.status !== 'lost' && dur(a.ms),
        a.status === 'lost' && a.endedAt ? 'lost, found at ' + till(a.endedAt) : how,
      ]
        .filter(Boolean)
        .join(', '),
    ),
    [a.program && 'Host', a.worker && called(a.worker), a.model || (by && 'model not recorded' + (ended ? '' : ' yet'))]
      .filter(Boolean)
      .join(', '),
    [
      a.inputTokens !== undefined && count(a.inputTokens) + ' tokens in',
      a.cacheReadTokens !== undefined &&
        count(a.cacheReadTokens) + (a.inputTokens === undefined ? ' tokens' : ' of them') + ' from the cache',
      a.outputTokens !== undefined && count(a.outputTokens) + ' tokens out',
      a.costUsd !== undefined ? usd(a.costUsd) : by && ended && 'cost not recorded',
    ]
      .filter(Boolean)
      .join(', '),
  ]
  return `<li>${lines.filter(Boolean).map(e).join('<br>')}${dim(a.unavailable && 'The Worker could not take it: ' + times(a.unavailable))}${dim(a.reason && because(a.reason))}${a.criteria?.length ? `<ul>${a.criteria.map((c) => `<li><b class="${c.status === 'met' || c.status === 'check' ? '' : 'bad'}">${c.status === 'check' ? 'Left to the Check' : e(cap(c.status))}</b> ${e(c.id)}${fold(`${k} ${c.id}`, 'Evidence', `<div class="note">${e(anon(c.evidence))}</div>`)}</li>`).join('')}</ul>` : ''}${dim(a.criteriaLeft && `${a.criteriaLeft} more ${a.criteriaLeft === 1 ? 'criterion' : 'criteria'}`)}</li>`
}

// What stands of a step while it is closed. A figure that only some of its tries have says how many lack it.
const some = (v, c, says, what) => v !== undefined && says(v) + (c ? `, ${tries(c)} without a ${what}` : '')
const stepLine = (s) => {
  const L = s.attempts,
    last = L.at(-1),
    check = s.kind === 'check',
    each = (f) => [...new Set(L.map(f).filter(Boolean))].join(', '),
    state =
      s.state === 'succeeded'
        ? check && 'passed'
        : s.state === 'pending'
          ? L.length
            ? 'not finished'
            : 'not begun'
          : s.state !== 'running'
            ? s.state
            : last?.status === 'not confirmed stopped'
              ? last.status
              : 'running' + (last?.startedAt ? ' since ' + till(last.startedAt) : '')
  return (
    dots([
      ...(check ? [] : L.some((a) => a.program) ? ['Host'] : [each((a) => model(a.model)), each((a) => a.worker && title(a.worker))]),
      s.tries > 1 && tries(s.tries),
      state,
      some(s.ms, s.untimed, dur, 'time'),
      some(s.costUsd, s.uncosted, usd, 'cost'),
    ]) || s.state
  )
}

const stepWhy = (s) => {
  const last = s.attempts.at(-1)
  return s.state === 'failed' || (s.state === 'pending' && last)
    ? s.reason || last?.reason || (last?.unavailable && 'the Worker could not take it: ' + last.unavailable)
    : ''
}

const steps = (w) =>
  `<ol class="steps">${w.steps
    .map((s) => {
      const why = stepWhy(s)
      return `<li>${fold(`step ${w.id} ${s.id}`, `<b>${e(stepName(s.id))}</b><span class="d">${e(stepLine(s))}</span>${why ? `<span class="bad">${e(short(because(why)))}</span>` : ''}`, `${dim(s.reason && because(s.reason))}${dim(s.earlier && s.earlier + ' earlier Attempts not shown.')}${s.attempts.length ? `<ul>${s.attempts.map((a, i) => attempt(a, `crit ${w.id} ${s.id} ${i}`, s.tries > 1 && `try ${(s.earlier || 0) + i + 1}`, s.kind === 'check')).join('')}</ul>` : '<p class="d">No Attempt.</p>'}`)}</li>`
    })
    .join('')}</ol>`

// The time and cost of all steps, once one has ended, and what they lack: whole steps, and tries of a step that has the figure.
const totalOf = (w) => {
  const lacks = (v, c, what) => {
      const L = w.steps.filter((s) => s[c]),
        whole = L.filter((s) => s[v] === undefined).length,
        part = L.reduce((k, s) => k + (s[v] === undefined ? 0 : s[c]), 0),
        says = [whole && n(whole, 'step'), part && tries(part)].filter(Boolean).join(' and ')
      return says && `, ${says} without a ${what}`
    },
    says = (v, c, put, what) => (w.total[v] === undefined ? `no ${what} was recorded` : put(w.total[v]) + lacks(v, c, what))
  return w.total && w.steps.some((s) => s.ms !== undefined || s.untimed || s.uncosted)
    ? `<p><b>All steps:</b> ${e(dots([says('ms', 'untimed', dur, 'time'), says('costUsd', 'uncosted', usd, 'cost')]))}</p>`
    : ''
}

const published = (w) => {
  const p = w.published
  return (
    (p
      ? `<p>Published: ${[p.url && out0(p.url, p.number ? `PR ${e(p.number)}` : 'pull request'), p.comment && out0(p.comment, 'comment')].filter(Boolean).join(', ')}</p>`
      : '') + bad(w.notPublished && 'Not published: ' + times(w.notPublished))
  )
}

// A row of a Work: what the list says of it, and what was read of it once that is there.
const workRow = (info, w, under, t) => {
  const k = `work ${info.id}`,
    read = w && !w.failed ? w : {},
    x = { ...info, admittedAt: info.at, ...read },
    kind = x.reviews ? own(KIND, x.workflow) || 'Review' : x.repairs ? 'Repair' : own(KIND, x.workflow) || cap(x.workflow)
  // The list is read again and a Work of the dialog once: an end that the list tells is the newer state.
  if (info.status !== 'running') x.status = info.status
  const stale = read.status === 'running' && x.status !== 'running'
  const head = `<b>${e(kind)}</b>${kind.toLowerCase() === x.workflow ? '' : ` <span class="d">${e(x.workflow)}</span>`}${x.pr ? ` <span class="tag">PR ${e(x.pr)}</span>` : ''} ${e(bare(x.title))}<br><span class="d">${e([own(ENDED, x.status) || x.status, x.admittedAt && 'began ' + till(x.admittedAt), x.took !== undefined && 'took ' + dur(x.took)].filter(Boolean).join(', '))}</span>`
  const body = !w
    ? t.busy
      ? '<p class="d">Reading its steps…</p>'
      : t.failed
        ? ''
        : `<p class="d">Its steps were not read: open ${t.work ? 'it' : 'the task'} again.</p>`
    : w.missing
      ? `<p class="d">${e(cap1(OPS['work.show']))} need a newer release of System than this Host runs (${e(D.host.release)}).</p>`
      : w.failed
        ? bad(`Its steps could not be read: ${w.failed}.`)
        : `${dim(w.id)}${w.reason ? `<p class="${x.status === 'failed' ? 'bad' : 'd'}">${e(because(w.reason))}</p>` : ''}${dim(stale && `Its steps were read while it ran${info.status === GONE ? '' : `: open ${T.work ? 'it' : 'the task'} again to read its end`}.`)}${dim(!stale && w.waiting && 'Waiting for ' + because(w.waiting))}${totalOf(w)}${steps(w)}${published(w)}`
  return `<details class="work${under ? ' under' : ''}" data-note="${e(k)}"${S.open[k] ? ' open' : ''}><summary>${head}</summary>${body}</details>`
}
