import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

/**
 * Where an export may be written: anywhere outside `repoRoot`, so real
 * balances never land in the checkout. Throws with a message for the user
 * otherwise. Pinned by tests/unit/output-path.spec.ts.
 *
 * Symlinks are resolved on the nearest existing ancestor, and the output file
 * itself must not be a symlink: writeFileSync follows one, even a dangling one,
 * so a link at the chosen path could point back into the repository. A
 * dangling link among the parent folders is refused for the same reason.
 */
export function resolveOutputPath(arg: string, repoRoot: string, home = homedir()): string {
  const expanded = arg.startsWith('~/') ? path.join(home, arg.slice(2)) : arg
  const absolute = path.resolve(expanded)

  if (lstatOrNull(absolute)?.isSymbolicLink()) {
    throw new Error(`Refusing to write through a symbolic link: ${absolute}`)
  }

  // Nearest ancestor present on disk, links included. A dangling link here
  // would let mkdir and writeFileSync create the folder wherever it points.
  let existing = path.dirname(absolute)
  while (!lstatOrNull(existing)) existing = path.dirname(existing)
  if (!existsSync(existing)) {
    throw new Error(`Refusing to write through a symbolic link: ${existing}`)
  }
  const real = path.join(realpathSync(existing), path.relative(existing, absolute))

  const root = realpathSync(repoRoot)
  const rel = path.relative(root, real)
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new Error(`Refusing to write inside the repository: ${real}`)
  }
  return real
}

function lstatOrNull(p: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(p)
  } catch {
    return null
  }
}
