'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FileUp, Loader2, Upload, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { AppShell } from '@/components/shell/app-shell'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { ListSkeleton } from '@/components/ui/loading-skeleton'
import { errorText } from '@/lib/error-text'
import { cn } from '@/lib/utils'
import { invalidateLedger } from '@/hooks/report-queries'
import { useAccounts } from '@/hooks/use-accounts'
import {
  ActionButton,
  BackLink,
  ListGroup,
  SettingsDialog,
  fieldClass,
} from '@/components/settings/settings-ui'
import {
  discardImportBatch,
  getImportBatches,
  mapImportAccount,
  publishImportBatch,
  stageUpload,
  type ImportBatchView,
  type StageUploadResult,
} from '@/actions/finance/import'

const SOURCE_LABEL: Record<ImportBatchView['source'], string> = {
  monarch: 'Monarch',
  cibc_visa: 'CIBC Visa',
  cibc_chequing: 'CIBC chequing',
  wealthsimple: 'Wealthsimple statements',
  wealthsimple_card: 'Wealthsimple card',
  amex: 'American Express',
  generic_csv: 'Other bank CSV',
}

const FORMATS = [
  'Monarch transactions export',
  'CIBC Visa or chequing CSV',
  'Wealthsimple monthly statement CSVs (keep the file names)',
  'Wealthsimple credit card CSV',
  'American Express activity CSV',
  'Any other bank CSV with the columns below',
]

type Unmapped = Extract<StageUploadResult, { success: true }>['unmapped'][number]
const unmappedId = (u: Pick<Unmapped, 'source' | 'key'>) => `${u.source}|${u.key}`

const MAX_UPLOAD_BYTES = 1_000_000

const money = (value: string) =>
  new Intl.NumberFormat('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Number(value)
  )

const STATUS_STYLE: Record<ImportBatchView['status'], { label: string; className: string }> = {
  STAGED: { label: 'Staged', className: 'border-accent/40 bg-accent-soft text-accent' },
  PUBLISHED: { label: 'Published', className: 'border-positive/40 bg-positive-soft text-positive' },
  DISCARDED: { label: 'Discarded', className: 'border-line bg-surface-2 text-muted' },
}

const count = (n: number, word: string, plural = `${word}s`) =>
  `${n.toLocaleString()} ${n === 1 ? word : plural}`

function dateRange(b: ImportBatchView): string {
  if (!b.firstDate) return 'No rows'
  return b.firstDate === b.lastDate ? b.firstDate : `${b.firstDate} to ${b.lastDate}`
}

function StatusPill({ status }: { status: ImportBatchView['status'] }) {
  const s = STATUS_STYLE[status]
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center rounded-chip border px-2.5 text-[12px] font-medium',
        s.className
      )}
    >
      {s.label}
    </span>
  )
}

function Stat({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className="flex flex-col">
      <dt className="text-[12px] text-faint">{label}</dt>
      <dd className={cn('text-sm tabular-nums', warn && value > 0 ? 'text-accent' : 'text-text')}>
        {value.toLocaleString()}
      </dd>
    </div>
  )
}

type Pending = { batch: ImportBatchView; action: 'publish' | 'discard' }

export default function ImportPage() {
  const [batches, setBatches] = useState<ImportBatchView[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [isWorking, setIsWorking] = useState(false)

  const inputRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [isUploading, setIsUploading] = useState(false)
  const [result, setResult] = useState<StageUploadResult | null>(null)
  // The files of the last upload that left rows unmapped, kept to stage again once mapped.
  const [heldFiles, setHeldFiles] = useState<File[]>([])
  const [choice, setChoice] = useState<Record<string, string>>({})
  const [mapped, setMapped] = useState<Record<string, string>>({})
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const [mapError, setMapError] = useState<string | null>(null)
  // Mapped generic files the user asked to move to another account.
  const [changing, setChanging] = useState<Record<string, boolean>>({})

  const accounts = useAccounts()

  const queryClient = useQueryClient()

  const fetchBatches = async () => {
    try {
      setBatches(await getImportBatches())
      setLoadError(false)
    } catch (err) {
      console.error('Failed to load import batches:', err)
      setLoadError(true)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    fetchBatches()
  }, [])

  const retryLoad = () => {
    setIsLoading(true)
    void fetchBatches()
  }

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0)
  const tooLarge = totalBytes > MAX_UPLOAD_BYTES

  const clearMapping = () => {
    setHeldFiles([])
    setChoice({})
    setMapped({})
    setMapError(null)
    setChanging({})
  }

  const stage = async (toStage: File[]) => {
    if (toStage.length === 0) return
    const data = new FormData()
    for (const f of toStage) data.append('files', f)
    try {
      setIsUploading(true)
      const res = await stageUpload(data)
      setResult(res)
      if (res.success) {
        clearMapping()
        if (res.unmapped.length > 0 || res.mapped.length > 0) setHeldFiles(toStage)
        setFiles([])
        if (inputRef.current) inputRef.current.value = ''
        await fetchBatches()
      }
    } catch (err) {
      setResult({
        success: false,
        error: errorText(err, 'Could not upload the files. Try again.'),
      })
    } finally {
      setIsUploading(false)
    }
  }

  const handleUpload = () => {
    if (tooLarge) return
    void stage(files)
  }

  const handleMap = async (u: Unmapped) => {
    const id = unmappedId(u)
    const accountId = choice[id]
    if (!accountId) return
    try {
      setSavingKey(id)
      setMapError(null)
      const res = await mapImportAccount({ source: u.source, key: u.key, accountId })
      if (res.success) {
        const saved = { ...mapped, [id]: res.accountName }
        setMapped(saved)
        // Once every unmapped file has its account, bring its rows in without
        // asking for the files again. Moving a file that was already staged
        // stays a manual step: its batch has to be discarded first.
        const unmapped = result?.success ? result.unmapped : []
        const allMapped = unmapped.length > 0 && unmapped.every((x) => saved[unmappedId(x)])
        const moving = Object.values(changing).some(Boolean)
        if (allMapped && !moving && heldFiles.length > 0) {
          setSavingKey(null)
          await stage(heldFiles)
        }
      } else setMapError(res.error)
    } catch (err) {
      setMapError(errorText(err, 'Could not save the account. Try again.'))
    } finally {
      setSavingKey(null)
    }
  }

  const handleConfirm = async () => {
    if (!pending) return
    try {
      setIsWorking(true)
      if (pending.action === 'publish') {
        await publishImportBatch(pending.batch.id)
        toast.success('Batch published; its rows now count in reports')
      } else {
        await discardImportBatch(pending.batch.id)
        toast.success('Batch discarded; its rows were removed')
      }
      setPending(null)
      void invalidateLedger(queryClient)
      await fetchBatches()
    } catch (err) {
      toast.error(
        errorText(
          err,
          pending.action === 'publish'
            ? 'Could not publish the batch. Try again.'
            : 'Could not discard the batch. Try again.'
        )
      )
    } finally {
      setIsWorking(false)
    }
  }

  // Files still waiting for an account, then mapped ones the user wants to move.
  const toMap: Unmapped[] =
    result?.success === true
      ? [...result.unmapped, ...result.mapped.filter((m) => changing[unmappedId(m)])]
      : []

  const staged = batches.filter((b) => b.status === 'STAGED')
  const history = batches.filter((b) => b.status !== 'STAGED')

  const renderBatch = (b: ImportBatchView) => (
    <div key={b.id} className="flex flex-col gap-3 px-4 py-3">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-base text-text">{SOURCE_LABEL[b.source]}</span>
          <span className="truncate text-[13px] text-muted">
            {[b.account ?? 'Several accounts', b.filename, dateRange(b)]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        <StatusPill status={b.status} />
      </div>
      <dl className="grid grid-cols-3 gap-2">
        <Stat label="Rows" value={b.rowCount} />
        <Stat label="Duplicates" value={b.duplicateCount} warn />
        <Stat label="To review" value={b.reviewCount} warn />
      </dl>
      {b.status === 'STAGED' ? (
        <div className="flex flex-wrap gap-2">
          <ActionButton
            variant="primary"
            onClick={() => setPending({ batch: b, action: 'publish' })}
          >
            <CheckCircle2 size={16} aria-hidden="true" />
            Publish
          </ActionButton>
          <ActionButton onClick={() => setPending({ batch: b, action: 'discard' })}>
            <XCircle size={16} aria-hidden="true" />
            Discard
          </ActionButton>
        </div>
      ) : null}
    </div>
  )

  return (
    <AppShell title="Import">
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <div>
          <BackLink />
          <p className="text-sm text-muted">
            Uploaded files are staged first. Staged rows appear in no report until you publish the
            batch; discarding removes them.
          </p>
        </div>

        <ListGroup title="Upload">
          <div className="flex flex-col gap-3 px-4 py-4">
            <ul className="flex flex-col gap-0.5 text-[13px] text-muted">
              {FORMATS.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <p className="text-[13px] text-muted">
              A CSV from any other bank works when its first row names a date column (Date,
              Transaction date, Posted date or Posting date), a description column (Description,
              Merchant, Payee, Name, Details, Memo or Transaction) and either an Amount column or
              Debit and Credit columns (Withdrawals and Deposits also work). In an Amount column a
              negative number is money out and a positive number is money in; a file whose amounts
              are all positive with a separate type column is refused. The file name decides which
              account the rows go to, so keep one name per account; the first time you upload a name
              you choose its account here.
            </p>
            <label
              htmlFor="import-files"
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-dashed border-line-strong bg-bg px-3 py-2 text-sm text-muted hover:text-text"
            >
              <FileUp size={18} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate">
                {files.length === 0
                  ? 'Choose CSV files'
                  : files.length === 1
                    ? files[0]!.name
                    : `${files.length} files selected`}
              </span>
            </label>
            <input
              ref={inputRef}
              id="import-files"
              type="file"
              accept=".csv,text/csv"
              multiple
              className="sr-only"
              onChange={(e) => {
                setFiles(Array.from(e.target.files ?? []))
                setResult(null)
                clearMapping()
              }}
            />
            {tooLarge ? (
              <p role="alert" className="text-sm text-negative">
                These files add up to more than 1 MB; upload them in smaller groups.
              </p>
            ) : null}
            <div>
              <ActionButton
                variant="primary"
                onClick={handleUpload}
                disabled={files.length === 0 || tooLarge || isUploading}
              >
                {isUploading ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Upload size={16} aria-hidden="true" />
                )}
                Stage files
              </ActionButton>
            </div>
            {result ? (
              <div role="status" className="flex flex-col gap-1 text-sm">
                {result.success ? (
                  <>
                    <p
                      className={cn(
                        'flex items-center gap-2',
                        result.batches.length === 0 && result.unmapped.length > 0
                          ? 'text-text'
                          : 'text-positive'
                      )}
                    >
                      <CheckCircle2 size={16} aria-hidden="true" />
                      {result.batches.length === 0
                        ? result.unmapped.length > 0
                          ? 'Nothing staged yet: choose an account below'
                          : 'Nothing new to stage'
                        : `Staged ${count(
                            result.batches.reduce((s, b) => s + b.rowCount, 0),
                            'row'
                          )} in ${count(result.batches.length, 'batch', 'batches')}`}
                    </p>
                    {result.skipped > 0 ? (
                      <p className="text-muted">
                        Skipped {count(result.skipped, 'row')} already in the ledger.
                      </p>
                    ) : null}
                    {result.afterCutover > 0 ? (
                      <p className="text-muted">
                        Left out {count(result.afterCutover, 'row')} dated after the account’s
                        cutover; live sync owns those days.
                      </p>
                    ) : null}
                    {result.beforeStart.rows > 0 ? (
                      <p className="text-muted">
                        Left out {count(result.beforeStart.rows, 'row')} dated before{' '}
                        {result.beforeStart.since}, where the ledger starts.
                      </p>
                    ) : null}
                    {result.batches.length > 0 ? (
                      <p className="text-muted">
                        {`These rows add up to ${money(result.totals.moneyOut)} of money out and ${money(result.totals.moneyIn)} of money in. If that looks reversed, discard the batch: the file's amounts have the opposite sign.`}
                      </p>
                    ) : null}
                    {result.mapped.map((m) => {
                      const id = unmappedId(m)
                      const name =
                        mapped[id] ??
                        (accounts.data ?? []).find((a) => a.id === m.accountId)?.name ??
                        'its saved account'
                      return (
                        <p key={id} className="flex flex-wrap items-center gap-x-2 text-muted">
                          <span className="min-w-0 break-words">
                            {m.key}: {count(m.rows, 'row')} went to{' '}
                            <span className="text-text">{name}</span>.
                          </span>
                          {changing[id] ? null : (
                            <button
                              type="button"
                              onClick={() => setChanging((c) => ({ ...c, [id]: true }))}
                              className="inline-flex min-h-11 items-center rounded-control px-1 font-medium text-accent hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                            >
                              Wrong account?
                            </button>
                          )}
                        </p>
                      )
                    })}
                    {result.contextOnly > 0 ? (
                      <p className="text-muted">
                        {count(result.contextOnly, 'investment statement')} read for balances only.
                      </p>
                    ) : null}
                    {toMap.length > 0 ? (
                      <div className="mt-2 flex flex-col gap-3 border-t border-line pt-3">
                        {result.unmapped.length > 0 ? (
                          <p className="text-text">
                            Some rows were not staged because they are not mapped to an account yet.
                            Choose the account for each and save: the rows are staged as soon as the
                            last one is saved.
                          </p>
                        ) : null}
                        {toMap.length > result.unmapped.length ? (
                          <p className="text-text">
                            To move a file to another account: discard its staged batch below,
                            choose the account here, save, then stage the files again. Rows already
                            staged or published do not move.
                          </p>
                        ) : null}
                        {accounts.isLoading ? (
                          <p className="text-muted">Loading your accounts…</p>
                        ) : accounts.isError ? (
                          <LoadError
                            title="Could not load your accounts"
                            onRetry={() => void accounts.refetch()}
                          />
                        ) : (accounts.data ?? []).length === 0 ? (
                          <p className="text-muted">
                            You have no accounts yet.{' '}
                            <Link
                              href="/settings/accounts"
                              className="text-accent underline underline-offset-2"
                            >
                              Add an account
                            </Link>{' '}
                            first, then upload the file again.
                          </p>
                        ) : (
                          toMap.map((u) => {
                            const id = unmappedId(u)
                            const selectId = `map-${id}`
                            return (
                              <div key={id} className="flex flex-col gap-1.5">
                                <label htmlFor={selectId} className="min-w-0 text-muted">
                                  <span className="text-text">{SOURCE_LABEL[u.source]}</span>
                                  {' · '}
                                  <span className="break-words">{u.key}</span>
                                  {' · '}
                                  {count(u.rows, 'row')}
                                </label>
                                <div className="flex flex-wrap items-center gap-2">
                                  <select
                                    id={selectId}
                                    value={choice[id] ?? ''}
                                    onChange={(e) => {
                                      setChoice((c) => ({ ...c, [id]: e.target.value }))
                                      setMapped((m) => {
                                        const { [id]: _saved, ...rest } = m
                                        return rest
                                      })
                                    }}
                                    className={cn(fieldClass, 'min-w-0 flex-1 sm:max-w-xs')}
                                  >
                                    <option value="">Choose an account</option>
                                    {(accounts.data ?? []).map((a) => (
                                      <option key={a.id} value={a.id}>
                                        {a.name}
                                      </option>
                                    ))}
                                  </select>
                                  <ActionButton
                                    onClick={() => void handleMap(u)}
                                    disabled={!choice[id] || savingKey !== null || isUploading}
                                  >
                                    {savingKey === id ? (
                                      <Loader2
                                        size={16}
                                        className="animate-spin"
                                        aria-hidden="true"
                                      />
                                    ) : null}
                                    Save
                                  </ActionButton>
                                </div>
                                {mapped[id] ? (
                                  <p className="flex items-center gap-2 text-positive">
                                    <CheckCircle2 size={16} aria-hidden="true" />
                                    Saved: these rows will go to {mapped[id]}.
                                  </p>
                                ) : null}
                              </div>
                            )
                          })
                        )}
                        {mapError ? (
                          <p role="alert" className="flex items-center gap-2 text-negative">
                            <XCircle size={16} aria-hidden="true" />
                            {mapError}
                          </p>
                        ) : null}
                        {Object.keys(mapped).length > 0 ? (
                          heldFiles.length > 0 ? (
                            <div className="flex flex-col gap-1.5">
                              <p className="text-muted">
                                Stage the same files again to bring in the rows you just mapped.
                                Rows already staged are skipped.
                              </p>
                              <div>
                                <ActionButton
                                  variant="primary"
                                  onClick={() => void stage(heldFiles)}
                                  disabled={isUploading || savingKey !== null}
                                >
                                  {isUploading ? (
                                    <Loader2
                                      size={16}
                                      className="animate-spin"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Upload size={16} aria-hidden="true" />
                                  )}
                                  Stage again
                                </ActionButton>
                              </div>
                            </div>
                          ) : (
                            <p className="text-muted">
                              Upload the file again to stage the rows you just mapped.
                            </p>
                          )
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="flex items-center gap-2 text-negative">
                    <XCircle size={16} aria-hidden="true" />
                    {result.error}
                  </p>
                )}
              </div>
            ) : null}
          </div>
        </ListGroup>

        {isLoading ? (
          <ListSkeleton items={3} />
        ) : loadError ? (
          <div className="rounded-card border border-line bg-surface">
            <LoadError title="Could not load your imports" onRetry={retryLoad} />
          </div>
        ) : batches.length === 0 ? (
          <div className="rounded-card border border-line bg-surface">
            <EmptyState
              icon={Upload}
              title="No imports yet"
              description="Upload an export above to stage your first batch."
            />
          </div>
        ) : (
          <>
            {staged.length > 0 ? (
              <ListGroup title="Waiting to publish">{staged.map(renderBatch)}</ListGroup>
            ) : null}
            {history.length > 0 ? (
              <ListGroup title="History">{history.map(renderBatch)}</ListGroup>
            ) : null}
          </>
        )}
      </div>

      <SettingsDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
        dismissable={!isWorking}
        title={pending?.action === 'publish' ? 'Publish this batch?' : 'Discard this batch?'}
        description={
          pending
            ? pending.action === 'publish'
              ? `${count(pending.batch.rowCount, 'row')} from ${SOURCE_LABEL[pending.batch.source]} will count in every report.${
                  pending.batch.reviewCount > 0
                    ? ` ${count(pending.batch.reviewCount, 'row')} still need review.`
                    : ''
                }`
              : `${count(pending.batch.rowCount, 'row')} from ${SOURCE_LABEL[pending.batch.source]} will be deleted. This cannot be undone.`
            : null
        }
        footer={
          <>
            <ActionButton onClick={() => setPending(null)} disabled={isWorking}>
              Cancel
            </ActionButton>
            <ActionButton
              variant={pending?.action === 'discard' ? 'danger' : 'primary'}
              onClick={handleConfirm}
              disabled={isWorking}
            >
              {isWorking ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
              {pending?.action === 'discard' ? 'Discard' : 'Publish'}
            </ActionButton>
          </>
        }
      />
    </AppShell>
  )
}
