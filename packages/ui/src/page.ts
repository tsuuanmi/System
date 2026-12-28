/**
 * The page of the dashboard, joined from the files of `page/`: a browser gets it as one answer. `index.html` holds the
 * markup and the places of the style and of the script. The order is part of what the page does: of two rules that weigh
 * the same the later one holds, and the scripts are one scope that runs from the top. Each file is named here by its whole
 * path from this folder, which is how `scripts/tests.ts` finds it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const STYLE = [
  'page/style/base.css', 'page/style/parts.css', 'page/style/dialogs.css', 'page/style/narrow.css', 'page/style/tasks.css',
  'page/style/home.css', 'page/style/research.css', 'page/style/system.css', 'page/style/answer.css', 'page/style/quota.css',
  'page/style/question.css', 'page/style/phone.css', 'page/style/wide.css', 'page/style/finger.css',
]
const SCRIPT = [
  'page/script/base.js', 'page/script/reasons.js', 'page/script/board.js', 'page/script/works.js', 'page/script/fates.js',
  'page/script/questions.js', 'page/script/tasks.js', 'page/script/accounts.js', 'page/script/schedules.js',
  'page/script/research.js', 'page/script/answer.js', 'page/script/failures.js', 'page/script/icons.js', 'page/script/looks.js',
  'page/script/home.js', 'page/script/quota.js', 'page/script/changelog.js', 'page/script/faults.js', 'page/script/pages.js',
  'page/script/draw.js', 'page/script/read.js', 'page/script/press.js', 'page/script/gate-lines.js', 'page/script/approve-dialog.js',
  'page/script/steps.js', 'page/script/task-dialog.js', 'page/script/schedule-dialog.js', 'page/script/question-form.js',
  'page/script/dialogs.js', 'page/script/events.js',
]

const read = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8')

export function readPage(): string {
  // By functions: in a text `$&` would mean what was found.
  return read('page/index.html')
    .replace(/^\/\* style: .*\n/m, () => STYLE.map(read).join(''))
    .replace(/^\/\* script: .*\n/m, () => SCRIPT.map(read).join(''))
}
