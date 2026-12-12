/**
 * The configuration-schema tests' activation through a real Cordis Loader (ADR-0017 decision 4): `activate` loads one row from
 * `packages/<id>/src/index.ts`, and `testRefusals` registers one test per wrongly typed config the Loader must refuse at activation.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'

const SERVICES = ['storageDomain', 'attachments', 'artifacts', 'capabilities', 'credentials', 'subprocess']

/** Activates one row through a real Loader, the services it injects standing as empty objects; resolves with the fiber's startup error. */
export async function activate(id: string, config: unknown): Promise<unknown> {
  const root = new Context()
  for (const service of SERVICES) root.provide(service as never, {} as never)
  await root.plugin(Loader, { baseUrl: import.meta.url })
  const loader = (
    root as unknown as {
      loader: { create(options: object): Promise<string>; await(): Promise<void>; resolve(id: string): { fiber: { await(): Promise<unknown> } } }
    }
  ).loader
  await loader.create({ id, name: pathToFileURL(new URL(`../../${id}/src/index.ts`, import.meta.url).pathname).href, config })
  await loader.await()
  try {
    await loader.resolve(id).fiber.await()
    return undefined
  } catch (error) {
    return error
  } finally {
    await root.fiber.dispose()
  }
}

/** One test per case: activating row `id` with `config` fails with a `ValidationError` whose message matches `message`. */
export function testRefusals(cases: readonly { id: string; config: unknown; message: RegExp }[]): void {
  for (const { id, config, message } of cases) {
    test(`the Loader refuses a ${id} row with ${JSON.stringify(config)} at activation, naming the field`, async () => {
      const error = await activate(id, config)
      assert.ok(error instanceof Error, 'activation must fail')
      assert.equal(error.name, 'ValidationError', String(error))
      assert.match(error.message, message)
    })
  }
}
