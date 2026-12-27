/** The thread that reads one long page, the text of its HTML or XML or the strings of its JSON, so that it holds no other work. */
import { parentPort, workerData } from 'node:worker_threads'
import { readers } from './citations.ts'

const { reader, body } = workerData as { reader: keyof typeof readers; body: string }
parentPort!.postMessage(readers[reader](body))
