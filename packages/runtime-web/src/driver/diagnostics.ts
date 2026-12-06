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

export interface DiagnosticsOptions {
  /** The most characters of DOM kept; absent, the size a failure's evidence keeps. */
  chars?: number
  /** Keep class names as they are: what a selector is written from. Absent, a class is its length like any other value. */
  classes?: boolean
}

/**
 * What the page shows, for a failure nobody watched: its URL without query, the viewport, the UI
 * map's version, and the body's structure: tags, attribute names, the values of role, aria-label (one that holds an
 * address is cut at its colon) and a test id, and a
 * control's state (`type`, `aria-checked` and the like, when the value is one lowercase word). Scripts, styles, input
 * values and the attributes a framework generates (a name that starts with `_`) are taken out; every text node and
 * other attribute value (URLs included) is replaced by its length (`[text:42]`); the result is cut to a size. No
 * cookie or storage is read.
 */
export async function pageDiagnostics(page: Page, map: Pick<UiMap, 'uiRevision' | 'hash'>, options: DiagnosticsOptions = {}): Promise<PageDiagnostics> {
  const captured = await page.evaluate(
    ({ limit, classes }) => {
      const root = document.documentElement.cloneNode(true) as HTMLElement
      root.querySelectorAll('head,script,style,noscript,svg,link,meta,template,iframe').forEach((el) => el.remove())
      root.querySelectorAll('input,textarea,select,[contenteditable]').forEach((el) => {
        el.textContent = ''
      })
      const kept = /^(role|aria-label|data-testid|data-test-id)$/
      const state = /^(type|contenteditable|aria-(checked|pressed|expanded|selected|disabled|haspopup|hidden))$/
      for (const el of [root, ...root.querySelectorAll('*')]) {
        for (const attr of [...el.attributes]) {
          if (/^(on|_|style$|value$|checked$|srcset$)/.test(attr.name)) el.removeAttribute(attr.name)
          else if (attr.name === 'aria-label' && attr.value.includes('@')) {
            // A label that holds an address is the account's own ("Google Account: <name> (<address>)"): what is before its colon stays.
            const colon = attr.value.indexOf(':')
            const named = colon < 0 || attr.value.slice(0, colon).includes('@') ? '' : `${attr.value.slice(0, colon)}: `
            el.setAttribute(attr.name, `${named}[text:${attr.value.length - named.length}]`)
          } else if (attr.value === '' || kept.test(attr.name) || (classes && attr.name === 'class')) continue
          else if (!(state.test(attr.name) && /^[a-z]{1,12}$/.test(attr.value))) el.setAttribute(attr.name, `[text:${attr.value.length}]`)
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
    },
    { limit: options.chars ?? DIAGNOSTIC_DOM_CHARS, classes: options.classes ?? false },
  )
  const at = new URL(page.url())
  return {
    url: `${at.origin}${at.pathname}`,
    viewport: { width: captured.width, height: captured.height },
    uiMap: { revision: map.uiRevision, hash: map.hash },
    dom: captured.html,
    truncated: captured.truncated,
  }
}
