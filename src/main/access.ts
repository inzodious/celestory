/**
 * What the renderer may reach outside the app's own folders.
 *
 * Files: the renderer reads and writes through IPC (`fs:*`, connectors with a file path, publish to a folder or zip).
 * Main allows a path only inside a granted folder: the app's own data and temp folders, folders of files the user
 * picked in an Open / Save dialog or passed on the command line, recent files, and folders the user allowed when
 * asked. Anything else asks first ("A report wants to read …"), so a report from someone else can't quietly read or
 * write files elsewhere on the computer.
 *
 * Network sources: the first request a session makes to a new web origin or database server asks the user, as Power
 * BI Desktop does before it contacts a new data source. Answers are remembered (allow) or kept for the session (deny).
 *
 * Automation (capture, sweep, end-to-end tests) trusts everything: those runs are started by the developer.
 *
 * Pure Node: Electron's dialog comes in through `ask`, so this module runs in unit tests.
 */
import { promises as fsp } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

export type AccessMode = 'read' | 'write'

/** What a prompt asks about. */
export type AccessQuestion =
  | { kind: 'folder'; mode: AccessMode; path: string; folder: string }
  | { kind: 'source'; label: string; key: string }

export interface AccessGuardOptions {
  /** where grants are kept between runs */
  storeFile: string
  /** folders always allowed (user data, temp) */
  roots: string[]
  /** ask the user; true = allow */
  ask: (q: AccessQuestion) => Promise<boolean>
  trustAll?: boolean
  platform?: NodeJS.Platform
  /** home folder: never granted as a whole because a file inside it was picked */
  home?: string
}

export class AccessDeniedError extends Error {
  code = 'EACCES'
  constructor(message: string) {
    super(message)
    this.name = 'AccessDeniedError'
  }
}

/** A granted folder (with everything below it), or only the entries of `dir` whose name starts with `stem`. */
type Grant = { kind: 'tree'; path: string } | { kind: 'stem'; dir: string; stem: string }

interface Stored {
  folders?: Grant[]
  sources?: string[]
}

const MAX_STORED = 500

export class AccessGuard {
  private grants: Grant[] = []
  private sources = new Set<string>()
  private deniedFolders = new Set<string>()
  private deniedSources = new Set<string>()
  private pending = new Map<string, Promise<boolean>>()
  private loaded: Promise<void> | null = null
  private roots: Promise<string[]> | null = null
  private homeReal = ''
  private readonly win: boolean

  constructor(private readonly opts: AccessGuardOptions) {
    this.win = (opts.platform ?? process.platform) === 'win32'
  }

  // ---------------------------------------------------------------------------------------------
  // Paths

  /** Absolute, normalized, with symbolic links resolved for the part of the path that exists. */
  async real(path: string): Promise<string> {
    const abs = resolve(path)
    let head = abs
    const tail: string[] = []
    for (;;) {
      try {
        const r = await fsp.realpath(head)
        return tail.length ? join(r, ...tail.reverse()) : r
      } catch {
        const parent = dirname(head)
        if (parent === head) return abs
        tail.push(basename(head))
        head = parent
      }
    }
  }

  private key(p: string): string {
    const k = p.endsWith(sep) && p.length > 1 ? p.slice(0, -1) : p
    return this.win ? k.toLowerCase() : k
  }

  private inside(root: string, p: string): boolean {
    const r = this.key(root)
    const k = this.key(p)
    return k === r || k.startsWith(r.endsWith(sep) ? r : r + sep)
  }

  private covers(g: Grant, p: string): boolean {
    if (g.kind === 'tree') return this.inside(g.path, p)
    if (!this.inside(g.dir, p) || this.key(p) === this.key(g.dir)) return false
    const first = this.key(p).slice(this.key(g.dir).length).replace(/^[\\/]+/, '').split(/[\\/]/)[0] ?? ''
    return first.startsWith(this.key(g.stem))
  }

  /** A folder too broad to grant as a whole: a filesystem or drive root, or the home folder. */
  private broad(dir: string): boolean {
    return dirname(dir) === dir || (!!this.homeReal && this.key(dir) === this.key(this.homeReal))
  }

  private async load(): Promise<void> {
    this.loaded ??= (async () => {
      if (this.opts.home) this.homeReal = await this.real(this.opts.home)
      try {
        const s = JSON.parse(await fsp.readFile(this.opts.storeFile, 'utf8')) as Stored
        for (const g of s.folders ?? []) if (g && (g.kind === 'tree' || g.kind === 'stem')) this.grants.push(g)
        for (const k of s.sources ?? []) if (typeof k === 'string') this.sources.add(k)
      } catch {
        // first run, or an unreadable file: start empty
      }
    })()
    return this.loaded
  }

  private async save(): Promise<void> {
    const out: Stored = { folders: this.grants.slice(-MAX_STORED), sources: [...this.sources].slice(-MAX_STORED) }
    await fsp.mkdir(dirname(this.opts.storeFile), { recursive: true }).catch(() => undefined)
    await fsp.writeFile(this.opts.storeFile, JSON.stringify(out, null, 2), { mode: 0o600 }).catch(() => undefined)
  }

  private add(g: Grant): boolean {
    if (this.grants.some((x) => (g.kind === 'tree' ? x.kind === 'tree' && this.inside(x.path, g.path) : this.covers(x, join(g.dir, g.stem))))) return false
    if (g.kind === 'tree') this.grants = this.grants.filter((x) => !(x.kind === 'tree' ? this.inside(g.path, x.path) : this.inside(g.path, x.dir)))
    this.grants.push(g)
    return true
  }

  /**
   * The user picked `path` (Open / Save dialog, command line, recent file): allow its folder. For a file directly in
   * the home folder or a drive root, allow only the file and its project siblings (`Sales.pbip` → `Sales.*`).
   */
  async grantFile(path: string): Promise<void> {
    await this.load()
    const p = await this.real(path)
    const dir = dirname(p)
    const stem = basename(p).replace(/\.[^.]*$/, '')
    if (this.add(this.broad(dir) ? { kind: 'stem', dir, stem: stem || basename(p) } : { kind: 'tree', path: dir })) await this.save()
  }

  /** The user picked a folder: allow it, unless it's a root or the home folder (those still ask per subfolder). */
  async grantFolder(path: string): Promise<void> {
    await this.load()
    const p = await this.real(path)
    if (this.broad(p)) return
    if (this.add({ kind: 'tree', path: p })) await this.save()
  }

  /** Allowed without asking (a granted folder or an app folder)? */
  async allowed(path: string): Promise<boolean> {
    if (this.opts.trustAll) return true
    await this.load()
    const p = await this.real(path)
    this.roots ??= Promise.all(this.opts.roots.map((r) => this.real(r)))
    if ((await this.roots).some((r) => this.inside(r, p))) return true
    return this.grants.some((g) => this.covers(g, p))
  }

  /**
   * Throws AccessDeniedError unless `path` may be used. Outside the granted folders the user is asked once per
   * folder; one prompt answers every request waiting on the same folder. `folderItself`: the path is a folder that
   * is listed (the prompt names it rather than its parent).
   */
  async check(path: string, mode: AccessMode, folderItself = false): Promise<void> {
    if (await this.allowed(path)) return
    const p = await this.real(path)
    const folder = folderItself ? p : dirname(p)
    const fk = this.key(folder)
    const refuse = () => {
      throw new AccessDeniedError(`Celestory didn't ${mode === 'read' ? 'read' : 'write'} '${path}': access to ${folder} wasn't allowed. Open the file from File > Open, or allow the folder when Celestory asks.`)
    }
    if (this.deniedFolders.has(fk)) refuse()
    let answer = this.pending.get(fk)
    if (!answer) {
      answer = this.opts.ask({ kind: 'folder', mode, path: p, folder }).catch(() => false)
      this.pending.set(fk, answer)
      void answer.finally(() => this.pending.delete(fk))
    }
    if (!(await answer)) {
      this.deniedFolders.add(fk)
      refuse()
    }
    // a root or the home folder is never granted whole: allow the one entry (or, for a listing, this request only)
    const g: Grant | null = !this.broad(folder) ? { kind: 'tree', path: folder } : folderItself ? null : { kind: 'stem', dir: folder, stem: basename(p) }
    if (g && this.add(g)) await this.save()
  }

  // ---------------------------------------------------------------------------------------------
  // Network sources

  /** Allow a source without asking (the user set it up: stored credentials, a destination they added). */
  async grantSource(key: string): Promise<void> {
    await this.load()
    if (this.sources.has(key)) return
    this.sources.add(key)
    await this.save()
  }

  /** Throws AccessDeniedError unless the user allowed this source now or earlier. `label` is what the prompt shows. */
  async checkSource(key: string, label: string): Promise<void> {
    if (this.opts.trustAll) return
    await this.load()
    if (this.sources.has(key)) return
    const refuse = () => {
      throw new AccessDeniedError(`Celestory didn't connect to ${label}: the connection wasn't allowed. Refresh again to be asked again.`)
    }
    if (this.deniedSources.has(key)) refuse()
    let answer = this.pending.get(`source|${key}`)
    if (!answer) {
      answer = this.opts.ask({ kind: 'source', label, key }).catch(() => false)
      this.pending.set(`source|${key}`, answer)
      void answer.finally(() => this.pending.delete(`source|${key}`))
    }
    if (!(await answer)) {
      // denied for this refresh only: the next refresh asks again
      this.deniedSources.add(key)
      setTimeout(() => this.deniedSources.delete(key), 30_000).unref?.()
      refuse()
    }
    await this.grantSource(key)
  }
}

/** The key and prompt label of a web request: its origin. */
export function webSource(url: string): { key: string; label: string } | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return { key: `web|${u.origin}`, label: u.origin }
  } catch {
    return null
  }
}

/** URLs the operating system may open on the renderer's behalf: web pages and mail links only. */
export function isSafeExternalUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:'
  } catch {
    return false
  }
}
