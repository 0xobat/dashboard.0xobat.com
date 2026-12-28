'use client'

import Link from 'next/link'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { ChevronLeft, ChevronRight, X, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useReturnFocus } from '@/hooks/use-return-focus'
import { IconTile, type IconTileTone } from '@/components/ui/icon-tile'
import { keepOpenForToast } from '@/components/ui/toaster'

/** Shared building blocks for the settings screens (list rows, buttons, dialogs, fields). */

export function BackLink({
  href = '/settings',
  label = 'Settings',
}: {
  href?: string
  label?: string
}) {
  return (
    <Link
      href={href}
      className="-ml-2 mb-3 inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-sm text-muted hover:text-text"
    >
      <ChevronLeft size={18} strokeWidth={1.75} aria-hidden="true" />
      {label}
    </Link>
  )
}

export function ListGroup({
  title,
  children,
  id,
}: {
  title?: React.ReactNode
  children: React.ReactNode
  id?: string
}) {
  return (
    <section id={id} className="flex min-w-0 flex-col gap-2">
      {title ? <h2 className="px-1 text-[13px] font-medium text-faint">{title}</h2> : null}
      <div className="min-w-0 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
        {children}
      </div>
    </section>
  )
}

export function LinkRow({
  href,
  icon,
  tone = 'neutral',
  title,
  description,
  trailing,
}: {
  href: string
  icon: LucideIcon
  tone?: IconTileTone
  title: string
  description?: string
  trailing?: React.ReactNode
}) {
  return (
    <Link
      href={href}
      className="flex min-h-14 min-w-0 items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2"
    >
      <IconTile icon={icon} tone={tone} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-base text-text">{title}</span>
        {description ? (
          <span className="truncate text-[13px] text-muted">{description}</span>
        ) : null}
      </span>
      {trailing}
      <ChevronRight size={18} className="shrink-0 text-faint" aria-hidden="true" />
    </Link>
  )
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost'

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-ink hover:bg-accent-hover',
  secondary: 'border border-line-strong bg-surface-2 text-text hover:bg-surface-3',
  danger: 'bg-negative text-accent-ink hover:opacity-90',
  ghost: 'text-muted hover:bg-surface-2 hover:text-text',
}

export function ActionButton({
  variant = 'secondary',
  className,
  type = 'button',
  ...props
}: React.ComponentProps<'button'> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-control px-4 text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50',
        BUTTON_VARIANTS[variant],
        className
      )}
      {...props}
    />
  )
}

export function IconButton({
  label,
  className,
  children,
  ...props
}: React.ComponentProps<'button'> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-text disabled:pointer-events-none disabled:opacity-50',
        className
      )}
      {...props}
    >
      {children}
    </button>
  )
}

/** On/off pill: the word carries the state, colour only reinforces it. */
export function StatusToggle({
  on,
  onLabel = 'Active',
  offLabel = 'Hidden',
  onClick,
  label,
}: {
  on: boolean
  onLabel?: string
  offLabel?: string
  onClick: () => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className="inline-flex min-h-11 shrink-0 items-center"
    >
      <span
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-chip border px-3 text-[13px] transition-colors',
          on
            ? 'border-positive/40 bg-positive-soft text-positive'
            : 'border-line bg-surface-2 text-muted'
        )}
      >
        <span
          aria-hidden="true"
          className={cn('h-1.5 w-1.5 rounded-full', on ? 'bg-positive' : 'bg-faint')}
        />
        {on ? onLabel : offLabel}
      </span>
    </button>
  )
}

export const fieldClass =
  'w-full min-h-11 rounded-control border border-line-strong bg-bg px-3 text-base text-text placeholder:text-faint focus:border-accent md:text-sm'

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string
  htmlFor?: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium text-muted">
        {label}
      </label>
      {children}
      {hint ? <p className="text-[13px] text-faint">{hint}</p> : null}
    </div>
  )
}

export function SettingsDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  dismissable = true,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: React.ReactNode
  children?: React.ReactNode
  footer?: React.ReactNode
  /** When false, Escape and outside taps are ignored (e.g. while saving). */
  dismissable?: boolean
}) {
  const onCloseAutoFocus = useReturnFocus(open)

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => (dismissable || next) && onOpenChange(next)}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-bg/70" />
        <DialogPrimitive.Content
          onCloseAutoFocus={onCloseAutoFocus}
          onPointerDownOutside={keepOpenForToast}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-card border border-line bg-surface text-text shadow-xl outline-none"
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <div className="flex items-start justify-between gap-3 px-5 pt-5">
            <div className="flex min-w-0 flex-col gap-1">
              <DialogPrimitive.Title className="text-lg font-semibold">
                {title}
              </DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="text-sm text-muted">
                  {description}
                </DialogPrimitive.Description>
              ) : null}
            </div>
            <DialogPrimitive.Close asChild>
              <IconButton label="Close" className="-mt-2 -mr-2" disabled={!dismissable}>
                <X size={18} aria-hidden="true" />
              </IconButton>
            </DialogPrimitive.Close>
          </div>
          {children ? <div className="flex flex-col gap-4 px-5 pt-4">{children}</div> : null}
          {footer ? (
            <div className="flex flex-col-reverse gap-2 px-5 pt-5 pb-5 sm:flex-row sm:justify-end">
              {footer}
            </div>
          ) : (
            <div className="pb-5" />
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
