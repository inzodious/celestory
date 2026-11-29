/**
 * Settings saved by Lumen (Celestory's former name) live under `lumen.*` keys in local storage. Copy each one to its
 * `celestory.*` key once, before any module reads its settings. main.tsx imports this first.
 */
export function migrateLegacyStorage(storage: Storage): number {
  let moved = 0
  const keys: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i)
    if (k && /^lumen[.:_-]/.test(k)) keys.push(k)
  }
  for (const k of keys) {
    const next = `celestory${k.slice(5)}`
    if (storage.getItem(next) === null) {
      const v = storage.getItem(k)
      if (v !== null) {
        storage.setItem(next, v)
        moved++
      }
    }
    storage.removeItem(k)
  }
  return moved
}

try {
  if (typeof localStorage !== 'undefined') migrateLegacyStorage(localStorage)
} catch {
  // storage unavailable: nothing to move
}
