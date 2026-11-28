import { shell } from 'electron'
import { isSafeExternalUrl } from './access'

/** Hand a link to the operating system: web pages and mail links only, never file:, custom schemes or programs. */
export function openExternalSafely(url: unknown): Promise<void> {
  if (!isSafeExternalUrl(url)) return Promise.resolve()
  return shell.openExternal(url)
}
