/** What `system items carry` writes to: the command passes its stdout and stderr. */
export interface ItemsIo {
  out(text: string): void
  err(text: string): void
}
