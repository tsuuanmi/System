// The Projects: each a dot in one colour, the same on every page, and in the head of the page a button that shows it alone.

// Every Project that a page may show, by name. The colours are given in this order, and begin again after the eighth.
const projectNames = () => {
  const things = [
    ...D.tasks,
    ...D.asked,
    ...D.running,
    ...D.results,
    ...plans(),
    ...(D.learning?.topics || []),
    ...studied().directions,
    ...studied().outlines,
    ...(D.feedback?.starting || []),
    ...refusedGoals(),
    ...(D.operations?.products || []),
  ]
  return [...new Set([...D.projects, ...things.map((x) => x.project)])].filter(Boolean).sort(order)
}

// Those of the view that is drawn.
let projectsNow = []
const chosen = () => (projectsNow.includes(S.project) ? S.project : ''),
  // Whether a thing is shown: with a Project chosen, only what is of it.
  mine = (x) => !chosen() || x.project === chosen()

const colour = (p) => 'p' + ((projectsNow.indexOf(p) % 8) + 1),
  // The dot of a row; and in a line of words the dot with the name.
  dot = (p) => (projectsNow.includes(p) ? `<i class="dot ${colour(p)}" role="img" aria-label="${e(p)}" title="${e(p)}"></i>` : ''),
  // That of a row, whose room stays where there is no Project, so that names stand in line.
  rowDot = (p) => dot(p) || '<i class="dot"></i>',
  whose = (p, none = '') => (p ? `${projectsNow.includes(p) ? `<i class="dot ${colour(p)}"></i>` : ''}${e(p)}` : none)

// The line of Projects fades at its right end while more is to be scrolled to there.
const fade = () => {
  const x = $('pj')
  x.classList.toggle('cut', x.scrollWidth - x.clientWidth - x.scrollLeft >= 1)
}

const projectBar = () =>
  projectsNow.map((p) => `<button data-project="${e(p)}" aria-pressed="${p === chosen()}">${whose(p)}</button>`).join('')
