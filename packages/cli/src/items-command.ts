/** `system items carry`: the command line over the functions of `@system/schedule`, which the thin client's program takes as an `Extension`. */
import { carryItem, carryPass, carrySchedule, migrateItems } from '@system/schedule'
import type { Extension } from './cli.ts'
import { collect } from './io.ts'

export const itemsCommand: Extension = ({ program, host, io, select, home }) => {
  const items = program.command('items').description("carry out Items of a project's STATUS.md")
  items
    .command('carry [id]')
    .description(
      'carry one Item of STATUS.md, or without an Item ID run one pass over the given repositories in order (up to free Accounts and --max-parallel)',
    )
    .option('--repo <path>', 'a git repository of the project (repeatable for a pass)', collect, [])
    .option('--max-parallel <n>', 'maximum Works to run in parallel during a pass')
    .option('--schedule <file>', 'a Schedule file (~/.system/schedules/<name>.yaml): its repositories and maxParallel')
    .option('--check', 'with --schedule: start nothing; say what would stop the pass (silent when all is well, else exit 1 and notify)')
    .action((id: string | undefined, options: { repo: string[]; maxParallel?: string; schedule?: string; check?: boolean }) => {
      select(async () => {
        if (options.check && options.schedule === undefined) throw new Error('--check goes with --schedule')
        if (options.schedule !== undefined) {
          if (id !== undefined || options.repo.length > 0 || options.maxParallel !== undefined)
            throw new Error('--schedule is a pass of its own: give no Item ID, --repo or --max-parallel')
          return carrySchedule(host, options.schedule, { check: options.check, home }, io)
        }
        if (id !== undefined) {
          if (options.repo.length > 1) throw new Error('give one --repo with an Item ID')
          if (options.maxParallel !== undefined) throw new Error('--max-parallel goes with a pass (no Item ID)')
          return carryItem(host, id, options.repo[0] ?? '.', io)
        }
        const maxParallel = options.maxParallel === undefined ? undefined : Number(options.maxParallel)
        if (maxParallel !== undefined && !(Number.isInteger(maxParallel) && maxParallel >= 1)) {
          throw new Error('--max-parallel is a positive integer')
        }
        return carryPass(host, options.repo, { maxParallel, home }, io)
      })
    })
  items
    .command('migrate')
    .description('write .system/items/<id>.yaml for each open Item of STATUS.md (and the done ones they name); commits and deletes nothing')
    .option('--repo <path>', 'the git repository of the project', '.')
    .action((options: { repo: string }) => {
      select(async () => migrateItems(options.repo, io))
    })
}
