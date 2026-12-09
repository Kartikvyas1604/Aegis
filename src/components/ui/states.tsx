import { openURL } from 'expo-linking'
import { AlertTriangle, RefreshCw } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import { useNetwork } from '../../features/network/use-network'
import { decodeError, type DecodedError } from '../../utils/decode-error'
import { cn } from '../../utils/cn'
import { cssColorToRgba } from '../../utils/css-color'
import { Button } from './button'

export interface ErrorStateProps {
  error: unknown
  /** Retry the failed fetch/mutation. */
  onRetry?: () => void
  /** Navigate to the policy screen for protection-related errors. */
  onOpenPolicy?: () => void
  className?: string
}

/**
 * Inline error with a human title, plain-English explanation and a concrete
 * 1-tap recovery action (spec v2.1 §5B1). Faucet-kind actions deep-link to
 * the cluster's faucet; policy-kind actions route to the policy screen.
 */
export function ErrorState({ error, onRetry, onOpenPolicy, className }: ErrorStateProps) {
  const { getFaucetUrl } = useNetwork()
  const dangerColor = cssColorToRgba(String(useCSSVariable('--color-danger') ?? ''))
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-foreground') ?? ''))
  const decoded: DecodedError = decodeError(error)

  return (
    <View
      className={cn('rounded-xl border border-danger/30 bg-danger/10 p-4', className)}
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${decoded.title}. ${decoded.message}`}
    >
      <View className="flex-row items-center gap-2">
        <AlertTriangle size={16} color={dangerColor} aria-hidden />
        <Text className="flex-1 text-sm font-body text-danger">{decoded.title}</Text>
      </View>
      <Text className="mt-1 text-xs font-body text-muted-foreground">{decoded.message}</Text>
      <View className="mt-3 flex-row gap-2">
        {decoded.action.kind === 'retry' && onRetry ? (
          <Button
            size="sm"
            variant="secondary"
            label={decoded.action.label}
            icon={<RefreshCw size={14} color={mutedColor} aria-hidden />}
            onPress={onRetry}
          />
        ) : null}
        {decoded.action.kind === 'faucet' ? (
          <Button
            size="sm"
            variant="secondary"
            label={decoded.action.label}
            onPress={() => void openURL(getFaucetUrl())}
          />
        ) : null}
        {decoded.action.kind === 'policy' && onOpenPolicy ? (
          <Button size="sm" variant="secondary" label={decoded.action.label} onPress={onOpenPolicy} />
        ) : null}
      </View>
    </View>
  )
}

export interface EmptyStateProps {
  icon: typeof AlertTriangle
  title: string
  message: string
  actionLabel?: string
  onAction?: () => void
  className?: string
}

/**
 * Honest empty state: what's missing, why, and the next action. Icons are
 * decorative (aria-hidden); the copy carries the meaning.
 */
export function EmptyState({ icon: Icon, title, message, actionLabel, onAction, className }: EmptyStateProps) {
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))

  return (
    <View className={cn('items-center gap-3 px-6 py-10', className)}>
      <View className="h-11 w-11 items-center justify-center rounded-xl border border-border bg-muted">
        <Icon size={20} color={mutedColor} aria-hidden />
      </View>
      <View className="gap-1">
        <Text className="text-center text-sm font-body text-foreground">{title}</Text>
        <Text className="text-center text-xs font-body text-muted-foreground">{message}</Text>
      </View>
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={onAction}
          className="min-h-11 justify-center rounded-lg border border-border px-4 focus:outline-2 focus:outline-ring active:bg-muted"
        >
          <Text className="text-sm font-body text-foreground">{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}
