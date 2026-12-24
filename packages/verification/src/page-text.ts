/** The thread that turns the HTML of one long page into text, so that it holds no other work. */
import { parentPort, workerData } from 'node:worker_threads'
import { pageText } from './citations.ts'

parentPort!.postMessage(pageText(workerData))
