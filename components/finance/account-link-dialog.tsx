'use client'

import { Building2 } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { keepOpenForToast } from '@/components/ui/toaster'
import { useReturnFocus } from '@/hooks/use-return-focus'

/**
 * The frame of the two bank-linking steps: a bottom sheet on phone, centred
 * from `sm` up. Radix traps focus, locks the page behind and closes on Escape
 * or an outside tap, except while `busy`.
 */
export function AccountLinkDialog({
  title,
  description,
  busy,
  onCancel,
  children,
}: {
  title: string
  description: string
  busy: boolean
  onCancel: () => void
  children: React.ReactNode
}) {
  const onCloseAutoFocus = useReturnFocus(true)

  return (
    <DialogPrimitive.Root open onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-bg/70" />
        <DialogPrimitive.Content
          onCloseAutoFocus={onCloseAutoFocus}
          onPointerDownOutside={keepOpenForToast}
          className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[92dvh] w-full max-w-2xl flex-col rounded-t-card border border-line bg-surface text-text outline-none sm:top-1/2 sm:bottom-auto sm:w-[calc(100%-2rem)] sm:-translate-y-1/2 sm:rounded-card"
        >
          <div className="flex items-center gap-3 px-5 pt-5 pb-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent">
              <Building2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <DialogPrimitive.Title className="truncate text-lg font-semibold text-text">
                {title}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-sm text-muted">
                {description}
              </DialogPrimitive.Description>
            </div>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
