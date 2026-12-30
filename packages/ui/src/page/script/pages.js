const V = {
  home,
  tasks: () => {
    const t = stand()
    lead0()
    return `<h1>Tasks</h1><div class="cols${t ? ' two' : ''}">${lane('lane-tasks', 'Tasks', tasks(chosen()))}${t ? lane(`lane-task-${t.project}/${t.id}`, 'The chosen task', taskHtml(t), ' pane') : ''}</div>`
  },
  research,
  operations,
}
