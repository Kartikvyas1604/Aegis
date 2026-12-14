import { View } from 'react-native'
import type { ReactNode } from 'react'
import { cn } from '../../utils/cn'

export interface CardProps {
  children: ReactNode
  className?: string
}

/** The single card surface: `bg-card` + hairline `border-border` + 12px radius. */
export function Card({ children, className }: CardProps) {
  return <View className={cn('rounded-2xl border border-border bg-card p-4', className)}>{children}</View>
}
