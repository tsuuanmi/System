/** How a text is cut to the room the page has for it. */

/** The text, cut to `most` characters and "…". */
export const cut = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '')}…`)
export const short = (text: string | undefined, most = 600) => (text === undefined ? undefined : cut(text, most))
/** The text, cut at the last word that ends within `most` characters. */
export const atWord = (text: string, most: number) => {
  const end = text.slice(0, most + 1).lastIndexOf(' ')
  return cut(text, text.length > most && end > 0 ? end : most)
}
