/**
 * The stand-in git host answered in the process of the test: `gh` is a small shell script that hands each call over to
 * [gh.mjs](../fixtures/gh.mjs), so a call starts no Node program. While this process is held, no call is answered.
 * The modes `hang` and `crash-create`, which hold a call or end its parent, are for the program itself (`throughProgram`): here the call fails and says so.
 */
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { answerCalls, writeGh, type Answer, type Call } from '../../../reports/tests/support/calls.ts'
// @ts-expect-error: a program of plain JavaScript.
import { gh } from '../fixtures/gh.mjs'
import { readState } from '../fixtures/ghstate.ts'
import { home, scratch } from './work-host.ts'

async function answer({ given: [path, own, state], args, pid, input }: Call): Promise<Answer | undefined> {
  // One that the Host ended before its turn changes nothing any more.
  try {
    process.kill(pid, 0)
  } catch {
    return
  }
  const { mode } = readState(state!)
  if (['hang', 'crash-create'].includes(mode)) return { err: `the mode ${mode} of the stand-in gh needs the program: throughProgram\n`, status: 1 }
  return gh(args, { ...process.env, PATH: path, HOME: own, FAKE_GH_STATE: state }, input)
}

let answering = false
/** Puts it in the place of the program that `gitHost` made, once for the file. */
export function answerHere(): void {
  if (answering) return
  answering = true
  const calls = mkdtempSync(join(scratch, 'gh-'))
  const program = join(home, 'bin', 'gh')
  // A link to the program itself, which a write would follow.
  rmSync(program)
  const env = ['PATH', 'HOME', 'FAKE_GH_STATE']
  writeGh(program, calls, { env })
  answerCalls(calls, answer, env.length).unref()
}

/** A PATH on which `gh` is the program itself, for what only a process of its own shows, also after `answerHere`. */
export function programPath(): string {
  const bin = mkdtempSync(join(scratch, 'gh-program-'))
  symlinkSync(resolve(import.meta.dirname, '../fixtures/gh.mjs'), join(bin, 'gh'))
  return `${bin}:${process.env.PATH}`
}

/** Runs `use` while the Host finds the program itself. */
export async function throughProgram<T>(use: () => Promise<T>): Promise<T> {
  const path = process.env.PATH
  process.env.PATH = programPath()
  try {
    return await use()
  } finally {
    process.env.PATH = path
  }
}
