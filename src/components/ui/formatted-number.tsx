import * as Clipboard from 'expo-clipboard'
import { useMemo } from 'react'
import { Text } from 'react-native'
import { haptics, TABULAR_NUMS } from '../../theme/tokens'
import { formatNumber, type NumberContext, type NumberType, type SignMode } from '../../utils/format'
import { cn } from '../../utils/cn'

export interface FormattedNumberProps {
  value: number | null | undefined
  type: NumberType
  context?: NumberContext
  /** Required for token_amount dynamic decimals. */
  tokenPriceUsd?: number
  sign?: SignMode
  className?: string
  /** Long-press copies the raw full-precision value (default true). */
  allowCopy?: boolean
}

/**
 * The one way numbers are displayed in AEGIS — spec-compliant formatting,
 * tabular numerals so live ticks never jitter, accessible aria label, and
 * long-press copy that yields the raw value (never the display string).
 */
export function FormattedNumber({
  value,
  type,
  context = 'compact',
  tokenPriceUsd,
  sign,
  className,
  allowCopy = true,
}: FormattedNumberProps) {
  const result = useMemo(
    () => formatNumber(value, { type, context, tokenPriceUsd, sign }),
    [value, type, context, tokenPriceUsd, sign],
  )

  async function copyRaw() {
    if (!allowCopy || result.raw.length === 0) return
    await Clipboard.setStringAsync(result.raw)
    void haptics.light()
  }

  return (
    <Text
      className={cn('font-mono text-foreground', className)}
      style={{ fontVariant: [...TABULAR_NUMS] }}
      accessibilityLabel={result.ariaLabel}
      accessibilityHint={allowCopy ? 'Double tap and hold to copy the full-precision value' : undefined}
      onLongPress={allowCopy ? () => void copyRaw() : undefined}
    >
      {result.display}
    </Text>
  )
}
