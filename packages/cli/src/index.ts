/**
 * The command-line route of the client contract: `system <operation> [--<parameter> <value>]...`.
 *
 * No command is named here. The operations come from the table in `@system/api`, the flags of a command from the
 * schema of its parameters, and the help from the same schema, so this route cannot offer an operation the MCP server
 * lacks. The CLI refuses only what it cannot send, and the Host validates the parameters. A repeated read is the one
 * exception: the CLI validates it too, to fill in its defaults and to bound the whole wait, and sends it again when the
 * Host answers late.
 *
 * Exit status: 0 done; 1 the Host refused or failed the operation; 2 usage; 3 not connected;
 * the table declares additional outcome statuses for repeated reads.
 */
import { readFile } from 'node:fs/promises'
import { ApiError, errorLine, operationNames, operations, type Operation, type OperationName } from '@system/api'
import { ANSWER_LIMIT_MS } from '@system/api/socket'
import { z } from 'zod'
import { isPair, isSeq, parseDocument, visit, type Node } from 'yaml'

export interface Io {
  /** Ask the Host for one operation: the result, or a rejection with an `ApiError`. `timeoutMs` is how long to wait for the answer, where the operation bounds it. */
  call(name: OperationName, params: unknown, timeoutMs?: number): Promise<unknown>
  stdout(text: string): void
  stderr(text: string): void
  /** All of standard input, for `--<parameter> -`. A value that is not an object is taken without its final newline. */
  readStdin(): Promise<string>
}

interface Flag {
  name: string
  type: string
  /** The type of the values of an `array`. */
  items?: string
  required: boolean
  default?: unknown
  maximum?: number
  description?: string
}

/** How much longer than the wait it asks for a call of a repeated read has: the Host may answer only when that wait ends. */
const ANSWER_MARGIN_MS = 2000

class Usage extends Error {}

/** The flags of an operation, read from the JSON Schema of its parameters. */
function flagsOf(name: OperationName): Flag[] {
  const schema = z.toJSONSchema(operations[name].params, { io: 'input' }) as { properties?: Record<string, Record<string, unknown>>; required?: string[] }
  return Object.entries(schema.properties ?? {}).map(([flag, property]) => ({
    name: flag,
    type: typeof property.type === 'string' ? property.type : property.const !== undefined ? typeof property.const : 'string',
    items: (property.items as { type?: string } | undefined)?.type,
    required: schema.required?.includes(flag) ?? false,
    default: property.default,
    maximum: typeof property.maximum === 'number' ? property.maximum : undefined,
    description: typeof property.description === 'string' ? property.description : undefined,
  }))
}

function convert(flag: Flag, value: string): unknown {
  if (flag.type === 'array') return value.trim() === '' ? [] : value.split(',').map((one) => convert({ ...flag, type: flag.items ?? 'string' }, one.trim()))
  if (flag.type === 'boolean') {
    if (!['true', 'false', ''].includes(value.trim())) throw new Usage(`--${flag.name} takes true or false, not ${JSON.stringify(value)}`)
    return value.trim() === 'true'
  }
  if (flag.type !== 'number' && flag.type !== 'integer') return value
  const number = Number(value)
  if (value.trim() === '' || !Number.isFinite(number)) {
    const bound = flag.maximum === undefined ? '' : ` up to ${flag.maximum}`
    throw new Usage(`--${flag.name} takes a number${bound}, not ${JSON.stringify(value)}`)
  }
  return number
}

function overview(): string {
  const width = Math.max(...operationNames.map((name) => name.length))
  return [
    'Usage: system <operation> [--<parameter> <value>]...',
    '       system help [<operation>]',
    '',
    'An operation is written work.submit or work submit. `--<parameter> -` reads that value from standard input.',
    'The result is printed as JSON. Exit status: 0 done, 1 the Host refused the operation, 2 usage, 3 not connected; additional outcome statuses are in the operation help.',
    '',
    'Operations:',
    ...operationNames.map((name) => `  ${name.padEnd(width)}  ${operations[name].summary}`),
    '',
  ].join('\n')
}

function detail(name: OperationName): string {
  const flags = flagsOf(name)
  const lines = [`system ${name.replace('.', ' ')}`, '', operations[name].summary, '', 'Parameters:']
  if (flags.length === 0) lines.push('  (none)')
  for (const flag of flags) {
    const notes = flag.required ? 'required' : flag.default !== undefined ? `default ${JSON.stringify(flag.default)}` : 'optional'
    lines.push(`  --${flag.name} <${flag.items === undefined ? flag.type : `${flag.items},...`}>  (${notes})${flag.description ? `  ${flag.description}` : ''}`)
  }
  if (flags.some((flag) => flag.type === 'object')) lines.push('Object parameters read a YAML map from a file, or from standard input with -.')
  lines.push('')
  return lines.join('\n')
}

/** `work.submit` or `work submit` at the front of `args`: the operation and the arguments after it. */
function resolve(args: string[]): { name: OperationName; rest: string[] } {
  const [first = '', second = ''] = args
  if (Object.hasOwn(operations, first)) return { name: first as OperationName, rest: args.slice(1) }
  const joined = `${first}.${second}`
  if (!second.startsWith('-') && Object.hasOwn(operations, joined)) return { name: joined as OperationName, rest: args.slice(2) }
  throw new Usage(
    `unknown operation ${JSON.stringify(
      args
        .filter((arg) => !arg.startsWith('-'))
        .slice(0, 2)
        .join(' ') || first,
    )}; the operations are ${operationNames.join(', ')}`,
  )
}

/**
 * The value of a YAML text. A plain value, also an empty one, with a comment after it on its line is refused: a space
 * and `#` end the value, so what the writer may have meant as text would be dropped. So is a plain value that begins on a
 * line below such a comment: its first line may be the one that is dropped.
 */
function readYaml(text: string): unknown {
  const document = parseDocument(text)
  // Before the errors, because a cut in the middle of a text also leaves lines that do not parse.
  visit(document, {
    Scalar(_key, node, ancestors) {
      if (node.type !== 'PLAIN' || !node.range) return
      let end = node.range[1]
      const after = /[ \t]*(?:,[ \t]*)?#/y
      after.lastIndex = end
      // From the key, or the item before, to the value: its `:` or `-`, a tag or an anchor, and comments.
      const parent = ancestors.at(-1)
      const from = isPair(parent)
        ? (parent.key as Node | null)?.range?.[1]
        : isSeq(parent)
          ? ((parent.items[parent.items.indexOf(node) - 1] as Node | undefined)?.range?.[2] ?? parent.range?.[0])
          : undefined
      const above = from === undefined ? null : /^[ \t]*[:-][ \t]+(?:[!&]\S*[ \t]+)*#/m.exec(text.slice(from, node.range[0]))
      if (above) end = from! + above.index + above[0].length
      else if (!after.test(text)) return
      const path = ancestors.flatMap((parent, index): PropertyKey[] => {
        if (isPair(parent)) return [String(parent.key)]
        return isSeq(parent) ? [parent.items.indexOf(ancestors[index + 1] ?? node)] : []
      })
      const line = text.slice(0, end).split('\n').length
      // Quoted, a number, a boolean or an empty value would become a text.
      const advice =
        !above && node.source && typeof node.value === 'string'
          ? 'Quote the value, or write it as a block with |; a comment can stand on a line of its own'
          : 'Move the comment to a line of its own; only where the # belongs to a text, quote the whole text'
      throw new Error(`${z.core.toDotPath(path) || 'the text'} on line ${line} is cut at a comment: # after a space begins one. ${advice}`)
    },
  })
  if (document.errors[0]) throw document.errors[0]
  for (const warning of document.warnings) process.emitWarning(warning)
  return document.toJS()
}

async function parameters(name: OperationName, args: string[], io: Io): Promise<Record<string, unknown>> {
  const flags = flagsOf(name)
  const given: Record<string, unknown> = {}
  let fromStdin: string | undefined
  for (let index = 0; index < args.length; index += 2) {
    const arg = args[index]!
    const flag = flags.find((candidate) => `--${candidate.name}` === arg)
    if (!flag) {
      // The contract may say of a parameter what to give in its place.
      const said = operations[name].params.safeParse({ [arg.replace(/^--/, '')]: '' }).error?.issues.find(({ code }) => code === 'unrecognized_keys')?.message
      const instead = said && !said.startsWith('Unrecognized key') ? said : `the flags are ${flags.map((known) => `--${known.name}`).join(', ')}`
      throw new Usage(`unknown flag ${JSON.stringify(arg)} for ${name}; ${instead}`)
    }
    const value = args[index + 1]
    if (value === undefined) throw new Usage(`${arg} needs a value`)
    if (Object.hasOwn(given, flag.name))
      throw new Usage(`${arg} is given twice; give it once${flag.type === 'array' ? ', with commas between its values' : ''}`)
    if (value === '-') {
      if (fromStdin !== undefined) throw new Usage(`${arg} - cannot read standard input: ${fromStdin} - has read it already`)
      fromStdin = arg
    }
    if (flag.type === 'object') {
      const source = value === '-' ? 'standard input (-)' : value
      try {
        const parsed = readYaml(value === '-' ? await io.readStdin() : await readFile(value, 'utf8'))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('top level must be a map')
        given[flag.name] = parsed
      } catch (error) {
        throw new Usage(`--${flag.name} ${source}: ${error instanceof Error ? error.message : String(error)}`)
      }
    } else given[flag.name] = convert(flag, value === '-' ? (await io.readStdin()).replace(/\r?\n$/, '') : value)
  }
  return given
}

export async function run(argv: string[], io: Io): Promise<number> {
  try {
    const [first] = argv
    if (first === undefined || first === 'help' || first === '--help' || first === '-h') {
      const topic = argv.slice(first === 'help' ? 1 : 0).filter((arg) => !arg.startsWith('-'))
      if (topic.length === 0) io.stdout(overview())
      else io.stdout(detail(resolve(topic).name))
      return 0
    }
    const { name, rest } = resolve(argv)
    if (rest.includes('--help') || rest.includes('-h')) {
      io.stdout(detail(name))
      return 0
    }
    const params = await parameters(name, rest, io)
    const wait = (operations[name] as Operation).cliWait
    let result: unknown
    if (wait) {
      const parsed = operations[name].params.safeParse(params)
      if (!parsed.success) throw new ApiError('invalid_params', `invalid parameters for ${name}: ${z.prettifyError(parsed.error)}`)
      const values = parsed.data as Record<string, unknown>
      const deadline = performance.now() + Number(values[wait.limit]) * 1000
      let late: ApiError | undefined
      do {
        try {
          const left = Math.max(1, deadline - performance.now())
          result = await io.call(name, { ...values, [wait.limit]: left / 1000 }, Math.min(ANSWER_LIMIT_MS, Math.ceil(left) + ANSWER_MARGIN_MS))
        } catch (error) {
          // A repeated read is safe to send again; the last answer, if any, still stands.
          if (!(error instanceof ApiError && error.code === 'not_answering')) throw error
          late = error
        }
      } while ((result === undefined || (result as { status: string }).status === wait.pending) && performance.now() < deadline)
      if (result === undefined) throw late!
    } else result = await io.call(name, params)
    io.stdout(`${JSON.stringify(result, null, 2)}\n`)
    return wait?.exitStatuses[(result as { status: string }).status] ?? 0
  } catch (error) {
    if (error instanceof Usage) {
      io.stderr(`usage: ${error.message}\n`)
      return 2
    }
    const { code, line } = errorLine(error)
    io.stderr(`${line}\n`)
    if (code === 'not_connected') return 3
    return 1
  }
}
