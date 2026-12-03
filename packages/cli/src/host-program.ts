/**
 * The program of the process that boots DSH: `doctor` and `host` (ADR-0022). The thin client's program, every other command, is `@system/cli`.
 */
import type { Command } from 'commander'
import { formatReport, formatStoreReport, runDoctor, type DoctorHost, type StoreReport } from '@system/doctor/contract'
import type { Run } from './cli.ts'
import { newProgram } from './program.ts'

/** What `doctor` and `host` run against: the process that boots DSH. */
export interface HostProcess extends DoctorHost {
  /** Walk every Work record and Artifact of the home, read-only (`doctor --store`). */
  checkStore(): Promise<StoreReport>
  /** Run as the Host of this home until stopped by a signal or by new code on disk; resolves its exit status once it has stopped. */
  runHost(): Promise<number>
  /** Why the profile cannot start this Host (rows to move, ADR-0018); undefined when it can. Read from the profile's patch files, which are never rewritten. */
  profileProblem(): string | undefined
}

/**
 * Build the program of the process that boots DSH: `doctor` and `host`.
 * `select` receives the chosen command's runner; commander only parses, so
 * nothing touches the host before startup completes.
 */
export function buildHostProgram(host: HostProcess, io: { out(text: string): void }, select: (run: Run) => void): Command {
  const program = newProgram()
  program
    .command('doctor')
    .description('check the mounted composition and durable storage')
    .option('--json', 'print the report as JSON')
    .option(
      '--store',
      'instead of the composition check, walk every Work record and Artifact, read-only: each record folds, each Artifact a Work names is stored, each blob reads in full and matches its digest, each inline Artifact hashes to its ID; prints the counts and one line per problem, exits 1 on any. Safe beside a running Host (it opens SQLite as `doctor` always does and writes nothing)',
    )
    .action((options: { json?: boolean; store?: boolean }) => {
      select(async () => {
        const problem = host.profileProblem()
        if (problem) throw new Error(problem)
        if (options.store) {
          const report = await host.checkStore()
          io.out(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatStoreReport(report))
          return report.ok ? 0 : 1
        }
        const report = await runDoctor(host)
        io.out(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report))
        return report.ok ? 0 : 1
      })
    })
  program
    .command('host')
    .description(
      'run the Host: own every Work of this home and serve $DSH_HOME/system/host.sock until SIGTERM or SIGINT, or until the code on disk changes (exit 75)',
    )
    // Handled by the `system` entry (bin.ts) before DSH starts: the supervisor is that wrapper, which runs this command again after an exit 75.
    .option('--supervise', 'stay as a supervisor and run the Host again after an exit 75 (new code); any other exit ends it')
    .action(() => {
      select(() => {
        const problem = host.profileProblem()
        if (problem) return Promise.reject(new Error(problem))
        return host.runHost()
      })
    })
  return program
}
