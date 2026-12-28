/**
 * Refuses to let a row-writing script touch anything but the intended database.
 *
 * Allowed:
 * - `IMPORT_TARGET=local` and every configured database URL points at
 *   `localhost` or `127.0.0.1`;
 * - `IMPORT_TARGET=production` together with the `--confirm-production` flag.
 *
 * Bun loads `.env` (the production URL) automatically, so a script that forgets
 * to override it must fail here rather than write. Error messages never include
 * a connection string.
 */
export type ImportTarget = 'local' | 'production'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

export function assertImportTarget(
  env: Record<string, string | undefined>,
  argv: readonly string[]
): ImportTarget {
  const target = env.IMPORT_TARGET

  if (target === 'local') {
    const urls = [
      ['DATABASE_URL', env.DATABASE_URL],
      ['DIRECT_URL', env.DIRECT_URL],
    ] as const
    if (!env.DATABASE_URL) throw new Error('IMPORT_TARGET=local but DATABASE_URL is not set')
    for (const [name, url] of urls) {
      if (url === undefined) continue
      if (url.trim() === '') throw new Error(`IMPORT_TARGET=local but ${name} is empty`)
      const host = hostOf(url)
      if (!host || !LOCAL_HOSTS.has(host)) {
        throw new Error(`IMPORT_TARGET=local but ${name} does not point at localhost`)
      }
    }
    return 'local'
  }

  if (target === 'production') {
    if (!argv.includes('--confirm-production')) {
      throw new Error('IMPORT_TARGET=production requires --confirm-production')
    }
    return 'production'
  }

  throw new Error('Set IMPORT_TARGET=local (or production with --confirm-production)')
}

/** A Supabase project ref: 20 lowercase letters. */
const PROJECT_REF = /^[a-z]{20}$/

/**
 * The project a Supabase URL is for, or null: the ref in the host
 * (`db.<ref>.supabase.co`, or the API's `<ref>.supabase.co`) or, through the
 * pooler, in the user (`postgres.<ref>`).
 */
function projectRefOf(url: string): string | null {
  try {
    const { hostname, username } = new URL(url)
    const host = hostname.toLowerCase()
    const ref = host.endsWith('.pooler.supabase.com')
      ? decodeURIComponent(username).split('.')[1]
      : host.match(/^(?:db\.)?([^.]+)\.supabase\.co$/)?.[1]
    return ref && PROJECT_REF.test(ref) ? ref : null
  } catch {
    return null
  }
}

/**
 * The production project refs this checkout knows: the one its `.env` file is
 * for (the file as written, whatever `.env.local` or the shell put over it)
 * and PRODUCTION_PROJECT_REF, for a checkout with no `.env`.
 */
export function productionRefs(
  envFile: Record<string, string | undefined>,
  env: Record<string, string | undefined>
): string[] {
  const refs = [envFile.DATABASE_URL, envFile.DIRECT_URL, envFile.NEXT_PUBLIC_SUPABASE_URL].map(
    (url) => (url ? projectRefOf(url) : null)
  )
  const named = env.PRODUCTION_PROJECT_REF?.trim()
  if (named && !PROJECT_REF.test(named)) {
    throw new Error('PRODUCTION_PROJECT_REF is not a Supabase project ref (20 lowercase letters)')
  }
  return [...new Set([...refs, named])].filter((ref): ref is string => !!ref)
}

/**
 * The same refusal for `prisma migrate dev`, which can apply unreviewed
 * migrations and offer to reset the database. It is never allowed on
 * production (releases use `prisma migrate deploy`, see README):
 * - local: DATABASE_URL and DIRECT_URL both point at this machine;
 * - a branch database: MIGRATE_BRANCH_REF names it, both URLs are for it, and
 *   it is not one of `production` (productionRefs). With none known, nothing
 *   tells a branch from production, so that is refused too.
 *
 * Both URLs must be set. Migrations go through DIRECT_URL, and Prisma fills a
 * missing one from `.env`, the production URL, by itself.
 */
export function assertMigrateTarget(
  env: Record<string, string | undefined>,
  production: readonly string[]
): 'local' | 'branch' {
  const ref = env.MIGRATE_BRANCH_REF?.trim()
  if (ref) {
    if (!PROJECT_REF.test(ref)) {
      throw new Error('MIGRATE_BRANCH_REF is not a Supabase project ref (20 lowercase letters)')
    }
    if (production.length === 0) {
      throw new Error(
        'Cannot tell the branch from production: set PRODUCTION_PROJECT_REF to the main project ref'
      )
    }
    if (production.includes(ref)) {
      throw new Error(
        'MIGRATE_BRANCH_REF names the production project (the one in .env or PRODUCTION_PROJECT_REF). Use the ref of the branch, with its URLs in .env.local'
      )
    }
  }
  for (const name of ['DATABASE_URL', 'DIRECT_URL'] as const) {
    const url = env[name]
    if (!url) throw new Error(`${name} is not set. Set DATABASE_URL and DIRECT_URL in .env.local`)
    if (ref) {
      if (projectRefOf(url) !== ref) {
        throw new Error(`${name} is not for the branch named in MIGRATE_BRANCH_REF`)
      }
    } else if (!LOCAL_HOSTS.has(hostOf(url) ?? '')) {
      throw new Error(
        `${name} does not point at localhost. For a branch database, set MIGRATE_BRANCH_REF to its project ref`
      )
    }
  }
  return ref ? 'branch' : 'local'
}
