/**
 * One attempt's workspace (ADR-0004 decision 6): a directory holding a
 * throwaway `home/`, read-only inputs in `in/`, an `out/` directory for
 * outputs, and `work/`: a detached git worktree of the exact input commit, or
 * an empty directory when no input names a commit.
 *
 * Output capture, the same rule for every domain: for a step with `repo.write`
 * in a git workspace the first output slot is the working tree, captured as one
 * commit on the base (`git-tree@1`, pinned); every other slot, and every slot
 * of a step without `repo.write` or without a git workspace, is the file
 * `out/<slot>` (`file@1`). A change a step without `repo.write` makes to the
 * checkout is not an output. The adapter captures;
 * the agent's claim of what it produced is never used.
 *
 * A Task's `context` Artifacts are written read-only under
 * `in/context/` and listed apart from the inputs, as operator-supplied data:
 * a conversation as its manifest and part files, any other Artifact as its
 * bytes or its JSON content. Each listing names the file's Artifact ID and kind.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Artifacts, Envelope } from '@system/artifacts/contract'
import { readSafe, type RefusalCause } from './safe-read.ts'
import { linkDependencies, type Dependencies } from './dependencies.ts'
import { addWorktree, captureTree, git, removeWorktree } from '@system/git'
import type { Conversation, GitTreeContent, Task, WorkerRequest } from '@system/work'
import { CONVERSATION_KIND, GIT_TREE_KIND, TASK_KIND, writesRepository, pin } from '@system/work/contract'

export interface Workspace {
  root: string
  home: string
  inputs: string
  outputs: string
  work: string
  /** The cached tree whose `node_modules` the worktree links (read-only for the Sandbox), when the Attempt got them. */
  dependencies?: string
  base?: GitTreeContent
  /** The previous change's commit, when `reopen.carried` applied it uncommitted onto the new tip: its waivers are kept at capture. */
  carried?: string
  instructions?: string
  /** The Item the Task names, if any. */
  item?: string
  /** Name -> where the agent finds it, for the prompt. */
  listed: { name: string; where: string }[]
  /** The Task's context files, listed under their own notice. */
  context: {
    name: string
    where: string /** The Artifact ID of the file's bytes or content. */
    artifact: string /** Its kind, as `kind@version`. */
    kind: string
  }[]
}

/** What a Runtime lays out for a reopened step (the Attempt knows nothing of a Work's steps): the failure files and the carry-over of a previous change. */
export interface Reopen {
  /** An input named `failure` that is a verdict: write the files a reopened step reads, listing each in `ws.listed`. */
  failure(artifacts: Artifacts, ws: Workspace, verdict: Envelope): void
  /** The change of `commit` (the `previous` input) is to be applied to the new tip in `ws.work`; returns how the prompt lists it. */
  carried(ws: Workspace, commit: string): Promise<string>
}

const MAX_INPUT_BYTES = 16 * 1024 * 1024

export function checkSize(what: string, bytes: number): void {
  if (bytes > MAX_INPUT_BYTES) throw new Error(`${what} is ${bytes} bytes; at most ${MAX_INPUT_BYTES}`)
}

function envelopeOf(artifacts: Artifacts, id: string): Envelope {
  const read = artifacts.get(id)
  if (read.state !== 'stored') throw new Error(`input ${id} is not stored`)
  return read.envelope
}

/** Lay out the attempt directory and materialize its inputs. */
export async function prepare(
  artifacts: Artifacts,
  request: WorkerRequest,
  root: string,
  dependencies?: Dependencies,
  reopen?: Reopen,
  signal?: AbortSignal,
): Promise<Workspace> {
  rmSync(root, { recursive: true, force: true })
  const ws: Workspace = {
    root,
    home: join(root, 'home'),
    inputs: join(root, 'in'),
    outputs: join(root, 'out'),
    work: join(root, 'work'),
    listed: [],
    context: [],
  }
  for (const dir of [ws.home, ws.inputs, ws.outputs]) mkdirSync(dir, { recursive: true, mode: 0o700 })
  // `base` (the base branch's new tip after a refused publish) wins as the starting tree, then `previous` (a takeover's partial output); then inputs in name order.
  const rank = (name: string) => (name === 'base' ? 0 : name === 'previous' ? 1 : 2)
  const names = Object.keys(request.inputs).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))
  let carried: { name: string; commit: string; repository: string } | undefined
  // reopenbase-1: with `previous` and no `base`, the attempt starts from the Task's base and `previous` is carried onto it uncommitted, so the change it captures sits directly on the Task's base (a commit of the earlier attempt is not in base..HEAD).
  let taskBase: string | undefined
  if (!request.inputs.base && request.inputs.previous)
    for (const name of names) {
      const envelope = envelopeOf(artifacts, request.inputs[name]!)
      if (envelope.kind === TASK_KIND.kind) taskBase = artifacts.requireContent<Task>(envelope.id, TASK_KIND.kind).base
    }
  const fromTask = taskBase !== undefined
  for (const name of names) {
    const envelope = envelopeOf(artifacts, request.inputs[name]!)
    if (envelope.kind === GIT_TREE_KIND.kind) {
      const tree = artifacts.requireContent<GitTreeContent>(envelope.id, GIT_TREE_KIND.kind)
      const start = !ws.base && !(fromTask && name === 'previous')
      if (start) ws.base = tree
      const commit = tree.commit
      if (!start && name === 'previous' && (!ws.base || ws.base.repository === tree.repository)) carried = { name, commit, repository: tree.repository }
      ws.listed.push({
        name,
        where: start
          ? `the working directory starts from commit ${commit}`
          : `commit ${commit} of the repository of the working directory (git show or cherry-pick it); not the starting point`,
      })
    } else if (envelope.kind === TASK_KIND.kind) {
      const task = artifacts.requireContent<Task>(envelope.id, TASK_KIND.kind)
      ws.instructions = task.instructions
      ws.item = task.item
      if (task.base && !ws.base) ws.base = artifacts.requireContent<GitTreeContent>(task.base, GIT_TREE_KIND.kind)
      ws.listed.push({ name, where: 'the instructions above' })
      for (const [i, id] of (task.context ?? []).entries()) await writeContext(artifacts, ws, `context-${i + 1}`, envelopeOf(artifacts, id))
    } else if (envelope.blob) {
      checkSize(`input ${name}`, envelope.blob.bytes)
      const path = join(ws.inputs, name)
      writeFileSync(path, await artifacts.readBytes(envelope.id), { mode: 0o400 })
      ws.listed.push({ name, where: path })
    } else {
      const path = join(ws.inputs, `${name}.json`)
      writeFileSync(path, JSON.stringify(envelope.content, null, 2), { mode: 0o400 })
      ws.listed.push({ name, where: path })
      if (name === 'failure' && envelope.kind === 'verdict') reopen?.failure(artifacts, ws, envelope)
    }
  }
  if (ws.base) {
    await addWorktree(ws.base.repository, ws.work, ws.base.commit)
    // The caller has no workspace until prepare returns, so a failure from here on removes the worktree (registration, lock) and the directory itself.
    try {
      if (dependencies) ws.dependencies = await linkDependencies(ws.work, dependencies, signal)
      if (carried && ws.base.repository === carried.repository && (names[0] === 'base' || fromTask) && reopen) {
        const entry = ws.listed.find((i) => i.name === carried!.name)!
        entry.where = await reopen.carried(ws, carried.commit)
        ws.carried = carried.commit
      }
    } catch (error) {
      await cleanup(ws).catch(() => undefined)
      throw error
    }
  } else mkdirSync(ws.work, { mode: 0o700 })
  return ws
}

/** Write one context Artifact read-only under `in/context/`. */
async function writeContext(artifacts: Artifacts, ws: Workspace, name: string, envelope: Envelope): Promise<void> {
  const dir = join(ws.inputs, 'context')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const write = (file: string, data: Uint8Array | string) => {
    checkSize(`context ${file}`, Buffer.byteLength(data))
    const path = join(dir, file)
    writeFileSync(path, data, { mode: 0o400 })
    return path
  }
  const kind = `${envelope.kind}@${envelope.schemaVersion}`
  if (envelope.kind === CONVERSATION_KIND.kind) {
    const conversation = artifacts.requireContent<Conversation>(envelope.id, CONVERSATION_KIND.kind)
    ws.context.push({ name: `${name}-manifest`, where: write(`${name}-manifest.json`, JSON.stringify(conversation, null, 2)), artifact: envelope.id, kind })
    for (const [i, part] of conversation.parts.entries()) {
      const label = part.role === 'attachment' ? `${name}-attachment-${i + 1}` : `${name}-${part.role}`
      const extension = /\.[A-Za-z0-9]{1,8}$/.exec(part.name)?.[0] ?? ''
      ws.context.push({ name: label, where: write(`${label}${extension}`, await artifacts.readBytes(part.artifact)), artifact: part.artifact, kind: 'file@1' })
    }
  } else if (envelope.blob) {
    ws.context.push({ name, where: write(name, await artifacts.readBytes(envelope.id)), artifact: envelope.id, kind })
  } else {
    ws.context.push({ name, where: write(`${name}.json`, JSON.stringify(envelope.content, null, 2)), artifact: envelope.id, kind })
  }
}

/** The slot captured from the working tree, if any. */
export function treeSlot(ws: Workspace, request: WorkerRequest): string | undefined {
  return ws.base && writesRepository(request.capabilities) ? request.outputs[0] : undefined
}

interface Captured {
  outputs: Record<string, string>
  missing: string[]
  /** Declared outputs written with no content (0 bytes or only whitespace); they fail the attempt like a missing one, and an optional one is not written. */
  empty?: string[]
  /** Slots whose path was present but unsafe to read (a link, a non-regular file, a path outside `out/`); a required one is also in `missing`. Provisional: counted as missing, retry policy unsettled. */
  refused?: { slot: string; cause: RefusalCause }[]
}

const SUBJECT_MAX = 72

/** The first line of the Task's Goal (the text after a `## Goal` heading, else the first non-empty line). */
function goalLine(instructions: string): string {
  const lines = instructions.split('\n').map((l) => l.trim())
  const heading = lines.findIndex((l) => /^#{1,6}\s+goal\s*$/i.test(l))
  const from = heading >= 0 ? lines.slice(heading + 1) : lines
  return from.find((l) => l !== '' && !(heading >= 0 && l.startsWith('#'))) ?? ''
}

/** The commit message: for a Task that names an Item, `<item>: <goal line>` and an `Item:` trailer before `Work:` and `Attempt:`. */
function commitMessage(ws: Workspace, request: WorkerRequest, slot: string): string {
  const trailers = `Work: ${request.workId}\nAttempt: ${request.attemptId}`
  if (!ws.item) return `system: ${request.stepId} output ${slot}\n\n${trailers}`
  const prefix = `${ws.item}: `
  let text = goalLine(ws.instructions ?? '').replace(/\s+/g, ' ')
  if (prefix.length + text.length > SUBJECT_MAX) {
    const room = text.slice(0, SUBJECT_MAX - prefix.length + 1)
    const space = room.lastIndexOf(' ')
    text = space > 0 ? room.slice(0, space) : room.slice(0, SUBJECT_MAX - prefix.length)
  }
  text = text.replace(/[\s.]+$/, '')
  const subject = text ? prefix + text : `${ws.item}: ${request.stepId} output ${slot}`
  return `${subject}\n\nItem: ${ws.item}\n${trailers}`
}

/** Capture what the attempt produced; partial captures keep whatever exists. */
export async function capture(artifacts: Artifacts, ws: Workspace, request: WorkerRequest, producer: string): Promise<Captured> {
  const tree = treeSlot(ws, request)
  const outputs: Record<string, string> = {}
  const missing: string[] = []
  const empty: string[] = []
  const refused: { slot: string; cause: RefusalCause }[] = []
  const common = {
    inputs: Object.values(request.inputs),
    classification: 'local-private' as const,
    producer: { type: 'worker' as const, ref: producer },
    workId: request.workId,
    attemptId: request.attemptId,
  }
  for (const slot of [...request.outputs, ...(request.optionalOutputs ?? [])]) {
    const optional = !request.outputs.includes(slot)
    if (slot === tree) {
      const captured = await captureTree(ws.base!.repository, ws.work, ws.base!.commit, commitMessage(ws, request, slot), ws.carried)
      await pin(captured.repository, captured.commit)
      outputs[slot] = (await artifacts.put({ ...GIT_TREE_KIND, ...common, content: captured, subject: { type: 'git-commit', ref: captured.commit } })).id
      continue
    }
    const read = readSafe(ws.outputs, slot)
    if (read.state !== 'read') {
      if (read.state === 'refused' && !optional) refused.push({ slot, cause: read.cause })
      if (!optional) missing.push(slot)
      continue
    }
    const data = read.data
    if (!data.toString('utf8').trim()) {
      if (!optional) empty.push(slot)
      continue
    }
    outputs[slot] = (await artifacts.putBytes({ kind: 'file', schemaVersion: 1, ...common, data, mediaType: mediaTypeOf(data) })).id
  }
  return { outputs, missing, empty, ...(refused.length ? { refused } : {}) }
}

export function mediaTypeOf(data: Buffer): string {
  try {
    JSON.parse(data.toString('utf8'))
    return 'application/json'
  } catch {
    return 'text/plain'
  }
}

/** Remove the worktree registration and the attempt directory. */
export async function cleanup(ws: Workspace): Promise<void> {
  if (ws.base) await removeWorktree(ws.base.repository, ws.work)
  rmSync(ws.root, { recursive: true, force: true })
}
