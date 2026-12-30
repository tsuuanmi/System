/** How a text is cut to the room the page has for it. */

/** The text, cut to `most` characters and "…". */
export const cut = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '')}…`)
export const short = (text: string | undefined, most = 600) => (text === undefined ? undefined : cut(text, most))
