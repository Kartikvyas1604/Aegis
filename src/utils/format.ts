/**
 * AEGIS production number formatting — display only (internal math uses raw
 * precision). Implements the crypto number display spec: never scientific
 * notation, never ellipsis, never -0.00, never NaN; dynamic token decimals,
 * zero-subscript for micro values, K/M/B/T abbreviation, tiny markers.
 * Every result also carries the raw string for copy and an expanded
 * aria-label for accessibility.
 */

export type NumberType = 'fiat_value' | 'stable_value' | 'token_amount' | 'token_price' | 'percent' | 'ratio'
export type NumberContext = 'compact' | 'detailed'
export type SignMode = 'auto' | 'always' | 'never'

export interface FormatOptions {
  type: NumberType
  context: NumberContext
  /** Required for token_amount to compute dynamic decimals. */
  tokenPriceUsd?: number
  /** 'auto' = sign only on negatives; 'always' = +/-; 'never' = absolute. */
  sign?: SignMode
}

export interface FormatResult {
  display: string
  raw: string
  ariaLabel: string
  isTiny: boolean
  isSubscript: boolean
}

const PLACEHOLDER = '--'
const SUBSCRIPT_DIGITS: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
}

export function formatNumber(value: number | null | undefined, options: FormatOptions): FormatResult {
  if (value == null || !isFinite(value) || isNaN(value)) {
    return { display: PLACEHOLDER, raw: '', ariaLabel: 'no data', isTiny: false, isSubscript: false }
  }
  if (Object.is(value, -0) || Math.abs(value) < Number.EPSILON * 10) value = 0

  const abs = Math.abs(value)
  const negative = value < 0
  const raw = toDecimalString(value)

  if (value === 0) return formatZero(options)
  switch (options.type) {
    case 'fiat_value':
    case 'stable_value':
      return formatFiat(value, abs, negative, options, raw)
    case 'token_amount':
      return formatTokenAmount(value, abs, negative, options, raw)
    case 'token_price':
      return formatTokenPrice(value, abs, negative, options, raw)
    case 'percent':
      return formatPercent(value, abs, negative, options, raw)
    case 'ratio':
      return formatRatio(value, abs, negative, options, raw)
  }
}

// ---------- zero ----------

function formatZero(options: FormatOptions): FormatResult {
  const zeroMap: Record<NumberType, string> = {
    fiat_value: '$0.00',
    stable_value: '$0.00',
    token_amount: '0',
    token_price: '$0.00',
    percent: '0.00%',
    ratio: '0x',
  }
  const display = zeroMap[options.type]
  return { display, raw: '0', ariaLabel: display, isTiny: false, isSubscript: false }
}

// ---------- fiat / stable ----------

function formatFiat(value: number, abs: number, negative: boolean, options: FormatOptions, raw: string): FormatResult {
  const isDelta = options.sign === 'always'
  // Tiny: rounds to $0.00 but isn't zero.
  if (abs < 0.005) {
    const marker = isDelta && negative ? '-<$0.01' : isDelta ? '+<$0.01' : '<$0.01'
    return { display: marker, raw, ariaLabel: marker, isTiny: true, isSubscript: false }
  }
  // Compact abbreviates >= 1K; detailed always full with commas.
  if (options.context === 'compact' && abs >= 1000) {
    const { abbreviated, suffix } = abbreviate(abs, options.context)
    const magnitude = `${abbreviated}${suffix}`
    const display = applySign(`$${magnitude}`, negative, options)
    return { display, raw, ariaLabel: display, isTiny: false, isSubscript: false }
  }
  const body = formatWithCommas(abs, 2, { keepTrailingZeros: true })
  const display = applySign(`$${body}`, negative, options)
  return { display, raw, ariaLabel: display, isTiny: false, isSubscript: false }
}

// ---------- token amount ----------

function formatTokenAmount(
  value: number,
  abs: number,
  negative: boolean,
  options: FormatOptions,
  raw: string,
): FormatResult {
  const price = options.tokenPriceUsd
  const [min, max] = options.context === 'compact' ? [0, 6] : [0, 12]
  const threshold = options.context === 'compact' ? 0.01 : 0.0001

  let decimals: number
  if (price != null && price > 0) {
    decimals = clamp(Math.ceil(-Math.log10(threshold / price)), min, max)
  } else {
    // No price available — sensible fallback, flagged as approximate by callers.
    decimals = 4
  }

  const rounded = roundHalfAwayFromZero(abs, decimals)
  if (rounded === 0) {
    const tinyMarker = options.context === 'compact' ? '<0.001' : `0.${'0'.repeat(Math.max(0, decimals - 1))}1`
    const display = applySign(tinyMarker, negative, options)
    return { display, raw, ariaLabel: display, isTiny: true, isSubscript: false }
  }

  const leadingZeros = countLeadingZeros(abs)
  if (leadingZeros >= 3) {
    const sigDigits = options.context === 'compact' ? 2 : 4
    const sub = formatWithSubscript(abs, negative, sigDigits)
    return { display: sub.display, raw, ariaLabel: sub.ariaLabel, isTiny: false, isSubscript: true }
  }

  // Compact summary abbreviates >= 1K (spec §6: token_amount abbreviates in
  // compact contexts only — never in confirmations or order entry).
  if (options.context === 'compact' && abs >= 1000) {
    const { abbreviated, suffix } = abbreviate(abs, options.context)
    const display = applySign(`${abbreviated}${suffix}`, negative, options)
    return { display, raw, ariaLabel: display, isTiny: false, isSubscript: false }
  }

  const body = formatWithCommas(abs, decimals, { trimTrailingZeros: true })
  const display = applySign(body, negative, options)
  return { display, raw, ariaLabel: display, isTiny: false, isSubscript: false }
}

// ---------- token price ----------

function formatTokenPrice(
  value: number,
  abs: number,
  negative: boolean,
  options: FormatOptions,
  raw: string,
): FormatResult {
  const detailed = options.context === 'detailed'
  let body: string
  if (abs >= 1000) {
    body = formatWithCommas(abs, 2, { keepTrailingZeros: true })
  } else if (abs >= 100) {
    body = detailed ? formatWithCommas(abs, 2, { keepTrailingZeros: true }) : String(Math.round(abs))
  } else if (abs >= 1) {
    body = detailed ? abs.toFixed(3) : significantDigits(abs, 3)
  } else {
    const leadingZeros = countLeadingZeros(abs)
    if (leadingZeros >= 3) {
      const sigDigits = detailed ? 4 : 2
      const sub = formatWithSubscript(abs, negative, sigDigits)
      return { display: `$${sub.display}`, raw, ariaLabel: `$${sub.ariaLabel}`, isTiny: false, isSubscript: true }
    }
    body = detailed ? significantDigits(abs, 5, 8) : significantDigits(abs, 3, 8)
  }
  const display = applySign(`$${body}`, negative, options)
  return { display, raw, ariaLabel: display, isTiny: false, isSubscript: false }
}

// ---------- percent ----------

function formatPercent(
  value: number,
  abs: number,
  negative: boolean,
  options: FormatOptions,
  raw: string,
): FormatResult {
  if (abs < 0.005) {
    const marker =
      options.sign === 'never' ? '<0.01%' : negative ? '-<0.01%' : options.sign === 'always' ? '+<0.01%' : '<0.01%'
    return { display: marker, raw, ariaLabel: marker, isTiny: true, isSubscript: false }
  }
  // Context-aware precision: compact drops precision for large values;
  // detailed keeps one extra decimal (e.g. 10,250.4%).
  const decimals = options.context === 'compact' ? (abs >= 1000 ? 0 : abs >= 100 ? 1 : 2) : abs >= 1000 ? 1 : 2
  const body = formatWithCommas(abs, decimals, {
    keepTrailingZeros: options.context === 'compact' && decimals > 0,
    trimTrailingZeros: options.context === 'detailed',
  })
  const display = applySign(`${body}%`, negative, options)
  return { display, raw, ariaLabel: display, isTiny: false, isSubscript: false }
}

// ---------- ratio ----------

function formatRatio(value: number, abs: number, negative: boolean, options: FormatOptions, raw: string): FormatResult {
  if (abs < 0.005) {
    const marker = options.sign === 'never' ? '<0.01x' : negative ? '-<0.01x' : '<0.01x'
    return { display: marker, raw, ariaLabel: marker, isTiny: true, isSubscript: false }
  }
  const body = formatWithCommas(abs, 2, { trimTrailingZeros: true })
  const display = applySign(`${body}x`, negative, options)
  return { display, raw, ariaLabel: display, isTiny: false, isSubscript: false }
}

// ---------- helpers ----------

function applySign(formatted: string, negative: boolean, options: FormatOptions): string {
  const sign = options.sign ?? 'auto'
  if (sign === 'never') return formatted
  if (negative) return `-${formatted}`
  if (sign === 'always') return `+${formatted}`
  return formatted
}

function abbreviate(abs: number, context: NumberContext): { abbreviated: string; suffix: string } {
  const suffixes: [number, string][] = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ]
  for (const [threshold, suffix] of suffixes) {
    if (abs >= threshold) {
      const divided = abs / threshold
      const decimals = context === 'compact' ? 1 : 2
      let formatted = roundHalfAwayFromZero(divided, decimals).toFixed(decimals)
      formatted = context === 'compact' ? formatted.replace(/\.0$/, '') : formatted.replace(/\.?0+$/, '')
      return { abbreviated: formatted, suffix }
    }
  }
  // Callers guard with abs >= 1000; this total fallback keeps the type honest.
  return { abbreviated: formatWithCommas(abs, context === 'compact' ? 1 : 2, { trimTrailingZeros: true }), suffix: '' }
}

function countLeadingZeros(abs: number): number {
  if (abs >= 1) return 0
  const afterDot = abs.toFixed(20).split('.')[1] ?? ''
  let count = 0
  for (const ch of afterDot) {
    if (ch === '0') count++
    else break
  }
  return count
}

function formatWithSubscript(
  abs: number,
  negative: boolean,
  sigDigits: number,
): { display: string; ariaLabel: string } {
  const leadingZeros = countLeadingZeros(abs)
  const totalDecimals = leadingZeros + sigDigits
  const fixedStr = roundHalfAwayFromZero(abs, totalDecimals).toFixed(totalDecimals)
  const afterDot = fixedStr.split('.')[1] ?? ''
  const sigStr = afterDot.slice(leadingZeros, leadingZeros + sigDigits)
  const subscript = String(leadingZeros)
    .split('')
    .map((d) => SUBSCRIPT_DIGITS[d] ?? d)
    .join('')
  const sign = negative ? '-' : ''
  return { display: `${sign}0.0${subscript}${sigStr}`, ariaLabel: `${sign}${fixedStr}` }
}

function significantDigits(abs: number, sigDigits: number, capDecimals = 20): string {
  const magnitude = Math.floor(Math.log10(abs))
  const decimals = clamp(sigDigits - 1 - magnitude, 0, capDecimals)
  return roundHalfAwayFromZero(abs, decimals).toFixed(decimals)
}

function roundHalfAwayFromZero(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return (Math.sign(value) * Math.round(Math.abs(value) * factor)) / factor
}

function formatWithCommas(
  abs: number,
  decimals: number,
  opts: { keepTrailingZeros?: boolean; trimTrailingZeros?: boolean },
): string {
  let fixed = roundHalfAwayFromZero(abs, decimals).toFixed(decimals)
  if (opts.trimTrailingZeros) fixed = fixed.replace(/\.?0+$/, '')
  const [intPart, fracPart] = fixed.split('.')
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fracPart != null && fracPart.length > 0 ? `${withCommas}.${fracPart}` : withCommas
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Best-effort decimal string for JS numbers — never scientific notation. */
function toDecimalString(value: number): string {
  if (value === 0) return '0'
  const str = value.toString()
  if (!str.includes('e') && !str.includes('E')) return str
  return value.toFixed(20).replace(/\.?0+$/, '')
}

// ---------- addresses & time ----------

/** Truncate a Solana address as FirstN...LastN (mono font is expected upstream). */
export function truncateAddress(address: string, chars = 4, delimiter = '...'): string {
  if (address.length <= chars * 2 + delimiter.length) return address
  return `${address.slice(0, chars)}${delimiter}${address.slice(-chars)}`
}

/** Human "2m ago" style timestamps for the activity feed. */
export function formatRelativeTime(isoOrMs: string | number, now: number = Date.now()): string {
  const then = typeof isoOrMs === 'number' ? isoOrMs : new Date(isoOrMs).getTime()
  if (!isFinite(then)) return '--'
  const seconds = Math.max(0, Math.round((now - then) / 1000))
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return `${days}d ago`
}

/** mm:ss countdown for attestation / co-sign expiry timers. */
export function formatCountdown(expiresAtTs: number, now: number = Date.now()): string {
  const secondsLeft = Math.ceil((expiresAtTs - now) / 1000)
  if (!isFinite(secondsLeft)) return '--'
  if (secondsLeft <= 0) return '0:00'
  const minutes = Math.floor(secondsLeft / 60)
  const seconds = secondsLeft % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}
