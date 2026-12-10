/**
 * Sliding-window rate limiter (spec 4C4) — per-IP, in-process. Protects the
 * Analyst quota and the relay endpoints from hammering; limits are honest
 * operational bounds, not security theater.
 */

export interface RateLimiter {
  /** Consume one slot for the key; false when the caller is over the limit. */
  take(key: string): boolean
  /** Current windows size (for /ready diagnostics). */
  size(): number
}

export function createRateLimiter(options: { maxPerMinute?: number; maxKeys?: number } = {}): RateLimiter {
  const maxPerMinute = options.maxPerMinute ?? 120
  const maxKeys = options.maxKeys ?? 10_000
  const windows = new Map<string, number[]>()

  return {
    take(key: string): boolean {
      const now = Date.now()
      const windowStart = now - 60_000
      let hits = windows.get(key)
      if (!hits) {
        if (windows.size >= maxKeys) windows.clear() // memory bound: reset on flood
        hits = []
        windows.set(key, hits)
      }
      while (hits.length > 0 && (hits[0] ?? 0) < windowStart) hits.shift()
      if (hits.length >= maxPerMinute) return false
      hits.push(now)
      return true
    },
    size(): number {
      return windows.size
    },
  }
}
