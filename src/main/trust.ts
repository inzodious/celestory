/**
 * The app's one AccessGuard (./access.ts), with Electron's message box as the prompt. Created at startup by
 * `initAccess`; IPC handlers call `access()`.
 */
import { app, dialog, type BrowserWindow } from 'electron'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { AccessGuard, type AccessQuestion } from './access'

let guard: AccessGuard | null = null

async function ask(win: () => BrowserWindow | null, q: AccessQuestion): Promise<boolean> {
  const w = win()
  const opts: Electron.MessageBoxOptions =
    q.kind === 'folder'
      ? {
          type: 'question',
          title: 'Allow file access?',
          message: `Allow Celestory to ${q.mode === 'read' ? 'read' : 'write'} files in this folder?`,
          detail: `${q.folder}\n\nThe open report asks to ${q.mode === 'read' ? 'read' : 'write'} ${q.path}. Celestory only uses folders you open or allow. Allow it only if you trust this report.`,
          buttons: ['Allow', "Don't allow"],
          defaultId: 1,
          cancelId: 1,
          noLink: true
        }
      : {
          type: 'question',
          title: 'Connect to a data source?',
          message: `Allow the open report to connect to ${q.label}?`,
          detail: 'A query in this report reads data from this source for the first time. Data from the report or its other sources can be sent to it in the request. Allow it only if you trust this report.',
          buttons: ['Allow', "Don't allow"],
          defaultId: 1,
          cancelId: 1,
          noLink: true
        }
  const r = w && !w.isDestroyed() ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
  return r.response === 0
}

export function initAccess(win: () => BrowserWindow | null, trustAll: boolean): AccessGuard {
  guard = new AccessGuard({
    storeFile: join(app.getPath('userData'), 'access.json'),
    roots: [app.getPath('userData'), app.getPath('temp'), tmpdir()],
    home: homedir(),
    trustAll,
    ask: (q) => ask(win, q)
  })
  return guard
}

export function access(): AccessGuard {
  if (!guard) throw new Error('The access guard is used before app startup.')
  return guard
}
