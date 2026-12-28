'use client'

import { Toaster as SonnerToaster } from 'sonner'

/**
 * For a dialog's `onPointerDownOutside`: pressing a toast is not a press
 * outside the dialog, so dismissing an error does not lose what is open.
 */
export function keepOpenForToast(event: CustomEvent & { target: EventTarget | null }) {
  if (event.target instanceof Element && event.target.closest('[data-sonner-toaster]')) {
    event.preventDefault()
  }
}

export function Toaster() {
  return (
    <SonnerToaster
      position="top-center"
      theme="dark"
      offset={16}
      mobileOffset={{
        top: 'calc(16px + env(safe-area-inset-top))',
        left: 16,
        right: 16,
        bottom: 16,
      }}
      duration={4000}
      toastOptions={{
        classNames: {
          // An open dialog turns pointer events off for the rest of the page;
          // without them a press on a toast lands on the backdrop behind it.
          toast:
            'pointer-events-auto rounded-control border border-line bg-surface-2 text-text text-sm shadow-lg font-sans',
          title: 'text-sm font-medium text-text',
          description: 'text-sm text-muted',
          success: '[&_[data-icon]]:text-positive',
          error: 'border-negative/50 [&_[data-icon]]:text-negative',
          info: '[&_[data-icon]]:text-accent',
          warning: '[&_[data-icon]]:text-accent',
          loading: 'text-muted',
        },
      }}
    />
  )
}
