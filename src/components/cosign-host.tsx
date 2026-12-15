import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import type { RiskReport } from '../api/types'
import { proxySocket, useCoSign } from '../features/cosign/use-cosign'
import { useVaultQuery } from '../features/vault/use-vault-query'
import { haptics, SEVERITY } from '../theme/tokens'
import { CoSignModal } from './co-sign-modal'

/**
 * Mounts once at the root (spec §5B3):
 *  - pops CoSignModal on COSIGN_REQUIRED with an urgent double-pulse haptic
 *  - forwards live CoinGecko WebSocket PRICE_UPDATE frames into React Query caches
 */
export function CoSignHost() {
  const queryClient = useQueryClient()
  const vaultQuery = useVaultQuery()
  const vaultAddress = vaultQuery.data?.address?.toString() ?? null
  const { challenge, approvePhase, approveError, approve, reject, dismiss } = useCoSign(vaultAddress)
  const wasChallenge = useRef(false)

  useEffect(() => {
    const hasChallenge = challenge != null
    if (hasChallenge && !wasChallenge.current) {
      // Urgent double-pulse on new blocked-trade escalations (spec §5A).
      void haptics.notify(SEVERITY.blocked.haptic)
    }
    wasChallenge.current = hasChallenge
  }, [challenge])

  useEffect(() => {
    const off = proxySocket.on((event) => {
      if (event.type !== 'PRICE_UPDATE') return
      queryClient.setQueryData<number>(['quote-price', event.mint], event.priceUsd)
      queryClient.setQueryData<RiskReport>(['token-risk', event.mint], (prev) =>
        prev ? { ...prev, priceUsd: event.priceUsd } : prev,
      )
    })
    return off
  }, [queryClient])

  if (!challenge) return null

  const vault = vaultQuery.data
  return (
    <CoSignModal
      challenge={challenge}
      approvePhase={approvePhase}
      approveError={approveError}
      vaultCaps={
        vault?.exists
          ? {
              hardCapQuotePerHour: vault.hardCapQuotePerHour,
              spentInWindowQuote: vault.spentInWindowQuote,
              maxAutonomousUsdPerHourE6: vault.maxAutonomousUsdPerHourE6,
            }
          : undefined
      }
      onApprove={() => void approve()}
      onReject={() => void reject()}
      onDismiss={dismiss}
    />
  )
}
