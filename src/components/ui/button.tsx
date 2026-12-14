import { ActivityIndicator, Pressable, Text, View, type ViewStyle } from 'react-native'
import type { ReactNode } from 'react'
import { useCSSVariable } from 'uniwind'
import { cn } from '../../utils/cn'
import { cssColorToRgba } from '../../utils/css-color'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'hardware'
type Size = 'sm' | 'md' | 'lg'

const VARIANT_CLASSES: Record<Variant, string> = {
  primary: 'bg-primary-strong text-cta-foreground',
  secondary: 'border border-border bg-secondary/40 text-foreground',
  danger: 'bg-destructive text-destructive-foreground',
  ghost: 'bg-transparent text-foreground',
  hardware: 'border border-accent-b/50 bg-primary-strong text-cta-foreground',
}

const ACTIVE_CLASSES: Record<Variant, string> = {
  primary: 'active:bg-primary-strong/85',
  secondary: 'active:bg-secondary',
  danger: 'active:bg-destructive/85',
  ghost: 'active:bg-muted',
  hardware: 'active:bg-primary-strong/85',
}

const SIZE_CLASSES: Record<Size, string> = {
  // 40/44/48 px — all meet the minimum touch target.
  sm: 'min-h-10 px-3',
  md: 'min-h-11 px-4',
  lg: 'min-h-12 px-6',
}

const SPINNER_VARIANT_COLOR: Record<Variant, string> = {
  primary: '--color-cta-foreground',
  secondary: '--color-foreground',
  danger: '--color-destructive-foreground',
  ghost: '--color-foreground',
  hardware: '--color-cta-foreground',
}

const LABEL_CLASSES: Record<Variant, string> = {
  primary: 'text-cta-foreground font-semibold',
  secondary: 'text-foreground font-medium',
  danger: 'text-destructive-foreground font-semibold',
  ghost: 'text-foreground font-medium',
  hardware: 'text-cta-foreground font-semibold',
}

export interface ButtonProps {
  label: string
  variant?: Variant
  size?: Size
  /** Blocks interaction and shows an inline spinner. */
  loading?: boolean
  disabled?: boolean
  /** Leading icon node (lucide-react-native). Hidden while loading. */
  icon?: ReactNode
  onPress?: () => void
  accessibilityLabel?: string
  accessibilityHint?: string
  className?: string
  style?: ViewStyle
}

/**
 * The one button for AEGIS. Solid violet = money CTA; secondary = policy/
 * navigation; danger = destructive only; ghost = tertiary rows. Every button
 * is a real Pressable with a 44px-class hit area and an accessibility role.
 */
export function Button({
  label,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  icon,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  className,
  style,
}: ButtonProps) {
  const inactive = disabled || loading
  const spinnerVar = useCSSVariable(SPINNER_VARIANT_COLOR[variant])

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      className={cn(
        'flex-row items-center justify-center gap-2 rounded-xl',
        VARIANT_CLASSES[variant],
        ACTIVE_CLASSES[variant],
        SIZE_CLASSES[size],
        inactive && 'opacity-40',
        // Visible focus ring for D-pad/keyboard users (3:1+ against bg).
        'focus:outline-2 focus:outline-ring focus:outline-offset-2',
        className,
      )}
      style={style}
    >
      {loading ? (
        <View className="px-1">
          <ActivityIndicator size="small" color={cssColorToRgba(String(spinnerVar ?? ''))} />
        </View>
      ) : (
        icon
      )}
      <Text className={cn('text-sm', LABEL_CLASSES[variant])}>{label}</Text>
    </Pressable>
  )
}
