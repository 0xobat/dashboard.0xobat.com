/**
 * The page a first-time, signed-out visitor to `/` sees instead of the sign-in
 * form (`app/welcome`). Running your own copy? Put your own links here, or
 * empty `links` to send visitors straight to sign-in.
 */
export const SPLASH: { links: { label: string; href: string }[]; repo: string } = {
  links: [
    { label: 'wahala.studio', href: 'https://wahala.studio' },
    { label: '0xobat.com', href: 'https://0xobat.com' },
  ],
  /** Where the code lives, for the "Run your own" note. */
  repo: 'https://github.com/0xobat/dashboard.0xobat.com',
}

export const SPLASH_PATH = '/welcome'

/** Only a bare first visit to `/` gets the splash; every other signed-out path goes to sign-in. */
export function showsSplash(pathname: string, search: string, hadSession: boolean): boolean {
  return SPLASH.links.length > 0 && pathname === '/' && search === '' && !hadSession
}
