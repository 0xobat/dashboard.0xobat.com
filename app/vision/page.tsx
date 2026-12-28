import type { Metadata } from 'next'
import Goals from '../goals/page'

export const metadata: Metadata = {
  title: 'Goals',
}

/**
 * The old Goals URL. It renders the Goals page rather than redirecting: main
 * sent /goals to /vision with a permanent redirect, so a browser that cached it
 * would loop between the two if /vision redirected back.
 */
export default function Vision() {
  return <Goals />
}
