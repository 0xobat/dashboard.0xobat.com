import { test, expect } from '@playwright/test'
import {
  domainFor,
  iconLinksFromHtml,
  institutionKey,
  sniffImageType,
} from '../../lib/finance/institution-logo'

test('institution names share a key across qualifiers and case', () => {
  expect(institutionKey('Wealthsimple (Canada)')).toBe('wealthsimple')
  expect(institutionKey('Wealthsimple')).toBe('wealthsimple')
  expect(institutionKey('American Express (Canada)')).toBe('american express')
  expect(domainFor('American Express (Canada)')).toBe('americanexpress.com')
  expect(domainFor('CIBC')).toBe('cibc.com')
  expect(domainFor('Some Credit Union')).toBeNull()
})

test('icon links resolve against the page and put apple-touch-icon first', () => {
  const html = `
    <link rel="stylesheet" href="/a.css">
    <link rel="icon" sizes="16x16" href="/f16.png">
    <link rel="icon" sizes="32x32" href="https://cdn.example.com/f32.png">
    <link rel="apple-touch-icon" href="touch.png">`
  expect(iconLinksFromHtml(html, 'https://www.example.com/en/')).toEqual([
    'https://www.example.com/en/touch.png',
    'https://cdn.example.com/f32.png',
    'https://www.example.com/f16.png',
  ])
})

test('only real image bytes are accepted', () => {
  expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]))).toBe('image/png')
  expect(sniffImageType(new Uint8Array([0, 0, 1, 0, 1]))).toBe('image/x-icon')
  expect(sniffImageType(new TextEncoder().encode('<svg xmlns="x"></svg>'))).toBe('image/svg+xml')
  expect(sniffImageType(new TextEncoder().encode('<!doctype html><html>'))).toBeNull()
})
