/**
 * `next/image` reaches Node as a CommonJS namespace (`{ default, getImageProps }`)
 * rather than its default, and React cannot render a namespace. Specs get this
 * module in its place, through next-resolve.mjs.
 */
import image from 'next/image.js'

export default image.default ?? image
export const getImageProps = image.getImageProps
