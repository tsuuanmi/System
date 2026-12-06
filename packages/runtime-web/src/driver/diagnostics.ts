// Ported from System 1 (tsuuanmi/system @ f199a277): the `diagnostics` of packages/plugins/provider-chatgpt-web/src/driver.ts. Changes: packages/runtime-web/README.md.
/** What a page shows, kept for a failure nobody watched: structure only, never its text. */
import type { Page } from 'patchright-core'
import type { UiMap } from './ui-ops/map.ts'

/** What `diagnostics` keeps of a page: bounded, with no cookie, token, input value or text: lengths stand for text and values. */
export interface PageDiagnostics {
  url: string
  viewport: { width: number; height: number }
  uiMap: { revision: string; hash: string }
  dom: string
  truncated: boolean
}
const DIAGNOSTIC_DOM_CHARS = 20_000

/**
 * What the page shows, for a failure nobody watched: its URL without query, the viewport, the UI
 * map's version, and the DOM's structure (tags, roles, aria-labels, data-testid, attribute names) with
 * scripts, styles and input values taken out and every text node and other attribute value (URLs
 * included) replaced by its length (`[text:42]`), cut to a fixed size. No cookie or storage is read.
 */
export async function pageDiagnostics(page: Page, map: Pick<UiMap, 'uiRevision' | 'hash'>): Promise<PageDiagnostics> {
  const captured = await page.evaluate((limit) => {
    const root = document.documentElement.cloneNode(true) as HTMLElement
    root.querySelectorAll('script,style,noscript,svg,link,meta,template,iframe').forEach((el) => el.remove())
    root.querySelectorAll('input,textarea,select,[contenteditable]').forEach((el) => {
      el.textContent = ''
    })
    // Structure only: tags, attribute names, and the values of role, aria-label and data-testid; every other value and every text node is its length.
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const attr of [...el.attributes]) {
        if (/^(on|style$|value$|checked$|srcset$)/.test(attr.name)) el.removeAttribute(attr.name)
        else if (!/^(role|aria-label|data-testid)$/.test(attr.name) && attr.value !== '') el.setAttribute(attr.name, `[text:${attr.value.length}]`)
      }
    }
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = texts.nextNode(); node; node = texts.nextNode())
      if ((node.nodeValue ?? '').trim() !== '') node.nodeValue = `[text:${node.nodeValue!.length}]`
    const html = root.outerHTML
    return {
      html: html.slice(0, limit),
      truncated: html.length > limit,
      width: window.innerWidth,
      height: window.innerHeight,
    }
  }, DIAGNOSTIC_DOM_CHARS)
  const at = new URL(page.url())
  return {
    url: `${at.origin}${at.pathname}`,
    viewport: { width: captured.width, height: captured.height },
    uiMap: { revision: map.uiRevision, hash: map.hash },
    dom: captured.html,
    truncated: captured.truncated,
  }
}
