// What an approval waits for, where that is no other merge.
const UNTIL = { dev: 'a dev whose check succeeds', gate: 'what is still missing', again: 'the next try' }
const ended = (m) => m && m.merged !== undefined,
  going = (s) => s.reading || (s.merge && !ended(s.merge))

const toPull = (u, n) => (link(u) ? `<a href="${e(u)}">PR #${n}</a>` : `PR #${n}`)

// `above`: the reasons stand with the read, above.
const outcome = (m, n, above) => {
  const said = m.reason ? ' ' + e(m.reason) : ''
  if (m.merged === 'unknown')
    return `<p class="bad">The outcome is not known. Look at ${toPull(m.url, n)} before you do anything else.${m.reason ? ' The command said: ' + e(m.reason) : ''}</p>`
  const comment = m.recorded ? '<p>The pull request holds the comment that records your approval.</p>' : ''
  // What was not shown stands above, with the button, as long as the read is kept, and else here.
  if (m.unshown)
    return `<p class="bad">Not merged: what is yours to decide has changed.${above ? ' Read it above.' : ''}</p>${comment}${above ? '' : sides(m.reasons, m.answer, n, m.url)}`
  if (!m.merged)
    return `<p class="bad">${UNSENT.test(m.reason) ? `Not sent. ${e(cap1(m.reason))}.` : 'Not merged.' + said}</p>${comment}${sides(m.reasons || [], m.answer, n, m.url)}`
  if (!m.ok)
    return `<p class="bad">The pull request is merged. Look at ${toPull(m.url, n)} on GitHub, where the comment that records your approval ${m.recorded ? 'is' : 'may be missing'}.${m.reason ? ' The command said: ' + e(m.reason) : ''}</p>`
  return `<p class="wrap">Merged into dev.${said}</p>`
}

const sheet = (n, s, note, lost, unsure, off, sends) => {
  const r = s.read,
    m = s.merge,
    before = unsure || (m && !m.unshown),
    again = sends ? `<p class="d gap">${SENDING}</p>` : unsure ? '' : '<p class="gap"><button data-reread="1">Read again</button></p>'
  let h = note ? `<p class="bad" role="alert">${note}</p>` : ''
  if (off)
    return `<p class="bad">The dashboard cannot approve now.</p>${lost ? `<p class="bad">The outcome of the merge is not known. Look at ${toPull(lost, n)}.</p>` : ''}`
  if (lost)
    return `${h}<p class="bad">The dashboard no longer knows of this merge. The outcome is not known. Look at ${toPull(lost, n)}.</p>${again}`
  if (r?.failed) h += `<p class="bad">The pull request could not be read: ${e(r.failed)}</p>`
  else if (r) {
    const at = link(r.url).replace(/\/pull\/\d+$/, '/commit/'),
      commit = (c, end = '') => {
        const short = `<code>${e(c.slice(0, 12))}</code>`
        return `<span class="keep">commit ${at && at !== r.url ? `<a href="${e(at + c)}">${short}</a>` : short}${end}</span>`
      },
      c = r.closed,
      shut = !c && r.reasons.some((x) => CLOSED.test(x)),
      said = (verdict, why) => `<p><b>${verdict}</b></p><p id="why">${why}</p>`
    h += `<p class="wrap">${e(r.title)}</p><p class="d">${toPull(r.url, n)}, ${commit(r.head)}</p>`
    // Of one that is no longer open, nothing of what a merge needs is said.
    if (c)
      h += said(
        c.merged ? 'Merged' : 'Closed',
        !c.merged
          ? 'It was closed without a merge, so there is nothing to merge.'
          : `It is merged into ${e(c.into)}${c.into === 'dev' ? '' : ', not dev'}${c.commit ? `, as ${commit(c.commit, '.')}` : '.'}`,
      )
    // A press may have changed what the read before it says: only what a refusal gives anew is said again.
    else if (!before) {
      h += shut
        ? said('Closed', 'It is no longer open, so there is nothing to merge.')
        : said(ANSWER[r.answer], sentence(r)) + sides(r.reasons, r.answer, n, r.url)
      if (!shut && !sends && r.answer !== 'not-yet')
        h += `<p>Approve and merge merges this commit into dev.</p><p class="gap act"><button data-merge="${e(r.head)}">Approve and merge</button></p>`
    }
  }
  // The lines of the end of a merge stand for those of the read before it. After a second press whose answer is not known, the
  // refusal of the first is over.
  const kept = r && !r.failed && !r.closed,
    given =
      m?.reasons?.length && !(m.unshown && kept)
        ? lines(m.reasons, `lines ${n}`)
        : kept
          ? lines(r.reasons, `lines ${n}`, before ? ' before the press' : '')
          : ''
  if (s.reading) return h + '<p class="d">Reading the pull request. This takes from seconds to minutes; closing this does not stop it.</p>'
  if (m && !ended(m)) {
    const w = m.waits
    return (
      h +
      `<p>${w ? `Waiting for ${own(UNTIL, w) || 'the merge of PR ' + e(w)}, then m` : 'M'}erging into dev the <span class="keep">commit <code>${e(m.head.slice(0, 12))}</code>.</span> ${w ? 'The approval holds until then.' : 'This can take over ten minutes.'} Closing this stops nothing.</p>${w === 'gate' ? sides(still(m.reasons), 'not-yet', n, m.url) : dim(m.reason && cap1(m.reason))}${sends ? again : w ? `<p class="gap"><button data-takeback="${e(m.head)}">Take the approval back</button></p>` : ''}` +
      given
    )
  }
  if (m && !(m.unshown && unsure))
    h += `<p class="d">The ${UNSENT.test(m.reason) ? 'approval' : 'merge'} of <span class="keep">commit <code>${e(m.head.slice(0, 12))}</code></span> ended at ${till(m.ended)}.</p><div id="end">${outcome(m, n, kept)}${m.unkept ? `<p class="bad">${e(m.unkept)}</p>` : ''}</div>`
  return h + (!r && !m && !note ? '<p class="d">No read of this pull request is kept.</p>' : '') + given + again
}

// Whether a press to merge has no answer yet, also one of a dialog that was closed since.
const unanswered = (n) => {
  const x = sent.get(n)
  return x?.state === 'runs' && !x.taken
}

const paintPull = (note = shownPull.no) => {
  const box = $('appr'),
    P = shownPull,
    h = sheet(P.number, veil(P.state), note, P.lost, P.unsure, P.off, P.sends || unanswered(P.number))
  if (P.painted === h) return
  P.painted = h
  const inside = box.contains?.(document.activeElement),
    f = inside && document.activeElement?.tagName === 'SUMMARY' && key(document.activeElement)
  box.innerHTML = h
  if (inside) ((f && box.querySelector(f)) || $('dh')).focus()
}

const here = (mine) => mine === turn && $('dlg').open
const later = (mine, opened) => setTimeout(() => here(mine) && follow(mine, opened), 3000)

// A new state of the pull request shown: an end of a merge asks for the view, a read that found it closed reads System, and
// a merge that is gone is not known.
const take = (s, mine) => {
  const P = shownPull,
    was = P.state.merge,
    url = was && !ended(was) ? was.url : P.sent
  if (s.merge) {
    P.sent = P.lost = undefined
    if (ended(s.merge) && !ended(was)) load(false, true)
  } else if (url && ((was && !ended(was)) || (!s.read && !s.reading))) {
    P.lost = url
    P.sent = undefined
    load(false, true)
  }
  if (s.read?.closed && !P.state.read && !(D.began >= facts(P.number, D)[1]?.at)) load(true)
  P.unsure = false
  P.state = s
  paintPull()
  if (going(s)) {
    P.no = undefined
    later(mine)
  }
}

// A server that was started without the button refuses in plain text: nothing more is asked of it.
const NO = [403, 404, 405],
  cannot = () => {
    const P = shownPull,
      m = P.state.merge
    P.lost = m && !ended(m) ? m.url : P.sent
    P.off = true
    paintPull()
    load(false, true)
  }

const get = async (n) => {
  try {
    return await within(LIMIT, async (signal) => {
      const a = await fetch('approve?number=' + n, { cache: 'no-store', signal })
      return a.ok ? await a.json() : NO.includes(a.status) ? { off: true } : null
    })
  } catch {
    return null
  }
}

const post = async (body) => {
  try {
    const { ok, status, got } = await post0('approve', { token: R.approve?.token, ...body }),
      said = got ?? {}
    if (ok) return { state: said }
    if (NO.includes(status) && !said.refused) return { off: true }
    if (status === 403) load()
    return { refused: said.refused }
  } catch {
    return {}
  }
}

const silent = (mine, opened, note = 'The dashboard could not be asked; asking again.') => {
  paintPull(`${shownPull.no ?? ''} ${note}`)
  later(mine, opened)
}

const follow = async (mine, opened) => {
  const n = shownPull.number,
    s = await get(n)
  if (!here(mine)) return
  if (!s) return silent(mine, opened)
  if (s.off) return cannot()
  if (opened && !s.reading && !s.read && (!s.merge || s.merge.old)) return ask({ do: 'read', number: n }, mine)
  take(s, mine)
}

const ask = async (body, mine) => {
  const n = body.number,
    x = body.do === 'merge' && { state: 'runs', known: newest(n, R) }
  if (x) {
    sent.set(n, x)
    draw()
  }
  const P = shownPull
  P.sends = true
  P.no = undefined
  if (P.state.read || P.state.merge || P.lost) paintPull()
  const said = await post(body)
  P.sends = false
  if (x && sent.get(n) === x) {
    const no = said.refused || (said.off && 'the dashboard cannot approve now')
    if (said.state) x.taken = true
    else Object.assign(x, { state: no ? 'not-sent' : 'not-known', reason: no })
    draw()
    if (!said.refused) load(false, true)
  }
  // A dialog of the same pull request that was opened meanwhile is told it in place of the one that was closed.
  if (!here(mine)) {
    if (!$('dlg').open || !$('appr') || shownPull.number !== n) return
    mine = ++turn
    shownPull.sent ??= P.sent
  }
  if (said.state) return take(said.state, mine)
  // This press started nothing.
  const back = body.do === 'take-back'
  if (said.off) {
    shownPull.sent = undefined
    return cannot()
  }
  shownPull.unsure = true
  if (!said.refused)
    return silent(
      mine,
      false,
      `Whether ${back ? 'it was taken back' : 'anything was started'} is not known. Asking the dashboard for the state.`,
    )
  // The reason stands until the state was read; then the button is back.
  shownPull.sent = undefined
  paintPull((shownPull.no = `${back ? 'Not taken back' : 'Nothing was started'}: ${e(said.refused)}.`))
  return follow(mine)
}

const old = () => !D?.at || clock() - new Date(D.at) >= 3e5
