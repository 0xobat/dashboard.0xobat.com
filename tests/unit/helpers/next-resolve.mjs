/**
 * Next ships no exports map, so Node asks for `next/link.js` where the bundler
 * takes `next/link`. This lets a spec import a component that uses Next.
 * `next/image` goes to next-image.mjs, which hands over its default export.
 * Registered by playwright.unit.config.ts.
 */
const image = new URL('./next-image.mjs', import.meta.url).href

export function resolve(specifier, context, next) {
  if (specifier === 'next/image' && context.parentURL !== image) {
    return { url: image, shortCircuit: true }
  }
  return next(/^next\/[a-z-]+$/.test(specifier) ? `${specifier}.js` : specifier, context)
}
