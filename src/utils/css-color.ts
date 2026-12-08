/**
 * Convert a CSS color value into an RN-compatible rgba() string.
 *
 * uniwind compiles `bg-primary`-style classNames into real colors at build
 * time, but JS-level consumers (ActivityIndicator color, lucide icon color,
 * expo-linear-gradient stops) receive the raw variable value. This bridge
 * parses `oklch(L C H)`, `oklch(L C H / a)`, `#hex`, and `rgba(...)` so those
 * APIs work while colors stay single-sourced in src/global.css.
 */

const SUBSTRATE_EPSILON = 1e-8

function oklchToLinearSrgb(L: number, C: number, H: number): [number, number, number] {
  const h = (H * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.291485548 * b
  const l = l_ ** 3
  const m = m_ ** 3
  const s = s_ ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => Math.min(1, Math.max(0, c))) as [number, number, number]
}

function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
}

function to255(c: number): number {
  return Math.round(linearToSrgb(c) * 255)
}

export function cssColorToRgba(css: string, alphaOverride?: number): string {
  const value = css.trim()

  const oklchMatch = value.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.%]+)\s*)?\)$/)
  if (oklchMatch) {
    const [, l, c, h, alpha] = oklchMatch
    const [r, g, b] = oklchToLinearSrgb(Number(l), Number(c), Number(h)).map(to255)
    const a = alphaOverride ?? parseAlpha(alpha)
    return `rgba(${r}, ${g}, ${b}, ${a})`
  }

  const hexMatch = value.match(/^#([0-9a-f]{6})$/i)
  if (hexMatch) {
    const int = parseInt(hexMatch[1], 16)
    const r = (int >> 16) & 0xff
    const g = (int >> 8) & 0xff
    const b = int & 0xff
    return `rgba(${r}, ${g}, ${b}, ${alphaOverride ?? 1})`
  }

  const rgbaMatch = value.match(/^rgba?\(([^)]+)\)$/)
  if (rgbaMatch) {
    const parts = rgbaMatch[1].split(/[\s,/]+/).filter(Boolean)
    if (parts.length >= 3) {
      const a = alphaOverride ?? (parts[3] != null ? parseAlpha(parts[3]) : 1)
      return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${a})`
    }
  }

  // Unrecognized — return as-is; the consumer will surface a real error.
  if (value.length === 0) return `rgba(0, 0, 0, ${SUBSTRATE_EPSILON})`
  return value
}

function parseAlpha(raw: string | undefined): number {
  if (raw == null) return 1
  if (raw.endsWith('%')) return Number(raw.slice(0, -1)) / 100
  return Number(raw)
}
