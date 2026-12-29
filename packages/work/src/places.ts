/** A number of places, taken in the order they were asked for. */
export function places(limit: () => number) {
  let taken = 0
  const queue: (() => void)[] = []
  /** Gives the free places to who waits. Called again when the limit may have grown. */
  const seat = () => {
    while (queue.length && taken < limit()) queue.shift()!()
  }
  /** Waits for a place and gives the function that frees it. Rejects with the signal's reason, and is out of the queue then. */
  const take = (signal: AbortSignal): Promise<() => void> =>
    new Promise((resolve, reject) => {
      signal.throwIfAborted()
      const sit = () => {
        signal.removeEventListener('abort', leave)
        taken++
        resolve(() => {
          taken--
          seat()
        })
      }
      const leave = () => {
        queue.splice(queue.indexOf(sit), 1)
        reject(signal.reason)
      }
      signal.addEventListener('abort', leave, { once: true })
      queue.push(sit)
      seat()
    })
  return { take, seat }
}
