import { useEffect, useRef } from 'react'
import { useWallet } from '../features/wallet/use-wallet'
import { useCoSign } from '../features/cosign/use-cosign'
import { haptics, SEVERITY } from '../theme/tokens'
import { CoSignModal } from './co-sign-modal'

/**
 * Mounts once at the root (spec §5B3): when a COSIGN_REQUIRED relay arrives
 * the overlay pops over ANY screen, with an urgent double-pulse haptic. The
 * modal itself renders the real persisted challenge from aegis-proxy.
 */
export function CoSignHost() {
  const { address } = useWallet()
  const { challenge, approvePhase, approveError, approve, reject, dismiss } = useCoSign(address)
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

  return (
    <CoSignModal
      challenge={challenge}
      approvePhase={approvePhase}
      approveError={approveError}
      onApprove={() => void approve()}
      onReject={() => void reject()}
      onDismiss={dismiss}
    />
  )
}
