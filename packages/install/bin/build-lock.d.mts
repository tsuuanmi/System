export function takeLock(
  lock: string,
  options: {
    ready: () => boolean
    everyMs?: number
    alive?: (pid: number) => boolean
    pid?: number
    sleep?: (ms: number) => Promise<void>
  },
): Promise<'ready' | 'mine'>
export function releaseLock(lock: string): void
