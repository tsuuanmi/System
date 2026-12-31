/** The answer of a Work as one new file in the folder that `results` of its workspace names. Nothing that is there is written over. */
import { realpathSync } from 'node:fs'
import { link, lstat, open, readdir, rm } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'

/** A name has at most 255 bytes: the day, the ID of a Work and the ending take 33 of them. */
const TITLE_BYTES = 200

/** The real path of what is there, and for what is not that of the nearest directory above it. */
const real = (path: string): string => {
  try {
    return realpathSync.native(path)
  } catch {
    return path === dirname(path) ? path : join(real(dirname(path)), basename(path))
  }
}
export function inHostHome(path: string): boolean {
  const home = process.env.DSH_HOME
  return home !== undefined && !/^\.\.(?:\/|$)/.test(relative(real(resolve(home)), real(resolve(path))))
}

/** The names a file can have, the first that is free: the day and the title, then with the ID of the Work too. */
export function resultNames(day: string, title: string, work: string): string[] {
  const safe = title
    .toWellFormed()
    .normalize('NFC')
    // What separates directories on some system, and what breaks a line, moves the cursor or turns the direction of the text.
    .replace(/[/\\:\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, '-')
    .replace(/^[\s.]+/, '')
  let short = ''
  for (const character of safe) {
    if (Buffer.byteLength(short + character) > TITLE_BYTES) break
    short += character
  }
  const name = `${day} ${short.trimEnd() || 'untitled'}`
  return [`${name}.md`, `${name} ${work}.md`]
}

const STAGED = /^\.system-(w-[0-9a-f]{16})\.part$/
const stagedAt = (folder: string, work: string) => join(folder, `.system-${work}.part`)
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code
const entry = (path: string) =>
  lstat(path, { bigint: true }).catch((error: unknown) => {
    if (codeOf(error) === 'ENOENT') return undefined
    throw error
  })

/**
 * Puts the text into the folder under the first of the names that is free. It is written whole under a hidden name, which a
 * hard link then gives its own: a link never replaces what is there. The hidden name stays until `dropStaged`, after the
 * try is recorded, so that a try after a kill knows by it the file that is already there, whatever its text is by then.
 */
export async function placeResult(folder: string, work: string, names: string[], text: string): Promise<{ outcome: 'opened' | 'found'; file?: string }> {
  const staged = stagedAt(folder, work)
  try {
    if (inHostHome(folder)) throw new Error('it is in the Host home')
    const earlier = await entry(staged)
    if (earlier?.isFile() && earlier.nlink > 1n) {
      for (const name of names) {
        const file = join(folder, name)
        const there = await entry(file)
        if (there?.ino === earlier.ino && there.dev === earlier.dev) return { outcome: 'found', file }
      }
      // Moved since.
      return { outcome: 'found' }
    }
    await rm(staged, { force: true })
    try {
      const handle = await open(staged, 'wx')
      try {
        await handle.writeFile(text)
        await handle.sync()
      } finally {
        await handle.close()
      }
      for (const name of names) {
        const file = join(folder, name)
        try {
          await link(staged, file)
          return { outcome: 'opened', file }
        } catch (error) {
          if (codeOf(error) !== 'EEXIST') throw error
        }
      }
      throw new Error('each name for the file is taken')
    } catch (error) {
      await dropStaged(folder, work).catch(() => {})
      throw error
    }
  } catch (error) {
    // Without the path that Node names, which holds the ID of the Work: the same cause of two Works reads the same.
    const cause = (error instanceof Error ? error.message : String(error)).replace(/, \w+ '[^]*$/, '')
    throw new Error(`${cause}: the answer was not put into the folder ${folder}`)
  }
}

export const dropStaged = (folder: string, work: string): Promise<void> => rm(stagedAt(folder, work), { force: true })

/** Takes away the hidden names that a kill right after the record left, of the Works that `recorded` tells. */
export async function sweepStaged(folder: string, recorded: (work: string) => boolean): Promise<void> {
  for (const name of await readdir(folder)) {
    const work = STAGED.exec(name)?.[1]
    if (work !== undefined && recorded(work)) await dropStaged(folder, work)
  }
}
