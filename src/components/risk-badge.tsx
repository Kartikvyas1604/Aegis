import { Text, View } from 'react-native'
import type { RiskLevel } from '../api/types'
import { Badge } from './ui/badge'
import { cn } from '../utils/cn'

export type RiskBadgeKind = 'mint' | 'freeze' | 'honeypot' | 'level'

export interface RiskBadgeProps {
  kind: RiskBadgeKind
  /** Current flag state from the live CoinGecko report. */
  active: boolean
  /** For kind='level', the proxy's derived verdict. */
  level?: RiskLevel
  /** For kind='mint'/'freeze', false means the authority was renounced. */
  className?: string
}

const LABELS: Record<RiskBadgeKind, { on: string; off: string }> = {
  mint: { on: 'Mint authority', off: 'Mint renounced' },
  freeze: { on: 'Freeze authority', off: 'Freeze renounced' },
  honeypot: { on: 'Honeypot', off: 'Not a honeypot' },
  level: { on: 'Blocked', off: 'Safe' },
}

/**
 * Token security pill (spec §1: RiskBadge.tsx — Mint/Freeze/Honeypot pills).
 * Authority states read at a glance: red = live authority, green = renounced.
 */
export function RiskBadge({ kind, active, level, className }: RiskBadgeProps) {
  if (kind === 'level') {
    const severity = level === 'safe' ? 'safe' : level === 'review' ? 'warning' : 'blocked'
    const label = level === 'safe' ? 'Safe' : level === 'review' ? 'Review' : 'Blocked'
    return <Badge severity={severity} label={label} className={className} />
  }

  const labels = LABELS[kind]
  const severity = active ? 'blocked' : 'safe'
  return <Badge severity={severity} label={active ? labels.on : labels.off} className={cn(className)} />
}
