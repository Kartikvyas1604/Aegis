import { useEffect, useRef, useState } from 'react'
import { ProxySocket, proxyClient, type ProxySocketEvent } from '../../api/proxyClient'
import type { CoSignChallenge } from '../../api/types'
import { hexToBytes } from '../../utils/bytes'
import { signIntentWithHardwareChip, HardwareSignerUnavailableError } from '../../solana/hardware'

/** App-wide singleton socket — one connection, many listeners. */
export const proxySocket = new ProxySocket(null)

type ApprovePhase = 'idle' | 'signing' | 'submitting'

export interface UseCoSignResult {
  /** The pending blocked-trade challenge awaiting a hardware decision. */
  challenge: CoSignChallenge | null
  approvePhase: ApprovePhase
  approveError: Error | null
  /** Sign the canonical intent with the hardware chip and submit it. */
  approve: () => Promise<void>
  /** Reject the attack — marks REJECTED in the proxy and stops the bot retry. */
  reject: () => Promise<void>
  dismiss: () => void
}

/**
 * Live co-sign relay state: subscribes to the proxy WebSocket and surfaces
 * the pending challenge to the CoSignModal host. Approve goes through the
 * real hardware signer boundary; reject posts to the real proxy endpoint.
 */
export function useCoSign(vaultPubkey: string | null): UseCoSignResult {
  const [challenge, setChallenge] = useState<CoSignChallenge | null>(null)
  const [approvePhase, setApprovePhase] = useState<ApprovePhase>('idle')
  const [approveError, setApproveError] = useState<Error | null>(null)
  const challengeRef = useRef<CoSignChallenge | null>(null)

  // Sync after render — the React Compiler forbids ref writes during render.
  useEffect(() => {
    challengeRef.current = challenge
  }, [challenge])

  useEffect(() => {
    proxySocket.setVault(vaultPubkey)
    if (vaultPubkey) proxySocket.open()
    const off = proxySocket.on((event: ProxySocketEvent) => {
      switch (event.type) {
        case 'COSIGN_REQUIRED':
          setChallenge(event.challenge)
          setApproveError(null)
          setApprovePhase('idle')
          break
        case 'COSIGN_EXECUTED':
        case 'COSIGN_REJECTED':
          if (challengeRef.current?.id === event.id) setChallenge(null)
          break
        default:
          break
      }
    })
    return () => {
      off()
    }
  }, [vaultPubkey])

  async function approve() {
    const current = challengeRef.current
    if (!current) return
    setApproveError(null)
    try {
      setApprovePhase('signing')
      const signature = await signIntentWithHardwareChip(hexToBytes(current.raw128BytesHex))
      setApprovePhase('submitting')
      await proxyClient.submitCosign({
        id: current.id,
        secp256r1SigHex: signature.secp256r1SigHex,
        hardwarePubkeyHex: signature.hardwarePubkeyHex,
      })
      setChallenge(null)
    } catch (error) {
      // Real error surfaced inside the modal (e.g. hardware module missing).
      setApproveError(error instanceof Error ? error : new Error(String(error)))
    } finally {
      setApprovePhase('idle')
    }
  }

  async function reject() {
    const current = challengeRef.current
    if (!current) return
    try {
      await proxyClient.rejectCosign(current.id)
    } finally {
      setChallenge(null)
    }
  }

  function dismiss() {
    setChallenge(null)
  }

  return { challenge, approvePhase, approveError, approve, reject, dismiss }
}

export { HardwareSignerUnavailableError }
