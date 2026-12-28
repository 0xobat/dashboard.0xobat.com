'use client'

import { useEffect, useState } from 'react'

/** The media query for screens below the `sm` breakpoint (640px). */
export const NARROW_QUERY = '(max-width: 639px)'

/** True below the `sm` breakpoint (640px). False on the server and first render. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const query = window.matchMedia(NARROW_QUERY)
    const update = () => setNarrow(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return narrow
}
