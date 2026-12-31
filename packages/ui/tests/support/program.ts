/** What a stand-in browser needs to run the program of the page, and its answers. */
import { brotliDecompressSync } from 'node:zlib'
import { readProgram } from '../../src/program.ts'

/** Compiled once for all the pages of a file. */
const WASM = new WebAssembly.Module(brotliDecompressSync(readProgram().bytes))
export const FOR_PROGRAM = { TextEncoder, TextDecoder, WebAssembly: { compile: async () => WASM, Instance: WebAssembly.Instance } }

/** An answer of the server, which holds what there was when it was asked for. */
export const answered = (status: number, body: unknown) => {
  const text = JSON.stringify(body)
  return { ok: status === 200, status, text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer }
}
/** Whether a request is for the program itself. */
export const isProgram = (url: string) => url.startsWith('program.wasm?')
