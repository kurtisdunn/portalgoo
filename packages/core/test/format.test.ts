import { describe, expect, it } from 'vitest'
import {
  EMPTY,
  formatBitsPerSecond,
  formatBytes,
  formatBytesParts,
  formatBytesPerSecond,
  formatCelsius,
  formatDate,
  formatDateTime,
  formatDuration,
  formatInteger,
  formatNumber,
  formatParts,
  formatPercent,
  formatPerSecond,
  formatRelativeTime,
  formatTime,
  formatUptime,
  formatValue,
} from '../src/format'

describe('numbers', () => {
  it('uses one decimal under 10 and none from 10, dropping .0', () => {
    expect(formatNumber(6.14)).toBe('6.1')
    expect(formatNumber(6)).toBe('6')
    expect(formatNumber(14.6)).toBe('15')
    expect(formatNumber(3360)).toBe('3,360')
    expect(formatNumber(0)).toBe('0')
    expect(formatInteger(3360.7)).toBe('3,361')
  })
  it('shows a dash for missing values', () => {
    expect(formatNumber(null)).toBe(EMPTY)
    expect(formatNumber(NaN)).toBe(EMPTY)
    expect(formatBytes(undefined)).toBe(EMPTY)
    expect(formatPercent(Infinity)).toBe(EMPTY)
  })
})

describe('bytes', () => {
  it('is decimal', () => {
    expect(formatBytes(212_000_000_000)).toBe('212 GB')
    expect(formatBytes(6_123_456_789)).toBe('6.1 GB')
    expect(formatBytes(1_500_000_000_000)).toBe('1.5 TB')
    expect(formatBytes(999)).toBe('999 B')
    expect(formatBytes(1000)).toBe('1 kB')
    expect(formatBytes(0)).toBe('0 B')
  })
  it('moves up a unit instead of showing 1,000', () => {
    expect(formatBytes(999_600)).toBe('1 MB')
  })
  it('gives parts for styling the unit', () => {
    expect(formatBytesParts(212e9)).toEqual({ value: '212', unit: 'GB' })
  })
})

describe('rates', () => {
  it('formats bytes, bits and counts per second', () => {
    expect(formatBytesPerSecond(1_250_000)).toBe('1.3 MB/s')
    expect(formatBitsPerSecond(96_000_000)).toBe('96 Mbit/s')
    expect(formatPerSecond(12)).toBe('12/s')
    expect(formatPerSecond(12, 'tx')).toBe('12 tx/s')
  })
})

describe('percent and temperature', () => {
  it('formats', () => {
    expect(formatPercent(14.2)).toBe('14%')
    expect(formatPercent(9.46)).toBe('9.5%')
    expect(formatCelsius(52.4)).toBe('52 °C')
  })
})

describe('durations', () => {
  it('uses the largest whole unit', () => {
    expect(formatDuration(3 * 86400 + 4 * 3600)).toBe('3 days')
    expect(formatDuration(86400)).toBe('1 day')
    expect(formatDuration(3600)).toBe('1 hour')
    expect(formatDuration(240)).toBe('4 min')
    expect(formatDuration(12)).toBe('12 seconds')
    expect(formatDuration(0)).toBe('0 seconds')
  })
  it('has a short form with two units', () => {
    expect(formatDuration(3 * 86400 + 4 * 3600 + 5, { style: 'short' })).toBe('3d 4h')
    expect(formatDuration(252, { style: 'short' })).toBe('4m 12s')
    expect(formatDuration(3600, { style: 'short' })).toBe('1h')
    expect(formatDuration(0, { style: 'short' })).toBe('0s')
  })
  it('reads uptime', () => {
    expect(formatUptime(3 * 86400 + 100)).toBe('Up 3 days')
  })
})

describe('times', () => {
  const t = Date.UTC(2026, 11, 1, 3, 31) / 1000
  it('formats dates and 24-hour times in a zone', () => {
    expect(formatDate(t, { timeZone: 'UTC' })).toBe('1 Dec 2026')
    expect(formatTime(t, { timeZone: 'UTC' })).toBe('03:31')
    expect(formatDateTime(new Date(t * 1000), { timeZone: 'UTC' })).toBe('1 Dec 2026, 03:31')
  })
  it('formats relative times', () => {
    const now = t
    expect(formatRelativeTime(now - 10, now)).toBe('just now')
    expect(formatRelativeTime(now - 50, now)).toBe('1 min ago')
    expect(formatRelativeTime(now - 300, now)).toBe('5 min ago')
    expect(formatRelativeTime(now - 3 * 3600, now)).toBe('3 hours ago')
    expect(formatRelativeTime(now - 30 * 3600, now)).toBe('yesterday')
    expect(formatRelativeTime(now - 4 * 86400, now)).toBe('4 days ago')
    expect(formatRelativeTime(now + 300, now)).toBe('in 5 min')
    expect(formatRelativeTime(now - 40 * 86400, now, { timeZone: 'UTC' })).toBe('22 Oct 2026')
  })
})

describe('by format name', () => {
  it('dispatches', () => {
    expect(formatValue(212e9, 'bytes')).toBe('212 GB')
    expect(formatValue(1834, 'integer')).toBe('1,834')
    expect(formatValue(14.2, 'percent')).toBe('14%')
    expect(formatValue(12, 'perSecond', { unit: 'tx' })).toBe('12 tx/s')
    expect(formatValue(12, 'perSecond')).toBe('12/s')
    expect(formatValue(1.256, 'ratio')).toBe('1.26')
    expect(formatValue(90000, 'duration')).toBe('1 day')
    expect(formatValue('4.0.12', 'text')).toBe('4.0.12')
    expect(formatValue(null, 'bytes')).toBe(EMPTY)
    expect(formatParts(52, 'celsius')).toEqual({ value: '52', unit: '°C' })
    expect(formatValue(5, 'number', { unit: 'streams' })).toBe('5 streams')
  })
})
