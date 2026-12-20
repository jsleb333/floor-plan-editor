import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * Starts the Vitest CLI from a path with an upper-case Windows drive letter.
 *
 * Vitest >= 4 spawns its workers from a path built with `node:path` off the
 * CLI's own location, so a shell started in `c:\...` (VS Code's default) gives
 * `c:\...\workers\forks.js`, while everything Vitest resolves itself is
 * normalised to `C:\...`. Node caches ES modules by exact URL, so the test file
 * and the worker then hold two separate `vitest` instances and every suite
 * fails with "Vitest failed to find the current suite". Elsewhere this is a
 * no-op.
 */
function withUpperCaseDrive(filePath: string): string {
  return filePath.replace(/^[a-z](?=:)/, (drive) => drive.toUpperCase())
}

process.chdir(withUpperCaseDrive(process.cwd()))
const vitestEntry = fileURLToPath(import.meta.resolve('vitest'))
const vitestCli = path.join(path.dirname(vitestEntry), '..', 'vitest.mjs')
await import(pathToFileURL(withUpperCaseDrive(vitestCli)).href)
