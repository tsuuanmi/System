// How many Questions of a Schedule rest, beside its cadence: first as the view has it, then as the list does.
const restSays = (c) => (c ? n(c, 'question') + ' resting. ' : '')

// The Questions of the Schedule whose dialog is open, in the order they are asked, and the resting ones.
const qrows = (L) =>
  box(
    L.map((x) => `<div class="li"><div>${x.title ? e(x.title) : `${e(x.file)}<br><span class="bad">${e(x.why)}</span>`}</div></div>`).join(
      '',
    ),
  )

const qmore = (c) => (c ? `<p class="d gap">${c} more not shown.</p>` : '')
const qlist = (q) =>
  q.failed
    ? `<p class="bad">The Questions are not shown: ${e(q.failed)}.</p>`
    : (q.questions.length ? qrows(q.questions) : none('No Question yet.')) +
      qmore(q.more) +
      (q.resting.length ? `<details><summary>Resting</summary>${qrows(q.resting)}${qmore(q.restingMore)}</details>` : '')

const questions = async (name, readAt) => {
  const mine = turn
  let got
  try {
    got = await within(LIMIT, async (signal) => {
      const a = await fetch('questions.json?schedule=' + encodeURIComponent(name), { cache: 'no-store', signal })
      if (!a.ok) throw Error('the dashboard answered ' + a.status)
      return a.json()
    })
  } catch (x) {
    got = { failed: x instanceof TypeError ? 'the dashboard did not answer' : x.message }
  }
  if (!here(mine)) return
  $('qlist').innerHTML = qlist(veil({ q: got, accounts: R.accounts }).q)
  if (!got.failed) $('srest').textContent = restSays(got.resting.length + (got.restingMore || 0))
  $('qread').textContent = got.failed || till(clock()) === readAt ? '' : `Read at ${till(clock())}.`
}
