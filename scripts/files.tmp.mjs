// A reporter: one line for each test file with its duration, and each failure.
export default async function* (events) {
  for await (const { type, data } of events) {
    if (type === 'test:summary' && data.file) yield `F ${Math.round(data.duration_ms / 100) / 10} ${data.file.split('/packages/')[1]}\n`
    if (type === 'test:fail' && data.nesting === 0 && data.details?.type !== 'suite') yield `X ${data.name.slice(0, 100)}\n`
  }
}
