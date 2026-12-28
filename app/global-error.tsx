'use client'

import './globals.css'
import ErrorPage from './error'

/** The last resort, for an error in the root layout. It replaces that layout, so it brings its own page. */
export default function GlobalError(props: React.ComponentProps<typeof ErrorPage>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-bg text-text">
        <title>Something went wrong · Finance Hub</title>
        <ErrorPage {...props} />
      </body>
    </html>
  )
}
