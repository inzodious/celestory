import { ipcMain } from 'electron'
import { nodeFs } from '../../core/io/nodefs'
import { access } from '../trust'

/**
 * Filesystem IPC: mirrors the FileSystem interface (src/core/io/fs.ts). Reads, listings and changes outside the
 * folders the user opened or allowed ask first (../access.ts). `exists` and `stat` only answer whether a path is there.
 */
export function registerFsIpc(): void {
  ipcMain.handle('fs:readFile', async (_e, p: string) => {
    await access().check(p, 'read')
    return nodeFs.readFile(p)
  })
  ipcMain.handle('fs:readText', async (_e, p: string) => {
    await access().check(p, 'read')
    return nodeFs.readText(p)
  })
  ipcMain.handle('fs:writeFile', async (_e, p: string, data: Uint8Array | string) => {
    await access().check(p, 'write')
    return nodeFs.writeFile(p, data)
  })
  ipcMain.handle('fs:list', async (_e, p: string) => {
    await access().check(p, 'read', true)
    return nodeFs.list(p)
  })
  ipcMain.handle('fs:exists', (_e, p: string) => nodeFs.exists(p))
  ipcMain.handle('fs:stat', (_e, p: string) => nodeFs.stat(p))
  ipcMain.handle('fs:mkdirp', async (_e, p: string) => {
    await access().check(p, 'write', true)
    return nodeFs.mkdirp(p)
  })
  ipcMain.handle('fs:remove', async (_e, p: string) => {
    await access().check(p, 'write')
    return nodeFs.remove(p)
  })
}
