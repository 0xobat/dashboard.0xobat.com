import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * Gives focus back to whatever opened a dialog. Radix only does this for a
 * dialog with its own trigger; ours are opened by state, so without it focus
 * drops to the page when they close.
 *
 * Pass the result to the dialog content's `onCloseAutoFocus`.
 */
export function useReturnFocus(open: boolean): (event: Event) => void {
  const opener = useRef<Element | null>(null)

  // Runs before the dialog's content mounts and moves focus into itself.
  useLayoutEffect(() => {
    if (open) opener.current = document.activeElement
  }, [open])

  return useCallback((event: Event) => {
    event.preventDefault()
    if (opener.current instanceof HTMLElement) opener.current.focus()
  }, [])
}
