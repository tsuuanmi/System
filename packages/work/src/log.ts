/** A stored Worker log keeps at most this many bytes: its start and its end, with the count of what was left out between. */
const LOG_BYTES = 256 * 1024
const LOG_HEAD_BYTES = 64 * 1024

/** The log as stored: whole up to LOG_BYTES, else its first LOG_HEAD_BYTES, a marker and its last bytes, cut on UTF-8 character boundaries. */
export function boundedLog(log: string): string {
  const bytes = Buffer.from(log, 'utf8')
  if (bytes.length <= LOG_BYTES) return log
  const continues = (at: number) => at < bytes.length && (bytes[at]! & 0xc0) === 0x80
  let head = LOG_HEAD_BYTES
  while (continues(head)) head--
  // The marker is sized for a count as long as the whole log's length, which the count left out cannot exceed.
  const room = (omitted: number) => LOG_BYTES - head - Buffer.byteLength(`\n[${omitted} bytes of the log left out]\n`)
  let tail = bytes.length - room(bytes.length)
  while (continues(tail)) tail++
  const omitted = tail - head
  return `${bytes.subarray(0, head).toString('utf8')}\n[${omitted} bytes of the log left out]\n${bytes.subarray(tail).toString('utf8')}`
}
