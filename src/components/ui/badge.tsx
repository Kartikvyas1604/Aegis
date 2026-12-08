import { Text, View } from 'react-native'
import { cn } from '../../utils/cn'
import { SEVERITY, type Severity } from '../../theme/tokens'

export interface BadgeProps {
  severity: Severity
  /** Overrides the severity's default label ("Safe" / "Review" / "Blocked" / "Hardware"). */
  label?: string
  className?: string
}

/** Severity pill — SAFE / REVIEW / BLOCKED / HARDWARE using brand tokens. */
export function Badge({ severity, label, className }: BadgeProps) {
  const s = SEVERITY[severity]
  return (
    <View
      className={cn('self-start rounded-full border px-2 py-0.5', s.bg, s.border, className)}
      accessibilityLabel={label ?? s.label}
    >
      <Text className={cn('text-xs font-body tracking-widest uppercase', s.text)}>{label ?? s.label}</Text>
    </View>
  )
}
