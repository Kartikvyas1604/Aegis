import { openURL } from 'expo-linking'
import { Check, Fingerprint, Shield, Wallet } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import { useNetwork } from '../network/use-network'
import { useWallet } from '../wallet/use-wallet'
import { useSeekerCheck } from '../seeker/use-seeker-check'
import { useVaultQuery } from '../vault/use-vault-query'
import { findVaultPda, getVaultProgramId } from '../vault/vault-addresses'
import { useVaultProgram } from '../vault/use-vault-program'
import { useBalanceQuery } from '../account/data-access/use-balance-query'
import { useAirdropMutation } from '../account/data-access/use-airdrop-mutation'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { AddressChip } from '../../components/ui/address-chip'
import { ErrorState } from '../../components/ui/states'
import { haptics } from '../../theme/tokens'
import { cn } from '../../utils/cn'
import { cssColorToRgba } from '../../utils/css-color'

export interface OnboardingScreenProps {
  onDone: () => void
}

type Step = 1 | 2 | 3

const STEPS: { id: Step; label: string }[] = [
  { id: 1, label: 'Connect MWA' },
  { id: 2, label: 'Verify hardware' },
  { id: 3, label: 'Deploy vault' },
]

/** Immutable hourly hard cap (raw quote units) — owner-set at initialization. */
const HARD_CAP_QUOTE_PER_HOUR = 5_000_000n
const MAX_AUTONOMOUS_USD_PER_HOUR_E6 = 50_000_000n // $50.00
const MIN_POOL_LIQUIDITY_USD_E6 = 1_000_000n // $1.00
const MAX_TOP10_HOLDER_BPS = 8_000 // 80%

/**
 * Builds the real initialize_vault input: the hardware key from the native
 * module when available, else the demo devnet key (gitignored env); the
 * oracle pubkey from env (printed by aegis-proxy at boot).
 */
async function buildInitializeInput() {
  const { getExpoPublicEnvVariable } = await import('../../utils/env')
  const oracle = getExpoPublicEnvVariable('EXPO_PUBLIC_ATTESTATION_ORACLE')
  if (!oracle) {
    throw new Error('EXPO_PUBLIC_ATTESTATION_ORACLE is not set — copy the oracle pubkey printed by aegis-proxy into .env.')
  }
  let hardwarePubkeyHex: string
  try {
    const { isHardwareSignerAvailable, signIntentWithHardwareChip } = await import('../../solana/hardware')
    if (isHardwareSignerAvailable()) {
      // Signing the demo intent proves the chip key; the 128-byte probe
      // intent binds this vault during enroll (nonce 0 probe is not a swap).
      const probe = new Uint8Array(128)
      const { base58ToBytes } = await import('../../solana/swapBuilder')
      probe.set(base58ToBytes('11111111111111111111111111111111'), 0)
      const sig = await signIntentWithHardwareChip(probe)
      // The compressed pubkey travels with the signature.
      hardwarePubkeyHex = sig.hardwarePubkeyHex
    } else {
      throw new Error('module-unavailable')
    }
  } catch {
    const demoSecret = getExpoPublicEnvVariable('EXPO_PUBLIC_DEMO_HARDWARE_SECRET')
    if (!demoSecret) {
      throw new Error(
        'No hardware signer in this build and no demo key configured (EXPO_PUBLIC_DEMO_HARDWARE_SECRET).',
      )
    }
    const { loadDemoHardwareKey } = await import('../../utils/hardware-key')
    const demoKey = loadDemoHardwareKey(demoSecret)
    if (!demoKey) throw new Error('Demo hardware key is corrupt.')
    hardwarePubkeyHex = demoKey.hardwarePubkeyHex
  }
  return {
    hardwarePubkeyHex,
    attestationOracle: oracle,
    hardCapQuotePerHour: HARD_CAP_QUOTE_PER_HOUR,
    maxAutonomousUsdPerHourE6: MAX_AUTONOMOUS_USD_PER_HOUR_E6,
    minPoolLiquidityUsdE6: MIN_POOL_LIQUIDITY_USD_E6,
    maxTop10HolderBps: MAX_TOP10_HOLDER_BPS,
    blockMintable: true,
    blockFreezable: true,
  }
}

/**
 * 3-step guided onboarding (spec §5B1): Connect MWA → Verify hardware chip →
 * Deploy & fund the vault. Live completion states, honest errors with 1-tap
 * recovery, and the Seeker SGT badge when the real check verifies.
 */
export function OnboardingScreen({ onDone }: OnboardingScreenProps) {
  const wallet = useWallet()
  const { getFaucetUrl, selectedNetwork } = useNetwork()
  const balanceQuery = useBalanceQuery()
  const seekerCheck = useSeekerCheck()
  const vaultQuery = useVaultQuery()
  const airdropMutation = useAirdropMutation()
  const { initializeMutation } = useVaultProgram()

  const programConfigured = (() => {
    try {
      return getVaultProgramId() != null
    } catch {
      return false
    }
  })()

  const [step, setStep] = useState<Step>(1)
  const [connectBusy, setConnectBusy] = useState(false)
  const [vaultAddress, setVaultAddress] = useState<string | null>(null)

  // Derived, not synced: connected users skip straight to vault setup, and
  // an existing onchain vault always lands on step 3.
  const effectiveStep: Step = !wallet.connected ? 1 : step === 1 ? 3 : step

  // Derive the (real) vault PDA as soon as the wallet connects.
  useEffect(() => {
    const account = wallet.account
    if (!account) return
    let cancelled = false
    findVaultPda(account.address)
      .then(([pda]) => {
        if (!cancelled) setVaultAddress(pda)
      })
      .catch(() => {
        if (!cancelled) setVaultAddress(null)
      })
    return () => {
      cancelled = true
    }
  }, [wallet.account])

  const primaryColor = cssColorToRgba(String(useCSSVariable('--color-primary') ?? ''))
  const successColor = cssColorToRgba(String(useCSSVariable('--color-success') ?? ''))
  const hardwareColor = cssColorToRgba(String(useCSSVariable('--color-hardware') ?? ''))

  const stepState = (id: Step): 'done' | 'active' | 'pending' => {
    if (id === 1) return wallet.connected ? 'done' : effectiveStep === 1 ? 'active' : 'pending'
    if (id === 2) return effectiveStep > 2 ? 'done' : effectiveStep === 2 ? 'active' : 'pending'
    return vaultQuery.data?.exists ? 'done' : effectiveStep === 3 ? 'active' : 'pending'
  }

  async function connect() {
    setConnectBusy(true)
    try {
      await wallet.connect()
      void haptics.notify('success')
      setStep(2)
    } catch {
      // Cancellation is a state change, not an error — the button simply
      // returns to idle. Persisted failures surface via RPC-dependent steps.
    } finally {
      setConnectBusy(false)
    }
  }

  return (
    <View className="flex-1">
      <View className="px-4 pb-1 pt-6">
        <Text className="text-3xl font-display tracking-wide text-foreground">AEGIS</Text>
        <Text className="mt-1 text-sm font-body text-muted-foreground">
          The transaction firewall for your wallet. Three steps and your money has a hardware-guarded vault.
        </Text>
      </View>

      <View className="px-4 pb-6 pt-4">
        {/* Stepper */}
        <View
          className="mb-4 flex-row items-center"
          accessibilityRole="progressbar"
          accessibilityLabel="Onboarding progress"
        >
          {STEPS.map((s, index) => {
            const state = stepState(s.id)
            return (
              <View key={s.id} className={cn('flex-row items-center', index < STEPS.length - 1 && 'flex-1')}>
                <View
                  className={cn(
                    'h-8 w-8 items-center justify-center rounded-full border',
                    state === 'done' && 'border-success bg-success/14',
                    state === 'active' && 'border-primary bg-primary/14',
                    state === 'pending' && 'border-border bg-muted',
                  )}
                >
                  {state === 'done' ? (
                    <Check size={14} color={successColor} aria-hidden />
                  ) : (
                    <Text
                      className={cn('font-mono text-xs', state === 'active' ? 'text-primary' : 'text-muted-foreground')}
                    >
                      {s.id}
                    </Text>
                  )}
                </View>
                <Text
                  className={cn(
                    'ml-1.5 text-xs font-body',
                    state === 'active' ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {s.label}
                </Text>
                {index < STEPS.length - 1 ? <View className="mx-2 h-px flex-1 bg-border" /> : null}
              </View>
            )
          })}
        </View>

        {/* Step 1 — Connect MWA */}
        {effectiveStep === 1 ? (
          <Card className="mb-3">
            <View className="mb-2 flex-row items-center gap-2">
              <Wallet size={15} color={primaryColor} aria-hidden />
              <Text className="text-xs uppercase tracking-widest text-muted-foreground">Step 1 · Connect</Text>
            </View>
            <Text className="text-sm font-body text-foreground">Connect with Seeker Wallet (MWA)</Text>
            <Text className="mt-1 text-xs font-body text-muted-foreground">
              Your keys never leave your wallet — AEGIS only ever requests signatures.
            </Text>
            {Platform.OS === 'ios' ? (
              <View className="mt-3 rounded-lg border border-border bg-muted p-3">
                <Text className="text-xs font-body text-foreground">Mobile Wallet Adapter is Android-only</Text>
                <Text className="mt-1 text-xs font-body text-muted-foreground">
                  Spec rule 1: AEGIS is a native Android app. Continue on the next steps to explore the UI — wallet
                  connect runs on Android or an Android emulator with the Fake Wallet.
                </Text>
                <Button
                  label="Skip to vault setup"
                  variant="secondary"
                  size="sm"
                  className="mt-3 self-start"
                  onPress={() => setStep(3)}
                />
              </View>
            ) : (
              <Button
                label={connectBusy ? 'Opening wallet…' : 'Connect wallet'}
                loading={connectBusy}
                className="mt-3 w-full"
                onPress={() => void connect()}
              />
            )}
            <Text className="mt-2 text-xs font-body text-muted-foreground">
              Works with the Seeker device and the Solana Mobile Fake Wallet on emulators.
            </Text>
          </Card>
        ) : null}

        {/* Step 2 — Verify hardware */}
        {effectiveStep === 2 ? (
          <Card className="mb-3">
            <View className="mb-2 flex-row items-center gap-2">
              <Fingerprint size={15} color={hardwareColor} aria-hidden />
              <Text className="text-xs uppercase tracking-widest text-muted-foreground">Step 2 · Hardware</Text>
            </View>
            <Text className="text-sm font-body text-foreground">Seeker Genesis Token check</Text>
            <View className="mt-2">
              {seekerCheck.isPending ? (
                <Text className="text-xs font-body text-muted-foreground">Checking your SGT badge onchain…</Text>
              ) : seekerCheck.data?.verified ? (
                <Badge severity="hardware" label="Seeker SGT Verified — Priority Guard" />
              ) : (
                <Text className="text-xs font-body text-muted-foreground">
                  {seekerCheck.data?.configured
                    ? 'No SGT found for this wallet — standard guard applies.'
                    : 'SGT mint not configured for this build — standard guard applies.'}
                </Text>
              )}
            </View>
            <Text className="mt-3 text-sm font-body text-foreground">Hardware P-256 chip</Text>
            <Text className="mt-1 text-xs font-body text-muted-foreground">
              The AndroidKeyStore secp256r1 key binds at your first biometric co-sign — every approval is
              fingerprint-gated hardware crypto, enforced onchain by Secp256r1SigVerify.
            </Text>
            <Button
              label="Continue"
              variant="secondary"
              className="mt-3 w-full"
              onPress={() => {
                void haptics.light()
                setStep(3)
              }}
            />
          </Card>
        ) : null}

        {/* Step 3 — Deploy & fund vault */}
        {effectiveStep === 3 ? (
          <Card className="mb-3">
            <View className="mb-2 flex-row items-center gap-2">
              <Shield size={15} color={primaryColor} aria-hidden />
              <Text className="text-xs uppercase tracking-widest text-muted-foreground">Step 3 · Vault</Text>
            </View>
            <Text className="text-sm font-body text-foreground">Deploy & fund your vault</Text>
            {vaultAddress ? (
              <View className="mt-2">
                <AddressChip address={vaultAddress} label="Vault" />
              </View>
            ) : null}
            {!programConfigured ? (
              <>
                <Text className="mt-2 text-xs font-body text-warning">
                  This build has no AegisVault program address set yet. The deploy & fund flow activates the moment the
                  program lands (GATE 2) — you can look around the app now.
                </Text>
                <Button label="Enter the app" variant="secondary" className="mt-3 w-full" onPress={onDone} />
              </>
            ) : (
              <>
                <Text className="mt-2 text-xs font-body text-muted-foreground">
                  Initialize the vault PDA and fund it with quote tokens via MWA. Every autonomous swap is
                  flash-atomically verified — one skimmed base unit reverts the whole transaction.
                </Text>
                <Button
                  label={initializeMutation.isPending ? 'Deploying vault…' : 'Deploy & fund vault'}
                  loading={initializeMutation.isPending}
                  className="mt-3 w-full"
                  onPress={() => {
                    void haptics.medium()
                    void (async () => {
                      try {
                        const input = await buildInitializeInput()
                        await initializeMutation.mutateAsync(input)
                      } catch (error) {
                        initializeMutation.reset()
                        // Surface the real error through the mutation's error state.
                        throw error
                      }
                    })().catch((error) => {
                      console.error('vault init failed:', error instanceof Error ? error.message : error)
                    })
                  }}
                />
                {initializeMutation.isError ? (
                  <ErrorState
                    error={initializeMutation.error}
                    onRetry={() => initializeMutation.mutate()}
                    className="mt-3"
                  />
                ) : null}
              </>
            )}
          </Card>
        ) : null}

        {/* Zero-SOL recovery */}
        {wallet.connected && balanceQuery.data === 0n ? (
          <Card>
            <Text className="text-sm font-body text-foreground">Your wallet has no SOL</Text>
            <Text className="mt-1 text-xs font-body text-muted-foreground">
              Transactions need SOL for fees and rent.
            </Text>
            {selectedNetwork.id === 'solana:localnet' ? (
              <Button
                label={airdropMutation.isPending ? 'Requesting airdrop…' : 'Request airdrop'}
                variant="secondary"
                size="sm"
                loading={airdropMutation.isPending}
                className="mt-3"
                onPress={() => airdropMutation.mutate()}
              />
            ) : (
              <Button
                label="Open faucet"
                variant="secondary"
                size="sm"
                className="mt-3"
                onPress={() => void openURL(getFaucetUrl(wallet.address ?? undefined))}
              />
            )}
          </Card>
        ) : null}
      </View>
    </View>
  )
}
