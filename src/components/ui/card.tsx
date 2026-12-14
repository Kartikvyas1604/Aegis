import { View } from 'react-native'
import type { ReactNode } from 'react'
import { cn } from '../../utils/cn'

export type CardVariant = 'default' | 'elevated' | 'subtle'

export interface CardProps {
  children: ReactNode
  variant?: CardVariant
  className?: string
}

const VARIANT_CLASSES: Record<CardVariant, string> = {
  default: 'rounded-2xl border border-border bg-card p-4',
  elevated: 'rounded-2xl border border-primary/25 bg-card p-5',
  subtle: 'rounded-xl border border-border/70 bg-muted p-3.5',
}

/** Surface primitive with obsidian-glass hierarchy (`default`, `elevated`, `subtle`). */
export function Card({ children, variant = 'default', className }: CardProps) {
  return <View className={cn(VARIANT_CLASSES[variant], className)}>{children}</View>
}
