import * as Haptics from 'expo-haptics'

/**
 * AEGIS design tokens — the JS-side subset of the brand system (see brand.md).
 * Colors live exclusively in src/global.css as uniwind theme variables
 * (bg-background, text-foreground, text-danger, ...). Never hardcode hex here.
 */

/** RN fontVariant for live-updating numerals — pair with font-mono utilities. */
export const TABULAR_NUMS = ['tabular-nums'] as const

/** Minimum touch target per design rules (44px conventional mobile target). */
export const HIT_TARGET = 44

/** Page gutter used by every screen — one consistent edge (4px grid: 16px). */
export const SCREEN_GUTTER = 4 // tailwind spacing unit → p-4

/**
 * Severity levels used across risk badges, feed rows, and policy states.
 * Each maps to a uniwind text/bg token and a haptic event.
 */
export type Severity = 'safe' | 'warning' | 'blocked' | 'hardware'

export const SEVERITY: Record<
  Severity,
  { label: string; text: string; bg: string; border: string; haptic: Haptics.NotificationFeedbackType }
> = {
  safe: {
    label: 'Safe',
    text: 'text-success',
    bg: 'bg-success/14',
    border: 'border-success/30',
    haptic: Haptics.NotificationFeedbackType.Success,
  },
  warning: {
    label: 'Review',
    text: 'text-warning',
    bg: 'bg-warning/14',
    border: 'border-warning/30',
    haptic: Haptics.NotificationFeedbackType.Warning,
  },
  blocked: {
    label: 'Blocked',
    text: 'text-danger',
    bg: 'bg-danger/14',
    border: 'border-danger/30',
    haptic: Haptics.NotificationFeedbackType.Error,
  },
  hardware: {
    label: 'Hardware',
    text: 'text-hardware',
    bg: 'bg-hardware/14',
    border: 'border-hardware/30',
    haptic: Haptics.NotificationFeedbackType.Success,
  },
}

/** Haptic helpers — spec v2.1 §5A tactile motion map. */
const NOTIFICATION_TYPES = {
  success: Haptics.NotificationFeedbackType.Success,
  warning: Haptics.NotificationFeedbackType.Warning,
  error: Haptics.NotificationFeedbackType.Error,
} as const

export const haptics = {
  /** Crisp tick for slider snaps / segmented switches. */
  light: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  /** Medium confirm — e.g. policy saved, sheet opened. */
  medium: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  /** Notification-style feedback for hardware/tx lifecycle events. */
  notify: (type: keyof typeof NOTIFICATION_TYPES) => Haptics.notificationAsync(NOTIFICATION_TYPES[type]),
} as const

/** Spring config for bottom sheets (CoSignModal, scanner) — smooth, no pop-in. */
export const SHEET_SPRING = { damping: 22, stiffness: 240, mass: 0.9 } as const
