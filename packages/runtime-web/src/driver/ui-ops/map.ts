// Ported from System 1 (tsuuanmi/system @ f199a277): packages/ui-ops/src/map.ts. Changes: packages/runtime-web/README.md.
/**
 * Load a Site's UI map (`ui/ui-map.v1.json`): check it against the schema, fill the `auth`, `composer` and `model`
 * bindings the file leaves out with their conventional ids, refuse a name that is not defined, and give the map its content
 * address. The ids the Procedures use are read from those bindings and nowhere else.
 */
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { type ContentId, contentId } from '../core/canonical.ts'
import { parse } from 'yaml'

export type Localized = Record<string, string>

export type Candidate = { testId: string } | { role: string; name?: Localized; exact?: boolean } | { label: Localized } | { text: Localized } | { css: string }

export type Condition =
  | { visible: string }
  | { hidden: string }
  | { countIncreased: string }
  /** `ui-map@1.7`: at least as many matches of `of` as of `as`. */
  | { countAtLeast: { of: string; as: string } }
  | { attr: { of: string; name: string; equals?: string; matches?: string; present?: boolean } }
  | { url: string }
  | { network: string }
  | { state: string }
  | { stableTextMs: number; of: string }
  | { anyOf: Condition[] }
  | { allOf: Condition[] }
  | { not: Condition }

export interface ElementSpec {
  description?: string
  /** `any` searches every frame (a report rendered in an iframe); such elements take no scope. */
  frames?: 'main' | 'any'
  scope?: string
  cardinality?: 'one' | 'many'
  candidates: Candidate[]
}

export type SideEffect = 'none' | 'reversible' | 'irreversible'

export interface ActionSpec {
  description?: string
  do: 'click' | 'insertText' | 'pasteText' | 'attachText' | 'clearText' | 'press' | 'setFiles' | 'select'
  target: string
  key?: string
  /** Where a click lands on its target, from the target's top-left corner (`ui-map@1.12`); absent, its centre. */
  at?: { x: number; y: number }
  require?: Array<'enabled' | 'editable'>
  fallback?: { press: string; on: string }
  verify: Condition
  sideEffect: SideEffect
  timeouts?: { resolveMs?: number; verifyMs?: number }
}

export interface NetworkPattern {
  url: string
  method?: string
  status?: number
  contentType?: string
  open?: boolean
  header?: { name: string; equals?: string }
}

/** What the Site puts over its page that is no part of a request (`ui-map@1.12`): while `when` holds, the `dismiss` action removes it. */
export interface OverlayRule {
  when: Condition
  dismiss: string
}

export interface ErrorRule {
  when: Condition
  kind: 'challenge' | 'reauth_required' | 'quota_exhausted' | 'invalid_input' | 'provider_stalled' | 'network' | 'session_broken'
  message?: string
  /** The account feature a `quota_exhausted` rule's limit applies to (`ui-map@1.4`, ADR-0034); none means the whole account. */
  feature?: string
  /**
   * When the rule is checked (`ui-map@1.4`): before every action (`act`, the default), or on a turn's
   * answer once it is read (`answer`: the site answered with its limit, so the turn was sent).
   */
  on?: 'act' | 'answer'
}

/** The site's own clocks (`ui-map@1.5`), milliseconds; a map without `settings` gets the defaults. */
export interface UiSettings {
  /** How long the mode switch may take to render before the mode counts as unknown. */
  modeReadyMs: number
  /** How long the mode the switch shows must hold before it is trusted. */
  modeSettleMs: number
  /** A prompt's inputs shorter than this stay in its one part (`ui-map@1.6`): no attachment is made of a short text. */
  attachMinChars: number
  /** `ui-map@1.10`: the most bytes of one prompt the site's chat takes. */
  maxPromptBytes: number
  /** How long a pasted body may take to settle, as text in the composer or as one finished chip. */
  attachWaitMs: number
  /** How many of the body's first characters (whitespace collapsed) a chip's label must start with. */
  attachLabelChars: number
  /** How long a logged-out home must stay before it counts as signed out (`ui-map@1.7`; the app may paint it before its session loads). */
  signedOutHoldMs: number
  /** How long a sent prompt may take to show as a new user turn before the send is unknown. */
  sendAckMs: number
  /** The wait for an answer: polling interval, how long its text must hold, and its deadline. */
  answerPollMs: number
  answerStableMs: number
  /** How long nothing may move: no answer text change, no running marker, no new turn. Progress restarts it (`ui-map@1.8`). */
  answerTimeoutMs: number
  /** The wide backstop of the whole wait for an answer, progress or not (`ui-map@1.8`). */
  answerBackstopMs: number
  /** How long a page may show nothing of the app before it reads as unknown; a page still loading is waited for to `loadBackstopMs` (`ui-map@1.8`). */
  readyMs: number
  loadBackstopMs: number
  /** An element's resolution and a click, when the action sets none. */
  resolveMs: number
  clickMs: number
  /** A verify condition, when the action sets none. */
  verifyMs: number
}
export const DEFAULT_SETTINGS: UiSettings = {
  modeReadyMs: 60_000,
  modeSettleMs: 600,
  attachMinChars: 4000,
  maxPromptBytes: 200 * 1024,
  attachWaitMs: 120_000,
  attachLabelChars: 24,
  signedOutHoldMs: 3000,
  sendAckMs: 60_000,
  answerPollMs: 250,
  answerStableMs: 1500,
  answerTimeoutMs: 30 * 60_000,
  answerBackstopMs: 6 * 3_600_000,
  readyMs: 120_000,
  loadBackstopMs: 30 * 60_000,
  resolveMs: 15_000,
  clickMs: 30_000,
  verifyMs: 30_000,
}

/** The site itself (`ui-map@1.7`). */
export interface UiSite {
  origin: string
  /** `ui-map@1.10`: the provider's name as a stored conversation records it; absent, the map's `provider`. */
  name?: string
  /** `ui-map@1.14`: the Site's Provider (GLOSSARY), the company its Accounts sign in with (`openai`, `google`); the map's own `provider` is the driver's name for the Site. */
  provider?: string
  /** `ui-map@1.10`: the capabilities every Account of the site offers (`web.search`); a map grants no Role and no Tier. */
  abilities?: string[]
  /** `ui-map@1.10`: the path of the page a new chat starts on; absent, `/`. */
  homePath?: string
  /** `ui-map@1.12`: the query that page is opened with, for a Site that takes its interface language there (`hl=en`); absent, none. */
  homeQuery?: string
  /** The action that enters a temporary chat; absent, the site has none. */
  temporaryChat?: { action: string }
  /** The domains whose cookies an import keeps. */
  cookieDomains?: string[]
  /** A regular expression over the Power status text; its groups are the level's name, its position and the total. */
  powerReading?: string
}

/** The site's modes (`ui-map@1.7`): an absent `modes` means the site has none. */
export interface UiModes {
  /** The element that shows the mode; absent at the deadline the mode is unverified. */
  switch: string
  /** The state that must hold. */
  required: string
  /** States that must not hold, refused before a send. */
  forbidden?: string[]
  /** The action that moves to the required mode. */
  select?: string
}

/** How a pasted text that the site turns into an attachment shows (`ui-map@1.7`); absent, the engine's defaults (see `attachBinding`). */
export interface UiAttach {
  /** The element of one finished attachment, one match each. */
  chip: string
  /** The element that shows while one is being added; absent, the Site shows none. */
  adding?: string
  /** Where a chip's label (the start of the pasted text) is read: its `aria-label` (default) or its own text. */
  label?: 'aria-label' | 'text'
}

/** How an answer is found and read (`ui-map@1.7`); a map without `answer` lists nothing. */
export interface UiAnswer {
  turn?: string
  userTurn?: string
  container?: 'self' | 'parent'
  prefix?: string
  running?: string
  done?: string
  /** A state looked for inside the newest answer, on every poll. */
  error?: string
  code?: string
  codeLabel?: string
  /** Literal strings the site leaks into its visible text: removed where they sit at the very start or end of an output. */
  leakedTokens: string[]
  /** The Site shows a fence's name nowhere (`ui-map@1.13`): exactly as many code blocks as outputs asked are those outputs, in the order asked. */
  blocksInOrder?: boolean
}
const DEFAULT_ANSWER: UiAnswer = { leakedTokens: [] }

type BindingKind = 'state' | 'action' | 'element'

/**
 * The ids the Procedures read, by section: each key's kind and the conventional id a map that does not name it gets
 * (`ui-map@1.10`). The schema describes each key; this is the only place that spells the ids.
 */
export const BINDING_TABLE = {
  auth: {
    signedIn: ['state', 'auth.signed-in'],
    signedOut: ['state', 'auth.signed-out'],
    loginPage: ['state', 'auth.login-page'],
    challenge: ['state', 'auth.challenge'],
    errorPage: ['state', 'site.error-page'],
  },
  composer: {
    input: ['element', 'composer.input'],
    clear: ['action', 'composer.clear'],
    insert: ['action', 'composer.insert'],
    attach: ['action', 'composer.attach'],
    send: ['action', 'composer.send'],
  },
  model: {
    open: ['action', 'model.open'],
    close: ['action', 'model.close'],
    showModels: ['action', 'model.show-models'],
    menu: ['element', 'model.menu'],
    option: ['element', 'model.option'],
    selected: ['element', 'model.selected'],
    power: ['element', 'model.power'],
    powerStatus: ['element', 'model.power-status'],
  },
} as const satisfies Record<string, Record<string, readonly [BindingKind, string]>>

type Section<S extends keyof typeof BINDING_TABLE> = Record<keyof (typeof BINDING_TABLE)[S], string>

/** The states that tell what the page is: `signedIn` (the app shows), `signedOut`, `loginPage`, `challenge`, `errorPage`. */
export type UiAuth = Section<'auth'>
/** The composer: its `input` element and the actions that `clear` it, `insert` text, `attach` text and `send`. */
export type UiComposer = Section<'composer'>
/** The model menu: the actions that `open` and `close` it and, when the list is a second view, `showModels`; its `menu`, each `option`, the `selected` one, and the Power slider with its status. */
export type UiModel = Section<'model'>

export interface UiMap {
  schema: `ui-map@1.${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14}`
  provider: string
  uiRevision: string
  locales: string[]
  settings: UiSettings
  answer: UiAnswer
  /** Always complete after load: what the file does not name is the conventional id (`BINDING_TABLE`). */
  auth: UiAuth
  composer: UiComposer
  model: UiModel
  site?: UiSite
  modes?: UiModes
  attach?: UiAttach
  elements: Record<string, ElementSpec>
  actions: Record<string, ActionSpec>
  network: Record<string, NetworkPattern>
  states: Record<string, Condition>
  overlays: OverlayRule[]
  errors: ErrorRule[]
  /** Content address of the map, recorded with drift evidence and diagnostics. */
  hash: ContentId
  /** The names of the `settings` the file itself set (`settings` also holds the defaults for the rest); a copy of the map keeps them. Part of `hash`: two files that differ only in which clocks they set get different hashes. */
  fileSettings?: Array<keyof UiSettings>
}

let validator: ValidateFunction | undefined

/**
 * Check a map against `ui/ui-map.v1.json`. System 1 asked its schema registry for
 * `ui-map@1.0` (all of Ajv, with its `format` checks); here only this one schema is compiled,
 * without format checks (`uiRevision` is not checked to be a date).
 */
function assertMap(value: unknown): void {
  if (!validator) {
    const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false })
    validator = ajv.compile(JSON.parse(readFileSync(new URL('../../../ui/ui-map.v1.json', import.meta.url), 'utf8')) as object)
  }
  if (!validator(value)) {
    // The first error only: a wrong version makes hundreds, and the first names the cause.
    const [first, ...more] = validator.errors!
    throw new Error(`ui-map@1.0: ${new Ajv2020().errorsText([first!])}${more.length ? ` (and ${more.length} more)` : ''}`)
  }
}

/** The `auth`, `composer` and `model` sections as the file wrote them, whole: a key it leaves out is the conventional id. */
function withDefaults(written: Partial<Record<keyof typeof BINDING_TABLE, Record<string, string>>>): { auth: UiAuth; composer: UiComposer; model: UiModel } {
  const fill = (section: keyof typeof BINDING_TABLE): Record<string, string> =>
    Object.fromEntries(Object.entries(BINDING_TABLE[section]).map(([key, [, id]]) => [key, written[section]?.[key] ?? id]))
  return {
    auth: fill('auth') as UiAuth,
    composer: fill('composer') as UiComposer,
    model: fill('model') as UiModel,
  }
}

function references(map: Omit<UiMap, 'hash'>, written: Partial<Record<keyof typeof BINDING_TABLE, Record<string, string>>>): string[] {
  const missing: string[] = []
  const element = (id: string, where: string): void => {
    if (!map.elements[id]) missing.push(`${where}: unknown element ${id}`)
  }
  const pattern = (source: string | undefined, where: string): void => {
    try {
      if (source) new RegExp(source)
    } catch {
      missing.push(`${where}: not a regular expression`)
    }
  }
  const walk = (c: Condition, where: string): void => {
    if ('visible' in c) element(c.visible, where)
    else if ('hidden' in c) element(c.hidden, where)
    else if ('countIncreased' in c) element(c.countIncreased, where)
    else if ('countAtLeast' in c) {
      element(c.countAtLeast.of, where)
      element(c.countAtLeast.as, where)
    } else if ('attr' in c) {
      element(c.attr.of, where)
      pattern(c.attr.matches, `${where}.attr.matches`)
    } else if ('stableTextMs' in c) element(c.of, where)
    else if ('network' in c) {
      if (!map.network[c.network]) missing.push(`${where}: unknown network signal ${c.network}`)
    } else if ('state' in c) {
      if (!map.states[c.state]) missing.push(`${where}: unknown state ${c.state}`)
    } else if ('anyOf' in c) c.anyOf.forEach((x) => walk(x, where))
    else if ('allOf' in c) c.allOf.forEach((x) => walk(x, where))
    else if ('not' in c) walk(c.not, where)
  }
  for (const [id, e] of Object.entries(map.elements)) if (e.scope) element(e.scope, `elements.${id}.scope`)
  for (const [id, a] of Object.entries(map.actions)) {
    element(a.target, `actions.${id}.target`)
    if (a.fallback) element(a.fallback.on, `actions.${id}.fallback`)
    walk(a.verify, `actions.${id}.verify`)
  }
  for (const [id, s] of Object.entries(map.states)) walk(s, `states.${id}`)
  map.errors.forEach((e, i) => walk(e.when, `errors[${i}]`))
  map.overlays.forEach((o, i) => walk(o.when, `overlays[${i}]`))
  const action = (id: string | undefined, where: string): void => {
    if (id && !map.actions[id]) missing.push(`${where}: unknown action ${id}`)
  }
  const state = (id: string | undefined, where: string): void => {
    if (id && !map.states[id]) missing.push(`${where}: unknown state ${id}`)
  }
  action(map.site?.temporaryChat?.action, 'site.temporaryChat')
  map.overlays.forEach((o, i) => action(o.dismiss, `overlays[${i}]`))
  if (map.modes) {
    element(map.modes.switch, 'modes.switch')
    state(map.modes.required, 'modes.required')
    for (const id of map.modes.forbidden ?? []) state(id, 'modes.forbidden')
    action(map.modes.select, 'modes.select')
  }
  if (map.attach) {
    element(map.attach.chip, 'attach.chip')
    if (map.attach.adding) element(map.attach.adding, 'attach.adding')
  }
  const { answer } = map
  for (const [key, id] of [
    ['turn', answer.turn],
    ['userTurn', answer.userTurn],
    ['code', answer.code],
    ['codeLabel', answer.codeLabel],
  ] as const)
    if (id) element(id, `answer.${key}`)
  for (const [key, id] of [
    ['running', answer.running],
    ['done', answer.done],
    ['error', answer.error],
  ] as const)
    state(id, `answer.${key}`)
  // An id the file names itself must exist, even where the Procedures could do without it: a dangling name fails closed.
  for (const [section, keys] of Object.entries(BINDING_TABLE)) {
    for (const [key, [kind]] of Object.entries(keys)) {
      const id = written[section as keyof typeof BINDING_TABLE]?.[key]
      if (id === undefined) continue
      const defined = kind === 'state' ? map.states : kind === 'action' ? map.actions : map.elements
      if (!defined[id]) missing.push(`${section}.${key}: unknown ${kind} ${id}`)
    }
  }
  pattern(answer.prefix, 'answer.prefix')
  pattern(map.site?.powerReading, 'site.powerReading')
  return missing
}

/** Parse and validate a map (YAML or JSON text), then fill its bindings; a dangling reference is refused. */
export function loadUiMap(text: string): UiMap {
  const raw = parse(text) as Record<string, unknown>
  assertMap(raw)
  const file = raw as unknown as Omit<
    UiMap,
    'hash' | 'settings' | 'answer' | 'auth' | 'composer' | 'model' | 'actions' | 'network' | 'states' | 'errors' | 'overlays'
  > &
    Partial<UiMap>
  const written = { auth: file.auth, composer: file.composer, model: file.model }
  const map = {
    schema: file.schema,
    provider: file.provider,
    uiRevision: file.uiRevision,
    locales: file.locales,
    settings: { ...DEFAULT_SETTINGS, ...file.settings },
    answer: { ...DEFAULT_ANSWER, ...file.answer },
    ...withDefaults(written),
    ...(file.site ? { site: file.site } : {}),
    ...(file.modes ? { modes: file.modes } : {}),
    ...(file.attach ? { attach: file.attach } : {}),
    elements: file.elements,
    actions: file.actions ?? {},
    network: file.network ?? {},
    states: file.states ?? {},
    errors: file.errors ?? [],
    overlays: file.overlays ?? [],
  }
  const missing = references(map, written)
  if (missing.length) throw new Error(`UI map ${map.provider} has dangling references: ${missing.join('; ')}`)
  const fileSettings = (Object.keys(file.settings ?? {}) as Array<keyof UiSettings>).sort()
  return { ...map, fileSettings, hash: contentId({ ...map, fileSettings }) }
}

/** The `settings` the map's file itself set, as `loadUiMap` read it: `map.settings` also holds the defaults for the rest. A map not made by `loadUiMap` has none. */
export function fileSettings(map: Pick<UiMap, 'fileSettings'>): ReadonlyArray<keyof UiSettings> {
  return map.fileSettings ?? []
}

/** The page a new chat starts on, at `origin` (the Site's own unless an Account or a test gives another): the map's `site.homePath` and `site.homeQuery`. */
export function homeUrl(map: Pick<UiMap, 'site'>, origin: string = map.site!.origin): string {
  const { homePath, homeQuery } = map.site!
  return `${origin}${homePath ?? '/'}${homeQuery ? `?${homeQuery}` : ''}`
}

const ATTACH_DEFAULTS = { chip: 'composer.attachment', adding: 'composer.attachment-adding' }

/**
 * The elements and the label source an attachment chip is read by: the map's `attach`, else the ChatGPT-shaped defaults.
 * A map with its own `attach` and no `adding` has none: its Site shows nothing while a paste is taken.
 */
export function attachBinding(map: Pick<UiMap, 'attach'>): { chip: string; adding: string | undefined; label: 'aria-label' | 'text' } {
  if (!map.attach) return { ...ATTACH_DEFAULTS, label: 'aria-label' }
  return { chip: map.attach.chip, adding: map.attach.adding, label: map.attach.label ?? 'aria-label' }
}
