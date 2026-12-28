'use client'

import { useId, useState } from 'react'
import { Briefcase, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { IconTile } from '@/components/ui/icon-tile'
import { LoadError } from '@/components/ui/load-error'
import { ListSkeleton } from '@/components/ui/loading-skeleton'
import {
  ActionButton,
  ListGroup,
  StatusToggle,
  fieldClass,
} from '@/components/settings/settings-ui'
import { useProfile, useUpdateProfile } from '@/hooks/use-profile'
import { errorText } from '@/lib/error-text'
import { DISPLAY_NAME_MAX, normaliseDisplayName } from '@/lib/finance/profile'
import { CANADIAN_TIME_ZONES } from '@/lib/finance/time-zone'
import { loadFailed } from '@/lib/query-state'
import { cn } from '@/lib/utils'

/** Settings › Profile and Modules: the display name, the time zone and the optional modules. */
export function ProfileSettings() {
  const profile = useProfile()

  if (loadFailed(profile)) {
    return (
      <ListGroup title="Profile">
        <LoadError title="Could not load your profile" onRetry={() => void profile.refetch()} />
      </ListGroup>
    )
  }
  if (!profile.data) {
    return (
      <div aria-busy="true" aria-label="Loading profile">
        <ListSkeleton items={2} />
      </div>
    )
  }

  return (
    <>
      <ListGroup title="Profile">
        <DisplayNameForm saved={profile.data.displayName} />
        <TimeZoneField saved={profile.data.timeZone} />
      </ListGroup>
      <ListGroup title="Modules" id="modules">
        <BusinessSwitch on={profile.data.businessEnabled} />
      </ListGroup>
    </>
  )
}

function DisplayNameForm({ saved }: { saved: string | null }) {
  const update = useUpdateProfile()
  const id = useId()
  // Null until the field is edited, so it follows the saved name.
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const value = draft ?? saved ?? ''

  let next: string | null = saved
  let problem: string | null = null
  try {
    next = normaliseDisplayName(value)
  } catch (e) {
    problem = errorText(e, 'That name cannot be saved')
  }
  const changed = next !== saved

  const save = async () => {
    if (problem) return setError(problem)
    if (!changed) return setDraft(null)
    setError(null)
    try {
      await update.mutateAsync({ displayName: next })
      setDraft(null)
      toast.success('Display name saved')
    } catch (e) {
      setError(errorText(e, 'Could not save your display name'))
    }
  }

  return (
    <form
      className="flex flex-col gap-1.5 px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <label htmlFor={id} className="text-sm font-medium text-muted">
        Display name
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id={id}
          type="text"
          autoComplete="nickname"
          // Room for stray spaces in a pasted name; the limit is checked on the trimmed text.
          maxLength={DISPLAY_NAME_MAX * 2}
          value={value}
          onChange={(e) => {
            setDraft(e.target.value)
            setError(null)
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-note`}
          className={cn(fieldClass, 'min-w-0 flex-1', error && 'border-negative')}
        />
        <ActionButton
          type="submit"
          variant="primary"
          disabled={update.isPending || (!changed && !problem)}
        >
          {update.isPending ? (
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          ) : null}
          Save
        </ActionButton>
      </div>
      {error ? (
        <p id={`${id}-note`} role="alert" className="text-[13px] text-negative">
          {error}
        </p>
      ) : (
        <p id={`${id}-note`} className="text-[13px] text-faint">
          Shown in the menu. Leave it empty to use the start of your email.
        </p>
      )}
    </form>
  )
}

function TimeZoneField({ saved }: { saved: string }) {
  const update = useUpdateProfile()
  const id = useId()
  // The select shows the choice while it saves, and goes back if the save fails.
  const shown = update.isPending ? (update.variables?.timeZone ?? saved) : saved
  // A zone saved from outside the list stays selectable under its own name.
  const listed = CANADIAN_TIME_ZONES.some((z) => z.value === shown)

  const choose = (timeZone: string) => {
    if (update.isPending || timeZone === saved) return
    update.mutate(
      { timeZone },
      {
        onSuccess: () => toast.success('Time zone saved'),
        onError: (e) => toast.error(errorText(e, 'Could not save your time zone')),
      }
    )
  }

  return (
    <div className="flex flex-col gap-1.5 px-4 py-4">
      <label htmlFor={id} className="text-sm font-medium text-muted">
        Time zone
      </label>
      <select
        id={id}
        value={shown}
        disabled={update.isPending}
        onChange={(e) => choose(e.target.value)}
        aria-describedby={`${id}-note`}
        className={cn(fieldClass, 'min-w-0 disabled:opacity-60')}
      >
        {listed ? null : <option value={shown}>{shown}</option>}
        {CANADIAN_TIME_ZONES.map((z) => (
          <option key={z.value} value={z.value}>
            {z.label}
          </option>
        ))}
      </select>
      <p id={`${id}-note`} className="text-[13px] text-faint">
        Sets when a day and a month start and end for you.
      </p>
    </div>
  )
}

function BusinessSwitch({ on }: { on: boolean }) {
  const update = useUpdateProfile()
  // The switch shows the choice while it saves, and goes back if the save fails.
  const shown = update.isPending ? (update.variables?.businessEnabled ?? on) : on

  const toggle = () => {
    if (update.isPending) return
    update.mutate(
      { businessEnabled: !on },
      { onError: () => toast.error('Could not save that setting') }
    )
  }

  return (
    <div className="flex min-h-14 min-w-0 items-center gap-3 px-4 py-3">
      <IconTile icon={Briefcase} tone="violet" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-base text-text">Business</span>
        <span className="text-[13px] text-muted">
          Cash, spend, revenue and unpaid invoices from a business-bank snapshot recorded through
          the API (Venn, for example)
        </span>
      </span>
      <StatusToggle on={shown} onLabel="On" offLabel="Off" label="Business" onClick={toggle} />
    </div>
  )
}
