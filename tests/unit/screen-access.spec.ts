import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { CategorySelector } from '../../components/finance/category-selector'
import { ProgressBar } from '../../components/ui/progress-bar'
import { renderFailed, renderHtml, testClient } from './helpers/render'

const screens = ['app', 'components'].flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => ({ path: `${dir}/${f}`, src: readFileSync(`${dir}/${f}`, 'utf8') }))
)
const settingsUi = readFileSync('components/settings/settings-ui.tsx', 'utf8')

/** The opening tag starting at `from`, skipping the `>` of arrow functions. */
function openingTag(src: string, from: number): string {
  let depth = 0
  for (let i = from; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') depth--
    else if (src[i] === '>' && depth === 0) return src.slice(from, i + 1)
  }
  return src.slice(from)
}

test('every text field and select is 16px on phone, so iOS does not zoom in', () => {
  let fields = 0
  for (const { path, src } of screens) {
    for (const match of src.matchAll(/<(input|select|textarea)\b/g)) {
      const tag = openingTag(src, match.index)
      if (/type="(checkbox|file|hidden|radio)"/.test(tag)) continue
      fields++
      // Class names held in a constant: read the constant too.
      const names = tag.match(/\b([A-Z][A-Z_]{3,}|fieldClass)\b/g) ?? []
      const constants = names.map(
        (n) => new RegExp(`const ${n} =[\\s\\S]*?\\n\\n`).exec(`${src}\n${settingsUi}`)?.[0] ?? ''
      )
      expect([tag, ...constants].join('\n'), `${path}: ${tag}`).toMatch(/[\s'"`]text-base\b/)
    }
  }
  expect(fields).toBeGreaterThan(20)
})

test('no control hides the focus ring without drawing another', () => {
  for (const { path, src } of screens) {
    expect(src, path).not.toMatch(/focus:border-accent focus:outline-none/)
  }
  const list = readFileSync('components/finance/transaction-list.tsx', 'utf8')
  // The search box's ring is drawn around the icon and the field together.
  expect(list).toContain('has-[input:focus-visible]:outline-accent')
})

test('a progress bar has a name', () => {
  const html = renderHtml(ProgressBar, { label: 'Groceries budget spent', value: 5, max: 10 })
  expect(html).toContain('role="progressbar" aria-label="Groceries budget spent"')
})

test('the category picker keeps its clear button outside the trigger', () => {
  const client = testClient()
  const empty = { INCOME: [], FIXED: [], INVESTMENT: [], TRANSFER: [] }
  client.setQueryData(['categories'], {
    ...empty,
    PERSONAL: [{ id: 'c1', name: 'Groceries', type: 'PERSONAL' }],
  })
  const html = renderHtml(CategorySelector, { value: 'c1', onChange: () => {} }, { client })
  expect(html).toContain('aria-label="Clear Groceries"')
  expect(html).not.toContain('role="button"')
  const trigger = html.slice(html.indexOf('<button'), html.indexOf('</button>'))
  expect(trigger).toContain('Groceries')
  expect(trigger).not.toContain('Clear Groceries')
})

test('the category picker says when its categories did not load', async () => {
  const html = await renderFailed(CategorySelector, { value: 'c1', onChange: () => {} })
  expect(html).toContain('Could not load categories')
})

test('the category picker tells a screen reader which option is highlighted', () => {
  const src = readFileSync('components/finance/category-selector.tsx', 'utf8')
  expect(src).toContain('role="combobox"')
  expect(src).toContain('aria-activedescendant=')
  expect(src).toContain('id={`${listId}-${currentIndex}`}')
})

test('every dialog is a Radix dialog, and ours give focus back to what opened them', () => {
  for (const { path, src } of screens) expect(src, path).not.toContain('role="dialog"')
  expect(existsSync('hooks/use-modal-dismiss.ts')).toBe(false)
  for (const path of [
    'components/settings/settings-ui.tsx',
    'components/finance/account-link-dialog.tsx',
  ]) {
    const src = readFileSync(path, 'utf8')
    expect(src, path).toContain('onCloseAutoFocus={onCloseAutoFocus}')
  }
})

test('reopening a review keeps notes that were typed but not saved', () => {
  const src = readFileSync('components/review/review-walkthrough.tsx', 'utf8')
  // A key that changes on reopen would remount the notes field and empty it.
  expect(src).toContain('<Walkthrough key={data.month} review={data} />')
  expect(src).toContain('const notes = draft ?? review.notes')
})
