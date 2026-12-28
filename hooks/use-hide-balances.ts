'use client'

import { useCallback, useSyncExternalStore } from 'react'

/**
 * Hide balances: a per-device switch (localStorage) that masks net worth and
 * account balances on screen, for looking at the hub with someone nearby. It
 * changes what is drawn, never what is loaded or saved.
 */
const KEY = 'finance-hub:hide-balances'
const EVENT = 'finance-hub:hide-balances'

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}

/** `[hidden, toggle]`. Shown on the server and until the device's choice is read. */
export function useHideBalances(): [boolean, () => void] {
  const hidden = useSyncExternalStore(subscribe, read, () => false)
  const toggle = useCallback(() => {
    try {
      if (read()) window.localStorage.removeItem(KEY)
      else window.localStorage.setItem(KEY, '1')
    } catch {
      // Storage blocked: the switch does nothing rather than throw.
    }
    window.dispatchEvent(new Event(EVENT))
  }, [])
  return [hidden, toggle]
}
