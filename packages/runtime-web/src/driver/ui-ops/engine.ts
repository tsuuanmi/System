// Ported from System 1 (tsuuanmi/system @ f199a277): packages/ui-ops/src/engine.ts. Changes: packages/runtime-web/README.md.
/**
 * The UI engine (docs/design/ui-operations.md): resolves map elements to unique,
 * visible elements, runs actions and verifies their postconditions, evaluates states
 * with passive network signals.
 */
import { ProviderError } from '../core/errors.ts'
import { sleep } from '../core/util.ts'
import { errors, type Frame, type Locator, type Page } from 'patchright-core'
import { toLocator } from './locate.ts'
import { attachBinding, type ActionSpec, type Candidate, type Condition, type ElementSpec, type UiMap } from './map.ts'
import { NetworkObserver } from './network.ts'
import { outlineOf, type UiOutline } from './outline.ts'

/** What the site made of a pasted body: text in the composer, or attachment chips (the new ones). */
export interface AttachOutcome {
  outcome: 'text' | 'attachment'
  chips: number
}

export interface Resolved {
  locator: Locator
  /** Index of the winning candidate. */
  candidate: number
}

/**
 * A stale map: an element found only on a later candidate (`fallback`), an action's target not
 * found (`unresolved`), or an action that did not reach its postcondition (`postcondition`; its
 * `element` is the action). It carries a structural outline of the region, when one could be read.
 */
export interface DriftEvent {
  provider: string
  element: string
  kind: 'fallback' | 'unresolved' | 'postcondition' | 'readback'
  /** The winning candidate (`fallback`), or -1. */
  candidate: number
  mapHash: string
  outline?: UiOutline
  /** `readback`: where the text read back first differs from the text inserted (structure only). */
  readback?: ReadbackDiff
  /** The page's path when it drifted (never its query), as a stall's `url`: a page the site sent elsewhere shows here. */
  url?: string
  /**
   * `unresolved`: what each candidate found, in the map's order, where the element is looked for
   * (its scope, or the page): counts only. A candidate that finds the element but shows none of it
   * (`found` above `shown`) tells a control the page hides from one it renamed or removed.
   */
  matches?: CandidateMatches[]
}

/** One candidate's matches: every element it finds, hidden ones too, and how many of them are visible. */
export interface CandidateMatches {
  found: number
  shown: number
}

/**
 * Where a composer's text differs from what was inserted: lengths, lines, and the first difference
 * by line and offset, with only the class of the characters there. It never contains the text
 * itself: only an ASCII punctuation mark is named, since a composer that rewrites one (a code
 * fence, say) is the likely cause.
 */
export interface ReadbackDiff {
  insertedChars: number
  readChars: number
  /** Non-empty lines after whitespace is normalized, as the comparison sees them. */
  insertedLines: number
  readLines: number
  /** The first line (0-based) and offset in it where they differ. */
  line: number
  offset: number
  inserted: string
  read: string
  /** The text read back is the start of the text inserted: it was cut short. */
  truncated: boolean
}

/**
 * The text typed into a composer, block-aware: each paragraph, div, or <br> is a line; non-editable
 * islands (tool mention chips) are not part of it.
 */
function typedText(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value
    const lines: string[] = ['']
    const walk = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) {
        lines[lines.length - 1] += node.textContent ?? ''
        return
      }
      if (!(node instanceof Element) || node.getAttribute('contenteditable') === 'false') return
      if (node.tagName === 'BR') lines.push('')
      const block = /^(P|DIV|LI|PRE|BLOCKQUOTE|H[1-6])$/.test(node.tagName)
      if (block && lines[lines.length - 1] !== '') lines.push('')
      for (const child of node.childNodes) walk(child)
      if (block) lines.push('')
    }
    for (const child of el.childNodes) walk(child)
    return lines.join('\n')
  })
}

const charClass = (c: string | undefined): string =>
  c === undefined
    ? 'end'
    : /\p{L}/u.test(c)
      ? 'letter'
      : /\p{N}/u.test(c)
        ? 'digit'
        : /\s/.test(c)
          ? 'space'
          : /[!-/:-@[-`{-~]/.test(c)
            ? `punctuation ${c}`
            : 'other'

/** The first difference between an inserted text and what the composer shows, structure only. */
export function readbackDiff(inserted: string, read: string): ReadbackDiff {
  const a = lineText(inserted)
  const b = lineText(read)
  const al = a.split('\n')
  const bl = b.split('\n')
  let line = 0
  while (line < al.length && line < bl.length && al[line] === bl[line]) line++
  const x = al[line] ?? ''
  const y = bl[line] ?? ''
  let offset = 0
  while (offset < x.length && offset < y.length && x[offset] === y[offset]) offset++
  return {
    insertedChars: inserted.length,
    readChars: read.length,
    insertedLines: a ? al.length : 0,
    readLines: b ? bl.length : 0,
    line,
    offset,
    inserted: charClass(x[offset]),
    read: charClass(y[offset]),
    truncated: b.length < a.length && a.startsWith(b),
  }
}

export interface EngineOptions {
  onDrift?: (event: DriftEvent) => void
  /** Default resolve timeout when an action does not set one (default: the map's `settings.resolveMs`). */
  defaultResolveMs?: number
  /** Default verify timeout when an action does not set one (default: the map's `settings.verifyMs`). */
  defaultVerifyMs?: number
  /**
   * Values a drift outline masks: the account's own name and address, as the driver reads them
   * from the page. Email addresses are masked anyway.
   */
  redact?: () => Promise<readonly string[]>
}

export interface ActArgs {
  text?: string
  files?: string[]
  value?: string
}

export interface ActOptions {
  /** Allow the action's non-locator fallback (default true). */
  allowFallback?: boolean
  /**
   * Check the map's `errors` guards first (default true). Sign-in steps turn this off,
   * because a signed-out page is where they run; they check their own stop conditions.
   */
  guards?: boolean
  /** Called once, just before the action's click, key or text reaches the page: a failure before it changed nothing there. */
  onPerform?: () => void
}

const TICK_MS = 100
/**
 * How long a later candidate's match waits for an earlier one before it counts as drift: a page
 * still rendering shows some elements a moment before others (Gemini's prompt host before its
 * bubble, a menu still opening).
 */
const SETTLE_MS = 250
/** Lines with inner spacing collapsed and blank lines dropped: what an editor must preserve. */
const lineText = (s: string | null): string =>
  (s ?? '')
    .split('\n')
    .map((l) => l.replace(/[\s\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
const normalizeText = (s: string | null): string => (s ?? '').replace(/ /g, ' ').trim()
const drift = (message: string): ProviderError => new ProviderError('ui_drift', message)

type Baselines = Map<string, number>

export class UiEngine {
  readonly network: NetworkObserver
  private readonly drifted = new Set<string>()
  private readonly heldTexts = new Map<string, { text: string; since: number }>()

  // The three parameter properties of System 1 are plain fields here (`erasableSyntaxOnly`).
  private readonly page: Page
  readonly map: UiMap
  private readonly options: EngineOptions

  constructor(page: Page, map: UiMap, options: EngineOptions = {}) {
    this.page = page
    this.map = map
    this.options = options
    this.network = new NetworkObserver(page, map.network)
  }

  dispose(): void {
    this.network.dispose()
  }

  /** Resolve an element, waiting until one candidate has exactly one visible match (`many`: any). */
  async resolve(id: string, timeoutMs = this.options.defaultResolveMs ?? this.map.settings.resolveMs): Promise<Resolved> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const found = await this.tryResolve(id)
      if (found) return found
      if (Date.now() >= deadline)
        throw drift(`${this.map.provider}: no candidate of ${id} matched ${this.element(id).cardinality === 'many' ? 'any' : 'exactly one'} visible element`)
      await sleep(TICK_MS)
    }
  }

  /**
   * Resolve an element inside one given frame (for example, the frames of one embedded app),
   * instead of the first frame anywhere that matches. Undefined when nothing matches there.
   */
  async findIn(id: string, root: Frame | Locator): Promise<Resolved | undefined> {
    const detached = (): boolean => 'isDetached' in root && root.isDetached()
    if (detached()) return undefined
    return this.matchIn(id, this.element(id), root).catch((error: unknown) => {
      // A root that went away while it was searched is no match; the state is read again, never the error's words.
      if (detached() || this.page.isClosed()) return undefined
      throw error
    })
  }

  /**
   * The Procedure "attach text": paste `body` into the composer, which already holds `header`, and accept
   * what the site made of it: (a) the composer holds header and body, as text, or (b) it holds the header and
   * exactly one new chip (the map's `attach.chip`) whose label starts with the body's first characters, with
   * nothing still being added (`attach.adding`). Anything else, still unsettled at the map's
   * `attachWaitMs`, is a failure that says what the page held (counts only, never text).
   */
  async attachText(action: string, body: string, header: string, waitMs?: number): Promise<AttachOutcome> {
    const { attachLabelChars } = this.map.settings
    const attachWaitMs = waitMs ?? this.map.settings.attachWaitMs
    const spec = this.map.actions[action]
    if (!spec) throw new ProviderError('config_error', `${this.map.provider}: unknown action ${action}`)
    const { chip, adding: addingId, label: labelFrom } = attachBinding(this.map)
    const before = await this.count(chip)
    await this.act(action, { text: body })
    const input = (await this.resolve(spec.target)).locator
    const collapse = (s: string): string => s.replace(/[\s\u00a0]+/g, ' ').trim()
    const start = collapse(body).slice(0, attachLabelChars)
    let seen = ''
    let stuck = false
    for (const end = Date.now() + attachWaitMs; ; await sleep(TICK_MS)) {
      const adding = addingId !== undefined && (await this.count(addingId)) > 0
      const composer = lineText(await typedText(input))
      const chips = await this.tryResolve(chip)
      const labels = chips
        ? await chips.locator
            .filter({ visible: true })
            .evaluateAll((els, from) => els.map((el) => (from === 'text' ? (el as HTMLElement).innerText : el.getAttribute('aria-label')) ?? ''), labelFrom)
        : []
      const added = labels.length - before
      const named = labels.filter((label) => collapse(label).startsWith(start)).length
      if (!adding) {
        if (composer === lineText(header + body) && added === 0) return { outcome: 'text', chips: 0 }
        if (composer === lineText(header) && added === 1 && named >= 1) return { outcome: 'attachment', chips: added }
      }
      stuck = adding
      seen = `${adding ? 'an attachment is still being added' : 'no attachment is being added'}; the composer holds ${composer.length} characters (header ${lineText(header).length}, header and body ${lineText(header + body).length}); ${added} new chip(s), ${named} named by the body's first ${start.length} characters`
      if (Date.now() >= end) break
    }
    // The site's own failure (nm-4): say how much was pasted and what to change, counts only.
    const kb = Math.max(1, Math.round(Buffer.byteLength(body) / 1024))
    throw new ProviderError(
      'ui_drift',
      `${this.map.provider}: attach text failed: ${stuck ? 'the attachment was still being added' : 'neither the text nor one named attachment was found'} after ${attachWaitMs} ms (${seen}). The site did not finish taking an input of ${kb} KB as pasted text: ${stuck ? 'shorten the input, or raise timeouts.attach if the site is only slow' : 'shorten the input'}`,
      { attach: true },
    )
  }

  /** Number of visible matches of a `many` element (or 0/1 for a `one` element). */
  async count(id: string): Promise<number> {
    const found = await this.tryResolve(id)
    return found ? found.locator.filter({ visible: true }).count() : 0
  }

  /**
   * Report a stale element the driver found itself (a mode it could not reach, say), with drift
   * evidence, before the driver fails the turn as `ui_drift`.
   */
  async drift(element: string, kind: DriftEvent['kind'] = 'unresolved'): Promise<void> {
    await this.reportDrift(element, kind, -1)
  }

  /**
   * What each of an element's candidates finds now, where the element is looked for (its scope,
   * or every frame for `frames: any`), hidden matches counted apart from visible ones. Undefined
   * when its scope does not resolve, so nothing is counted in the wrong place.
   */
  async matches(id: string): Promise<CandidateMatches[] | undefined> {
    const spec = this.element(id)
    const roots: Array<Page | Locator | Frame> = []
    if (spec.frames === 'any') roots.push(...this.page.frames().filter((frame) => !frame.isDetached()))
    else if (spec.scope) {
      const scope = await this.tryResolve(spec.scope)
      if (!scope) return undefined
      roots.push(scope.locator)
    } else roots.push(this.page)
    const counts: CandidateMatches[] = []
    for (const candidate of spec.candidates) {
      let found = 0
      let shown = 0
      for (const root of roots) {
        found += await toLocator(root, candidate, this.map.locales, { includeHidden: true }).count()
        shown += await toLocator(root, candidate, this.map.locales).filter({ visible: true }).count()
      }
      counts.push({ found, shown })
    }
    return counts
  }

  /** The text of each visible match of an element, in page order, normalized; none when there is no match. */
  async texts(id: string): Promise<string[]> {
    const found = await this.tryResolve(id)
    return found ? (await found.locator.filter({ visible: true }).allInnerTexts()).map(normalizeText) : []
  }

  /**
   * Click the visible match at `index` (0-based, page order) of an element, after the map's guards. It checks nothing itself:
   * the caller verifies by reading what the click was for.
   */
  async clickMatch(id: string, index: number): Promise<void> {
    await this.checkGuards()
    const { locator } = await this.resolve(id)
    const matches = locator.filter({ visible: true })
    if ((await matches.count()) <= index) throw drift(`${this.map.provider}: ${id} has no match number ${index + 1} to click`)
    await this.click(matches.nth(index), id)
  }

  /** Evaluate a named state now. */
  async state(id: string): Promise<boolean> {
    return this.evaluate({ state: id }, new Map())
  }

  /** Whether a map state holds inside `root` only (the newest answer, say); its elements are looked for there. */
  async stateIn(id: string, root: Locator): Promise<boolean> {
    return this.evaluate({ state: id }, new Map(), root)
  }

  /**
   * Poll a condition until it holds; a timeout is a typed failure. `timeoutMs` is how long nothing may move: with `progress`,
   * every poll that reports progress (a page still loading) restarts it, and only `backstopMs` ends the wait regardless.
   */
  async waitFor(
    condition: Condition,
    timeoutMs: number,
    baselines: Baselines = new Map(),
    progress?: { active: () => Promise<boolean>; backstopMs: number },
  ): Promise<void> {
    const start = Date.now()
    let deadline = start + timeoutMs
    for (;;) {
      if (await this.evaluate(condition, baselines)) return
      const now = Date.now()
      if (progress && now < start + progress.backstopMs && (await progress.active().catch(() => true)))
        deadline = Math.max(deadline, Math.min(Date.now() + timeoutMs, start + progress.backstopMs))
      if (Date.now() >= deadline)
        throw new ProviderError(
          'timeout',
          `${this.map.provider}: condition not met within ${timeoutMs} ms${progress ? ' without progress' : ''}: ${JSON.stringify(condition)}`,
        )
      await sleep(TICK_MS)
    }
  }

  /** Text of an element, normalized (non-breaking spaces, outer whitespace). */
  async text(id: string): Promise<string> {
    const { locator } = await this.resolve(id)
    return normalizeText(await locator.innerText())
  }

  /**
   * Run an action: guards, resolve (candidates, then the fallback),
   * preconditions, the action itself, and its postcondition.
   */
  async act(id: string, args: ActArgs = {}, options: ActOptions = {}): Promise<void> {
    const spec = this.map.actions[id]
    if (!spec) throw new ProviderError('config_error', `${this.map.provider}: unknown action ${id}`)
    const guarded = options.guards !== false
    if (guarded) await this.checkGuards()
    const resolveMs = spec.timeouts?.resolveMs ?? this.options.defaultResolveMs ?? this.map.settings.resolveMs
    const verifyMs = spec.timeouts?.verifyMs ?? this.options.defaultVerifyMs ?? this.map.settings.verifyMs
    const baselines = await this.baselines(spec.verify)

    let target: Resolved | undefined
    try {
      target = await this.resolve(spec.target, resolveMs)
    } catch (error) {
      if (!(error instanceof ProviderError) || error.kind !== 'ui_drift') throw error
      if (guarded) await this.checkGuards()
      if (spec.fallback && options.allowFallback !== false) {
        const on = await this.resolve(spec.fallback.on, resolveMs)
        options.onPerform?.()
        await on.locator.press(spec.fallback.press)
        await this.verify(id, spec, verifyMs, baselines)
        return
      } else {
        await this.reportDrift(spec.target, 'unresolved', -1)
        throw error
      }
    }

    await this.require(target.locator, spec, resolveMs)
    options.onPerform?.()
    await this.perform(spec, target.locator, args, guarded)
    await this.verify(id, spec, verifyMs, baselines)
  }

  private async tryResolve(id: string): Promise<Resolved | undefined> {
    // Every wait here is generous and ends only on progress or a backstop: a page that was closed (a cancel, a crash) ends it at once, by its state.
    if (this.page.isClosed()) throw new ProviderError('session_broken', `${this.map.provider}: the page was closed`)
    const spec = this.element(id)
    if (spec.frames === 'any') {
      for (const frame of this.page.frames()) {
        // A frame can be replaced while it is searched (pages re-render their iframes).
        if (frame.isDetached()) continue
        const found = await this.matchIn(id, spec, frame).catch((error: unknown) => {
          if (frame.isDetached()) return undefined
          throw error
        })
        if (found) return found
      }
      return undefined
    }
    let root: Page | Locator = this.page
    if (spec.scope) {
      const scope = await this.tryResolve(spec.scope)
      if (!scope) return undefined
      root = scope.locator
    }
    return this.matchIn(id, spec, root)
  }

  private async matchIn(id: string, spec: ElementSpec, root: Page | Locator | Frame, settled = false): Promise<Resolved | undefined> {
    for (const [index, candidate] of spec.candidates.entries()) {
      const locator = toLocator(root, candidate, this.map.locales)
      const visible = locator.filter({ visible: true })
      const n = await visible.count()
      if (spec.cardinality === 'many' ? n === 0 : n !== 1) continue
      // A later candidate matched: the earlier ones are tried once more after the page settles.
      if (index > 0 && !settled) {
        await sleep(SETTLE_MS)
        return this.matchIn(id, spec, root, true)
      }
      const resolved = { locator: spec.cardinality === 'many' ? locator : visible, candidate: index }
      if (index > 0) await this.reportDrift(id, 'fallback', index, resolved.locator)
      return resolved
    }
    return undefined
  }

  private element(id: string): ElementSpec {
    const spec = this.map.elements[id]
    if (!spec) throw new ProviderError('config_error', `${this.map.provider}: unknown element ${id}`)
    return spec
  }

  /**
   * Report a stale map once per element and kind for this page, with a structural outline: of the
   * found element's parent on a fallback, of an unresolved element's scope, or else of the page
   * body, its side navigation folded. It names the page's path, and for an unresolved element what
   * each candidate found. Evidence that cannot be read is left out; it never fails the turn.
   */
  private async reportDrift(element: string, kind: DriftEvent['kind'], candidate: number, found?: Locator, readback?: ReadbackDiff): Promise<void> {
    if (!this.options.onDrift || this.drifted.has(`${kind}\0${element}`)) return
    this.drifted.add(`${kind}\0${element}`)
    const spec = this.map.elements[element]
    const scope = kind === 'unresolved' && spec?.scope ? await this.tryResolve(spec.scope).catch(() => undefined) : undefined
    const root = found ? found.first().locator('xpath=..') : scope?.locator
    const redact = (await this.options.redact?.().catch(() => [])) ?? []
    const outline = await outlineOf(root ?? this.page, found ? `parent of ${element}` : scope ? spec!.scope! : 'body', undefined, redact, {
      foldNavigation: !root,
    }).catch(() => undefined)
    const matches = kind === 'unresolved' && spec ? await this.matches(element).catch(() => undefined) : undefined
    const url = this.path()
    this.options.onDrift({
      provider: this.map.provider,
      element,
      kind,
      candidate,
      mapHash: this.map.hash,
      ...(url ? { url } : {}),
      ...(matches ? { matches } : {}),
      ...(outline ? { outline } : {}),
      ...(readback ? { readback } : {}),
    })
  }

  /** The page's path, never its query or fragment; undefined when its URL cannot be read. */
  private path(): string | undefined {
    try {
      return new URL(this.page.url()).pathname
    } catch {
      return undefined
    }
  }

  /** The map's `errors` conditions guard every action: a login surface or challenge stops it. Then what covers the page is dismissed. */
  private async checkGuards(): Promise<void> {
    await this.checkErrors('act')
    await this.dismissOverlays()
  }

  /** The map's `overlays`: each one that shows is dismissed by its action; whether any was. */
  private async dismissOverlays(): Promise<boolean> {
    let dismissed = false
    for (const rule of this.map.overlays) {
      if (!(await this.evaluate(rule.when, new Map()))) continue
      await this.act(rule.dismiss, {}, { guards: false })
      dismissed = true
    }
    return dismissed
  }

  /**
   * A click that ends by the map's `clickMs`. A target that stays covered that long is tried once more after an overlay of the
   * map was dismissed (it came while the click was on its way); otherwise it is the map's drift: the page has something the map
   * does not know. `again` is false for the dismissing click itself and for an irreversible one.
   */
  private async click(locator: Locator, id: string, options: { at?: { x: number; y: number }; again?: boolean } = {}): Promise<void> {
    const { clickMs } = this.map.settings
    try {
      await locator.click({ timeout: clickMs, ...(options.at ? { position: options.at } : {}) })
    } catch (error) {
      // Playwright's own class says the click ran out of time.
      if (!(error instanceof errors.TimeoutError)) throw error
      if (options.again !== false && (await this.dismissOverlays())) return this.click(locator, id, { ...options, again: false })
      throw drift(`${this.map.provider}: ${id} could not be clicked in ${clickMs} ms: something covers it, or it never held still`)
    }
  }

  /**
   * The map's error rules checked on a turn's answer once it is read (`on: answer`): the site
   * answered with its own usage limit, say. The turn was sent; the caller fails it with the rule's
   * kind and feature (ADR-0034). The rule's elements are looked for inside `answer` only, so the
   * same text in an earlier answer of the conversation never counts again.
   */
  async answerErrors(answer: Locator): Promise<void> {
    await this.checkErrors('answer', answer)
  }

  private async checkErrors(on: 'act' | 'answer', root?: Locator): Promise<void> {
    for (const rule of this.map.errors) {
      if ((rule.on ?? 'act') !== on) continue
      if (await this.evaluate(rule.when, new Map(), root)) {
        throw new ProviderError(
          rule.kind,
          rule.message ?? `${this.map.provider}: ${rule.kind} (${JSON.stringify(rule.when)})`,
          rule.feature ? { feature: rule.feature } : undefined,
        )
      }
    }
  }

  private async require(locator: Locator, spec: ActionSpec, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs
    for (const need of spec.require ?? []) {
      for (;;) {
        const ok = need === 'enabled' ? await locator.isEnabled() : await locator.isEditable()
        if (ok) break
        if (Date.now() >= deadline) throw drift(`${this.map.provider}: ${spec.target} is not ${need}`)
        await sleep(TICK_MS)
      }
    }
  }

  private async perform(spec: ActionSpec, locator: Locator, args: ActArgs, guarded: boolean): Promise<void> {
    // An irreversible click (a send) is made once: one that ran out of time may still have reached the Site.
    const again = guarded && spec.sideEffect !== 'irreversible'
    const click = (): Promise<void> => this.click(locator, spec.target, { ...(spec.at ? { at: spec.at } : {}), again })
    switch (spec.do) {
      case 'click':
        await click()
        return
      case 'press':
        await locator.press(spec.key ?? 'Enter')
        return
      case 'setFiles':
        await locator.setInputFiles(args.files ?? [])
        return
      case 'select':
        await locator.selectOption(args.value ?? '')
        return
      case 'clearText': {
        // A site can keep an unsent draft across page loads (Gemini in a login profile, live
        // 2026-10-17): it is removed before a turn types anything, and must read back empty.
        await click()
        await locator.press('ControlOrMeta+A')
        await locator.press('Delete')
        const value = await typedText(locator)
        if (lineText(value)) {
          const diff = readbackDiff('', value)
          await this.reportDrift(spec.target, 'readback', -1, locator, diff)
          throw new ProviderError(
            'ui_drift',
            `${this.map.provider}: ${spec.target} could not be cleared (${diff.readChars} characters, ${diff.readLines} lines still there)`,
          )
        }
        return
      }
      case 'insertText':
      case 'pasteText':
      case 'attachText': {
        const text = args.text ?? ''
        await click()
        // After anything already in the composer (a tool mention chip, or the prompt's header when this is its body).
        await locator.press('ControlOrMeta+End')
        const held = (await typedText(locator)).replace(/\n+$/, '')
        // A paste is one event the editor handles as one insertion (typing a 66 KB prompt into the live editor took 5.5 min);
        // an editor that does not handle it leaves it unprevented, and the text is typed instead.
        const pasted =
          spec.do !== 'insertText' &&
          (await locator.evaluate((el, pasting) => {
            const data = new DataTransfer()
            data.setData('text/plain', pasting)
            const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
            el.dispatchEvent(event)
            return event.defaultPrevented
          }, text))
        // Insert as text (no key events), so editor shortcuts never fire; then read back.
        if (!pasted) await this.page.keyboard.insertText(text)
        // What the site made of the paste is the Procedure's to judge (`attachText`), not a read-back of one text.
        if (spec.do === 'attachText') return
        const value = await typedText(locator)
        // Editors turn line breaks into paragraphs and may change spacing; the lines and
        // their characters must survive, after what the composer held (on its last line or on a new one).
        const whole = [held + text, `${held}\n${text}`].find((expected) => lineText(expected) === lineText(value))
        if (whole === undefined) {
          // Outlined with where it differs (never the text), so a composer that rewrites a paste can be read.
          const diff = readbackDiff(held + text, value)
          await this.reportDrift(spec.target, 'readback', -1, locator, diff)
          throw new ProviderError(
            'ui_drift',
            `${this.map.provider}: ${spec.target} readback differs from the inserted text (${diff.insertedChars} characters inserted, ${diff.readChars} read back; ${diff.insertedLines} lines against ${diff.readLines}; first difference at line ${diff.line}, offset ${diff.offset}: ${diff.inserted} against ${diff.read}${diff.truncated ? '; cut short' : ''})`,
          )
        }
      }
    }
  }

  private async verify(action: string, spec: ActionSpec, timeoutMs: number, baselines: Baselines): Promise<void> {
    try {
      await this.waitFor(spec.verify, timeoutMs, baselines)
    } catch (error) {
      await this.reportDrift(action, 'postcondition', -1)
      throw new ProviderError('ui_drift', `${this.map.provider}: ${action} did not reach its postcondition`, { cause: error })
    }
  }

  /** Counts that `countIncreased` and `network` compare against, taken before acting. */
  private async baselines(condition: Condition, into: Baselines = new Map()): Promise<Baselines> {
    if ('countIncreased' in condition) into.set(`count:${condition.countIncreased}`, await this.count(condition.countIncreased))
    else if ('network' in condition) into.set(`network:${condition.network}`, this.network.seen(condition.network))
    else if ('state' in condition) await this.baselines(this.map.states[condition.state]!, into)
    else if ('anyOf' in condition) for (const c of condition.anyOf) await this.baselines(c, into)
    else if ('allOf' in condition) for (const c of condition.allOf) await this.baselines(c, into)
    else if ('not' in condition) await this.baselines(condition.not, into)
    return into
  }

  /** A condition over the page; with `root`, its elements are looked for inside it only. */
  private async evaluate(condition: Condition, baselines: Baselines, root?: Locator): Promise<boolean> {
    const find = (id: string): Promise<Resolved | undefined> => (root ? this.findIn(id, root) : this.tryResolve(id))
    if ('visible' in condition) return (await find(condition.visible)) !== undefined
    if ('hidden' in condition) return (await find(condition.hidden)) === undefined
    if ('countIncreased' in condition) return (await this.count(condition.countIncreased)) > (baselines.get(`count:${condition.countIncreased}`) ?? 0)
    if ('countAtLeast' in condition) return (await this.count(condition.countAtLeast.of)) >= (await this.count(condition.countAtLeast.as))
    if ('network' in condition) {
      const open = this.map.network[condition.network]?.open
      const seen = this.network.seen(condition.network)
      return open ? seen > 0 : seen > (baselines.get(`network:${condition.network}`) ?? 0)
    }
    if ('url' in condition) return new RegExp(condition.url).test(this.page.url())
    if ('state' in condition) return this.evaluate(this.map.states[condition.state]!, baselines, root)
    if ('attr' in condition) {
      const found = await find(condition.attr.of)
      if (!found) return false
      const value = await found.locator.getAttribute(condition.attr.name)
      if (condition.attr.equals !== undefined) return value === condition.attr.equals
      if (condition.attr.matches !== undefined) return value !== null && new RegExp(condition.attr.matches).test(value)
      return (value !== null) === (condition.attr.present ?? true)
    }
    if ('stableTextMs' in condition) {
      const found = await this.tryResolve(condition.of)
      if (!found) return false
      const text = normalizeText(await found.locator.innerText())
      const now = Date.now()
      const last = this.heldTexts.get(condition.of)
      if (!last || last.text !== text) {
        this.heldTexts.set(condition.of, { text, since: now })
        return false
      }
      return now - last.since >= condition.stableTextMs
    }
    if ('anyOf' in condition) {
      for (const c of condition.anyOf) if (await this.evaluate(c, baselines, root)) return true
      return false
    }
    if ('allOf' in condition) {
      for (const c of condition.allOf) if (!(await this.evaluate(c, baselines, root))) return false
      return true
    }
    return !(await this.evaluate(condition.not, baselines, root))
  }
}
