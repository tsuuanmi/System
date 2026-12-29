// What the dialog shows, what stands beside the list of Tasks, and the Work chosen on Home: a task by its Project and ID, or a Work;
// how many of its Works are shown, how many were asked for, and those that were read. Another page leaves the last two as they are.
let T, P, W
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

// All that was read of a Work of `X`, the open dialog or the task beside the list, or why it was not. A dialog is opened again for
// what is newer; beside the list a button reads it.
const workBody = (X, info, w, x) => {
  const again = X === P || X === W ? '' : `open ${X.work ? 'it' : 'the task'} again`,
    button = again ? '' : ' <button data-older="again">Read again</button>',
    ran = `Its steps were read while it ran${info.status === GONE || !again ? '' : `: ${again} to read its end`}.`
  if (!w) {
    if (X.busy) return '<p class="d">Reading its steps…</p>'
    return X.failed ? '' : `<p class="d">Its steps were not read${again && ': ' + again}.${button}</p>`
  }
  if (w.missing)
    return `<p class="d">${e(cap1(OPS['work.show']))} need a newer release of System than this Host runs (${e(D.host.release)}).</p>`
  if (w.failed) return bad(`Its steps could not be read: ${w.failed}.`)
  return `${dim(w.id)}${w.reason ? `<p class="${x.status === 'failed' ? 'bad' : 'd'}">${e(because(w.reason))}</p>` : ''}${x.stale ? `<p class="d">${ran}${button}</p>` : dim(w.waiting && 'Waiting for ' + because(w.waiting))}${X.work || w.total?.costUsd === undefined ? '' : PRICES}${totalOf(w)}${steps(w)}${published(w)}`
}
const PRICES = '<p class="d">Costs are at API prices, not what is paid.</p>'

const workFold = (info, kind, head, body) => {
  const k = `work ${info.id}`
  return `<details class="work${kind}" data-note="${e(k)}"${S.open[k] ? ' open' : ''}><summary>${head}</summary>${body}</details>`
}

// A row of a Work in the dialog of one, with its title where the heading `said` another.
const workRow = (X, info, w, said) => {
  const x = known(info, w)
  return workFold(
    info,
    '',
    `<b>${e(x.kind)}</b>${x.adds ? ` <span class="d">${e(x.adds)}</span>` : ''}${x.pr ? ` <span class="tag">PR ${e(x.pr)}</span>` : ''}${x.title === said ? '' : ' ' + e(bare(x.title))}<br><span class="d">${e(x.says)}</span>`,
    workBody(X, info, w, x),
  )
}

// A Work as a step of its task: a ring, its kind, how long it took and how long ago it began. Only one that runs or failed has a
// colour, and its word.
const workStep = (X, info, w) => {
  const x = known(info, w),
    state = { running: 'runs', failed: 'failed' }[x.status]
  return workFold(
    info,
    ' step' + (state ? ' ' + state : ''),
    `<i class="k"></i><span class="n">${e(x.kind)}</span>${state ? mark([state, state]) : ''}${x.took === undefined ? '' : `<span class="f">${dur(x.took)}</span>`}<span class="f">${x.admittedAt ? ago(x.admittedAt) + ' ago' : ''}</span>`,
    `<div class="held">${x.title ? `<p>${e(bare(x.title))}</p>` : ''}${dim([x.says, x.adds, x.pr && 'PR ' + x.pr].filter(Boolean).join(', '))}${workBody(X, info, w, x)}</div>`,
  )
}
