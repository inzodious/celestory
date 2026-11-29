/**
 * The product's name, and the names it wrote into files before it was renamed from Lumen (November 2026).
 *
 * Reports, models and bundles saved by Lumen carry `Lumen_*` annotations, `lumen*` visual objects and properties,
 * the `lumenCodeVisual…` visual type and `*.lumen.json` sidecar files. Celestory writes the new names and reads both:
 * `migrateLegacyNames` rewrites a parsed report document in place, and `migrateLegacySidecars` renames sidecar files.
 */

export const PRODUCT_NAME = 'Celestory'
export const LEGACY_PRODUCT_NAME = 'Lumen'

const LEGACY_CODE_VISUAL_TYPE = 'lumenCodeVisualC0DE5A1E7B3F4E2A9D6C8B1F0E4A7D3C'
const CODE_VISUAL_TYPE = 'celestoryCodeVisualC0DE5A1E7B3F4E2A9D6C8B1F0E4A7D3C'
const LEGACY_STRINGS: Record<string, string> = {
  [LEGACY_CODE_VISUAL_TYPE]: CODE_VISUAL_TYPE,
  lumenCodeVisual: 'celestoryCodeVisual'
}

/** `Lumen_Style` → `Celestory_Style`; anything else unchanged. */
export function currentAnnotationName(name: string): string {
  return name.startsWith('Lumen_') ? `Celestory_${name.slice(6)}` : name
}

/** `lumenSlicer` → `celestorySlicer` (visual objects and properties); anything else unchanged. */
export function currentObjectKey(key: string): string {
  return /^lumen[A-Z]/.test(key) ? `celestory${key.slice(5)}` : key
}

/**
 * Rewrites Lumen-era names in a parsed report JSON value, in place: `Lumen_*` annotation names, `lumen*` object and
 * property keys, and the old code visual type. Returns whether anything changed. A key whose new name is already
 * present keeps the new one.
 */
export function migrateLegacyNames(value: unknown): boolean {
  let changed = false
  const visit = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const s = LEGACY_STRINGS[v]
      if (s) {
        changed = true
        return s
      }
      return v
    }
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) v[i] = visit(v[i])
      return v
    }
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      if (typeof o['name'] === 'string' && o['name'].startsWith('Lumen_') && 'value' in o) {
        o['name'] = currentAnnotationName(o['name'])
        changed = true
      }
      for (const key of Object.keys(o)) {
        const next = currentObjectKey(key)
        if (next !== key) {
          changed = true
          if (!(next in o)) o[next] = o[key]
          delete o[key]
          o[next] = visit(o[next])
        } else o[key] = visit(o[key])
      }
    }
    return v
  }
  visit(value)
  return changed
}

/** `diagramLayout.lumen.json` → `diagramLayout.celestory.json`, and the same for every `*.lumen.json` sidecar. */
export function migrateLegacySidecars(files: Record<string, string> | undefined): void {
  if (!files) return
  for (const name of Object.keys(files)) {
    if (!name.endsWith(LEGACY_SIDECAR_SUFFIX)) continue
    const next = `${name.slice(0, -LEGACY_SIDECAR_SUFFIX.length)}.celestory.json`
    if (!(next in files)) files[next] = files[name]!
    delete files[name]
  }
}

/** Sidecar files from before the rename end with this; a save removes them, since they were read under new names. */
export const LEGACY_SIDECAR_SUFFIX = '.lumen.json'
