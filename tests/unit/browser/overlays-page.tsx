import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AccountSelectionModal } from '@/components/finance/account-selection-modal'
import { CategorySelector } from '@/components/finance/category-selector'
import { SettingsDialog } from '@/components/settings/settings-ui'
import { Toaster } from '@/components/ui/toaster'

/** The page overlays.spec.ts clicks through. `?show=` picks what is on it. */
const log = (line: string) => {
  document.title = document.title ? `${document.title},${line}` : line
}

/** Wired like the desktop transaction row: a dismissed picker is unmounted. */
function Row() {
  const [value, setValue] = useState<string | null>('c1')
  const [editing, setEditing] = useState(true)
  if (!editing) return <p>{value ? 'Groceries' : 'Uncategorized'}</p>
  return (
    <CategorySelector
      value={value}
      onChange={(id) => {
        log(`change:${id}`)
        setValue(id)
        setEditing(false)
      }}
      onDismiss={() => {
        log('dismiss')
        setEditing(false)
      }}
      autoOpen
    />
  )
}

/** Wired like the phone row: the picker stays after a change. */
function Picker() {
  const [value, setValue] = useState<string | null>('c1')
  return <CategorySelector value={value} onChange={setValue} />
}

const screens: Record<string, () => React.ReactNode> = {
  row: () => <Row />,
  picker: () => <Picker />,
  link: () => (
    <AccountSelectionModal
      institution="Test bank"
      accounts={[]}
      onConfirm={() => {}}
      onCancel={() => log('cancel')}
      isSubmitting={false}
    />
  ),
  settings: () => (
    <SettingsDialog open onOpenChange={() => log('cancel')} title="Edit account">
      <input aria-label="Name" />
    </SettingsDialog>
  ),
}

const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
client.setQueryData(['categories'], {
  INCOME: [],
  FIXED: [],
  INVESTMENT: [],
  TRANSFER: [],
  PERSONAL: [{ id: 'c1', name: 'Groceries', type: 'PERSONAL' }],
})

const show = location.hash.slice(1)
const Screen = screens[show]!
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <Screen />
    <Toaster />
  </QueryClientProvider>
)
if (show === 'link' || show === 'settings') {
  setTimeout(() => toast.error('Could not save', { duration: Infinity }), 50)
}
