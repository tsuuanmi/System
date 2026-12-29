// What became of a pull request that the page may approve: `sent` holds what the page knows of its own press until the view
// tells of a press or an end later than `known`.
const sent = new Map(),
  may = (x) => x.repository.toLowerCase() === D.approve?.repository.toLowerCase(),
  moves = (f) => f?.state === 'runs' || f?.state === 'waits',
  done = (f) => f?.state === 'merged' || f?.state === 'closed',
  facts = (n, v) => [v.approve?.presses?.filter((x) => x.number === n).at(-1), v.approve?.closed?.find((x) => x.number === n)],
  newest = (n, v) =>
    facts(n, v)
      .flatMap((x) => [x?.at, x?.ended])
      .filter(Boolean)
      .sort()
      .at(-1) || ''

// How the server tells of one that the operator took back.
const UNSENT = /^the approval was taken back$/

// One found closed that a later view lists is open again. A press that goes on stands before one of this page that did not go well.
const fate = (n) => {
    const [p, x] = facts(n, D),
      own = veiled(sent.get(n)),
      shut = x && (x.merged || D.began <= x.at || !D.pulls.some((y) => y.number === n && may(y))) && x,
      f =
        own && (moves(own) || !moves(p))
          ? own
          : moves(p) || !shut
            ? p && { ...p, at: p.ended }
            : { state: shut.merged ? 'merged' : 'closed', at: shut.at }
    return f?.state === 'not-merged' && UNSENT.test(f.reason) ? { ...f, state: 'not-sent' } : f
  },
  fateAt = (x) => (may(x) ? fate(x.number) : undefined)

const FATE = {
    runs: 'Merging…',
    merged: 'Merged',
    closed: 'Closed',
    'not-merged': 'Not merged',
    'not-sent': 'Not sent',
    'not-known': 'Not known',
  },
  fateSays = (f) =>
    f.state !== 'waits'
      ? FATE[f.state]
      : f.waits === 'gate'
        ? 'Waiting'
        : f.waits === 'again'
          ? 'Trying again'
          : `Waiting for ${f.waits === 'dev' ? 'dev' : 'PR ' + f.waits}`,
  wrong = (f) => !moves(f) && !done(f),
  // Why, for one that did not go well, and what one waits for that its state does not name.
  fateWhy = (f) => {
    const L = f.waits === 'gate' ? causes(still(f.reasons)) : []
    return L.length
      ? L[0] + (L[1] ? ` and ${L.length - 1} more` : '')
      : !wrong(f) && f.waits !== 'again'
        ? ''
        : f.state === 'not-known'
          ? 'Look at the pull request on GitHub'
          : cap1(times(bare(f.reason || 'no reason was given')))
  }

// Whether a press goes on or ended after the view began, and whether one can change what the page shows.
const goes = () => [...sent.values()].some(moves) || D.approve?.presses?.some((p) => moves(p) || D.began < p.ended),
  watches = () => [...(D.pulls || []), ...(D.asked || []).flatMap((a) => a.linked || [])].some(may)

// "Review", on a pull request that the page may approve; in a list, what became of a press stands in its place.
const review = (x, at, says = 'Review', main = '') => {
  if (!may(x)) return ''
  const f = at === 'h' && fate(x.number),
    word = f && fateSays(f)
  return ` <button${main} id="review-${at}-${x.number}" data-review="${x.number}" aria-label="${word ? word + ', review' : 'Review'} PR ${x.number}">${word || says}</button>`
}

// The pull requests that a question names, with what became of each; one that is not open only where that is known.
const fates = (a) => [...(a.linked || []), ...(a.gone || []).filter(fateAt)].map((x) => [x.number, fateAt(x), x]),
  // A question is settled when one was merged or closed and no other may be open, nor an issue named as #7. It leaves with a view begun after that.
  settled = (a) =>
    !a.unsure &&
    fates(a).some(([, f]) => done(f)) &&
    ![...(a.linked || []), ...(a.gone || []).filter((x) => x.alone)].some((x) => !done(fateAt(x))),
  leaves = (a) => settled(a) && fates(a).every(([, f]) => !done(f) || D.began >= f.at)

// Its row: what goes on, else what went wrong, else how many are over.
const rowFate = (a) => {
  const L = fates(a),
    [c, f] = L.find(([, f]) => moves(f)) || L.find(([, f]) => f && wrong(f)) || [],
    shut = L.filter(([, f]) => done(f)),
    k = shut.length,
    m = shut.filter(([, f]) => f.state === 'merged').length
  if (f) {
    const why = fateWhy(f)
    return { says: fateSays(f), bad: wrong(f), why: L[1] ? 'PR ' + c + (why && ': ' + why) : why }
  }
  if (k) {
    const word = m ? 'merged' : 'closed'
    return {
      says:
        m && m < k
          ? `${m} merged, ${k - m} closed${k < L.length ? ` of ${L.length}` : ''}`
          : k < L.length
            ? `${k} of ${L.length} ${word}`
            : cap1(word),
    }
  }
}
