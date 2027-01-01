// Where the page is one column; every other window has the wide layout, as the style has it. A window that changes from one to the other is drawn anew.
const LIST = matchMedia('(max-width:820px),(max-height:500px) and (pointer:coarse)')
LIST.addEventListener('change', () => draw())
const wide = () => !LIST.matches

// Where the report of a Topic has its contents in a column beside it.
const BROAD = matchMedia('(min-width:1320px)')
BROAD.addEventListener('change', () => draw())

// What was chosen and unfolded on the pages.
const S = {
  project: '',
  open: {},
  more: {},
  // What was chosen on Home, what stands beside its list by itself, and the address that each other page was left at.
  at: undefined,
  first: '',
  left: {},
  // The results of the page that is open, in the order in which they stand.
  kept: undefined,
  // What was typed and not sent, by its field, the Project chosen for a new direction, the answered result whose buttons are back, and
  // what became of the last press on each thing of Research that did not go through or has no answer yet.
  draft: {},
  into: '',
  change: undefined,
  told: {},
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
