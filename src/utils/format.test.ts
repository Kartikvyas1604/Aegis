import { describe, expect, it } from 'vitest'
import { formatCountdown, formatNumber, formatRelativeTime, truncateAddress } from './format'

const f = (
  value: number | null,
  type: Parameters<typeof formatNumber>[1]['type'],
  context: 'compact' | 'detailed' = 'compact',
  extra?: Partial<Parameters<typeof formatNumber>[1]>,
) => formatNumber(value, { type, context, ...extra })

describe('formatNumber — null / invalid / zero', () => {
  it('renders placeholder for null, NaN, Infinity', () => {
    expect(f(null, 'fiat_value').display).toBe('--')
    expect(f(NaN, 'token_amount').display).toBe('--')
    expect(f(Infinity, 'percent').display).toBe('--')
    expect(f(null, 'fiat_value').isTiny).toBe(false)
  })
  it('renders typed zero, never signed zero', () => {
    expect(f(0, 'fiat_value').display).toBe('$0.00')
    expect(f(-0, 'token_amount').display).toBe('0')
    expect(f(0, 'percent').display).toBe('0.00%')
    expect(f(0, 'ratio').display).toBe('0x')
  })
})

describe('formatNumber — fiat_value', () => {
  it('keeps 2 decimals with trailing zeros', () => {
    expect(f(42, 'fiat_value').display).toBe('$42.00')
    expect(f(1212.5, 'stable_value', 'detailed').display).toBe('$1,212.50')
  })
  it('tiny markers', () => {
    expect(f(0.004, 'fiat_value').display).toBe('<$0.01')
    expect(f(-0.004, 'fiat_value', 'compact', { sign: 'always' }).display).toBe('-<$0.01')
  })
  it('abbreviates in compact only', () => {
    expect(f(1234.5, 'fiat_value').display).toBe('$1.2K')
    expect(f(1234.5, 'fiat_value', 'detailed').display).toBe('$1,234.50')
    expect(f(1.52e12, 'fiat_value').display).toBe('$1.5T')
    expect(f(999.99, 'fiat_value').display).toBe('$999.99')
    expect(f(1000, 'fiat_value').display).toBe('$1K')
  })
  it('raw is full precision', () => {
    expect(f(1234.5, 'fiat_value').raw).toBe('1234.5')
  })
})

describe('formatNumber — token_amount', () => {
  it('dynamic decimals from token price', () => {
    // BTC @ $84K, detailed threshold $0.0001 → 8+ decimals
    expect(f(1.23456789, 'token_amount', 'detailed', { tokenPriceUsd: 84000 }).display).toBe('1.23456789')
    // compact threshold $0.01 → clamp caps at 6 decimals (spec accepts hiding
    // >$0.01 for expensive tokens at the 6-decimal clamp)
    expect(f(1.23456789, 'token_amount', 'compact', { tokenPriceUsd: 84000 }).display).toBe('1.234568')
    expect(f(0.00123456, 'token_amount', 'compact', { tokenPriceUsd: 84000 }).display).toBe('0.001235')
    expect(f(0.00123456, 'token_amount', 'detailed', { tokenPriceUsd: 84000 }).display).toBe('0.00123456')
  })
  it('compacts large amounts only in compact context', () => {
    expect(f(125234.62, 'token_amount', 'compact', { tokenPriceUsd: 0.5835 }).display).toBe('125.2K')
    expect(f(125234.62, 'token_amount', 'detailed', { tokenPriceUsd: 0.5835 }).display).toBe('125,234.62')
    expect(f(25.62, 'token_amount', 'compact', { tokenPriceUsd: 0.5835 }).display).toBe('25.62')
  })
  it('zero-subscript at >= 3 leading zeros', () => {
    const compact = f(0.00005835, 'token_amount', 'compact')
    expect(compact.display).toBe('0.0₄58')
    expect(compact.isSubscript).toBe(true)
    expect(compact.ariaLabel).toBe('0.000058')
    expect(f(0.00005835, 'token_amount', 'detailed').display).toBe('0.0₄5835')
    expect(f(-0.00005835, 'token_amount', 'compact').display).toBe('-0.0₄58')
    // 2 leading zeros must NOT trigger subscript
    expect(f(0.00123456, 'token_amount', 'compact').display).toBe('0.0012')
  })
  it('tiny amounts that round away to zero', () => {
    const tiny = f(0.0000001, 'token_amount', 'compact')
    expect(tiny.display).toBe('<0.001')
    expect(tiny.isTiny).toBe(true)
  })
  it('no price falls back to 4 decimals and keeps data real', () => {
    expect(f(1.23456, 'token_amount', 'compact').display).toBe('1.2346')
  })
})

describe('formatNumber — token_price', () => {
  it('price tiers per spec', () => {
    expect(f(84000, 'token_price').display).toBe('$84,000.00')
    expect(f(142.1234, 'token_price').display).toBe('$142')
    expect(f(142.1234, 'token_price', 'detailed').display).toBe('$142.12')
    expect(f(12.3456, 'token_price').display).toBe('$12.3')
    expect(f(12.3456, 'token_price', 'detailed').display).toBe('$12.346')
    expect(f(0.1235, 'token_price').display).toBe('$0.124')
    expect(f(0.1235, 'token_price', 'detailed').display).toBe('$0.12350')
  })
  it('never abbreviates, uses subscript for micro prices', () => {
    expect(f(0.00005835, 'token_price').display).toBe('$0.0₄58')
    expect(f(0.00005835, 'token_price', 'detailed').display).toBe('$0.0₄5835')
    expect(f(1.52e12, 'token_price').display).toBe('$1,520,000,000,000.00')
  })
})

describe('formatNumber — percent & ratio', () => {
  it('percent default 2 decimals, scaled for large values', () => {
    expect(f(12.345, 'percent').display).toBe('12.35%')
    expect(f(123.456, 'percent').display).toBe('123.5%')
    expect(f(10250.4, 'percent').display).toBe('10,250%')
    expect(f(10250.4, 'percent', 'detailed').display).toBe('10,250.4%')
    expect(f(0.004, 'percent', 'compact', { sign: 'always' }).display).toBe('+<0.01%')
    expect(f(-0.004, 'percent', 'compact', { sign: 'always' }).display).toBe('-<0.01%')
  })
  it('ratio trims zeros and uses tiny markers', () => {
    expect(f(2.567, 'ratio').display).toBe('2.57x')
    expect(f(2.5, 'ratio').display).toBe('2.5x')
    expect(f(1250, 'ratio').display).toBe('1,250x')
    expect(f(0.004, 'ratio').display).toBe('<0.01x')
  })
})

describe('addresses & time', () => {
  it('truncates addresses First4...Last4', () => {
    expect(truncateAddress('7xKXvB2qFZT7Lt8uw8ihqXySPjuKJNyNnPFb1HzkFp2aB')).toBe('7xKX...p2aB')
    expect(truncateAddress('short')).toBe('short')
  })
  it('relative time', () => {
    const now = Date.now()
    expect(formatRelativeTime(now - 90_000, now)).toBe('2m ago')
    expect(formatRelativeTime(now - 3 * 3600_000, now)).toBe('3h ago')
  })
  it('countdown', () => {
    expect(formatCountdown(Date.now() + 65_000, Date.now())).toMatch(/^1:0[456]$/)
    expect(formatCountdown(Date.now() - 5000, Date.now())).toBe('0:00')
  })
})
