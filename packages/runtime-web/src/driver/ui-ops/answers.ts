// Ported from System 1 (tsuuanmi/system @ f199a277): packages/ui-ops/src/answers.ts. Changes: packages/runtime-web/README.md.
/**
 * Reading an answer the way every website driver does (REQ-PRV-5): its rendered text with code
 * indentation kept, and the targets of its links, which rendered text drops.
 */
import type { Locator } from 'patchright-core'

/** An element's text under `white-space: pre-wrap`, so runs of spaces (code indentation) survive; trimmed. */
export async function preWrapText(locator: Locator): Promise<string> {
  return (
    await locator
      .evaluate((el) => {
        ;(el as HTMLElement).style.whiteSpace = 'pre-wrap'
        return (el as HTMLElement).innerText
      })
      .catch(() => '')
  ).trim()
}

/** The http(s) links in an element that leave the site (href → text, first text wins); empty when it cannot be read. */
export async function linksIn(locator: Locator): Promise<Map<string, string>> {
  const anchors = await locator
    .locator('a[href^="http"]')
    .evaluateAll((links) =>
      links
        .filter((a) => new URL((a as HTMLAnchorElement).href).origin !== location.origin)
        .map((a) => [(a as HTMLAnchorElement).href, (a.textContent ?? '').trim()]),
    )
    .catch(() => [] as string[][])
  const links = new Map<string, string>()
  for (const [href, text] of anchors) if (href && !links.has(href)) links.set(href, text ?? '')
  return links
}
