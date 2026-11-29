/**
 * Environment variables were named LUMEN_* before the rename to Celestory. Each LUMEN_X that is set and has no
 * CELESTORY_X becomes CELESTORY_X, so existing scripts, shells and CI settings keep working. Imported first by the
 * main process; tests/setup.ts and the e2e harness call it too.
 */
export function adoptLegacyEnv(env: Record<string, string | undefined> = process.env): string[] {
  const adopted: string[] = []
  for (const [k, v] of Object.entries(env)) {
    if (!k.startsWith('LUMEN_') || v === undefined) continue
    const next = `CELESTORY_${k.slice('LUMEN_'.length)}`
    if (env[next] === undefined) {
      env[next] = v
      adopted.push(next)
    }
  }
  return adopted
}

adoptLegacyEnv()
