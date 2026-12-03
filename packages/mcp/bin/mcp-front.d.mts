export function front(options: {
  install: string
  args?: string[]
  env?: NodeJS.ProcessEnv
  stdin?: NodeJS.ReadableStream
  stdout?: NodeJS.WritableStream
  stderr?: NodeJS.WritableStream
  pollMs?: number
  node?: string
}): Promise<number>
