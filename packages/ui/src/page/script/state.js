// Where the page is one column; every other window has the wide layout, as the style has it. A window that changes from one to the other is drawn anew.
const LIST = matchMedia('(max-width:820px),(max-height:500px) and (pointer:coarse)')
LIST.addEventListener('change', () => draw())
const wide = () => !LIST.matches

// Where the report of a Topic has its contents in a column beside it.
const BROAD = matchMedia('(min-width:1320px)')
BROAD.addEventListener('change', () => draw())

// What was chosen, typed and unfolded on the pages.
const S = {
  find: '',
  mode: 'list',
  when: '',
  project: '',
  status: '',
  worker: '',
  sort: '',
  open: {},
  more: {},
  // What was chosen on Home, the row that opened a part of System, and that part while the dialog of a task has the address.
  at: undefined,
  row: '',
  under: undefined,
  // What Home put beside the list by itself, and the address that each other page was left at.
  first: '',
  left: {},
  // What is said of a press on a Schedule, and the page where it was made.
  said: '',
  saidOn: '',
  num: '',
  numWhy: '',
}

// The address is the view and, after "?task=", the Project and ID of the task whose dialog is open. The one of a Topic of Research is in research.js.
const view0 = () => location.hash.slice(1).split('?')[0] || 'home'
const named0 = (hash = location.hash) => {
  const m = /\?task=([^/]*)\/(.*)$/.exec(hash)
  if (m)
    try {
      return [decodeURIComponent(m[1]), decodeURIComponent(m[2])]
    } catch {}
}
