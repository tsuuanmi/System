// Where the page is one column; every other window has the wide layout, as the style has it. A window that changes from one to the other is drawn anew.
const LIST = matchMedia('(max-width:820px),(max-height:500px) and (pointer:coarse)')
LIST.addEventListener('change', () => draw())
const wide = () => !LIST.matches

// What was chosen and unfolded on the pages.
const S = {
  project: '',
  open: {},
  more: {},
  // What was chosen on Home, what stands beside its list by itself, and the address that each other page was left at.
  at: undefined,
  first: '',
  // What was answered on Home since the last read, each as it stood before, the rows of Home with their goals in the order in which they
  // stood then, and how far the list was scrolled on a phone when a row was opened.
  answered: new Map(),
  rows: new Map(),
  top: 0,
  // The thing that is off and stands beside the list by itself, by its row.
  off: '',
  // The row of what was last opened beside the list of the page Work, by which a new one is brought into view.
  row: '',
  left: {},
  // The results of the page that is open, in the order in which they stand.
  kept: undefined,
  // What was typed and not sent, by its field, the Project chosen for a new direction, the answered result whose buttons are back, and
  // what became of the last press on each thing of research that did not go through or has no answer yet.
  draft: {},
  into: '',
  change: undefined,
  told: {},
}

// The calendar of the questions; and an address that begins with `#tasks` or `#research`, or names a task alone: it leads to the same thing on
// the page Work, as that of what runs does, and the questions to the calendar.
const ASKS = '#operations?schedule',
  renewed = () => {
    const to = location.hash
      .replace(/^#research\?questions$/, ASKS)
      .replace(/^#operations\?running$/, '#goals')
      .replace(/^#(?:(?:research|tasks)(?=\?|$)|(?=\?task=))/, '#goals')
    if (to !== location.hash) history.replaceState(history.state, '', to)
  }

// The address is the view and, after "?task=", the Project and ID of the task that is open; what follows these after an "&" is
// read in task.js. The one of a Topic is in topics.js, that of a goal in goals.js.
const view0 = () => location.hash.slice(1).split('?')[0] || 'home'
const named0 = (hash = location.hash) => {
  const m = /\?task=([^/]*)\/([^&]*)/.exec(hash)
  if (m)
    try {
      return [decodeURIComponent(m[1]), decodeURIComponent(m[2])]
    } catch {}
}
