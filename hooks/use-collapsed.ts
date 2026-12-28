'use client'

import { useCallback, useEffect, useState } from 'react'

/**
 * Remembers which groups on a screen are collapsed, per browser. Groups start
 * expanded, except those in `initial`, so the server and first client render
 * agree; the saved state loads after mount. Storage can be missing or blocked, so every read
 * and write is guarded and the screen works without it.
 */
export function useCollapsed(scope: string, initial: readonly string[] = []) {
  const storageKey = `collapsed:${scope}`
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set(initial))

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey)
      if (raw === null) return
      const keys = JSON.parse(raw) as unknown
      if (Array.isArray(keys)) {
        setCollapsed(new Set(keys.filter((k): k is string => typeof k === 'string')))
      }
    } catch {
      // Storage unavailable: keep the starting state.
    }
  }, [storageKey])

  const toggle = useCallback(
    (key: string) => {
      setCollapsed((prev) => {
        const next = new Set(prev)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        try {
          window.localStorage.setItem(storageKey, JSON.stringify([...next]))
        } catch {
          // Not remembered this time; the toggle still works.
        }
        return next
      })
    },
    [storageKey]
  )

  return { isCollapsed: (key: string) => collapsed.has(key), toggle }
}
