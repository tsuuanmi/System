/** How the Host writes the files of `research/`: one whole, so that no reader finds half of it, and `events.jsonl` line by line, each line once. */
import { appendFileSync, closeSync, lstatSync, openSync, readSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { refused } from './files.ts'

/** How much of the end of `events.jsonl` is looked at for a line that a stop of the Host left without its place in another file. */
const TAIL = 1024 * 1024

/** Writes the file whole, under another name first. */
export function writeWhole(path: string, contents: string): void {
  writeFileSync(`${path}.tmp`, contents)
  renameSync(`${path}.tmp`, path)
}

/** The end of `events.jsonl`, by lines. */
export function tailOf(research: string): string {
  const path = join(research, 'events.jsonl')
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && !stat.isFile()) throw refused('events.jsonl is a link or no file')
  if (!stat?.size) return ''
  const part = Buffer.alloc(Math.min(stat.size, TAIL))
  const fd = openSync(path, 'r')
  try {
    return part.toString('utf8', 0, readSync(fd, part, 0, part.length, stat.size - part.length))
  } finally {
    closeSync(fd)
  }
}
const isSame = (line: string, there: ReadonlySet<string>) => there.has(line.trimEnd())
/** Adds these lines, but those that the end of the file has: a stop can come between this and what remembers that it was done. */
export function append(research: string, lines: readonly string[], isThere = isSame): void {
  const tail = tailOf(research)
  const there = new Set(tail.split('\n'))
  const news = lines.filter((one) => !isThere(one, there))
  // A line that a stop cut off stays by itself.
  if (news.length) appendFileSync(join(research, 'events.jsonl'), `${tail === '' || tail.endsWith('\n') ? '' : '\n'}${news.join('')}`)
}
