/**
 * The Site registry: a Site is one UI map file (YAML or JSON, checked against `ui/ui-map.v1.json`), and nothing in this
 * package's code names one. The shipped maps are the `<site>.ui.yaml` files of the package's `ui/`; the row's `sites`
 * lists more, and a listed file with a shipped Site's id replaces it. A file is read and validated once per process and
 * kept (WW6f): an attempt never reads it again, so a running Host never pairs its code with a map that changed under it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bindingProblems, loadUiMap, type UiMap } from './driver/index.ts'

export interface Site {
  /** The Site's id: its file's name before `.ui.yaml` (or `.ui.json`); the `<site>` of an Account's ref `web/<site>/<name>`. */
  id: string
  map: UiMap
  /** The file the map was read from. */
  file: string
}

/** The Sites that loaded, and for each file that did not, its one-line reason by Site id. */
export interface Sites {
  sites: Map<string, Site>
  problems: Map<string, string>
}

/** The package's own `ui/` directory: `src/` and the built `lib/` both sit beside it. */
const SHIPPED_DIR = fileURLToPath(new URL('../ui/', import.meta.url))
const MAP_FILE = /^([a-z0-9][a-z0-9-]*)\.ui\.(?:yaml|yml|json)$/

/** The Site id a map file's name gives, or undefined when the name is not `<site>.ui.yaml` (`.yml`, `.json`). */
export const siteIdOf = (file: string): string | undefined => MAP_FILE.exec(basename(file))?.[1]

/** Each map file as it was when first read, or why it is not valid. */
const read = new Map<string, Site | { problem: string }>()

function readSite(file: string, id: string): Site | { problem: string } {
  let found = read.get(file)
  if (!found) {
    try {
      const map = loadUiMap(readFileSync(file, 'utf8'))
      const lacks = bindingProblems(map)
      found = lacks.length ? { problem: `the map does not bind the Procedures: ${lacks.join('; ')}` } : { id, map, file }
    } catch (error) {
      found = { problem: (error as Error).message.split('\n')[0]! }
    }
    read.set(file, found)
  }
  return found
}

/** The shipped Sites, then `files` (absolute paths) in their order: a later file of the same id replaces an earlier one. */
export function loadSites(files: readonly string[] = [], shippedDir: string = SHIPPED_DIR): Sites {
  const sites = new Map<string, Site>()
  const problems = new Map<string, string>()
  const shipped = readdirSync(shippedDir)
    .filter((name) => siteIdOf(name))
    .sort()
    .map((name) => join(shippedDir, name))
  for (const file of [...shipped, ...files]) {
    const id = siteIdOf(file)
    if (!id) {
      problems.set(file, `${file} is not named <site>.ui.yaml (or .ui.yml, .ui.json; the site is lower-case letters, digits and dashes)`)
      continue
    }
    const found = readSite(file, id)
    sites.delete(id)
    problems.delete(id)
    if ('problem' in found) problems.set(id, `${file}: ${found.problem}`)
    else sites.set(id, found)
  }
  return { sites, problems }
}

/** One shipped Site by id; throws with the reason when it is not there or did not load. */
export function shippedSite(id: string, shippedDir: string = SHIPPED_DIR): Site {
  const { sites, problems } = loadSites([], shippedDir)
  const site = sites.get(id)
  if (!site) throw new Error(problems.get(id) ?? `no shipped UI map for site ${id}`)
  return site
}
