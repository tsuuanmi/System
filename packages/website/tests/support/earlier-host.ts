/** A Host of its own that runs one Muse Attempt until a test kills it. Argument: `{account, credential, request}` as JSON. */
import { museWorkers } from '../../src/providers/muse/index.ts'

const { account, credential, request } = JSON.parse(process.argv[2]!)
const [worker] = museWorkers(
  { accounts: [account] },
  {
    credentials: {
      async resolve() {
        return { value: credential }
      },
    },
  },
)
await worker!.run({ ...request, signal: new AbortController().signal })
