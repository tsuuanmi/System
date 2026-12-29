/**
 * The page of the dashboard, joined from the files of `page/`: a browser gets it as one answer. `index.html` holds the
 * markup and the places of the style and of the script. The order is part of what the page does: of two rules that weigh
 * the same the later one holds, and the scripts are one scope that runs from the top. Each file is named here by its whole
 * path from this folder, which is how `scripts/tests.ts` finds it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const STYLE = [
  'page/style/base.css',
  'page/style/parts.css',
  'page/style/dialogs.css',
  'page/style/narrow.css',
  'page/style/tasks.css',
  'page/style/home.css',
  'page/style/rows.css',
  'page/style/research.css',
  'page/style/operations.css',
  'page/style/system.css',
  'page/style/answer.css',
  'page/style/report.css',
  'page/style/quota.css',
  'page/style/question.css',
  'page/style/phone.css',
  'page/style/wide.css',
  'page/style/finger.css',
]
const SCRIPT = [
  'page/script/base.js',
  'page/script/reasons.js',
  'page/script/state.js',
  'page/script/names.js',
  'page/script/projects.js',
  'page/script/task-rows.js',
  'page/script/parts.js',
  'page/script/works.js',
  'page/script/fates.js',
  'page/script/questions.js',
  'page/script/tasks.js',
  'page/script/accounts.js',
  'page/script/schedules.js',
  'page/script/research.js',
  'page/script/answer.js',
  'page/script/report.js',
  'page/script/failures.js',
  'page/script/icons.js',
  'page/script/looks.js',
  'page/script/home.js',
  'page/script/operations.js',
  'page/script/quota.js',
  'page/script/changelog.js',
  'page/script/faults.js',
  'page/script/system.js',
  'page/script/pages.js',
  'page/script/draw.js',
  'page/script/read.js',
  'page/script/press.js',
  'page/script/gate-lines.js',
  'page/script/approve-dialog.js',
  'page/script/steps.js',
  'page/script/task-dialog.js',
  'page/script/schedule-dialog.js',
  'page/script/question-form.js',
  'page/script/dialogs.js',
  'page/script/events.js',
]

const fromDisk = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8')

/** The page, from the files that `read` gives by their paths from this folder. */
export function readPage(read: (file: string) => string = fromDisk): string {
  /** The files, each to the end of its last line, so that none runs into the next. */
  const joined = (files: string[]) =>
    files
      .map(read)
      .map((text) => (text.endsWith('\n') ? text : `${text}\n`))
      .join('')
  const put = (page: string, kind: string, files: string[]) => {
    const place = new RegExp(`^/\\* ${kind}: .*\\n`, 'm')
    if (!place.test(page)) throw new Error(`page/index.html has no line that begins with "/* ${kind}: "`)
    // By a function: in a text `$&` would mean what was found.
    return page.replace(place, () => joined(files))
  }
  return put(put(read('page/index.html'), 'style', STYLE), 'script', SCRIPT)
}
