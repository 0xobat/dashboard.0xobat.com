import { normaliseName } from '../import/normalise'

/**
 * The cutover rule: an account's imported history runs to its `cutoverDate`
 * and Plaid owns every day after it. A Plaid row dated on or before the
 * cutover is already covered by the import, so sync must not insert it (a
 * cursor reset re-delivers up to two years, and late-posting adds land there
 * too).
 */
export function coveredByImport(plaidDate: string, cutoverDate: Date | null | undefined): boolean {
  if (!cutoverDate) return false
  return plaidDate.slice(0, 10) <= cutoverDate.toISOString().slice(0, 10)
}

/** Days after the cutover in which a Plaid row may still echo an imported one. */
export const CUTOVER_ECHO_DAYS = 5
/** How far apart the two dates of one charge can be (transaction vs posted date). */
export const ECHO_MATCH_DAYS = 3

const dayNumber = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / 86_400_000

/** Whether a Plaid row's date falls in the days after the cutover where echoes are checked. */
export function inCutoverEchoWindow(
  plaidDate: string,
  cutoverDate: Date | null | undefined
): boolean {
  if (!cutoverDate) return false
  const day = dayNumber(plaidDate)
  const cutover = dayNumber(cutoverDate.toISOString())
  return day > cutover && day <= cutover + CUTOVER_ECHO_DAYS
}

/** Words too generic to tie two descriptions to one merchant. */
const NOISE_WORDS = new Set([
  'the',
  'and',
  'inc',
  'ltd',
  'llc',
  'corp',
  'com',
  'www',
  'store',
  'shop',
  'online',
  'purchase',
  'payment',
  'pos',
  'debit',
  'credit',
  'card',
  'visa',
  'mastercard',
  'amex',
  'canada',
  'can',
  'ont',
  'toronto',
  'interac',
  'retail',
])

function merchantWords(text: string): Set<string> {
  return new Set(
    normaliseName(text)
      .split(' ')
      .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !NOISE_WORDS.has(w))
  )
}

/**
 * Whether two sets of descriptions name the same merchant: some distinctive
 * word (three letters or more, not a number or a generic card word) appears in
 * both. A card export and Plaid spell a merchant differently
 * ("UBER EATS TORONTO" vs "Uber Eats"), but they share its name.
 */
export function sameMerchant(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a.flatMap((t) => [...merchantWords(t)]))
  if (left.size === 0) return false
  return b.some((t) => [...merchantWords(t)].some((w) => left.has(w)))
}

export type EchoCandidate = {
  /** YYYY-MM-DD. */
  date: string
  /** Signed, to the cent. */
  amount: string
  /** Every description the source gives (Plaid merchant name and raw name; import description and original). */
  descriptions: readonly string[]
}

export type ImportedEchoRow = EchoCandidate & { id: string }

/**
 * The imported row a live Plaid row just after the cutover repeats, or null.
 * Sources date a charge differently (a card export uses the transaction date,
 * Plaid the posted date), so a charge made on or just before the cutover day
 * can come back from Plaid a day or two after it. A Plaid row is that charge
 * only when all of these hold:
 *
 * - it is dated within CUTOVER_ECHO_DAYS after the cutover;
 * - the imported row is dated on or before the cutover (the import holds no
 *   later days) and on or before the Plaid row, at most ECHO_MATCH_DAYS apart;
 * - the amounts are equal to the cent;
 * - the descriptions name the same merchant (sameMerchant);
 * - the imported row has not already been matched to another Plaid row
 *   (`used`): copies pair one for one, so two separate equal charges are
 *   never both absorbed by one imported row.
 *
 * Among several candidates the closest in date wins.
 */
export function findCutoverEcho(
  plaid: EchoCandidate,
  cutoverDate: Date | null | undefined,
  imported: readonly ImportedEchoRow[],
  used: ReadonlySet<string> = new Set()
): string | null {
  if (!cutoverDate || !inCutoverEchoWindow(plaid.date, cutoverDate)) return null
  const day = dayNumber(plaid.date)
  const cutover = dayNumber(cutoverDate.toISOString())
  let best: { id: string; gap: number } | null = null
  for (const r of imported) {
    if (used.has(r.id)) continue
    const importedDay = dayNumber(r.date)
    const gap = day - importedDay
    if (importedDay > cutover || gap < 0 || gap > ECHO_MATCH_DAYS) continue
    if (Number(r.amount).toFixed(2) !== Number(plaid.amount).toFixed(2)) continue
    if (!sameMerchant(r.descriptions, plaid.descriptions)) continue
    if (!best || gap < best.gap) best = { id: r.id, gap }
  }
  return best?.id ?? null
}

/**
 * Pairs live Plaid rows with the imported rows they repeat, one for one
 * (findCutoverEcho), earliest Plaid row first. Returns the matched Plaid row
 * ids; the rest are separate charges.
 */
export function matchCutoverEchoes<T extends EchoCandidate & { id: string }>(
  plaid: readonly T[],
  cutoverDate: Date | null | undefined,
  imported: readonly ImportedEchoRow[]
): Set<string> {
  const used = new Set<string>()
  const echoes = new Set<string>()
  const ordered = [...plaid].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
  )
  for (const row of ordered) {
    const match = findCutoverEcho(row, cutoverDate, imported, used)
    if (match) {
      used.add(match)
      echoes.add(row.id)
    }
  }
  return echoes
}
