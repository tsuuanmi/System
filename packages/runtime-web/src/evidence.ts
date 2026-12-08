/**
 * The evidence record of one `web` attempt (WW1): a small JSON file made before Chrome
 * launches and rewritten, atomically, at every stage start and end, so a failed or killed attempt
 * still shows which stage it reached. The Runtime stores it as the attempt's partial output (and
 * in its log), where System's records keep it. It holds counts, times and versions: no cookie,
 * token, prompt or answer text.
 */
import type { ProviderErrorKind } from './driver/index.ts'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

interface StageRecord {
  stage: string
  status: 'started' | 'ok' | 'failed'
  /** Milliseconds from the start of the attempt. */
  startedMs: number
  elapsedMs?: number
  /** The first line of the failure. */
  error?: string
}

interface EvidenceData {
  schema: 'web-evidence@1'
  /** The attempt and the Account, when the request is an attempt's. */
  attempt?: string
  account?: string
  /** Chrome's version as the Account reports it. */
  chrome?: string | undefined
  uiMap: { revision: string; hash: string }
  launchTimeoutSeconds?: number
  viewport?: { width: number; height: number }
  /** The pages the Account's Chrome came up with, how many were confirmed closed since (inherited, then late), and how many late ones would not close: the browser's, so shared by the attempts that ran at the same time. */
  pages?: { initial: number; closedInherited: number; closedLate: number; closeFailed: number }
  /** Whether another attempt had a tab of the Account's Chrome when this one took its own. */
  sharedBrowser?: boolean
  /** How long the attempt waited for the Account's other attempts to finish composing, in milliseconds. */
  composeWaitMs?: number
  /** True from the moment the send is attempted: a click that threw may still have sent, so a retry must not assume it did not. */
  promptSendAttempted: boolean
  /** True only once the page shows a user turn for the prompt: the site has it. False with `promptSendAttempted` is unknown, not "not sent". */
  promptSubmitted: boolean
  /** What the page showed after a send whose outcome was unknown. */
  send?: {
    urlBefore?: string
    urlAfter?: string
    composerChars?: number | null
    requiredMode?: boolean
    forbiddenMode?: string
  }
  /** What the site made of the prompt's body: text in the composer, or attachment chips and how many; none for a one-part prompt. */
  attach?: { outcome: 'text' | 'attachment'; chips: number }
  /** How each required output was filled: from the rendered block that carries its name, or (the site showed the fences as text) the answer's rendered text (WW5d; `joined` when a fence line had to be taken apart from the line next to it). `text`, the Markdown of the removed driver's Copy, is in older records only. */
  filled?: Record<string, 'block' | 'text' | 'rendered' | 'joined' | 'order'>
  /** How many code blocks the page rendered in the answer: none with outputs filled from the text means the Site showed the fences as text, not the answer inside one block. */
  blocks?: number
  /** Per output, each leaked token removed from its edges, once per removal (WW6b: the UI map's `answer.leakedTokens`); only outputs that had one. */
  stripped?: Record<string, string[]>
  /** The model and Power level the page showed before anything was selected, read and never set (WW8a); null when unreadable or the Site has no such control. */
  model?: string | null
  powerBefore?: string | null
  /** Why the Site was opened once more before anything was typed, when it was: the page came up without the model menu, or its chat could not be entered. */
  reloaded?: 'model menu' | 'chat'
  /** The model the request asked for, as the page showed it once selected. */
  modelSelected?: string
  /** The tier the step asked (the middle one when it asked none), the number of Power levels the menu showed, and the level shown once it was selected (WW8b); each set when known, `power` only after the read-back. */
  powerTarget?: 'economy' | 'standard' | 'frontier'
  powerLevels?: number
  power?: string
  /** Characters of the answer outside its output blocks, whitespace ignored (WW5c). */
  outsideChars?: number
  /** How the wait for the answer ended: it finished, the site showed its own error in its place, or the time ran out (WW6a). */
  waitEnded?: 'done' | 'site error' | 'timeout'
  /** True when the newest answer held the site's own error ("This response couldn’t load"): sent, nothing answered. */
  siteError?: true
  stages: StageRecord[]
  lastCompleted?: string
  failedStage?: string
  /** The kind of the driver's error that ended the attempt (`ProviderError.kind`), when one did. */
  failedKind?: ProviderErrorKind
  /** Why the page could not be captured, when it could not (the original failure is the stage's). */
  diagnosticsError?: string
}

export interface Evidence {
  data: EvidenceData
  begin(stage: string): void
  end(stage: string, error?: string): void
  /** Merge facts and write the file. */
  set(facts: Partial<EvidenceData>): void
  json(): string
  /** Resolves when every write so far has reached the disk (or failed). */
  settled(): Promise<void>
}

export function createEvidence(
  file: string | undefined,
  initial: Omit<EvidenceData, 'schema' | 'promptSendAttempted' | 'promptSubmitted' | 'stages'>,
  now: () => number = Date.now,
  log: (line: string) => void = () => {},
): Evidence {
  const origin = now()
  const data: EvidenceData = { schema: 'web-evidence@1', ...initial, promptSendAttempted: false, promptSubmitted: false, stages: [] }
  let writing: Promise<void> = Promise.resolve()
  const flush = (): void => {
    if (file === undefined) return
    const text = JSON.stringify(data)
    // In the order made; the record is also kept in memory and stored at the end, so a full disk must not end the attempt.
    writing = writing
      .then(() => writeFileAtomic(file, text, { mode: 0o600 }))
      .catch((error) => log(`evidence ${file}: cannot write: ${error instanceof Error ? error.message : String(error)}`))
  }
  flush()
  return {
    data,
    begin(stage) {
      // A stage that runs again (the same name twice) is one stage, not two.
      if (!data.stages.some((s) => s.stage === stage)) data.stages.push({ stage, status: 'started', startedMs: now() - origin })
      flush()
    },
    end(stage, error) {
      const record = data.stages.find((s) => s.stage === stage)
      if (record) {
        record.status = error === undefined ? 'ok' : 'failed'
        record.elapsedMs = now() - origin - record.startedMs
        if (error !== undefined) record.error = error
      }
      if (error === undefined) data.lastCompleted = stage
      else data.failedStage ??= stage
      flush()
    },
    set(facts) {
      Object.assign(data, facts)
      flush()
    },
    json: () => JSON.stringify(data),
    settled: () => writing,
  }
}
