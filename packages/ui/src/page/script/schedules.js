const trouble = (s) =>
  [s.reason, s.troubles[0] || (s.last === 'failed' && 'The last question failed')].filter(Boolean).map(told).join(' · ')

// The Schedules of the Host and of its settings, of which the settings name the Project.
// What the state file tells of the next time goes with the order of the Questions, and may be newer than what the Host said.
// While the Host does not tell its Schedules no next time is known.
const plans = () => {
  const f = D.settings
  if (!f) return D.schedules
  const by = new Map(f.entries.map((x) => [x.name, x])),
    turns = new Map((f.turns || []).map((x) => [x.name, x])),
    seen = new Set(D.schedules.map((s) => s.name))
  return [
    ...D.schedules.map((s) => {
      const x = by.get(s.name)
      return { ...s, entry: x, project: x?.project ?? s.project }
    }),
    ...f.entries.filter((x) => !seen.has(x.name)).map((x) => ({ name: x.name, project: x.project, entry: x, unread: true, troubles: [] })),
  ].map((s) => {
    const turn = turns.get(s.name),
      paused = s.entry ? s.entry.paused : s.paused
    // What went wrong before a pause is no trouble of one that is paused.
    const quiet = paused && { reason: undefined, troubles: [], last: s.last === 'failed' ? undefined : s.last }
    return { ...s, ...quiet, turn, paused, nextAt: paused || D.schedulesUnknown ? undefined : (turn?.nextAt ?? s.nextAt) }
  })
}

// When a Schedule asks next, as far as it is still to come.
const ahead = (s) => s.nextAt && new Date(s.nextAt) >= clock(),
  nextSays = (s) =>
    s.paused
      ? 'Paused'
      : s.unread && !D.schedulesUnknown
        ? 'Not read by the Host yet'
        : s.nextAt
          ? (ahead(s) ? 'Next at ' : 'Was due at ') + till(s.nextAt)
          : 'Next time not known'
