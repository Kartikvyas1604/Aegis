import { openURL } from 'expo-linking'
import { Check, Fingerprint, Shield, Wallet } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useCSSVariable } from 'uniwind'
import { useNetwork } from '../network/use-network'
import { useWallet } from '../wallet/use-wallet'
import { useSeekerCheck } from '../seeker/use-seeker-check'
import { useVaultQuery } from '../vault/use-vault-query'
import { findVaultPda, getVaultProgramId } from '../vault/vault-addresses'
import { useOwnerQuoteBalance, useVaultProgram } from '../vault/use-vault-program'
import { useBalanceQuery } from '../account/data-access/use-balance-query'
import { useAirdropMutation } from '../account/data-access/use-airdrop-mutation'
import { Badge } from '../../components/ui/badge'
import { AegisLogo } from '../../components/brand/aegis-logo'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { AddressChip } from '../../components/ui/address-chip'
import { ErrorState } from '../../components/ui/states'
import { haptics, TABULAR_NUMS } from '../../theme/tokens'
import { cn } from '../../utils/cn'
import { cssColorToRgba } from '../../utils/css-color'

export interface OnboardingScreenProps {
  onDone: () => void
}

type Step = 1 | 2 | 3

const STEPS: { id: Step; label: string }[] = [
  { id: 1, label: 'Connect' },
  { id: 2, label: 'Hardware' },
  { id: 3, label: 'Arm vault' },
]

/** Immutable hourly hard cap (raw quote units) — owner-set at initialization. */
const HARD_CAP_QUOTE_PER_HOUR = 5_000_000n
const MAX_AUTONOMOUS_USD_PER_HOUR_E6 = 50_000_000n // $50.00
const MIN_POOL_LIQUIDITY_USD_E6 = 10_000_000_000n // $10,000 — Policy baseline
const MAX_TOP10_HOLDER_BPS = 8_000 // 80%
const INITIAL_AIRDROP_RAW = 100_000_000n // 100.00 USDC devnet faucet
const INITIAL_DEPOSIT_RAW = 10_000_000n // 10.00 USDC into vault

/**
 * Builds the real initialize_vault input: the hardware key comes from the
 * device's AndroidKeyStore via the Secp256r1Module; the oracle pubkey comes
 * from env (printed by aegis-proxy at boot).
 */
async function buildInitializeInput() {
  const { getExpoPublicEnvVariable } = await import('../../utils/env')
  const oracle = getExpoPublicEnvVariable('EXPO_PUBLIC_ATTESTATION_ORACLE')
  if (!oracle) {
    throw new Error(
      'EXPO_PUBLIC_ATTESTATION_ORACLE is not set — copy the oracle pubkey printed by aegis-proxy into .env.',
    )
  }
  const { getHardwareAvailability } = await import('../../solana/hardware')
  const availability = await getHardwareAvailability()
  if (!availability.available) {
    throw new Error(
      availability.reason === 'NO_CREDENTIALS_ENROLLED'
        ? 'No screen lock enrolled on this device — set a PIN or fingerprint in Android Settings, then retry.'
        : 'Hardware signer unavailable: ' + (availability.reason ?? 'unknown reason'),
    )
  }
  if (!availability.hardwarePubkeyHex) {
    throw new Error('Hardware chip did not export its public key.')
  }
  return {
    hardwarePubkeyHex: availability.hardwarePubkeyHex,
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
 * 3-step guided onboarding: Connect MWA → Verify hardware chip → Single-tx
 * batched Deploy & Fund Vault (1 MWA signature) → direct transition into Vault Home.
 */
export function OnboardingScreen({ onDone }: OnboardingScreenProps) {
  const insets = useSafeAreaInsets()
  const wallet = useWallet()
  const { getFaucetUrl, selectedNetwork } = useNetwork()
  const balanceQuery = useBalanceQuery()
  const ownerQuoteQuery = useOwnerQuoteBalance()
  const seekerCheck = useSeekerCheck()
  const vaultQuery = useVaultQuery()
  const airdropMutation = useAirdropMutation()
  const { deployAndFundMutation } = useVaultProgram()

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
  const [armSuccessSig, setArmSuccessSig] = useState<string | null>(null)

  const effectiveStep: Step = !wallet.connected ? 1 : step === 1 ? 2 : step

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
    return vaultQuery.data?.exists && (vaultQuery.data?.quoteRaw ?? 0n) > 0n
      ? 'done'
      : effectiveStep === 3
        ? 'active'
        : 'pending'
  }

  async function connect() {
    setConnectBusy(true)
    try {
      await wallet.connect()
      void haptics.notify('success')
      setStep(2)
    } catch (error) {
      console.warn('[aegis] wallet connect failed:', error)
    } finally {
      setConnectBusy(false)
    }
  }

  async function armVaultInOneTx() {
    void haptics.medium()
    try {
      const vaultExists = Boolean(vaultQuery.data?.exists)
      const init = vaultExists ? undefined : await buildInitializeInput()
      const ownerQuote = ownerQuoteQuery.data ?? 0n
      const needAirdrop = ownerQuote < INITIAL_DEPOSIT_RAW ? INITIAL_AIRDROP_RAW : 0n
      const sig = await deployAndFundMutation.mutateAsync({
        init,
        vaultExists,
        airdropAmountRaw: needAirdrop,
        depositAmountRaw: INITIAL_DEPOSIT_RAW,
      })
      setArmSuccessSig(sig)
      void haptics.notify('success')
    } catch (error) {
      console.error('vault arming failed:', error instanceof Error ? error.message : error)
    }
  }

  const vaultExists = Boolean(vaultQuery.data?.exists)
  const vaultFunded = (vaultQuery.data?.quoteRaw ?? 0n) > 0n
  const readyToEnter = (vaultExists && vaultFunded) || armSuccessSig != null

  return (
    <View className="flex-1 bg-background" style={{ paddingBottom: insets.bottom }}>
      <View className="flex-row items-center justify-between px-4 pb-2 pt-5">
        <AegisLogo markSize={32} textSize={20} />
        {readyToEnter ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Enter AEGIS dashboard"
            onPress={onDone}
            className="min-h-10 justify-center px-2 active:opacity-70"
          >
            <Text className="text-xs font-semibold text-primary">Enter AEGIS →</Text>
          </Pressable>
        ) : null}
      </View>
      <Text className="px-4 text-xs font-body text-muted-foreground">
        Configure your non-custodial vault in one transaction.
      </Text>

      <ScrollView
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{ paddingBottom: 32 }}
      >
        <View className="px-4 pt-4">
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
                      'ml-1.5 text-xs font-medium',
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
            <Card variant="elevated" className="mb-3">
              <View className="mb-2 flex-row items-center gap-2">
                <Wallet size={15} color={primaryColor} aria-hidden />
                <Text className="text-xs font-medium text-muted-foreground">Step 1 · Wallet</Text>
              </View>
              <Text className="text-base font-semibold text-foreground">Connect Seeker Wallet (MWA)</Text>
              <Text className="mt-1 text-xs font-body leading-5 text-muted-foreground">
                Your keys stay inside your wallet. AEGIS only requests signatures for vault deployment and policy edits.
              </Text>
              {Platform.OS === 'ios' ? (
                <View className="mt-3 rounded-xl border border-border bg-muted p-3">
                  <Text className="text-xs font-body text-muted-foreground">
                    Mobile Wallet Adapter is Android-only. Continue to inspect the vault UI with live RPC reads.
                  </Text>
                  <Button
                    label="Continue UI preview"
                    variant="secondary"
                    size="sm"
                    className="mt-3 self-start"
                    onPress={() => setStep(3)}
                  />
                </View>
              ) : (
                <Button
                  label={connectBusy ? 'Opening wallet…' : 'Connect Seeker / MWA'}
                  size="lg"
                  loading={connectBusy}
                  className="mt-4 w-full"
                  onPress={() => void connect()}
                />
              )}
            </Card>
          ) : null}

          {/* Step 2 — Verify hardware */}
          {effectiveStep === 2 ? (
            <Card variant="elevated" className="mb-3">
              <View className="mb-2 flex-row items-center gap-2">
                <Fingerprint size={15} color={hardwareColor} aria-hidden />
                <Text className="text-xs font-medium text-muted-foreground">Step 2 · Hardware Enclave</Text>
              </View>
              <Text className="text-base font-semibold text-foreground">Hardware P-256 + Seeker Check</Text>
              <View className="mt-3">
                {seekerCheck.isPending ? (
                  <Text className="text-xs font-body text-muted-foreground">Checking Seeker Genesis Token onchain…</Text>
                ) : seekerCheck.data?.verified ? (
                  <Badge severity="hardware" label="Seeker SGT Verified — Priority Guard" />
                ) : (
                  <Text className="text-xs font-body text-muted-foreground">
                    {seekerCheck.data?.configured
                      ? 'No SGT found for this wallet — standard hardware guard applies.'
                      : 'Standard AndroidKeyStore secp256r1 hardware guard active.'}
                  </Text>
                )}
              </View>
              <Text className="mt-3 text-xs font-body leading-5 text-muted-foreground">
                Your device exports a hardware-backed secp256r1 public key. Blocked bot trades wake this phone for
                fingerprint verification via Solana’s Secp256r1SigVerify precompile.
              </Text>
              <Button
                label="Continue to Vault Arming"
                size="lg"
                className="mt-4 w-full"
                onPress={() => {
                  void haptics.light()
                  setStep(3)
                }}
              />
            </Card>
          ) : null}

          {/* Step 3 — Single-tx Deploy & Fund Vault */}
          {effectiveStep === 3 ? (
            <Card variant="elevated" className="mb-3">
              <View className="mb-2 flex-row items-center gap-2">
                <Shield size={15} color={primaryColor} aria-hidden />
                <Text className="text-xs font-medium text-muted-foreground">Step 3 · Single-Tx Arming</Text>
              </View>
              <Text className="text-base font-semibold text-foreground">
                {readyToEnter ? 'Vault Armed & Funded' : 'Deploy & Fund Your Vault'}
              </Text>
              {vaultAddress ? (
                <View className="mt-2">
                  <AddressChip address={vaultAddress} label="Vault" />
                </View>
              ) : null}

              {!programConfigured ? (
                <>
                  <Text className="mt-2 text-xs font-body text-warning">
                    This build has no AegisVault program address configured yet.
                  </Text>
                  <Button label="Enter AEGIS" variant="secondary" className="mt-3 w-full" onPress={onDone} />
                </>
              ) : readyToEnter ? (
                <>
                  <View className="mt-3 rounded-xl border border-success/30 bg-success/10 p-3">
                    <Text className="text-xs font-semibold text-success">Shield armed onchain</Text>
                    <Text className="mt-1 text-xs font-body text-muted-foreground">
                      Your vault PDA, hardware key, and 10.00 USDC trading balance are live. Blocked trades now trigger
                      fingerprint co-sign on this device.
                    </Text>
                  </View>
                  <Button
                    label="Enter Vault Dashboard"
                    size="lg"
                    className="mt-4 w-full"
                    onPress={() => {
                      void haptics.medium()
                      onDone()
                    }}
                  />
                </>
              ) : balanceQuery.data === 0n ? (
                <>
                  <Text className="mt-2 text-xs font-body text-warning">
                    Your wallet has 0 SOL — devnet needs SOL for account rent and fees.
                  </Text>
                  {selectedNetwork.id === 'solana:localnet' ? (
                    <Button
                      label={airdropMutation.isPending ? 'Requesting airdrop…' : 'Request SOL airdrop'}
                      variant="secondary"
                      size="sm"
                      loading={airdropMutation.isPending}
                      className="mt-3"
                      onPress={() => airdropMutation.mutate()}
                    />
                  ) : (
                    <Button
                      label="Open devnet faucet"
                      variant="secondary"
                      size="sm"
                      className="mt-3"
                      onPress={() => void openURL(getFaucetUrl(wallet.address ?? undefined))}
                    />
                  )}
                  <Button
                    label={balanceQuery.isFetching ? 'Checking…' : "I've funded SOL — recheck"}
                    variant="secondary"
                    size="sm"
                    loading={balanceQuery.isFetching}
                    className="mt-2"
                    onPress={() => void balanceQuery.refetch()}
                  />
                </>
              ) : (
                <>
                  {/* Compact initial policy summary */}
                  <View className="mt-3 flex-row gap-2">
                    <View className="flex-1 rounded-xl border border-border bg-muted p-2.5">
                      <Text className="text-[11px] font-medium text-muted-foreground">Hard cap</Text>
                      <Text className="mt-0.5 font-mono text-sm text-foreground" style={{ fontVariant: [...TABULAR_NUMS] }}>
                        5.00 USDC/hr
                      </Text>
                    </View>
                    <View className="flex-1 rounded-xl border border-border bg-muted p-2.5">
                      <Text className="text-[11px] font-medium text-muted-foreground">Initial fund</Text>
                      <Text className="mt-0.5 font-mono text-sm text-foreground" style={{ fontVariant: [...TABULAR_NUMS] }}>
                        10.00 USDC
                      </Text>
                    </View>
                  </View>

                  <Text className="mt-3 text-xs font-body leading-5 text-muted-foreground">
                    {vaultExists
                      ? 'Your vault is deployed with 0 USDC. One MWA approval mints devnet quote tokens and deposits 10.00 USDC into the vault.'
                      : 'One MWA approval deploys your vault PDA, binds your hardware P-256 key, and deposits 10.00 devnet USDC.'}
                  </Text>

                  <Button
                    label={
                      deployAndFundMutation.isPending
                        ? 'Approving single transaction…'
                        : vaultExists
                          ? 'Fund 10.00 USDC (1 approval)'
                          : 'Arm & Fund Vault (1 approval)'
                    }
                    size="lg"
                    loading={deployAndFundMutation.isPending}
                    className="mt-4 w-full"
                    onPress={() => void armVaultInOneTx()}
                  />

                  {deployAndFundMutation.isError ? (
                    <ErrorState
                      error={deployAndFundMutation.error}
                      onRetry={() => void armVaultInOneTx()}
                      className="mt-3"
                    />
                  ) : null}

                  {vaultExists ? (
                    <Button
                      label="Enter AEGIS (fund later)"
                      variant="ghost"
                      size="sm"
                      className="mt-2 w-full"
                      onPress={onDone}
                    />
                  ) : null}
                </>
              )}
            </Card>
          ) : null}

          {/* Zero-SOL recovery */}
          {wallet.connected && balanceQuery.data === 0n && effectiveStep !== 3 ? (
            <Card variant="subtle">
              <Text className="text-sm font-medium text-foreground">Your wallet has no SOL</Text>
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
      </ScrollView>
    </View>
  )
}
