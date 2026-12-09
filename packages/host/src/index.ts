/**
 * The Host process row: provides the `hostProcess` service, the Host `system host` runs. It serves the operation table of
 * @system/host-protocol over the work, artifacts and capabilities services; the `credentials.*` operations only while the credentials row is mounted.
 */
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { Classification } from '@system/artifacts/contract'
import { isAncestor, readAtSync, resolve } from '@system/git'
import type { GitTreeContent, Task } from '@system/work'
import { CLOCKS, GIT_TREE_KIND, TASK_KIND, dshHome } from '@system/work/contract'
import { credentialRef, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { codeRoot } from '@system/host-protocol'
import type { Services } from '@system/host-protocol/operations'
import { exitWithin, serveHost } from './serve.ts'
import { completePendingInstallCheck, upgradeHoldFollower } from '@system/install'

export * from './contract.ts'
/** N-1 (remove in the release after the one that renamed host-server to host): the previous release imports `VERSION`, `connectHello` and `tableOf` from `packages/host/lib/index.js` by path. */
export { VERSION, connectHello, tableOf } from '@system/host-protocol'

export const name = 'system-host'

/** What the operation table reads of the Workers. */
type WorkersView = Awaited<ReturnType<Services['workers']>>

/** The Workflow files beside the Host's own code. */
const BUNDLED_WORKFLOWS = fileURLToPath(new URL('../../workflows/', import.meta.url))

/**
 * A Workflow file a Workflow uses (PROP-0007 decision 7): `workflows/<name>` at
 * the base commit of the input Task, so a Work pins the files of the commit it
 * changes; else the Host's own. Undefined when neither has it.
 */
export function workflowFile(artifacts: Context['artifacts'], name: string, input: string | undefined): string | undefined {
  const taskBase = input ? artifacts.content<Task>(input, TASK_KIND.kind)?.base : undefined
  const base = taskBase ? artifacts.content<GitTreeContent>(taskBase, GIT_TREE_KIND.kind) : undefined
  // Absent from that commit: the Host's own. A git that cannot read the base throws, rather than pin the Host's file in place of the commit's.
  const pinned = base ? readAtSync(base.repository, base.commit, `workflows/${name}`) : undefined
  if (pinned !== undefined) return pinned
  try {
    return readFileSync(join(BUNDLED_WORKFLOWS, name), 'utf8')
  } catch {
    return undefined
  }
}

/**
 * The optional services the row reads, each declared through `ctx.inject` so a Host composed without one still loads
 * and `run` names the one it needs. A service is here while its row is up; `get` is the same answer as
 * `ctx.get` for the names in `OPTIONAL`.
 */
const OPTIONAL = ['artifacts', 'capabilities', 'credentials', 'work'] as const
type Optional = (typeof OPTIONAL)[number]
/** The type of each service: its contract's `Context` entry where a contract declares one, else the shape the app reads. */
interface Provided {
  artifacts: Context['artifacts']
  capabilities: Context['capabilities']
  credentials: CredentialProvider
  work: Context['work']
}
interface Mounted {
  get<K extends Optional>(name: K): Provided[K] | undefined
  /** The services named, or an error naming those not available. */
  need<K extends Optional>(...names: K[]): { [N in K]: Provided[N] }
}

function track(ctx: Context): Mounted {
  const live = new Map<Optional, unknown>()
  for (const name of OPTIONAL) {
    ctx.inject([name], (inner) => {
      live.set(name, (inner as Context).get(name))
      inner.effect(
        () => () => {
          live.delete(name)
        },
        `${name} service`,
      )
    })
  }
  return {
    get: (name) => live.get(name) as never,
    need: (...names) => {
      const missing = names.filter((name) => live.get(name) === undefined)
      if (missing.length) throw new Error(`the ${missing.join(' and ')} service${missing.length > 1 ? 's are' : ' is'} not available (run \`system doctor\`)`)
      return Object.fromEntries(names.map((name) => [name, live.get(name)])) as never
    },
  }
}

function credentialCommands(mounted: Mounted): Services['credentials'] {
  const store = mounted.get('credentials')
  return (
    store && {
      set: (name, value) => store.set(credentialRef(name), value),
      describe: (name) => store.describe(credentialRef(name)),
    }
  )
}

export async function workersView(mounted: Pick<Mounted, 'get'>): Promise<WorkersView> {
  const capabilities = mounted.get('capabilities')
  // Every Runtime's Accounts come from its Workers' registrations (ADR-0018): none of a Runtime's own service is read.
  return { registered: capabilities?.workerRefs() ?? [], accounts: ((await capabilities?.accounts()) as WorkersView['accounts']) ?? [] }
}

/** Whether `commit` is in the code this Host runs (its commit read once): false when it is not (git exits 1), undefined when git cannot say. */
let running: Promise<string> | undefined
export async function releaseHolds(repository: string, commit: string): Promise<boolean | undefined> {
  try {
    const head = await (running ??= resolve(realpathSync(codeRoot()), 'HEAD').then((oid) => oid ?? Promise.reject(new Error('HEAD names no commit'))))
    return await isAncestor(repository, commit, head)
  } catch {
    return undefined // the contract: a hold is judged only on what git says, and a failure says nothing
  }
}

/** How often the Host looks for the update hold (Item inst-2), in milliseconds. */
const HOLD_POLL = CLOCKS.holdPollMs

/** Be the Host of this home (`HostProcessService.run`). */
async function runHost(ctx: Context, mounted: Mounted): Promise<number> {
  const { work, artifacts, capabilities } = mounted.need('work', 'artifacts', 'capabilities')
  const home = dshHome(ctx)
  const logger = ctx.logger(name)
  // The Cordis logger records the line for any exporter mounted; stderr stays the operator's channel, since the bundle mounts no console exporter and `system host` is read there.
  const log = (line: string) => {
    logger.info(line)
    process.stderr.write(`system host: ${line}\n`)
  }
  // The launcher stops its tree on a signal and exits 130 for SIGINT; the Host stops itself and exits 0. Its handler
  // goes on before the launcher's comes off, so a signal is never lost between the two (libuv drops one sent to a
  // handle being closed), and before the Host says it listens: a stop asked earlier waits until it serves.
  let serving: Awaited<ReturnType<typeof serveHost>> | undefined
  let stopAsked = false
  const onSignal = () => {
    if (serving) void serving.stop()
    else stopAsked = true
  }
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    const launcher = process.listeners(signal)
    // A repeat while stopping (systemd also signals the wrapper's child) is ignored.
    process.on(signal, onSignal)
    for (const listener of launcher) process.off(signal, listener)
  }
  const host = await work.startHost(home, { releaseHolds: (repository, commit) => releaseHolds(repository, commit), logger })
  const credentials = credentialCommands(mounted)
  const pollOverride = Number(process.env.SYSTEM_UPGRADE_POLL_MS)
  const upgradePoll = Number.isFinite(pollOverride) && pollOverride > 0 ? pollOverride : undefined
  serving = await serveHost({
    host,
    home,
    ...(upgradePoll === undefined ? {} : { upgradePoll }),
    log,
    services: {
      capabilities,
      putFile: (data, mediaType, classification, who) =>
        artifacts.putBytes({
          kind: 'file',
          schemaVersion: 1,
          data,
          mediaType,
          classification: classification as Classification,
          producer: { type: 'operator', ref: who.operatorId },
        }),
      artifact: (id) => artifacts.get(id),
      readBytes: (id) => artifacts.readBytes(id),
      milestoneTask: (repository, branch, who) => work.milestoneTask(repository, branch, who),
      newTask: (instructions, repository, ref, context, who, item, against) => work.newTask(instructions, repository, ref, who, context, item, against),
      writeItem: (repository, file, mode) => work.writeItem(repository, file, mode),
      operatorRecords: work.operatorRecords,
      approvalPolicy: () => work.approvalPolicy(),
      workflowFile: (name, input) => workflowFile(artifacts, name, input),
      credentials,
      workers: () => workersView(mounted),
      releaseHolds: (repository, commit) => releaseHolds(repository, commit),
    },
  }).catch(async (error: unknown) => {
    logger.error(`serving failed: ${error instanceof Error ? error.message : String(error)}`)
    await host.close()
    throw error
  })
  // Unloading the row stops the Host it serves: both sockets close and the lock is released (stop is idempotent).
  const stopServing = serving.stop
  ctx.effect(() => () => stopServing(), 'serving Host')
  if (stopAsked) void serving.stop()
  else {
    completePendingInstallCheck(codeRoot(), log)
    // Item inst-2: the hold `system update` asks while it builds and checks a release; only Worker attempts wait.
    const followHold = upgradeHoldFollower(codeRoot(), {
      hold: (on) => {
        host.view.holdWorkers(on)
      },
      log,
    })
    followHold()
    const holdTimer = setInterval(followHold, Math.min(upgradePoll ?? HOLD_POLL, HOLD_POLL))
    holdTimer.unref()
    void serving.exited.then(() => {
      clearInterval(holdTimer)
    })
  }
  const status = await serving.exited
  exitWithin(status, { log })
  return status
}

/** The row has no configuration; a config that is not an object is refused at activation. */
export interface Config {}
export const Config: Schema<Config> = Schema.object({})

export function apply(ctx: Context, _config: Config): void {
  const mounted = track(ctx)
  ctx.provide('hostProcess', { run: () => runHost(ctx, mounted) })
}
