import { useEffect, useRef } from 'react'
import { useCoSign } from '../features/cosign/use-cosign'
import { useVaultQuery } from '../features/vault/use-vault-query'
import { haptics, SEVERITY } from '../theme/tokens'
import { CoSignModal } from './co-sign-modal'

/**
 * Mounts once at the root (spec §5B3): when a COSIGN_REQUIRED relay arrives
 * the overlay pops over ANY screen, with an urgent double-pulse haptic. The
 * modal itself renders the real persisted challenge from aegis-proxy.
 *
 * CRITICAL: the relay routes COSIGN_REQUIRED to subscribers of the VAULT PDA
 * (the bot escalates with challenge.vaultPubkey = vault PDA), so this host
 * subscribes with the vault's PDA — NOT the owner wallet address.
 */
export function CoSignHost() {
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
