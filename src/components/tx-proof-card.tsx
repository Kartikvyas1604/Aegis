import { openURL } from 'expo-linking'
import { ChevronRight, CircleAlert, CircleCheck, CircleDashed } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import type { ActivityEvent } from '../api/types'
import { SEVERITY } from '../theme/tokens'
import { isPreflightPlaceholderSig } from './co-sign-modal'
import { useNetwork } from '../features/network/use-network'
import { cn } from '../utils/cn'
import { cssColorToRgba } from '../utils/css-color'
import { decodeError } from '../utils/decode-error'
import { formatRelativeTime, truncateAddress } from '../utils/format'

export interface TxProofCardProps {
  event: ActivityEvent
  onPress?: () => void
  className?: string
}

const MODE_LABEL: Record<ActivityEvent['mode'], string> = {
  autonomous: 'Agent swap',
  blocked: 'Blocked attack',
  cosigned: 'Hardware co-sign',
  manual: 'Manual swap',
}

function formatEventReason(reason: string): string {
  if (/Solana error #|custom program error:|AnchorError|0x[0-9a-f]{4}/i.test(reason)) {
    const decoded = decodeError(reason)
    return `${decoded.title} — ${decoded.message}`
  }
  return reason
}

/**
 * Proof-first timeline row (spec §1: TxProofCard.tsx): truncated signature,
 * exact SPL balance delta, live confirmation status, and 1-tap Solana
 * Explorer. Green = safe autonomous, red = blocked, ice-cyan = hardware
 * co-signed (spec §5B4).
 */
export function TxProofCard({ event, onPress, className }: TxProofCardProps) {
  const { getExplorerUrl } = useNetwork()
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))
  const successColor = cssColorToRgba(String(useCSSVariable('--color-success') ?? ''))
  const dangerColor = cssColorToRgba(String(useCSSVariable('--color-danger') ?? ''))

  const hasExplorerTx = Boolean(event.txSig && !isPreflightPlaceholderSig(event.txSig))

  const severity =
    event.mode === 'blocked' ? SEVERITY.blocked : event.mode === 'cosigned' ? SEVERITY.hardware : SEVERITY.safe
  const statusIcon =
    event.status === 'confirmed' ? (
      <CircleCheck size={15} color={successColor} aria-hidden />
    ) : event.status === 'failed' ? (
      <CircleAlert size={15} color={dangerColor} aria-hidden />
    ) : (
      <CircleDashed size={15} color={mutedColor} aria-hidden />
    )

  const body = (
    <View className="flex-row items-start gap-3">
      <View className="mt-0.5">{statusIcon}</View>
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text className={cn('shrink text-xs font-body uppercase tracking-widest', severity.text)} numberOfLines={1}>
            {MODE_LABEL[event.mode]}
          </Text>
          <Text className="shrink-0 text-xs font-body text-muted-foreground">
            {formatRelativeTime(event.createdAt)}
          </Text>
        </View>
        {event.balanceDelta ? (
          <Text
            className="font-mono text-xs text-foreground"
            style={{ fontVariant: ['tabular-nums'] }}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {event.balanceDelta}
          </Text>
        ) : null}
        {hasExplorerTx ? (
          <Text className="font-mono text-xs text-muted-foreground" numberOfLines={1}>
            {truncateAddress(event.txSig, 6)}
          </Text>
        ) : (
          <Text className="font-mono text-xs text-muted-foreground" numberOfLines={1}>
            No onchain tx
          </Text>
        )}
        {event.reason ? (
          <Text className="text-xs font-body text-muted-foreground" numberOfLines={2}>
            {formatEventReason(event.reason)}
          </Text>
        ) : null}
      </View>
      {hasExplorerTx ? <ChevronRight size={16} color={mutedColor} aria-hidden /> : null}
    </View>
  )

  if (!hasExplorerTx) {
    return <View className={cn('min-h-11 rounded-xl border border-border bg-card p-3.5', className)}>{body}</View>
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${MODE_LABEL[event.mode]} transaction ${truncateAddress(event.txSig, 6)}, ${event.status}. Open in Solana Explorer.`}
      onPress={() => {
        onPress?.()
        void openURL(getExplorerUrl(`tx/${event.txSig}`))
      }}
      className={cn(
        'min-h-11 rounded-xl border border-border bg-card p-3.5 focus:outline-2 focus:outline-ring active:bg-accent',
        className,
      )}
    >
      {body}
    </Pressable>
  )
}
