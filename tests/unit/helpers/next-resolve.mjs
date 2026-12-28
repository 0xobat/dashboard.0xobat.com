/**
 * Next ships no exports map, so Node asks for `next/link.js` where the bundler
 * takes `next/link`. This lets a spec import a component that uses Next.
 * Registered by playwright.unit.config.ts.
 */
export function resolve(specifier, context, next) {
  return next(/^next\/[a-z-]+$/.test(specifier) ? `${specifier}.js` : specifier, context)
}
