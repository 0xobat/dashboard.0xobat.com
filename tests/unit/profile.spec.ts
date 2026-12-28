import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { Prisma } from '@prisma/client'
import { BusinessGate } from '../../components/business/business-gate'
import { RunwayWidget } from '../../components/dashboard/runway-widget'
import { goalKindOptions } from '../../components/goals/goal-form-modal'
import { NAV_MORE, NAV_TABS, visibleNavItems } from '../../components/shell/nav-items'
import {
  DISPLAY_NAME_MAX,
  normaliseDisplayName,
  parseProfilePatch,
  shownName,
} from '../../lib/finance/profile'
import { readSettings, writeSettings } from '../../lib/finance/user-settings'
import { fakeTables } from './helpers/fake-tables'
import { renderHtml, testClient } from './helpers/render'

// Made-up rows in memory: nothing connects.

test('a display name is trimmed, and an empty one saves as none', () => {
  expect(normaliseDisplayName('  Sam  ')).toBe('Sam')
  expect(normaliseDisplayName('Sam \n  Lee')).toBe('Sam Lee')
  expect(normaliseDisplayName('')).toBeNull()
  expect(normaliseDisplayName('   ')).toBeNull()
  expect(normaliseDisplayName(null)).toBeNull()
})

test('a display name is at most 40 characters after trimming, and must be text', () => {
  const longest = 'a'.repeat(DISPLAY_NAME_MAX)
  expect(DISPLAY_NAME_MAX).toBe(40)
  expect(normaliseDisplayName(`  ${longest}  `)).toBe(longest)
  expect(() => normaliseDisplayName(`${longest}a`)).toThrow('at most 40 characters')
  for (const bad of [7, true, {}, ['Sam'], undefined]) {
    expect(() => normaliseDisplayName(bad)).toThrow('must be text')
  }
})

test('a profile change keeps only the fields it names, each checked', () => {
  expect(parseProfilePatch({})).toEqual({})
  expect(parseProfilePatch({ displayName: ' Sam ' })).toEqual({ displayName: 'Sam' })
  expect(parseProfilePatch({ displayName: '' })).toEqual({ displayName: null })
  expect(parseProfilePatch({ businessEnabled: true })).toEqual({ businessEnabled: true })
  // Anything else the browser sends never reaches the settings row.
  expect(parseProfilePatch({ businessEnabled: false, userId: 'u2', staleDays: 0 })).toEqual({
    businessEnabled: false,
  })
  expect(() => parseProfilePatch({ businessEnabled: 'yes' })).toThrow('Invalid module setting')
  expect(() => parseProfilePatch({ displayName: 'a'.repeat(41) })).toThrow('at most 40')
  for (const bad of [null, 'on', ['x']]) {
    expect(() => parseProfilePatch(bad)).toThrow('Invalid settings')
  }
})

test('the menu shows the saved name, else the email before the @', () => {
  expect(shownName('Sam', 'sam.lee@example.com')).toBe('Sam')
  expect(shownName(null, 'sam.lee@example.com')).toBe('sam.lee')
  expect(shownName('', 'sam.lee@example.com')).toBe('sam.lee')
  expect(shownName(null, null)).toBe('')
  expect(shownName(undefined, 'no-at-sign')).toBe('no-at-sign')
  const menu = readFileSync('components/shell/account-menu.tsx', 'utf8')
  expect(menu).not.toContain('DISPLAY_NAME')
  expect(menu).toContain('shownName(profile.data?.displayName, email)')
})

test('with no settings row the Business module is off and there is no name', async () => {
  fakeTables({ settings: [] })
  expect(await readSettings('u1')).toMatchObject({ businessEnabled: false, displayName: null })
})

test('settings read back the saved module switch and name, and a save is audited', async () => {
  const d = (v: number) => new Prisma.Decimal(v)
  const row = {
    userId: 'u1',
    minRunwayMonths: d(6),
    minChequingMonths: d(1),
    requireZeroCredit: true,
    chequingAccountId: null,
    staleDays: 3,
    businessEnabled: true,
    displayName: 'Sam',
  }
  const { auditLog, settings } = fakeTables({ settings: [row] })
  expect(await readSettings('u1')).toMatchObject({ businessEnabled: true, displayName: 'Sam' })
  // Another user's row is not this one's.
  expect(await readSettings('u2')).toMatchObject({ businessEnabled: false, displayName: null })

  await writeSettings('u1', parseProfilePatch({ businessEnabled: false }), 'update_profile')
  expect(settings[0]).toMatchObject({ businessEnabled: false, displayName: 'Sam' })
  expect(await readSettings('u1')).toMatchObject({ businessEnabled: false, displayName: 'Sam' })
  expect(auditLog).toHaveLength(1)
  expect(auditLog[0]).toMatchObject({
    actor: 'web',
    tool: 'update_profile',
    entityType: 'settings',
  })
})

test('the profile action checks its input and saves through the audited write', () => {
  const action = readFileSync('actions/finance/profile.ts', 'utf8')
  expect(action).toContain('parseProfilePatch(patch)')
  expect(action).toContain("writeSettings(userId, data, 'update_profile')")
  const hook = readFileSync('hooks/use-profile.ts', 'utf8')
  expect(hook).toContain('invalidateQueries({ queryKey: PROFILE_KEY })')
})

test('the Business nav item shows only while the module is on', () => {
  const hrefs = (on: boolean) =>
    visibleNavItems([...NAV_TABS, ...NAV_MORE], { businessEnabled: on }).map((i) => i.href)
  expect(hrefs(true)).toEqual([...NAV_TABS, ...NAV_MORE].map((i) => i.href))
  expect(hrefs(true)).toContain('/business')
  expect(hrefs(false)).not.toContain('/business')
  expect(hrefs(false)).toHaveLength(NAV_TABS.length + NAV_MORE.length - 1)
  // Both places that list the items go through the filter.
  for (const file of ['sidebar-nav', 'menu-drawer']) {
    expect(readFileSync(`components/shell/${file}.tsx`, 'utf8'), file).toContain('visibleNavItems(')
  }
})

test('a new goal offers Revenue only while the Business module is on', () => {
  const kinds = (on: boolean, saved: Parameters<typeof goalKindOptions>[1]) =>
    goalKindOptions(on, saved).map((o) => o.value)
  expect(kinds(true, null)).toEqual(['SAVINGS', 'NET_WORTH', 'REVENUE', 'CUSTOM'])
  expect(kinds(false, null)).toEqual(['SAVINGS', 'NET_WORTH', 'CUSTOM'])
  expect(kinds(false, 'SAVINGS')).toEqual(['SAVINGS', 'NET_WORTH', 'CUSTOM'])
  // A goal that is already a revenue goal keeps its kind in the form.
  expect(kinds(false, 'REVENUE')).toContain('REVENUE')
})

const profile = (businessEnabled: boolean) => ({ displayName: null, businessEnabled })

test('/business says the module is off and links to Settings, instead of a 404', () => {
  const off = testClient()
  off.setQueryData(['profile'], profile(false))
  const html = renderHtml(BusinessGate, {}, { client: off })
  expect(html).toContain('The Business module is off')
  expect(html).toContain('href="/settings#modules"')
  expect(html).not.toContain('No business snapshot yet')

  const on = testClient()
  on.setQueryData(['profile'], profile(true))
  on.setQueryData(['business'], { snapshot: null, figures: null })
  expect(renderHtml(BusinessGate, {}, { client: on })).toContain('No business snapshot yet')

  // Still loading: neither answer yet.
  const loading = renderHtml(BusinessGate, {})
  expect(loading).not.toContain('module is off')
  expect(loading).toContain('aria-busy="true"')
})

test('the runway card shows the business side only while the module is on', () => {
  const render = (businessEnabled: boolean | null) => {
    const client = testClient()
    if (businessEnabled !== null) client.setQueryData(['profile'], profile(businessEnabled))
    client.setQueryData(['business'], { snapshot: null, figures: null })
    client.setQueryData(['personal-runway'], { runway: { months: 3 }, guardrails: [] })
    return renderHtml(RunwayWidget, {}, { client })
  }
  expect(render(true)).toContain('Business')
  expect(render(true)).toContain('No business snapshot yet')
  expect(render(false)).toContain('Personal')
  expect(render(false)).not.toContain('Business')
  // Not loaded yet reads as off, so the side never flashes.
  expect(render(null)).not.toContain('Business')
  const src = readFileSync('components/dashboard/runway-widget.tsx', 'utf8')
  expect(src).toContain('useBusinessView({ enabled: businessEnabled })')
})

test('the other Business surfaces are behind the same switch', () => {
  expect(readFileSync('app/page.tsx', 'utf8')).toContain(
    '{businessEnabled ? <BusinessWidget /> : null}'
  )
  const runway = readFileSync('app/runway/page.tsx', 'utf8')
  expect(runway).toContain("businessEnabled && tab === 'business' ? <BusinessRunway />")
  expect(readFileSync('app/business/page.tsx', 'utf8')).toContain('<BusinessGate />')
})

test('the schema setup has the module switch, off by default, and the display name', () => {
  const sql = readFileSync('prisma/migrations/0_init/migration.sql', 'utf8')
  expect(sql).toContain('"business_enabled" BOOLEAN NOT NULL DEFAULT false')
  expect(sql).toContain('"display_name" TEXT')
})
