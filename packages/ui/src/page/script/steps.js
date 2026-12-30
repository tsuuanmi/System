// What the dialog shows, what stands beside the list of Tasks, and the Work chosen on Home: a task by its Project and ID, or a Work;
// how many of its Works are shown, how many were asked for, and those that were read. Another page leaves the last two as they are.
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

// A line of an opened Work: a name, what came of it and the facts at its right.
const oneLine = (name, [kind, says], ...facts) =>
  `<b>${e(name)}</b><span class="st${kind && ' ' + kind}">${e(says)}</span>${facts.map((f) => (f ? `<span class="f">${e(f)}</span>` : '')).join('')}`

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

// The criteria of a try, one line each: those that are not met first, open, and each opens to its evidence.
const criteria = (a, k) =>
  [...(a.criteria || [])]
    .sort((x, y) => unmet(y) - unmet(x))
    .map((c) => {
      const says = own({ met: '', check: '<b class="d">Left to the Check</b> ' }, c.status) ?? `<b class="bad">${e(cap(c.status))}</b> `
      return fold(`${k} ${c.id}`, says + e(c.id), `<div class="note">${e(anon(c.evidence))}</div>`, unmet(c))
    })
    .join('') + dim(a.criteriaLeft && `${a.criteriaLeft} more ${a.criteriaLeft === 1 ? 'criterion' : 'criteria'}`)

const wasOff = (a) => a.unavailable && cap1(because('the Worker could not take it: ' + a.unavailable))
// A step in its line. It opens to what that does not say, below a line for each try where one is not enough to tell it.
const stepRow = (w, s) => {
  const L = s.attempts,
    last = L.at(-1),
    broke = s.state === 'failed' || (s.state === 'pending' && last),
    why = (broke && (cap1(because(s.reason || last?.reason || '')) || (last && wasOff(last)))) || '',
    took = dur(s.ms) + (s.ms !== undefined && s.untimed ? `, ${tries(s.untimed)} without a time` : ''),
    head = `${oneLine(stepName(s.id), stepCame(s), took)}${why ? `<span class="bad">${e(short(why))}</span>` : ''}`,
    one = s.tries < 2 && (!last || s.state === 'running' || last.status === s.state),
    said = (t) => dim(t && !(one && t === short(why)) && t),
    inside =
      (s.reason !== last?.reason ? said(s.reason && cap1(because(s.reason))) : '') +
      dim(s.earlier && s.earlier + ' earlier Attempts not shown.') +
      L.map((a, i) => {
        const nth = (s.earlier || 0) + i,
          lost = a.status === 'lost',
          came = cameOf(a.status, lost && a.endedAt ? 'lost, found at ' + till(a.endedAt) : word(a.status, s.kind === 'check'), a),
          its = oneLine(`Try ${nth + 1}`, came, a.startedAt && 'began ' + till(a.startedAt), !lost && dur(a.ms))
        const reasons = said(wasOff(a)) + said(a.reason && cap1(because(a.reason)))
        return (one ? '' : `<div class="line">${its}</div>`) + reasons + criteria(a, `crit ${w.id} ${s.id} ${nth}`)
      }).join('')
  return `<li>${inside ? fold(`step ${w.id} ${s.id}`, head, inside, judged(s)?.criteria.some(unmet)) : `<div class="line">${head}</div>`}</li>`
}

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

// The pull request of a Work and its comment there, as the last line of its steps.
const published = (w) => {
  const { url, comment } = w.published || {},
    links = [(url || w.pr) && out0(url, w.pr ? `PR ${e(w.pr)}` : 'pull request'), comment && out0(comment, 'comment')].filter(Boolean)
  return (
    (links.length ? `<li><div class="line"><b>Pull request</b><span>${links.join(', ')}</span></div></li>` : '') +
    (w.notPublished ? `<li>${bad('Not published: ' + times(w.notPublished))}</li>` : '')
  )
}

// What a Work took, with a row for each try. A figure of a Worker that ended and was not recorded says so.
const figures = (w, x) => {
  const NONE = 'not recorded',
    heads = ['Step', 'Model', 'Account', 'Time', 'Tokens in', 'Cached', 'Tokens out', 'Cost'].map((h) => `<th>${h}</th>`).join(''),
    rows = w.steps.flatMap((s) =>
      s.attempts.map((a, i) => {
        const host = s.kind === 'check' || a.program,
          ended = !['running', 'not confirmed stopped'].includes(a.status),
          figure = (v, says) => (v !== undefined ? says(v) : host || !ended ? '' : NONE)
        return [
          stepName(s.id) + (s.tries > 1 ? `, try ${(s.earlier || 0) + i + 1}` : ''),
          model(a.model) || (host ? '' : NONE + (ended ? '' : ' yet')),
          !host ? a.worker && title(a.worker) : 'Host' + (a.program ? ', ' + called(a.worker) : ''),
          [a.ms !== undefined ? dur(a.ms) : ended && NONE, a.startedAt && 'from ' + till(a.startedAt)].filter(Boolean).join(' '),
          ...[a.inputTokens, a.cacheReadTokens, a.outputTokens].map((v) => figure(v, count)),
          figure(a.costUsd, usd),
        ]
      }),
    )
  const table = `<div class="frame" id="frame-${e(w.id)}" role="region" aria-label="Tries" tabindex="0"><table><thead><tr>${heads}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${e(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`,
    prices = w.total?.costUsd !== undefined && 'Costs are at API prices, not what is paid.',
    head = dim([x.says, x.adds].filter(Boolean).join(', ')) + dim(w.id) + totalOf(w)
  lanes.push('frame-' + w.id)
  return fold(`figures ${w.id}`, 'Models, time and cost', head + (rows.length ? table : '') + dim(prices))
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
  // Without its steps there is no fold for the rest.
  const bare0 = dim([x.says, x.adds, info.id].filter(Boolean).join(', '))
  if (!w) {
    if (X.busy) return '<p class="d">Reading its steps…</p>'
    return bare0 + (X.failed ? '' : `<p class="d">Its steps were not read${again && ': ' + again}.${button}</p>`)
  }
  if (w.missing)
    return `${bare0}<p class="d">${e(cap1(OPS['work.show']))} need a newer release of System than this Host runs (${e(D.host.release)}).</p>`
  if (w.failed) return bare0 + bad(`Its steps could not be read: ${w.failed}.`)
  return `${w.reason ? `<p class="${x.status === 'failed' ? 'bad' : 'd'}">${e(because(w.reason))}</p>` : ''}${x.stale ? `<p class="d">${ran}${button}</p>` : dim(w.waiting && 'Waiting for ' + because(w.waiting))}<ol class="steps">${w.steps.map((s) => stepRow(w, s)).join('')}${published(w)}</ol>${figures(w, x)}`
}

// A Work: a ring, its kind, how long it took and how long ago it began. Only one that runs or failed has a colour.
const workRow = (X, info, w, said, only) => {
  const x = known(info, w),
    state = { running: 'runs', failed: 'failed' }[x.status],
    word = state || (x.status !== 'succeeded' && (own(ENDED, x.status) || x.status || '').toLowerCase())
  return `<details class="work step${state ? ' ' + state : ''}" data-note="work ${e(info.id)}"${(S.open['work ' + info.id] ??= only || undefined) ? ' open' : ''}><summary><i class="k"></i><span class="n">${e(x.kind)}</span>${word ? mark([state || '', word]) : ''}${x.took === undefined ? '' : `<span class="f">${dur(x.took)}</span>`}<span class="f">${x.admittedAt ? ago(x.admittedAt) + ' ago' : ''}</span></summary><div class="held">${x.title && wholeName(x.title) !== wholeName(said) ? dim(bare(x.title)) : ''}${workBody(X, info, w, x)}</div></details>`
}
